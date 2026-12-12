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
import { SupersetClient, type QueryContext } from '@superset-ui/core';
import {
  type Bound,
  type LimitFailure,
  type ServerBound,
  type ServerFailure,
  toBound,
  toFailure,
} from './rules';
import { LIMIT_REQUEST_OPTIONS } from './requests';

/*
 * The date ranges each chart's data request will be checked against, and the
 * server's judgement of them, from `POST
 * /api/v1/time_range_limits/chart_ranges/`. The browser only reads it.
 */

export const CHART_RANGES_MAX_CHARTS = 50;

export type ChartRangeSource = {
  kind:
    | 'time_range'
    | 'adhoc_filter'
    | 'granularity'
    | 'time_comparison'
    | 'time_shift'
    | 'series_limit';
  query_index: number;
  index: number | null;
};

export type ChartRange = {
  since: string | null;
  until: string | null;
  time_offset: string | null;
  source: ChartRangeSource[] | null;
};

/** The status and JSON body the chart's own data route answers with. */
export type ChartRangesError = {
  status: number;
  body: Record<string, unknown>;
};

/**
 * The body the chart sends to `/api/v1/chart/data`. `open_time_filter`: an
 * empty Time Range filter is in scope, so the chart is judged with an open
 * range too.
 */
export type ChartRangesEntry = {
  key: string;
  query_context: QueryContext;
  open_time_filter?: boolean;
};

type ServerJudgement = {
  status: 'valid' | 'invalid' | 'unbounded' | 'unavailable';
  failures: (ServerFailure & { range: ChartRange })[];
  earliest_start: ServerBound | null;
};

export type ChartRangesAnswer =
  | {
      key: string;
      status: 'ok';
      ranges: ChartRange[];
      dataset_id: number | null;
      dashboard_id: number | null;
      non_temporal?: boolean;
      judgement?: ServerJudgement;
    }
  | { key: string; status: 'error'; error: ChartRangesError };

export type ChartRangesResult = {
  now: string;
  today: string;
  timezone: string;
  charts: ChartRangesAnswer[];
};

/** One call of `fetchChartRanges`: the keys it sent and its result. */
export type ChartRangesCall = { keys: string[] } & (
  | { result: ChartRangesResult }
  | { failed: true }
);

/**
 * Ask the server for the ranges of every entry, in calls of at most
 * `CHART_RANGES_MAX_CHARTS`. Never throws: a call that fails is `failed`.
 */
export async function fetchChartRanges(
  entries: ChartRangesEntry[],
): Promise<ChartRangesCall[]> {
  const batches: ChartRangesEntry[][] = [];
  for (
    let start = 0;
    start < entries.length;
    start += CHART_RANGES_MAX_CHARTS
  ) {
    batches.push(entries.slice(start, start + CHART_RANGES_MAX_CHARTS));
  }
  return Promise.all(
    batches.map(async (batch): Promise<ChartRangesCall> => {
      const keys = batch.map(entry => entry.key);
      try {
        const { json } = await SupersetClient.post({
          endpoint: '/api/v1/time_range_limits/chart_ranges/',
          jsonPayload: { charts: batch },
          ...LIMIT_REQUEST_OPTIONS,
        });
        const result = json?.result as ChartRangesResult | undefined;
        if (!result || !Array.isArray(result.charts)) {
          return { keys, failed: true };
        }
        return { keys, result };
      } catch {
        return { keys, failed: true };
      }
    }),
  );
}

export type ChartRangeFailure = LimitFailure & { range: ChartRange };

export type ChartRangesJudgement =
  | { status: 'valid'; nonTemporal?: boolean }
  | { status: 'invalid'; failures: ChartRangeFailure[] }
  | { status: 'unbounded'; failures: ChartRangeFailure[] }
  | { status: 'error'; error: ChartRangesError }
  | { status: 'unavailable' };

/** Whether the server verified a request without temporal columns or ranges. */
export const isNonTemporalAnswer = (answer: ChartRangesAnswer | undefined) =>
  answer?.status === 'ok' &&
  answer.non_temporal === true &&
  Array.isArray(answer.ranges) &&
  answer.ranges.length === 0;

const answerOf = (calls: ChartRangesCall[], key: string) => {
  const call = calls.find(item => item.keys.includes(key));
  return call && 'result' in call
    ? call.result.charts.find(item => item.key === key)
    : undefined;
};

function judgementOf(answer: ChartRangesAnswer): ChartRangesJudgement {
  if (answer.status === 'error') {
    return { status: 'error', error: answer.error };
  }
  if (isNonTemporalAnswer(answer)) {
    return { status: 'valid', nonTemporal: true };
  }
  const { judgement } = answer;
  if (!judgement) {
    return { status: 'unavailable' };
  }
  if (judgement.status === 'invalid' || judgement.status === 'unbounded') {
    return {
      status: judgement.status,
      failures: judgement.failures.map(({ range, ...failure }) => ({
        ...toFailure(failure),
        range,
      })),
    };
  }
  return { status: judgement.status };
}

/**
 * Each chart of `fetchChartRanges`' calls as the server judged it, with the
 * limits its data route applies. Every chart of a failed call is
 * `unavailable`; a chart the server couldn't read gets its route's `error`.
 */
export function judgeChartRanges(
  calls: ChartRangesCall[],
): Record<string, ChartRangesJudgement> {
  const judgements: Record<string, ChartRangesJudgement> = {};
  calls.forEach(call => {
    call.keys.forEach(key => {
      judgements[key] = { status: 'unavailable' };
    });
    if ('result' in call) {
      call.result.charts.forEach(answer => {
        judgements[answer.key] = judgementOf(answer);
      });
    }
  });
  return judgements;
}

/** The earliest start the server judged the chart `key` with, if any. */
export function chartEarliestStart(
  calls: ChartRangesCall[],
  key: string,
): Bound | null {
  const answer = answerOf(calls, key);
  return answer?.status === 'ok'
    ? toBound(answer.judgement?.earliest_start ?? null)
    : null;
}
