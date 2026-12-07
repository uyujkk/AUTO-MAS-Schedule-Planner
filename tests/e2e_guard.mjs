// 端到端（只跑后端）：宿主到点派发前询问本插件，忙碌时段里不自动启动。
// 隔离的宿主源码后端（全新数据目录）打开定时器，启用本插件，把「现在」设成忙碌时段并勾选
// 「到点时不自动启动」，建一个循环队列和一个定在当前分钟的定时队列，从宿主日志和队列数据核对
// 两者都被拦下；再关掉开关，等循环到下一次询问时放行。队列里没有脚本，放行后只会提交一个空任务。
//
// 需要宿主带派发前检查（AUTO-MAS-Project/AUTO-MAS#2458）。用法：
//   $env:MAS_HOST = '<AUTO-MAS 源码目录>'
//   $env:MAS_PYTHON = '<宿主 .venv 的 python.exe>'
//   $env:AUTO_MAS_UV_EXE = '<uv.exe>'  # 不在 PATH 里时
//   node tests/e2e_guard.mjs
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const host = path.resolve(process.env.MAS_HOST ?? '../AUTO-MAS')
const repo = path.resolve(import.meta.dirname, '..')
const work = path.join(repo, '.dev')
await fs.mkdir(work, { recursive: true })
const temp = await fs.mkdtemp(path.join(work, 'e2e-guard-'))
const pluginDir = path.join(temp, 'plugins', 'AUTO-MAS-Schedule-Planner')
for (const item of ['pyproject.toml', 'README.md', 'LICENSE', 'src']) {
  await fs.cp(path.join(repo, item), path.join(pluginDir, item), { recursive: true })
}

const ALL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const pad = n => String(n).padStart(2, '0')
const offset = (() => {
  const minutes = -new Date().getTimezoneOffset()
  const abs = Math.abs(minutes)
  return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
})()

const backendPort = 36193
const backendUrl = 'http://127.0.0.1:' + backendPort
const child = spawn(
  process.env.MAS_PYTHON,
  ['-c', 'import os, runpy; runpy.run_path(os.environ["MAS_MAIN"], run_name="__main__")'],
  {
    cwd: temp,
    windowsHide: true,
    env: {
      ...process.env,
      MAS_MAIN: path.join(host, 'main.py'),
      AUTO_MAS_E2E: '1',
      AUTO_MAS_ENV: 'development',
      AUTO_MAS_SUPERVISED: '1',
      AUTO_MAS_SUPERVISED_PORT: String(backendPort),
      AUTO_MAS_DEV_PLUGINS: 'schedule_planner',
      // 源码后端默认不跑定时 / 循环；这里要验证的正是它们。
      AUTO_MAS_DEVELOPER_AUTOMATION: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
    },
  }
)
let logs = ''
child.stdout.on('data', chunk => (logs += chunk))
child.stderr.on('data', chunk => (logs += chunk))
const plain = () => logs.replace(/\x1b\[[0-9;]*m/g, '')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`)
}
const post = async (url, body) => {
  const res = await fetch(backendUrl + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  })
  return res.json()
}
const waitFor = async (test, seconds) => {
  for (let n = 0; n < seconds * 2; n++) {
    if (await test()) return true
    await delay(500)
  }
  return false
}
const queueData = async queueId =>
  Object.values((await post('/api/queue/get', { queueId })).data ?? {})[0] ?? {}

try {
  const ready = await waitFor(async () => {
    try {
      const health = await fetch(backendUrl + '/api/core/health', { signal: AbortSignal.timeout(1000) })
      return health.ok && (await health.json()).backgroundStatus === 'ready'
    } catch {
      return false
    }
  }, 200)
  if (!ready) throw new Error('isolated backend not ready')

  const registry = await post('/api/plugin_registry/get', {})
  const record = Object.values(registry.data ?? {}).find(doc => doc.info?.plugin_name === 'schedule_planner')
  if (!record) throw new Error('plugin not discovered')
  if (record.info.state !== 'enabled') {
    const accepted = await post('/api/config/triggers/write', {
      configUid: record.uid,
      group: 'info',
      field: 'enable',
      value: true,
    })
    let state = ''
    await waitFor(async () => {
      state = (await post('/api/config/triggers/result', { taskId: accepted.data })).data?.state ?? ''
      return !['pending', 'running'].includes(state)
    }, 120)
    check('启用插件', state === 'succeeded', state)
  }

  // 现在前后各一小时都算忙碌，每天都有。
  const now = new Date()
  const minute = now.getHours() * 60 + now.getMinutes()
  const busy = { id: 'now', label: '测试', days: ALL, from: (minute + 1380) % 1440, to: (minute + 60) % 1440 }
  const saved = await post('/api/plugin/schedule_planner/state', { busy: [busy], blockDuringBusy: true })
  check('保存忙碌时段并打开开关', saved.blockDuringBusy === true, JSON.stringify(saved).slice(0, 200))

  const cycle = (await post('/api/queue/add')).queueId
  await post('/api/queue/update', { queueId: cycle, data: { Info: { Name: '循环测试', CycleEnabled: true } } })
  const timed = (await post('/api/queue/add')).queueId
  await post('/api/queue/update', { queueId: timed, data: { Info: { Name: '定时测试', TimeEnabled: true } } })
  const set = await post('/api/queue/time/add', { queueId: timed })
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`
  await post('/api/queue/time/update', {
    queueId: timed,
    timeSetId: set.timeSetId,
    data: { Info: { Time: `2000-01-01T${clock}:00${offset}`, Days: ALL, Enabled: true } },
  })

  const cycleHeld = await waitFor(() => plain().includes(`循环到期未启动：schedule_planner 判定「忙碌时段 测试`), 15)
  check('循环到期被插件拦下（宿主日志）', cycleHeld)
  const timedHeld = await waitFor(() => /定时 \S+ \d\d:\d\d 未启动：schedule_planner 判定「忙碌时段 测试/.test(plain()), 75)
  check('定时到点被插件拦下（宿主日志）', timedHeld)
  check('插件日志写明不自动启动', plain().includes('不自动启动队列'))
  check('循环队列的上次触发时间没变', !(await queueData(cycle)).Cycle?.LastRunAt)
  const blockedOnce = (plain().match(/定时 \S+ \d\d:\d\d 未启动/g) ?? []).length
  await delay(3000)
  check('同一班定时只问一次', (plain().match(/定时 \S+ \d\d:\d\d 未启动/g) ?? []).length === blockedOnce)

  await post('/api/plugin/schedule_planner/state', { busy: [busy], blockDuringBusy: false })
  // 被拦下的循环每分钟再问一次；关掉开关后下一次就放行，宿主记下这次循环提交。
  const released = await waitFor(async () => Boolean((await queueData(cycle)).Cycle?.LastRunAt), 75)
  check('关掉开关后循环下一次询问即放行', released)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  if (results.some(r => !r.ok) || process.exitCode) {
    console.error(plain().split('\n').filter(line => /派发前|定时|循环|定时规划|Error|错误/.test(line)).slice(-40).join('\n'))
  }
  if (child.exitCode === null) {
    await fetch(backendUrl + '/api/core/close', { method: 'POST', signal: AbortSignal.timeout(2000) }).catch(() => {})
    for (let n = 0; n < 30 && child.exitCode === null; n++) await delay(200)
    if (child.exitCode === null) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed; data dir ${temp}`)
  if (failed) process.exitCode = 1
}
