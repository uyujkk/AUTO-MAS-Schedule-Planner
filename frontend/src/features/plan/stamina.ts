/**
 * 各游戏的体力恢复参考值，按托管的配置类型带出，可在规划页里改。
 * 回复速度多年不变；上限随账号等级或版本变化的标了 levelCap，默认填满级值，
 * 查不到可靠数据的留空，由用户填写。reserve 表示溢出部分会进后备池（回复更慢），损失较小。
 */
export interface StaminaPreset {
  /** 游戏名的词条键（game*）。 */
  game: string
  /** 回 1 点要几分钟。 */
  regenMinutes: number | null
  cap: number | null
  levelCap?: boolean
  reserve?: boolean
}

const ARKNIGHTS: StaminaPreset = { game: 'Arknights', regenMinutes: 6, cap: 210, levelCap: true }
const ENDFIELD: StaminaPreset = { game: 'Endfield', regenMinutes: 7.2, cap: null, levelCap: true }
const STAR_RAIL: StaminaPreset = { game: 'StarRail', regenMinutes: 6, cap: 300, reserve: true }
const GENSHIN: StaminaPreset = { game: 'Genshin', regenMinutes: 8, cap: 200 }
const WUWA: StaminaPreset = { game: 'Wuwa', regenMinutes: 6, cap: 240, reserve: true }
const BLUE_ARCHIVE: StaminaPreset = {
  game: 'BlueArchive',
  regenMinutes: 6,
  cap: 240,
  levelCap: true,
}
const NTE: StaminaPreset = { game: 'Nte', regenMinutes: null, cap: null }
const REVERSE_1999: StaminaPreset = { game: 'Reverse1999', regenMinutes: null, cap: null }

export const STAMINA_PRESETS: Record<string, StaminaPreset> = {
  MaaConfig: ARKNIGHTS,
  MaaEndConfig: ENDFIELD,
  SrcConfig: STAR_RAIL,
  HSRConfig: STAR_RAIL,
  BetterGIConfig: GENSHIN,
  WhimboxConfig: GENSHIN,
  OkwwConfig: WUWA,
  BAAHConfig: BLUE_ARCHIVE,
  OkNteConfig: NTE,
  M9AConfig: REVERSE_1999,
}

/** 用户改过的值，按游戏存（同一游戏的不同托管共用）。 */
export type StaminaOverrides = Record<string, { regenMinutes?: number | null; cap?: number | null }>

export function staminaOf(scriptType: string, overrides: StaminaOverrides): StaminaPreset | null {
  const preset = STAMINA_PRESETS[scriptType]
  if (!preset) return null
  const own = overrides[preset.game] ?? {}
  return {
    ...preset,
    regenMinutes: own.regenMinutes !== undefined ? own.regenMinutes : preset.regenMinutes,
    cap: own.cap !== undefined ? own.cap : preset.cap,
  }
}
