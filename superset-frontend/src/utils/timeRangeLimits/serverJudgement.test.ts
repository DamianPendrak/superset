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
import fetchMock from 'fetch-mock';
import { DatasourceType, SupersetClient } from '@superset-ui/core';
import { extendedDayjs } from '@superset-ui/core/utils/dates';
import {
  lookBackFailure,
  mockTimeRangeCheck,
  serverBound,
  serverLimit,
  serverLimits,
  spanFailure,
  unboundedFailure,
} from 'spec/helpers/timeRangeLimitsServer';
import {
  allowedUnits,
  CHART_RANGES_MAX_CHARTS,
  ChartRangesEntry,
  chartEarliestStart,
  checkTimeRange,
  checkTimeRanges,
  completeRule,
  dashboardLimitLevels,
  describeFailure,
  describeFirstFailure,
  describeLimits,
  disabledDayReason,
  fetchChartRanges,
  hasLimits,
  isEndDayDisabled,
  isStartDayDisabled,
  judgeChartRanges,
  Level,
  NO_LIMITS,
  Policy,
  ruleShapeErrors,
  tableDatasetId,
  toFailure,
  toLimits,
} from '.';

// The server's answers below are what superset/time_range_limits/judge.py
// sends; tests/unit_tests/utils/test_time_range_judge.py checks the judging.

const TODAY = '2025-05-31T00:00:00';
const NOW = '2025-05-31T14:30:00';

const LOOK_BACK = serverBound(
  '2024-04-30T00:00:00',
  serverLimit(13, 'P1M', '13 months'),
  'Before the earliest start allowed (Apr 30, 2024)',
);
const NO_FUTURE = serverBound(
  '2025-06-01T00:00:00',
  serverLimit(0, 'P1D', '0 days'),
  'After today',
);
const SPAN = serverLimit(3, 'P1M', '3 months');
const LIMITS = serverLimits({
  maxSpan: [SPAN],
  earliestStart: LOOK_BACK,
  latestEnd: NO_FUTURE,
  span: { limit: SPAN, start: '2025-02-28T00:00:00' },
  parts: 'up to 3 months, within the last 13 months, no future dates',
  line: 'Admin limit: up to 3 months, within the last 13 months, no future dates.',
  dashboardLine:
    'Limit on this dashboard: up to 3 months, within the last 13 months, no future dates',
});
const SPAN_FAILURE = spanFailure(
  serverLimit(90, 'P1D', '90 days', 'dashboard'),
  '366 days',
  { bound: '2024-10-03T00:00:00' },
);

const policy = (rules: Partial<Policy> = {}): Policy => ({
  max_span: null,
  max_look_back: null,
  max_look_forward: null,
  ...rules,
});

test.each([
  ['5__table', 5],
  ['5__query', null],
  ['5__semantic_view', null],
  ['', null],
  [undefined, null],
  ['x__table', null],
])('tableDatasetId(%p) is %p', (key, id) => {
  expect(tableDatasetId(key)).toBe(id);
});

test('hasLimits is false without a level that sets a rule', () => {
  const nine = policy({ max_span: { quantity: 9, time_grain: 'P1W' } });

  expect(hasLimits([])).toBe(false);
  expect(
    hasLimits([
      { source: 'global', policy: null },
      { source: 'dashboard', policy: policy() },
    ]),
  ).toBe(false);
  expect(
    hasLimits([
      { source: 'global', policy: null },
      { source: 'dataset', policy: nine },
    ]),
  ).toBe(true);
});

test('dashboardLimitLevels: global, each dataset, then dashboard', () => {
  const span = policy({ max_span: { quantity: 4, time_grain: 'P1W' } });
  const levels = dashboardLimitLevels({
    global: policy(),
    dashboard: span,
    datasets: [{ id: 7, name: 'calls', policy: span }],
  });

  expect(levels.map(level => level.source)).toEqual([
    'global',
    'dataset',
    'dashboard',
  ]);
  expect(hasLimits(levels)).toBe(true);
});

test('toLimits reads the server limits as dates and camel case', () => {
  const limits = toLimits(LIMITS);

  expect(limits.earliestStart?.value.format('YYYY-MM-DDTHH:mm:ss')).toBe(
    LOOK_BACK.value,
  );
  expect(limits.earliestStart?.limit).toEqual({
    source: 'global',
    quantity: 13,
    time_grain: 'P1M',
    count: 1,
    unit: 'month',
    subDay: false,
    label: '13 months',
  });
  expect(limits.latestEnd?.dayReason).toBe('After today');
  expect(limits.span?.limit.label).toBe('3 months');
  expect(limits.dashboardLine).toBe(LIMITS.dashboard_line);
});

test('toFailure keeps the server message, length and bound', () => {
  const failure = toFailure(SPAN_FAILURE);

  expect(failure).toMatchObject({
    reason: 'MAX_SPAN_EXCEEDED',
    field: 'range',
    message: "Range can't be longer than 90 days. This one is 366 days.",
    length: '366 days',
  });
  expect(failure.bound?.format('YYYY-MM-DD')).toBe('2024-10-03');
  expect(toFailure({ ...SPAN_FAILURE, bound: null }).bound).toBeUndefined();
});

test('describeFailure says "End is required on this dashboard" for a blank end on a dashboard only', () => {
  const blankEnd = toFailure(
    unboundedFailure('An end date is required.', { field: 'end' }),
  );

  expect(describeFailure(blankEnd, true)).toBe(
    'End is required on this dashboard',
  );
  expect(describeFailure(blankEnd)).toBe('An end date is required.');
  expect(describeFailure({ ...blankEnd, field: 'range' }, true)).toBe(
    'An end date is required.',
  );
});

test('describeFirstFailure gives the dashboard span text on a dashboard, with the length when asked', () => {
  const failures = [
    toFailure(SPAN_FAILURE),
    toFailure(lookBackFailure(LOOK_BACK.limit, 'Apr 30, 2024 (13 months ago)')),
  ];

  expect(describeFirstFailure(failures, true)).toBe(
    'Longer than this dashboard allows (90 days)',
  );
  expect(describeFirstFailure(failures, true, true)).toBe(
    '366 days, longer than this dashboard allows (90 days)',
  );
  expect(describeFirstFailure(failures, false, true)).toBe(
    "Range can't be longer than 90 days. This one is 366 days.",
  );
  expect(describeFirstFailure(failures.slice(1), true)).toBe(
    "Start can't be earlier than Apr 30, 2024 (13 months ago).",
  );
  expect(describeFirstFailure([], true)).toBeUndefined();
});

test('describeLimits picks the line for the screen, with the time zone sentence', () => {
  const limits = toLimits(LIMITS);

  expect(describeLimits(limits, 'Europe/Warsaw')).toEqual({
    line: LIMITS.line,
    timezone: 'Times in Europe/Warsaw.',
  });
  expect(describeLimits(limits, undefined, true)).toEqual({
    line: LIMITS.dashboard_line,
    timezone: '',
  });
  expect(describeLimits(NO_LIMITS, 'CET', true)).toEqual({
    line: '',
    timezone: '',
  });
});

// Calendar cells are browser-local; the same wall-clock day must give the
// same answer whatever the time of day of the cell.
test.each([
  ['2024-04-29', 'start', LOOK_BACK.day_reason],
  ['2024-04-29', 'end', LOOK_BACK.day_reason],
  ['2024-04-30', 'start', null],
  ['2025-05-31', 'start', null],
  ['2025-06-01', 'start', 'After today'],
  ['2025-06-01', 'end', null],
  ['2025-06-02', 'end', 'After today'],
] as const)(
  'calendar day %s in the %s calendar is greyed with %p',
  (day, calendar, reason) => {
    const limits = toLimits(LIMITS);
    const results = ['T00:00:00', 'T23:59:59'].map(time =>
      disabledDayReason(extendedDayjs(`${day}${time}`), limits, calendar),
    );

    expect(results).toEqual([reason, reason]);
  },
);

test('a partial earliest-start day stays open, and no bound greys nothing', () => {
  const hours = toLimits({
    ...LIMITS,
    latest_end: null,
    earliest_start: serverBound(
      '2025-05-30T02:30:00',
      serverLimit(36, 'PT1H', '36 hours'),
      'Before the earliest start allowed (May 30, 2025 02:30)',
    ),
  });

  expect(isStartDayDisabled(extendedDayjs('2025-05-29T12:00:00'), hours)).toBe(
    true,
  );
  expect(isStartDayDisabled(extendedDayjs('2025-05-30T12:00:00'), hours)).toBe(
    false,
  );
  expect(isEndDayDisabled(extendedDayjs('2020-01-01'), NO_LIMITS)).toBe(false);
});

const CHART_RANGES_URL = 'glob:*/api/v1/time_range_limits/chart_ranges/';

const withClient = async (run: () => Promise<void>) => {
  fetchMock.mockGlobal();
  fetchMock.get('glob:*/api/v1/security/csrf_token/', { result: 'token' });
  SupersetClient.reset();
  await SupersetClient.configure({
    protocol: 'http:',
    host: 'localhost',
  }).init();
  try {
    await run();
  } finally {
    fetchMock.hardReset();
  }
};

const LEVELS: Level[] = [
  {
    source: 'global',
    policy: policy({ max_span: { quantity: 60, time_grain: 'P1D' } }),
  },
];

test('checkTimeRanges sends the levels and ranges, and reads each answer', async () => {
  await withClient(async () => {
    const post = jest.spyOn(SupersetClient, 'post');
    mockTimeRangeCheck(
      timeRange =>
        timeRange === 'Last week'
          ? {
              since: '2025-05-24T00:00:00',
              until: TODAY,
              line: 'Admin limit: up to 60 days.',
              dashboardLine: 'Limit on this dashboard: up to 60 days',
            }
          : { error: `Unexpected time range: ${timeRange}` },
      { limits: LIMITS },
    );

    const [lastWeek, nonsense] = await checkTimeRanges(
      ['Last week', 'nonsense'],
      LEVELS,
    );

    expect(post.mock.calls[0][0]).toMatchObject({
      endpoint: '/api/v1/time_range_limits/check/',
      jsonPayload: { levels: LEVELS, time_ranges: ['Last week', 'nonsense'] },
      timeout: 10000,
      fetchRetryOptions: { retries: 0 },
    });
    expect(lastWeek).toMatchObject({
      timeRange: 'Last week',
      status: 'checked',
      range: { since: '2025-05-24T00:00:00', until: TODAY },
      failures: [],
      rangeLimits: { line: 'Admin limit: up to 60 days.' },
    });
    expect(lastWeek.status === 'checked' && lastWeek.limits.line).toBe(
      LIMITS.line,
    );
    expect(nonsense).toEqual({
      timeRange: 'nonsense',
      status: 'error',
      message: 'Unexpected time range: nonsense',
    });
    post.mockRestore();
  });
});

test('checkTimeRange: a rule with no known length is an unavailable check', async () => {
  await withClient(async () => {
    mockTimeRangeCheck(() => ({ since: null, until: null }), {
      unavailable: true,
    });

    expect(await checkTimeRange('Last week', LEVELS)).toEqual({
      timeRange: 'Last week',
      status: 'unavailable',
    });
  });
});

test.each([
  [{ error: 'Request timed out', statusText: 'timeout' }, null],
  [{ statusText: 'Service Unavailable', status: 503 }, null],
  [null, null],
  [{ statusText: 'Bad Request', status: 400 }, 'Bad Request'],
  [{ error: 'Server error', statusText: 'Bad Gateway' }, 'Bad Gateway'],
])(
  'checkTimeRange: a failed call %o is unavailable, or an error %s',
  async (rejection, message) => {
    const post = jest
      .spyOn(SupersetClient, 'post')
      .mockRejectedValue(rejection);

    expect(await checkTimeRange('Last week', LEVELS)).toEqual(
      message === null
        ? { timeRange: 'Last week', status: 'unavailable' }
        : { timeRange: 'Last week', status: 'error', message },
    );
    post.mockRestore();
  },
);

const entries = (count: number): ChartRangesEntry[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `c${index}`,
    query_context: {
      datasource: { id: 7, type: DatasourceType.Table },
      force: false,
      result_type: 'full',
      result_format: 'json',
      queries: [],
    },
  }));

const chartAnswer = (charts: ChartRangesEntry[]) => ({
  result: {
    now: NOW,
    today: TODAY,
    timezone: 'UTC',
    charts: charts.map(chart => ({
      key: chart.key,
      status: 'ok',
      ranges: [],
      dataset_id: 7,
      dashboard_id: null,
      judgement: { status: 'valid', failures: [], earliest_start: null },
    })),
  },
});

test.each([
  [50, [50]],
  [51, [50, 1]],
  [230, [50, 50, 50, 50, 30]],
])('fetchChartRanges: %i entries go in calls of %j', async (count, sizes) => {
  await withClient(async () => {
    fetchMock.post(CHART_RANGES_URL, ({ options }) =>
      chartAnswer(JSON.parse(String(options.body)).charts),
    );

    const calls = await fetchChartRanges(entries(count));

    expect(CHART_RANGES_MAX_CHARTS).toBe(50);
    expect(calls.map(item => item.keys.length)).toEqual(sizes);
  });
});

test('fetchChartRanges: a failed call fails only its own keys', async () => {
  await withClient(async () => {
    let count = 0;
    fetchMock.post(CHART_RANGES_URL, ({ options }) => {
      count += 1;
      return count === 2
        ? { status: 500, body: { errors: [] } }
        : chartAnswer(JSON.parse(String(options.body)).charts);
    });

    const calls = await fetchChartRanges(entries(150));
    const judgements = judgeChartRanges(calls);

    expect('failed' in calls[1]).toBe(true);
    expect(judgements.c0).toEqual({ status: 'valid' });
    expect(judgements.c70).toEqual({ status: 'unavailable' });
    expect(judgements.c120).toEqual({ status: 'valid' });
    expect(await fetchChartRanges([])).toEqual([]);
  });
});

test("judgeChartRanges reads each chart's server judgement", () => {
  const range = {
    since: null,
    until: null,
    time_offset: null,
    source: [{ kind: 'time_range' as const, query_index: 0, index: null }],
  };
  const chart = { status: 'ok' as const, ranges: [], dataset_id: 7 };
  const forbidden = { status: 403, body: { message: 'Forbidden' } };
  const calls = [
    {
      keys: ['open', 'bad', 'flat', 'gone', 'none'],
      result: {
        now: NOW,
        today: TODAY,
        timezone: 'UTC',
        charts: [
          {
            ...chart,
            key: 'open',
            dashboard_id: 1,
            judgement: {
              status: 'unbounded' as const,
              failures: [{ ...unboundedFailure(), range }],
              earliest_start: LOOK_BACK,
            },
          },
          { key: 'bad', status: 'error' as const, error: forbidden },
          { ...chart, key: 'flat', dashboard_id: null, non_temporal: true },
          {
            ...chart,
            key: 'gone',
            dashboard_id: null,
            judgement: {
              status: 'unavailable' as const,
              failures: [],
              earliest_start: null,
            },
          },
        ],
      },
    },
  ];

  const judgements = judgeChartRanges(calls);

  expect(judgements.open).toMatchObject({
    status: 'unbounded',
    failures: [{ reason: 'UNBOUNDED_RANGE', range }],
  });
  expect(judgements.bad).toEqual({ status: 'error', error: forbidden });
  expect(judgements.flat).toEqual({ status: 'valid', nonTemporal: true });
  expect(judgements.gone).toEqual({ status: 'unavailable' });
  expect(judgements.none).toEqual({ status: 'unavailable' });
  expect(chartEarliestStart(calls, 'open')?.dayReason).toBe(
    LOOK_BACK.day_reason,
  );
  expect(chartEarliestStart(calls, 'bad')).toBeNull();
});

const GRAINS = [
  { value: 'PT1S', label: 'Second' },
  { value: 'PT1H', label: 'Hour' },
  { value: 'P1D', label: 'Day' },
  { value: 'P1W', label: 'Week' },
];

test('allowedUnits keeps sub-day units under a sub-day global rule', () => {
  const values = (units: { value: string }[]) => units.map(unit => unit.value);

  expect(allowedUnits({ quantity: 1, time_grain: 'P1Y' }, GRAINS)).toEqual(
    GRAINS,
  );
  expect(
    values(allowedUnits({ quantity: 6, time_grain: 'PT1H' }, GRAINS)),
  ).toEqual(['PT1S', 'PT1H']);
  expect(
    values(allowedUnits({ quantity: 1, time_grain: 'PT0.5H' }, GRAINS)),
  ).toEqual(['PT1S', 'PT1H']);
  expect(allowedUnits(null, GRAINS, 'P1X').at(-1)).toEqual({
    value: 'P1X',
    label: 'P1X',
  });
  expect(allowedUnits(null, [], 'P1D', { P1D: 'Day' })).toEqual([
    { value: 'P1D', label: 'Day' },
  ]);
});

test('completeRule keeps only a rule with a quantity and a unit', () => {
  expect(completeRule({ quantity: 0, time_grain: 'P1D' })).toEqual({
    quantity: 0,
    time_grain: 'P1D',
  });
  expect(completeRule({ quantity: 3, time_grain: null })).toBeNull();
});

test.each([
  ['max_span', 3, null, { time_grain: 'Select a unit.' }],
  ['max_span', 0, 'P1D', { quantity: 'Enter a whole number from 1 to 9999.' }],
  [
    'max_look_back',
    1.5,
    'P1D',
    { quantity: 'Enter a whole number from 0 to 9999.' },
  ],
  ['max_look_back', null, 'P1D', {}],
] as const)(
  'ruleShapeErrors(%s, %p %s) is %j',
  (rule, quantity, timeGrain, errors) => {
    expect(ruleShapeErrors(rule, { quantity, time_grain: timeGrain })).toEqual(
      errors,
    );
  },
);
