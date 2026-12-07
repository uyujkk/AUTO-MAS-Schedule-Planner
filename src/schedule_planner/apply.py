"""把草稿写回定时设置。

整批在一个配置事务里做：先逐条核对配置里现在的原始时刻等于界面当初读到的值，
任一条对不上（在别处改过、被删掉）就整批不写；全部对上才写，写的过程中出错也整批回滚。
只替换时分、秒归零，日期与时区偏移原样保留，夏令时前后墙钟时刻不变。
配置锁（队列正在运行等）由宿主配置层裁定，被拒时整批回滚并把原因带回界面。
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .overview import raw_text
from .state import DAY_MINUTES


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")

    queueId: UUID
    timeSetId: UUID
    baseRaw: str = Field(min_length=1, max_length=64)
    minute: int = Field(ge=0, lt=DAY_MINUTES)


class ApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[Change] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def _unique(self) -> ApplyRequest:
        keys = {(c.queueId, c.timeSetId) for c in self.changes}
        if len(keys) != len(self.changes):
            raise ValueError("duplicate time set")
        return self


class StaleChanges(Exception):
    """有定时在别处改过或已删除；keys 是 ``队列ID:定时ID``。"""

    def __init__(self, keys: list[str]) -> None:
        super().__init__(", ".join(keys))
        self.keys = keys


def key_of(change: Change) -> str:
    return f"{change.queueId}:{change.timeSetId}"


def with_minute(raw: Any, minute: int) -> datetime:
    if not isinstance(raw, datetime):
        raise TypeError("unsupported time format")
    return raw.replace(hour=minute // 60, minute=minute % 60, second=0, microsecond=0)


async def apply_changes(
    request: ApplyRequest,
    queues: Any,
    update_time_set: Callable[[str, str, dict[str, Any]], Awaitable[None]],
    transaction: Callable[[], Any],
) -> int:
    async with transaction():
        stale: list[str] = []
        targets: list[tuple[Change, Any]] = []
        for change in request.changes:
            queue = queues.get(change.queueId)
            time_set = None if queue is None else queue.TimeSet.get(change.timeSetId)
            if time_set is None or raw_text(time_set.Info.Time) != change.baseRaw:
                stale.append(key_of(change))
            else:
                targets.append((change, time_set.Info.Time))
        if stale:
            raise StaleChanges(stale)
        for change, raw in targets:
            await update_time_set(
                str(change.queueId),
                str(change.timeSetId),
                {"Info": {"Time": with_minute(raw, change.minute).isoformat()}},
            )
    return len(targets)
