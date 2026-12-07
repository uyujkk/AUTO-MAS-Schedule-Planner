"""用历史记录估算每个队列跑一次要多久。

宿主的历史记录每个账号一条，记的是这个账号开始跑的时刻，没有结束时刻。这里把同一个
队列里各托管的记录按时间串起来：相隔不超过 GAP 的算同一次运行，一次运行的长度取
「最后一个账号开始 − 第一个账号开始 + 账号之间的典型间隔」。只有一条记录的运行估不出
长度，直接跳过。

这是近似值，界面上会标出来，也可以按队列手填。宿主以后若通过 SDK 提供每次运行的
起止时刻（调度时间轴已在记录），就改用那份数据。
"""

from __future__ import annotations

import statistics
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from itertools import pairwise
from typing import Any

GAP = timedelta(minutes=90)
LOOKBACK_DAYS = 28
MAX_RUNS = 20


@dataclass(frozen=True)
class Estimate:
    median: int
    longest: int
    samples: int


def cluster_runs(
    times: Iterable[datetime], gap: timedelta = GAP
) -> list[list[datetime]]:
    ordered = sorted(times)
    runs: list[list[datetime]] = []
    for moment in ordered:
        if runs and moment - runs[-1][-1] <= gap:
            runs[-1].append(moment)
        else:
            runs.append([moment])
    return runs


def run_seconds(run: list[datetime]) -> int | None:
    if len(run) < 2:
        return None
    steps = [(b - a).total_seconds() for a, b in pairwise(run)]
    tail = statistics.median(steps)
    return int((run[-1] - run[0]).total_seconds() + tail)


def estimate(times: Iterable[datetime]) -> Estimate | None:
    lengths = [
        seconds
        for seconds in (run_seconds(run) for run in cluster_runs(times))
        if seconds is not None and seconds > 0
    ][-MAX_RUNS:]
    if not lengths:
        return None
    return Estimate(
        median=int(statistics.median(lengths)),
        longest=int(max(lengths)),
        samples=len(lengths),
    )


def times_by_script(
    buckets: Mapping[str, Mapping[str, Any]],
) -> dict[str, list[datetime]]:
    """History.search 的结果（日期 → 账号 → 桶）按托管名称摊平成开始时刻。"""
    out: dict[str, list[datetime]] = {}
    for users in buckets.values():
        for bucket in users.values():
            for item in getattr(bucket, "index", []):
                if getattr(item, "status", None) == "skipped":
                    continue
                out.setdefault(item.script_name, []).append(item.time)
    return out


def estimates_for(
    names_by_queue: Mapping[str, set[str]], by_script: Mapping[str, list[datetime]]
) -> dict[str, Estimate]:
    result = {}
    for queue_id, names in names_by_queue.items():
        found = estimate(t for name in names for t in by_script.get(name, ()))
        if found is not None:
            result[queue_id] = found
    return result


async def read_history(history: Any, today: date) -> dict[str, list[datetime]]:
    buckets = await history.search(
        start_date=today - timedelta(days=LOOKBACK_DAYS), end_date=today, mode="DAILY"
    )
    return times_by_script(buckets)
