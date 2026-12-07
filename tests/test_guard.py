"""派发前检查：现在是否落在忙碌时段里（含跨午夜、全天），以及开关。"""

from __future__ import annotations

from datetime import datetime

import pytest

from schedule_planner.guard import busy_window_at, decide
from schedule_planner.state import BusyWindow, PlannerState


def monday(hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, 7, hour, minute)  # 2026-12-07 是星期一


def tuesday(hour: int, minute: int = 0) -> datetime:
    return datetime(2026, 12, 8, hour, minute)


def window(start: str, end: str, days=("Monday",), label="") -> BusyWindow:
    def minutes(clock: str) -> int:
        hour, minute = clock.split(":")
        return int(hour) * 60 + int(minute)

    return BusyWindow(
        id="w", label=label, days=list(days), start=minutes(start), end=minutes(end)
    )


@pytest.mark.parametrize(
    ("busy", "now", "hit"),
    [
        (window("18:00", "23:00"), monday(18), True),
        (window("18:00", "23:00"), monday(22, 59), True),
        (window("18:00", "23:00"), monday(23), False),
        (window("18:00", "23:00"), monday(17, 59), False),
        (window("18:00", "23:00"), tuesday(19), False),
        # 跨午夜：星期一 22:00 到星期二 02:00
        (window("22:00", "02:00"), monday(23), True),
        (window("22:00", "02:00"), tuesday(1, 59), True),
        (window("22:00", "02:00"), tuesday(2), False),
        (window("22:00", "02:00"), monday(1), False),
        # 开始等于结束：从开始起整整一天
        (window("09:00", "09:00"), monday(9), True),
        (window("09:00", "09:00"), tuesday(8, 59), True),
        (window("09:00", "09:00"), tuesday(9), False),
        # 周日跨午夜到周一
        (window("23:00", "01:00", days=("Sunday",)), monday(0, 30), True),
    ],
)
def test_busy_window_at(busy, now, hit):
    assert (busy_window_at([busy], now) is busy) is hit


def test_decide_only_blocks_when_switched_on():
    busy = [window("18:00", "23:00", label="下班")]
    assert decide(PlannerState(busy=busy), monday(19)) == {"allow": True}
    state = PlannerState(busy=busy, blockDuringBusy=True)
    assert decide(state, monday(19)) == {
        "allow": False,
        "reason": "忙碌时段 下班 18:00–23:00",
    }
    assert decide(state, monday(12)) == {"allow": True}


def test_plugin_registers_dispatch_guard():
    from schedule_planner.plugin import SchedulePlanner

    assert SchedulePlanner.provides_services == {
        "scheduler.dispatch_guard.schedule_planner": "check_dispatch"
    }
