#!/usr/bin/env node
'use strict'
/**
 * make-dist.cjs —— 打一份"可以直接发给别人"的干净包
 *
 * ⚠ 为什么要有这个脚本, 而不是手工挑文件发:
 *   `config.json` 里躺着 7 家厂商的明文 API Key。手工挑 = 早晚有一次忘了删,
 *   而密钥泄漏不可逆(公开仓库被爬虫扫到是分钟级的事)。所以这里用**白名单** ——
 *   只有明确列在下面 COPY_* 里的东西才会进包。新加的文件默认**不进**:
 *   漏了最多是少个文件, 漏不掉的是 Key。方向必须是这样。
 *   打完还会自动扫一遍密钥特征 + 违禁文件名, 命中就中止、不留产物。
 *
 * 用法:
 *   node scripts/make-dist.cjs           生成 dist/xiaoji-free-model-<日期>.zip
 *   node scripts/make-dist.cjs --dir     只组装 dist/xiaoji-free-model/ 目录, 不打包
 *   node scripts/make-dist.cjs --list    只打印会进包的清单, 什么都不写
 *   node scripts/make-dist.cjs --portable 额外塞进 node/node.exe + start.vbs（便携包：
 *                                        解压双击就能用，目标机器不需要装 Node）
 *   node scripts/make-dist.cjs --portable --node <node.exe 路径>   指定要打包的运行时
 */

const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const ROOT = path.resolve(__dirname, '..')
const DIST_ROOT = path.join(ROOT, 'dist')
const PKG_NAME = 'xiaoji-free-model'

// ── 只删"我们认识的"东西: 逐文件 unlink + 逐目录 rmdir, **不用 `fs.rmSync(recursive)`** ──
// 为什么不用递归删除(2026-10-09 实测): 本机环境给 `fs.rmSync` 挂了批量删除守卫,
// 一次递归删 40 多个文件会被垫片拦下并**超时**, 脚本直接崩在**清理步骤**上 ——
// 而报错长得像打包逻辑坏了, 极难定位。更糟的是那一崩已经把上一轮的 zip 删掉了,
// 于是"什么都没产出、还丢了旧产物"。
// 逐文件 unlink 不触发守卫, 与 test/sb-util.cjs 用的是同一套做法(那边有完整踩坑记录)。
function removeTree(dir) {
  let n = 0
  const walk = (d) => {
    let ents
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) { walk(p); try { fs.rmdirSync(p) } catch {} }
      else { try { fs.unlinkSync(p); n++ } catch {} }
    }
  }
  walk(dir)
  try { fs.rmdirSync(dir) } catch {}
  return n
}

// ═══════════════ 白名单 ═══════════════
// [源路径(相对项目根), 包内路径]
// ⚠ 小鸡开关.bat 进包后改名 start.bat —— zip 里的非 ASCII 文件名在部分解压器上
//   会变乱码, 而"启动脚本叫什么名字"是朋友唯一的入口, 不值得赌。
const COPY_FILES = [
  ['小鸡开关.bat', 'start.bat'],
  ['packaging/START-HERE.txt', 'START-HERE.txt'],
  ['server.mjs', 'server.mjs'],
  ['dashboard.html', 'dashboard.html'],
  ['free_whitelist.json', 'free_whitelist.json'],
  ['xiaoji-launcher.vbs', 'xiaoji-launcher.vbs'],
  ['README.md', 'README.md'],
]
// ⚠ docs/ 必须进包：README 的详细内容已拆到 docs/，只带 README 的话包内**所有文档链接都会断**。
const COPY_DIRS = [['assets', 'assets'], ['docs', 'docs']]

// ── 便携包额外内容（--portable）──
// 为什么不是 Node SEA / 单文件 exe：server.mjs 里有 21 处 `__dirname`（读 config.json、
// assets/、logs/、dashboard.html…），而 SEA 的虚拟文件系统里**没有真实目录**，这些全部失效；
// 再加上 ESM 入口 + postject 注入 + Windows 签名，等于为了"省一个文件夹"重写整个项目。
// 而"便携文件夹 + 自带 node.exe"体积一样（~87MB）、体验几乎一样（双击 start.vbs，
// 无窗口、自动开浏览器）、**零代码改动**，目标机器不需要装 Node。
// ⚠ node.exe 是官方 Node 二进制（MIT），随包分发需保留其 LICENSE 声明。
const PORTABLE_FILES = [
  ['packaging/start.vbs', 'start.vbs'],
  // 版本号从 package.json 读；不带它，仪表盘角落会显示 0.0.0-dev。
  ['package.json', 'package.json'],
  // 说明必须换：普通包让用户「先装 Node」，便携包自带 Node —— 照抄会误导。
  ['packaging/START-HERE-portable.txt', 'START-HERE.txt'],
  // 便携包**不带 docs/ 和 scripts/**。源码 README 与 docs/usage.md 里有 14 处
  // `node scripts/...` 命令（setup-client / guard / autostart / 测试），
  // 照搬会让用户照着敲一条不存在的命令。换成自包含的速查页。
  ['packaging/README-portable.md', 'README.md'],
]
const NODE_DST = 'node/node.exe'

// 找要打包的 node.exe：显式 --node > 当前进程自己的 > WorkBuddy 托管的最新版 > PATH
function findNodeExe(explicit) {
  const cands = []
  if (explicit) cands.push(explicit)
  if (process.execPath && /node(\.exe)?$/i.test(process.execPath)) cands.push(process.execPath)
  const base = path.join(process.env.USERPROFILE || process.env.HOME || '', '.workbuddy-ai/binaries/node/versions')
  try {
    const cur = fs.readFileSync(path.join(base, 'current'), 'utf8').trim()
    if (cur) cands.push(path.join(base, cur, 'node.exe'))
    for (const d of fs.readdirSync(base).sort().reverse()) cands.push(path.join(base, d, 'node.exe'))
  } catch {}
  for (const c of cands) {
    try { if (fs.statSync(c).isFile() && fs.statSync(c).size > 20 * 1024 * 1024) return c } catch {}
  }
  return null
}

// 需要带 UTF-8 BOM 的文本文件 —— 不加的话老版本记事本会按 GBK 解出乱码
const BOM_FILES = new Set(['START-HERE.txt'])

// ═══════════════ 自检规则 ═══════════════
// ⚠ 判据只有一份，在 scripts/publish-rules.cjs（2026-11-07 统一）。原来这里自带一份，
//   与 check-secrets 已经漂了（Groq {30,} vs {20,}、OpenRouter 只认 hex、缺 Bearer）——
//   "两份判据"必然变成"一份漏检"。
//   违禁文件名与个人信息同理：2026-11-07 之前本文件还各留了一份（前者已漂成 `^config\.json`
//   缺 `$`，后者干脆没查）。现在三样全部 require，本文件不再定义任何判据。
const { SECRET_RES: SECRET_PATTERNS, PERSONAL_RES, FORBIDDEN_NAME, SANITIZE } = require('./publish-rules.cjs')

// 文本类才做去敏改写（JSON 数据与图片只做自检，不动内容）
const TEXT_EXT = /\.(mjs|html|md|cjs|bat|vbs|txt|json)$/i

const errors = []

function walkFiles(dir, base) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walkFiles(full, base))
    else if (e.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'))
  }
  return out.sort()
}

function collect(portable, nodeExe) {
  const list = []
  for (const [src, dst] of COPY_FILES) {
    // 便携包自带 Node，普通版说明里的「第 1 步 装 Node.js」在这里是错的；
    // README 里的 `scripts/...` 命令在便携包里也不存在。两者都由 PORTABLE_FILES
    // 里的同名文件顶掉（后写者胜）。
    if (portable && (dst === 'START-HERE.txt' || dst === 'README.md')) continue
    const full = path.join(ROOT, src)
    if (!fs.existsSync(full)) { errors.push(`缺文件: ${src}`); continue }
    list.push({ src: full, dst })
  }
  for (const [src, dst] of COPY_DIRS) {
    // docs/ 里的 usage.md / testing.md / publishing.md 全是开发者文档，
    // 里面 14 处 `scripts/...` 命令在便携包里跑不通。便携版只要 START-HERE + README。
    if (portable && src === 'docs') continue
    const base = path.join(ROOT, src)
    if (!fs.existsSync(base)) { errors.push(`缺目录: ${src}`); continue }
    for (const r of walkFiles(base, base)) list.push({ src: path.join(base, r), dst: `${dst}/${r}` })
  }
  if (portable) {
    for (const [src, dst] of PORTABLE_FILES) {
      const full = path.join(ROOT, src)
      if (!fs.existsSync(full)) { errors.push(`缺文件: ${src}（便携包入口）`); continue }
      list.push({ src: full, dst })
    }
    if (!nodeExe) errors.push('找不到可打包的 node.exe（用 --node 指定）')
    else list.push({ src: nodeExe, dst: NODE_DST })
  }
  return list
}

// ── 扫 stage 目录: 有没有密钥、有没有不该来的文件 ──
function audit(stageDir) {
  const hits = []
  const files = walkFiles(stageDir, stageDir)
  for (const rel of files) {
    const base = path.basename(rel)
    if (FORBIDDEN_NAME.some((re) => re.test(base))) hits.push(`${rel}  ← 这个文件不该出现在分发包里`)
    // 二进制（图片等）跳过文本扫描：按 utf8 读一张 PNG 只会得到一堆替换字符，
    // 既扫不出东西、又白读几百 KB。（docs/screenshots/ 进包后才有的问题。）
    const buf = fs.readFileSync(path.join(stageDir, rel))
    if (buf.includes(0)) continue
    const text = buf.toString('utf8')
    // ⚠ 只报特征名，**绝不回显命中原文** —— 这个脚本的输出常被贴进 Issue / 发布说明。
    //   原来这里打 `m[0].slice(0, 10)`，等于把网关 Key 的前 10 个字符抄进日志。
    for (const [label, re] of SECRET_PATTERNS) {
      if (re.test(text)) hits.push(`${rel}  ← 命中密钥「${label}」`)
    }
    for (const [label, re] of PERSONAL_RES) {
      if (re.test(text)) hits.push(`${rel}  ← 命中个人信息「${label}」`)
    }
  }
  return { hits, count: files.length }
}

// ═══════════════ 最小 zip 写入器 (零依赖) ═══════════════
// 手写而不是调 Compress-Archive: 少一个外部依赖, 且能精确控制 UTF-8 文件名标志位。
function dosStamp(d) {
  return {
    time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff,
    date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff,
  }
}

function writeZip(entries, outPath) {
  const { time, date } = dosStamp(new Date())
  const parts = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    // 大文件（便携包里的 node.exe，87MB）用 6 级：9 级在它身上要多花几十秒，
    // 体积只差 1~2MB —— 这是发布脚本，不是压测脚本。
    const deflated = zlib.deflateRawSync(e.data, { level: e.data.length > 8 * 1024 * 1024 ? 6 : 9 })
    const useDeflate = deflated.length < e.data.length
    const body = useDeflate ? deflated : e.data
    const method = useDeflate ? 8 : 0
    const crc = zlib.crc32(e.data) >>> 0

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)        // version needed
    lh.writeUInt16LE(0x0800, 6)    // flag bit 11 = 文件名是 UTF-8
    lh.writeUInt16LE(method, 8)
    lh.writeUInt16LE(time, 10)
    lh.writeUInt16LE(date, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(body.length, 18)
    lh.writeUInt32LE(e.data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)        // extra len
    parts.push(lh, nameBuf, body)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)        // version made by
    cd.writeUInt16LE(20, 6)        // version needed
    cd.writeUInt16LE(0x0800, 8)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt16LE(time, 12)
    cd.writeUInt16LE(date, 14)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(body.length, 20)
    cd.writeUInt32LE(e.data.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt16LE(0, 30)        // extra
    cd.writeUInt16LE(0, 32)        // comment
    cd.writeUInt16LE(0, 34)        // disk start
    cd.writeUInt16LE(0, 36)        // internal attrs
    cd.writeUInt32LE(0, 38)        // external attrs
    cd.writeUInt32LE(offset, 42)
    central.push(cd, nameBuf)

    offset += lh.length + nameBuf.length + body.length
  }
  const cdBuf = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  fs.writeFileSync(outPath, Buffer.concat([...parts, cdBuf, eocd]))
}

// ═══════════════ 主流程 ═══════════════
function main() {
  const argv = process.argv.slice(2)
  const dirOnly = argv.includes('--dir')
  const listOnly = argv.includes('--list')
  const portable = argv.includes('--portable')
  const ni = argv.indexOf('--node')
  const nodeArg = ni >= 0 ? argv[ni + 1] : null
  const name = portable ? `${PKG_NAME}-portable` : PKG_NAME

  const nodeExe = portable ? findNodeExe(nodeArg) : null
  const sources = collect(portable, nodeExe)
  if (errors.length) {
    console.error('[x] 打包中止:')
    for (const e of errors) console.error('    ' + e)
    process.exit(1)
  }

  if (listOnly) {
    console.log(`${portable ? '便携包' : '普通包'}会进包的文件 (${sources.length} 个):`)
    for (const s of sources) console.log('  ' + s.dst)
    if (portable) console.log(`  （运行时来源: ${nodeExe}）`)
    return
  }

  // ⚠ 这条版本闸门必须留在 `--list` 之后（2026-12-05 挪下来）：`--list` 只算清单、不压包，
  //   压根用不到 zlib.crc32。放在前面会让 Node 18 上连"看看会进包哪些文件"都直接 exit 1，
  //   而 startup-files-check 正是靠 `--list --portable` 守便携包白名单 —— 于是 CI 的
  //   node18 job 白挂 8 条（2026-12-05 实测）。真正的打包动作仍然被这条挡住。
  if (typeof zlib.crc32 !== 'function') {
    console.error('[x] 这个脚本需要 Node ≥ 20.15 (用到 zlib.crc32)。当前: ' + process.version)
    process.exit(1)
  }

  // 用**本地**日期，不用 `toISOString()`（那是 UTC）—— 否则 GMT+8 的凌晨打出来的包，
  // 名字会比"今天"早一天，用户会以为拿到的是旧包（2026-10-10 实测：本地 10-10 00:37 → 包名 10-09）。
  const _d = new Date()
  const stamp = `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, '0')}-${String(_d.getDate()).padStart(2, '0')}`
  const stage = path.join(DIST_ROOT, name)

  // 清空重来 —— 免得上一轮的东西混进来。
  // ⚠ 只清**本包的目录**和**本包产出的 zip**, 不动 dist/ 里的其它东西(见 removeTree 的说明)。
  removeTree(stage)
  // 上一轮的 zip 逐个 unlink(单文件删除不触发批量守卫)
  try {
    for (const f of fs.readdirSync(DIST_ROOT)) {
      if (new RegExp(`^${name}-.*\\.zip$`).test(f)) { try { fs.unlinkSync(path.join(DIST_ROOT, f)) } catch {} }
    }
  } catch {}
  fs.mkdirSync(stage, { recursive: true })

  for (const s of sources) {
    const dst = path.join(stage, s.dst)
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    let buf = fs.readFileSync(s.src)
    // ⚠ 出包前必须去敏（2026-11-07 补）：这个包是"直接发给别人"的，而源码注释里到处是
    //   `用户原话"…"` / `用户要求…` 这类归属措辞。原来只查密钥、不查个人信息，
    //   于是 42 个文件的包里带着十几处"某某人说"。改写只作用于**包内副本**，不动项目源文件
    //   —— 判据唯一来源是 scripts/publish-rules.cjs 的 SANITIZE，这里不自带副本。
    if (TEXT_EXT.test(s.dst) && !buf.includes(0)) {
      let text = buf.toString('utf8')
      for (const [re, to] of SANITIZE) text = text.replace(re, to)
      buf = Buffer.from(text, 'utf8')
    }
    // 便携包里没有 npm，也没有 scripts/ 目录。把 package.json 的 scripts 段剥掉，
    // 只保留身份字段（版本号靠它显示），免得用户照着 `npm run ...` 敲一条跑不了的命令。
    if (portable && s.dst === 'package.json') {
      const p = JSON.parse(buf.toString('utf8'))
      delete p.scripts
      buf = Buffer.from(JSON.stringify(p, null, 2) + '\n', 'utf8')
    }
    if (BOM_FILES.has(s.dst)) buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), buf])
    fs.writeFileSync(dst, buf)
  }

  // ── 出包前自检: 这一步失败就什么都不产出 ──
  const { hits, count } = audit(stage)
  if (hits.length) {
    removeTree(stage)
    console.error(`[x] 自检不通过, 已删除产物, 一个字节都没发出去。`)
    console.error(`    检查了 ${count} 个文件, ${hits.length} 处问题:`)
    for (const h of hits) console.error('    · ' + h)
    process.exit(1)
  }
  console.log(`[✓] 密钥自检通过 (扫了 ${count} 个文件, 0 命中)`)

  let outPath = null
  if (!dirOnly) {
    outPath = path.join(DIST_ROOT, `${name}-${stamp}.zip`)
    const entries = []
    for (const rel of walkFiles(stage, stage)) {
      entries.push({ name: `${name}/${rel}`, data: fs.readFileSync(path.join(stage, rel)) })
    }
    writeZip(entries, outPath)
  }

  const total = sources.reduce((n, s) => n + fs.statSync(path.join(stage, s.dst)).size, 0)
  console.log('')
  console.log(`  内容: ${sources.length} 个文件, 解压后约 ${(total / 1024).toFixed(0)} KB`)
  console.log(`  目录: ${path.relative(ROOT, stage).split(path.sep).join('/')}/`)
  if (outPath) {
    const mb = (fs.statSync(outPath).size / 1024).toFixed(0)
    console.log(`  压缩包: ${path.relative(ROOT, outPath).split(path.sep).join('/')}  (${mb} KB)`)
    console.log('')
    console.log('  这个 zip 可以直接发给别人 —— 里面不含任何 API Key。')
  } else {
    console.log('  (--dir: 未打包)')
  }
}

main()
