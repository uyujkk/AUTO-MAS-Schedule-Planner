"""派发前检查：到点时正落在忙碌时段里就不自动启动，避免顶号。

宿主（提供 ``scheduler.dispatch_guard.*`` 扩展点的版本）在定时或循环启动前调用
``SchedulePlanner.check_dispatch``。按「现在」判断而不是计划时刻：补跑时看的是此刻
有没有人在玩。忙碌时段归属开始那天，结束早于等于开始表示跨到第二天。
"""

from __future__ import annotations

from datetime import datetime

from .state import DAY_MINUTES, WEEKDAYS, BusyWindow, PlannerState


def busy_window_at(busy: list[BusyWindow], now: datetime) -> BusyWindow | None:
    minute = now.hour * 60 + now.minute
    today = WEEKDAYS[now.weekday()]
    yesterday = WEEKDAYS[(now.weekday() - 1) % 7]
    for window in busy:
        wraps = window.end <= window.start
        if today in window.days and (
            window.start <= minute < (DAY_MINUTES if wraps else window.end)
        ):
            return window
        if wraps and yesterday in window.days and minute < window.end:
            return window
    return None


def _clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def decide(state: PlannerState, now: datetime) -> dict[str, object]:
    if not state.blockDuringBusy:
        return {"allow": True}
    window = busy_window_at(state.busy, now)
    if window is None:
        return {"allow": True}
    span = f"{_clock(window.start)}–{_clock(window.end)}"
    name = f"{window.label} {span}" if window.label else span
    return {"allow": False, "reason": f"忙碌时段 {name}"}
