<template>
  <div class="plan-lanes" :class="{ dragging: drag !== null }">
    <div class="lane-axis">
      <span
        v-for="tick in ticks"
        :key="tick.minutes"
        class="axis-tick"
        :class="{ minor: tick.minor }"
        :style="{ left: `${tick.left}%` }"
        >{{ tick.minor ? '' : tick.label }}</span
      >
    </div>
    <div v-for="(row, index) in rows" :key="row.queueId" class="lane">
      <div class="lane-head">
        <span class="lane-order">
          <a-button
            size="small"
            type="text"
            :disabled="index === 0"
            :aria-label="t('planMoveUp', { queue: row.name })"
            @click="emit('reorder', row.queueId, -1)"
          >
            <template #icon><UpOutlined /></template>
          </a-button>
          <a-button
            size="small"
            type="text"
            :disabled="index === rows.length - 1"
            :aria-label="t('planMoveDown', { queue: row.name })"
            @click="emit('reorder', row.queueId, 1)"
          >
            <template #icon><DownOutlined /></template>
          </a-button>
        </span>
        <i class="lane-dot" :style="{ background: row.color }" />
        <span class="lane-name" :title="row.name">{{ index + 1 }}. {{ row.name }}</span>
      </div>
      <div class="lane-track">
        <span
          v-for="tick in ticks"
          :key="tick.minutes"
          class="track-line"
          :class="{ minor: tick.minor }"
          :style="{ left: `${tick.left}%` }"
        />
        <span v-for="(band, b) in busyBands" :key="`busy-${b}`" class="busy-band" :style="band" />
        <span v-if="resetLeft !== null" class="reset-line" :style="{ left: `${resetLeft}%` }" />
        <span v-if="nowLeft !== null" class="now-line" :style="{ left: `${nowLeft}%` }" />
        <template v-for="item in row.items" :key="item.slot.key">
          <span
            v-if="item.slot.minute !== item.slot.baseMinute && ghostStyle(item)"
            class="plan-ghost"
            :style="ghostStyle(item)!"
          />
          <span
            v-if="blockStyle(item)"
            class="plan-block"
            role="slider"
            tabindex="0"
            :aria-label="t('planBlockLabel', { queue: row.name })"
            :aria-valuemin="0"
            :aria-valuemax="DAY_MINUTES - SNAP_MINUTES"
            :aria-valuenow="minuteOf(item)"
            :aria-valuetext="clockText(minuteOf(item))"
            :class="{
              moved: minuteOf(item) !== item.slot.baseMinute,
              warn: item.busy || item.reset !== null,
              clash: item.overlapWith.length > 0,
              guessed: item.guessed,
              active: drag?.key === item.slot.key,
            }"
            :style="blockStyle(item)!"
            @pointerdown="startDrag($event, item)"
            @keydown="nudge($event, item)"
          >
            <span v-if="tailWidth(item) > 0" class="block-tail" :style="tailStyle(item)" />
            <span class="block-time">{{ clockText(minuteOf(item)) }}</span>
          </span>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button as AButton } from 'ant-design-vue'
import { DownOutlined, UpOutlined } from '@ant-design/icons-vue'
import { axisTicks, zoomLeft, type HourWindow } from './timeAxis'
import {
  clampMinute,
  clockText,
  DAY_MINUTES,
  durationOf,
  snap,
  SNAP_MINUTES,
  type DayItem,
  type Interval,
  type PlanSlot,
} from './planner'

export interface PlanLane {
  queueId: string
  name: string
  color: string
  items: DayItem[]
}

const props = defineProps<{
  rows: PlanLane[]
  hours: HourWindow
  busy: Interval[]
  resetMinute: number | null
  nowMinute: number | null
  t: (key: string, params?: Record<string, unknown>) => string
}>()
const emit = defineEmits<{
  move: [slot: PlanSlot, minute: number]
  reorder: [queueId: string, step: number]
}>()

const ticks = computed(() => axisTicks(props.hours))
const span = computed(() => (props.hours.to - props.hours.from) * 60)
const at = (minute: number) => zoomLeft((minute / DAY_MINUTES) * 100, props.hours)
const inside = (left: number) => (left >= 0 && left <= 100 ? left : null)
const resetLeft = computed(() =>
  props.resetMinute === null ? null : inside(at(props.resetMinute))
)
const nowLeft = computed(() => (props.nowMinute === null ? null : inside(at(props.nowMinute))))

/** 只画落在当前时段内的部分，跨出去的裁掉。 */
function spanStyle(start: number, end: number) {
  const left = Math.max(0, at(start))
  const right = Math.min(100, at(end))
  if (right <= 0 || left >= 100 || right <= left) return null
  return { left: `${left}%`, width: `${right - left}%` }
}
const busyBands = computed(() =>
  props.busy
    .map(window => spanStyle(Math.max(0, window.start), Math.min(DAY_MINUTES, window.end)))
    .filter(style => style !== null)
)

// 拖动中的块按拖动位置画，松手才交给上层写进草稿。
const drag = ref<{ key: string; minute: number } | null>(null)
const minuteOf = (item: DayItem) =>
  drag.value?.key === item.slot.key ? drag.value.minute : item.slot.minute
const lengthOf = (item: DayItem) => durationOf(item.slot, false).minutes
const blockStyle = (item: DayItem) => {
  const start = minuteOf(item)
  const style = spanStyle(start, start + lengthOf(item))
  return style && { ...style, '--lane-color': item.slot.color }
}
const ghostStyle = (item: DayItem) =>
  spanStyle(item.slot.baseMinute, item.slot.baseMinute + lengthOf(item))
// 最长一次比中位数多出来的部分接在块后面淡显，留余量时看得见。
const tailWidth = (item: DayItem) => {
  const longest = item.slot.longestMinutes
  const median = lengthOf(item)
  return longest && longest > median ? ((longest - median) / median) * 100 : 0
}
const tailStyle = (item: DayItem) => ({ left: '100%', width: `${tailWidth(item)}%` })

function startDrag(event: PointerEvent, item: DayItem) {
  if (event.button !== 0) return
  const block = event.currentTarget as HTMLElement
  const track = block.parentElement
  if (!track) return
  event.preventDefault()
  block.setPointerCapture(event.pointerId)
  const startX = event.clientX
  const startMinute = item.slot.minute
  const width = track.getBoundingClientRect().width
  drag.value = { key: item.slot.key, minute: startMinute }
  const move = (moveEvent: PointerEvent) => {
    const delta = ((moveEvent.clientX - startX) / width) * span.value
    drag.value = { key: item.slot.key, minute: clampMinute(snap(startMinute + delta)) }
  }
  const end = () => {
    block.removeEventListener('pointermove', move)
    block.removeEventListener('pointerup', end)
    block.removeEventListener('pointercancel', end)
    const minute = drag.value?.minute ?? startMinute
    drag.value = null
    if (minute !== startMinute) emit('move', item.slot, minute)
  }
  block.addEventListener('pointermove', move)
  block.addEventListener('pointerup', end)
  block.addEventListener('pointercancel', end)
}

function nudge(event: KeyboardEvent, item: DayItem) {
  const step = event.shiftKey ? 30 : SNAP_MINUTES
  const delta = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
  if (!delta) return
  event.preventDefault()
  emit('move', item.slot, clampMinute(snap(item.slot.minute + delta)))
}
</script>

