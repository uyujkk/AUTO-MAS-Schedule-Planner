import { describe, expect, it } from 'vitest'
import {
  analyzeDay,
  autoPlan,
  busyIntervals,
  planChanges,
  planSlots,
  queueOrder,
  staminaRows,
  withMinute,
  type BusyWindow,
} from './planner'
import type { OverviewQueue } from './types'

const ALL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function queue(
  id: string,
  times: [string, string[]][],
  options: Partial<OverviewQueue> = {}
): OverviewQueue {
  return {
    queueId: id,
    name: id,
    timeEnabled: true,
    cycleEnabled: false,
    items: [
      { queueItemId: `${id}-i`, scriptId: null, name: id, days: ALL, scriptType: 'MaaConfig' },
    ],
    estimatedSeconds: 60 * 60,
    longestSeconds: 90 * 60,
    estimateSamples: 3,
    timeSets: times.map(([time, days], index) => ({
      timeSetId: `${id}-t${index}`,
      time,
      rawTime: `2000-01-01T${time}:00-05:00`,
      days,
      enabled: true,
    })),
    ...options,
  }
}

describe('plan slots', () => {
  it('keeps drafts only while the configured time is unchanged', () => {
    const queues = [queue('a', [['08:00', ALL]])]
    expect(planSlots(queues, { 'a:a-t0': { base: 480, minute: 600 } })[0].minute).toBe(600)
    expect(planSlots(queues, { 'a:a-t0': { base: 470, minute: 600 } })[0].minute).toBe(480)
  })

  it('skips queues with timed start off, disabled sets and sets without days', () => {
    const queues = [
      queue('off', [['08:00', ALL]], { timeEnabled: false }),
      queue('b', [
        ['09:00', []],
        ['10:00', ALL],
      ]),
    ]
    queues[1].timeSets.push({ ...queues[1].timeSets[1], timeSetId: 'x', enabled: false })
    expect(planSlots(queues, {}).map(slot => slot.key)).toEqual(['b:b-t1'])
  })
})

describe('write back', () => {
  it('replaces only the clock and keeps date and offset', () => {
    expect(withMinute('2000-01-01T08:00:00.123-05:00', 21 * 60 + 5)).toBe(
      '2000-01-01T21:05:00-05:00'
    )
    expect(withMinute('08:00', 75)).toBe('01:15')
    expect(withMinute('garbage', 75)).toBeNull()
  })

  it('warns when a move skips or repeats today', () => {
    const slots = planSlots([queue('a', [['08:00', ALL]]), queue('b', [['20:00', ALL]])], {
      'a:a-t0': { base: 480, minute: 900 },
      'b:b-t0': { base: 1200, minute: 600 },
    })
    const changes = planChanges(slots, { weekday: 'Monday', minute: 720 })
    expect(changes.map(change => change.today)).toEqual(['extraToday', 'skipToday'])
    expect(planChanges(slots, { weekday: 'Monday', minute: 300 })[0].today).toBeNull()
  })
})

describe('busy windows', () => {
  it('splits windows across midnight and covers the next day', () => {
    const busy: BusyWindow[] = [{ id: '1', label: '', days: ['Monday'], from: 22 * 60, to: 2 * 60 }]
    expect(busyIntervals(busy, 0)).toEqual([{ start: 1320, end: 1560 }])
    // 周二看到的是周一晚上延续过来的部分
    expect(busyIntervals(busy, 1)).toEqual([{ start: -120, end: 120 }])
  })
})

describe('auto plan', () => {
  const base = {
    day: 0,
    start: 4 * 60 + 10,
    buffer: 10,
    useLongest: false,
    avoidBusy: true,
    avoidReset: true,
    spread: true,
    resetMinute: 4 * 60,
    busy: [] as BusyWindow[],
  }

  it('packs queues in order with a buffer between runs', () => {
    const slots = planSlots([queue('a', [['12:00', ALL]]), queue('b', [['06:00', ALL]])], {})
    const { minutes } = autoPlan(slots, ['a', 'b'], base)
    expect(minutes).toEqual({ 'a:a-t0': 250, 'b:b-t0': 320 })
  })

  it('jumps over busy windows and the daily reset', () => {
    const slots = planSlots([queue('a', [['12:00', ALL]]), queue('b', [['06:00', ALL]])], {})
    const busy: BusyWindow[] = [{ id: '1', label: '', days: ['Monday'], from: 300, to: 600 }]
    const { minutes } = autoPlan(slots, ['a', 'b'], { ...base, start: 200, busy })
    // a 从 03:20 开始会跨过 04:00 刷新 → 04:10；04:10–05:10 碰到 05:00 起的忙碌 → 10:00
    expect(minutes['a:a-t0']).toBe(600)
    expect(minutes['b:b-t0']).toBe(670)
  })

  it('spreads repeated runs of one queue across the day', () => {
    const slots = planSlots(
      [
        queue('a', [
          ['08:00', ALL],
          ['09:00', ALL],
        ]),
      ],
      {}
    )
    const { minutes } = autoPlan(slots, ['a'], base)
    expect(minutes['a:a-t1'] - minutes['a:a-t0']).toBe(12 * 60)
  })

  it('leaves runs that do not fit unchanged', () => {
    const slots = planSlots([queue('a', [['12:00', ALL]])], {})
    const result = autoPlan(slots, ['a'], { ...base, start: 23 * 60 + 55, avoidReset: false })
    // 23:55 能开始（跑过午夜）；全天忙碌时排不下
    expect(result.unplaced).toEqual([])
    const busy: BusyWindow[] = [{ id: '1', label: '', days: ['Monday'], from: 0, to: 0 }]
    expect(autoPlan(slots, ['a'], { ...base, busy }).unplaced).toEqual(['a:a-t0'])
  })
})

describe('day analysis', () => {
  it('reports overlap, reset crossing, busy and slack to the next run', () => {
    const slots = planSlots(
      [
        queue('a', [['03:30', ALL]]),
        queue('b', [['04:00', ALL]]),
        queue('c', [['23:30', ['Sunday']]]),
        queue('d', [['00:00', ALL]]),
      ],
      {}
    )
    const busy: BusyWindow[] = [{ id: '1', label: '', days: ['Monday'], from: 280, to: 300 }]
    const items = analyzeDay(slots, 0, { useLongest: false, busy, resetMinute: 240 })
    const a = items.find(item => item.slot.queueId === 'a')!
    expect(a.reset).toBe(240)
    expect(a.overlapWith.map(slot => slot.queueId)).toEqual(['b'])
    // 周日 23:30 的 c 跑过午夜，和周一 00:00 的 d 重叠
    const d = items.find(item => item.slot.queueId === 'd')!
    expect(d.overlapWith.map(slot => slot.queueId)).toEqual(['c'])
    const b = items.find(item => item.slot.queueId === 'b')!
    expect(b.busy).toBe(true)
    // b 04:00–05:00，下一次是第二天 00:00 的 d
    expect(b.slack).toBe(24 * 60 - 300)
  })
})

describe('stamina', () => {
  it('measures the longest gap and the overflow per week', () => {
    const slots = planSlots([queue('a', [['08:00', ALL]])], {})
    const [row] = staminaRows([queue('a', [['08:00', ALL]])], slots, {})
    // 明日方舟 210 × 6 分钟 = 21 小时；每天一次，每天溢出 3 小时 = 30 点
    expect(row.fullMinutes).toBe(1260)
    expect(row.maxGap).toBe(1440)
    expect(row.wastePerWeek).toBe(210)
    expect(row.runsPerDayNeeded).toBe(2)
  })

  it('only counts the days the item runs and honours overrides', () => {
    const q = queue('a', [['08:00', ALL]], {
      items: [
        { queueItemId: 'i', scriptId: null, name: 'a', days: ['Monday'], scriptType: 'BetterGIConfig' },
      ],
    })
    const [row] = staminaRows([q], planSlots([q], {}), { Genshin: { cap: 100 } })
    expect(row.runsPerWeek).toBe(1)
    expect(row.fullMinutes).toBe(800)
    expect(row.maxGap).toBe(7 * 1440)
  })
})

describe('durations', () => {
  it('prefers a hand-filled length over the history estimate', () => {
    const queues = [queue('a', [['08:00', ALL]]), queue('b', [['09:00', ALL]], { estimatedSeconds: null, longestSeconds: null })]
    const [a, b] = planSlots(queues, {}, { a: 45 })
    expect([a.medianMinutes, a.longestMinutes, a.source]).toEqual([45, 45, 'manual'])
    expect([b.medianMinutes, b.source]).toEqual([null, null])
  })
})

describe('order', () => {
  it('keeps stored order and appends new queues by time', () => {
    const slots = planSlots([queue('a', [['12:00', ALL]]), queue('b', [['06:00', ALL]])], {})
    expect(queueOrder([], slots)).toEqual(['b', 'a'])
    expect(queueOrder(['a', 'gone'], slots)).toEqual(['a', 'b'])
  })
})
