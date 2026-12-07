import { ref, watch, type Ref } from 'vue'

/** 存在本机浏览器里的小状态（草稿、显示时段）；读不出来时用默认值。 */
export function localRef<T>(key: string, fallback: T): Ref<T> {
  let initial = fallback
  try {
    const raw = globalThis.localStorage?.getItem(key)
    if (raw) initial = JSON.parse(raw) as T
  } catch {
    initial = fallback
  }
  const value = ref(initial) as Ref<T>
  watch(
    value,
    next => {
      try {
        globalThis.localStorage?.setItem(key, JSON.stringify(next))
      } catch {
        // 隐私模式或配额满时只在本页有效。
      }
    },
    { deep: true }
  )
  return value
}
