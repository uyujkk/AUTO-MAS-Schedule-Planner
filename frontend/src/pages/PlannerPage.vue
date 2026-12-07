<template>
  <div class="sp-page">
    <div v-if="loading && !overview" class="sp-state"><a-spin /></div>
    <a-alert v-else-if="loadError" type="error" show-icon :message="loadError">
      <template #action>
        <a-button size="small" @click="load">{{ t('retry') }}</a-button>
      </template>
    </a-alert>
    <template v-else-if="overview">
      <div class="plan-toolbar">
        <a-segmented v-model:value="day" :options="dayOptions" class="plan-days" />
        <a-select
          v-model:value="settings.basis"
          class="plan-basis"
          :options="basisOptions"
          :aria-label="t('planBasis')"
        />
        <label class="plan-reset">
          <span class="plan-reset-label">{{ t('resetLabel') }}</span>
          <a-select
            v-model:value="settings.resetTime"
            class="plan-reset-select"
            :options="resetOptions"
          />
        </label>
        <span class="toolbar-spacer" />
        <a-button :loading="loading" :aria-label="t('refresh')" @click="load">
          <template #icon><ReloadOutlined /></template>
        </a-button>
        <a-popover v-model:open="autoOpen" trigger="click" placement="bottomRight">
          <template #content>
            <div class="auto-form">
              <label class="auto-field">
                <span>{{ t('planAutoStart') }}</span>
                <a-select v-model:value="settings.auto.start" :options="startOptions" />
              </label>
              <label class="auto-field">
                <span>{{ t('planAutoBuffer') }}</span>
                <a-input-number
                  v-model:value="settings.auto.buffer"
                  :min="0"
                  :max="120"
                  :step="5"
                  :addon-after="t('planMinutes')"
                />
              </label>
              <a-checkbox v-model:checked="settings.auto.avoidBusy">{{
                t('planAutoBusy')
              }}</a-checkbox>
              <a-checkbox v-model:checked="settings.auto.avoidReset">
                {{ t('planAutoReset', { time: settings.resetTime }) }}
              </a-checkbox>
              <a-checkbox v-model:checked="settings.auto.spread">{{
                t('planAutoSpread')
              }}</a-checkbox>
              <p class="panel-note">{{ t('planAutoHint') }}</p>
              <a-button type="primary" block @click="runAuto">{{ t('planAutoRun') }}</a-button>
            </div>
          </template>
          <a-button :disabled="slots.length === 0">
            <template #icon><ThunderboltOutlined /></template>
            {{ t('planAuto') }}
          </a-button>
        </a-popover>
        <a-button :disabled="changes.length === 0" @click="discard">
          {{ t('planDiscard') }}
        </a-button>
        <a-button
          type="primary"
          :disabled="changes.length === 0"
          :loading="applying"
          @click="applyOpen = true"
        >
          {{ t('planApply', { count: changes.length }) }}
        </a-button>
      </div>

      <a-alert v-if="slots.length === 0" type="info" show-icon :message="t('planEmpty')" />
      <template v-else>
        <p class="panel-note">{{ t('planDragHint') }}</p>
        <div class="plan-hours">
          <span>
            {{ t('hoursLabel') }}
            <b>{{ hourText(hours.from) }}–{{ hourText(hours.to) }}</b>
          </span>
          <a-slider
            :value="[hours.from, hours.to]"
            class="plan-hours-slider"
            :range="{ draggableTrack: true }"
            :min="0"
            :max="24"
            :tip-formatter="hourText"
            :aria-label="t('hoursLabel')"
            @change="setHours"
          />
        </div>
        <PlanLanes
          :rows="lanes"
          :hours="hours"
          :busy="busyToday"
          :reset-minute="resetMinute"
          :now-minute="isToday ? now.minute : null"
          :t="t"
          @move="setMinute"
          @reorder="reorder"
        />
        <p v-if="cycleQueues.length" class="panel-note">
          {{ t('planCycleNote', { queues: cycleQueues.join(listSep) }) }}
        </p>

        <section class="sp-panel">
          <header class="panel-head">
            <b class="panel-title">{{ t('planDayTitle', { day: dayLabel(day) }) }}</b>
            <span class="panel-hint">{{ t('planDayHint') }}</span>
          </header>
          <p v-if="dayItems.length === 0" class="panel-empty">{{ t('planDayEmpty') }}</p>
          <ul v-else class="plan-list">
            <li v-for="item in dayItems" :key="item.slot.key" class="plan-row">
              <i class="lane-dot" :style="{ background: item.slot.color }" />
              <span class="plan-time">
                <a-time-picker
                  :value="pickerValue(item.slot.minute)"
                  format="HH:mm"
                  :minute-step="5"
                  :allow-clear="false"
                  :show-now="false"
                  size="small"
                  class="time-input"
                  :aria-label="t('planBlockLabel', { queue: item.slot.queueName })"
                  @change="(value: unknown) => pickTime(item.slot, value)"
                />–{{ clockText(item.end) }}
                <s v-if="item.slot.minute !== item.slot.baseMinute" class="plan-was">{{
                  clockText(item.slot.baseMinute)
                }}</s>
              </span>
              <span class="plan-queue">{{ item.slot.queueName }}</span>
              <span class="plan-length">
                {{ minutesText(item.end - item.start) }}
                <template v-if="item.guessed">· {{ t('planGuessed') }}</template>
              </span>
              <span class="plan-tags">
                <a-tag v-if="item.slack !== null" :color="slackColor(item.slack)">
                  {{ t('planSlack', { time: minutesText(item.slack) }) }}
                </a-tag>
                <a-tag v-if="item.busy" color="error">{{ t('planTagBusy') }}</a-tag>
                <a-tag v-if="item.reset !== null" color="warning">{{ t('planTagReset') }}</a-tag>
                <a-tag v-for="other in item.overlapWith" :key="other.key" color="error">
                  {{ t('planTagOverlap', { queue: other.queueName }) }}
                </a-tag>
                <a-tag v-if="item.slot.days.length > 1">
                  {{ t('planTagDays', { days: daysText(item.slot.days) }) }}
                </a-tag>
              </span>
            </li>
          </ul>
          <p v-if="otherIssueDays.length" class="panel-note plan-other">
            {{ t('planOtherDays') }}
            <a
              v-for="d in otherIssueDays"
              :key="d"
              role="button"
              tabindex="0"
              class="plan-day-link"
              @click="day = d"
              @keydown.enter="day = d"
            >
              {{ dayLabel(d) }}
            </a>
          </p>
        </section>

        <div class="plan-panels">
          <section class="sp-panel">
            <header class="panel-head">
              <b class="panel-title">{{ t('planStaminaTitle') }}</b>
              <span class="panel-hint">{{ t('planStaminaHint') }}</span>
            </header>
            <p v-if="stamina.length === 0" class="panel-empty">{{ t('planStaminaEmpty') }}</p>
            <div v-else class="stats-scroll">
              <table class="plan-table">
                <thead>
                  <tr>
                    <th class="plan-th">{{ t('statsQueue') }}</th>
                    <th class="plan-th">{{ t('planGame') }}</th>
                    <th class="plan-th">{{ t('planRegen') }}</th>
                    <th class="plan-th">{{ t('planCap') }}</th>
                    <th class="plan-th">{{ t('planFull') }}</th>
                    <th class="plan-th">{{ t('planMaxGap') }}</th>
                    <th class="plan-th">{{ t('planWaste') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in stamina" :key="`${row.queueId}-${row.scriptType}`">
                    <td class="plan-td queue-cell">
                      <i class="lane-dot" :style="{ background: row.color }" />{{ row.queueName }}
                    </td>
                    <td class="plan-td">{{ t(`game${row.preset.game}`) }}</td>
                    <td class="plan-td">
                      <a-input-number
                        size="small"
                        :value="row.preset.regenMinutes ?? undefined"
                        :min="0.5"
                        :max="60"
                        :step="0.5"
                        :placeholder="t('planFill')"
                        :addon-after="t('planMinutes')"
                        class="num-input"
                        @change="
                          (value: unknown) => setStamina(row.preset.game, 'regenMinutes', value)
                        "
                      />
                    </td>
                    <td class="plan-td">
                      <a-input-number
                        size="small"
                        :value="row.preset.cap ?? undefined"
                        :min="1"
                        :max="9999"
                        :placeholder="t('planFill')"
                        class="num-input"
                        @change="(value: unknown) => setStamina(row.preset.game, 'cap', value)"
                      />
                      <a-tooltip v-if="row.preset.levelCap" :title="t('planLevelCap')">
                        <InfoCircleOutlined class="cap-hint" />
                      </a-tooltip>
                    </td>
                    <td class="plan-td">
                      {{ row.fullMinutes === null ? '—' : minutesText(row.fullMinutes) }}
                    </td>
                    <td
                      class="plan-td"
                      :class="{ bad: row.fullMinutes !== null && row.maxGap > row.fullMinutes }"
                    >
                      {{ minutesText(row.maxGap) }}
                      <small class="cell-note">{{
                        t('planRunsPerWeek', { count: row.runsPerWeek })
                      }}</small>
                    </td>
                    <td class="plan-td" :class="{ bad: (row.wastePerWeek ?? 0) > 0 }">
                      <template v-if="row.wastePerWeek === null">—</template>
                      <template v-else-if="row.wastePerWeek === 0">{{ t('planNoWaste') }}</template>
                      <template v-else>
                        {{ t('planWastePoints', { points: row.wastePerWeek }) }}
                        <small class="cell-note">
                          {{
                            t('planNeedGap', {
                              time: minutesText(row.fullMinutes ?? 0),
                              count: row.runsPerDayNeeded,
                            })
                          }}
                          <template v-if="row.preset.reserve"> · {{ t('planReserve') }}</template>
                        </small>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="sp-panel">
            <header class="panel-head">
              <b class="panel-title">{{ t('planBusyTitle') }}</b>
              <span class="panel-hint">{{ t('planBusyHint') }}</span>
            </header>
            <p v-if="settings.busy.length === 0" class="panel-empty">{{ t('planBusyEmpty') }}</p>
            <div v-for="window in settings.busy" :key="window.id" class="busy-row">
              <a-input
                v-model:value="window.label"
                size="small"
                class="busy-label"
                :maxlength="40"
                :placeholder="t('planBusyName')"
              />
              <a-select
                v-model:value="window.from"
                size="small"
                :options="clockOptions"
                class="busy-time"
              />
              <span>–</span>
              <a-select
                v-model:value="window.to"
                size="small"
                :options="clockOptions"
                class="busy-time"
              />
              <a-button
                size="small"
                type="text"
                danger
                :aria-label="t('planBusyRemove')"
                @click="removeBusy(window.id)"
              >
                <template #icon><DeleteOutlined /></template>
              </a-button>
              <span class="busy-days">
                <a-checkable-tag
                  v-for="(name, d) in PLAN_WEEKDAYS"
                  :key="name"
                  :checked="window.days.includes(name)"
                  @change="(checked: boolean) => toggleDay(window, name, checked)"
                >
                  {{ dayLabel(d) }}
                </a-checkable-tag>
              </span>
              <small v-if="window.to <= window.from" class="busy-wrap">
                {{ window.to === window.from ? t('planBusyAllDay') : t('planBusyNextDay') }}
              </small>
            </div>
            <div class="busy-add">
              <a-button size="small" @click="addBusy('workday')">{{
                t('planBusyWorkday')
              }}</a-button>
              <a-button size="small" @click="addBusy('weekend')">{{
                t('planBusyWeekend')
              }}</a-button>
              <a-button size="small" @click="addBusy('custom')">
                <template #icon><PlusOutlined /></template>
                {{ t('planBusyCustom') }}
              </a-button>
            </div>
            <p class="panel-note">{{ t('planBusyNote') }}</p>
          </section>
        </div>

        <section class="sp-panel">
          <header class="panel-head">
            <b class="panel-title">{{ t('durationTitle') }}</b>
            <span class="panel-hint">{{ t('durationHint') }}</span>
          </header>
          <p v-if="overview.history === 'unavailable'" class="panel-note">
            {{ t('durationNoHistory') }}
          </p>
          <ul class="plan-list">
            <li v-for="row in durationRows" :key="row.queueId" class="duration-row">
              <i class="lane-dot" :style="{ background: row.color }" />
              <span class="plan-queue">{{ row.name }}</span>
              <span class="plan-length">{{ row.estimate }}</span>
              <a-input-number
                size="small"
                :value="settings.durations[row.queueId]"
                :min="1"
                :max="1440"
                :placeholder="t('durationAuto')"
                :addon-after="t('planMinutes')"
                class="num-input"
                :aria-label="t('durationManual', { queue: row.name })"
                @change="(value: unknown) => setDuration(row.queueId, value)"
              />
            </li>
          </ul>
        </section>
      </template>
      <p class="panel-note sp-saved" role="status">{{ saveStatus }}</p>
    </template>

    <a-modal
      v-model:open="applyOpen"
      :title="t('planApplyTitle')"
      :ok-text="t('planApplyOk')"
      :confirm-loading="applying"
      :ok-button-props="{ disabled: blockedChanges > 0 }"
      @ok="apply"
    >
      <ul class="change-list">
        <li v-for="change in changes" :key="change.slot.key" class="change-row">
          <i class="lane-dot" :style="{ background: change.slot.color }" />
          <b>{{ change.slot.queueName }}</b>
          {{ clockText(change.slot.baseMinute) }} → {{ clockText(change.slot.minute) }}
          <small class="cell-note inline">{{ daysText(change.slot.days) }}</small>
          <div v-if="change.rawTime === null" class="change-warn bad">
            {{ t('planApplyUnknownFormat') }}
          </div>
          <div v-else-if="change.today" class="change-warn">
            {{ t(`planApply_${change.today}`) }}
          </div>
        </li>
      </ul>
      <p class="panel-note">{{ t('planApplyNote') }}</p>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type PropType } from 'vue'
import type { PluginPanelContext } from '@auto-mas/host'
import {
  Alert as AAlert,
  Button as AButton,
  Checkbox as ACheckbox,
  Input as AInput,
  InputNumber as AInputNumber,
  Modal as AModal,
  Popover as APopover,
  Segmented as ASegmented,
  Select as ASelect,
  Slider as ASlider,
  Spin as ASpin,
  Tag as ATag,
  TimePicker as ATimePicker,
  Tooltip as ATooltip,
} from 'ant-design-vue'
import dayjs from 'dayjs'
import {
  DeleteOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons-vue'
import PlanLanes, { type PlanLane } from '../features/plan/PlanLanes.vue'
import {
  analyzeDay,
  autoPlan,
  busyIntervals,
  clockText,
  dayHasIssue,
  minuteOf,
  PLAN_WEEKDAYS,
  planChanges,
  planSlots,
  queueOrder,
  runsOn,
  staminaRows,
  type BusyWindow,
  type PlanDrafts,
  type PlanSlot,
} from '../features/plan/planner'
import type { StaminaOverrides } from '../features/plan/stamina'
import { clampWindow, FULL_DAY, hostNow, QUEUE_COLORS, type HourWindow } from '../features/plan/timeAxis'
import type { Overview } from '../features/plan/types'
import { localRef } from '../shared/localRef'

const ACheckableTag = ATag.CheckableTag

const props = defineProps({
  panel: { type: Object as PropType<PluginPanelContext>, required: true },
})

// 宿主按 panel.<键> 到插件词表 plugins.schedule_planner.panel.<键> 里取。
const P = 'panel.'
const t = (key: string, params?: Record<string, unknown>) => props.panel.t(P + key, params)
const listSep = computed(() => (props.panel.locale.value.startsWith('en') ? ', ' : '、'))
// 工具页挂载时宿主总是给只读的 editor（locked 恒为真），这里的写入走插件自己的接口，
// 配置锁由后端裁定，所以不看 panel.locked。

interface Settings {
  busy: BusyWindow[]
  stamina: StaminaOverrides
  order: string[]
  durations: Record<string, number>
  resetTime: string
  basis: 'median' | 'longest'
  auto: {
    start: number
    buffer: number
    avoidBusy: boolean
    avoidReset: boolean
    spread: boolean
  }
}
const defaults = (): Settings => ({
  busy: [],
  stamina: {},
  order: [],
  durations: {},
  resetTime: '04:00',
  basis: 'median',
  auto: { start: 250, buffer: 10, avoidBusy: true, avoidReset: true, spread: true },
})

// 规划设置存在插件配置里，各设备共用；草稿和显示时段只留在本机浏览器。
const settings = reactive<Settings>(defaults())
const drafts = localRef<PlanDrafts>('schedule-planner:drafts', {})
const hours = localRef<HourWindow>('schedule-planner:hours', FULL_DAY)

const overview = ref<Overview | null>(null)
// 「现在」线每半分钟走一次；数据本身按需刷新。
const tick = ref(Date.now())
const loading = ref(false)
const loadError = ref('')
const settingsReady = ref(false)
const saveStatus = ref('')

const errorText = (data: unknown, fallback: string) => {
  const detail = (data as { detail?: unknown } | undefined)?.detail
  if (typeof detail === 'string') return detail
  if (detail && typeof detail === 'object' && 'message' in detail) {
    return String((detail as { message: unknown }).message)
  }
  return fallback
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [view, stored] = await Promise.all([
      props.panel.request<Overview>('GET', '/overview'),
      settingsReady.value ? null : props.panel.request<Partial<Settings>>('GET', '/state'),
    ])
    if (!view.ok) throw new Error(errorText(view.data, `HTTP ${view.status}`))
    overview.value = view.data
    tick.value = Date.now()
    pruneDrafts(view.data)
    if (stored) {
      if (!stored.ok) throw new Error(errorText(stored.data, `HTTP ${stored.status}`))
      const base = defaults()
      Object.assign(settings, base, stored.data, { auto: { ...base.auto, ...stored.data.auto } })
      settingsReady.value = true
    }
  } catch (error) {
    loadError.value = t('loadFailed', {
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    loading.value = false
  }
}

/** 定时在别处改过或删掉后，基于旧时刻的草稿作废。 */
function pruneDrafts(view: Overview) {
  const base = new Map(
    view.queues.flatMap(queue =>
      queue.timeSets.map(set => [`${queue.queueId}:${set.timeSetId}`, minuteOf(set.time)])
    )
  )
  const kept = Object.fromEntries(
    Object.entries(drafts.value).filter(([key, draft]) => base.get(key) === draft.base)
  )
  if (Object.keys(kept).length !== Object.keys(drafts.value).length) drafts.value = kept
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
let saving: Promise<void> = Promise.resolve()
watch(
  () => JSON.stringify(settings),
  () => {
    if (!settingsReady.value) return
    clearTimeout(saveTimer)
    saveStatus.value = ''
    saveTimer = setTimeout(() => {
      // 按顺序保存，后一次总是带着最新的整份设置。
      saving = saving.then(async () => {
        const out = await props.panel
          .request('POST', '/state', JSON.parse(JSON.stringify(settings)))
          .catch(() => null)
        saveStatus.value = out?.ok ? t('settingsSaved') : t('settingsSaveFailed')
        if (!out?.ok) props.panel.notify('error', t('settingsSaveFailed'))
      })
    }, 600)
  }
)

let clock: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void load()
  clock = setInterval(() => (tick.value = Date.now()), 30_000)
})
onBeforeUnmount(() => {
  clearInterval(clock)
  clearTimeout(saveTimer)
})

const now = computed(() => hostNow(tick.value, overview.value?.utcOffsetMinutes ?? 0))
const todayIndex = computed(() => PLAN_WEEKDAYS.indexOf(now.value.weekday as never))
const day = ref(0)
watch(
  () => overview.value !== null,
  ready => {
    if (ready) day.value = Math.max(0, todayIndex.value)
  },
  { once: true }
)
const isToday = computed(() => day.value === todayIndex.value)
const dayLabel = (d: number) => t(`weekday${PLAN_WEEKDAYS[d]}`)
const daysText = (days: string[]) =>
  days.length === 7
    ? t('planEveryDay')
    : PLAN_WEEKDAYS.map((name, d) => (days.includes(name) ? dayLabel(d) : null))
        .filter(Boolean)
        .join(listSep.value)

const hourText = (hour?: number) => `${String(hour ?? 0).padStart(2, '0')}:00`
const setHours = (value: unknown) => {
  if (Array.isArray(value)) hours.value = clampWindow(Number(value[0]), Number(value[1]))
}
const pickerValue = (minute: number) => dayjs().startOf('day').add(minute, 'minute')
function pickTime(slot: PlanSlot, value: unknown) {
  if (!dayjs.isDayjs(value)) return
  setMinute(slot, value.hour() * 60 + value.minute())
}

const basisOptions = computed(() => [
  { value: 'median', label: t('planBasisMedian') },
  { value: 'longest', label: t('planBasisLongest') },
])
const useLongest = computed(() => settings.basis === 'longest')
const resetMinute = computed(() => minuteOf(settings.resetTime))

const queues = computed(() => overview.value?.queues ?? [])
const slots = computed(() => planSlots(queues.value, drafts.value, settings.durations))
const order = computed(() => queueOrder(settings.order, slots.value))
const cycleQueues = computed(() => queues.value.filter(q => q.cycleEnabled).map(q => q.name))
const analysisOptions = computed(() => ({
  useLongest: useLongest.value,
  busy: settings.busy,
  resetMinute: resetMinute.value,
}))
const dayItems = computed(() => analyzeDay(slots.value, day.value, analysisOptions.value))
const weekIssues = computed(() =>
  PLAN_WEEKDAYS.map((_, d) => dayHasIssue(analyzeDay(slots.value, d, analysisOptions.value)))
)
const dayOptions = computed(() =>
  PLAN_WEEKDAYS.map((_, d) => ({
    value: d,
    label: `${dayLabel(d)}${weekIssues.value[d] ? ' ⚠' : ''}`,
  }))
)
const otherIssueDays = computed(() =>
  weekIssues.value.flatMap((issue, d) => (issue && d !== day.value ? [d] : []))
)
const busyToday = computed(() => busyIntervals(settings.busy, day.value))
const lanes = computed<PlanLane[]>(() =>
  order.value
    .map(queueId => {
      const first = slots.value.find(slot => slot.queueId === queueId)!
      return {
        queueId,
        name: first.queueName,
        color: first.color,
        items: dayItems.value.filter(item => item.slot.queueId === queueId),
      }
    })
    .filter(lane =>
      slots.value.some(slot => slot.queueId === lane.queueId && runsOn(slot, day.value))
    )
)
const stamina = computed(() => staminaRows(queues.value, slots.value, settings.stamina))
const changes = computed(() => planChanges(slots.value, now.value))
const blockedChanges = computed(() => changes.value.filter(c => c.rawTime === null).length)

const minutesText = (minutes: number) => {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? t('durationHm', { hours: h, minutes: m }) : t('durationM', { minutes: m })
}
const slackColor = (slack: number) =>
  slack < 0 ? 'error' : slack < settings.auto.buffer ? 'warning' : slack < 60 ? 'gold' : 'success'

const durationRows = computed(() =>
  queues.value.flatMap((queue, index) => {
    if (!queue.timeEnabled || !slots.value.some(slot => slot.queueId === queue.queueId)) return []
    const estimate = queue.estimatedSeconds
      ? t('durationEstimate', {
          median: minutesText(queue.estimatedSeconds / 60),
          longest: minutesText((queue.longestSeconds ?? queue.estimatedSeconds) / 60),
          count: queue.estimateSamples,
        })
      : t('durationNone')
    return [
      {
        queueId: queue.queueId,
        name: queue.name,
        color: QUEUE_COLORS[index % QUEUE_COLORS.length],
        estimate,
      },
    ]
  })
)

const pad = (n: number) => String(n).padStart(2, '0')
const clockOptions = Array.from({ length: 48 }, (_, i) => ({
  value: i * 30,
  label: `${pad(Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`,
}))
const startOptions = Array.from({ length: 96 }, (_, i) => ({
  value: i * 15,
  label: `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`,
}))
const resetOptions = Array.from({ length: 24 }, (_, i) => ({
  value: `${pad(i)}:00`,
  label: `${pad(i)}:00`,
}))

function setMinute(slot: PlanSlot, minute: number) {
  const next = { ...drafts.value }
  if (minute === slot.baseMinute) delete next[slot.key]
  else next[slot.key] = { base: slot.baseMinute, minute }
  drafts.value = next
}

function reorder(queueId: string, step: number) {
  const list = [...order.value]
  const index = list.indexOf(queueId)
  const target = index + step
  if (index < 0 || target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  settings.order = list
}

const autoOpen = ref(false)
function runAuto() {
  const result = autoPlan(slots.value, order.value, {
    ...settings.auto,
    day: day.value,
    useLongest: useLongest.value,
    resetMinute: resetMinute.value,
    busy: settings.busy,
  })
  for (const slot of slots.value) {
    if (slot.key in result.minutes) setMinute(slot, result.minutes[slot.key])
  }
  autoOpen.value = false
  if (result.unplaced.length) {
    const names = slots.value.filter(s => result.unplaced.includes(s.key)).map(s => s.queueName)
    props.panel.notify('warning', t('planAutoUnplaced', { queues: names.join(listSep.value) }))
  } else {
    props.panel.notify('success', t('planAutoDone'))
  }
}

function discard() {
  drafts.value = {}
}

function toggleDay(window: BusyWindow, name: string, checked: boolean) {
  window.days = checked
    ? PLAN_WEEKDAYS.filter(d => d === name || window.days.includes(d))
    : window.days.filter(d => d !== name)
}
function addBusy(kind: 'workday' | 'weekend' | 'custom') {
  const presets = {
    workday: { days: PLAN_WEEKDAYS.slice(0, 5), from: 18 * 60, to: 23 * 60 },
    weekend: { days: PLAN_WEEKDAYS.slice(5), from: 10 * 60, to: 23 * 60 },
    custom: { days: [PLAN_WEEKDAYS[day.value]], from: 20 * 60, to: 22 * 60 },
  }
  settings.busy.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    label: kind === 'custom' ? '' : t(`planBusy_${kind}`),
    ...presets[kind],
    days: [...presets[kind].days],
  })
}
function removeBusy(id: string) {
  settings.busy = settings.busy.filter(window => window.id !== id)
}

const finite = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null
function setStamina(game: string, field: 'regenMinutes' | 'cap', value: unknown) {
  settings.stamina = {
    ...settings.stamina,
    [game]: { ...settings.stamina[game], [field]: finite(value) },
  }
}
function setDuration(queueId: string, value: unknown) {
  const minutes = finite(value)
  const next = { ...settings.durations }
  if (minutes === null) delete next[queueId]
  else next[queueId] = Math.round(minutes)
  settings.durations = next
}

const applyOpen = ref(false)
const applying = ref(false)

/**
 * 由插件后端整批写入：后端在一个配置事务里先核对每条定时的原始值还是草稿基于的那个，
 * 任一条在别处改过就整批不写（409 stale）；宿主拒绝（如队列正在运行被锁）也整批回滚。
 */
async function apply() {
  const pending = changes.value.filter(change => change.rawTime !== null)
  if (pending.length === 0) return
  applying.value = true
  try {
    const out = await props.panel.request<{ written?: number }>('POST', '/apply', {
      changes: pending.map(change => ({
        queueId: change.slot.queueId,
        timeSetId: change.slot.timeSetId,
        baseRaw: change.slot.rawTime,
        minute: change.slot.minute,
      })),
    })
    const detail = (out.data as { detail?: { code?: string } } | undefined)?.detail
    if (out.ok) {
      const next = { ...drafts.value }
      pending.forEach(change => delete next[change.slot.key])
      drafts.value = next
      props.panel.notify('success', t('planApplyDone', { count: out.data.written ?? pending.length }))
      applyOpen.value = false
    } else if (out.status === 409 && detail?.code === 'stale') {
      props.panel.notify('error', t('planApplyStale'))
      applyOpen.value = false
    } else {
      props.panel.notify(
        'error',
        t('planApplyFailed', { errors: errorText(out.data, `HTTP ${out.status}`) })
      )
    }
  } finally {
    applying.value = false
    await load()
  }
}
</script>
