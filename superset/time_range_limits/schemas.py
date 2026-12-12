# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.
from marshmallow import EXCLUDE, fields, Schema, validate

CHART_RANGES_MAX_CHARTS = 50
TIME_RANGE_CHECK_MAX_LEVELS = 500
TIME_RANGE_CHECK_MAX_RANGES = 100


class TimeRangeLimitsRuleSchema(Schema):
    quantity = fields.Integer(metadata={"description": "How many time grains."})
    time_grain = fields.String(
        metadata={"description": "The ISO 8601 time grain, e.g. P1W."}
    )


class TimeRangeLimitsPolicySchema(Schema):
    max_span = fields.Nested(TimeRangeLimitsRuleSchema, allow_none=True)
    max_look_back = fields.Nested(TimeRangeLimitsRuleSchema, allow_none=True)
    max_look_forward = fields.Nested(TimeRangeLimitsRuleSchema, allow_none=True)


class TimeRangeLimitsTimeGrainSchema(Schema):
    value = fields.String()
    label = fields.String()


class TimeRangeLimitsRuleLabelsSchema(Schema):
    max_span = fields.String(allow_none=True)
    max_look_back = fields.String(allow_none=True)
    max_look_forward = fields.String(allow_none=True)


class TimeRangeLimitsDisplayLabelsSchema(Schema):
    max_span = fields.String(
        allow_none=True, metadata={"description": "e.g. 12 weeks; null when unset."}
    )
    max_look_back = fields.String(
        allow_none=True, metadata={"description": "e.g. 12 weeks; null when unset."}
    )
    max_look_forward = fields.String(
        allow_none=True, metadata={"description": "e.g. 12 weeks; null when unset."}
    )


class TimeRangeLimitsResponseSchema(Schema):
    schema_version = fields.Integer()
    revision = fields.Integer(
        metadata={"description": "Always 0: the global policy comes from config."}
    )
    policy = fields.Nested(TimeRangeLimitsPolicySchema)
    display_labels = fields.Nested(TimeRangeLimitsDisplayLabelsSchema)
    editor_labels = fields.Nested(
        TimeRangeLimitsRuleLabelsSchema,
        metadata={"description": "Each rule as the limits editors show it."},
    )
    eligible_time_grains = fields.List(
        fields.Nested(TimeRangeLimitsTimeGrainSchema),
        metadata={"description": "The time grains a rule may use."},
    )


class TimeRangeLimitsConstraintSchema(TimeRangeLimitsRuleSchema):
    source = fields.String(metadata={"description": "global or dashboard"})


class TimeRangeLimitsEffectiveRuleSchema(Schema):
    constraints = fields.List(fields.Nested(TimeRangeLimitsConstraintSchema))
    display_label = fields.String()


class TimeRangeLimitsEffectiveSchema(Schema):
    active = fields.Boolean()
    max_span = fields.Nested(TimeRangeLimitsEffectiveRuleSchema)
    max_look_back = fields.Nested(TimeRangeLimitsEffectiveRuleSchema)
    max_look_forward = fields.Nested(TimeRangeLimitsEffectiveRuleSchema)


class TimeRangeLimitsNeedsReviewSchema(Schema):
    rule = fields.String()
    reason = fields.String(
        metadata={"description": "LOOSER_THAN_GLOBAL or UNIT_MISMATCH"}
    )
    global_applies = fields.Boolean(
        metadata={"description": "The global rule always wins, so only it applies."}
    )
    global_label = fields.String(metadata={"description": "The global rule in words."})
    level_label = fields.String(metadata={"description": "The level's rule in words."})


class TimeRangeLimitsEffectiveLabelsSchema(Schema):
    max_span = fields.String()
    max_look_back = fields.String()
    max_look_forward = fields.String()


class TimeRangeLimitsDatasetErrorSchema(Schema):
    message = fields.String()
    error_type = fields.String()
    extra = fields.Dict(
        metadata={
            "description": (
                "POLICY_UNAVAILABLE details; stored value is included only "
                "for dataset editors on GET and is omitted on PUT."
            )
        }
    )


class TimeRangeLimitsDatasetSchema(Schema):
    id = fields.Integer()
    name = fields.String()
    policy = fields.Nested(TimeRangeLimitsPolicySchema, allow_none=True)
    error = fields.Nested(
        TimeRangeLimitsDatasetErrorSchema,
        metadata={
            "description": (
                "Present when this dataset's policy cannot be loaded; policy is null. "
                "Only this dataset's charts must remain held."
            )
        },
    )


class TimeRangeLimitsEditorNoticeSchema(Schema):
    kind = fields.String(
        validate=validate.OneOf(["turned_on", "tightened"]),
        metadata={"description": "turned_on or tightened"},
    )
    limits = fields.String(
        metadata={"description": "The global limits in words, at the server clock."}
    )


class TimeRangeLimitsDashboardSchema(Schema):
    schema_version = fields.Integer()
    global_revision = fields.Integer(metadata={"description": "Always 0."})
    global_ = fields.Nested(TimeRangeLimitsPolicySchema, data_key="global")
    dashboard = fields.Nested(TimeRangeLimitsPolicySchema)
    effective = fields.Nested(TimeRangeLimitsEffectiveSchema)
    needs_review = fields.List(fields.Nested(TimeRangeLimitsNeedsReviewSchema))
    effective_labels = fields.Nested(
        TimeRangeLimitsEffectiveLabelsSchema,
        metadata={
            "description": "What the global and the stored policy enforce together, "
            "per rule, in the limits editor's words."
        },
    )
    global_labels = fields.Nested(
        TimeRangeLimitsRuleLabelsSchema,
        metadata={
            "description": "Each global rule in the limits editor's words; null "
            "when unset."
        },
    )
    datasets = fields.List(
        fields.Nested(TimeRangeLimitsDatasetSchema),
        metadata={
            "description": (
                "The dashboard's chart datasets with a policy "
                "that the caller can read, "
                "including authorized embedded member datasets. Datasets the caller "
                "cannot read are omitted; their charts are not held client-side "
                "because of that omission and retain server access "
                "and limit checks."
            )
        },
    )
    timezone = fields.String(
        metadata={
            "description": (
                "The server's time zone, to show: an IANA name when TZ is set, "
                "else an abbreviation such as CEST."
            )
        }
    )
    eligible_time_grains = fields.List(
        fields.Nested(TimeRangeLimitsTimeGrainSchema),
        metadata={"description": "The time grains a rule may use."},
    )
    time_grain_labels = fields.Dict(
        keys=fields.String(),
        values=fields.String(),
        metadata={
            "description": (
                "The label of every time grain the registry knows, eligible or "
                "not, by value."
            )
        },
    )
    editor_notice = fields.Nested(
        TimeRangeLimitsEditorNoticeSchema,
        allow_none=True,
        metadata={
            "description": (
                "The notice the current user gets as a dashboard editor when the "
                "global time range limits turned on or got stricter since they "
                "acknowledged them; null for everyone else."
            )
        },
    )


class TimeRangeLimitsDatasetLimitsSchema(Schema):
    schema_version = fields.Integer()
    global_revision = fields.Integer(metadata={"description": "Always 0."})
    global_ = fields.Nested(TimeRangeLimitsPolicySchema, data_key="global")
    dataset = fields.Nested(TimeRangeLimitsPolicySchema)
    needs_review = fields.List(fields.Nested(TimeRangeLimitsNeedsReviewSchema))
    effective_labels = fields.Nested(
        TimeRangeLimitsEffectiveLabelsSchema,
        metadata={
            "description": "What the global and the stored policy enforce together, "
            "per rule, in the limits editor's words."
        },
    )
    global_labels = fields.Nested(
        TimeRangeLimitsRuleLabelsSchema,
        metadata={
            "description": "Each global rule in the limits editor's words; null "
            "when unset."
        },
    )
    eligible_time_grains = fields.List(
        fields.Nested(TimeRangeLimitsTimeGrainSchema),
        metadata={"description": "The time grains a rule may use."},
    )
    time_grain_labels = fields.Dict(
        keys=fields.String(),
        values=fields.String(),
        metadata={
            "description": (
                "The label of every time grain the registry knows, eligible or "
                "not, by value."
            )
        },
    )


# ``policy`` takes any value, so a bad policy gets the policy errors, not FAB's 400.
get_time_range_limits_charts_schema = {
    "type": "object",
    "properties": {"policy": {}},
}


class TimeRangeLimitsChartLinkSchema(Schema):
    id = fields.Integer()
    slice_name = fields.String()
    url = fields.String(metadata={"description": "The chart's Explore URL."})


class TimeRangeLimitsRefusedChartSchema(TimeRangeLimitsChartLinkSchema):
    range = fields.String(
        allow_none=True,
        metadata={"description": "The chart's saved time range; null: No filter."},
    )
    time_offset = fields.String(
        allow_none=True,
        metadata={"description": "The time comparison that fails, else null."},
    )
    reason_code = fields.String()
    rule = fields.String(allow_none=True)
    source = fields.String(allow_none=True)
    message = fields.String()


class TimeRangeLimitsRefusedFilterSchema(Schema):
    id = fields.String()
    name = fields.String()
    range = fields.String(
        allow_none=True, metadata={"description": "The filter's default value."}
    )
    no_default = fields.Boolean(
        metadata={"description": "The filter has no default, or No filter."}
    )
    reason_code = fields.String(allow_none=True)
    rule = fields.String(allow_none=True)
    source = fields.String(allow_none=True)
    message = fields.String(allow_none=True)


class TimeRangeLimitsDatasetRuleSchema(Schema):
    rule = fields.String()
    label = fields.String(metadata={"description": "The rule in the editor's words."})
    both_apply = fields.Boolean(
        metadata={"description": "The rule applies alongside the dashboard's."}
    )


class TimeRangeLimitsDatasetRulesSchema(Schema):
    name = fields.String()
    rules = fields.List(fields.Nested(TimeRangeLimitsDatasetRuleSchema))


class TimeRangeLimitsChartsSchema(Schema):
    charts = fields.List(
        fields.Nested(TimeRangeLimitsRefusedChartSchema),
        metadata={"description": "The saved charts the policy would refuse."},
    )
    filters = fields.List(
        fields.Nested(TimeRangeLimitsRefusedFilterSchema),
        metadata={"description": "The time range filter defaults it would refuse."},
    )
    unlimited = fields.List(
        fields.Nested(TimeRangeLimitsChartLinkSchema),
        metadata={"description": "Charts on a dataset with no temporal column."},
    )
    unchecked = fields.List(
        fields.Nested(TimeRangeLimitsChartLinkSchema),
        metadata={"description": "Charts whose query can't be built."},
    )
    truncated = fields.Boolean(
        metadata={
            "description": "The dashboard or dataset has more readable charts than "
            "the first 50 checked."
        }
    )
    field_errors = fields.Dict(
        keys=fields.String(),
        values=fields.String(),
        metadata={
            "description": "The proposed policy's errors in the limits editor's "
            "words, by <rule>.<field>; nothing else is checked while there are any."
        },
    )
    effective_labels = fields.Nested(
        TimeRangeLimitsEffectiveLabelsSchema,
        metadata={
            "description": "What the global and the proposed policy enforce "
            "together, per rule, in the limits editor's words."
        },
    )
    span_label = fields.String(
        allow_none=True,
        metadata={
            "description": "The one span the global and the proposed policy "
            "enforce together, in words; null when none or both apply."
        },
    )
    dataset_rules = fields.List(
        fields.Nested(TimeRangeLimitsDatasetRulesSchema),
        metadata={
            "description": "Dashboard check only: the chart datasets' rules that "
            "are stricter than, or apply alongside, the proposed policy."
        },
    )


class ChartRangesEntrySchema(Schema):
    key = fields.String(metadata={"description": "The caller's name for the chart."})
    query_context = fields.Dict(
        metadata={"description": "The body the chart sends to /api/v1/chart/data."}
    )
    open_time_filter = fields.Boolean(
        metadata={
            "description": "An empty Time Range filter is in scope: the chart is "
            "judged with an open range too."
        }
    )


class ChartRangesRequestSchema(Schema):
    class Meta:  # pylint: disable=too-few-public-methods
        unknown = EXCLUDE

    charts = fields.List(
        fields.Raw(),
        required=True,
        validate=validate.Length(max=CHART_RANGES_MAX_CHARTS),
        metadata={
            "description": "One entry per chart, at most 50: a key with its "
            "`query_context`."
        },
    )


class ChartRangeSourceSchema(Schema):
    kind = fields.String(
        metadata={
            "description": "time_range, adhoc_filter, granularity, time_comparison "
            "or time_shift."
        }
    )
    query_index = fields.Integer(metadata={"description": "The query it is in."})
    index = fields.Integer(
        allow_none=True,
        metadata={
            "description": "The filter's index in the query's filters, or the time "
            "comparison's index; null otherwise."
        },
    )


class ChartRangeSchema(Schema):
    since = fields.String(allow_none=True, metadata={"description": "Naive ISO."})
    until = fields.String(allow_none=True, metadata={"description": "Naive ISO."})
    time_offset = fields.String(
        allow_none=True, metadata={"description": "The time comparison, if any."}
    )
    source = fields.List(
        fields.Nested(ChartRangeSourceSchema),
        allow_none=True,
        metadata={"description": "Where the range comes from; null when unknown."},
    )


class ChartRangesErrorSchema(Schema):
    status = fields.Integer(metadata={"description": "The chart route's status."})
    body = fields.Dict(metadata={"description": "The chart route's JSON body."})


class TimeRangeLimitSchema(Schema):
    source = fields.String(metadata={"description": "global, dataset or dashboard."})
    quantity = fields.Integer()
    time_grain = fields.String()
    count = fields.Integer(metadata={"description": "The time grain's count."})
    unit = fields.String(metadata={"description": "The time grain's unit."})
    sub_day = fields.Boolean()
    label = fields.String(metadata={"description": "The rule's length in words."})


class TimeRangeBoundSchema(Schema):
    value = fields.String(metadata={"description": "Naive ISO, server-local."})
    limit = fields.Nested(TimeRangeLimitSchema)
    day_reason = fields.String(
        metadata={"description": "Why a calendar day past the bound is disabled."}
    )


class TimeRangeBindingSpanSchema(Schema):
    limit = fields.Nested(TimeRangeLimitSchema)
    start = fields.String(metadata={"description": "The earliest start, naive ISO."})


class TimeRangeLimitTextSchema(Schema):
    span = fields.Nested(
        TimeRangeBindingSpanSchema,
        allow_none=True,
        metadata={"description": "The span rule that binds at the range's end."},
    )
    parts = fields.String(metadata={"description": "The limits in words."})
    line = fields.String(metadata={"description": "The limit line."})
    dashboard_line = fields.String(
        metadata={"description": "The limit line on a dashboard."}
    )


class TimeRangeResolvedLimitsSchema(TimeRangeLimitTextSchema):
    max_span = fields.List(fields.Nested(TimeRangeLimitSchema))
    earliest_start = fields.Nested(TimeRangeBoundSchema, allow_none=True)
    latest_end = fields.Nested(TimeRangeBoundSchema, allow_none=True)


class TimeRangeFailureSchema(Schema):
    reason = fields.String(
        metadata={
            "description": "NO_VALID_RANGE, UNBOUNDED_RANGE, MAX_SPAN_EXCEEDED, "
            "MAX_LOOK_BACK_EXCEEDED or MAX_LOOK_FORWARD_EXCEEDED."
        }
    )
    rule = fields.String(allow_none=True)
    field = fields.String(metadata={"description": "range, start or end."})
    source = fields.String(allow_none=True)
    limit = fields.Nested(TimeRangeLimitSchema, allow_none=True)
    bound = fields.String(allow_none=True, metadata={"description": "Naive ISO."})
    message = fields.String()
    plain_message = fields.String(
        metadata={"description": "The message off any dashboard."}
    )
    length = fields.String(
        allow_none=True,
        metadata={"description": "The range's length in the broken span's unit."},
    )


class ChartRangeFailureSchema(TimeRangeFailureSchema):
    range = fields.Nested(ChartRangeSchema)


class ChartRangesJudgementSchema(Schema):
    status = fields.String(
        metadata={"description": "valid, invalid, unbounded or unavailable."}
    )
    failures = fields.List(fields.Nested(ChartRangeFailureSchema))
    earliest_start = fields.Nested(TimeRangeBoundSchema, allow_none=True)


class ChartRangesChartSchema(Schema):
    key = fields.String()
    judgement = fields.Nested(
        ChartRangesJudgementSchema,
        metadata={
            "description": "Status ok only: the ranges judged with the limits the "
            "chart data route applies."
        },
    )
    status = fields.String(metadata={"description": "ok or error."})
    ranges = fields.List(fields.Nested(ChartRangeSchema))
    non_temporal = fields.Boolean(
        metadata={"description": "True only for a verified non-temporal request."}
    )
    dataset_id = fields.Integer(allow_none=True)
    dashboard_id = fields.Integer(
        allow_none=True,
        metadata={"description": "The dashboard whose limits apply, if any."},
    )
    error = fields.Nested(ChartRangesErrorSchema)


class ChartRangesResponseSchema(Schema):
    now = fields.String(metadata={"description": "The server clock, naive ISO."})
    today = fields.String(metadata={"description": "Midnight of now, naive ISO."})
    timezone = fields.String()
    charts = fields.List(fields.Nested(ChartRangesChartSchema))


class TimeRangeCheckLevelSchema(Schema):
    source = fields.String(
        required=True, validate=validate.OneOf(["global", "dataset", "dashboard"])
    )
    policy = fields.Dict(allow_none=True, required=True)


class TimeRangeCheckRequestSchema(Schema):
    levels = fields.List(
        fields.Nested(TimeRangeCheckLevelSchema),
        required=True,
        validate=validate.Length(max=TIME_RANGE_CHECK_MAX_LEVELS),
        metadata={"description": "The levels to judge with, in level order."},
    )
    time_ranges = fields.List(
        fields.String(),
        required=True,
        validate=validate.Length(min=1, max=TIME_RANGE_CHECK_MAX_RANGES),
        metadata={"description": "The time ranges to judge."},
    )


class TimeRangeCheckRangeSchema(TimeRangeLimitTextSchema):
    time_range = fields.String()
    status = fields.String(metadata={"description": "checked or error."})
    since = fields.String(allow_none=True, metadata={"description": "Naive ISO."})
    until = fields.String(allow_none=True, metadata={"description": "Naive ISO."})
    failures = fields.List(fields.Nested(TimeRangeFailureSchema))
    message = fields.String(metadata={"description": "Status error only."})


class TimeRangeCheckResponseSchema(Schema):
    now = fields.String(metadata={"description": "The server clock, naive ISO."})
    today = fields.String(metadata={"description": "Midnight of now, naive ISO."})
    timezone = fields.String()
    unavailable = fields.Boolean(
        metadata={"description": "A rule's time grain has no length."}
    )
    limits = fields.Nested(
        TimeRangeResolvedLimitsSchema,
        allow_none=True,
        metadata={"description": "The levels merged, worded for a range with no end."},
    )
    ranges = fields.List(fields.Nested(TimeRangeCheckRangeSchema))
