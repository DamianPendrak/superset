/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { Provider } from 'react-redux';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import thunk from 'redux-thunk';
import fetchMock from 'fetch-mock';
import { FeatureFlag } from '@superset-ui/core';
import chartReducer from 'src/components/Chart/chartReducer';
import { ChartState } from 'src/explore/types';
import {
  ChartThunkDispatch,
  postChartFormData,
  refreshChart,
} from 'src/components/Chart/chartAction';
import * as exploreUtils from 'src/explore/exploreUtils';
import * as asyncEvent from 'src/middleware/asyncEvent';
import {
  PENDING_CHART_REQUESTS_WAIT_CAP_MS,
  useHeaderAutoRefresh,
} from './useHeaderAutoRefresh';

jest.mock('src/dashboard/contexts/AutoRefreshContext', () => ({
  useAutoRefreshContext: () => ({
    startAutoRefresh: jest.fn(),
    endAutoRefresh: jest.fn(),
    setRefreshInFlight: jest.fn(),
  }),
}));

jest.mock('src/dashboard/hooks/useRealTimeDashboard', () => ({
  useRealTimeDashboard: () => ({
    isPaused: false,
    setStatus: jest.fn(),
    setPaused: jest.fn(),
    setPausedByTab: jest.fn(),
    recordSuccess: jest.fn(),
    recordError: jest.fn(),
    setFetchStartTime: jest.fn(),
    autoRefreshPauseOnInactiveTab: false,
    setPauseOnInactiveTab: jest.fn(),
  }),
}));

jest.mock('src/dashboard/hooks/useAutoRefreshTabPause', () => ({
  useAutoRefreshTabPause: jest.fn(),
}));

const CHART_ID = 1;
const DASHBOARD_ID = 100;
const CHART_DATA_ROUTE = 'glob:*/api/v1/chart/data*';
const WEBSERVER_TIMEOUT_S = 60;
const REFRESH_FREQUENCY_S = 10;
const SECOND = 1000;

type Deferred = { resolve: () => void; reject: (error: Error) => void };

let chartDataRequests: Deferred[] = [];
let chartDataRequestTimes: number[] = [];

const setFeatureFlags = (flags: Record<string, boolean>) => {
  (
    global as unknown as { featureFlags: Record<string, boolean> }
  ).featureFlags = flags;
};

const chartDataResponse = () => ({
  status: 200,
  body: { result: [{ data: [], rowcount: 0 }] },
});

const createDashboardStore = () =>
  createStore(
    combineReducers({
      charts: chartReducer,
      common: (
        state = { conf: { SUPERSET_WEBSERVER_TIMEOUT: WEBSERVER_TIMEOUT_S } },
      ) => state,
      dashboardInfo: (
        state = {
          id: DASHBOARD_ID,
          common: { conf: { SUPERSET_WEBSERVER_TIMEOUT: WEBSERVER_TIMEOUT_S } },
          metadata: {},
        },
      ) => state,
      dataMask: (state = {}) => state,
    }),
    {
      charts: {
        [CHART_ID]: {
          id: CHART_ID,
          chartStatus: 'rendered',
          latestQueryFormData: {
            slice_id: CHART_ID,
            datasource: '1__table',
            viz_type: 'table',
          },
        } as unknown as ChartState,
      },
    },
    applyMiddleware(thunk),
  );

const renderAutoRefresh = (store = createDashboardStore()) => {
  const dispatch = store.dispatch as unknown as ChartThunkDispatch;
  const onRefresh = (chartIds: number[], force: boolean) =>
    Promise.all(
      chartIds.map(chartId =>
        dispatch(refreshChart(chartId, force, DASHBOARD_ID)),
      ),
    );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = renderHook(
    ({ refreshFrequency }: { refreshFrequency: number }) =>
      useHeaderAutoRefresh({
        chartIds: [CHART_ID],
        dashboardId: DASHBOARD_ID,
        refreshFrequency,
        timedRefreshImmuneSlices: [],
        autoRefreshMode: 'force',
        isLoading: false,
        onRefresh,
        setRefreshFrequency: jest.fn(),
        logEvent: jest.fn(),
      }),
    { wrapper, initialProps: { refreshFrequency: REFRESH_FREQUENCY_S } },
  );
  return { store, view };
};

const advanceTo = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms - Date.now());
};

beforeEach(() => {
  jest.useFakeTimers({ now: 0 });
  setFeatureFlags({ [FeatureFlag.GlobalAsyncQueries]: false });
  chartDataRequests = [];
  chartDataRequestTimes = [];
  jest
    .spyOn(exploreUtils, 'buildV1ChartDataPayload')
    .mockResolvedValue(
      {} as Awaited<ReturnType<typeof exploreUtils.buildV1ChartDataPayload>>,
    );
  jest
    .spyOn(exploreUtils, 'getQuerySettings')
    .mockReturnValue([undefined] as unknown as ReturnType<
      typeof exploreUtils.getQuerySettings
    >);
});

afterEach(async () => {
  chartDataRequests.forEach(request => request.resolve());
  await jest.advanceTimersByTimeAsync(0);
  fetchMock.removeRoute(CHART_DATA_ROUTE);
  fetchMock.clearHistory();
  jest.restoreAllMocks();
  jest.useRealTimers();
  setFeatureFlags({});
});

const mockChartDataRequestsHeldOpen = () => {
  fetchMock.post(
    CHART_DATA_ROUTE,
    ({ signal }) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        chartDataRequestTimes.push(Date.now());
        chartDataRequests.push({
          resolve: () => resolve(chartDataResponse()),
          reject,
        });
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      }),
    { name: CHART_DATA_ROUTE },
  );
};

test('the next auto-refresh waits for a chart request that outlived the client timeout', async () => {
  mockChartDataRequestsHeldOpen();
  const { store, view } = renderAutoRefresh();

  await advanceTo(REFRESH_FREQUENCY_S * SECOND);
  expect(chartDataRequestTimes).toEqual([10 * SECOND]);

  await advanceTo(71 * SECOND);
  const chart = store.getState().charts[CHART_ID];
  expect(chart.chartStatus).toBe('failed');
  expect(chart.queriesResponse?.[0]).toMatchObject({
    statusText: 'timeout',
    error: expect.stringContaining('timed out'),
  });

  // The query of the first cycle is still running (75 s in total): no second
  // query for the same chart may start, even though the interval has passed.
  await advanceTo(84 * SECOND);
  expect(chartDataRequestTimes).toHaveLength(1);

  await advanceTo(85 * SECOND);
  chartDataRequests[0].resolve();
  await advanceTo(86 * SECOND);
  expect(chartDataRequestTimes).toEqual([10 * SECOND, 85 * SECOND]);

  view.unmount();
});

test('the first auto-refresh after load waits for the initial chart request', async () => {
  mockChartDataRequestsHeldOpen();
  const store = createDashboardStore();
  const initialLoad = store.getState().charts[CHART_ID].latestQueryFormData;
  (store.dispatch as unknown as ChartThunkDispatch)(
    postChartFormData(
      initialLoad,
      false,
      WEBSERVER_TIMEOUT_S,
      CHART_ID,
      DASHBOARD_ID,
    ),
  );
  const { view } = renderAutoRefresh(store);

  await advanceTo(74 * SECOND);
  expect(chartDataRequestTimes).toEqual([0]);

  chartDataRequests[0].resolve();
  await advanceTo(75 * SECOND);
  expect(chartDataRequestTimes).toEqual([0, 74 * SECOND]);

  view.unmount();
});

test('a refresh frequency change does not start a query while a timed-out request is still open', async () => {
  mockChartDataRequestsHeldOpen();
  const { view } = renderAutoRefresh();

  await advanceTo(71 * SECOND);
  expect(chartDataRequestTimes).toEqual([10 * SECOND]);

  view.rerender({ refreshFrequency: 5 });
  await advanceTo(84 * SECOND);
  expect(chartDataRequestTimes).toHaveLength(1);

  await advanceTo(85 * SECOND);
  chartDataRequests[0].resolve();
  await advanceTo(86 * SECOND);
  expect(chartDataRequestTimes).toEqual([10 * SECOND, 85 * SECOND]);

  view.unmount();
});

test('a fast chart request keeps the next auto-refresh on its interval', async () => {
  fetchMock.post(
    CHART_DATA_ROUTE,
    () => {
      chartDataRequestTimes.push(Date.now());
      return chartDataResponse();
    },
    { name: CHART_DATA_ROUTE },
  );
  const { store, view } = renderAutoRefresh();

  await advanceTo(10 * SECOND);
  expect(chartDataRequestTimes).toEqual([10 * SECOND]);
  await advanceTo(10 * SECOND + 100);
  expect(store.getState().charts[CHART_ID].chartStatus).toBe('success');

  await advanceTo(21 * SECOND);
  expect(chartDataRequestTimes).toHaveLength(2);
  expect(chartDataRequestTimes[1]).toBeLessThan(20 * SECOND + 100);

  view.unmount();
});

test('a chart request that never settles stops holding the auto-refresh after the cap', async () => {
  mockChartDataRequestsHeldOpen();
  const { view } = renderAutoRefresh();

  await advanceTo(10 * SECOND);
  expect(chartDataRequestTimes).toHaveLength(1);

  const timedOutAt = (10 + WEBSERVER_TIMEOUT_S) * SECOND;
  const releasedAt = timedOutAt + PENDING_CHART_REQUESTS_WAIT_CAP_MS;
  await advanceTo(releasedAt - SECOND);
  expect(chartDataRequestTimes).toHaveLength(1);

  await advanceTo(releasedAt + (REFRESH_FREQUENCY_S + 1) * SECOND);
  expect(chartDataRequestTimes).toHaveLength(2);

  view.unmount();
});

test('with async queries on, auto-refresh keeps the async request path and its interval', async () => {
  setFeatureFlags({ [FeatureFlag.GlobalAsyncQueries]: true });
  const waitForAsyncData = jest
    .spyOn(asyncEvent, 'waitForAsyncData')
    .mockResolvedValue([{ data: [], rowcount: 0 }]);
  fetchMock.post(
    CHART_DATA_ROUTE,
    () => {
      chartDataRequestTimes.push(Date.now());
      return { status: 202, body: { task_ids: ['task-1'] } };
    },
    { name: CHART_DATA_ROUTE },
  );
  const { store, view } = renderAutoRefresh();

  await advanceTo(10 * SECOND + 100);
  expect(chartDataRequestTimes).toEqual([10 * SECOND]);
  expect(waitForAsyncData).toHaveBeenCalledTimes(1);
  expect(store.getState().charts[CHART_ID].chartStatus).toBe('success');
  const [{ options }] = fetchMock.callHistory.calls(CHART_DATA_ROUTE);
  expect(JSON.parse(String(options.body))).toMatchObject({ async_mode: true });

  await advanceTo(21 * SECOND);
  expect(chartDataRequestTimes).toHaveLength(2);

  view.unmount();
});
