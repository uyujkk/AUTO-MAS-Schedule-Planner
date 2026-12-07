<!-- auto-mas:i18n
{
  "display_name_i18n": {
    "zh_CN": "定时规划",
    "en": "Schedule planner",
    "ja": "定時プランナー"
  },
  "description_i18n": {
    "zh_CN": "在工具页按星期拖动安排各队列的定时启动：自动排开、余量、体力溢出与忙碌时段提醒，确认后才写入。",
    "en": "Plan timed queue starts by weekday in Tools: drag or auto-arrange, see slack, stamina overflow and busy-hour clashes, then apply.",
    "ja": "ツールで曜日ごとにキューの定時起動を計画。ドラッグや自動配置、余裕・スタミナ溢れ・使用時間帯の確認後に適用します。"
  },
  "tags_i18n": {
    "zh_CN": ["工具", "调度"],
    "en": ["Tools", "Scheduling"],
    "ja": ["ツール", "スケジュール"]
  }
}
-->

# 定时规划（AUTO-MAS 工具页插件）

在 AUTO-MAS「工具 → 定时规划」里按星期安排各队列的定时启动：

- **泳道**：一行一个队列，块宽是单次耗时（后面淡色是最长一次）；左右拖动改时刻，5 分钟一格，选中后 ←/→ 微调（Shift 一次 30 分钟）；手机上可直接在列表里选时间。
- **当天安排**：开始–结束、到下一班的余量，标出重叠、跨每日刷新、落在忙碌时段里的定时，以及改动会同时影响哪些星期。
- **自动排**：按队列顺序把当天排开，留空档、避开忙碌时段、不跨每日刷新，同一队列一天多次时平均分开；排不下的保持原时刻并提示。
- **体力**：按托管类型带出各游戏的回复速度和上限（可改），算出回满时长、最长间隔和每周大约溢出多少。
- **我的忙碌时段**：下班、放学、自己上号的时段，可跨午夜；预设「工作日晚上」「周末白天」。勾选「到点时正在忙碌时段里就不自动启动」后，定时这一班跳过、循环等忙完再跑，避免顶号（需要 AUTO-MAS 支持派发前检查，见下）。
- **单次耗时**：用历史记录估算，也可按队列手填。

改动先是草稿（存在本机浏览器），确认框列出「原时刻 → 新时刻」以及对今天的影响后才写入。写入在一个配置事务里完成：先核对每条定时没有在别处改过，任何一条对不上、或宿主拒绝写入（例如队列正在运行），整批都不写。只改时分，日期和时区偏移原样保留。

忙碌时段、体力参数、队列顺序等设置存在插件配置里，手机和电脑共用一份。

## 体力参考值

| 托管类型 | 游戏 | 回 1 点 | 上限 | 说明 |
| --- | --- | --- | --- | --- |
| MaaConfig | 明日方舟 | 6 分钟 | 210 | 上限随等级变化，默认满级；210 点 21 小时回满 |
| MaaEndConfig | 终末地 | 7.2 分钟 | 待填 | |
| SrcConfig / HSRConfig | 星穹铁道 | 6 分钟 | 300 | 溢出进后备开拓力 |
| BetterGIConfig / WhimboxConfig | 原神 | 8 分钟 | 200 | |
| OkwwConfig | 鸣潮 | 6 分钟 | 240 | 溢出有后备存储，损失较小 |
| BAAHConfig | 蔚蓝档案 | 6 分钟 | 240 | 上限随等级变化 |
| OkNteConfig、M9AConfig | 异环、重返未来：1999 | 待填 | 待填 | |

都是参考值，在页面里按游戏改，改过的值会保存。

## 目前的限制

- **拦住到点启动需要宿主支持**：插件登记了 `scheduler.dispatch_guard.schedule_planner` 服务，AUTO-MAS 在定时、循环启动前询问它。这个扩展点在 [AUTO-MAS-Project/AUTO-MAS#2458](https://github.com/AUTO-MAS-Project/AUTO-MAS/issues/2458) 提出，合入之前的版本不会调用，勾选也不起作用，忙碌时段只用于规划和提醒。
- **耗时是估算值**：宿主的历史记录只有每个账号的开始时刻，插件把同一次运行里各账号的开始时刻串起来估算，只有一个账号的队列估不出来。宿主若通过 SDK 提供每次运行的起止时刻，就改用那份数据。
- 循环运行的队列不在规划里。

## 开发

```powershell
# 前端面板（产物写到 src/schedule_planner/ui/planner.js / planner.css，随仓库提交）
Push-Location frontend
npm install
npm run typecheck
npm test
npm run build
Pop-Location

# 后端单元测试：用宿主源码提供 auto_mas_core
$HostRoot = (Resolve-Path ../AUTO-MAS).Path
$env:PYTHONPATH = ($HostRoot, "$HostRoot/plugins/auto_mas_core/src", "$PWD/src") -join [IO.Path]::PathSeparator
& "$HostRoot/.venv/Scripts/python.exe" -m pytest tests -q
```

源码调试：把本仓库复制或链接到 AUTO-MAS 数据目录的 `plugins/` 下，在插件管理里启用。`tests/e2e_host.mjs` 用隔离的宿主源码后端（全新数据目录）和浏览器跑完整流程，见文件开头的说明。`tests/e2e_guard.mjs` 只起后端，验证宿主到点时询问本插件、忙碌时段里真的不启动（需要宿主带派发前检查）。

## 许可

AGPL-3.0-or-later
