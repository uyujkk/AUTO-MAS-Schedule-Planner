"""插件后端：设置校验、耗时估算、总览结构与整批写入（不依赖运行中的宿主）。"""

from __future__ import annotations

from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as NS
from uuid import UUID, uuid4

import pytest

from schedule_planner.apply import ApplyRequest, StaleChanges, apply_changes
from schedule_planner.durations import cluster_runs, estimate, estimates_for
from schedule_planner.overview import build_overview, raw_text, wall_clock
from schedule_planner.state import PlannerState, dump_state, load_state

TZ = timezone(timedelta(hours=-5))


def at(hour: int, minute: int = 0, day: int = 1) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=TZ)


class Coll(dict):
    def get(self, key, default=None):  # 宿主集合按 UUID 取
        return super().get(key, default)


def time_set(clock: datetime, days=("Monday",), enabled=True):
    return NS(Info=NS(Time=clock, Days=list(days), Enabled=enabled))


def queue(name: str, time_sets: dict, items=(), time_enabled=True):
    return NS(
        Info=NS(Name=name, TimeEnabled=time_enabled, CycleEnabled=False),
        TimeSet=Coll(time_sets),
        QueueItem=Coll(items),
    )


# ---- 设置 ----


def test_state_round_trip_and_bad_input_falls_back():
    state = PlannerState.model_validate(
        {
            "busy": [
                {"id": "a", "days": ["Sunday", "Monday"], "from": 1080, "to": 120}
            ],
            "stamina": {"Arknights": {"cap": 210}},
            "durations": {"q": 45},
        }
    )
    assert state.busy[0].days == ["Monday", "Sunday"]
    again = load_state(dump_state(state))
    assert again == state
    assert '"from":1080' in dump_state(state)
    assert load_state("{not json") == PlannerState()


@pytest.mark.parametrize(
    "bad",
    [
        {"resetTime": "25:00"},
        {"durations": {"q": 0}},
        {"busy": [{"id": "a", "from": 1440, "to": 0}]},
        {"unknown": 1},
    ],
)
def test_state_rejects_invalid(bad):
    with pytest.raises(ValueError):
        PlannerState.model_validate(bad)


# ---- 耗时估算 ----


def test_runs_split_on_long_gaps_and_add_typical_tail():
    times = [at(8), at(8, 20), at(8, 40), at(20), at(20, 30)]
    runs = cluster_runs(times)
    assert [len(run) for run in runs] == [3, 2]
    found = estimate(times)
    # 08:00–08:40 + 20 分钟 = 60 分钟；20:00–20:30 + 30 分钟 = 60 分钟
    assert found is not None
    assert (found.median, found.longest, found.samples) == (3600, 3600, 2)


def test_single_record_runs_give_no_estimate():
    assert estimate([at(8), at(20)]) is None
    by_script = {"MAA": [at(8), at(8, 30)], "Other": [at(9)]}
    result = estimates_for({"q1": {"MAA"}, "q2": {"Other"}}, by_script)
    assert set(result) == {"q1"}


# ---- 总览 ----


def test_overview_shapes_queues_and_clock():
    script_id = uuid4()
    script = NS(info=NS(name="官服"))
    q_id, t_id, item_id = uuid4(), uuid4(), uuid4()
    raw = datetime(2000, 1, 1, 8, 5, tzinfo=TZ)
    q = queue(
        "早班",
        {t_id: time_set(raw, ["Monday", "Friday"])},
        {item_id: NS(Info=NS(ScriptId=str(script_id)), Schedule=NS(Days=["Monday"]))},
    )
    now = datetime(2026, 12, 7, 9, 30, tzinfo=TZ)  # 周一
    out = build_overview([(q_id, q)], {script_id: script}.get, {}, now, "ok")
    (summary,) = out["queues"]
    assert summary["timeSets"] == [
        {
            "timeSetId": str(t_id),
            "time": "08:05",
            "rawTime": raw.isoformat(),
            "days": ["Monday", "Friday"],
            "enabled": True,
        }
    ]
    assert summary["items"][0]["name"] == "官服"
    assert summary["items"][0]["scriptType"] == "SimpleNamespace"
    assert summary["estimatedSeconds"] is None
    assert (out["weekday"], out["minuteOfDay"], out["utcOffsetMinutes"]) == (
        "Monday",
        570,
        -300,
    )


def test_wall_clock_formats():
    assert wall_clock("07:30") == "07:30"
    assert wall_clock("garbage") is None
    assert raw_text(at(7)) == at(7).isoformat()


# ---- 写入 ----


class Host:
    def __init__(self, queues):
        self.queues = queues
        self.writes: list[tuple[str, str, dict]] = []
        self.rolled_back = False
        self.fail_on: str | None = None

    async def update(self, queue_id, time_set_id, data):
        if time_set_id == self.fail_on:
            raise ValueError("队列正在运行，配置已锁定")
        self.writes.append((queue_id, time_set_id, data))

    @asynccontextmanager
    async def transaction(self):
        try:
            yield
        except BaseException:
            self.rolled_back = True
            self.writes.clear()
            raise


def setup_host():
    q_id, t1, t2 = uuid4(), uuid4(), uuid4()
    raw1 = datetime(2000, 1, 1, 8, 0, 17, 123000, tzinfo=TZ)
    raw2 = datetime(2000, 1, 1, 21, 0, tzinfo=TZ)
    host = Host(Coll({q_id: queue("q", {t1: time_set(raw1), t2: time_set(raw2)})}))
    return host, q_id, t1, t2, raw1, raw2


def request(*changes) -> ApplyRequest:
    return ApplyRequest.model_validate(
        {
            "changes": [
                {"queueId": str(q), "timeSetId": str(t), "baseRaw": base, "minute": m}
                for q, t, base, m in changes
            ]
        }
    )


async def test_apply_replaces_only_the_clock():
    host, q, t1, t2, raw1, raw2 = setup_host()
    written = await apply_changes(
        request((q, t1, raw1.isoformat(), 9 * 60 + 35), (q, t2, raw2.isoformat(), 0)),
        host.queues,
        host.update,
        host.transaction,
    )
    assert written == 2
    assert host.writes == [
        (str(q), str(t1), {"Info": {"Time": "2000-01-01T09:35:00-05:00"}}),
        (str(q), str(t2), {"Info": {"Time": "2000-01-01T00:00:00-05:00"}}),
    ]


async def test_apply_refuses_the_whole_batch_when_anything_is_stale():
    host, q, t1, t2, raw1, raw2 = setup_host()
    with pytest.raises(StaleChanges) as caught:
        await apply_changes(
            request(
                (q, t1, raw1.isoformat(), 600),
                (q, t2, "2000-01-01T20:00:00-05:00", 600),
                (q, uuid4(), raw2.isoformat(), 600),
            ),
            host.queues,
            host.update,
            host.transaction,
        )
    assert len(caught.value.keys) == 2
    assert host.writes == []


async def test_apply_rolls_back_when_the_host_refuses_a_write():
    host, q, t1, t2, raw1, raw2 = setup_host()
    host.fail_on = str(t2)
    with pytest.raises(ValueError):
        await apply_changes(
            request((q, t1, raw1.isoformat(), 600), (q, t2, raw2.isoformat(), 600)),
            host.queues,
            host.update,
            host.transaction,
        )
    assert host.rolled_back and host.writes == []


def test_apply_request_validation():
    q, t = UUID(int=1), UUID(int=2)
    with pytest.raises(ValueError):
        request((q, t, "x", 60), (q, t, "x", 120))  # 同一个定时出现两次
    with pytest.raises(ValueError):
        request((q, t, "x", 1440))
    with pytest.raises(ValueError):
        ApplyRequest.model_validate({"changes": []})
