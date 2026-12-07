"""AUTO-MAS 工具页插件「定时规划」。"""

from auto_mas_core import PLUGIN_API_VERSION as PLUGIN_API_VERSION

from .plugin import SchedulePlanner

PLUGIN = SchedulePlanner

__all__ = ["PLUGIN", "PLUGIN_API_VERSION", "SchedulePlanner"]
