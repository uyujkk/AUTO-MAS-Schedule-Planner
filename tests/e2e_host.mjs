// 端到端：隔离的宿主源码后端（全新数据目录）+ 宿主前端开发服务器 + 浏览器。
// 把本插件放进数据目录的 plugins/ 启用，建测试队列，在「工具 → 定时规划」里拖动、自动排、
// 设忙碌时段、应用，再从宿主接口读回核对；再验证别处改过时整批拒绝、设置跨刷新保留。
// 没装专项插件也没有运行记录，托管类型与耗时样本在浏览器里补进 /overview 的返回。
//
// 用法（宿主 frontend/node_modules 需已装好；playwright 取自宿主依赖）：
//   $env:MAS_HOST = '<AUTO-MAS 源码目录>'
//   $env:MAS_PYTHON = '<宿主 .venv 的 python.exe>'
//   $env:MAS_EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
//   node tests/e2e_host.mjs
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const host = path.resolve(process.env.MAS_HOST ?? '../AUTO-MAS')
const repo = path.resolve(import.meta.dirname, '..')
const { chromium } = await import(
  pathToFileURL(path.join(host, 'frontend', 'node_modules', 'playwright', 'index.mjs')).href
)
const work = path.join(repo, '.dev')
await fs.mkdir(work, { recursive: true })
const temp = await fs.mkdtemp(path.join(work, 'e2e-run-'))
const shots = path.join(work, 'e2e-shots')
await fs.mkdir(shots, { recursive: true })

// 只放源码包需要的文件，不把 frontend/node_modules 带进去。
const pluginDir = path.join(temp, 'plugins', 'AUTO-MAS-Schedule-Planner')
for (const item of ['pyproject.toml', 'README.md', 'LICENSE', 'src']) {
  await fs.cp(path.join(repo, item), path.join(pluginDir, item), { recursive: true })
}

const ALL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const WEEKDAYS = ALL.slice(0, 5)
const offset = (() => {
  const minutes = -new Date(2000, 0, 1).getTimezoneOffset()
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
})()
const raw = hhmm => `2000-01-01T${hhmm}:00${offset}`

const backendPort = 36192
const port = 5198
const origin = 'http://127.0.0.1:' + port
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
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
    },
  }
)
let logs = ''
child.stdout.on('data', chunk => (logs += chunk))
child.stderr.on('data', chunk => (logs += chunk))

const fe = path.join(host, 'frontend')
const vite = spawn(path.join(fe, 'node_modules', '.bin', 'vp.cmd'), ['dev', '--port', String(port), '--strictPort'], {
  cwd: fe,
  windowsHide: true,
  shell: true,
  env: { ...process.env, AUTO_MAS_HTTP_PORT: String(backendPort) },
})
vite.stdout.on('data', () => {})
vite.stderr.on('data', () => {})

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

const QUEUES = [
  { name: '方舟日常', type: 'MaaConfig', median: 50, longest: 75, times: [['08:00', ALL], ['20:00', ALL]] },
  { name: '星铁日常', type: 'SrcConfig', median: 40, longest: 55, times: [['08:30', ALL]] },
  { name: '原神日常', type: 'BetterGIConfig', median: 35, longest: 40, times: [['19:00', WEEKDAYS], ['10:00', ['Saturday', 'Sunday']]] },
]

let browser
let page
const pageErrors = []
try {
  let ready = false
  for (let n = 0; n < 400 && child.exitCode === null; n++) {
    try {
      const health = await fetch(backendUrl + '/api/core/health', { signal: AbortSignal.timeout(1000) })
      if (health.ok && (await health.json()).backgroundStatus === 'ready') {
        ready = true
        break
      }
    } catch {}
    await delay(500)
  }
  if (!ready) throw new Error('isolated backend not ready')
  for (let n = 0; n < 120; n++) {
    try {
      if ((await fetch(origin, { signal: AbortSignal.timeout(1000) })).ok) break
    } catch {}
    await delay(500)
  }

  // 启用插件：经配置触发器开闸，等后台任务结束。
  const registry = await post('/api/plugin_registry/get', {})
  const record = Object.values(registry.data ?? {}).find(doc => doc.info?.plugin_name === 'schedule_planner')
  check('宿主发现本地源码插件', Boolean(record), record ? record.info.state : JSON.stringify(registry).slice(0, 300))
  if (!record) throw new Error('plugin not discovered')
  if (record.info.state !== 'enabled') {
    const accepted = await post('/api/config/triggers/write', {
      configUid: record.uid,
      group: 'info',
      field: 'enable',
      value: true,
    })
    if (!accepted.data) throw new Error('enable rejected ' + JSON.stringify(accepted))
    let state = ''
    for (let n = 0; n < 240; n++) {
      const result = await post('/api/config/triggers/result', { taskId: accepted.data })
      state = result.data?.state ?? ''
      if (!['pending', 'running'].includes(state)) {
        if (state !== 'succeeded') console.log('enable result', JSON.stringify(result))
        break
      }
      await delay(500)
    }
    check('启用插件', state === 'succeeded', state)
  }
  const enabled = await post('/api/plugin_registry/get', { recordId: record.uid })
  const doc = enabled.data?.[record.uid]
  check(
    '工具页面板已挂载',
    doc?.frontend?.bindings?.some(binding => binding.surface === 'tools') &&
      (doc.frontend.diagnostics ?? []).length === 0,
    JSON.stringify(doc?.frontend?.diagnostics ?? null)
  )

  const messages = await (await fetch(backendUrl + '/api/i18n/messages?locale=zh-CN')).json()
  const ours = messages?.data?.messages?.plugins?.schedule_planner?.panel
  check('宿主词表含本插件词条', Boolean(ours?.gameArknights), JSON.stringify(Object.keys(messages?.data?.messages?.plugins ?? {})))

  const ids = {}
  for (const queue of QUEUES) {
    const added = await post('/api/queue/add')
    const queueId = added.queueId
    ids[queue.name] = { queueId, sets: [] }
    const upd = await post('/api/queue/update', { queueId, data: { Info: { Name: queue.name, TimeEnabled: true } } })
    if (upd.code !== 200) throw new Error('queue update ' + JSON.stringify(upd))
    for (const [time, days] of queue.times) {
      const set = await post('/api/queue/time/add', { queueId })
      const res = await post('/api/queue/time/update', {
        queueId,
        timeSetId: set.timeSetId,
        data: { Info: { Time: raw(time), Days: days, Enabled: true } },
      })
      if (res.code !== 200) throw new Error('time update ' + JSON.stringify(res))
      ids[queue.name].sets.push(set.timeSetId)
    }
  }
  check('建好 3 个测试队列、5 个定时', true)
  const readTime = async (name, index) => {
    const out = await post('/api/queue/time/get', { queueId: ids[name].queueId, timeSetId: ids[name].sets[index] })
    return String(Object.values(out.data ?? {})[0]?.Info?.Time ?? '')
  }

  browser = await chromium.launch({ executablePath: process.env.MAS_EDGE, headless: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'zh-CN' })
  page = await context.newPage()
  page.on('console', m => {
    // 409 是预期的拒绝写入，浏览器会把它记成资源加载错误，不算脚本错误。
    if (m.type() === 'error' && !/status of 409/.test(m.text())) pageErrors.push('console: ' + m.text())
  })
  page.on('pageerror', error => pageErrors.push(error.message))
  const applyResponses = []
  page.on('response', async r => {
    if (r.url().endsWith('/schedule_planner/apply')) applyResponses.push(`${r.status()} ${await r.text().catch(() => '')}`)
  })
  await page.addInitScript(() => {
    window.appEnvironment = 'development'
    window.__AUTO_MAS_BROWSER_DEV_MODE__ = true
  })

  let overviewHits = 0
  await page.route('**/schedule_planner/overview', async route => {
    overviewHits++
    const res = await route.fetch()
    const body = await res.json()
    for (const q of body.queues ?? []) {
      const spec = QUEUES.find(item => item.name === q.name)
      if (!spec) continue
      q.estimatedSeconds = spec.median * 60
      q.longestSeconds = spec.longest * 60
      q.estimateSamples = 9
      q.items = [{ queueItemId: 'mock', scriptId: null, name: spec.name, days: ALL, scriptType: spec.type }]
    }
    await route.fulfill({ response: res, json: body })
  })

  await page.goto(origin + '/#/tools')
  const tab = page.locator('.ant-tabs-tab', { hasText: /定时规划|schedule_planner/ })
  await tab.waitFor({ timeout: 30000 })
  await tab.click()
  await page.locator('.plan-lanes').waitFor({ timeout: 20000 })
  check('工具页打开定时规划并读到数据', overviewHits > 0)
  await page.locator('.plan-toolbar .ant-segmented-item').first().click()
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(shots, '1-initial.png'), fullPage: true })
  const lanes = await page.locator('.lane').count()
  const blocks = await page.locator('.plan-block').count()
  check('周一 3 条队列、4 个块', lanes === 3 && blocks === 4, `lanes=${lanes} blocks=${blocks}`)
  check('08:00 方舟与 08:30 星铁标出重叠', (await page.getByText('与 星铁日常 重叠').count()) > 0)
  const ark = page.locator('.plan-table tbody tr', { hasText: '方舟日常' })
  const arkText = (await ark.textContent())?.replace(/\s+/g, ' ')
  check('体力表：明日方舟上限 210、21 小时回满', (await ark.locator('input').nth(1).inputValue()) === '210' && /21 时 0 分/.test(arkText ?? ''), arkText)

  await page.getByRole('button', { name: '+ 工作日晚上' }).click()
  await page.waitForTimeout(400)
  check('工作日晚上 20:00 方舟和 19:00 原神标出忙碌', (await page.getByText('在忙碌时段内，可能顶号').count()) === 2)
  await page.getByText('规划设置已保存').waitFor({ timeout: 5000 }).then(
    () => check('忙碌时段保存到插件设置', true),
    () => check('忙碌时段保存到插件设置', false)
  )

  const starLane = page.locator('.lane', { hasText: '星铁日常' })
  const starBlock = starLane.locator('.plan-block')
  const track = await starLane.locator('.lane-track').boundingBox()
  const box = await starBlock.boundingBox()
  const perHour = track.width / 24
  await page.mouse.move(box.x + 8, box.y + box.height / 2)
  await page.mouse.down()
  for (let step = 1; step <= 10; step++) await page.mouse.move(box.x + 8 + (perHour * step) / 10, box.y + box.height / 2)
  await page.mouse.up()
  await page.waitForTimeout(300)
  const dragged = (await starBlock.locator('.block-time').textContent())?.trim()
  check('拖动后星铁改到 09:30 左右', /^09:(2|3|4)/.test(dragged ?? ''), dragged)
  await starBlock.focus()
  await page.keyboard.press('ArrowRight')
  const nudged = (await starBlock.locator('.block-time').textContent())?.trim()
  check('→ 键后移 5 分钟', nudged !== dragged, `${dragged} → ${nudged}`)

  await page.getByRole('button', { name: /自动排/ }).click()
  await page.getByRole('button', { name: '排这一天' }).click()
  await page.waitForTimeout(500)
  const afterAuto = await page.locator('.plan-row').evaluateAll(items =>
    items.map(li => ((li.querySelector('input')?.value ?? '') + li.textContent).replace(/\s+/g, ' ').trim())
  )
  console.log(afterAuto.join('\n'))
  check(
    '自动排后周一没有忙碌和重叠',
    (await page.getByText('在忙碌时段内，可能顶号').count()) === 0 && (await page.locator('.plan-list').getByText(/重叠/).count()) === 0
  )
  await page.screenshot({ path: path.join(shots, '2-auto.png'), fullPage: true })

  await page.getByRole('button', { name: /应用改动/ }).click()
  await page.locator('.change-list').waitFor()
  await page.screenshot({ path: path.join(shots, '3-apply.png') })
  await page.getByRole('button', { name: /^写 ?入$/ }).click()
  await page.getByText(/已写入 \d+ 个定时/).waitFor({ timeout: 10000 })
  const shown = afterAuto.map(line => line.match(/^(\d\d:\d\d)–\d\d:\d\d.*?(方舟日常|星铁日常|原神日常)/)).filter(Boolean)
  const stored = []
  for (const queue of QUEUES) {
    for (let i = 0; i < queue.times.length; i++) stored.push({ name: queue.name, raw: await readTime(queue.name, i) })
  }
  const clock = value => {
    const d = new Date(Date.parse(value))
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  check(
    '宿主读回的时刻与自动排一致',
    shown.every(([, time, name]) => stored.some(s => s.name === name && clock(s.raw) === time)),
    stored.map(s => `${s.name} ${s.raw}`).join(' | ')
  )
  check('写回保留日期', stored.every(s => s.raw.startsWith('2000-01-01')), '')
  check('应用后草稿清空', (await page.locator('.plan-ghost').count()) === 0)

  const arkBlock = page.locator('.lane', { hasText: '方舟日常' }).locator('.plan-block').first()
  await arkBlock.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await post('/api/queue/time/update', {
    queueId: ids['方舟日常'].queueId,
    timeSetId: ids['方舟日常'].sets[0],
    data: { Info: { Time: raw('06:15') } },
  })
  const otherBefore = await readTime('星铁日常', 0)
  // 再改一条没被别处动过的，验证整批不写
  const starBlock2 = page.locator('.lane', { hasText: '星铁日常' }).locator('.plan-block')
  await starBlock2.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('button', { name: /应用改动/ }).click()
  await page.getByRole('button', { name: /^写 ?入$/ }).click()
  await page.getByText(/已重新读取，请检查后再应用/).waitFor({ timeout: 10000 }).then(
    () => check('定时在别处改过时提示并拒绝', true),
    () => check('定时在别处改过时提示并拒绝', false, applyResponses.at(-1))
  )
  check('别处的修改没被覆盖（仍是 06:15）', Date.parse(await readTime('方舟日常', 0)) === Date.parse(raw('06:15')))
  check('同批其他定时也没写', (await readTime('星铁日常', 0)) === otherBefore)
  await page.keyboard.press('Escape')

  await page.reload()
  await page.locator('.ant-tabs-tab', { hasText: /定时规划|schedule_planner/ }).click()
  await page.locator('.plan-lanes').waitFor({ timeout: 20000 })
  check('刷新后忙碌时段仍在（存在插件设置里）', (await page.locator('.busy-row').count()) === 1)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(shots, '4-mobile.png'), fullPage: true })
  const unresolved = await page.getByText(/(^|\s)panel\.[a-zA-Z]/).count()
  check('没有裸词条键', unresolved === 0, String(unresolved))
  check('页面无脚本错误', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '))
  await context.close()
} catch (error) {
  console.error(error)
  console.error(JSON.stringify({ pageErrors: pageErrors.slice(0, 8) }))
  await page?.screenshot({ path: path.join(shots, 'error.png') }).catch(() => {})
  console.error(String(logs).replace(/\x1b\[[0-9;]*m/g, '').slice(-5000))
  process.exitCode = 1
} finally {
  await browser?.close()
  spawn('taskkill', ['/PID', String(vite.pid), '/T', '/F'], { windowsHide: true })
  if (child.exitCode === null) {
    await fetch(backendUrl + '/api/core/close', { method: 'POST', signal: AbortSignal.timeout(2000) }).catch(() => {})
    for (let n = 0; n < 30 && child.exitCode === null; n++) await delay(200)
    if (child.exitCode === null) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
  }
  const failed = results.filter(r => !r.ok).length
  console.log(`\n${results.length - failed}/${results.length} passed; screenshots in ${shots}; data dir ${temp}`)
}
