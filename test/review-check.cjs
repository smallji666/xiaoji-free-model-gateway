#!/usr/bin/env node
/*
 * 拉黑自动复审回归 —— 防止「HTTP 200 就当恢复」把收费/下架模型放回来。
 *
 * 背景：server.mjs 的 reviewBlocked() 每天对被拉黑的模型发一条最小请求实测。
 * 原实现只判状态码：up.statusCode < 400 就直接 kind='ok' -> 解除拉黑 + 清扫描隔离
 * -> 下一轮池同步放回 auto 池。但主链早就知道「200 不等于答出来了」
 * （200+{error}、200+空 body、200+空 choices+finish_reason=stop），那套判据
 * chatBodyProblem() 在复审路径一次都没被调用 —— 于是一个因「已转收费」被拉黑的模型，
 * 只要上游回 200 包错误体，就会自己把自己放回来，还会让防扣费成绩单的数字变小。
 *
 * 这个套件先证明当前代码是红的，再作为长期回归守着「先有正文证据才解禁」。
 * 顺带守两条边界：确实恢复的模型仍要能解禁（防止改成「一律不解禁」的假闸门），
 * 以及用户已停用的供应商不该继续拿它的 Key 发复审请求。
 *
 * 沙箱：test/sb-review，端口 8834（网关）/ 8835（假上游），零 Key、零外网。
 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { resetSandboxDir, stableConfigView } = require('./sb-util.cjs')

const ROOT = (() => { const _fs = require('fs'), _p = require('path'); let d = _p.dirname(__dirname); for (let i = 0; i < 6; i++) { if (_fs.existsSync(_p.join(d, 'server.mjs'))) return d; d = _p.dirname(d) } return _p.join(__dirname, '..') })()
const NODE = process.execPath
const GW_PORT = 8834
const UP_PORT = 8835
const KEY = 'freegw-review-test-key-0000000000000'
const REAL_CONFIG = path.join(ROOT, 'config.json')
const PAID = 'still-paid'       // 200 + {error} —— 必须继续拉黑
const FREE = 'free-again'       // 200 + 正常回答 —— 应当解禁
const DISABLED = 'disabled-paid' // 已停用供应商的模型 —— 不该发复审请求

let pass = 0, fail = 0
const chk = (label, cond, extra) => { if (cond) { pass++; console.log('  PASS  ' + label) } else { fail++; console.log('  FAIL  ' + label + (extra ? ' -> ' + extra : '')) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitPort = async (port, timeout = 10000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    try { await fetch(`http://127.0.0.1:${port}/healthz`); return true } catch { await sleep(150) }
  }
  return false
}

// 假上游：只有两类响应 —— 200+错误体 与 200+正常回答。
// 刻意都用 200：这正是要复现的场景，状态码本身提供不了任何证据。
const hits = { paid: 0, free: 0, disabled: 0 }
function startFakeUpstream() {
  const handler = (req, res) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => {
      if (/\/models/.test(req.url)) {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({ object: 'list', data: [
          { id: PAID, pricing: { prompt: '0', completion: '0' } },
          { id: FREE, pricing: { prompt: '0', completion: '0' } },
        ] }))
      }
      let model = ''
      try { model = JSON.parse(body).model || '' } catch {}
      if (model === PAID) hits.paid++
      if (model === FREE) hits.free++
      if (model === DISABLED) hits.disabled++
      res.writeHead(200, { 'content-type': 'application/json' })
      if (model === PAID) {
        // 上游自己的 plan 限制写在正文里；HTTP 仍然是 200。
        res.end(JSON.stringify({ error: { message: 'This model is not available on your current plan', type: 'billing' } }))
      } else {
        res.end(JSON.stringify({
          id: 'c1', object: 'chat.completion', model: model || FREE,
          choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }))
      }
    })
  }
  return new Promise((resolve, reject) => {
    const s = http.createServer(handler)
    s.on('error', reject)
    s.listen(UP_PORT, '127.0.0.1', () => resolve(s))
  })
}

function makeSandbox() {
  const dir = path.join(__dirname, 'sb-review')
  resetSandboxDir(dir)
  fs.copyFileSync(path.join(ROOT, 'server.mjs'), path.join(dir, 'server.mjs'))
  // 与 gate-check 同理：不让启动时的上游白名单同步覆盖测试构造的名单。
  fs.writeFileSync(path.join(dir, '.sandbox'), '')
  fs.writeFileSync(path.join(dir, 'free_whitelist.json'), JSON.stringify({
    fetched_at: new Date().toISOString(),
    list_date: new Date().toISOString().slice(0, 10),
    hosts: { '127.0.0.1': { source: 'sandbox', models: [PAID, FREE] } },
  }))
  const old = new Date(Date.now() - 2 * 86400000).toISOString() // 超过 REVIEW_DAYS
  const base = {
    base_url: `http://127.0.0.1:${UP_PORT}/v1`,
    keys: ['sk-review-000'], api_key: 'sk-review-000',
    needs_proxy: false, ok: 3, err: 2, cooldownUntil: 0,
    lastSweepAt: old, disabledModels: {},
  }
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    port: GW_PORT, proxy: '', gatewayKey: KEY,
    providers: [
      { ...base, id: 'aaaa1111-2222-3333-4444-555555555555', name: 'reviewfake', label: 'reviewfake',
        model: PAID, models: [PAID, FREE], enabled: true,
        blocked: { [PAID]: { at: old, reason: '已转收费' }, [FREE]: { at: old, reason: '已下架' } },
        quarantine: { [PAID]: { at: old, reason: 'scan' }, [FREE]: { at: old, reason: 'scan' } } },
      { ...base, id: 'bbbb1111-2222-3333-4444-555555555555', name: 'disabledfake', label: 'disabledfake',
        keys: ['sk-review-001'], api_key: 'sk-review-001',
        model: DISABLED, models: [DISABLED], enabled: false,
        blocked: { [DISABLED]: { at: old, reason: '已下架' } } },
    ],
  }, null, 2))
  return dir
}

;(async () => {
  const realBefore = stableConfigView(REAL_CONFIG)
  const up = await startFakeUpstream()
  const dir = makeSandbox()
  const gw = spawn(NODE, ['server.mjs'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] })
  gw.stdout.on('data', () => {}); gw.stderr.on('data', () => {})
  if (!await waitPort(GW_PORT)) { console.log('沙箱网关未能启动，测试中止'); process.exit(1) }
  await sleep(600)

  const hdr = { authorization: 'Bearer ' + KEY }
  const state = async () => (await (await fetch(`http://127.0.0.1:${GW_PORT}/api/state`, { headers: hdr })).json())
  const find = (s, name) => (s.providers || []).find((p) => p.name === name)
  const s0 = await state()
  const p0 = find(s0, 'reviewfake')
  chk('前置：两个模型都在拉黑名单里',
    !!(p0 && p0.blocked && p0.blocked[PAID] && p0.blocked[FREE]),
    JSON.stringify(p0 && p0.blocked))

  // /api/catalog?refresh=1 是异步触发，不能靠它返回判复审完成。
  await fetch(`http://127.0.0.1:${GW_PORT}/api/catalog?refresh=1`, { headers: hdr })
  for (let i = 0; i < 80 && !(hits.paid && hits.free && hits.disabled); i++) await sleep(150)
  await sleep(400) // 等 saveConfig 落盘

  chk('复审确实发出了最小请求（两个已启用厂商的模型）',
    hits.paid >= 1 && hits.free >= 1, JSON.stringify(hits))

  const s1 = await state()
  const p1 = find(s1, 'reviewfake')
  const blocked = (p1 && p1.blocked) || {}
  const quarantine = (p1 && p1.quarantine) || {}
  const ml1 = (await (await fetch(`http://127.0.0.1:${GW_PORT}/v1/models`, { headers: hdr })).json()).data.map((x) => x.id)

  // 关键反断言：200 + {error} 不得被当作"已恢复免费"。
  chk('HTTP 200 + 错误体：必须继续拉黑', !!blocked[PAID], JSON.stringify(blocked[PAID]))
  // ⚠ 这里刻意**不**断言"扫描隔离必须保留"：quarantine 由 scanProvider 按免费池口径独立维护，
  //   沙箱白名单把 PAID 列为免费，扫描清掉隔离是它自己的正确行为。真正挡住扣费的是 blocked，
  //   所以断言用户可感知的后果 —— 它不能出现在可用模型列表里。
  chk('HTTP 200 + 错误体：仍不得进入 /v1/models 可用池', !ml1.includes(`reviewfake/${PAID}`), ml1.join(','))
  chk('HTTP 200 + 错误体：复审原因要留诊断，不能悄悄沿用旧理由',
    !!blocked[PAID] && blocked[PAID].reason !== '已转收费', String(blocked[PAID] && blocked[PAID].reason))

  // 反向保护：真恢复的还要能解禁，否则"一律不解禁"也是假闸门。
  chk('HTTP 200 + 正常回答：应当自动解除拉黑', !blocked[FREE], JSON.stringify(blocked[FREE]))
  chk('HTTP 200 + 正常回答：解禁时清掉扫描隔离', !quarantine[FREE], JSON.stringify(quarantine[FREE]))
  chk('HTTP 200 + 正常回答：真的回到 /v1/models 可用池', ml1.includes(`reviewfake/${FREE}`), ml1.join(','))

  chk('用户已停用的供应商不发出复审请求', hits.disabled === 0, JSON.stringify(hits))

  gw.kill('SIGTERM')
  await new Promise((r) => gw.once('exit', r))
  up.close()
  await sleep(200)
  const realAfter = stableConfigView(REAL_CONFIG)
  chk('生产 config.json 未被触碰', realBefore === realAfter)

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.error('测试异常:', e.message); process.exit(1) })
