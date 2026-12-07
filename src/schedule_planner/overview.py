"""从宿主配置读出规划要用的队列、定时和托管类型。

只读，不改配置。定时的时刻按配置里存的墙钟时分取用（与宿主定时器同一口径），
原始值原样带给界面，写回时用来核对有没有在别处改过。
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from datetime import datetime, time
from typing import Any
from uuid import UUID

from .durations import Estimate
from .state import WEEKDAYS


def raw_text(value: object) -> str:
    """配置里存的原始时刻；写回前用它核对。"""
    return value.isoformat() if isinstance(value, (datetime, time)) else str(value)


def wall_clock(value: object) -> str | None:
    """定时的墙钟时分 HH:MM；格式不对时为 None。"""
    try:
        if isinstance(value, datetime):
            slot = value.time()
        elif isinstance(value, time):
            slot = value
        else:
            slot = time.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return slot.strftime("%H:%M")


def script_name(script: Any) -> str:
    """框架统一名称优先，存量专项托管退回 Info.Name。"""
    info = getattr(script, "info", None)
    name = getattr(info, "name", None)
    if isinstance(name, str):
        return name
    legacy = getattr(getattr(script, "Info", None), "Name", "")
    return legacy if isinstance(legacy, str) else ""


def queue_scripts(
    queue: Any, find_script: Callable[[UUID], Any | None]
) -> list[dict[str, Any]]:
    items = []
    for item_id, item in queue.QueueItem.items():
        script_id = str(item.Info.ScriptId)
        script = None
        if script_id not in ("", "-", "None"):
            try:
                script = find_script(UUID(script_id))
            except ValueError:
                script = None
        items.append(
            {
                "queueItemId": str(item_id),
                "scriptId": None if script is None else script_id,
                "name": "" if script is None else script_name(script),
                "scriptType": None if script is None else type(script).__name__,
                "days": list(item.Schedule.Days),
            }
        )
    return items


def queue_summary(
    uid: object,
    queue: Any,
    find_script: Callable[[UUID], Any | None],
    estimate: Estimate | None,
) -> dict[str, Any]:
    time_sets = []
    for time_set_id, time_set in queue.TimeSet.items():
        raw = time_set.Info.Time
        time_sets.append(
            {
                "timeSetId": str(time_set_id),
                "time": wall_clock(raw) or "",
                "rawTime": raw_text(raw),
                "days": list(time_set.Info.Days),
                "enabled": bool(time_set.Info.Enabled),
            }
        )
    return {
        "queueId": str(uid),
        "name": queue.Info.Name,
        "timeEnabled": bool(queue.Info.TimeEnabled),
        "cycleEnabled": bool(queue.Info.CycleEnabled),
        "items": queue_scripts(queue, find_script),
        "timeSets": time_sets,
        "estimatedSeconds": None if estimate is None else estimate.median,
        "longestSeconds": None if estimate is None else estimate.longest,
        "estimateSamples": 0 if estimate is None else estimate.samples,
    }


def script_names_by_queue(
    queues: Iterable[tuple[object, Any]], find_script: Callable[[UUID], Any | None]
) -> dict[str, set[str]]:
    return {
        str(uid): {
            item["name"] for item in queue_scripts(queue, find_script) if item["name"]
        }
        for uid, queue in queues
    }


def build_overview(
    queues: Iterable[tuple[object, Any]],
    find_script: Callable[[UUID], Any | None],
    estimates: Mapping[str, Estimate],
    now: datetime,
    history: str,
) -> dict[str, Any]:
    offset = now.utcoffset()
    return {
        "queues": [
            queue_summary(uid, queue, find_script, estimates.get(str(uid)))
            for uid, queue in queues
        ],
        "now": now.isoformat(),
        "weekday": WEEKDAYS[now.weekday()],
        "minuteOfDay": now.hour * 60 + now.minute,
        "utcOffsetMinutes": 0 if offset is None else int(offset.total_seconds() // 60),
        # history：ok 有历史可估算；unavailable 历史库没就绪，只能用手填或默认值。
        "history": history,
    }
