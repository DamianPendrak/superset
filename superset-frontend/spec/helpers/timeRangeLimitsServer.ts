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
import type { Level } from '@superset-ui/core';
import type {
  ServerBound,
  ServerFailure,
  ServerLimit,
  ServerLimits,
  ServerLimitText,
  TimeRangeCheckResult,
} from 'src/utils/timeRangeLimits';

/*
 * The time range limits answers of the server, for tests. The server judges
 * (superset/time_range_limits/judge.py, tested in
 * tests/unit_tests/utils/test_time_range_judge.py); a browser test only
 * checks how its answer is shown, so it states the answer it expects.
 */

export const CHECK_URL = 'glob:*/api/v1/time_range_limits/check/';

/** A rule as the server describes it, e.g. `serverLimit(3, 'P1M', '3 months')`. */
export function serverLimit(
  quantity: number,
  timeGrain: string,
  label: string,
  source: ServerLimit['source'] = 'global',
): ServerLimit {
  const subDay = timeGrain.startsWith('PT');
  const unit = (
    {
      D: 'day',
      W: 'week',
      M: subDay ? 'minute' : 'month',
      Y: 'year',
      H: 'hour',
      S: 'second',
    } as const
  )[timeGrain.slice(-1) as 'D' | 'W' | 'M' | 'Y' | 'H' | 'S'];
  return {
    source,
    quantity,
    time_grain: timeGrain,
    count: Number(/\d+/.exec(timeGrain)?.[0] ?? 1),
    unit: unit ?? 'day',
    sub_day: subDay,
    label,
  };
}

/** A resolved look-back or look-forward bound and its calendar day reason. */
export const serverBound = (
  value: string,
  limit: ServerLimit,
  dayReason: string,
): ServerBound => ({ value, limit, day_reason: dayReason });

/** The limits in words; `line` and `dashboardLine` default to empty. */
const limitText = ({
  span = null,
  parts = '',
  line = '',
  dashboardLine = '',
}: {
  span?: ServerLimitText['span'];
  parts?: string;
  line?: string;
  dashboardLine?: string;
} = {}): ServerLimitText => ({
  span,
  parts,
  line,
  dashboard_line: dashboardLine,
});

/** Resolved limits; no rule by default. */
export const serverLimits = ({
  maxSpan = [],
  earliestStart = null,
  latestEnd = null,
  ...text
}: {
  maxSpan?: ServerLimit[];
  earliestStart?: ServerBound | null;
  latestEnd?: ServerBound | null;
} & Parameters<typeof limitText>[0] = {}): ServerLimits => ({
  max_span: maxSpan,
  earliest_start: earliestStart,
  latest_end: latestEnd,
  ...limitText(text),
});

/** One failure of a range; `plain_message` defaults to `message`. */
export const serverFailure = (
  failure: Pick<ServerFailure, 'reason' | 'message'> & Partial<ServerFailure>,
): ServerFailure => ({
  rule: null,
  field: 'range',
  source: failure.limit?.source ?? null,
  limit: null,
  bound: null,
  plain_message: failure.message,
  length: null,
  ...failure,
});

/** A rule's failure from its limit and the length, start or end it names. */
const ruleFailure =
  (
    failure: Pick<ServerFailure, 'reason' | 'rule' | 'field'>,
    message: (value: string, limit: ServerLimit) => string,
  ) =>
  (
    limit: ServerLimit,
    value: string,
    extra: Partial<ServerFailure> = {},
  ): ServerFailure =>
    serverFailure({
      ...failure,
      limit,
      length: failure.rule === 'max_span' ? value : null,
      message: message(value, limit),
      ...extra,
    });

export const spanFailure = ruleFailure(
  { reason: 'MAX_SPAN_EXCEEDED', rule: 'max_span', field: 'range' },
  (length, { label }) =>
    `Range can't be longer than ${label}. This one is ${length}.`,
);

export const lookBackFailure = ruleFailure(
  { reason: 'MAX_LOOK_BACK_EXCEEDED', rule: 'max_look_back', field: 'start' },
  start => `Start can't be earlier than ${start}.`,
);

export const lookForwardFailure = ruleFailure(
  {
    reason: 'MAX_LOOK_FORWARD_EXCEEDED',
    rule: 'max_look_forward',
    field: 'end',
  },
  end => `End can't be later than ${end}.`,
);

export const unboundedFailure = (
  message = 'Choose a start and an end date. Time range limits are on.',
  extra: Partial<ServerFailure> = {},
): ServerFailure =>
  serverFailure({ reason: 'UNBOUNDED_RANGE', message, ...extra });

/** What the server answers for one time range. */
export type RangeAnswer =
  | ({
      since: string | null;
      until: string | null;
      failures?: ServerFailure[];
    } & Parameters<typeof limitText>[0])
  | { error: string };

/**
 * Answer `POST /api/v1/time_range_limits/check/` with `answer(timeRange,
 * levels)` for each time range of a call, and `limits` (or
 * `limitsFor(levels)`) as the resolved limits. Returns the mock's route name.
 */
export function mockTimeRangeCheck(
  answer: (timeRange: string, levels: Level[]) => RangeAnswer,
  {
    limits = serverLimits(),
    limitsFor,
    now = '2025-05-31T14:30:00',
    today = '2025-05-31T00:00:00',
    unavailable = false,
    delayFor,
  }: {
    limits?: ServerLimits;
    limitsFor?: (levels: Level[]) => ServerLimits;
    now?: string;
    today?: string;
    unavailable?: boolean;
    /**
     * Milliseconds to hold the answer to a call for these time ranges, or a
     * promise the answer waits for.
     */
    delayFor?: (timeRanges: string[]) => number | Promise<unknown>;
  } = {},
): string {
  fetchMock.post(
    CHECK_URL,
    async ({ options }) => {
      const { levels, time_ranges: timeRanges } = JSON.parse(
        String(options.body),
      ) as { levels: Level[]; time_ranges: string[] };
      const delay = delayFor?.(timeRanges) ?? 0;
      if (typeof delay !== 'number') {
        await delay;
      } else if (delay) {
        await new Promise(done => setTimeout(done, delay));
      }
      const result: TimeRangeCheckResult = {
        now,
        today,
        timezone: 'UTC',
        unavailable,
        limits: unavailable ? null : (limitsFor?.(levels) ?? limits),
        ranges: unavailable
          ? []
          : timeRanges.map(timeRange => {
              const found = answer(timeRange, levels);
              if ('error' in found) {
                return {
                  time_range: timeRange,
                  status: 'error' as const,
                  message: found.error,
                };
              }
              const { since, until, failures = [], ...text } = found;
              return {
                time_range: timeRange,
                status: 'checked' as const,
                since,
                until,
                failures,
                ...limitText(text),
              };
            }),
      };
      return { result };
    },
    { name: 'time-range-check' },
  );
  return 'time-range-check';
}

/** The time ranges each check call sent, in order. */
export const checkedTimeRanges = (): string[][] =>
  fetchMock.callHistory
    .calls(CHECK_URL)
    .map(
      call =>
        (JSON.parse(String(call.options.body)) as { time_ranges: string[] })
          .time_ranges,
    );
