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
import { t } from '@apache-superset/core/translation';
import type {
  Level,
  Policy,
  Rule,
  Source,
  TimeRangeLimits,
} from '@superset-ui/core';
import { Dayjs, extendedDayjs } from '@superset-ui/core/utils/dates';

/*
 * Time range limits as the server resolved and judged them
 * (superset/time_range_limits/judge.py). The browser judges nothing: every
 * failure, bound, message and limit line comes from the server, read on the
 * naive server-local values it sends, so the browser clock and time zone
 * never take part.
 */

export type { Level, Policy, Rule, Source };

export type GrainUnit =
  | 'day'
  | 'week'
  | 'month'
  | 'year'
  | 'hour'
  | 'minute'
  | 'second';

export type Limit = { source: Source; quantity: number; time_grain: string };

/** A rule with its level, its length and its length in words. */
export type Constraint = Limit & {
  count: number;
  unit: GrainUnit;
  subDay: boolean;
  label: string;
};

/** A resolved bound, and why a calendar day past it can't be picked. */
export type Bound = { value: Dayjs; limit: Constraint; dayReason: string };

/** The span rule that binds at a range's end, and the earliest start it allows. */
export type BindingSpan = { limit: Constraint; start: Dayjs };

/** The limits in words for a range ending at one moment. */
export type LimitText = {
  span: BindingSpan | null;
  parts: string;
  line: string;
  dashboardLine: string;
};

export type EffectiveLimits = LimitText & {
  maxSpan: Constraint[];
  earliestStart: Bound | null;
  latestEnd: Bound | null;
};

/** The bounds a calendar greys days with. */
export type DayLimits = Pick<EffectiveLimits, 'earliestStart' | 'latestEnd'>;

export type LimitReason =
  | 'NO_VALID_RANGE'
  | 'UNBOUNDED_RANGE'
  | 'MAX_SPAN_EXCEEDED'
  | 'MAX_LOOK_BACK_EXCEEDED'
  | 'MAX_LOOK_FORWARD_EXCEEDED';

export type LimitField = 'range' | 'start' | 'end';

export type LimitFailure = {
  reason: LimitReason;
  rule: keyof Policy | null;
  field: LimitField;
  limit: Constraint | null;
  // The earliest start the span or look-back allows, or the exclusive latest
  // end the look-forward allows.
  bound?: Dayjs;
  message: string;
  /** The message off any dashboard, which Explore shows for an open range. */
  plainMessage: string;
  /** The range's length in the unit of the span rule it breaks. */
  length: string | null;
};

/* What the server sends. */

export type ServerLimit = Limit & {
  count: number;
  unit: GrainUnit;
  sub_day: boolean;
  label: string;
};

export type ServerBound = {
  value: string;
  limit: ServerLimit;
  day_reason: string;
};

export type ServerLimitText = {
  span: { limit: ServerLimit; start: string } | null;
  parts: string;
  line: string;
  dashboard_line: string;
};

export type ServerLimits = ServerLimitText & {
  max_span: ServerLimit[];
  earliest_start: ServerBound | null;
  latest_end: ServerBound | null;
};

export type ServerFailure = {
  reason: LimitReason;
  rule: keyof Policy | null;
  field: LimitField;
  source: Source | null;
  limit: ServerLimit | null;
  bound: string | null;
  message: string;
  plain_message: string;
  length: string | null;
};

export const RULE_NAMES: (keyof Policy)[] = [
  'max_span',
  'max_look_back',
  'max_look_forward',
];

export function parseServerDate(
  value: string | null | undefined,
): Dayjs | null {
  return value ? extendedDayjs.utc(value) : null;
}

export const toConstraint = ({
  sub_day: subDay,
  ...limit
}: ServerLimit): Constraint => ({ ...limit, subDay });

export const toBound = (bound: ServerBound | null): Bound | null =>
  bound && {
    value: extendedDayjs.utc(bound.value),
    limit: toConstraint(bound.limit),
    dayReason: bound.day_reason,
  };

export const toLimitText = (text: ServerLimitText): LimitText => ({
  span: text.span && {
    limit: toConstraint(text.span.limit),
    start: extendedDayjs.utc(text.span.start),
  },
  parts: text.parts,
  line: text.line,
  dashboardLine: text.dashboard_line,
});

export const toLimits = (limits: ServerLimits): EffectiveLimits => ({
  ...toLimitText(limits),
  maxSpan: limits.max_span.map(toConstraint),
  earliestStart: toBound(limits.earliest_start),
  latestEnd: toBound(limits.latest_end),
});

export const toFailure = (failure: ServerFailure): LimitFailure => ({
  reason: failure.reason,
  rule: failure.rule,
  field: failure.field,
  limit: failure.limit && toConstraint(failure.limit),
  ...(failure.bound && { bound: extendedDayjs.utc(failure.bound) }),
  message: failure.message,
  plainMessage: failure.plain_message,
  length: failure.length,
});

export const NO_LIMITS: EffectiveLimits = {
  maxSpan: [],
  earliestStart: null,
  latestEnd: null,
  span: null,
  parts: '',
  line: '',
  dashboardLine: '',
};

const isUnset = (policy: Policy | null) =>
  !policy || RULE_NAMES.every(rule => !policy[rule]);

/** Whether any level sets a rule. */
export function hasLimits(levels: Level[]): boolean {
  return levels.some(level => !isUnset(level.policy));
}

/**
 * A failure's message as the picker shows it. On a dashboard, a missing end
 * reads as a field error; the server text stays in `message`.
 */
export function describeFailure(
  failure: LimitFailure,
  onDashboard = false,
): string {
  if (
    onDashboard &&
    failure.reason === 'UNBOUNDED_RANGE' &&
    failure.field === 'end'
  ) {
    return t('End is required on this dashboard');
  }
  return failure.message;
}

/**
 * The one reason a range breaks the limits: its first failure. On a dashboard
 * a span failure reads as the dashboard's span text, with the range's length
 * when `withLength`.
 */
export function describeFirstFailure(
  failures: LimitFailure[],
  onDashboard = false,
  withLength = false,
): string | undefined {
  const [failure] = failures;
  if (!failure) {
    return undefined;
  }
  if (
    !onDashboard ||
    failure.reason !== 'MAX_SPAN_EXCEEDED' ||
    !failure.limit
  ) {
    return describeFailure(failure, onDashboard);
  }
  const limit = failure.limit.label;
  if (!withLength || !failure.length) {
    return t('Longer than this dashboard allows (%(limit)s)', { limit });
  }
  return t('%(length)s, longer than this dashboard allows (%(limit)s)', {
    length: failure.length,
    limit,
  });
}

/**
 * The limit line, e.g. "Limit on this dataset: up to 90 days, within the last
 * 13 months, no future dates."; on a dashboard always the dashboard's, with no
 * full stop. `timezone` is its own sentence, empty without a time zone.
 */
export function describeLimits(
  text: LimitText,
  timezone?: string,
  onDashboard = false,
): { line: string; timezone: string } {
  const line = onDashboard ? text.dashboardLine : text.line;
  if (!line) {
    return { line: '', timezone: '' };
  }
  return {
    line,
    timezone: timezone ? t('Times in %(timezone)s.', { timezone }) : '',
  };
}

// A calendar cell is a browser-local day; compare its date as a naive
// server-local midnight, as the bounds are.
const cellDay = (current: Dayjs) =>
  extendedDayjs.utc(current.format('YYYY-MM-DD'));

const wholeDayBefore = (day: Dayjs, bound: Dayjs) =>
  !day.add(1, 'day').isAfter(bound);

/**
 * Why a Start or End calendar day is outside the server's resolved bounds,
 * e.g. "Before the earliest start allowed (Sep 9, 2025)"; `null` when it can
 * be chosen. Accounts for partial days.
 */
export function disabledDayReason(
  current: Dayjs,
  limits: DayLimits,
  calendar: 'start' | 'end',
): string | null {
  const day = cellDay(current);
  const { earliestStart, latestEnd } = limits;
  if (earliestStart !== null && wholeDayBefore(day, earliestStart.value)) {
    return earliestStart.dayReason;
  }
  if (
    latestEnd !== null &&
    (calendar === 'start'
      ? !day.isBefore(latestEnd.value)
      : day.isAfter(latestEnd.value))
  ) {
    return latestEnd.dayReason;
  }
  return null;
}

/** Start days outside the bounds, accounting for partial days. */
export function isStartDayDisabled(current: Dayjs, limits: DayLimits): boolean {
  return disabledDayReason(current, limits, 'start') !== null;
}

/** End days outside the bounds, accounting for partial days. */
export function isEndDayDisabled(current: Dayjs, limits: DayLimits): boolean {
  return disabledDayReason(current, limits, 'end') !== null;
}

export type DatasetLimits = {
  id: number;
  name: string;
  policy: Policy | null;
  error?: {
    message: string;
    error_type: string;
    extra?: Record<string, unknown>;
  };
};

/**
 * The levels of `GET /api/v1/dashboard/{id}/time_range_limits/`: the
 * global policy, one level per chart dataset that sets its own, then the
 * dashboard policy. The server's order, so a tie keeps the dataset.
 */
export function dashboardLimitLevels(payload: {
  global: Policy | null;
  dashboard: Policy | null;
  datasets?: DatasetLimits[];
  timezone?: string;
}): Level[] {
  return [
    { source: 'global', policy: payload.global },
    ...(payload.datasets ?? []).map((dataset): Level => ({
      source: 'dataset',
      policy: dataset.policy,
    })),
    { source: 'dashboard', policy: payload.dashboard },
  ];
}

/**
 * The dataset id of a `<id>__table` datasource key, `null` for any other
 * datasource: only a table has a dataset policy.
 */
export function tableDatasetId(datasource: unknown): number | null {
  const match =
    typeof datasource === 'string' ? /^(\d+)__table$/.exec(datasource) : null;
  return match ? Number(match[1]) : null;
}

/**
 * The limits a dashboard Time Range filter's picker checks against: the
 * levels of `GET /api/v1/dashboard/{id}/time_range_limits/` with only the
 * datasets in `datasetIds`, or every dataset when it is `null`.
 */
export function dashboardFilterLimits(
  payload: Parameters<typeof dashboardLimitLevels>[0],
  dashboardId: number | undefined,
  datasetIds: Set<number | null> | null,
): TimeRangeLimits {
  return {
    levels: dashboardLimitLevels({
      ...payload,
      datasets: (payload.datasets ?? []).filter(
        dataset => !datasetIds || datasetIds.has(dataset.id),
      ),
    }),
    dashboardId,
    timezone: payload.timezone,
  };
}

/**
 * The levels of the Explore payload's `time_range_limits`: the global
 * policy, then the policy of the dataset Explore opened. The server's order.
 */
export function exploreLimitLevels(payload: {
  global?: Policy | null;
  dataset?: Policy | null;
}): Level[] {
  return [
    { source: 'global', policy: payload.global ?? null },
    { source: 'dataset', policy: payload.dataset ?? null },
  ];
}
