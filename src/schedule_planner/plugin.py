"""工具页「定时规划」：拖动安排各队列的定时启动，估算余量、体力溢出与忙碌时段冲突。"""

from __future__ import annotations

import sqlite3
from collections.abc import Mapping
from datetime import datetime
from typing import Annotated, Any, ClassVar, cast

from auto_mas_core import (
    ConfigGroup,
    ExtensionPlugin,
    PluginConfig,
    UiVisibility,
    config_manager,
    plugin_route,
    ui,
)
from auto_mas_core.host.utils import get_logger
from fastapi import HTTPException, Request
from pydantic import Field, ValidationError

from .apply import ApplyRequest, StaleChanges, apply_changes
from .durations import Estimate, estimates_for, read_history
from .guard import decide
from .overview import build_overview, script_names_by_queue
from .state import PlannerState, dump_state, load_state

ID = "schedule_planner"
logger = get_logger("定时规划")


class PlannerStorage(ConfigGroup):
    # 整份规划设置存成一个 JSON，界面上不单独显示。
    state: Annotated[str, ui(visibility=UiVisibility.HIDE)] = Field(default="{}")


class PlannerConfig(PluginConfig):
    planner: PlannerStorage = Field(default_factory=PlannerStorage)


def _host() -> Any:
    # 宿主单例按 SDK 公开导出表惰性取得，模块导入时不碰宿主状态。
    import auto_mas_core

    return auto_mas_core


class SchedulePlanner(ExtensionPlugin):
    config_class = PlannerConfig
    # 宿主在定时、循环启动前询问；旧宿主没有这个扩展点时不会调用，不影响其它功能。
    provides_services: ClassVar[Mapping[str, str]] = {
        "scheduler.dispatch_guard.schedule_planner": "check_dispatch"
    }

    @property
    def _config(self) -> PlannerConfig:
        return cast(PlannerConfig, self.config)

    def _state(self) -> PlannerState:
        return load_state(self._config.planner.state)

    async def _estimates(
        self, queues: list[tuple[object, Any]], find: Any
    ) -> tuple[dict[str, Estimate], str]:
        try:
            by_script = await read_history(
                _host().History, datetime.now().astimezone().date()
            )
        # 历史库没就绪（HistoryStorageError 是 RuntimeError）或读失败时只是没有估算值。
        except (RuntimeError, OSError, sqlite3.Error, ValueError) as error:
            logger.warning(f"读取历史记录失败：{type(error).__name__}: {error}")
            return {}, "unavailable"
        return estimates_for(script_names_by_queue(queues, find), by_script), "ok"

    async def check_dispatch(
        self, *, queue_id: str, trigger: str, planned: datetime | None
    ) -> dict[str, object]:
        decision = decide(self._state(), datetime.now().astimezone())
        if not decision["allow"]:
            logger.info(f"{decision['reason']}，不自动启动队列 {queue_id}（{trigger}）")
        return decision

    @plugin_route("/overview")
    async def overview(self) -> dict[str, Any]:
        config = _host().Config
        queues = list(config.QueueConfig.items())
        find = config.ScriptConfig.get
        estimates, history = await self._estimates(queues, find)
        return build_overview(
            queues, find, estimates, datetime.now().astimezone(), history
        )

    @plugin_route("/state")
    def state(self) -> dict[str, Any]:
        return self._state().model_dump(by_alias=True)

    @plugin_route("/state", methods=["POST"])
    async def save_state(self, request: Request) -> dict[str, Any]:
        try:
            state = PlannerState.model_validate_json(await request.body())
        except ValidationError as error:
            raise HTTPException(422, "Invalid planner settings") from error
        async with config_manager.transaction():
            self._config.planner.state = dump_state(state)
            await self._config.commit()
        return self.state()

    @plugin_route("/apply", methods=["POST"])
    async def apply(self, request: Request) -> dict[str, Any]:
        try:
            body = ApplyRequest.model_validate_json(await request.body())
        except ValidationError as error:
            raise HTTPException(422, "Invalid changes") from error
        config = _host().Config
        try:
            written = await apply_changes(
                body,
                config.QueueConfig,
                config.update_time_set,
                config_manager.transaction,
            )
        except StaleChanges as error:
            raise HTTPException(409, {"code": "stale", "keys": error.keys}) from error
        except Exception as error:
            # 配置锁、模型校验等宿主拒绝：事务已整批回滚。
            logger.warning(f"写入定时失败：{type(error).__name__}: {error}")
            raise HTTPException(
                409, {"code": "rejected", "message": str(error) or type(error).__name__}
            ) from error
        logger.info(f"已写入 {written} 个定时")
        return {"written": written}
