import { staminaOf, type StaminaOverrides, type StaminaPreset } from './stamina'
import { QUEUE_COLORS } from './timeAxis'
import type { OverviewQueue } from './types'

/**
 * 定时规划：定时设置按星期循环，规划也按星期做。拖动和自动排只改草稿，
 * 应用时只替换配置里原始时刻的时分，日期与时区偏移原样保留，夏令时前后墙钟不变。
 */

export const DAY_MINUTES = 24 * 60
export const WEEK_MINUTES = 7 * DAY_MINUTES
/** 规划里星期从周一排起。 */
export const PLAN_WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const
/** 拖动与自动排的吸附粒度（分钟）。 */
export const SNAP_MINUTES = 5
/** 没有运行记录的队列按这么多分钟估计耗时，并标出是估计。 */
export const FALLBACK_MINUTES = 30
/** 自动排不在刷新时刻当点开跑，留出这么多分钟给游戏刷新。 */
export const RESET_MARGIN_MINUTES = 10

export interface PlanSlot {
  /** 队列 ID 与时间设置 ID。 */
  key: string
  queueId: string
  queueName: string
  color: string
  timeSetId: string
  /** 配置里存的原始时刻，应用时只替换时分。 */
  rawTime: string
  /** 配置里现在的时刻（当天分钟数）。 */
  baseMinute: number
  /** 草稿时刻；没改时等于 baseMinute。 */
  minute: number
  days: string[]
  medianMinutes: number | null
  longestMinutes: number | null
  /** 耗时从哪来：手填、历史记录估算，或都没有。 */
  source: 'manual' | 'history' | null
}

/** 用户自己要用电脑或游戏的时段；跨午夜时 to 小于等于 from。 */
export interface BusyWindow {
  id: string
  label: string
  days: string[]
  from: number
  to: number
}

/** 草稿：基于哪个配置时刻改成了哪个时刻；配置在别处改过后基准对不上，草稿作废。 */
export type PlanDrafts = Record<string, { base: number; minute: number }>

export interface Interval {
  start: number
  end: number
}

export const minuteOf = (hhmm: string): number | null => {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm)
  if (!match) return null
  const minute = Number(match[1]) * 60 + Number(match[2])
  return minute >= 0 && minute < DAY_MINUTES ? minute : null
}

export const clockText = (minute: number) => {
  const value = ((Math.round(minute) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

export const snap = (minute: number, step = SNAP_MINUTES) => Math.round(minute / step) * step
const snapUp = (minute: number, step = SNAP_MINUTES) => Math.ceil(minute / step) * step
export const clampMinute = (minute: number) =>
  Math.min(DAY_MINUTES - SNAP_MINUTES, Math.max(0, minute))

const keyOf = (queueId: string, timeSetId: string) => `${queueId}:${timeSetId}`

/** 按队列手填的单次耗时（分钟），优先于历史估算。 */
export type DurationOverrides = Record<string, number>

/** 开启了定时启动的队列里已启用、时刻有效的定时；循环计划不在规划范围内。 */
export function planSlots(
  queues: OverviewQueue[],
  drafts: PlanDrafts,
  durations: DurationOverrides = {}
): PlanSlot[] {
  const slots: PlanSlot[] = []
  queues.forEach((queue, index) => {
    if (!queue.timeEnabled) return
    const manual = durations[queue.queueId]
    const median = queue.estimatedSeconds ? Math.max(1, queue.estimatedSeconds / 60) : null
    const longest = queue.longestSeconds ? Math.max(1, queue.longestSeconds / 60) : null
    for (const timeSet of queue.timeSets ?? []) {
      const baseMinute = minuteOf(timeSet.time)
      if (!timeSet.enabled || baseMinute === null || timeSet.days.length === 0) continue
      const key = keyOf(queue.queueId, timeSet.timeSetId)
      const draft = drafts[key]
      slots.push({
        key,
        queueId: queue.queueId,
        queueName: queue.name,
        color: QUEUE_COLORS[index % QUEUE_COLORS.length],
        timeSetId: timeSet.timeSetId,
        rawTime: timeSet.rawTime,
        baseMinute,
        minute: draft && draft.base === baseMinute ? draft.minute : baseMinute,
        days: timeSet.days,
        medianMinutes: manual ?? median,
        longestMinutes: manual ?? longest,
        source: manual ? 'manual' : median !== null ? 'history' : null,
      })
    }
  })
  return slots
}

/** 估计耗时：按中位数或最长一次，没有记录时按 FALLBACK_MINUTES 并标出 guessed。 */
export function durationOf(slot: PlanSlot, useLongest: boolean) {
  const known = useLongest
    ? (slot.longestMinutes ?? slot.medianMinutes)
    : (slot.medianMinutes ?? slot.longestMinutes)
  return { minutes: Math.round(known ?? FALLBACK_MINUTES), guessed: known === null }
}

const dayName = (day: number) => PLAN_WEEKDAYS[((day % 7) + 7) % 7]
export const runsOn = (slot: PlanSlot, day: number) => slot.days.includes(dayName(day))
const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end

/**
 * 某个星期的忙碌时段，以当天 00:00 为 0，覆盖前一天跨午夜延续过来的部分和第二天的时段，
 * 跑过午夜的运行也能判断。from 等于 to 表示全天。
 */
export function busyIntervals(busy: BusyWindow[], day: number): Interval[] {
  const out: Interval[] = []
  for (const window of busy) {
    const wraps = window.to <= window.from
    for (const shift of [-1, 0, 1]) {
      if (!window.days.includes(dayName(day + shift))) continue
      const start = shift * DAY_MINUTES + window.from
      const end = shift * DAY_MINUTES + window.to + (wraps ? DAY_MINUTES : 0)
      if (end > 0) out.push({ start, end })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** 起止之间跨过的刷新时刻（当天或第二天），没有时为 null。 */
export function crossedReset(interval: Interval, resetMinute: number | null): number | null {
  if (resetMinute === null) return null
  for (const reset of [resetMinute, resetMinute + DAY_MINUTES]) {
    if (interval.start < reset && reset < interval.end) return reset
  }
  return null
}

export interface AutoPlanOptions {
  day: number
  /** 当天最早从几点开排。 */
  start: number
  /** 前后两次运行之间留的空档（分钟）。 */
  buffer: number
  useLongest: boolean
  avoidBusy: boolean
  avoidReset: boolean
  /** 同一队列一天多次时尽量平均分开，体力不容易溢出。 */
  spread: boolean
  resetMinute: number | null
  busy: BusyWindow[]
}

/**
 * 按队列顺序为某个星期排时刻：每次找最早一个不和已排的运行（含空档）、忙碌时段、
 * 刷新时刻冲突的位置。一天多次的队列第 k 次不早于第一次之后 k × 24/n 小时。
 * 当天排不下的保持原时刻并列在 unplaced 里。
 */
export function autoPlan(slots: PlanSlot[], order: string[], options: AutoPlanOptions) {
  const rank = (queueId: string) => {
    const index = order.indexOf(queueId)
    return index === -1 ? order.length : index
  }
  const active = slots
    .filter(slot => runsOn(slot, options.day))
    .sort((a, b) => rank(a.queueId) - rank(b.queueId) || a.baseMinute - b.baseMinute)
  const perQueue = new Map<string, number>()
  for (const slot of active) perQueue.set(slot.queueId, (perQueue.get(slot.queueId) ?? 0) + 1)

  const busy = options.avoidBusy ? busyIntervals(options.busy, options.day) : []
  const occupied: Interval[] = []
  const firstOf = new Map<string, number>()
  const placedOf = new Map<string, number>()
  const minutes: Record<string, number> = {}
  const unplaced: string[] = []

  for (const slot of active) {
    const duration = durationOf(slot, options.useLongest).minutes
    let earliest = options.start
    const placed = placedOf.get(slot.queueId) ?? 0
    const count = perQueue.get(slot.queueId) ?? 1
    if (options.spread && placed > 0 && firstOf.has(slot.queueId)) {
      earliest = Math.max(earliest, firstOf.get(slot.queueId)! + (placed * DAY_MINUTES) / count)
    }
    let time = snapUp(earliest)
    let found = false
    for (let guard = 0; guard < 500 && time < DAY_MINUTES; guard++) {
      const run = { start: time, end: time + duration }
      const padded = { start: run.start - options.buffer, end: run.end + options.buffer }
      const taken = occupied.find(other => overlaps(padded, other))
      if (taken) {
        time = snapUp(taken.end + options.buffer)
        continue
      }
      const blocked = busy.find(window => overlaps(run, window))
      if (blocked) {
        time = snapUp(blocked.end)
        continue
      }
      const reset = options.avoidReset ? crossedReset(run, options.resetMinute) : null
      if (reset !== null) {
        time = snapUp(reset + RESET_MARGIN_MINUTES)
        continue
      }
      found = true
      break
    }
    if (!found || time >= DAY_MINUTES) {
      unplaced.push(slot.key)
      continue
    }
    minutes[slot.key] = time
    occupied.push({ start: time, end: time + duration })
    if (!firstOf.has(slot.queueId)) firstOf.set(slot.queueId, time)
    placedOf.set(slot.queueId, placed + 1)
  }
  return { minutes, unplaced }
}

export interface DayItem {
  slot: PlanSlot
  start: number
  end: number
  guessed: boolean
  busy: boolean
  /** 跨过的刷新时刻（分钟，可能大于一天），没有时为 null。 */
  reset: number | null
  /** 与之重叠的其他定时（含前一天跑过午夜的）。 */
  overlapWith: PlanSlot[]
  /** 结束后到下一次运行开始的余量（分钟，可能跨到第二天）；只有自己时为 null。 */
  slack: number | null
  next: PlanSlot | null
}

/** 某个星期的安排：按开始时刻排序，标出忙碌、跨刷新、重叠与到下一次运行的余量。 */
export function analyzeDay(
  slots: PlanSlot[],
  day: number,
  options: { useLongest: boolean; busy: BusyWindow[]; resetMinute: number | null }
): DayItem[] {
  const runsFor = (target: number, shift: number) =>
    slots
      .filter(slot => runsOn(slot, target))
      .map(slot => {
        const { minutes, guessed } = durationOf(slot, options.useLongest)
        const start = slot.minute + shift
        return { slot, start, end: start + minutes, guessed }
      })
  const today = runsFor(day, 0).sort((a, b) => a.start - b.start || a.end - b.end)
  const spill = runsFor(day - 1, -DAY_MINUTES).filter(run => run.end > 0)
  const tomorrow = runsFor(day + 1, DAY_MINUTES).sort((a, b) => a.start - b.start)
  const busy = busyIntervals(options.busy, day)
  return today.map((run, index) => {
    const others = [...spill, ...today.filter((_, other) => other !== index)]
    const following = [...today.slice(index + 1), ...tomorrow].filter(
      other => other.start >= run.start
    )
    const next = following[0] ?? null
    return {
      ...run,
      busy: busy.some(window => overlaps(run, window)),
      reset: crossedReset(run, options.resetMinute),
      overlapWith: others.filter(other => overlaps(run, other)).map(other => other.slot),
      slack: next && next.slot.key !== run.slot.key ? next.start - run.end : null,
      next: next && next.slot.key !== run.slot.key ? next.slot : null,
    }
  })
}

export const dayHasIssue = (items: DayItem[]) =>
  items.some(item => item.busy || item.reset !== null || item.overlapWith.length > 0)

export interface StaminaRow {
  queueId: string
  queueName: string
  color: string
  scriptType: string
  preset: StaminaPreset
  /** 从空到满的分钟数；缺数据时为 null。 */
  fullMinutes: number | null
  runsPerWeek: number
  /** 相邻两次运行之间最长的间隔（分钟），按星期循环。 */
  maxGap: number
  /** 每周大约溢出的体力点数；缺数据时为 null。 */
  wastePerWeek: number | null
  /** 不溢出每天至少要跑几次；缺数据时为 null。 */
  runsPerDayNeeded: number | null
}

/**
 * 按队列和游戏估算体力：队列项只在自己的星期执行，两次运行之间超过回满时长的部分记为溢出。
 * 按每次运行把体力用完估算；有后备池的游戏溢出部分进后备池，损失更小。
 */
export function staminaRows(
  queues: OverviewQueue[],
  slots: PlanSlot[],
  overrides: StaminaOverrides
): StaminaRow[] {
  const rows: StaminaRow[] = []
  queues.forEach((queue, index) => {
    const own = slots.filter(slot => slot.queueId === queue.queueId)
    if (own.length === 0) return
    const typeDays = new Map<string, Set<string>>()
    for (const item of queue.items) {
      if (!item.scriptType) continue
      const days = typeDays.get(item.scriptType) ?? new Set<string>()
      item.days.forEach(day => days.add(day))
      typeDays.set(item.scriptType, days)
    }
    for (const [scriptType, days] of typeDays) {
      const preset = staminaOf(scriptType, overrides)
      if (!preset) continue
      const times = own
        .flatMap(slot =>
          PLAN_WEEKDAYS.map((name, day) =>
            slot.days.includes(name) && days.has(name) ? day * DAY_MINUTES + slot.minute : null
          )
        )
        .filter((time): time is number => time !== null)
        .sort((a, b) => a - b)
      if (times.length === 0) continue
      const gaps = times.map((time, i) =>
        i + 1 < times.length ? times[i + 1] - time : times[0] + WEEK_MINUTES - time
      )
      const fullMinutes =
        preset.regenMinutes && preset.cap ? preset.regenMinutes * preset.cap : null
      rows.push({
        queueId: queue.queueId,
        queueName: queue.name,
        color: QUEUE_COLORS[index % QUEUE_COLORS.length],
        scriptType,
        preset,
        fullMinutes,
        runsPerWeek: times.length,
        maxGap: Math.max(...gaps),
        wastePerWeek:
          fullMinutes && preset.regenMinutes
            ? Math.round(
                gaps.reduce((sum, gap) => sum + Math.max(0, gap - fullMinutes), 0) /
                  preset.regenMinutes
              )
            : null,
        runsPerDayNeeded: fullMinutes ? Math.ceil(DAY_MINUTES / fullMinutes) : null,
      })
    }
  })
  return rows
}

export interface PlanChange {
  slot: PlanSlot
  /** 写回配置的时刻；原始时刻格式认不出时为 null，不能应用。 */
  rawTime: string | null
  /**
   * 对今天的影响：原时刻还没到、新时刻已过去时今天这一班不再跑（skipToday）；
   * 原时刻已过去、新时刻还没到时今天可能再跑一次（extraToday）。
   */
  today: 'skipToday' | 'extraToday' | null
}

/** 只替换原始时刻里的时分，秒归零，日期和偏移原样保留。 */
export function withMinute(raw: string, minute: number): string | null {
  const clock = clockText(minute)
  if (/^\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)) return clock
  const pattern = /T\d{2}:\d{2}(:\d{2}(\.\d+)?)?/
  return pattern.test(raw) ? raw.replace(pattern, `T${clock}:00`) : null
}

export function planChanges(
  slots: PlanSlot[],
  now: { weekday: string; minute: number }
): PlanChange[] {
  return slots
    .filter(slot => slot.minute !== slot.baseMinute)
    .map(slot => {
      let today: PlanChange['today'] = null
      if (slot.days.includes(now.weekday)) {
        if (slot.baseMinute > now.minute && slot.minute <= now.minute) today = 'skipToday'
        else if (slot.baseMinute <= now.minute && slot.minute > now.minute) today = 'extraToday'
      }
      return { slot, rawTime: withMinute(slot.rawTime, slot.minute), today }
    })
}

/** 队列顺序：存下的顺序里还在的队列在前，新出现的按当天最早时刻排在后面。 */
export function queueOrder(stored: string[], slots: PlanSlot[]): string[] {
  const earliest = new Map<string, number>()
  for (const slot of slots) {
    earliest.set(slot.queueId, Math.min(earliest.get(slot.queueId) ?? Infinity, slot.baseMinute))
  }
  const kept = stored.filter(id => earliest.has(id))
  const rest = [...earliest.keys()]
    .filter(id => !kept.includes(id))
    .sort((a, b) => earliest.get(a)! - earliest.get(b)!)
  return [...kept, ...rest]
}
