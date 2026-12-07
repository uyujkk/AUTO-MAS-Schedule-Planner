/** 插件后端 GET /overview 的返回结构。 */
export interface OverviewItem {
  queueItemId: string
  scriptId: string | null
  name: string
  scriptType: string | null
  days: string[]
}

export interface OverviewTimeSet {
  timeSetId: string
  /** 墙钟时分 HH:MM；格式认不出时为空串。 */
  time: string
  /** 配置里存的原始值，写回前用它核对。 */
  rawTime: string
  days: string[]
  enabled: boolean
}

export interface OverviewQueue {
  queueId: string
  name: string
  timeEnabled: boolean
  cycleEnabled: boolean
  items: OverviewItem[]
  timeSets: OverviewTimeSet[]
  estimatedSeconds: number | null
  longestSeconds: number | null
  estimateSamples: number
}

export interface Overview {
  queues: OverviewQueue[]
  now: string
  weekday: string
  minuteOfDay: number
  utcOffsetMinutes: number
  history: 'ok' | 'unavailable'
}
