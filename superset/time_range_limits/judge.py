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
"""
The time range limits judgement the browser shows: which rules a range
breaks, the resolved bounds the calendars grey days with, and the limit
line, all as JSON. The browser renders these and judges nothing itself.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from flask_babel import gettext as _

from superset.time_range_limits.policy import (
    _binding_span,
    _describe_length,
    _describe_limit,
    _format_bound,
    _grain_length,
    _length_unit,
    Bound,
    Constraint,
    date_range_failures,
    DateRangeFailure,
    resolve_time_range_limits,
    ResolvedTimeRangeLimits,
    Rule,
    RULES,
    TimeRangeLimits,
    TimeRangeLimitsInvalidError,
)

LEVEL_SOURCES = ("global", "dataset", "dashboard")
_MAX_QUANTITY = 9999


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def limit_payload(limit: Constraint) -> dict[str, Any]:
    """A rule and its level, with its length and its length in words."""
    count, unit = limit.length
    return {
        "source": limit.source,
        "quantity": limit.quantity,
        "time_grain": limit.time_grain,
        "count": count,
        "unit": unit,
        "sub_day": limit.sub_day,
        "label": _describe_limit(limit),
    }


def _start_day_reason(bound: Bound) -> str:
    return _(
        "Before the earliest start allowed (%(date)s)",
        date=_format_bound(bound.value, bound.limit),
    )


def _end_day_reason(bound: Bound) -> str:
    limit = bound.limit
    if limit.quantity == 0:
        return _("After today")
    # A day-or-longer bound is the exclusive midnight, so name the last allowed day.
    shown = bound.value if limit.sub_day else bound.value - timedelta(days=1)
    return _(
        "After the latest end allowed (%(date)s)", date=_format_bound(shown, limit)
    )


def bound_payload(bound: Bound | None, *, end: bool) -> dict[str, Any] | None:
    """
    A resolved look-back (``end=False``) or look-forward bound: its naive
    server-local value, the rule that set it, and why a calendar day past it
    can't be picked.
    """
    if bound is None:
        return None
    return {
        "value": _iso(bound.value),
        "limit": limit_payload(bound.limit),
        "day_reason": _end_day_reason(bound) if end else _start_day_reason(bound),
    }


def _look_back_part(limit: Constraint) -> str:
    if limit.quantity == 0:
        return _("from now") if limit.sub_day else _("from today")
    return _("within the last %(limit)s", limit=_describe_limit(limit))


def _look_forward_part(limit: Constraint) -> str:
    if limit.quantity == 0:
        return _("up to now") if limit.sub_day else _("no future dates")
    return _("up to %(limit)s ahead", limit=_describe_limit(limit))


def _limit_sentence(source: str, text: str) -> str:
    if source == "dashboard":
        return _("Limit on this dashboard: %(limits)s.", limits=text)
    if source == "dataset":
        return _("Limit on this dataset: %(limits)s.", limits=text)
    return _("Admin limit: %(limits)s.", limits=text)


def limit_text(limits: ResolvedTimeRangeLimits, anchor: datetime) -> dict[str, Any]:
    """
    The limits in words for a range ending at ``anchor`` (``today`` for a
    range with no end): the span that binds there, ``parts`` such as "up to 90
    days, within the last 13 months, no future dates", the one-line ``line``
    ("Limit on this dataset: ….", "Time range limit: …." when levels mix) and
    the dashboard's ``dashboard_line`` ("Limit on this dashboard: …", no full
    stop). Empty strings when no rule is set.
    """
    parts: list[tuple[str, str]] = []
    binding = _binding_span(anchor, limits.max_span)
    if binding is not None:
        parts.append(
            (
                binding[0].source,
                _("up to %(limit)s", limit=_describe_limit(binding[0])),
            )
        )
    if (start := limits.earliest_start) is not None:
        parts.append((start.limit.source, _look_back_part(start.limit)))
    if (end := limits.latest_end) is not None:
        parts.append((end.limit.source, _look_forward_part(end.limit)))
    text = ", ".join(part for _source, part in parts)
    sources = {source for source, _part in parts}
    if not parts:
        line = ""
    elif len(sources) == 1:
        line = _limit_sentence(parts[0][0], text)
    else:
        line = _("Time range limit: %(limits)s.", limits=text)
    return {
        "span": (
            {"limit": limit_payload(binding[0]), "start": _iso(binding[1])}
            if binding is not None
            else None
        ),
        "parts": text,
        "line": line,
        "dashboard_line": (
            _("Limit on this dashboard: %(limits)s", limits=text) if parts else ""
        ),
    }


def limits_payload(limits: ResolvedTimeRangeLimits, today: datetime) -> dict[str, Any]:
    """Resolved limits as the browser reads them, worded for a range with no end."""
    return {
        "max_span": [limit_payload(limit) for limit in limits.max_span],
        "earliest_start": bound_payload(limits.earliest_start, end=False),
        "latest_end": bound_payload(limits.latest_end, end=True),
        **limit_text(limits, today),
    }


def failure_payload(
    failure: DateRangeFailure, since: datetime | None, until: datetime | None
) -> dict[str, Any]:
    """
    One way a range breaks the limits. ``length`` is the range's length in the
    unit of a span rule it breaks, e.g. "4 months".
    """
    limit = failure.limit
    return {
        "reason": failure.reason_code,
        "rule": failure.rule,
        "field": failure.field,
        "source": failure.source,
        "limit": limit_payload(limit) if limit is not None else None,
        "bound": _iso(failure.bound),
        "message": failure.message,
        "length": (
            _describe_length(since, until, _length_unit(limit))
            if failure.reason_code == "MAX_SPAN_EXCEEDED"
            and limit is not None
            and since is not None
            and until is not None
            else None
        ),
    }


def judge_range(
    since: datetime | None,
    until: datetime | None,
    limits: ResolvedTimeRangeLimits,
    *,
    time_offset: str | None = None,
    dashboard_id: int | None = None,
) -> list[dict[str, Any]]:
    """
    Every failure of one range, as ``failure_payload``. With a dashboard, an
    open range's ``plain_message`` is its message off the dashboard, which
    Explore shows; otherwise it equals ``message``. Raises ``ValueError`` when
    ``since > until``.
    """
    failures = date_range_failures(
        since, until, limits, time_offset=time_offset, dashboard_id=dashboard_id
    )
    plain = (
        date_range_failures(since, until, limits, time_offset=time_offset)
        if dashboard_id is not None
        and any(item.reason_code == "UNBOUNDED_RANGE" for item in failures)
        else failures
    )
    return [
        {**failure_payload(failure, since, until), "plain_message": other.message}
        for failure, other in zip(failures, plain, strict=True)
    ]


class LevelsInvalidError(ValueError):
    """A level the browser sent isn't a policy."""


def _parse_rule(name: str, value: Any) -> Rule | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise LevelsInvalidError(f"{name} must be an object")
    quantity, grain = value.get("quantity"), value.get("time_grain")
    if (
        isinstance(quantity, bool)
        or not isinstance(quantity, int)
        or not 0 <= quantity <= _MAX_QUANTITY
    ):
        raise LevelsInvalidError(f"{name}.quantity must be a whole number")
    if not isinstance(grain, str):
        raise LevelsInvalidError(f"{name}.time_grain must be a string")
    return Rule(quantity, grain)


def parse_levels(
    levels: Sequence[dict[str, Any]],
) -> list[tuple[str, TimeRangeLimits | None]]:
    """
    The ``[{"source", "policy"}]`` levels of a check request, in order. A rule
    whose time grain has no length raises ``TimeRangeLimitsInvalidError``, as
    loading a stored one does; any other bad value raises
    ``LevelsInvalidError``.
    """
    parsed: list[tuple[str, TimeRangeLimits | None]] = []
    for level in levels:
        policy = level.get("policy")
        if policy is None:
            parsed.append((level["source"], None))
            continue
        rules = {rule: _parse_rule(rule, policy.get(rule)) for rule in RULES}
        for rule, value in rules.items():
            if value is not None and _grain_length(value.time_grain) is None:
                raise TimeRangeLimitsInvalidError(
                    f"Time grain {value.time_grain} has no length",
                    f"{rule}.time_grain",
                )
        limits = TimeRangeLimits(**rules)
        parsed.append(
            (level["source"], None if limits == TimeRangeLimits() else limits)
        )
    return parsed


def resolve_levels(
    levels: Sequence[tuple[str, TimeRangeLimits | None]], now: datetime
) -> ResolvedTimeRangeLimits:
    """The levels merged at ``now``; no rule at all leaves no limit."""
    return resolve_time_range_limits(levels, now) or ResolvedTimeRangeLimits()
