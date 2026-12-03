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
import URI from 'urijs';
import fetchMock from 'fetch-mock';
import { QueryFormData, SupersetClient } from '@superset-ui/core';
import * as exploreUtils from 'src/explore/exploreUtils';
import { getChartDataRequest } from 'src/components/Chart/chartAction';

const CHART_DATA_URL = '/api/v1/chart/data';
const OTHER_URL = '/api/v1/other/';

const formData = {
  slice_id: 1,
  viz_type: 'table',
  datasource: '1__table',
} as QueryFormData;

beforeEach(() => {
  SupersetClient.configure({
    protocol: 'http:',
    host: 'localhost',
    csrfToken: '1234',
    fetchRetryOptions: { retries: 3, retryDelay: 0, retryOn: [504] },
  }).init();
  jest
    .spyOn(exploreUtils, 'getChartDataUri')
    .mockImplementation(({ qs }: { qs?: Record<string, unknown> }) =>
      URI(CHART_DATA_URL).query(qs || {}),
    );
  jest.spyOn(exploreUtils, 'buildV1ChartDataPayload').mockResolvedValue({
    queries: [],
  } as unknown as Awaited<
    ReturnType<typeof exploreUtils.buildV1ChartDataPayload>
  >);
  fetchMock.post(`glob:*${CHART_DATA_URL}*`, 504, { name: 'chartData' });
  fetchMock.post(`glob:*${OTHER_URL}*`, 504, { name: 'other' });
});

afterEach(() => {
  jest.restoreAllMocks();
  fetchMock.clearHistory().removeRoutes();
});

test('a chart data request answered 504 is sent once and not retried', async () => {
  await expect(getChartDataRequest({ formData })).rejects.toMatchObject({
    status: 504,
  });
  expect(fetchMock.callHistory.calls('chartData')).toHaveLength(1);
});

test('other requests answered 504 keep the configured retries', async () => {
  await expect(
    SupersetClient.post({ endpoint: OTHER_URL }),
  ).rejects.toMatchObject({ status: 504 });
  expect(fetchMock.callHistory.calls('other')).toHaveLength(4);
});
