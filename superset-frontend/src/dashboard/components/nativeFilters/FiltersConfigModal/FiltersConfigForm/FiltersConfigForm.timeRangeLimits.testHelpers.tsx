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
import rison from 'rison';
import { Preset, type Level, type Policy, type Rule } from '@superset-ui/core';
import chartQueries from 'spec/fixtures/mockChartQueries';
import {
  dashboardLayout,
  dashboardLayoutWithTabs,
} from 'spec/fixtures/mockDashboardLayout';
import mockDatasource from 'spec/fixtures/mockDatasource';
import { buildNativeFilter } from 'spec/fixtures/mockNativeFilters';
import reducerIndex from 'spec/helpers/reducerIndex';
import {
  CHECK_URL,
  mockTimeRangeCheck,
  type RangeAnswer,
  serverBound,
  serverLimit,
  serverLimits,
  spanFailure,
  unboundedFailure,
} from 'spec/helpers/timeRangeLimitsServer';
import type { ServerLimit, ServerLimits } from 'src/utils/timeRangeLimits';
import type { RootState } from 'src/dashboard/types';
import {
  act,
  createStore,
  fireEvent,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from 'spec/helpers/testing-library';
import {
  RangeFilterPlugin,
  SelectFilterPlugin,
  TimeFilterPlugin,
} from 'src/filters/components';
import { DateFilterTestKey } from 'src/explore/components/controls/DateFilterControl/utils';
import FiltersConfigModal from '../FiltersConfigModal';

export class MainPreset extends Preset {
  constructor() {
    super({
      name: 'Filters',
      plugins: [
        new SelectFilterPlugin().configure({ key: 'filter_select' }),
        new RangeFilterPlugin().configure({ key: 'filter_range' }),
        new TimeFilterPlugin().configure({ key: 'filter_time' }),
      ],
    });
  }
}

export const LIMITS = 'glob:*/api/v1/dashboard/1/time_range_limits/';
export const TIME_RANGE = 'glob:*/api/v1/time_range/*';
export { CHECK_URL };
export const CHART_DATA = 'glob:*/api/v1/chart/data*';
export const LIMITS_FAILED =
  'Time range limits could not be loaded. Queries are paused to protect the database.';
export const LAST_YEAR_FAILURE = 'Longer than this dashboard allows (3 months)';
export const LIMITS_ALERT = 'This dashboard limits time ranges to 3 months.';
export const LIMITS_SHOWN = /Limit on this|This dashboard limits/;
export const REQUIRED_TITLE =
  /^filter has default value \(required while time range limits are on\)/i;
export const DEFAULT_VALUE = /^filter has default value$/i;
export const PLAIN_OR_REQUIRED = /^filter has default value/i;
export const ALERT_TITLE = 'Values load after you save';
export const LIMIT_ERROR = {
  message: 'Choose a start and an end date. Time range limits are on.',
  error_type: 'TIME_RANGE_LIMIT_ERROR',
  level: 'error',
  extra: { reason_code: 'UNBOUNDED_RANGE' },
};

/*
 * The server's clock is 2025-05-31 14:30; its answers below are the ones
 * /api/v1/time_range/ gives for these ranges at that time.
 */
export const SERVER: Record<string, [string, string]> = {
  'today : now': ['2025-05-31T00:00:00', '2025-05-31T14:30:00'],
  'Last week': ['2025-05-24T00:00:00', '2025-05-31T00:00:00'],
  'Last month': ['2025-04-30T00:00:00', '2025-05-31T00:00:00'],
  'Last quarter': ['2025-02-28T00:00:00', '2025-05-31T00:00:00'],
  'Last year': ['2024-05-31T00:00:00', '2025-05-31T00:00:00'],
  'No filter': ['', ''],
  '2025-01-01 : ': ['2025-01-01T00:00:00', ''],
};

const ruleKey = ({ quantity, time_grain: timeGrain }: NonNullable<Rule>) =>
  `${quantity} ${timeGrain}`;

/*
 * Each max span rule of these tests as the server words it, strictest first,
 * with the length the server gives each range of SERVER that breaks it.
 * None of these ranges breaks POLICY_A's look-back or look-forward.
 */
const SPANS: [string, { label: string; breaks: Record<string, string> }][] = [
  [
    '7 P1D',
    {
      label: '7 days',
      breaks: {
        'Last month': '31 days',
        'Last quarter': '92 days',
        'Last year': '365 days',
      },
    },
  ],
  [
    '4 P1W',
    {
      label: '4 weeks',
      breaks: {
        'Last month': '5 weeks',
        'Last quarter': '14 weeks',
        'Last year': '53 weeks',
      },
    },
  ],
  [
    '90 P1D',
    {
      label: '90 days',
      breaks: { 'Last quarter': '92 days', 'Last year': '365 days' },
    },
  ],
  ['3 P1M', { label: '3 months', breaks: { 'Last year': '12 months' } }],
];

const LOOK_BACKS: Record<
  string,
  { label: string; part: string; earliest: string }
> = {
  '13 P1M': {
    label: '13 months',
    part: 'within the last 13 months',
    earliest: 'Apr 30, 2024',
  },
};

const LOOK_FORWARDS: Record<string, { label: string; part: string }> = {
  '0 P1D': { label: '0 days', part: 'no future dates' },
};

const SOURCE_SENTENCE: Record<Level['source'], string> = {
  global: 'Admin limit',
  dataset: 'Limit on this dataset',
  dashboard: 'Limit on this dashboard',
};

/** The binding max span of `levels`, as the server resolves it at today. */
function bindingSpan(levels: Level[]): ServerLimit | null {
  const set = levels.flatMap(level =>
    level.policy?.max_span
      ? [{ key: ruleKey(level.policy.max_span), level }]
      : [],
  );
  const found = SPANS.find(([key]) => set.some(item => item.key === key));
  if (!found) {
    return null;
  }
  const [key, { label }] = found;
  const { level } = set.find(item => item.key === key)!;
  const { quantity, time_grain: timeGrain } = level.policy!.max_span!;
  return serverLimit(quantity, timeGrain, label, level.source);
}

/** The limits the server resolves for `levels`, worded at today. */
export function limitsFor(levels: Level[]): ServerLimits {
  const span = bindingSpan(levels);
  const parts: [Level['source'], string][] = span
    ? [[span.source, `up to ${span.label}`]]
    : [];
  let earliestStart: ServerLimits['earliest_start'] = null;
  let latestEnd: ServerLimits['latest_end'] = null;
  levels.forEach(({ source, policy: levelPolicy }) => {
    const back = levelPolicy?.max_look_back;
    const lookBack = back && LOOK_BACKS[ruleKey(back)];
    if (back && lookBack) {
      earliestStart = serverBound(
        '2024-04-30T00:00:00',
        serverLimit(back.quantity, back.time_grain, lookBack.label, source),
        `Before the earliest start allowed (${lookBack.earliest})`,
      );
      parts.push([source, lookBack.part]);
    }
    const forward = levelPolicy?.max_look_forward;
    const lookForward = forward && LOOK_FORWARDS[ruleKey(forward)];
    if (forward && lookForward) {
      latestEnd = serverBound(
        '2025-06-01T00:00:00',
        serverLimit(
          forward.quantity,
          forward.time_grain,
          lookForward.label,
          source,
        ),
        'After today',
      );
      parts.push([source, lookForward.part]);
    }
  });
  const text = parts.map(([, part]) => part).join(', ');
  const sources = new Set(parts.map(([source]) => source));
  let line = '';
  if (sources.size === 1) {
    line = `${SOURCE_SENTENCE[parts[0][0]]}: ${text}.`;
  } else if (sources.size > 1) {
    line = `Time range limit: ${text}.`;
  }
  return serverLimits({
    maxSpan: levels.flatMap(({ source, policy: levelPolicy }) => {
      const maxSpan = levelPolicy?.max_span;
      const known = maxSpan && SPANS.find(([key]) => key === ruleKey(maxSpan));
      return maxSpan && known
        ? [
            serverLimit(
              maxSpan.quantity,
              maxSpan.time_grain,
              known[1].label,
              source,
            ),
          ]
        : [];
    }),
    earliestStart,
    latestEnd,
    span: span && { limit: span, start: '2025-02-28T00:00:00' },
    parts: text,
    line,
    dashboardLine: text ? `Limit on this dashboard: ${text}` : '',
  });
}

/** The server's verdict on `timeRange` under `levels`. */
export function answerFor(timeRange: string, levels: Level[]): RangeAnswer {
  const [since, until] = SERVER[timeRange] ?? ['', ''];
  const range = { since: since || null, until: until || null };
  const limits = limitsFor(levels);
  const text = {
    span: limits.span,
    parts: limits.parts,
    line: limits.line,
    dashboardLine: limits.dashboard_line,
  };
  if (!limits.parts) {
    return { ...range, ...text };
  }
  if (!range.since || !range.until) {
    return {
      ...range,
      ...text,
      failures: [
        range.since
          ? unboundedFailure('An end date is required.', { field: 'end' })
          : unboundedFailure(),
      ],
    };
  }
  const span = bindingSpan(levels);
  const length =
    span && SPANS.find(([key]) => key === ruleKey(span))?.[1].breaks[timeRange];
  return {
    ...range,
    ...text,
    failures: span && length ? [spanFailure(span, length)] : [],
  };
}

export const rule = (quantity: number, timeGrain: string) => ({
  quantity,
  time_grain: timeGrain,
});

export const policy = (rules: Partial<Policy> = {}): Policy => ({
  max_span: null,
  max_look_back: null,
  max_look_forward: null,
  ...rules,
});

export const POLICY_A = policy({
  max_span: rule(3, 'P1M'),
  max_look_back: rule(13, 'P1M'),
  max_look_forward: rule(0, 'P1D'),
});

export const payload = (
  dashboard: Policy | null = POLICY_A,
  extra: Record<string, unknown> = {},
) => ({
  result: {
    schema_version: 1,
    global_revision: 0,
    global: policy(),
    dashboard: dashboard ?? policy(),
    datasets: [],
    timezone: 'Europe/Warsaw',
    ...extra,
  },
});

let delays: Record<string, number> = {};
let delayedPending = 0;

export const delayedAnswersPending = () => delayedPending;

export const setDelays = (next: Record<string, number>) => {
  delays = next;
};
let limitsAnswer: unknown;

export const setLimitsAnswer = (answer: unknown) => {
  limitsAnswer = answer;
};

/** `/api/v1/time_range/` for the picker's own range text. */
export function mockTimeRange() {
  fetchMock.get(TIME_RANGE, ({ url }: { url: string }) => {
    const request = rison.decode(new URL(url).searchParams.get('q')!) as
      | string
      | { timeRange: string }[];
    const items =
      typeof request === 'string' ? [{ timeRange: request }] : request;
    return {
      result: items.map(({ timeRange }) => {
        const [since, until] = SERVER[timeRange] ?? ['', ''];
        return { since, until, timeRange, shift: null };
      }),
    };
  });
}

/** The server's limits check, answered as `answerFor` says, after `delays`. */
export function mockCheck() {
  mockTimeRangeCheck(answerFor, {
    limitsFor,
    delayFor: timeRanges => {
      const delay = Math.max(0, ...timeRanges.map(range => delays[range] ?? 0));
      if (delay) {
        delayedPending += 1;
        setTimeout(() => {
          delayedPending -= 1;
        }, delay);
      }
      return delay;
    },
  });
}

/** The time range check calls sent so far. */
export const checkCalls = () => fetchMock.callHistory.calls(CHECK_URL);

export const datasetResult = {
  id: 1,
  result: {
    metrics: [],
    columns: [{ column_name: 'state', filterable: true }],
    table_name: 'birth_names',
    database: { id: 1, database_name: 'examples' },
    datasource_type: 'table',
    schema: 'public',
    id: 1,
  },
};

export function mockServer({
  limits = payload() as unknown,
  chartData = {
    result: [
      { status: 'success', data: [{ state: 'CA' }], applied_filters: [] },
    ],
  } as unknown,
  secondDataset = false,
} = {}) {
  limitsAnswer = limits;
  fetchMock.get(LIMITS, () => limitsAnswer as object);
  mockTimeRange();
  mockCheck();
  fetchMock.get('glob:*/api/v1/dataset/1*', datasetResult);
  if (secondDataset) {
    // A new filter starts on the fixtures' most used dataset, 7.
    fetchMock.get('glob:*/api/v1/dataset/7*', {
      id: 7,
      result: { ...datasetResult.result, id: 7 },
    });
    fetchMock.get('glob:*/api/v1/dataset/2*', {
      id: 2,
      result: { ...datasetResult.result, id: 2, table_name: 'second_table' },
    });
  }
  fetchMock.get(
    'glob:*/api/v1/dataset/?*',
    secondDataset
      ? {
          result: [
            {
              id: 2,
              table_name: 'second_table',
              database: { database_name: 'examples' },
              schema: 'public',
            },
          ],
          count: 1,
        }
      : { result: [], count: 0 },
  );
  fetchMock.post(CHART_DATA, chartData as object);
}

export const timeFilter = (id: string, value?: string, name = 'Date') => ({
  id,
  name,
  filterType: 'filter_time',
  targets: [{}],
  controlValues: {},
  defaultDataMask: {
    extraFormData: value ? { time_range: value } : {},
    filterState: { value },
    ownState: {},
  },
  cascadeParentIds: [],
  scope: { rootPath: ['ROOT_ID'], excluded: [] },
  type: 'NATIVE_FILTER',
  description: '',
});

export const selectFilter = (id = 'NATIVE_FILTER-S1') => {
  const filter = buildNativeFilter(id, 'state', []);
  return { ...filter, defaultDataMask: { extraFormData: {}, filterState: {} } };
};

export type Config = Record<string, unknown>[];

export function renderModal(
  config: Config,
  {
    initialFilterId,
    createNewOnOpen = false,
    // A pending save keeps the modal open, as the tests only read its changes.
    onSave = jest.fn(() => new Promise<void>(() => {})),
    customizations = [],
    timeRangeLimits,
    canEdit = false,
    onCancel = jest.fn(),
    sliceIds,
    layout = dashboardLayout,
  }: {
    initialFilterId?: string;
    createNewOnOpen?: boolean;
    onSave?: jest.Mock;
    customizations?: Config;
    timeRangeLimits?: Record<string, unknown>;
    canEdit?: boolean;
    onCancel?: jest.Mock;
    sliceIds?: number[];
    layout?: typeof dashboardLayout | typeof dashboardLayoutWithTabs;
  } = {},
) {
  const store = createStore(
    {
      datasources: { ...mockDatasource },
      charts: chartQueries,
      dashboardLayout: layout,
      ...(sliceIds ? { dashboardState: { sliceIds } } : {}),
      dashboardInfo: {
        id: 1,
        metadata: {
          native_filter_configuration: config,
          chart_customization_config: customizations,
        },
        ...(canEdit ? { dash_edit_perm: true, userId: '1' } : {}),
      },
      ...(timeRangeLimits ? { timeRangeLimits } : {}),
    },
    reducerIndex,
  );
  render(
    <FiltersConfigModal
      isOpen
      createNewOnOpen={createNewOnOpen}
      initialFilterId={initialFilterId}
      onSave={onSave}
      onCancel={onCancel}
    />,
    { store, useDnd: true },
  );
  const requestedSection = () =>
    (store.getState() as unknown as RootState).dashboardState
      .propertiesModalSection;
  return Object.assign(onSave, { requestedSection });
}

export const limitCalls = () => fetchMock.callHistory.calls(LIMITS).length;

export const previewCalls = () =>
  fetchMock.callHistory
    .calls(CHART_DATA)
    .map(call => JSON.parse(call.options.body as string).form_data);

// Role queries are slow on the whole modal, so the busiest lookups use ids.
export const saveButton = () =>
  screen.getByTestId('native-filter-modal-save-button');

export const nameInputs = () =>
  screen.getAllByTestId('filters-config-modal__name-input');

export const visibleNameInput = () =>
  nameInputs().find(
    input => !input.closest('[style*="display: none"]'),
  ) as HTMLElement;

export const defaultValueBox = () =>
  Array.from(document.querySelectorAll('.ant-checkbox-wrapper'))
    .find(
      label =>
        PLAIN_OR_REQUIRED.test(label.textContent ?? '') &&
        !label.closest('[style*="display: none"]'),
    )
    ?.querySelector('input') as HTMLInputElement;

export const listTab = (name: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find(tab =>
    tab.textContent?.startsWith(name),
  ) as HTMLElement;

export const typeName = (name: string) =>
  fireEvent.change(visibleNameInput(), { target: { value: name } });

export async function rename(name = 'Renamed') {
  typeName(name);
  await waitFor(() => expect(saveButton()).toBeEnabled(), { timeout: 3000 });
}

const openDropdown = () => {
  const dropdowns = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
    ),
  );
  return dropdowns[dropdowns.length - 1];
};

export const pickOpenOption = async (text: RegExp) => {
  const option = await waitFor(() => within(openDropdown()).getByText(text));
  await userEvent.click(option);
};

export const flush = () => act(() => new Promise(done => setTimeout(done, 0)));

export const rejectPreview = (error = LIMIT_ERROR) => ({
  status: 400,
  body: { errors: [error] },
  headers: { 'Content-Type': 'application/json' },
});

export const typedCalls = () =>
  previewCalls().filter(formData => formData.type === 'NATIVE_FILTER');

export const previewAlert = () => screen.queryByText(ALERT_TITLE);

export const slot = () =>
  document.querySelector('[data-test="default-input"]') as HTMLElement | null;

export const defaultSlot = () =>
  document.querySelector('[data-test="default-input"]') as HTMLElement;

export const pickerTrigger = (container: HTMLElement) =>
  within(
    within(container).getByTestId(DateFilterTestKey.PopoverOverlay),
  ).getByRole('button');

export const slotTrigger = () => pickerTrigger(defaultSlot());

export const explain = () =>
  defaultSlot().querySelector('.ant-form-item-explain') as HTMLElement | null;

export const explainAlert = () =>
  defaultSlot().querySelector('.ant-form-item-explain [role="alert"]');
