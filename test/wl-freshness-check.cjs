// wl-freshness-check.cjs —— "白名单到底变没变"的判据回归（离线，端口 8833）
//
// 为什么必须有这个套件：2026-10-25 把白名单同步间隔从 6 小时提到 30 分钟之后，"变没变"的判据
// 成了整个实时机制的地基。判错两个方向都会出事，而且**都不会报错**：
//   · 把"没变"判成"变了" -> 每 30 分钟重建一次 hosts，并连带触发目录扫描(见同步末尾) ——
//     实时机制反而变成"每半小时把已接入的厂商全打一遍"；
//   · 把"变了"判成"没变" -> 名单**永远不再更新**。这比"不实时"严重得多，而且表面上一切正常。
//
// 三条判据都要锁住：
//   ① 上游回 304                        -> 没变
//   ② 上游回 200 但正文指纹与上轮相同    -> 没变（OpenRouter 的真实情形，见下方说明）
//   ③ 正文真的变了                      -> 必须重建（反断言，防止短路写成"永远短路"）
//
// ⚠ 为什么②必须存在（实测 2026-10-25）：OpenRouter 的 /api/v1/models 是 791KB，
//   `Cache-Control: max-age=120` —— CDN 每 2 分钟回源刷新一次，于是 `Last-Modified` 大约每
//   2~4 分钟就变一次。30 分钟后带着 If-Modified-Since 去问，**几乎必然拿到 200**。
//   只认 304 的话，每一轮都会被判成"源变了"。所以判据是"304 **或** 正文指纹相同"。
//
// ⚠ 全程离线：三个真实源被桩掉，桩的行为由环境变量控制，不碰网络。
const cp = require('child_process')
const fs = require('fs')
const path = require('path')

const NODE = process.execPath
const SB = path.join(__dirname, 'sb-wlfresh')
const PORT = 8833
const WL = path.join(SB, 'free_whitelist.json')
const ROOT = (() => {
  let d = path.dirname(__dirname)
  for (let i = 0; i < 6; i++) { if (fs.existsSync(path.join(d, 'server.mjs'))) return d; d = path.dirname(d) }
  return path.join(__dirname, '..')
})()

let pass = 0, fail = 0
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  PASS  ' + m) }
  else { fail++; console.log('  FAIL  ' + m + (extra ? '\n    ↳ ' + String(extra).replace(/\s+/g, ' ').slice(0, 400) : '')) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 沙箱清理：逐文件 unlink + 逐目录 rmdir（本机 safe-delete 守卫不允许 rm -rf）
function cleanSandbox() {
  if (!fs.existsSync(SB)) return
  const files = [], dirs = []
  ;(function walk(d) {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f)
      let st
      try { st = fs.statSync(fp) } catch { continue }
      if (st.isDirectory()) { walk(fp); dirs.push(fp) } else files.push(fp)
    }
  })(SB)
  for (const f of files) { try { fs.unlinkSync(f) } catch {} }
  dirs.sort((a, b) => b.length - a.length)
  for (const d of dirs) { try { fs.rmdirSync(d) } catch {} }
  try { fs.rmdirSync(SB) } catch {}
}

// 把三个真实源换成确定性桩。锚点选 freellm 那行注释 —— 它在 WHITELIST_SOURCES 数组**之后**，
// 所以补丁能引用到 WHITELIST_SOURCES 与 textHash。
function patchServer(src) {
  const anchor = '// freellm.net 的清单仓库(开源, 每日自动刷新)'
  if (!src.includes(anchor)) throw new Error('锚点丢失，无法打补丁（server.mjs 结构变了？）')
  const patch = `
// [E2E 补丁] 真实源 -> 确定性桩, 行为由 FAKE_VER / FAKE_MODE 控制, 不碰网络。
// discovery 一律置 false: 否则桩贡献的 host 会被判 provisional 而进候选区, 测不到 hosts。
for (const s of WHITELIST_SOURCES) {
  s.discovery = false
  s.fetch = async () => {
    const ver = process.env.FAKE_VER || 'v1'
    const mode = process.env.FAKE_MODE || 'ok'
    if (mode === '304') return { notModified: true, cond: { etag: 'e-' + ver } }
    const stubHosts = { ['fake-' + s.id + '.example.com']: { source: 'F' + ver, models: ['m1'] } }
    // [E2E 补丁] 让桩源**也认领** NVIDIA, 并写回 freellm 给过的 3 个坏 id + openFree:true。
    // 这是 force 守卫的反断言前提: 上游不认领时 !hosts[h] 恒为 true, 就算删掉 force
    // 手工名单也会生效, 断言就成了永远不执行的假绿闸门(2026-11-07 publish-rules 的教训)。
    stubHosts['integrate.api.nvidia.com'] = { source: 'F' + ver, openFree: true, models: ['moonshotai/kimi-k2.6', 'z-ai/glm-5.1', 'z-ai/glm-5.2'] }
    const body = JSON.stringify({ ver, hosts: stubHosts })
    return { date: '', live: true, cond: { etag: 'e-' + ver }, hash: textHash(body), hosts: JSON.parse(body).hosts }
  }
}

`
  return src.replace(anchor, patch + anchor)
}

// 起一次网关，等日志命中 waitRe 就收工。每次场景都是"一次完整启动" —— 同步只在启动时跑一次。
function runOnce(env, waitRe, maxMs = 25000) {
  return new Promise((resolve) => {
    const g = cp.spawn(NODE, [path.join(SB, 'server.mjs')], {
      cwd: SB, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, process.env, env),
    })
    let log = ''
    let done = false
    const fin = (why) => {
      if (done) return
      done = true
      // ⚠ 收工必须**跨平台**（2026-12-05 修，CI 全红根因）：原来只有 `taskkill` —— 那是 Windows
      //   专有命令，在 Linux/macOS 上 execSync 直接抛 ENOENT，被 catch 吞掉，网关**根本没退出**。
      //   于是下一个场景的 spawn 撞上 EADDRINUSE（server.on('error') 打一行 [fatal] 后 exit 1），
      //   `waitRe` 永远等不到，25s 超时 → 场景 2~5 全红（实测 21 通过 / 9 失败、耗时 102s）。
      //   而本机 Windows 一直是绿的，所以这个洞躺了很久。顺序：先发信号（POSIX 够用），
      //   Windows 再补硬杀兜底 —— 与 stale-source-check 的收尾写法一致。
      try { g.kill('SIGKILL') } catch {}
      if (process.platform === 'win32') {
        try { cp.execSync('taskkill /PID ' + g.pid + ' /F', { stdio: 'ignore' }) } catch {}
      }
      resolve({ why, log })
    }
    const on = (d) => {
      log += d
      if (waitRe && waitRe.test(log)) setTimeout(() => fin('matched'), 700)
    }
    g.stdout.on('data', on)
    g.stderr.on('data', on)
    setTimeout(() => fin('timeout'), maxMs)
  })
}

function readWl() { return JSON.parse(fs.readFileSync(WL, 'utf8')) }
const fakeHosts = (wl) => Object.entries(wl.hosts || {}).filter(([h]) => h.startsWith('fake-'))

// ── 2026-11-08 NVIDIA 事故回归守卫 ──
// 事故: 上游 freellm 认领了 integrate.api.nvidia.com 却只给 3 个坏 id(1 个 404 账号无权限、
// 2 个 410 已 EOL), 手工订正的 8 个实测 id 因为没写 force 被同步整条跳过 ->
// 全池体检失败 -> accountIssue=no_access -> 整家厂商像"消失"。
// 守卫要点: 桩源会故意把坏 id 写回来, 因此「上游认领」这个前提必须被断言,
// 否则 force 被删时 !hosts[h] 恒真, 断言照样绿 —— 那就是假绿闸门。
const NV_HOST = 'integrate.api.nvidia.com'
const NV_BAD_IDS = ['moonshotai/kimi-k2.6', 'z-ai/glm-5.1', 'z-ai/glm-5.2']
// 不硬编码 8 个 id: 直接读 server.mjs 的 MANUAL_WHITELIST 条目比对。
// 将来名单增删模型时断言自动跟随, 但 force 被删依然会红(落盘会变成上游那 3 个坏 id)。
function srcNvModels() {
  const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8')
  const at = src.indexOf("'" + NV_HOST + "': {")
  if (at < 0) throw new Error('MANUAL_WHITELIST 里找不到 NVIDIA 条目')
  const end = src.indexOf('\n  },', at)
  if (end < 0) throw new Error('NVIDIA 条目结束锚点变了, 守卫需要更新')
  const m = src.slice(at, end).match(/models:\s*\[([\s\S]*?)\]/)
  if (!m) throw new Error('NVIDIA 条目里找不到 models 数组')
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1])
}
function checkNv(label, wl) {
  const ent = (wl.hosts || {})[NV_HOST]
  const want = srcNvModels().slice().sort()
  const srcs = (wl.hostSources || {})[NV_HOST] || []
  ok(srcs.length >= 1,
    label + '｜反断言前提：桩源确实认领了 NVIDIA host（否则删掉 force 也测不出来）',
    JSON.stringify(srcs))
  ok(!!ent && Array.isArray(ent.models), label + '｜NVIDIA host 在重建后的正式名单里', JSON.stringify(ent))
  ok(!!ent && JSON.stringify([...ent.models].sort()) === JSON.stringify(want),
    label + '｜完整重建后仍是手工订正的 ' + want.length + ' 个 id（force 生效，没被上游写回）',
    ent ? JSON.stringify(ent.models) : 'no entry')
  ok(!!ent && ent.openFree === false,
    label + '｜OPEN_FREE_DENY 落盘把 openFree 修成 false（无 pricing 端点不能「可见即免费」）',
    ent && JSON.stringify(ent.openFree))
  ok(!!ent && NV_BAD_IDS.every((b) => !ent.models.includes(b)),
    label + '｜3 个已失效 id（404/410）没有复活',
    ent && JSON.stringify(ent.models))
}

// ── 2026-11-08 官网 Free Endpoint 全池复测 verdict 守卫 ──
// 官网目录 105 卡 / 5 页 / 45 个 Free Endpoint，逐条真请求后的结论（见 docs/free-detection.md）。
// 免费证据看官网标签（不是第三方源有没有背书），但能不能进池还得过「能调通 + 是聊天」。
// 这里把 verdict 钉住：漏收的 2 个不许再被删，挂起 / 非聊天 / 已失效的不许被塞回来 ——
// 后者会让 sweepPool 超时 -> accountIssue=no_access -> 整家厂商被踢出路由。
const NV_MUST = [
  'stepfun-ai/step-5-preview',                 // 3/3 200，中文可答，带 reasoning_content
  'meta/llama-3.2-90b-vision-instruct',       // 2/2 200，1.6~2.4s
]
const NV_MUST_NOT = [
  ...NV_BAD_IDS,                                            // freellm 旧坏 id：404 无权限 / 410 EOL
  'mistralai/mistral-large-4-1t-a52b',                    // ↓ 6 个：30s 并发 / 90s 串行都 0 字节挂起
  'deepseek-ai/deepseek-v4.1-flash',
  'z-ai/glm-5.3-flash',
  'nvidia/ising-calibration-1.5-31b',
  'google/gemma-4-31b-it',
  'openai/gpt-oss-20b',
  'moonshotai/kimi-k3.1-pro',                             // playground 预览，API 未开放
  'nvidia/ising-calibration-1-35b-a3b',                   // 410 EOL
  'nvidia/riva-translate-4b-instruct-v2',                 // 200 但中文提问被直译，不是聊天
  'meta/llama-guard-4-12b',                               // 安全审核分类器
  'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
  'google/diffusiongemma-26b-a4b-it',                     // 200 空正文 + 图像类型
]
function srcKindRules(srcText) {
  const m = srcText.match(/const MODEL_KIND_RULES = \[([\s\S]*?)\n\]/)
  if (!m) throw new Error('server.mjs 里找不到 MODEL_KIND_RULES')
  return eval('[' + m[1].replace(/^\s*\/\/.*$/gm, '') + ']')
}
function nonChatRe(srcText) {
  return new RegExp(srcKindRules(srcText).map(([, re]) => re.source).join('|'), 'i')
}
function checkNvVerdict() {
  const have = srcNvModels()
  ok(NV_MUST.every((x) => have.includes(x)),
    '官网免费 + 真请求 200 的 2 个聊天模型在封闭名单里',
    JSON.stringify(NV_MUST.filter((x) => !have.includes(x))))
  ok(NV_MUST_NOT.every((x) => !have.includes(x)),
    '挂起 / 非聊天 / 已失效 id 一个都不许进封闭名单',
    JSON.stringify(NV_MUST_NOT.filter((x) => have.includes(x))))
  ok(have.length === 10, '反断言前提：名单确实扩容到 10 个（判据不是空集恒真）', String(have.length))

  const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8')
  const re = nonChatRe(src)
  ok(re.test('nvidia/riva-translate-4b-instruct-v2'),
    '翻译端点被 MODEL_KIND_RULES 挡住（HTTP 200 不等于聊天助手）')
  const broken = src.replace(/\s*\['翻译端点', \/translate\|translation\/i\],/, '\n')
  ok(broken !== src && !nonChatRe(broken).test('nvidia/riva-translate-4b-instruct-v2'),
    '⚠ 负向自检：删掉翻译规则后同一 id 必须不再被挡（证明断言真的依赖这条规则）',
    broken === src ? '没匹配到翻译规则，守卫需要更新' : '')
  ok(!re.test('stepfun-ai/step-5-preview') && !re.test('meta/llama-3.2-90b-vision-instruct'),
    '反断言：新增的 2 个聊天模型没被类型闸门误伤')
}

// ── 纯函数回归：从 server.mjs 提取自包含函数直接测（2026-12-15 加）──
// 为什么要测：上游 README 的日期格式改过一次（日期被包进 HTML 注释并换行），旧正则匹配不到 →
// date 变空串 → perSource 显示"未知" 且 sourceStaleDays('')=0 让停更熔断对这个源失效。
// 这两条断言就是锁住「改版后仍能解析出日期」以及「日期解析不是写死某个常量」。
function extractFn(src, name) {
  const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'))
  if (!m) throw new Error('server.mjs 里找不到 ' + name + '（签名/缩进变了？守卫需要更新）')
  return new Function('return (' + m[0] + ')')()
}
function checkPureParsers() {
  const src = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8')
  const parseDate = extractFn(src, 'parseFreellmDate')
  const NEW_FMT = 'Data synced from freellm.net · Catalog data updated: 2026-12-13 · README generated: 2026-12-12\n' +
    '<sub>Last updated: <!-- AUTO_LAST_UPDATED -->\n2026-12-14\n<!-- END_AUTO_LAST_UPDATED --></sub>'
  ok(parseDate('... Last updated: 2026-09-19 ...') === '2026-09-19', 'parseFreellmDate：旧单行格式仍能解析')
  ok(parseDate(NEW_FMT) === '2026-12-14', 'parseFreellmDate：2026-12 改版（HTML 注释 + 换行）解析出 Last updated 日期', parseDate(NEW_FMT))
  ok(parseDate('Catalog data updated: 2026-12-13 · README generated: 2026-12-12') === '2026-12-13', 'parseFreellmDate：回退到 Catalog data updated')
  ok(parseDate('nothing here') === '' && parseDate('') === '' && parseDate(null) === '', 'parseFreellmDate：无日期时返回空串（不编造日期）')
  // 负向自检：旧正则对新格式必须匹配不到 —— 证明这条断言真的依赖本次修复
  const OLD_RE = /Last updated:\s*(\d{4}-\d{2}-\d{2})/
  ok(!OLD_RE.test(NEW_FMT), '负向自检：旧正则对新格式确实匹配不到（守卫不是恒真）')

  // parseFreellmReadme：上游 2026-12-24 改版后的新结构（PROVIDER_DETAILS）。离线夹具覆盖
  // 「能解析」+「计费口径/无速率证据/截断/退役 id/本地 host 一条都不收」的反断言。
  const parseReadme = extractFn(src, 'parseFreellmReadme')
  const FIX = [
    '<!-- BEGIN_PROVIDER_DETAILS -->',
    '<a id="good"></a>',
    '### <img src="x" /> <a href="https://x" target="_blank" rel="noopener">Good AI</a>',
    'Base URL: `https://api.good.example/v1` · <strong><a href="#">Get API Key</a></strong>',
    '| Model ID | Context | Max Output | Modality | Rate Limit |',
    '| :--- | :---: | :---: | :--- | :--- |',
    '| <a href="#"><code>good-1</code></a> | 1M | 65K | Text | 20 RPM |',
    '| <a href="#"><code>good-free</code></a> | 1M | 65K | Text | Unlimited for free models |',
    '| <a href="#"><code>good-paid</code></a> | 1M | 65K | Text | Dynamic (30 RPM) |',
    '| <a href="#"><code>good-credit</code></a> | 1M | 65K | Text | 1 credit/day |',
    '| <a href="#"><code>good-dash</code></a> | 1M | 65K | Text | - |',
    '| <a href="#"><code>good-see</code></a> | 1M | 65K | Text | See provider |',
    '| <a href="#"><code>good-varies</code></a> | 1M | 65K | Text | Varies by model and account |',
    '| <a href="#"><code>good-trunc..</code></a> | 1M | 65K | Text | 20 RPM |',
    '| <a href="#"><code>glm-x-retired</code></a> | 1M | 65K | Text | 20 RPM |',
    '<a id="dual"></a>',
    '### <a href="https://x" target="_blank" rel="noopener">Dual AI</a>',
    '- **Global:** `https://api.dual.example/v1` · <strong><a href="#">Key</a></strong>',
    '- **CN:** `https://api.dual.example.cn/v1` · <strong><a href="#">Key</a></strong>',
    '| Model ID | Context | Max Output | Modality | Rate Limit |',
    '| :--- | :---: | :---: | :--- | :--- |',
    '| <a href="#"><code>dual-1</code></a> | 128K | 4K | Text | 15 RPM, 20K TPD |',
    '<a id="local"></a>',
    '### <a href="https://x" target="_blank" rel="noopener">Local AI</a>',
    'Base URL: `http://127.0.0.1:8080/v1`',
    '| Model ID | Context | Max Output | Modality | Rate Limit |',
    '| :--- | :---: | :---: | :--- | :--- |',
    '| <a href="#"><code>local-1</code></a> | 1M | 65K | Text | 20 RPM |',
    '<!-- END_PROVIDER_DETAILS -->',
  ].join('\n')
  const H = parseReadme(FIX)
  ok(H['api.good.example'] && H['api.good.example'].models.join(',') === 'good-1,good-free',
    'parseFreellmReadme：新版 PROVIDER_DETAILS 解析出 Base URL + 模型（只收有免费速率证据的）', JSON.stringify(H))
  ok(!H['api.good.example'].models.includes('good-paid') && !H['api.good.example'].models.includes('good-credit'),
    '⚠ 反断言：Dynamic / credit 计费口径一条都不收', JSON.stringify(H['api.good.example']))
  ok(!H['api.good.example'].models.some((x) => /dash|see|varies|\.\.|retired/.test(x)),
    '⚠ 反断言：- / See provider / Varies / 截断 id / 退役 id 都不收')
  ok(H['api.dual.example'] && H['api.dual.example.cn'], '双地区 URL（Global/CN）两个 host 都产出', Object.keys(H).join(','))
  ok(!H['127.0.0.1'] && !H['localhost'], '本地/回环 host 被丢弃')
  ok((() => { try { parseReadme('no blocks here'); return false } catch (e) { return /PROVIDER_DETAILS/.test(e.message) } })(),
    '无 PROVIDER_DETAILS 区块时抛错（不静默返回空）')

  // isSourceCollapse：源解析结果骤降保护（2026-12-31）。上轮贡献 >=4 家、本轮不足一半 → 判骤降。
  const collapse = extractFn(src, 'isSourceCollapse')
  ok(collapse(3, 10) === true && collapse(4, 10) === true,
    'isSourceCollapse：上轮 10 家 → 本轮 ≤4 家判为骤降（走沿用，不让名单静默缩水）')
  ok(collapse(5, 10) === false && collapse(10, 10) === false,
    'isSourceCollapse：本轮 5 家（刚好一半）不算骤降')
  ok(collapse(1, 3) === false && collapse(0, 2) === false,
    'isSourceCollapse：上轮不足 4 家的小源不触发（不误伤 openrouter 单 host）')

  const jsStr = extractFn(src, 'jsStrForHtml')
  ok(jsStr('abc') === '"abc"', 'jsStrForHtml：普通串 → JSON 字符串字面量')
  const evil = 'a\'"\\</script>&\u2028$&'
  const out = jsStr(evil)
  ok(!out.includes('</script>') && !out.includes('<') && !out.includes('>') && !out.includes('&'),
    'jsStrForHtml：< > & 全部转义，</script> 无法提前闭合标签', out)
  ok(JSON.parse(out) === evil, 'jsStrForHtml：转义后 JSON.parse 能还原原值（含引号/反斜杠/$&/U+2028）', out)
  ok(jsStr(null) === '""', 'jsStrForHtml：null → 空串字面量')
}

async function main() {
  cleanSandbox()
  fs.mkdirSync(SB, { recursive: true })
  // ⚠ 刻意**不写 .sandbox**: 那个标记会让 syncUpstreamWhitelist 直接短路返回（它防的是
  //   "测试把真实白名单写脏"），而本套件要测的正是同步本身。
  fs.writeFileSync(path.join(SB, 'config.json'), JSON.stringify({
    port: PORT, proxy: '', gatewayKey: 'test-' + '0'.repeat(27), providers: [], aliases: {},
  }, null, 2))
  fs.writeFileSync(path.join(SB, 'server.mjs'), patchServer(fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8')))
  fs.copyFileSync(path.join(ROOT, 'dashboard.html'), path.join(SB, 'dashboard.html'))

  const W = /\[whitelist\].*(同步完成|源未变化)/

  // 场景 0：官网 45 条全池复测的 verdict 是静态事实，先于同步场景断言（不依赖网关跑起来）
  console.log('\n【0】官网 Free Endpoint 全池复测 verdict')
  checkNvVerdict()

  // 场景 0.5：纯函数（日期解析 / 注入转义）—— 同样不依赖网关跑起来
  console.log('\n【0.5】纯函数回归：parseFreellmDate / jsStrForHtml')
  checkPureParsers()

  // ══ 场景 1：首次同步（无缓存）══
  console.log('\n【1】首次同步（无缓存）')
  const r1 = await runOnce({ FAKE_VER: 'v1' }, W)
  ok(/同步完成/.test(r1.log), '首次同步走完整重建', r1.log.slice(-400))
  ok(fakeHosts(readWl()).length === 3, '三个桩源各自贡献了一家厂商（进 hosts，不是候选区）', JSON.stringify(fakeHosts(readWl()).map(([h]) => h)))
  const wl1 = readWl()
  ok(wl1.sourceHash && Object.keys(wl1.sourceHash).length === 3, '正文指纹已落盘（sourceHash，三个源）', JSON.stringify(wl1.sourceHash))
  ok(wl1.sourceCond && Object.keys(wl1.sourceCond).length === 3, '条件请求凭据已落盘（sourceCond）', JSON.stringify(wl1.sourceCond))
  checkNv('首次重建', wl1)
  const hosts1 = JSON.stringify(wl1.hosts)

  // ══ 场景 2：上游回 304 ══
  console.log('\n【2】上游回 304')
  await sleep(400)
  const r2 = await runOnce({ FAKE_VER: 'v1', FAKE_MODE: '304' }, W)
  ok(/源未变化/.test(r2.log) && /304/.test(r2.log), '304 -> 判为没变', r2.log.slice(-400))
  ok(JSON.stringify(readWl().hosts) === hosts1, '短路时 hosts 一个字节都没动（没有重建）')

  // ══ 场景 3：回 200 但内容没变（OpenRouter 的真实情形）══
  console.log('\n【3】回 200 但正文指纹相同')
  await sleep(400)
  const r3 = await runOnce({ FAKE_VER: 'v1', FAKE_MODE: 'ok' }, W)
  ok(/源未变化/.test(r3.log) && /指纹相同/.test(r3.log), '200 但指纹相同 -> 判为没变', r3.log.slice(-400))
  ok(JSON.stringify(readWl().hosts) === hosts1, '这一轮同样没有重建 hosts')

  // ══ 场景 4：内容真的变了（反断言）══
  // 如果短路被写成"永远短路"（比如判据写成 okResults.length >= 0），这一步会照样命中
  // "源未变化" —— 而那意味着名单从此永不更新。
  console.log('\n【4】内容真的变了（反断言）')
  await sleep(400)
  const r4 = await runOnce({ FAKE_VER: 'v2' }, W)
  ok(/同步完成/.test(r4.log) && !/源未变化/.test(r4.log), '内容变了 -> 走完整重建（短路不是无条件的）', r4.log.slice(-400))
  const fh = fakeHosts(readWl())
  ok(fh.length === 3 && fh.every(([, v]) => v.source === 'Fv2'), '重建后名单确实换成了 v2 的内容', JSON.stringify(fh.map(([h, v]) => h + '=' + v.source)))
  ok(readWl().sourceHash && Object.values(readWl().sourceHash).length === 3, '指纹跟着更新（下一轮才能继续判"没变"）')
  checkNv('源内容变化后的重建', readWl())

  // ══ 场景 5：负向自检 —— 去掉 force 后，上游的 3 个坏 id 必须真的写回来 ══
  // 证明上面那组断言不是「永远绿」：删掉 force 若断言仍绿，说明守卫根本没在守。
  console.log('\n【5】负向自检：临时去掉 force')
  const SB_SERVER = path.join(SB, 'server.mjs')
  const orig = fs.readFileSync(SB_SERVER, 'utf8')
  const noForce = orig.replace("source: 'NVIDIA NIM', force: true, openFree: false,", "source: 'NVIDIA NIM', openFree: false,")
  ok(noForce !== orig, '负向自检前提：沙箱源码里确实找到了 NVIDIA 的 force 标记')
  fs.writeFileSync(SB_SERVER, noForce)
  await sleep(400)
  const r5 = await runOnce({ FAKE_VER: 'v3' }, W)
  fs.writeFileSync(SB_SERVER, orig)   // 还原沙箱源码，别把坏版本留到下一轮
  ok(/同步完成/.test(r5.log) && !/源未变化/.test(r5.log), '去掉 force 后仍走完整重建', r5.log.slice(-400))
  const nv5 = (readWl().hosts || {})[NV_HOST]
  ok(!!nv5 && NV_BAD_IDS.every((b) => nv5.models.includes(b)),
    '去掉 force → 上游 3 个坏 id 真的写回名单（守卫会变红，不是假绿）',
    nv5 && JSON.stringify(nv5.models))

  console.log(`\n  ${pass} 通过 / ${fail} 失败`)
  process.exit(fail ? 1 : 0)
}

main().catch((e) => { console.error(e.stack || e); process.exit(1) })
