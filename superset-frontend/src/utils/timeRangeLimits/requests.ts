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
import {
  getClientErrorObject,
  SupersetClient,
  type Level,
  type ResolvedTimeRange,
  type TimeRangeRequestOptions,
} from '@superset-ui/core';
import type { Dayjs } from '@superset-ui/core/utils/dates';
import {
  type EffectiveLimits,
  type LimitFailure,
  type LimitText,
  parseServerDate,
  type ServerFailure,
  type ServerLimits,
  type ServerLimitText,
  toFailure,
  toLimits,
  toLimitText,
} from './rules';

export type LimitCheck = { timeRange: string; seeded?: boolean } & (
  | { status: 'error'; message: string }
  | { status: 'unavailable' }
  | {
      status: 'checked';
      range: ResolvedTimeRange;
      /** The limits, worded for a range with no end. */
      limits: EffectiveLimits;
      /** The limits worded for this range's end. */
      rangeLimits: LimitText;
      today: Dayjs;
      failures: LimitFailure[];
    }
);

/** A limits check fails fast instead of holding the picker or the chart. */
export const LIMIT_REQUEST_OPTIONS: TimeRangeRequestOptions = {
  timeout: 10000,
  fetchRetryOptions: { retries: 0 },
};

type CheckedRange = ServerLimitText & {
  time_range: string;
  status: 'checked';
  since: string | null;
  until: string | null;
  failures: ServerFailure[];
};

/** `POST /api/v1/time_range_limits/check/` */
export type TimeRangeCheckResult = {
  now: string;
  today: string;
  timezone: string;
  unavailable: boolean;
  limits: ServerLimits | null;
  ranges: (
    | CheckedRange
    | { time_range: string; status: 'error'; message: string }
  )[];
};

type FailedCall =
  | { status: 'error'; message: string }
  | { status: 'unavailable' };

async function failedCall(response: unknown): Promise<FailedCall> {
  if (!response) {
    return { status: 'unavailable' };
  }
  const { status, statusText } = response as {
    status?: number;
    statusText?: string;
  };
  if (statusText === 'timeout' || (status ?? 0) >= 500) {
    return { status: 'unavailable' };
  }
  try {
    const clientError = await getClientErrorObject(
      response as Parameters<typeof getClientErrorObject>[0],
    );
    return {
      status: 'error',
      message: String(clientError.message || clientError.error || statusText),
    };
  } catch {
    return { status: 'unavailable' };
  }
}

/**
 * Judge `timeRanges` against `levels` on the server: each resolved as
 * `/api/v1/time_range/` resolves it, with every rule it breaks and its
 * limit line. A call that times out, gets no answer or a 5xx is unavailable
 * for every range; another failed call is an error for every range.
 */
export async function checkTimeRanges(
  timeRanges: string[],
  levels: Level[],
): Promise<LimitCheck[]> {
  let result: TimeRangeCheckResult;
  try {
    const { json } = await SupersetClient.post({
      endpoint: '/api/v1/time_range_limits/check/',
      jsonPayload: { levels, time_ranges: timeRanges },
      ...LIMIT_REQUEST_OPTIONS,
    });
    ({ result } = json as { result: TimeRangeCheckResult });
  } catch (response) {
    const failed = await failedCall(response);
    return timeRanges.map(timeRange => ({ timeRange, ...failed }));
  }
  const today = parseServerDate(result?.today);
  if (!result || !today || result.unavailable || !result.limits) {
    return timeRanges.map(timeRange => ({ timeRange, status: 'unavailable' }));
  }
  const limits = toLimits(result.limits);
  return timeRanges.map((timeRange, index): LimitCheck => {
    const range = result.ranges[index];
    if (!range) {
      return { timeRange, status: 'unavailable' };
    }
    if (range.status === 'error') {
      return { timeRange, status: 'error', message: range.message };
    }
    return {
      timeRange,
      status: 'checked',
      range: { since: range.since, until: range.until },
      limits,
      rangeLimits: toLimitText(range),
      today,
      failures: range.failures.map(toFailure),
    };
  });
}

export async function checkTimeRange(
  timeRange: string,
  levels: Level[],
): Promise<LimitCheck> {
  const [check] = await checkTimeRanges([timeRange], levels);
  return check;
}
