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
The time range limits judgement the browser renders: every failure of a
range, the limit line, the calendar day reasons, the editors' field errors
and labels, the chart ranges judgement and ``POST
/api/v1/time_range_limits/check/``. The cases of the former browser parity
fixture are the ``JUDGE_CASES`` below.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import pytest
from flask import current_app
from freezegun import freeze_time
from pytest_mock import MockerFixture

from tests.fixtures.time_range_policy import ALIAS_ADDONS


def P(  # noqa: N802
    span: tuple[int, str] | None = None,
    back: tuple[int, str] | None = None,
    forward: tuple[int, str] | None = None,
) -> dict[str, Any]:
    """A stored policy, each rule as ``(quantity, time_grain)``."""

    def rule(value: tuple[int, str] | None) -> dict[str, Any] | None:
        return {"quantity": value[0], "time_grain": value[1]} if value else None

    return {
        "schema_version": 1,
        "max_span": rule(span),
        "max_look_back": rule(back),
        "max_look_forward": rule(forward),
    }


def _date(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _resolve(levels: list[tuple[str, Any]], now: str) -> Any:
    from superset.time_range_limits.policy import (
        parse_time_range_limits,
        resolve_time_range_limits,
    )

    return resolve_time_range_limits(
        [(source, parse_time_range_limits(raw)) for source, raw in levels],
        datetime.fromisoformat(now),
    )


# Levels in level order (global, dataset, dashboard), the server's now, the
# resolved since and until, the options, and the expected first outcome.
JUDGE_CASES = [
    pytest.param(
        [("global", P(span=(90, "P1D")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-04-01T00:00:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding day exactly limit",
    ),
    pytest.param(
        [("global", P(span=(90, "P1D")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-04-01T00:00:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 90, "time_grain": "P1D"},
            "message": "Range can't be longer than 90 days. This one is 91 days.",
        },
        id="whole unit rounding day plus one second",
    ),
    pytest.param(
        [("global", P(span=(6, "PT1H")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-01-01T06:00:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding hour exactly limit",
    ),
    pytest.param(
        [("global", P(span=(6, "PT1H")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-01-01T06:00:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 6, "time_grain": "PT1H"},
            "message": "Range can't be longer than 6 hours. This one is 7 hours.",
        },
        id="whole unit rounding hour plus one second",
    ),
    pytest.param(
        [("global", P(span=(15, "PT1M")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-01-01T00:15:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding minute exactly limit",
    ),
    pytest.param(
        [("global", P(span=(15, "PT1M")))],
        "2026-04-01T12:00:00",
        "2026-01-01T00:00:00",
        "2026-01-01T00:15:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 15, "time_grain": "PT1M"},
            "message": "Range can't be longer than 15 minutes. This one is 16 minutes.",
        },
        id="whole unit rounding minute plus one second",
    ),
    pytest.param(
        [("global", P(span=(1, "P1M")))],
        "2026-04-01T12:00:00",
        "2026-02-28T00:00:00",
        "2026-03-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding month end exactly limit",
    ),
    pytest.param(
        [("global", P(span=(1, "P1M")))],
        "2026-04-01T12:00:00",
        "2026-02-28T00:00:00",
        "2026-03-31T00:00:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1M"},
            "message": "Range can't be longer than 1 month. This one is 2 months.",
        },
        id="whole unit rounding month end plus one second",
    ),
    pytest.param(
        [("global", P(span=(1, "P1Y")))],
        "2026-04-01T12:00:00",
        "2024-02-28T00:00:00",
        "2025-02-28T00:00:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding leap year exactly limit",
    ),
    pytest.param(
        [("global", P(span=(1, "P1Y")))],
        "2026-04-01T12:00:00",
        "2024-02-28T00:00:00",
        "2025-02-28T00:00:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1Y"},
            "message": "Range can't be longer than 1 year. This one is 2 years.",
        },
        id="whole unit rounding leap year plus one second",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-04-01T12:00:00",
        "2026-03-29T00:00:00",
        "2026-03-30T00:00:00",
        {},
        {"outcome": "pass"},
        id="whole unit rounding DST day wall clock exactly limit",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-04-01T12:00:00",
        "2026-03-29T00:00:00",
        "2026-03-30T00:00:01",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Range can't be longer than 1 day. This one is 2 days.",
        },
        id="whole unit rounding DST day wall clock plus one second",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-02-28T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="Last 3 months",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2024-02-28T00:00:00",
        "2024-05-31T00:00:00",
        {"time_offset": "1 year ago"},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 3, "time_grain": "P1M"},
            "message": (
                'Time comparison "1 year ago": Range can\'t be longer than 3 months. '
                "This one is 4 months."
            ),
        },
        id="Last 3 months, 1 year ago",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-04-01T00:00:00",
        "2025-07-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_FORWARD_EXCEEDED",
            "rule": "max_look_forward",
            "source": "global",
            "limit": {"quantity": 0, "time_grain": "P1D"},
            "message": "End can't be later than today.",
        },
        id="Current quarter",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-01-01T00:00:00",
        "2025-04-01T00:00:00",
        {},
        {"outcome": "pass"},
        id="previous calendar quarter",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T08:30:00",
        "2025-05-31T14:30:00",
        {},
        {"outcome": "pass"},
        id="sub-day 08:30:00",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T08:29:59",
        "2025-05-31T14:30:00",
        {},
        {"outcome": "pass"},
        id="sub-day 08:29:59",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T08:29:58",
        "2025-05-31T14:30:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 6, "time_grain": "PT1H"},
            "message": "Start can't be earlier than May 31, 2025 08:30 (6 hours ago).",
        },
        id="sub-day 08:29:58",
    ),
    pytest.param(
        [
            ("global", P(back=(13, "P1M"))),
            ("dataset", P(back=(13, "P1M"))),
            ("dashboard", P(back=(13, "P1M"))),
        ],
        "2025-05-31T14:30:00",
        "2023-01-01T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 13, "time_grain": "P1M"},
            "message": "Start can't be earlier than Apr 30, 2024 (13 months ago).",
        },
        id="tie 3 x 13 x P1M",
    ),
    pytest.param(
        [("global", P(back=(12, "P1M"))), ("dashboard", P(back=(1, "P1Y")))],
        "2025-05-31T14:30:00",
        "2023-01-01T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 12, "time_grain": "P1M"},
            "message": "Start can't be earlier than May 31, 2024 (12 months ago).",
        },
        id="12 x P1M vs 1 x P1Y",
    ),
    pytest.param(
        [
            ("global", P(back=(13, "P1M"))),
            ("dataset", P(back=(6, "P1M"))),
            ("dashboard", P(back=(13, "P1M"))),
        ],
        "2025-05-31T14:30:00",
        "2023-01-01T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "dataset",
            "limit": {"quantity": 6, "time_grain": "P1M"},
            "message": "Start can't be earlier than Nov 30, 2024 (6 months ago).",
        },
        id="dataset 6 x P1M",
    ),
    pytest.param(
        [("global", P(span=(90, "P1D"))), ("dashboard", P(span=(3, "P1M")))],
        "2025-05-31T14:30:00",
        "2025-02-28T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 90, "time_grain": "P1D"},
            "message": "Range can't be longer than 90 days. This one is 92 days.",
        },
        id="spans 90 x P1D + 3 x P1M",
    ),
    pytest.param(
        [("global", P(back=(3, "P1M")))],
        "2025-05-31T14:30:00",
        "2025-02-27T00:00:00",
        "2025-03-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 3, "time_grain": "P1M"},
            "message": "Start can't be earlier than Feb 28, 2025 (3 months ago).",
        },
        id="3 months back, May 31",
    ),
    pytest.param(
        [("global", P(back=(1, "P1Y")))],
        "2024-02-29T10:00:00",
        "2023-02-27T00:00:00",
        "2023-03-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1Y"},
            "message": "Start can't be earlier than Feb 28, 2023 (1 year ago).",
        },
        id="1 year back, Feb 29",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-01T00:00:00",
        None,
        {},
        {
            "outcome": "failure",
            "reason_code": "UNBOUNDED_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": "An end date is required.",
        },
        id="open end",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-01T00:00:00",
        None,
        {"dashboard_id": 7},
        {
            "outcome": "failure",
            "reason_code": "UNBOUNDED_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": (
                "This chart requires a bounded time range. Ask a dashboard editor to "
                "add or scope a time range filter."
            ),
        },
        id="open end + dashboard",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        None,
        None,
        {},
        {
            "outcome": "failure",
            "reason_code": "UNBOUNDED_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": "Choose a start and an end date. Time range limits are on.",
        },
        id="No filter",
    ),
    pytest.param(
        [("global", P(back=(0, "PT1H"))), ("dashboard", P(forward=(0, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T10:00:00",
        "2025-05-31T12:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "NO_VALID_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": (
                "No time range fits the limits: the earliest start (now) is not "
                "before the latest end (now). Ask an editor or admin to fix the "
                "limits."
            ),
        },
        id="NO_VALID closed",
    ),
    pytest.param(
        [("global", P(back=(0, "PT1H"))), ("dashboard", P(forward=(0, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T10:00:00",
        None,
        {},
        {
            "outcome": "failure",
            "reason_code": "NO_VALID_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": (
                "No time range fits the limits: the earliest start (now) is not "
                "before the latest end (now). Ask an editor or admin to fix the "
                "limits."
            ),
        },
        id="NO_VALID open end",
    ),
    pytest.param(
        [("global", P(back=(0, "PT1H"))), ("dashboard", P(forward=(0, "PT1H")))],
        "2025-05-31T14:30:00",
        None,
        None,
        {},
        {
            "outcome": "failure",
            "reason_code": "NO_VALID_RANGE",
            "rule": None,
            "source": None,
            "limit": None,
            "message": (
                "No time range fits the limits: the earliest start (now) is not "
                "before the latest end (now). Ask an editor or admin to fix the "
                "limits."
            ),
        },
        id="NO_VALID No filter",
    ),
    pytest.param(
        [("global", P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-02T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {"outcome": "since_after_until"},
        id="start after end (resolved dates swapped)",
    ),
    pytest.param(
        [("global", P()), ("dataset", P()), ("dashboard", P())],
        "2025-05-31T14:30:00",
        None,
        None,
        {},
        {"outcome": "no_limits"},
        id="no limits, No filter",
    ),
    pytest.param(
        [("global", P(back=(1, "PT0.5H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T13:00:00",
        "2025-05-31T14:30:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "PT0.5H"},
            "message": (
                "Start can't be earlier than May 31, 2025 14:00 (30 minutes ago)."
            ),
        },
        id="PT0.5H look-back",
    ),
    pytest.param(
        [("global", P(span=(1, "P0.25Y")))],
        "2025-05-31T14:30:00",
        "2024-02-28T00:00:00",
        "2024-05-31T00:00:00",
        {"time_offset": "1 year ago"},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P0.25Y"},
            "message": (
                'Time comparison "1 year ago": Range can\'t be longer than 1 quarter.'
                " This one is 2 quarters."
            ),
        },
        id="P0.25Y span, 1 year ago",
    ),
    pytest.param(
        [("global", P(span=(1, "P3M")))],
        "2025-05-31T14:30:00",
        "2025-01-01T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P3M"},
            "message": "Range can't be longer than 1 quarter. This one is 2 quarters.",
        },
        id="P3M span",
    ),
    pytest.param(
        [("global", P(back=(2, "P3M")))],
        "2025-05-31T14:30:00",
        "2024-11-01T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 2, "time_grain": "P3M"},
            "message": "Start can't be earlier than Nov 30, 2024 (2 quarters ago).",
        },
        id="P3M look-back x 2",
    ),
    pytest.param(
        [("global", P(span=(1, "P1Q")))],
        "2025-05-31T14:30:00",
        "2025-02-28T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {"outcome": "invalid_policy"},
        id="unknown grain P1Q",
    ),
    pytest.param(
        [("global", P(back=(3, "P1M")))],
        "2025-05-31T14:30:00",
        "2025-02-28T00:00:00",
        "2025-05-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="month end, 3 months back passes at the clamped bound",
    ),
    pytest.param(
        [("global", P(back=(1, "P1Y")))],
        "2024-02-29T10:00:00",
        "2023-02-28T00:00:00",
        "2024-02-29T00:00:00",
        {},
        {"outcome": "pass"},
        id="leap day, 1 year back passes at the clamped bound",
    ),
    pytest.param(
        [("global", P(span=(1, "P1M")))],
        "2025-05-31T14:30:00",
        "2025-02-28T00:00:00",
        "2025-03-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="month end, 1 month span from Mar 31",
    ),
    pytest.param(
        [("global", P(span=(1, "P1M")))],
        "2025-05-31T14:30:00",
        "2025-02-27T00:00:00",
        "2025-03-31T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1M"},
            "message": "Range can't be longer than 1 month. This one is 2 months.",
        },
        id="month end, 1 month span from Feb 27 fails",
    ),
    pytest.param(
        [("global", P(back=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-31T00:00:00",
        "2025-05-31T14:00:00",
        {},
        {"outcome": "pass"},
        id="zero look-back, start today passes",
    ),
    pytest.param(
        [("global", P(back=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-30T00:00:00",
        "2025-05-31T14:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 0, "time_grain": "P1D"},
            "message": "Start can't be earlier than today.",
        },
        id="zero look-back, start yesterday fails",
    ),
    pytest.param(
        [("global", P(forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2025-05-30T00:00:00",
        "2025-06-01T00:00:00",
        {},
        {"outcome": "pass"},
        id="zero look-forward, end tomorrow midnight passes",
    ),
    pytest.param(
        [("global", P(forward=(0, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T00:00:00",
        "2025-05-31T14:30:01",
        {},
        {"outcome": "pass"},
        id="zero look-forward in hours, end one second past now passes",
    ),
    pytest.param(
        [("global", P(forward=(0, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T00:00:00",
        "2025-05-31T14:30:02",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_FORWARD_EXCEEDED",
            "rule": "max_look_forward",
            "source": "global",
            "limit": {"quantity": 0, "time_grain": "PT1H"},
            "message": "End can't be later than now.",
        },
        id="zero look-forward in hours, end two seconds past now fails",
    ),
    pytest.param(
        [("global", P(span=(6, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T08:30:00",
        "2025-05-31T14:30:00",
        {},
        {"outcome": "pass"},
        id="sub-day span of exactly 6 hours passes",
    ),
    pytest.param(
        [("global", P(span=(6, "PT1H")))],
        "2025-05-31T14:30:00",
        "2025-05-31T08:29:59",
        "2025-05-31T14:30:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 6, "time_grain": "PT1H"},
            "message": "Range can't be longer than 6 hours. This one is 7 hours.",
        },
        id="sub-day span one second over fails",
    ),
    pytest.param(
        [("global", P(span=(1, "PT1H")))],
        "2026-06-15T12:00:00",
        "2026-06-11T12:00:01",
        "2026-06-11T14:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "PT1H"},
            "message": "Range can't be longer than 1 hour. This one is 2 hours.",
        },
        id="1 hour span, 1 hour 59 minutes 59 seconds reads 2 hours",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-06-15T12:00:00",
        "2026-06-11T00:00:00",
        "2026-06-12T23:59:59",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Range can't be longer than 1 day. This one is 2 days.",
        },
        id="1 day span, 1 day 23 hours 59 minutes 59 seconds reads 2 days",
    ),
    pytest.param(
        [("global", P(span=(1, "P1W")))],
        "2026-06-15T12:00:00",
        "2026-06-01T00:00:01",
        "2026-06-15T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1W"},
            "message": "Range can't be longer than 1 week. This one is 2 weeks.",
        },
        id="1 week span, 13 days 23 hours 59 minutes 59 seconds reads 2 weeks",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2026-03-29T08:00:00",
        "2026-03-29T02:00:00",
        "2026-03-29T08:00:00",
        {},
        {"outcome": "pass"},
        id="spring, 6 hours back, start 02:00 passes",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2026-03-29T08:00:00",
        "2026-03-29T01:59:58",
        "2026-03-29T08:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 6, "time_grain": "PT1H"},
            "message": "Start can't be earlier than Mar 29, 2026 02:00 (6 hours ago).",
        },
        id="spring, 6 hours back, start 01:59:58 fails",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2026-10-25T05:00:00",
        "2026-10-24T23:00:00",
        "2026-10-25T05:00:00",
        {},
        {"outcome": "pass"},
        id="autumn, 6 hours back, start 23:00 the day before passes",
    ),
    pytest.param(
        [("global", P(back=(6, "PT1H")))],
        "2026-10-25T05:00:00",
        "2026-10-24T22:59:58",
        "2026-10-25T05:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 6, "time_grain": "PT1H"},
            "message": "Start can't be earlier than Oct 24, 2026 23:00 (6 hours ago).",
        },
        id="autumn, 6 hours back, start 22:59:58 the day before fails",
    ),
    pytest.param(
        [("global", P(forward=(2, "PT1H")))],
        "2026-03-29T00:30:00",
        "2026-03-29T00:00:00",
        "2026-03-29T02:30:00",
        {},
        {"outcome": "pass"},
        id="spring, 2 hours forward, end 02:30 passes",
    ),
    pytest.param(
        [("global", P(forward=(2, "PT1H")))],
        "2026-03-29T00:30:00",
        "2026-03-29T00:00:00",
        "2026-03-29T02:30:02",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_FORWARD_EXCEEDED",
            "rule": "max_look_forward",
            "source": "global",
            "limit": {"quantity": 2, "time_grain": "PT1H"},
            "message": "End can't be later than Mar 29, 2026 02:30 (2 hours from now).",
        },
        id="spring, 2 hours forward, end 02:30:02 fails",
    ),
    pytest.param(
        [("global", P(back=(1, "P1D")))],
        "2026-03-29T14:30:00",
        "2026-03-28T00:00:00",
        "2026-03-29T14:00:00",
        {},
        {"outcome": "pass"},
        id="spring, 1 day back from 14:30, start Mar 28 passes",
    ),
    pytest.param(
        [("global", P(back=(1, "P1D")))],
        "2026-03-29T14:30:00",
        "2026-03-27T23:00:00",
        "2026-03-29T14:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Start can't be earlier than Mar 28, 2026 (1 day ago).",
        },
        id="spring, 1 day back from 14:30, start Mar 27 23:00 fails",
    ),
    pytest.param(
        [("global", P(back=(1, "P1D")))],
        "2026-03-30T10:00:00",
        "2026-03-29T00:00:00",
        "2026-03-30T10:00:00",
        {},
        {"outcome": "pass"},
        id="spring, 1 day back from Mar 30, start Mar 29 passes",
    ),
    pytest.param(
        [("global", P(back=(1, "P1D")))],
        "2026-03-30T10:00:00",
        "2026-03-28T23:00:00",
        "2026-03-30T10:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Start can't be earlier than Mar 29, 2026 (1 day ago).",
        },
        id="spring, 1 day back from Mar 30, start Mar 28 23:00 fails",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-03-30T12:00:00",
        "2026-03-29T00:00:00",
        "2026-03-30T00:00:00",
        {},
        {"outcome": "pass"},
        id="spring, 1 day span over the 23-hour day passes",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-03-30T12:00:00",
        "2026-03-29T00:00:00",
        "2026-03-30T01:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Range can't be longer than 1 day. This one is 2 days.",
        },
        id="spring, 1 day span to 01:00 the next day fails",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-10-26T12:00:00",
        "2026-10-25T00:00:00",
        "2026-10-26T00:00:00",
        {},
        {"outcome": "pass"},
        id="autumn, 1 day span over the 25-hour day passes",
    ),
    pytest.param(
        [("global", P(span=(1, "P1D")))],
        "2026-10-26T12:00:00",
        "2026-10-25T00:00:00",
        "2026-10-26T01:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "Range can't be longer than 1 day. This one is 2 days.",
        },
        id="autumn, 1 day span to 01:00 the next day fails",
    ),
    pytest.param(
        [("dataset", P(back=(6, "P1M"))), ("dashboard", P(forward=(0, "P1D")))],
        "2025-05-31T14:30:00",
        "2024-01-01T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "dataset",
            "limit": {"quantity": 6, "time_grain": "P1M"},
            "message": "Start can't be earlier than Nov 30, 2024 (6 months ago).",
        },
        id="dataset look-back, dashboard look-forward, start too early",
    ),
    pytest.param(
        [("dataset", P(forward=(0, "P1D"))), ("dashboard", P(back=(6, "P1M")))],
        "2025-05-31T14:30:00",
        "2024-01-01T00:00:00",
        "2025-05-01T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "dashboard",
            "limit": {"quantity": 6, "time_grain": "P1M"},
            "message": "Start can't be earlier than Nov 30, 2024 (6 months ago).",
        },
        id="dashboard look-back, dataset look-forward, start too early",
    ),
    pytest.param(
        [
            ("global", None),
            ("dataset", P(span=(30, "P1D"))),
            ("dashboard", P(span=(30, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-09-15T00:00:00",
        "2026-10-30T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "dataset",
            "limit": {"quantity": 30, "time_grain": "P1D"},
            "message": "Range can't be longer than 30 days. This one is 45 days.",
        },
        id="span tie dataset=dashboard 30 d",
    ),
    pytest.param(
        [
            ("global", None),
            ("dataset", P(back=(30, "P1D"))),
            ("dashboard", P(back=(30, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-09-01T00:00:00",
        "2026-10-30T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "dataset",
            "limit": {"quantity": 30, "time_grain": "P1D"},
            "message": "Start can't be earlier than Sep 30, 2026 (30 days ago).",
        },
        id="look-back tie 30 d",
    ),
    pytest.param(
        [
            ("global", None),
            ("dataset", P(forward=(1, "P1D"))),
            ("dashboard", P(forward=(1, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-10-30T00:00:00",
        "2026-11-05T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_FORWARD_EXCEEDED",
            "rule": "max_look_forward",
            "source": "dataset",
            "limit": {"quantity": 1, "time_grain": "P1D"},
            "message": "End can't be later than Oct 31, 2026 (1 day from now).",
        },
        id="look-forward tie 1 d",
    ),
    pytest.param(
        [
            ("global", None),
            ("dataset", P(span=(4, "P1W"))),
            ("dashboard", P(span=(28, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-09-15T00:00:00",
        "2026-10-30T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "dataset",
            "limit": {"quantity": 4, "time_grain": "P1W"},
            "message": "Range can't be longer than 4 weeks. This one is 7 weeks.",
        },
        id="span tie in other units (4 weeks vs 28 days)",
    ),
    pytest.param(
        [
            ("global", None),
            ("dataset", P(span=(30, "P1D"))),
            ("dashboard", P(span=(20, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-09-15T00:00:00",
        "2026-10-30T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "dashboard",
            "limit": {"quantity": 20, "time_grain": "P1D"},
            "message": "Range can't be longer than 20 days. This one is 45 days.",
        },
        id="control: dashboard stricter (20 d vs 30 d)",
    ),
    pytest.param(
        [
            ("global", P(span=(30, "P1D"))),
            ("dataset", P(span=(30, "P1D"))),
            ("dashboard", P(span=(30, "P1D"))),
        ],
        "2026-10-30T12:00:00",
        "2026-09-15T00:00:00",
        "2026-10-30T00:00:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_SPAN_EXCEEDED",
            "rule": "max_span",
            "source": "global",
            "limit": {"quantity": 30, "time_grain": "P1D"},
            "message": "Range can't be longer than 30 days. This one is 45 days.",
        },
        id="control: global ties too (global first both orders)",
    ),
    pytest.param(
        [("global", P(span=(1, "P1M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2026-03-31T10:00:00",
        "2026-02-28T00:00:00",
        "2026-03-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="Last month on Mar 31, 1 month span passes",
    ),
    pytest.param(
        [("global", P(span=(1, "P3M"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2026-05-31T10:00:00",
        "2026-02-28T00:00:00",
        "2026-05-31T00:00:00",
        {},
        {"outcome": "pass"},
        id="Last quarter on May 31, 1 quarter span passes",
    ),
    pytest.param(
        [("global", P(span=(1, "P1Y"), back=(13, "P1M"), forward=(0, "P1D")))],
        "2028-02-29T10:00:00",
        "2027-02-28T00:00:00",
        "2028-02-29T00:00:00",
        {},
        {"outcome": "pass"},
        id="Last year on Feb 29, 1 year span passes",
    ),
    pytest.param(
        [("global", P(back=(7, "P1D"), forward=(0, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-10-27T14:30:00",
        "2026-11-03T14:30:00",
        {},
        {"outcome": "pass"},
        id="7 days back, start exactly at now minus 7 days passes",
    ),
    pytest.param(
        [("global", P(back=(7, "P1D"), forward=(0, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-10-27T14:29:59",
        "2026-11-03T14:30:00",
        {},
        {"outcome": "pass"},
        id="7 days back, start one second earlier passes",
    ),
    pytest.param(
        [("global", P(back=(7, "P1D"), forward=(0, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-10-26T23:59:59",
        "2026-11-03T14:30:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 7, "time_grain": "P1D"},
            "message": "Start can't be earlier than Oct 27, 2026 (7 days ago).",
        },
        id="7 days back, start one second before midnight 7 days ago fails",
    ),
    pytest.param(
        [("global", P(back=(7, "P1D"), forward=(0, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-10-27T00:00:00",
        "2026-11-03T00:00:00",
        {},
        {"outcome": "pass"},
        id="Last 7 days, 7 days back passes",
    ),
    pytest.param(
        [("global", P(back=(7, "P1D"), forward=(0, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-11-03T00:00:00",
        "2026-11-04T00:00:00",
        {},
        {"outcome": "pass"},
        id="Today, zero look-forward passes",
    ),
    pytest.param(
        [("global", P(back=(0, "P1D"), forward=(1, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-11-03T00:00:00",
        "2026-11-04T00:00:00",
        {},
        {"outcome": "pass"},
        id="Today, zero look-back passes",
    ),
    pytest.param(
        [("global", P(back=(0, "P1D"), forward=(1, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-11-03T14:30:00",
        "2026-11-04T00:00:00",
        {},
        {"outcome": "pass"},
        id="zero look-back, start at now passes",
    ),
    pytest.param(
        [("global", P(back=(0, "P1D"), forward=(1, "P1D")))],
        "2026-11-03T14:30:00",
        "2026-11-02T23:59:59",
        "2026-11-03T14:30:00",
        {},
        {
            "outcome": "failure",
            "reason_code": "MAX_LOOK_BACK_EXCEEDED",
            "rule": "max_look_back",
            "source": "global",
            "limit": {"quantity": 0, "time_grain": "P1D"},
            "message": "Start can't be earlier than today.",
        },
        id="zero look-back, start one second before midnight today fails",
    ),
]


def _outcome(
    levels: list[tuple[str, Any]],
    now: str,
    since: str | None,
    until: str | None,
    options: dict[str, Any],
) -> dict[str, Any]:
    from superset.time_range_limits.judge import judge_range
    from superset.time_range_limits.policy import (
        TimeRangeLimitError,
        TimeRangeLimitsInvalidError,
        validate_date_range,
    )

    try:
        limits = _resolve(levels, now)
    except TimeRangeLimitsInvalidError:
        return {"outcome": "invalid_policy"}
    if limits is None:
        return {"outcome": "no_limits"}
    try:
        judged = judge_range(_date(since), _date(until), limits, **options)
    except ValueError:
        return {"outcome": "since_after_until"}
    error = None
    try:
        validate_date_range(
            _date(since), _date(until), limits, timezone="UTC", **options
        )
    except TimeRangeLimitError as ex:
        error = ex.error
    if error is not None:
        extra = error.extra or {}
        # The browser's first failure is the one the query check refuses.
        assert judged[0]["reason"] == extra["reason_code"]
        assert judged[0]["message"] == error.message
        assert judged[0]["source"] == extra["source"]
        return {
            "outcome": "failure",
            "reason_code": extra["reason_code"],
            "rule": extra["rule"],
            "source": extra["source"],
            "limit": extra["limit"],
            "message": error.message,
        }
    assert judged == []
    return {"outcome": "pass"}


@pytest.mark.parametrize("levels,now,since,until,options,expected", JUDGE_CASES)
def test_judge_case(
    mocker: MockerFixture,
    levels: list[tuple[str, Any]],
    now: str,
    since: str | None,
    until: str | None,
    options: dict[str, Any],
    expected: dict[str, Any],
) -> None:
    mocker.patch.dict(current_app.config, ALIAS_ADDONS)
    assert _outcome(levels, now, since, until, options) == expected


NOW = "2025-05-31T14:30:00"
TODAY = "2025-05-31T00:00:00"
POLICY_A = P(span=(3, "P1M"), back=(13, "P1M"), forward=(0, "P1D"))


def _failures(
    levels: list[tuple[str, Any]],
    since: str | None,
    until: str | None,
    **options: Any,
) -> list[dict[str, Any]]:
    from superset.time_range_limits.judge import judge_range

    return judge_range(_date(since), _date(until), _resolve(levels, NOW), **options)


def _summary(failures: list[dict[str, Any]]) -> list[tuple[Any, ...]]:
    return [
        (failure["reason"], failure["field"], failure["source"], failure["message"])
        for failure in failures
    ]


def test_every_failure_of_a_range_with_the_comparison_prefix() -> None:
    failures = _failures(
        [("global", POLICY_A)],
        "2024-02-28T00:00:00",
        "2024-05-31T00:00:00",
        time_offset="1 year ago",
    )

    assert _summary(failures) == [
        (
            "MAX_SPAN_EXCEEDED",
            "range",
            "global",
            'Time comparison "1 year ago": Range can\'t be longer than 3 months. '
            "This one is 4 months.",
        ),
        (
            "MAX_LOOK_BACK_EXCEEDED",
            "start",
            "global",
            'Time comparison "1 year ago": Start can\'t be earlier than Apr 30, '
            "2024 (13 months ago).",
        ),
    ]
    assert failures[0]["rule"] == "max_span"
    assert failures[0]["limit"] == {
        "source": "global",
        "quantity": 3,
        "time_grain": "P1M",
        "count": 1,
        "unit": "month",
        "sub_day": False,
        "label": "3 months",
    }
    assert failures[0]["length"] == "4 months"
    assert failures[0]["bound"] == "2024-02-29T00:00:00"
    assert failures[1]["bound"] == "2024-04-30T00:00:00"
    assert failures[1]["length"] is None


def test_a_look_forward_failure_is_on_the_end_field() -> None:
    failures = _failures(
        [("global", POLICY_A)], "2025-04-01T00:00:00", "2025-07-01T00:00:00"
    )

    assert _summary(failures) == [
        (
            "MAX_LOOK_FORWARD_EXCEEDED",
            "end",
            "global",
            "End can't be later than today.",
        )
    ]
    assert failures[0]["bound"] == "2025-06-01T00:00:00"


@pytest.mark.parametrize(
    "since,dashboard_id,field,message,plain",
    [
        (
            "2025-05-01T00:00:00",
            None,
            "end",
            "An end date is required.",
            "An end date is required.",
        ),
        (
            "2025-05-01T00:00:00",
            7,
            "end",
            "This chart requires a bounded time range. Ask a dashboard editor to "
            "add or scope a time range filter.",
            "An end date is required.",
        ),
        (
            None,
            None,
            "range",
            "Choose a start and an end date. Time range limits are on.",
            "Choose a start and an end date. Time range limits are on.",
        ),
    ],
)
def test_an_open_range_only_fails_as_unbounded(
    since: str | None,
    dashboard_id: int | None,
    field: str,
    message: str,
    plain: str,
) -> None:
    failures = _failures([("global", POLICY_A)], since, None, dashboard_id=dashboard_id)

    assert [
        (item["reason"], item["field"], item["message"], item["plain_message"])
        for item in failures
    ] == [("UNBOUNDED_RANGE", field, message, plain)]


def test_an_impossible_policy_only_fails_as_no_valid_range() -> None:
    levels = [
        ("global", P(back=(0, "PT1H"))),
        ("dashboard", P(forward=(0, "PT1H"))),
    ]
    expected = [
        (
            "NO_VALID_RANGE",
            "range",
            None,
            "No time range fits the limits: the earliest start (now) is not before "
            "the latest end (now). Ask an editor or admin to fix the limits.",
        )
    ]

    assert _summary(_failures(levels, "2025-05-31T10:00:00", NOW)) == expected
    assert _summary(_failures(levels, "2025-05-31T10:00:00", None)) == expected
    assert _summary(_failures(levels, None, None)) == expected


@pytest.mark.parametrize(
    "rule,since,until,length",
    [
        ((90, "P1D"), "2024-01-01T00:00:00", "2025-01-01T00:00:00", "366 days"),
        ((3, "P1M"), "2024-01-01T00:00:00", "2025-01-01T00:00:00", "12 months"),
        ((1, "P3M"), "2024-01-01T00:00:00", "2025-01-01T00:00:00", "4 quarters"),
    ],
)
def test_a_span_failure_gives_the_length_in_the_rule_unit(
    rule: tuple[int, str], since: str, until: str, length: str
) -> None:
    failures = _failures([("dashboard", P(span=rule))], since, until)

    assert failures[0]["length"] == length


def _text(levels: list[tuple[str, Any]], anchor: str | None = TODAY) -> Any:
    from superset.time_range_limits.judge import limit_text

    return limit_text(_resolve(levels, NOW), datetime.fromisoformat(anchor or TODAY))


@pytest.mark.parametrize(
    "source,line",
    [
        (
            "dashboard",
            "Limit on this dashboard: up to 3 months, within the last 13 months, "
            "no future dates.",
        ),
        (
            "dataset",
            "Limit on this dataset: up to 3 months, within the last 13 months, "
            "no future dates.",
        ),
        (
            "global",
            "Admin limit: up to 3 months, within the last 13 months, no future dates.",
        ),
    ],
)
def test_the_limit_line_of_one_level(source: str, line: str) -> None:
    text = _text([(source, POLICY_A)])

    assert text["line"] == line
    assert text["parts"] == "up to 3 months, within the last 13 months, no future dates"
    assert text["dashboard_line"] == (
        "Limit on this dashboard: up to 3 months, within the last 13 months, "
        "no future dates"
    )


def test_the_limit_line_of_mixed_levels() -> None:
    text = _text(
        [
            ("global", P(back=(13, "P1M"), forward=(1, "P1W"))),
            ("dashboard", P(span=(90, "P1D"))),
        ]
    )

    assert text["line"] == (
        "Time range limit: up to 90 days, within the last 13 months, up to 1 week "
        "ahead."
    )
    assert text["dashboard_line"] == (
        "Limit on this dashboard: up to 90 days, within the last 13 months, up to "
        "1 week ahead"
    )


@pytest.mark.parametrize(
    "policy,line",
    [
        (P(back=(0, "P1D")), "Limit on this dashboard: from today."),
        (P(back=(0, "PT1H")), "Limit on this dashboard: from now."),
        (P(forward=(0, "PT1H")), "Limit on this dashboard: up to now."),
        (P(forward=(2, "P1W")), "Limit on this dashboard: up to 2 weeks ahead."),
    ],
)
def test_the_limit_line_words_zero_and_forward_limits(
    policy: dict[str, Any], line: str
) -> None:
    assert _text([("dashboard", policy)])["line"] == line


def test_the_limit_line_names_the_span_that_binds_at_the_range_end() -> None:
    levels = [("global", P(span=(90, "P1D"))), ("global", P(span=(3, "P1M")))]

    today = _text(levels)
    mid_may = _text(levels, "2025-05-15T00:00:00")

    assert today["line"] == "Admin limit: up to 90 days."
    assert today["span"]["limit"]["label"] == "90 days"
    assert today["span"]["start"] == "2025-03-02T00:00:00"
    assert mid_may["line"] == "Admin limit: up to 3 months."


def test_no_rule_has_no_limit_text() -> None:
    from superset.time_range_limits.judge import limit_text
    from superset.time_range_limits.policy import ResolvedTimeRangeLimits

    assert limit_text(ResolvedTimeRangeLimits(), datetime(2025, 5, 31)) == {
        "span": None,
        "parts": "",
        "line": "",
        "dashboard_line": "",
    }


@pytest.mark.parametrize(
    "policy,start,end",
    [
        (
            P(back=(13, "P1M"), forward=(0, "P1D")),
            ("2024-04-30T00:00:00", "Before the earliest start allowed (Apr 30, 2024)"),
            ("2025-06-01T00:00:00", "After today"),
        ),
        (
            P(forward=(2, "P1W")),
            None,
            (
                "2025-06-15T00:00:00",
                "After the latest end allowed (Jun 14, 2025)",
            ),
        ),
        (
            P(back=(36, "PT1H")),
            (
                "2025-05-30T02:30:00",
                "Before the earliest start allowed (May 30, 2025 02:30)",
            ),
            None,
        ),
    ],
)
def test_the_resolved_bounds_and_their_day_reasons(
    policy: dict[str, Any],
    start: tuple[str, str] | None,
    end: tuple[str, str] | None,
) -> None:
    from superset.time_range_limits.judge import limits_payload

    payload = limits_payload(
        _resolve([("dashboard", policy)], NOW), datetime.fromisoformat(TODAY)
    )

    for key, expected in (("earliest_start", start), ("latest_end", end)):
        bound = payload[key]
        assert ((bound["value"], bound["day_reason"]) if bound else None) == expected


@pytest.mark.parametrize(
    "rule,value,limit,error",
    [
        (
            "max_span",
            (13, "P1W"),
            (12, "P1W"),
            ("quantity", "Can't be longer than the admin limit (12 weeks)"),
        ),
        (
            "max_span",
            (366, "P1D"),
            (1, "P1Y"),
            ("quantity", "Can't be longer than the admin limit (1 year)"),
        ),
        (
            "max_look_back",
            (49, "PT1H"),
            (2, "P1D"),
            ("quantity", "Can't be earlier than the admin limit (2 days ago)"),
        ),
        ("max_look_back", (48, "PT1H"), (2, "P1D"), None),
        (
            "max_look_back",
            (1, "P1D"),
            (6, "PT1H"),
            ("time_grain", "Can't be earlier than the admin limit (6 hours ago)"),
        ),
        (
            "max_look_forward",
            (7, "PT1H"),
            (6, "PT1H"),
            ("quantity", "Can't be later than the admin limit (6 hours from now)"),
        ),
        ("max_span", (90, "P1D"), (1, "P1Y"), None),
        ("max_span", (900, "P1Y"), None, None),
        (
            "max_look_back",
            (3, "P1Y"),
            (2, "P1Y"),
            ("quantity", "Can't be earlier than the admin limit (2 years ago)"),
        ),
        (
            "max_look_forward",
            (2, "P1W"),
            (1, "P1W"),
            ("quantity", "Can't be later than the admin limit (1 week from now)"),
        ),
        (
            "max_look_forward",
            (1, "P1D"),
            (0, "P1D"),
            ("quantity", "Can't be later than the admin limit (Today)"),
        ),
        (
            "max_span",
            (3, "P3M"),
            (2, "P3M"),
            ("quantity", "Can't be longer than the admin limit (2 quarters)"),
        ),
    ],
)
def test_editor_field_errors_name_the_admin_limit(
    rule: str,
    value: tuple[int, str],
    limit: tuple[int, str] | None,
    error: tuple[str, str] | None,
) -> None:
    from superset.time_range_limits.policy import (
        editor_field_errors,
        parse_time_range_limits,
    )

    short = {"max_span": "span", "max_look_back": "back", "max_look_forward": "forward"}
    policy = parse_time_range_limits(P(**{short[rule]: value}))
    global_limits = parse_time_range_limits(P(**{short[rule]: limit}))

    errors = editor_field_errors(policy, None, global_limits)

    assert errors == ({f"{rule}.{error[0]}": error[1]} if error else {})


def test_editor_field_errors_skip_an_unchanged_rule() -> None:
    from superset.time_range_limits.policy import (
        editor_field_errors,
        parse_time_range_limits,
    )

    stored = P(span=(120, "P1D"))
    global_limits = parse_time_range_limits(P(span=(90, "P1D")))

    assert (
        editor_field_errors(parse_time_range_limits(stored), stored, global_limits)
        == {}
    )
    assert list(
        editor_field_errors(
            parse_time_range_limits(P(span=(100, "P1D"))), stored, global_limits
        )
    ) == ["max_span.quantity"]


@pytest.mark.parametrize(
    "global_policy,value,error",
    [
        (None, P(back=(0, "P1D"), forward=(0, "P1D")), True),
        (P(back=(0, "P1D")), P(back=(3, "P1M"), forward=(0, "PT1H")), True),
        (P(), P(back=(0, "P1D"), forward=(1, "P1D")), False),
        (None, P(forward=(0, "P1D")), False),
    ],
)
def test_editor_zero_window_error(
    global_policy: dict[str, Any] | None, value: dict[str, Any], error: bool
) -> None:
    from superset.time_range_limits.policy import (
        editor_field_errors,
        parse_time_range_limits,
    )

    errors = editor_field_errors(
        parse_time_range_limits(value), None, parse_time_range_limits(global_policy)
    )

    zero = "Look-back and look-forward can't both be 0: no time range would fit."
    assert errors.get("max_look_forward.quantity") == (zero if error else None)


@pytest.mark.parametrize(
    "rule,value,duration,label",
    [
        ("max_span", (1, "P1Y"), None, "1 year"),
        ("max_span", (2, "P3M"), None, "2 quarters"),
        ("max_look_back", (2, "P1Y"), None, "2 years ago"),
        ("max_look_back", (0, "P1D"), None, "Today"),
        ("max_look_back", (0, "PT1H"), None, "Now"),
        ("max_look_forward", (1, "P1W"), None, "1 week from now"),
        ("max_look_forward", (0, "P1W"), None, "Today"),
        ("max_look_forward", (0, "PT30M"), None, "Now"),
        ("max_look_back", (5, "P1Y"), "five years", "five years ago"),
    ],
)
def test_describe_rule_value(
    rule: str, value: tuple[int, str], duration: str | None, label: str
) -> None:
    from superset.time_range_limits.policy import describe_rule_value, Rule

    assert describe_rule_value(rule, Rule(*value), duration) == label


@pytest.mark.parametrize(
    "global_rule,level_rule,label",
    [
        ((1, "P1Y"), (90, "P1D"), "90 days"),
        ((1, "P1Y"), (12, "P1M"), "1 year"),
        ((2, "P1D"), (48, "PT1H"), "48 hours"),
        ((2, "P1D"), (49, "PT1H"), "2 days and 49 hours; both enforced"),
        ((3, "P1M"), (90, "P1D"), "3 months and 90 days; both enforced"),
        ((2, "P1M"), (9, "P1W"), "2 months"),
        ((12, "P1W"), (9, "P1W"), "9 weeks"),
        (None, (90, "P1D"), "90 days"),
        ((12, "P1W"), None, "12 weeks"),
        (None, None, "No limit"),
        ((1, "P3M"), (3, "P1M"), "1 quarter"),
        ((6, "PT1H"), (24, "PT15M"), "6 hours"),
        ((1, "P1M"), (30, "P1D"), "1 month and 30 days; both enforced"),
        ((2, "PT0.5H"), (1, "PT1H"), "60 minutes"),
    ],
)
def test_editor_effective_span_labels(
    mocker: MockerFixture,
    global_rule: tuple[int, str] | None,
    level_rule: tuple[int, str] | None,
    label: str,
) -> None:
    from superset.time_range_limits.policy import (
        editor_effective_labels,
        parse_time_range_limits,
    )

    mocker.patch.dict(current_app.config, ALIAS_ADDONS)
    labels = editor_effective_labels(
        parse_time_range_limits(P(span=global_rule)),
        parse_time_range_limits(P(span=level_rule)),
    )

    assert labels["max_span"] == label


def test_editor_effective_labels_word_each_rule() -> None:
    from superset.time_range_limits.policy import (
        editor_effective_labels,
        parse_time_range_limits,
    )

    labels = editor_effective_labels(
        parse_time_range_limits(P(back=(2, "P1D"), forward=(1, "P1W"))),
        parse_time_range_limits(P(back=(49, "PT1H"), forward=(0, "P1D"))),
    )

    assert labels == {
        "max_span": "No limit",
        "max_look_back": "2 days ago and 49 hours ago; both enforced",
        "max_look_forward": "Today",
    }


def test_dataset_rule_notes() -> None:
    from superset.time_range_limits.policy import (
        dataset_rule_notes,
        parse_time_range_limits,
    )

    notes = dataset_rule_notes(
        [
            ("stricter", parse_time_range_limits(P(span=(4, "P1W")))),
            ("beaten", parse_time_range_limits(P(span=(120, "P1D")))),
            ("both", parse_time_range_limits(P(span=(3, "P1M")))),
            ("none", None),
        ],
        parse_time_range_limits(P(span=(1, "P1Y"))),
        parse_time_range_limits(P(span=(90, "P1D"))),
    )

    assert notes == [
        {
            "name": "stricter",
            "rules": [{"rule": "max_span", "label": "4 weeks", "both_apply": False}],
        },
        {
            "name": "both",
            "rules": [{"rule": "max_span", "label": "3 months", "both_apply": True}],
        },
    ]


def test_single_span_label() -> None:
    from superset.time_range_limits.policy import (
        parse_time_range_limits,
        single_span_label,
    )

    assert (
        single_span_label(
            parse_time_range_limits(P(span=(1, "P1Y"))),
            parse_time_range_limits(P(span=(90, "P1D"))),
        )
        == "90 days"
    )
    assert (
        single_span_label(
            parse_time_range_limits(P(span=(3, "P1M"))),
            parse_time_range_limits(P(span=(90, "P1D"))),
        )
        is None
    )
    assert single_span_label(None, None) is None


def _found(*ranges: tuple[str | None, str | None, str | None]) -> Any:
    from superset.time_range_limits.enforcement import RequestRanges

    return RequestRanges(
        [
            (0, (_date(since), _date(until), offset, (("adhoc_filter", 0),)))
            for since, until, offset in ranges
        ],
        None,
        False,
    )


def _judge(
    mocker: MockerFixture,
    policy: dict[str, Any] | None,
    found: Any,
    **options: Any,
) -> Any:
    from superset.time_range_limits import api

    mocker.patch.object(
        api,
        "get_effective_time_range_limits",
        return_value=_resolve([("global", policy)], NOW) if policy else None,
    )
    return api._judgement(
        found,
        mocker.Mock(),
        datetime.fromisoformat(NOW),
        non_temporal=options.get("non_temporal", False),
        open_time_filter=options.get("open_time_filter", False),
    )


def test_chart_judgement_lists_every_failure_of_every_range(
    mocker: MockerFixture,
) -> None:
    judgement = _judge(
        mocker,
        POLICY_A,
        _found(
            ("2025-05-01T00:00:00", TODAY, None),
            ("2024-02-28T00:00:00", "2024-05-31T00:00:00", "1 year ago"),
        ),
    )

    assert judgement["status"] == "invalid"
    assert [
        (item["reason"], item["range"]["time_offset"]) for item in judgement["failures"]
    ] == [
        ("MAX_SPAN_EXCEEDED", "1 year ago"),
        ("MAX_LOOK_BACK_EXCEEDED", "1 year ago"),
    ]
    assert judgement["earliest_start"]["value"] == "2024-04-30T00:00:00"


def test_chart_judgement_open_at_both_ends_is_unbounded(mocker: MockerFixture) -> None:
    unbounded = _judge(mocker, POLICY_A, _found((None, None, None)))
    open_end = _judge(mocker, POLICY_A, _found(("2025-05-01T00:00:00", None, None)))
    open_filter = _judge(
        mocker,
        POLICY_A,
        _found(("2025-05-01T00:00:00", TODAY, None)),
        open_time_filter=True,
    )

    assert unbounded["status"] == "unbounded"
    assert open_end["status"] == "invalid"
    assert open_filter["status"] == "unbounded"
    assert open_filter["failures"][0]["range"]["source"] == [
        {"kind": "time_range", "query_index": 0, "index": None}
    ]


def test_chart_judgement_without_limits_runs_every_range(
    mocker: MockerFixture,
) -> None:
    assert _judge(mocker, None, _found((None, None, None))) == {
        "status": "valid",
        "failures": [],
        "earliest_start": None,
    }
    assert _judge(mocker, POLICY_A, _found(), non_temporal=True)["status"] == "valid"


def test_chart_judgement_is_unavailable_when_limits_cannot_load(
    mocker: MockerFixture,
) -> None:
    from superset.time_range_limits import api
    from superset.time_range_limits.policy import TimeRangeLimitsInvalidError

    mocker.patch.object(
        api,
        "get_effective_time_range_limits",
        side_effect=TimeRangeLimitsInvalidError("bad"),
    )

    judgement = api._judgement(
        _found((None, None, None)),
        mocker.Mock(),
        datetime.fromisoformat(NOW),
        non_temporal=False,
        open_time_filter=False,
    )

    assert judgement["status"] == "unavailable"


def _check(client: Any, body: dict[str, Any]) -> Any:
    return client.post("/api/v1/time_range_limits/check/", json=body)


@freeze_time(NOW)
@pytest.mark.usefixtures("full_api_access")
def test_check_endpoint_judges_each_range(client: Any, mocker: MockerFixture) -> None:
    from superset.extensions import feature_flag_manager

    mocker.patch.object(
        feature_flag_manager,
        "get_feature_flags",
        return_value={"TIME_RANGE_LIMITS": True},
    )

    response = _check(
        client,
        {
            "levels": [
                {"source": "global", "policy": POLICY_A},
                {"source": "dashboard", "policy": None},
            ],
            "time_ranges": [
                "Last quarter",
                "2025-04-01 : 2025-07-01",
                "No filter",
                "not a range",
            ],
        },
    )

    assert response.status_code == 200, response.json
    result = response.json["result"]
    assert (result["now"], result["today"]) == (NOW, TODAY)
    assert result["unavailable"] is False
    assert result["limits"]["earliest_start"]["value"] == "2024-04-30T00:00:00"
    assert result["limits"]["line"] == (
        "Admin limit: up to 3 months, within the last 13 months, no future dates."
    )
    last_quarter, current, no_filter, bad = result["ranges"]
    assert last_quarter["status"] == "checked"
    assert last_quarter["failures"] == []
    assert [item["reason"] for item in current["failures"]] == [
        "MAX_LOOK_FORWARD_EXCEEDED"
    ]
    assert (no_filter["since"], no_filter["until"]) == (None, None)
    assert [item["reason"] for item in no_filter["failures"]] == ["UNBOUNDED_RANGE"]
    assert bad["status"] == "error"
    assert bad["message"].startswith("Unexpected time range: ")


@freeze_time(NOW)
@pytest.mark.usefixtures("full_api_access")
def test_check_endpoint_without_a_rule_still_needs_a_closed_range(
    client: Any, mocker: MockerFixture
) -> None:
    from superset.extensions import feature_flag_manager

    mocker.patch.object(
        feature_flag_manager,
        "get_feature_flags",
        return_value={"TIME_RANGE_LIMITS": True},
    )

    response = _check(
        client,
        {
            "levels": [{"source": "global", "policy": P()}],
            "time_ranges": ["No filter", "Last week"],
        },
    )

    result = response.json["result"]
    assert result["limits"]["line"] == ""
    assert [item["failures"] for item in result["ranges"]][1] == []
    assert result["ranges"][0]["failures"][0]["reason"] == "UNBOUNDED_RANGE"


@freeze_time(NOW)
@pytest.mark.usefixtures("full_api_access")
def test_check_endpoint_an_unknown_grain_is_unavailable(
    client: Any, mocker: MockerFixture
) -> None:
    from superset.extensions import feature_flag_manager

    mocker.patch.object(
        feature_flag_manager,
        "get_feature_flags",
        return_value={"TIME_RANGE_LIMITS": True},
    )

    response = _check(
        client,
        {
            "levels": [{"source": "global", "policy": P(span=(1, "P1Q"))}],
            "time_ranges": ["Last week"],
        },
    )

    assert response.status_code == 200
    assert response.json["result"]["unavailable"] is True
    assert response.json["result"]["ranges"] == []


@pytest.mark.parametrize(
    "body",
    [
        {"levels": [], "time_ranges": []},
        {"levels": [{"source": "chart", "policy": None}], "time_ranges": ["x"]},
        {
            "levels": [{"source": "global", "policy": {"max_span": {"quantity": "9"}}}],
            "time_ranges": ["Last week"],
        },
    ],
)
@pytest.mark.usefixtures("full_api_access")
def test_check_endpoint_refuses_a_bad_request(
    client: Any, mocker: MockerFixture, body: dict[str, Any]
) -> None:
    from superset.extensions import feature_flag_manager

    mocker.patch.object(
        feature_flag_manager,
        "get_feature_flags",
        return_value={"TIME_RANGE_LIMITS": True},
    )

    assert _check(client, body).status_code == 400


@pytest.mark.usefixtures("full_api_access")
def test_check_endpoint_is_off_with_the_flag(
    client: Any, mocker: MockerFixture
) -> None:
    from superset.extensions import feature_flag_manager

    mocker.patch.object(
        feature_flag_manager,
        "get_feature_flags",
        return_value={"TIME_RANGE_LIMITS": False},
    )

    response = _check(
        client,
        {"levels": [], "time_ranges": ["Last week"]},
    )

    assert response.status_code == 404


def test_check_endpoint_uses_the_time_range_permission() -> None:
    from superset.time_range_limits.api import TimeRangeCheckRestApi

    assert TimeRangeCheckRestApi.class_permission_name == "Api"
    assert TimeRangeCheckRestApi.method_permission_name == {"check": "time_range"}
