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
import type { Policy, Rule, Source } from '@superset-ui/core';
import type { DatasetLimits } from './rules';

/*
 * What the dashboard and dataset limits editors read from the server. The
 * comparisons with the global policy (field errors, what both enforce) come
 * from the server's save check; the browser only checks a draft's shape.
 */

export type RuleValue = NonNullable<Rule>;

export type RuleName = keyof Policy;

export type RuleField = 'quantity' | 'time_grain';

export type TimeGrain = { value: string; label: string };

export type EditorLevel = 'dashboard' | 'dataset';

export type RuleLabels = Record<RuleName, string>;

/** A stored rule the global one overrides, with both in words. */
export type NeedsReview = {
  rule: RuleName;
  reason: string;
  /** The global rule always wins, so only it applies. */
  global_applies?: boolean;
  global_label?: string;
  level_label?: string;
};

/** What every `…/time_range_limits/` GET of an editor returns. */
export type LimitsPayloadBase = {
  global: Policy | null;
  needs_review: NeedsReview[];
  eligible_time_grains: TimeGrain[];
  time_grain_labels?: Record<string, string>;
  /** What the global and the stored policy enforce together, per rule. */
  effective_labels?: RuleLabels;
  /** Each global rule in the editor's words, `null` when unset. */
  global_labels?: Record<RuleName, string | null>;
};

/** The current user's editor notice about the global limits, in words. */
export type EditorNotice = {
  kind: 'turned_on' | 'tightened';
  limits?: string;
};

/** `GET /api/v1/dashboard/{id}/time_range_limits/` */
export type DashboardLimitsPayload = LimitsPayloadBase & {
  dashboard: Policy;
  datasets: DatasetLimits[];
  timezone?: string;
  editor_notice?: EditorNotice | null;
};

/** `GET /api/v1/dataset/{id}/time_range_limits/` */
export type DatasetLimitsPayload = LimitsPayloadBase & {
  dataset: Policy;
};

/** A chart the save check names, with its Explore URL. */
export type SaveCheckItem = { id: number; slice_name: string; url: string };

/** A saved chart the proposed policy would refuse. */
export type SaveCheckChart = SaveCheckItem & {
  range: string | null;
  time_offset: string | null;
  reason_code: string;
  rule: RuleName | null;
  source: Source | null;
  message: string;
};

/** A time range filter default the proposed policy would refuse. */
export type SaveCheckFilter = {
  id: string;
  name: string;
  range: string | null;
  no_default: boolean;
  reason_code: string | null;
  rule: RuleName | null;
  source: Source | null;
  message: string | null;
};

/** A dashboard dataset's rules stricter than, or alongside, the edited policy. */
export type DatasetRules = {
  name: string;
  rules: { rule: RuleName; label: string; both_apply: boolean }[];
};

/** `GET /api/v1/{dashboard|dataset}/{id}/time_range_limits/charts/` */
export type SaveCheckResult = {
  charts: SaveCheckChart[];
  filters: SaveCheckFilter[];
  unlimited: SaveCheckItem[];
  unchecked: SaveCheckItem[];
  /** Dataset check only: the dataset has more charts than the ones checked. */
  truncated?: boolean;
  /** The proposed policy's errors, by `<rule>.<field>`; nothing else is listed while there are any. */
  field_errors?: Record<string, string>;
  /** What the global and the proposed policy enforce together, per rule. */
  effective_labels?: RuleLabels;
  /** The one span they enforce together, `null` when none or both apply. */
  span_label?: string | null;
  /** Dashboard check only. */
  dataset_rules?: DatasetRules[];
};

/** A rule as an editor holds it: either part can still be blank. */
export type DraftRule = { quantity: number | null; time_grain: string | null };

export type DraftPolicy = Record<RuleName, DraftRule>;

export type FieldErrors = Record<string, string>;

const MAX_QUANTITY = 9999;
// A time grain shorter than a day, legacy half hour included.
const SUB_DAY_GRAIN = /^PT(?:[1-9][0-9]*[HMS]|0\.5H)$/;

export const isSubDay = (timeGrain: string) => SUB_DAY_GRAIN.test(timeGrain);

/**
 * The units a rule may use: only sub-day ones when the global level sets the
 * rule in a sub-day unit, else every eligible one. A `stored` unit missing
 * from the list is added, so a stored value still reads right.
 */
export function allowedUnits(
  globalRule: Rule,
  eligible: TimeGrain[],
  stored?: string | null,
  labels?: Record<string, string>,
): TimeGrain[] {
  const units =
    globalRule && isSubDay(globalRule.time_grain)
      ? eligible.filter(grain => isSubDay(grain.value))
      : eligible;
  if (!stored || units.some(grain => grain.value === stored)) {
    return units;
  }
  const known = eligible.find(grain => grain.value === stored);
  return [
    ...units,
    known ?? { value: stored, label: labels?.[stored] ?? stored },
  ];
}

export const ruleLabels = (): Record<RuleName, string> => ({
  max_span: t('Longest range'),
  max_look_back: t('Earliest start'),
  max_look_forward: t('Latest end'),
});

export const ruleDescriptions = (): Record<RuleName, string> => ({
  max_span: t('Start-to-end duration.'),
  max_look_back: t('Earliest start from now.'),
  max_look_forward: t('Latest end from now.'),
});

/** A draft rule with both parts set, else `null`. */
export function completeRule(draft: DraftRule): Rule {
  return draft.quantity !== null && draft.time_grain
    ? { quantity: draft.quantity, time_grain: draft.time_grain }
    : null;
}

/** The shape errors of a draft rule, by field: what the form can tell alone. */
export function ruleShapeErrors(
  rule: RuleName,
  draft: DraftRule,
): Partial<Record<RuleField, string>> {
  const low = rule === 'max_span' ? 1 : 0;
  const { quantity, time_grain: timeGrain } = draft;
  if (quantity === null) {
    return {};
  }
  if (
    !Number.isInteger(quantity) ||
    quantity < low ||
    quantity > MAX_QUANTITY
  ) {
    return {
      quantity: t('Enter a whole number from %(low)s to %(high)s.', {
        low,
        high: MAX_QUANTITY,
      }),
    };
  }
  return timeGrain ? {} : { time_grain: t('Select a unit.') };
}

export const DATASET_SAVE_CHECK_MAX_CHARTS = 50;
