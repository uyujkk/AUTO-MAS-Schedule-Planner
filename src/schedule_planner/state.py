"""规划页的设置：忙碌时段、体力参数、队列顺序、自动排选项和手填耗时。

这些设置存在插件配置里，手机和电脑打开看到的是同一份。草稿（还没写入的时刻）
只是界面上的临时状态，留在各自浏览器里。
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Weekday = Literal[
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"
]
WEEKDAYS: tuple[Weekday, ...] = (
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
)
DAY_MINUTES = 24 * 60
_CLOCK = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BusyWindow(_Strict):
    """自己要用电脑或上号的时段；结束早于等于开始表示跨到第二天，相等表示全天。"""

    id: str = Field(min_length=1, max_length=40)
    label: str = Field(default="", max_length=40)
    days: list[Weekday] = Field(default_factory=list, max_length=7)
    start: int = Field(alias="from", ge=0, lt=DAY_MINUTES)
    end: int = Field(alias="to", ge=0, lt=DAY_MINUTES)

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    @field_validator("days")
    @classmethod
    def _ordered(cls, days: list[Weekday]) -> list[Weekday]:
        return [day for day in WEEKDAYS if day in days]


class StaminaOverride(_Strict):
    """按游戏改过的体力参数；None 表示清空（显示为待填），缺省表示用参考值。"""

    regenMinutes: float | None = Field(default=None, gt=0, le=1440)
    cap: int | None = Field(default=None, ge=1, le=100000)


class AutoOptions(_Strict):
    start: int = Field(default=250, ge=0, lt=DAY_MINUTES)
    buffer: int = Field(default=10, ge=0, le=240)
    avoidBusy: bool = True
    avoidReset: bool = True
    spread: bool = True


class PlannerState(_Strict):
    busy: list[BusyWindow] = Field(default_factory=list, max_length=50)
    # 到点时正在忙碌时段里就不自动启动（需要宿主提供派发前检查）；默认只用于规划和提醒。
    blockDuringBusy: bool = False
    stamina: dict[str, StaminaOverride] = Field(default_factory=dict, max_length=50)
    order: list[str] = Field(default_factory=list, max_length=500)
    # 队列 ID → 手填的单次耗时（分钟），优先于历史估算。
    durations: dict[str, int] = Field(default_factory=dict, max_length=500)
    resetTime: str = "04:00"
    basis: Literal["median", "longest"] = "median"
    auto: AutoOptions = Field(default_factory=AutoOptions)

    @field_validator("resetTime")
    @classmethod
    def _clock(cls, value: str) -> str:
        if not _CLOCK.match(value):
            raise ValueError("resetTime must be HH:MM")
        return value

    @field_validator("durations")
    @classmethod
    def _minutes(cls, value: dict[str, int]) -> dict[str, int]:
        if any(not 1 <= minutes <= DAY_MINUTES for minutes in value.values()):
            raise ValueError("duration must be 1-1440 minutes")
        return value

    @field_validator("stamina")
    @classmethod
    def _games(cls, value: dict[str, StaminaOverride]) -> dict[str, StaminaOverride]:
        if any(not 0 < len(game) <= 40 for game in value):
            raise ValueError("invalid game key")
        return value


def load_state(raw: str) -> PlannerState:
    """读不出来时回到默认值，不让一份坏设置把整页卡住。"""
    try:
        return PlannerState.model_validate_json(raw or "{}")
    except ValueError:
        return PlannerState()


def dump_state(state: PlannerState) -> str:
    return state.model_dump_json(by_alias=True)
