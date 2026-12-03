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
import { useAutoRefreshTabPause } from 'src/dashboard/hooks/useAutoRefreshTabPause';
import { useHeaderAutoRefresh } from './useHeaderAutoRefresh';

let mockIsPaused = false;

jest.mock('src/dashboard/contexts/AutoRefreshContext', () => ({
  useAutoRefreshContext: () => ({
    startAutoRefresh: jest.fn(),
    endAutoRefresh: jest.fn(),
    setRefreshInFlight: jest.fn(),
  }),
}));

jest.mock('src/dashboard/hooks/useRealTimeDashboard', () => ({
  useRealTimeDashboard: () => ({
    isPaused: mockIsPaused,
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

const SLOW_CHART_ID = 1;
const FAST_CHART_ID = 2;
const DASHBOARD_ID = 100;
const CHART_DATA_ROUTE = 'glob:*/api/v1/chart/data*';
const WEBSERVER_TIMEOUT_S = 60;
const REFRESH_FREQUENCY_S = 10;
const SECOND = 1000;
const PENDING_REQUEST_EXPIRY_MS = 10 * 60 * SECOND;

type ChartDataRequest = {
  chartId: number;
  startedAt: number;
  resolve: () => void;
};

let chartDataRequests: ChartDataRequest[] = [];

const requestTimes = (chartId: number) =>
  chartDataRequests
    .filter(request => request.chartId === chartId)
    .map(request => request.startedAt);

const resolveRequests = (chartId: number) =>
  chartDataRequests
    .filter(request => request.chartId === chartId)
    .forEach(request => request.resolve());

const setFeatureFlags = (flags: Record<string, boolean>) => {
  (
    global as unknown as { featureFlags: Record<string, boolean> }
  ).featureFlags = flags;
};

const chartDataResponse = () => ({
  status: 200,
  body: { result: [{ data: [], rowcount: 0 }] },
});

const chartIdFromUrl = (url: string) =>
  JSON.parse(new URL(url).searchParams.get('form_data') ?? '{}')
    .slice_id as number;

const createDashboardStore = (chartIds: number[]) =>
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
      charts: Object.fromEntries(
        chartIds.map(chartId => [
          chartId,
          {
            id: chartId,
            chartStatus: 'rendered',
            latestQueryFormData: {
              slice_id: chartId,
              datasource: '1__table',
              viz_type: 'table',
            },
          } as unknown as ChartState,
        ]),
      ),
    },
    applyMiddleware(thunk),
  );

type DashboardStore = ReturnType<typeof createDashboardStore>;

const loadChart = (store: DashboardStore, chartId: number) =>
  (store.dispatch as unknown as ChartThunkDispatch)(
    postChartFormData(
      store.getState().charts[chartId].latestQueryFormData,
      false,
      WEBSERVER_TIMEOUT_S,
      chartId,
      DASHBOARD_ID,
    ),
  );

const renderAutoRefresh = ({
  chartIds = [SLOW_CHART_ID],
  store = createDashboardStore(chartIds),
  refreshFrequency = REFRESH_FREQUENCY_S,
}: {
  chartIds?: number[];
  store?: DashboardStore;
  refreshFrequency?: number;
} = {}) => {
  const dispatch = store.dispatch as unknown as ChartThunkDispatch;
  const onRefresh = (refreshChartIds: number[], force: boolean) =>
    Promise.all(
      refreshChartIds.map(chartId =>
        dispatch(refreshChart(chartId, force, DASHBOARD_ID)),
      ),
    );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const view = renderHook(
    ({ refreshFrequency: frequency }: { refreshFrequency: number }) =>
      useHeaderAutoRefresh({
        chartIds,
        dashboardId: DASHBOARD_ID,
        refreshFrequency: frequency,
        timedRefreshImmuneSlices: [],
        autoRefreshMode: 'force',
        isLoading: false,
        onRefresh,
        setRefreshFrequency: jest.fn(),
        logEvent: jest.fn(),
      }),
    { wrapper, initialProps: { refreshFrequency } },
  );
  return { store, view };
};

const advanceTo = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms - Date.now());
};

const mockChartDataRequests = ({ heldOpen }: { heldOpen: number[] }) => {
  fetchMock.post(
    CHART_DATA_ROUTE,
    ({ url, signal }) =>
      new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const chartId = chartIdFromUrl(url);
        chartDataRequests.push({
          chartId,
          startedAt: Date.now(),
          resolve: () => resolve(chartDataResponse()),
        });
        if (!heldOpen.includes(chartId)) {
          resolve(chartDataResponse());
          return;
        }
        signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        );
      }),
    { name: CHART_DATA_ROUTE },
  );
};

beforeEach(() => {
  jest.useFakeTimers({ now: 0 });
  setFeatureFlags({ [FeatureFlag.GlobalAsyncQueries]: false });
  mockIsPaused = false;
  chartDataRequests = [];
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

test('auto-refresh skips a chart whose request outlived the client timeout until that request settles', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const { store, view } = renderAutoRefresh();

  await advanceTo(REFRESH_FREQUENCY_S * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([10 * SECOND]);

  await advanceTo(71 * SECOND);
  const chart = store.getState().charts[SLOW_CHART_ID];
  expect(chart.chartStatus).toBe('failed');
  expect(chart.queriesResponse?.[0]).toMatchObject({
    statusText: 'timeout',
    error: expect.stringContaining('timed out'),
  });

  // The query of the first cycle is still running (75 s in total): no second
  // query for the same chart may start, even though the interval has passed.
  await advanceTo(84 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(85 * SECOND);
  resolveRequests(SLOW_CHART_ID);

  // The response does not start a query by itself; the next tick does.
  await advanceTo(89 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(91 * SECOND);
  const times = requestTimes(SLOW_CHART_ID);
  expect(times).toHaveLength(2);
  expect(times[1]).toBeGreaterThanOrEqual(90 * SECOND);

  view.unmount();
});

test('a fast chart keeps its auto-refresh cadence while a slow chart request is still open', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const { view } = renderAutoRefresh({
    chartIds: [SLOW_CHART_ID, FAST_CHART_ID],
  });

  await advanceTo(10 * SECOND + 100);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([10 * SECOND]);
  expect(requestTimes(FAST_CHART_ID)).toEqual([10 * SECOND]);

  // The first round ends when the slow chart times out (70 s). The next tick
  // refreshes the fast chart only, because the slow query is still running.
  await advanceTo(81 * SECOND);
  expect(requestTimes(FAST_CHART_ID)).toHaveLength(2);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(85 * SECOND);
  resolveRequests(SLOW_CHART_ID);
  await advanceTo(89 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  // The first tick after the slow response refreshes both charts again.
  await advanceTo(91 * SECOND);
  expect(requestTimes(FAST_CHART_ID)).toHaveLength(3);
  const slowTimes = requestTimes(SLOW_CHART_ID);
  expect(slowTimes).toHaveLength(2);
  expect(slowTimes[1]).toBeGreaterThanOrEqual(90 * SECOND);

  view.unmount();
});

test('the first auto-refresh after load skips a chart whose initial request is still open', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const store = createDashboardStore([SLOW_CHART_ID]);
  loadChart(store, SLOW_CHART_ID);
  const { view } = renderAutoRefresh({ store });

  await advanceTo(74 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([0]);

  resolveRequests(SLOW_CHART_ID);
  await advanceTo(79 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([0]);

  await advanceTo(81 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([0, 80 * SECOND]);

  view.unmount();
});

test('a refresh frequency change does not start a query while a timed-out request is still open', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const { view } = renderAutoRefresh();

  await advanceTo(71 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([10 * SECOND]);

  view.rerender({ refreshFrequency: 5 });
  await advanceTo(84 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(85 * SECOND);
  resolveRequests(SLOW_CHART_ID);
  await advanceTo(85 * SECOND + 500);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(87 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([10 * SECOND, 86 * SECOND]);

  view.unmount();
});

test('a chart request that never settles stops excluding its chart 10 minutes after it started', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const { view } = renderAutoRefresh();

  await advanceTo(10 * SECOND);
  const [startedAt] = requestTimes(SLOW_CHART_ID);
  expect(startedAt).toBe(10 * SECOND);

  const expiresAt = startedAt + PENDING_REQUEST_EXPIRY_MS;
  await advanceTo(expiresAt - SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(1);

  await advanceTo(expiresAt + (REFRESH_FREQUENCY_S + 1) * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toHaveLength(2);

  view.unmount();
});

test('the tab-visibility refresh skips a chart whose request is still open', async () => {
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const chartIds = [SLOW_CHART_ID, FAST_CHART_ID];
  const store = createDashboardStore(chartIds);
  loadChart(store, SLOW_CHART_ID);
  const { view } = renderAutoRefresh({ chartIds, store, refreshFrequency: 0 });

  await advanceTo(61 * SECOND);
  expect(store.getState().charts[SLOW_CHART_ID].chartStatus).toBe('failed');

  const { onRefresh: handleTabVisibilityRefresh } = jest
    .mocked(useAutoRefreshTabPause)
    .mock.calls.at(-1)![0];
  handleTabVisibilityRefresh();
  await advanceTo(62 * SECOND);

  expect(requestTimes(FAST_CHART_ID)).toEqual([61 * SECOND]);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([0]);

  view.unmount();
});

test('resuming a paused auto-refresh skips a chart whose request is still open', async () => {
  mockIsPaused = true;
  mockChartDataRequests({ heldOpen: [SLOW_CHART_ID] });
  const chartIds = [SLOW_CHART_ID, FAST_CHART_ID];
  const store = createDashboardStore(chartIds);
  loadChart(store, SLOW_CHART_ID);
  const { view } = renderAutoRefresh({ chartIds, store });

  await advanceTo(61 * SECOND);
  view.result.current.handlePauseToggle();
  await advanceTo(62 * SECOND);

  expect(requestTimes(FAST_CHART_ID)).toEqual([61 * SECOND]);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([0]);

  view.unmount();
});

test('a fast chart request keeps the next auto-refresh on its interval', async () => {
  mockChartDataRequests({ heldOpen: [] });
  const { store, view } = renderAutoRefresh();

  await advanceTo(10 * SECOND);
  expect(requestTimes(SLOW_CHART_ID)).toEqual([10 * SECOND]);
  await advanceTo(10 * SECOND + 100);
  expect(store.getState().charts[SLOW_CHART_ID].chartStatus).toBe('success');

  await advanceTo(21 * SECOND);
  const times = requestTimes(SLOW_CHART_ID);
  expect(times).toHaveLength(2);
  expect(times[1]).toBeLessThan(20 * SECOND + 100);

  view.unmount();
});

test('with async queries on, auto-refresh keeps the async request path and its interval', async () => {
  setFeatureFlags({ [FeatureFlag.GlobalAsyncQueries]: true });
  const waitForAsyncData = jest
    .spyOn(asyncEvent, 'waitForAsyncData')
    .mockResolvedValue([{ data: [], rowcount: 0 }]);
  const asyncRequestTimes: number[] = [];
  fetchMock.post(
    CHART_DATA_ROUTE,
    () => {
      asyncRequestTimes.push(Date.now());
      return { status: 202, body: { task_ids: ['task-1'] } };
    },
    { name: CHART_DATA_ROUTE },
  );
  const { store, view } = renderAutoRefresh();

  await advanceTo(10 * SECOND + 100);
  expect(asyncRequestTimes).toEqual([10 * SECOND]);
  expect(waitForAsyncData).toHaveBeenCalledTimes(1);
  expect(store.getState().charts[SLOW_CHART_ID].chartStatus).toBe('success');
  const [{ options }] = fetchMock.callHistory.calls(CHART_DATA_ROUTE);
  expect(JSON.parse(String(options.body))).toMatchObject({ async_mode: true });

  await advanceTo(21 * SECOND);
  expect(asyncRequestTimes).toHaveLength(2);

  view.unmount();
});
