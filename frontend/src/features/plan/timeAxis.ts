/** 泳道的横轴：块位置按整天算，只显示某段小时时再换算。 */
export interface HourWindow {
  from: number
  to: number
}

export const FULL_DAY: HourWindow = { from: 0, to: 24 }

export const QUEUE_COLORS = [
  '#1677ff',
  '#13a8a8',
  '#d48806',
  '#722ed1',
  '#c41d7f',
  '#389e0d',
  '#08979c',
  '#d4380d',
]

export function zoomLeft(left: number, window: HourWindow) {
  return (((left / 100) * 24 - window.from) / (window.to - window.from)) * 100
}

/**
 * 时段内的刻度：超过六小时每小时一条，六小时以内每半小时一条。
 * 长于十二小时时单数小时是次刻度；更短时整点是主刻度、半点是次刻度。
 */
export function axisTicks(window: HourWindow) {
  const span = window.to - window.from
  const step = span > 6 ? 60 : 30
  const ticks: { minutes: number; left: number; minor: boolean; label: string }[] = []
  for (let minutes = window.from * 60; minutes <= window.to * 60; minutes += step) {
    const hour = Math.floor(minutes / 60)
    ticks.push({
      minutes,
      left: ((minutes / 60 - window.from) / span) * 100,
      minor: span > 12 ? hour % 2 === 1 : minutes % 60 !== 0,
      label: `${String(hour).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`,
    })
  }
  return ticks
}

/** 显示时段最短两小时，整点。 */
export function clampWindow(from: number, to: number): HourWindow {
  let lo = Math.round(Math.min(Math.max(from, 0), 24))
  let hi = Math.round(Math.min(Math.max(to, 0), 24))
  if (hi < lo) [lo, hi] = [hi, lo]
  if (hi - lo < 2) {
    hi = Math.min(lo + 2, 24)
    lo = hi - 2
  }
  return { from: lo, to: hi }
}

/** 主机墙钟：按主机的 UTC 偏移换算，不受浏览器所在时区影响。 */
export function hostNow(ms: number, offsetMinutes: number) {
  const shifted = new Date(ms + offsetMinutes * 60_000)
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  return {
    weekday: names[shifted.getUTCDay()],
    minute: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  }
}
