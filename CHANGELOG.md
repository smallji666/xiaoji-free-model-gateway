# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 的结构，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.0.11] - 2026-12-31

### 2026-12-31 数据源改版修复与解析骤降保护

- **freellm 白名单源解析适配上游 12-24 改版**（`server.mjs` 新增纯函数 `parseFreellmReadme`）：
  上游 README 把旧区块 `BEGIN_QUICK_REF` / `BEGIN_PERMANENT_FREE` / `BEGIN_BEST_MODELS` 全部删掉，
  换成 `BEGIN_PROVIDER_DIRECTORY` / `BEGIN_TOP_MODELS` / `BEGIN_PROVIDER_DETAILS`（每家一段：
  `Base URL` 或 CN/Global 双 URL + `Model ID | … | Rate Limit` 表）→ 旧解析自 12-24 14:16 起连续
  66 次「未筛出任何免费厂商」，白名单 24→22 家（智谱 `open.bigmodel.cn`、`apihub.agnes-ai.com` 掉出），
  `free-eval` 智谱样本 3 条变红。现按新结构解析，**免费判据原样保留**（计费口径 credit/dynamic/tiered/
  paid/see provider 一律不收、只收写明具体免费速率的条目、截断/退役 id 与本地 host 不收）。
  实测重启后同步恢复 **24 家**、`freellm` 源日期 `2026-12-31`、智谱回归、`free-eval` 回到 19/19=100%。
- **`ollama.com` 转人工白名单接手**：新版 README 不再列 Ollama Cloud（只在页脚当离线推理广告出现），
  它此前由 freellm 贡献。按 gemini / siliconflow 的同一套先例并入 `MANUAL_WHITELIST`（`minimax-m3`，
  封闭名单），保住名单不缩水、不扩大范围。
- **源解析结果骤降保护**（`isSourceCollapse`）：上轮该源贡献 ≥4 家、本轮解析不足一半 → 按拉取失败走
  「沿用上一轮贡献」，避免上游改版后「只解析出 1~2 家」时被当成成功重建而静默清空名单；
  上一轮 `perSource` 已带「解析骤降」标记时放行 → 连续两轮骤降即接受新结果（真收缩会自愈，
  不会把过期免费证据永久钉住）。`wl-freshness-check` 新增 3 条纯函数断言（39→48 项）。
- **商汤公告页巡检失效显式化**：实测 `sensenova.cn/token-plan` 已改为 Next.js 客户端渲染，静态 HTML
  只剩「套餐加载中…」（价格改由 `/commerce/catalog/packages` 下发，实测返回 `items: []`），整页正则
  再也匹配不到标记 → 巡检连续记 health 异常（仪表盘可见）并按「沿用上次判定」运行。修正 page 模式的
  告警文案（不再误报成「未匹配到任何关注模型」，改为「未匹配到免费/收费标记，页面可能已改为前端渲染」）；
  `promo-page-check` 按文件头既有约定把「抓到但判不准」归为 SKIP（`paid` 仍判 FAIL），不再把页面改版
  当失败；`PROMO_WATCH` 注释记录现状与复活条件（页面改回静态渲染即自动恢复）。
- **回归**：`wl-freshness-check` 39 → 48 项全绿、`stale-source-check` 37 项、`promo-page-check` 10/10、
  `free-eval` 35 通过 / 0 失败（19/19 = 100%）；全量 `npm test` 见下。

## [1.0.10] - 2026-12-23

### 2026-12-23 后台体检降噪与白名单诊断误报修正

- **后台全池体检增加失败重扫最小间隔（纯内存，不动 `lastSweepAt` 红线）**：原来 `lastSweepAt`
  只在至少一个模型收到 HTTP 响应时更新（「不谎报成功」设计正确），但目录 30 分钟定时、补扫、
  白名单同步后都会调 `sweepPool`——故障期上一轮全池 ping 全失败，下一轮隔 29 秒又重扫一遍
  （实测线上日志 37% 是这条重复 WARN）。现加模块级 `_sweepAttemptAt`（Map 不落盘，默认最小
  间隔 30 分钟，`XIAOJI_SWEEP_MIN_RETRY_MS` 可覆盖），首次启动照常立即体检，跳过时打一行
  汇总日志。**`lastSweepAt` 与界面按成功时间算的新鲜度逻辑一字未改。**
- **体检失败文案按实测分层，不再一律写「代理未开或断网」**：区分「直连不通」「代理端口连不上
  （代理未开启或已停止）」「代理端口在听但上游全连不上（可能是代理出口节点异常或被上游重置连接）」
  ——后者复用带 60s 缓存的 `probeProxyAlive()` 区分端口在不在听。深检 `proxy` 对象同时加
  `scope: "tcp-only"` 字段，明示 `proxy.ok` 只代表 TCP 端口在听（当天代理出口抖动 3 小时里
  `probeProxy` 一直 1ms 全绿，曾误导排查方向）。
- **白名单「未能沿用」诊断 WARN 误报修复**：原判据用终身累计的 `contributionHistory` ×
  `prevWl0.hosts[h]`，而 `hosts` 在归属表之后还并入了 `MANUAL_WHITELIST` 和 anon 免 Key 保留名单
  （它们的 `hostSources[h]` 是 `undefined`、根本不靠源沿用）→ `api-inference.modelscope.cn` /
  `api.cloudflare.com` / `api.cerebras.ai` 在 freellm 失败时每 30 分钟被误报一次「未能沿用」。
  现收窄为「上一轮 `hostSources[h]` 非空（确有源归属）」，本地人工/anon 名单不再误报，
  跨源真实消失仍会报，且照旧**不凭历史账本复活 host**（只改诊断条件，沿用与防扣费逻辑未动）。
- **回归与变异验证**：`stale-source-check` 32 → **37** 项（第五阶段 5 条正反断言）、
  `fail-path-check` 20 → **27** 项（第四部分 7 条）；后者在 `XIAOJI_SWEEP_MIN_RETRY_MS=0` 下
  变异自检确认恰好 2 条节流断言变红、其余 25 条全绿。文档同步更新。

### 2026-12-15 第二轮：全面复查后的修复

- **freellm 源日期解析修复**（`server.mjs` 新增 `parseFreellmDate`）：上游 README 改版后把日期包进
  HTML 注释并换行（`Last updated: <!-- AUTO_LAST_UPDATED -->\n2026-12-14`），旧正则只认同一行 →
  `date` 变空串、`perSource` 显示"未知"，且 `sourceStaleDays('')=0` 让**停更熔断对该源失效**。
  现兼容新旧格式并回退 `Catalog data updated:` / `README generated:`。`wl-freshness-check` 新增 9 项
  （含"旧正则对新格式匹配不到"的负向自检）。
- **管理接口写操作鉴权补漏**：`DELETE /api/providers/:id` 之前不要求网关 Key（只拦了 POST），
  本机任意脚本可无 Key 删供应商。现在一切非 GET 的 `/api` 写操作都要求网关 Key；仪表盘 `api()`
  的 DELETE 请求同步带 Key。`batch3` 新增 2 项断言（无 Key 401 / 带 Key 过鉴权）。
  同时 `DELETE /api/providers/:id` 对不存在的 id 回 404（原来回 200 `{ok:true}`，与 `/update`、
  `/keys` 不一致，删错 id 也会提示"已删除"）。
- **仪表盘 Key 注入改为安全转义**（`window.__GK__=__GATEWAY_KEY_JSON__` + `jsStrForHtml`）：
  `JSON.stringify` + `< > &` 与 U+2028/2029 转义，自定义 gatewayKey 含引号或 `</script>` 也不会破坏页面；
  `batch1` 断言同步更新。
- **白名单失败源沿用增加诊断**：失败源在 `contributionHistory` 里曾贡献、且上一轮 `hosts` 里仍在、
  但本轮未能沿用的源归属 host 打 WARN（只告警、不改变沿用结果 —— 守「不复活可能已被源明确移除的
  host」红线）。判据在 1.0.10 进一步收窄为「上一轮 `hostSources[h]` 非空」以排除人工/anon 名单误报。
- **catalog 补扫 ERROR 去重**：同一批持续失败只在状态变化时打一次 ERROR（原来代理断线期间每小时刷一条）。
- **测试端口冲突修复**：batch4(C) 的代理观测沙箱 8834/8835 与 review-check 撞车，改到 8836/8837
  并登记进 `run-all.cjs` 端口表与 `docs/testing.md`。
- **文档补全**：`docs/api.md` 补齐 13 个未列出的管理端点并注明非 GET 写操作鉴权；
  `docs/publishing.md` 增加 `free_whitelist.json` 健康快照检查项；README 测试项数更新为 940+；
  `docs/testing.md` 注明本机组会发真实请求写生产 `usage_log`。12-08 健康体检报告移入 `docs/`。

一次「架构盘点」驱动的内部整理。起因是问"整体架构还能升级吗"——盘完发现**架构本身没有欠账**
（热路径零同步 IO、死代码零引用、单文件是写死的设计边界），真正值得动的只有三处内部结构。
三处都**不改业务逻辑**，只改"代码放在哪"和"导出带什么"。

### 重构

- **`handleAdmin` 从 913 行 / 121 分支的线性 if 链拆成路由表 + 24 个具名 handler**（`server.mjs`）。
  原来 24 条管理路由挤在一个函数里，加一条要往下翻、查一条靠肉眼扫、改一条怕撞到隔壁。
  现在路由表一行就是一张目录，每条路由是一个独立函数。
  **匹配顺序与原 if 链完全一致**，每个函数体逐字搬迁（已用脚本比对确认，仅缩进与正则
  match 变量名不同）。仍不拆文件——单文件是 ROADMAP「设计边界」写死的卖点。
  顺手清掉了函数顶部一个只声明不用的 `seg` 变量。
- **`deadcode-scan` 增加「重复顶层声明」检查**（`test/deadcode-scan.cjs`）。
  原来只数"零引用"，抓不到"同名定义两次"——后者引用数是 2，看起来被用着，实际是后者静默
  覆盖前者。`dashboard.html` 的 `loadPromo` 正是这样：两个函数体逐字节相同，行为无害，
  但**任何改前者的尝试都不会生效**（正是本项目最怕的"改了没生效"那一族）。重复定义已删除。

### 变更

- **配置导出只给配置，不给运行时状态**（`/api/config/export`，ROADMAP 第 5 项的低成本过渡）。
  原来回的是整份 `CFG`：每家约 30 个字段里七成是运行时学出来的（冷却 / 拉黑 / 隔离 / 延迟 EMA /
  质量窗口 / 配额快照）。导出的用途是"搬到另一台机器"或"备份给人看"，而运行时状态换台机器
  就无意义（那边的额度、延迟、是否计费全都不一样），更糟的是会把"这台机器实测拉黑了谁"
  当配置带到新机器上。实测导出体积 33KB → 6KB。
  用户决策字段（`id` / `disabledModels` / `keyDisabled` / `note`）单独保留——它们是用户亲手做过
  的决定，热重载不认是历史原因，导出绝不能丢。**刻意不动 `PROV_PURE_KEYS` 本身**：
  扩进去会同时改掉热重载与快照回滚的行为，超出导出这一件事的范围。
- **配置导入改为合并，不再整份覆盖 `providers`**（`/api/config/import`）。
  ⚠ 这是上一条的**必要配套**：导出剔掉状态后，导入若还整份覆盖，「导出再导入」就会把
  冷却 / 拉黑 / 隔离全部清空 = 防扣费防线重置回出厂状态（与热重载、快照回滚同一条红线）。
  现在语义与 `snapshotMerge` 一致：供应商集合以导入文件为准，每家只取配置字段，
  运行时状态从当前同名/同接入点的那家继承。导入新增供应商时会明确警告"要重启才会走免费校验"。

### 测试

- `features-check` 新增 10 条断言，守住本次最核心的风险：**导出再导入不得清空防扣费状态**
  （`quarantine` 仍在、统计字段不被清零、供应商 `id` 不丢），以及导出侧的字段取舍。

## [1.0.9] - 2026-12-08

一次「用真实用量数据体检」驱动的修复。起因是一份完整体检报告：网关运行时健康（上游 9/9 全通），
但**配置里 74 个模型槽位只有 24 个真的出过字**，而且浅检在报一条假的"代理挂了"。
两处都改在"状态必须是观察到的"这条线上。

### 修复

- **浅检把陈旧观测当现状：代理早恢复了，还在永久报"连不上"**（`server.mjs` 的 `/healthz` 浅检）。
  判据是 `_proxyAlive.key` 匹配 + `ok === false`，**唯独没看这个观测有多旧**。而 `_proxyAlive` 只在
  `/api/state`（仪表盘轮询）时才刷新 —— 仪表盘一关，缓存就冻结在 `ok:false`，之后守护每 30 秒
  读一次、每次都报。实测：`?deep=1` 显示 `ok:true / 2ms`、9 家上游全通、直连代理打 GitHub 200，
  浅检仍报"需要代理的厂商会全部失败"。讽刺的是紧邻的注释写着"60s 代理探活观测缓存"——
  `probeProxyAlive` 内部确实有 60s 缓存，但**读缓存这一侧没有过期判断**。
  修法：观测超过 `PROXY_OBS_TTL_MS`（默认 5 分钟）就不再下结论；新鲜时报出来并带上"X 分钟前"，
  让人自己能判断该不该信。仍然是**零网络 I/O**（只多比一个时间戳），也不改 `ok`/`alive` 语义。
  `PROXY_OBS_TTL_MS` 可用环境变量 `XIAOJI_PROXY_OBS_TTL_MS` 覆盖，**只为测试**能构造陈旧观测
  而不用真等 5 分钟；生产不设即用默认值。

### 新增

- **零成功模型的可用性降权**（`scoreOf` + `pickChain`）。体检发现 21 个模型"有流量、零成功"
  仍在候选链里，每次轮到就是白等一个完整往返。`downUntil` 只压 30 分钟，到期后它又回到健康档 ——
  于是"每 30 分钟撞一次"，`modelQ` 里 `gemini-3.8-flash` 窗口 7 条全软失败、`mistral-medium-3-5`
  窗口 5 条全软失败都印证了这个循环。
  新增判据三条缺一不可：① **模型级**样本（回退到供应商级会把整家连坐）② 样本 ≥ 3 ③ 窗口内
  **一条成功都没有**（`any === n`）。命中则分数 ×0.3，并同步缩放 `partsW`，让 `/api/route`
  展示的分解仍等于真实排序分。
  **只降权、不排除**：池子小时它仍是候选，也仍有恢复路径（成功一次 → `modelQ` 出现 `code=2`
  → 判据自动失效）。这是刻意的 —— 排除会让"池里全是幽灵"直接变成空链，报一个病因错误的
  "模型不在池里"。
  ⚠ 落地时踩了一个坑：第一版把 `no_success` 塞进 `rankInfo` 的 `why`，而档位是
  `why.length ? 1 : 0` —— 等于**顺手把它也降了档位**，`route-invariant` 的"档位不够的排最后"
  当场变红（`ghost-120b` 挤到了 `nano-3b` 前面）。改为只缩放 `partsW`、`demoted` 单独追加，
  档位一个字节不动。

- **Gemini Live 系列不再进池**（`MODEL_KIND_RULES` 加一条 `实时会话端点`）。`gemini-3.1-flash-live-preview`
  在 `usage_log` 里 8 次调用**全是 400**（不是 429 也不是 5xx）—— 400 说明请求形状本身不被接受，
  是 Live API 与 `/chat/completions` 的接口不兼容，不是额度或过载。模式限定"独立的 live 词段"
  （前后是分隔符），避免误伤 `livechat` / `delivery`。实测对当前 74 个配置模型只命中这 1 个、零误伤。
  ⚠ 刻意**没动** `omni` / `gemma`：它们的失败是 429（额度用完），属免费池固有成本，不是模型问题。

### 测试

- `batch4` 新增 [4.6] **5 项**：新鲜的失败观测要报、文案带"分钟前"、过期后不再报、
  且不改 `ok`/`alive`。用 `XIAOJI_PROXY_OBS_TTL_MS=800` 把 TTL 压到 800ms，等 1.3 秒验证。
  已用变异测试确认能真红（把 TTL 判断去掉 → "陈旧观测不再报警"立刻 FAIL）。
- `route-invariant` 新增 [10] **3 项**：零成功模型仍在候选里（不排除）、`demoted` 含 `no_success`、
  且**最快的也不能领跑**。夹具新增 `ghost-120b`（`modelQ` 全软失败码、首字 200ms 最快）。
- `free-eval` 新增 1 项：`live-api-not-chat`（删掉那条规则会立刻红）。

### 验收

本机 `npm test` **887 通过 / 0 失败**（26 套件、零跳过），此前为 878；新增 9 项全部来自上面三条断言。
`/healthz` 浅检仍零网络 I/O（`stale-source-check` 的 <800ms 断言继续绿）。

### 未做（有意）

- **已入池模型的定期可用性复检**：入池探活只探"新增模型"（`!oldOkCheck(old).has(m.id)`），
  所以曾经可用、后来上游下线的模型不会被重新发现 —— 这正是 21 个幽灵的根因。但每次复检要真打
  上游（74 个模型 × 每次 3 个 ≈ 2 天一轮），成本与收益不划算；先用上面那条**零开销**的降权兜住
  "白等往返"，等出现"复检确实能救回一批"的证据再做。
- **`厂商返回异常` 65 次**：逐条核对后确认是 9-10 月的历史数据（413 的 31 条全在 10-05 之前，
  正确分类的那条在 12-05），分类缺陷（`CTX_RE` 漏 `request too large`）后来已修，**不是现行 bug**。

## [1.0.8] - 2026-12-05

修 CI：GitHub Actions 的 5 个 job（ubuntu node 18/20/22、windows node 22、macos node 22）**长期全红**，
而本机一直 878/0。拉回真实日志后定位到 4 处「测试自身只在 Windows 成立」+ 1 处**真实的首字节采样缺陷**。

### 修复

- **首字节 0ms 的样本被当成"没测到"扔掉**（`server.mjs` 的 `recordLatency`）：原判据是
  `if (!ms || ms <= 0) return`，而算首字节用的是 `Date.now()`（1ms 分辨率）—— 回环/同城极快的
  上游真的会测出 0ms。后果不是"少一个样本"：这类厂商的 `modelLatN` 会长期停在 0，`pickChain` 的
  "速度"项永远按无样本打折、`adaptiveHeadMs` 也永远学不到它快（注释里那句"一个样本不能定排名"
  反过来变成了"永远没样本"）。改成 `if (!Number.isFinite(ms) || ms < 0) return`：只丢脏数据，
  0ms 是"比 1ms 还快"的真实测量。**这是本轮唯一的运行时行为改动**（只会让极快厂商的延迟估计更准）。
- **`protocol-test` 只等 `/healthz` 就开跑**：网关启动后的目录扫描会按上游 `/v1/models` 重排 `testp`
  的池，扫描期间还会**用 `ping` 做入池探活**。扫描没落定时发 `model: 'tool-model'` 会被判"没有这个模型"，
  请求根本到不了假上游 —— 于是 `lastBody` 还停在探活那条 `[{"role":"user","content":"ping"}]`，
  整组 tool_use / tool_result / functionResponse 转换断言全红（实测 6 个并发 job 里随机红 2 个，
  本机扫描快所以永远看不到）。两层修：① 开头**按实际池内容等落定**（与文件里"路由组"那段同一口径）；
  ② 三处"读上游 payload"的块改用 `postSettled()` —— 每轮先清空 `lastBody`，直到 200 **且上游确实
  收到多轮消息**才断言（目录刷新窗口里 `tool-model` 仍会短暂拿不到路由，只等池落定不够）。
  断言验的是**转换结果**而非"路由此刻可用"：真把块丢了时 200 + 多轮消息仍成立，断言照样会红。
- **`wl-freshness-check` 在 Linux/macOS 全场景失败**：收尾用的是 `taskkill`（Windows 专有命令），
  在类 Unix 上 `execSync` 抛 ENOENT 被 `catch` 吞掉 → 网关**根本没退出** → 下一个场景撞 `EADDRINUSE`
  （`server.on('error')` 打一行 `[fatal]` 后 `exit 1`）→ `waitRe` 永远等不到，25s 超时。
  表现为场景 2~5 全红、耗时从 8s 涨到 102s。改成 `kill('SIGKILL')` 优先、Windows 再补 `taskkill`
  （与 `stale-source-check` 同一写法）。本地对照实验（把 kill 换成空操作）复现了同样的 7 红。
- **`fail-path-check` 首字节样本不足**：假上游就在本机，回环往返 <1ms，Linux 上首字节直接被测成
  **0ms** → 样本攒不满 3 个 → 「有退路收紧到 6s」的三条断言连带全红（实测发 8 次只记到 2 个，
  且**每次 CI 随机红一个 job**、本机 Windows 却一直绿 —— 因为 Windows 的计时粒度更粗，测不到 0ms）。
  两头加固：假上游正常响应先等 3ms（真实上游不可能 0ms TTFB，是让夹具更接近真实），
  加上面那条 `recordLatency` 修复；再把预热改成"发到达标为止"（上限 8 次）兜底。
- **`autostart-check` 在类 Unix 挂 2 条**：断言 `sh.Run` 的三个参数必须是 `D:\…` 这种 Windows 绝对路径、
  痕迹日志必须是 `logs\autostart.log`。开机自启是 Windows 专有功能，生成器在类 Unix 上输出 POSIX 路径
  是**正确行为**。新增 `checkWin()`：非 Windows 打印 `⊘ …（跳过）` 并计入 `skipped`，
  平台无关的字节断言（纯 ASCII / 无 BOM / CRLF / 转义 / `On Error` 配平）仍然全平台跑。
- **`make-dist --list` 在 Node 18 直接退出**：版本闸门（需要 ≥ 20.15 的 `zlib.crc32`）挡在 `--list` 之前，
  而 `--list` 只算清单、不压包。于是 CI 的 node18 job 上 `startup-files-check` 白挂 8 条便携包白名单断言。
  闸门挪到 `--list` 分支之后 —— 真正的打包动作仍然被挡住。

### 文档

- `docs/testing.md` 新增「跨平台约定（GitHub Actions）」：Windows 专有断言要显式跳过、不要裸用 `taskkill`
  收尾、夹具前置条件要"发到达标为止"、开发脚本的版本闸门不要挡在 `--list` 前面。

### 验收

CI 5 个 job 全绿（此前最近 3 次 run 均为 failure）；本机 `npm test` 878/0 不变。

## [1.0.7] - 2026-12-05

一轮纯前端打磨：让卡片标题重新有层级、把重复信息收口、修掉两处样式 bug。**后端行为零变化**，只动 `dashboard.html`。

### 新增

- **卡片标题字号 14 → 16px**：实测 1208 个文本节点里，正文两档（10.5 / 11.5px）占 99.4%、标题档只有 10 个 ——
  标题与正文只差 2.5px，层级全靠字重硬撑，整页读起来是「一片小字」。新增 `--fs-h:16px` 专给 `.card h2`，
  字号体系由 4 档扩为 5 档（`layout-check` 的 `ALLOWED_FS` 与 `docs/testing.md` 同步）。
  ⚠ 只新增这一档：共用的 `--fs-3`(14px) 未动，logo / 厂商名 / 配置行名 / 弹层标题仍是 14px。

### 修复

- **供应商行「删除」按钮字重不一致**：前四颗是 `.small gray`（`button.gray` 里写了 `font-weight:500`），
  「删除」是 `.small danger`，而 `button.danger` 没写字重 → 继承全局 `button{font-weight:600}`。
  结果 10 行里 10 个「删除」比旁边四颗重一档，成了首屏最扎眼的词。给 `.prow .pops button` 补 `font-weight:500` 统一。
- **变动记录「25 天前前的记录」**：`fmtAgo()` 已返回「25 天前」，模板又拼了一个「前」。

### 优化

- **模型分布汇总改渐进披露**：原版把十几个模型 flex-wrap 成一整片文字流，Top1(9 次) 和末位(1 次) 完全同权，
  还夹着 `nvidia/nvidia/...` 重复前缀。改成竖排一行一个模型、148px 名字列与次数分列，默认只露 Top3、
  其余收进「+N 个模型」可展开；均耗时 / 失败收进悬停；`cleanNm()` 去掉 provider 重复前缀。
- **变动卡合并例行「路由池同步」**：实测 50 条里占 18 条(36%)、同厂商同数量重复 3 次，把真正有信息量的变动稀释了。
  连续且同一时间戳的多条合成一条「2 家厂商 openrouter 14 · Kilo Code 16」，50 行 → 42 行；
  隔离说明「已接入但本次未出现在免费池」曾重复 9 次，一并收进悬停。
- **目录卡加「已接入」标记**：9 家厂商在供应商卡和目录卡各列一遍（同一批白名单的两个视角）。
  不删信息，给已接入的加淡灰「已接入」标记，让厂商名重复读作「索引」而非「两处各说一遍」。
  已接入列表与目录并发加载 → `refresh()` 里按 hostname 集合变化补渲染（避免每 8 秒重建目录 DOM）。
- **未接入厂商 chip 去掉数据源备注**：`Cloudflare Workers AI(封闭名单, 防止烧穿 neuron 额度)` 这类括号里
  是数据源备注、不是厂商名，从 chip 上摘掉（完整名仍在悬停），名字单独截断、数字与「免Key」标记不被截。
- **统一出口长说明指向配置片段**：Claude `/v1/messages`、Gemini `/v1beta`、Ollama `/api/chat` 三条路径
  在配置片段弹层里有更详细版本，首屏不再重复铺一遍。
- **供应商卡 meta 只报异常**：`10 家 · 1 正常 · 8 近期未用` → 去掉「1 正常」（常态、每行徽标已写），
  全正常时显示「全部正常」。
- **目录卡模型名 14 → 11.5px + 厂商标题行淡底**：原模型名与厂商名同号，一屏里清单比标题还抢眼；
  降档后厂商名重新是每组的落点，行高仍固定 32px。标题行加极淡渐变底作分组锚点，纯 background 不占盒高。
- **交互反馈**：按钮按压由 `translateY(1px)` 改为 `scale(.97)` + 底色压深一档；`prefers-reduced-motion`
  下只保留颜色变化、去掉位移；`prefers-contrast: more` 下把低于 WCAG AA 的辅助文字压深。

### 验收

全量 `npm test` **878/0**（26 套件，零跳过）；`layout-check` 双视口 17/17（1200px 两列差 5px、1440px 5px）；
`check-secrets` 110 文件 0 命中；`publish-rules-check` 42/0。

## [1.0.6] - 2026-12-04

把测试闸门最后一处时序假红收口，并加固显式模型名的「用户关掉就不调用」判据。产品行为无变化。

### 修复

- **`batch2-check` 2.6「配置改动后缓存立刻失效」偶发红**：沙箱假上游的 `/v1/models` 只回裸 id `test-model`，
  而 config 里声明了 `test-model / stream-model / bad-model` 三个。启动 3 秒后的目录扫描按 `judgeFree()` 重排池子
  —— 空白名单下没有「上游元数据明确免费」的证据，三个模型全被隔离。于是扫描前取的 `n0`(7) 与扫描后取的 `c`(3)
  跨状态比较，全量负载下扫描晚到就必现假红（单跑却绿，最难查的那种）。
  照 `protocol-test` 的夹具做法修：列出全部三个模型，且每个带 `pricing:{prompt:'0',completion:'0'}`
  （`judgeFree()` 认上游元数据明确免费），扫描前后池子一致；原断言一个字未改，真失效照样红。连跑 4× **55/0**。
- **`autostart-check [11]` 红灯结案**：上一轮连红三次不可复现；本轮单跑 5× + 全量 2× 全绿。
  根因是当时并行做的 spawn 探针（含一个 `&` 后台假服务器）污染环境，不是 guard 缺陷。
  **无法复现的红不定罪** —— 这条教训已写进项目红线。

### 加固

- **`expandExplicit()` 两处 fallback 显式补 `!modelOff()`**：此前靠 `resolveModelId() → providerModels()`
  间接排除 `disabledModels`，结果安全但属隐式依赖 —— 哪天 `resolveModelId` 改成直接返回 id，
  「用户明明关了还照发」就会复活。现在拆前整串判、拆后结果再判，两处 fallback 都显式双判。
  回归 `test/protocol-test.cjs` 已有「关掉 `routerx/free` 后上游收不到 `free`」的断言，79/0。

### 验收

全量 `npm test` 连续两轮 **878/0**（26 套件，零跳过）；`npm run check`、`npm run secrets`（110 文件 0 命中）、
`publish-rules-check` 42/0。代理链路恢复后深检 `proxy.ok=true`、多家上游 200，白名单恢复 24 家。

## [1.0.5] - 2026-12-04

堵上防扣费最后一条会「自己放行」的口子，并修掉两处让测试闸门自己变红的时序问题。零新增运行时文件。

### 修复

- **拉黑复审不再把 HTTP 200 当成功**：`reviewBlocked()` 原先只按状态码定罪（`statusCode < 400` 即 `ok`），
  正文只在 ≥400 时才参与分类；主链用来识破「200+错误体 / 200+空回答」的 `chatBodyProblem()` 在复审路径一次都没调用。
  于是一个因「已转收费 / 已下架」被拉黑的模型，只要上游回 200 包错误体，就会自动解除拉黑、清掉扫描隔离，
  再被池同步放回 auto —— 真实请求可能扣费，而防扣费成绩单数字还变小，看起来像自愈。
  现在复审拿到正文后复用 `chatBodyProblem(text)`：不合格则维持拉黑、顺延复审时间并留下诊断原因；
  ≥400 的 quota/ratelimit/overloaded 分支口径不变。
- **已停用的供应商不再发复审请求**：`reviewBlocked()` 跳过 `enabled === false` 的整家；跳过只会让拉黑标记继续留着，不会误解禁。
- **`batch1-check` 偶发红**：同一端口连续起多个实例时，`kill` 后只固定 `sleep(600)`，而 `waitPort` 只认 `/healthz` 有应答
  —— 旧进程没退干净、新进程 EADDRINUSE 却被当成就绪，红灯还指向被测代码。改为等进程 `exit` 事件，并按 `gateway.pid` 认实例。
- **`protocol-test` 路由组「侥幸绿」**：启动 3 秒后的目录扫描会重排模型池，断言可能抢在它前面拿到 `cands2=1`。
  改为按实际池内容等落定，不再靠时机。

### 新增

- `test/review-check.cjs` **10 项**（独立沙箱 8834/8835）：200+错误体必须继续拉黑、不得回到 `/v1/models`、
  复审原因要留诊断；真恢复的仍要能解禁并回到池里（防「一律不解禁」的假闸门）；已停用供应商不发复审请求；生产配置未碰。
  **先写红测再改代码** —— 修改前 4 条失败精确对应漏洞，修改后 10/0。
- `docs/testing.md` 改用 CI 的同款口径：**项数不写死，以本次 `npm test` 实际输出为准**。
- README 首屏补用户语言 tagline（此前只在仪表盘里）。

### 测试

- 全量 `npm test` **852 通过 / 0 失败**（26 套件；`model-type-check` 本机无目录扫描结果时按既有约定跳过；
  `npm test` 本地直接跑若遇上游数据源断连会出现 `free-eval` 假红 —— 本次实测换回仓库健康白名单后
  `free-eval` 34/0、准确率 18/18；CI 用的是仓库白名单，不受影响）。
- `npm run check`、`npm run secrets`（110 文件 0 命中）通过；便携包重出 37 文件 / 33.8MB，包内版本 1.0.5。
- 运行态由 guard 拉起新进程后三处一致：`/healthz` 1.0.5、`/api/state.guard.total=124`、HTML 中 `guardline` 6 处。

## [1.0.4] - 2026-12-01

回答「为什么不如竞品好用」的最后一公里：把**已经做了但用户看不见的事**摆到页面上，
再把「换成新电脑就能用」变成一份真能发出去的产物。零依赖、零新增运行时文件（除了随包自带的 Node）。

### 新增

- **防扣费成绩单**（仪表盘）：右列「免费模型目录」上方一行绿条，显示「已把 125 个不该进池的模型挡在池外」，
  悬停给出明细（实测撞到计费/下架 13 个 · 未通过免费校验 112 个 · 近 7 天新增 27 个）。
  数据来自 `/api/state.guard`，没有任何新探测、没有新 I/O。为 0 时不显示 —— 不制造「我在保护你」的空话。
  **为什么放在右列、独立成块**：左列本来就比右列高 68px，塞进左列首卡会涨到 114px 触发版面红线；
  塞进目录卡内部会被 `renderCatalog()` 整块重建抹掉（注入假目录后必崩）。
- **便携包**：`npm run portable` 产出 `dist/xiaoji-free-model-portable-<日期>.zip`（约 34MB）。
  内含官方 `node.exe`（22.22.2，MIT）与 `start.vbs`：解压后**双击即可**，
  无黑框、后台起网关、等 `/healthz` 真通了再自动开浏览器。换电脑整文件夹拷走即可，不用装 Node。
  也带 `start.bat` 控制菜单（启动/停止/日志）与便携版 `START-HERE.txt`。
  **为什么不是单文件 exe**：`server.mjs` 有 21 处 `__dirname`（config/assets/logs/dashboard），
  Node SEA 的虚拟文件系统没有真实目录，等于为省一个文件夹重写整个项目；便携文件夹体积一样、零代码改动。
- **启动器优先用自带 Node**：`小鸡开关.bat` 现在先找同目录的 `node\node.exe`，
  找不到才回退到 WorkBuddy 托管版 / PATH。开发机上行为不变。

### 修复

- **成绩单根本没渲染**：第一版把渲染代码写进了 `loadStats()`，而那拉的是 `/api/stats`
  （**没有 `guard` 字段**），条件恒假 → 后端 `total=125`、页面却整行隐藏。
  截图看不出新代码 ⟷ 旧页面的差别，是 `layout-check` 新增的「可见性符合数据」断言当场抓到的：
  它拿 `/api/state.guard` 当期望值，比对 `#guardline` **计算后**的 display。
  ⚠ 只断言「元素存在」没用 —— 元素静态就带 `style="display:none"`。
- **副标题**：从能力罗列换成用户能感知的一句：
  「一个端点接入所有免费模型 · 用光了自动换下一家 · 每个模型都验过是真免费，不会偷偷扣钱」。

### 收尾（2026-12-02，仍属 1.0.4）

- **便携包不再塞源码文档**：zip 里没有 `scripts/`，源码 README + `docs/usage.md` 却有 14 处
  `node scripts/...` 命令（含用户会用的 `setup-client.cjs`）。改用自包含的
  `packaging/README-portable.md`、便携模式跳过 `docs/`、包内 `package.json` 剥掉 `scripts` 段。
  包从 45 文件降到 37 文件 / 33.8MB。
- **`sb-util.cjs --clean` 挂死**：`rmdirRetry` 的 `fs.rmSync(recursive)` 兜底被本机守卫拦下，
  清理静默卡住 4 分钟以上、目录停在中间态。删掉兜底只重试 `rmdirSync`（空目录留着无害）。
  重跑清掉 250 文件 / 11.15MB，`test/` 27MB → 1MB。
- **文档漂移**：ROADMAP 4 处"守护仍未加"更正为已实现且默认不安装；测试项数按实跑修正
  （精简前 873/25、local 73、batch4 29、publish-rules 47、setup-client 32；本节能末尾的 868/25 是技能链移除后的最终值 —— 两个数字都对，只是时间点不同）；README 截图换成合成数据新图。
- **技能包重同步**：从 1.0.0 → 1.0.4，`guardline` 与 `guard` 字段均已进入包内。
- **运行态**：旧进程（1.0.0）被已在运行的守护自动换成 1.0.4，`/api/state.guard.total=125`。
- **移除技能包链路**：已安装的技能目录移入回收站；仓库内删掉 `sync-skill-dist.cjs`、
  `pack-skill.cjs`、`package.json` 的 `skill` 脚本；`docs/publishing.md` 重写为"打包与发布"
  （只留源码包 + 便携包）；`publish-rules-check` 的消费者表同步收缩。
  另外删掉 5 个零引用脚本：`contact-sheet.html`、`imgs-to-svg.py`（依赖已不存在的 .tmp-logos）、
  `shot.cjs`、`webshot.cjs`（一次性视觉复检）、`verify-providers.cjs`（文档无入口）。
  相关历史记录仍在 CHANGELOG / ROADMAP，但不再有悬空路径。

### 测试

- `layout-check` 15 → **17 项**：新增可见性与文案健康度。实测 17/17。
- `startup-files-check` 14 → **33 项**：新增便携包白名单（**不含 config.json / usage_log.json**，
  含 `node/node.exe` + `start.vbs`）、自带 Node 优先级、启动器三件事、说明文件只有一份。
- 便携包自检扫了 45 个文件 0 命中密钥；用包内 `node.exe` 真起过一次网关 `/healthz` 正常。
  ⚠ 本机沙箱拦 `cscript`，`start.vbs` 只能做字节级验证（CRLF / 纯 ASCII / 无 BOM）+ 打包后回读校验。
- 全量 `npm test` **868 通过 / 0 失败**（25 套件，2026-12-02 精简后最终回归）；`layout-check` 另测 17/17；
  `npm run check` 与 `npm run secrets`（115 文件 0 命中）均通过。

## [1.0.3] - 2026-12-01

两个可感知的功能补全，都是把「已经在手上的信息」交出去，不新增依赖、不新增面板。

### 新增

- **`x-xiaoji-trail` 响应头**：回退链的明细。以前只有 `x-xiaoji-attempts: 2` 一个数字，
  用户看到「回退过 2 次」却不知道是哪两家、为什么挂——明细只在 `usage_log` 里，要事后拿
  request id 反查。现在前 3 条原因直接进响应头，让「这次为什么慢」当场可见。
  ⚠ 值必须 `encodeURIComponent`：HTTP 头只能是 ASCII，而原因是中文，不编码 `setHeader` 会直接抛。
  ⚠ 截断要在 encode **之前**，先 encode 再截会把多字节字符切成非法序列。
  完整明细仍以 `usage_log` 为准（头里刻意只放前 3 条、每条 80 字）。
- **思考内容跨协议转发**（Gemini / Ollama）：上游的 `reasoning_content` 以前只用于
  「防空回答」判定、不转发。现在 Gemini 转成 `{text, thought:true}` 的 part（排在正文之前），
  Ollama 转成 `message.thinking`（`content` 留空），流式与非流式都覆盖。
  **OpenAI 协议本来就原样透传字节**，这次补了回归断言防止以后被「顺手转换」弄丢。

### 刻意不做

- **Anthropic 不转 `thinking` block**。它的 thinking block 需要 **signature**，而 signature 由
  Anthropic 侧签发、我们无法为别家的思考内容伪造。硬造一个会被客户端校验拒绝，属于「看起来支持、
  实际更糟」。宁可明确不转，也不给一个会坏的字段。
- **Responses 同理**：`reasoning` item 需要 `encrypted_content`，同样无法伪造。

### 测试

- `protocol-test` 66 → **79 项**（+13）：思考内容四个入口（Gemini 非流式/流式、Ollama 非流式/流式）
  + 两个反断言（思考**不能**混进正文，否则客户端会把思考当答案渲染）+ OpenAI 透传回归
  + **Anthropic 流式工具调用输出**（agent 客户端几乎都走流式，而非流式对了不代表流式也对——
  那条路要自己攒碎片再整块补发，是两段独立代码）。
- `coalesce-retry-check` 24 → **28 项**（+4）：trail 头的存在性、可解码、指出真原因（含 429 与模型名）、
  以及「必须是纯 ASCII」——最后这条守的是「中文没编码会让 `setHeader` 抛异常」。
- 全量 **851 通过 / 0 失败**。

## [1.0.2] - 2026-12-01

修**跨协议工具调用**的一整族缺陷。这是 1.0.1 之后一次针对性排查的结果：
按「输入方向 / 输出方向」把五个协议的转换逐条对照，发现**三个协议的输入方向都在丢工具调用历史**，
且四个位置**此前零测试覆盖** —— 这解释了它们为什么能活到现在。

### 修复

影响面先说清楚：所有通过 `/v1/messages`、`/v1beta/models/…`、`/api/chat` 接入的 **agent 客户端**
（Claude Code、Gemini CLI、Open WebUI 等），只要用到工具调用并需要多轮，**从第一轮之后就会崩** ——
模型看不到上次调了什么工具、返回了什么，表现为"它突然忘了刚才做过什么"或直接重复调用同一个工具。

- **Anthropic：`tool_use` / `tool_result` 被整个丢掉**。`anthropicToOpenAI` 原来是一行 map，
  把每条消息都当纯内容转，而 `blocksToOpenAIContent` 只认 text / image。
  现在 `tool_use` → `assistant.tool_calls[]`（`input` 序列化成 `arguments`，`content` 置 null），
  `tool_result` → **独立的 `role:"tool"` 消息**（带 `tool_call_id`），且保证它紧跟在对应 assistant 之后。
  同一条 user 消息里混着的普通文本仍单独成一条 user，不再被吞掉。
- **Gemini：`functionCall` / `functionResponse` 被整个丢掉**。同一个错误。额外一层：
  Gemini 用 **name** 关联调用与响应、没有 call id，转 `role:"tool"` 时按名字从前面那条 model
  消息回填 `tool_call_id`（回填不上就现造一个，至少不丢整条消息）。
  `functionResponse.response` 是对象，转文本时走 JSON 而不是 `String()`（否则是 `[object Object]`）。
- **Ollama：`role:"tool"` 被降级成 `user`**，`tool_calls` 被丢掉，数组形态的 content 变空串。
  修法同上，另加两处 Ollama 与 OpenAI 的差异：`function.arguments` 是对象要转字符串、
  工具结果用 `tool_name` 关联要回填 id。
- **`/api/tags`（Ollama 的模型列表）漏判供应商 `enabled`**。1.0.1 只修了 `/v1/models`，
  用 Ollama 客户端的用户仍会看到停用那家的模型。现在两处口径一致。

### 测试

- `protocol-test` 43 → **66 项**（+23）。覆盖四个协议的**双向**工具调用转换。
  输入方向的断言一律打在**上游实际收到的 payload** 上 —— 这是关键：块被丢掉之后上游照样返回 200，
  只看网关的返回码完全抓不到（`lastBody` 因此新增在假上游里）。
- 三处修复都做了**变异验证**：禁掉对应分支 → 断言精确变红 → 恢复。失败信息能直接看出病因，
  例如 `[{"role":"user","content":"北京天气怎么样"},{"role":"assistant","content":"我查一下"},{"role":"user","content":"那要不要带伞"}]`
  —— `tool_calls` 消失、`role:"tool"` 整条不见，一眼就是"工具历史丢了"。
- **Responses 协议核对后确认无此问题**：它早就把连续多个 `function_call` 并进同一条 assistant 消息。
  这条不修，但补了说明——同一族问题里，只有它是做对的。

> 记一笔方法论：这一族 bug 的共同特征是**"输入方向没人测"**。之前的 43 项几乎都在验
> "网关返回得对不对"，而丢块的症状是"网关返回得很正常"。**验输出只能证明输出层，验不了输入层。**

## [1.0.1] - 2026-12-01

修两处「关了还在列表里邀请你选」的一致性缺口。只改判定口径，不动路由内核、不新增面板。

### 修复

- **停用的供应商仍出现在 `/v1/models`**。列表循环写的是 `for (const p of CFG.providers)`，没有和路由
  对齐 `p.enabled !== false`（`pickChain` 与候选构建都带这个条件）。后果很具体：用户把整家停用后，
  它家的模型**依然留在客户端下拉框里**，而路由永远跳过它 —— 每次选中都失败，体感是「这家模型全坏了」。
  现在停用即整家从列表消失，重新启用即回来。
  `providerModels()` 对模型级的 `blocked` / `quarantine` / `disabledModels` 过滤本来就是对的，
  这次补的只是供应商级那层。
  ⚠ 刻意**不**过滤 `accountIssueActive()`：它是 12h TTL 的临时认知（Key 无权限 / 接入点路径错），
  路由会自动跳过它并换家，客户端选中也不会真失败；过滤掉反而让用户看不到问题家的存在。
- **浅检 `issues[]` 不报「池子空了」**。把供应商全停用、或模型全关掉之后，`/healthz` 仍回 `ok:true`，
  客户端以为能干活，实际每个请求都失败。深检早有 `enabled.length === 0` 这个判定，但那要真打上游，
  `.bat` 开关与客户端判活都用不上。现在浅检**零 I/O** 也能报出，且**不改 `ok`/`alive` 语义** ——
  否则 `guard.cjs` 只看状态码，会把「活着但没模型」当成「死了」反复重启。

### 测试

- `features-check` 47 → **58 项**（+11）：停用/启用往返、`厂商/模型` 与裸名两条 id 都要消失、
  `auto` 不被筛成空列表、`/api/state` 仍能看见该供应商（否则用户没有入口重新启用）、
  浅检告警的出现与消失、以及 `ok`/`alive` 契约不变。
- 两处修复都做了**变异验证**：禁掉修复 → 断言精确变红 → 恢复。第二次变异还暴露出
  「只禁第一条分支不会红」—— 因为 `else if (!usable)` 在全停用时同样命中，两条互为兜底，
  于是改成禁整个判定块才验出真红。记一笔：**变异要禁到"整条证据链"**，否则会误以为闸门有效。

### 测试稳定性（顺手修掉一条假 FAIL）

`autostart-check` 的 [11] 端到端冒烟会**随机红一条**（有时红「守护把网关拉起了」，有时红「关得掉」）。
根因不在守护，在测试自己的时序配置：

- 它为了跑得快把 `GUARD_COOLDOWN_MS` 压到 **200ms**，而假网关从 `spawn` 到 `listen` 要 200~400ms。
  于是守护拉起第 1 台后，冷却就过了、健康检查还不通，又拉第 2 台 —— 两台抢同一端口，其中一台
  `EADDRINUSE` 崩掉，测试状态随机变乱。
- 「关得掉」那条还叠了一层：它用 `if (!alive()) break` 判「已清空」，而第 2 台是 `detached` 的
  （设计如此：守护退出后网关要继续活着），在守护退出后才 listen 成功 → break 发生在它起来之前
  → 900ms 后它起来了 → 判 FAIL。日志实测：`38.610 拉起 pid=19748` / `38.981 又拉 pid=5392`。

修法是**把冷却调到长于启动时间**（1200ms）而不是放宽断言，settle 改成固定跑满窗口、每轮都杀。
守护侧一行没动 —— 默认 `COOLDOWN_MS=60000` / `TICK_MS=30000`，真实配置下不可能 371ms 内拉两台。
连跑 3 次 **49/0** 稳定。

> 教训：这条假 FAIL 第一次全量时没暴露，是因为它显示 2.6s 跑完 49 项 —— 现在看那个耗时就该起疑
> （[11] 光固定等待就有 3+1.5+2+2.5+0.9 秒）。**测试的耗时异常，和测试的红一样值得追。**

## [1.0.0] - 2026-11-07

**首个正式发布版。** 版本号从这里**重新起算** —— 之前那串 1.0.0 → 1.3.0 是内部迭代编号，
内容完整保留在文末「历史（旧编号）」，一条都没删。

一句话：零依赖、只做 chat 的本地免费模型聚合网关 —— 五协议入口、动态回退链、
四层免费判定、可解释响应头，加 744 项离线自动化测试。

### 防扣费（这是底线，不是功能）

- 四层免费判定：`deny` / `not-chat` / `promo-expired` / 元数据 / 白名单 / 匿名免费 / 关闭列表 / 规则。
- `/api/providers` **不再无条件信任客户端声称的 `picked`**：只放行服务端 30 分钟内真实扫到过的 id，
  其余一律过 `gateUnverifiedModels` 隔离 —— 否则一个 `{"models":["gpt-4o"]}` 就能把收费模型塞进 auto 池。
- 判「这个模型能不能用」必须 `isBlocked` + `modelOff` **一起**判：只看前者会出现
  「用户明明关了它，还在产生调用」。
- 停更熔断 + 304 短路让位 + 失败源沿用只认本轮 `hostSources`：过期的免费证据不许被无限期沿用。

### 安全

- Host **整串锚定**（`127.attacker.com` 不再被当成环回，防 DNS rebinding）。
- 非环回监听时 `/` 不再免鉴权下发明文网关 Key。
- `/api/state` 不回传 provider 自定义 `headers`（那里常放 Authorization）。
- 发布链判据统一到 `scripts/publish-rules.cjs`，并由 `test/publish-rules-check.cjs`（43 项）守着 ——
  「唯一判据来源」以前只写在注释里，实测已经漂成三份。

### 可靠性

- 流式请求遇 `200 + JSON` 按**上游实际 content-type** 判定，不再把错误体当成功透传。
- 对冲落败方在三个 await 点后都检查取消，结算前再兜一次。
- 顶层 catch / `json()` 查 `headersSent` / 客户端断开记 499 而不是 `STATS.fail++`。
- 白名单：失败源沿用、停更绕缓存复验、匿名转正不被重建抹掉、`POST /api/whitelist/sync?force=1` 手动重建。

### 接入与运维

- `scripts/setup-client.cjs`：一键接入 Claude Code / Gemini CLI / Codex CLI
  （默认 dry-run、写前备份、可逆、Codex 不落明文 Key）。
- `/healthz` 浅检（**零网络 I/O**）+ `?deep=1` 深检；`/api/state.configWriteError` 暴露异步写盘失败。
- `scripts/autostart.cjs`：Windows 开机自启（启动文件夹 + `.vbs`，不用计划任务）。

### 测试

- 离线 **744 项 / 25 个套件**（零 Key、零网络，CI 可跑）；
  本机 **71 项**（需 8787 + Edge）；联网组需真实 Key + 代理。

### 兼容性

- `config.json` 形状不变（`configVersion: 2`），从旧版本升上来不用改配置。

## 历史（旧编号 1.0.0 – 1.3.0）

> 下面是**重新起算之前**的内部迭代记录，编号与上面的 1.0.0 无关，保留只为不丢信息。

### [1.3.0] - 2026-11-07

这一版来自一次**全量代码排查**。不是加功能，而是把「注释声称的保护」与「实际代码」
逐条对齐 —— 清掉 20 余处真实缺陷，每一处都补上能真红的反断言。
判定标准只有一条：**状态必须是观察到的，不能是编的。**

#### Security

- **Host 白名单前缀匹配可被 DNS rebinding 绕过**：`/^(127\.|localhost$|...)/` 对 `127.`
  只判前缀，`Host: 127.attacker.com` 能过闸；浏览器认为同源，CORS 根本不参与。改为整串锚定。
- **非环回监听时 `/` 免鉴权下发明文网关 Key**：`HOST=0.0.0.0` 是 Docker/NAS 的官方用法，
  原来任何人 `GET /` 就能拿到 Key，再用它调 `/api/config/export` 取走全部供应商 Key。
  现在非环回必须带网关 Key（`/?key=`）或管理令牌才能拿到注入版页面。
- **`/api/state` 随 `...p` 回传 provider 自定义 `headers`**（常放 Authorization / api-key）。
  前端从不消费它，直接不回传。
- **密钥判据三份抄写且已漂移**（Groq `{20,}` vs `{30,}`、OpenRouter hex vs alnum、
  `Bearer` / Perplexity 各缺一处）→ 统一到 `scripts/publish-rules.cjs` 单一来源。
- **`check-secrets --staged` 在 git 不可用时 exit 0**：闸门一个文件都没扫却判"干净"。
  安全闸门的失败模式必须是红，改为 exit 1。
- **前端两处未转义注入**：代理地址（`PROXY_ADDR`）与供应商 `id`（拼进 `id` 属性）。
- **`make-dist` 出包前只查密钥、不查个人信息，也不做去敏**：42 个文件的包里带着十几处
  `用户原话"…"` / `用户要求…` 这类归属措辞，闸门却是绿的。这个包是**直接发给别人**的，
  与技能包同一类暴露面。现在按 `publish-rules.cjs` 的 `SANITIZE` 对包内文本去敏
  （只改副本、不动源文件），并补查 `PERSONAL_RES`。
- **`make-dist` 自检失败时回显命中原文前 10 个字符**：输出常被贴进 Issue，等于把网关 Key
  的前几位抄出去。改为只报特征名（与 `pack-skill` 的口径对齐）。
- **违禁文件名 `^config\.json$` 挡不住 `config.json.bak`**：而"手工备份一份配置"正是最常见
  的动作，备份里同样是明文 Key。放宽成「config.json 及其任何后缀」。
- **`make-dist` 还留着第二份 `FORBIDDEN_NAME`**（已漂成 `^config\.json` 缺 `$`）：
  `publish-rules.cjs` 自称"唯一判据来源"却只管住了密钥那半，文件名这半仍是两份。

#### Fixed

- **流式请求遇 `200 + JSON` 两条体检分支都不进**：请求 `stream:true`、上游忽略它回
  `application/json` 时，`!payload.stream` 与「是 SSE」都不成立 → `200+{error}` 被
  `markOk` 并原样 200 转发。改为按上游实际 content-type 判定，非 SSE 一律走正文体检。
- **对冲落败方在 await 之后仍记成功**：`st.cancelled` 只在 `forward()` 开头检查一次，
  落败方在 `readBody` / `peekStreamHead` 期间被取消后仍会 `markOk`、`STATS.success++`、
  写会话粘性（对冲越快错得越多）。三个 await 点后各补一次检查，结算前再兜一次。
- **`readBody` 在 `destroy()` 时 promise 永不 settle**：只监听 `end`/`error`，而主动
  destroy 只 emit `close`/`aborted` → 每次对冲泄漏一份闭包与响应对象。
- **顶层无 catch，异常请求永远不结束**：`createServer` 的 async 回调没有兜底，try 之外
  抛错只留一条 unhandledRejection，客户端挂到超时。加顶层 try/catch 并回明确错误体。
- **`json()` 不查 `headersSent`**：流式进行中写错误会抛 `ERR_HTTP_HEADERS_SENT` 并被吞，
  既不写错误也不结束响应。改为结束响应，让"截断"可见。
- **客户端断开仍 `STATS.fail++`**：同一请求在窗口指标里是 abort、在累计指标里是 fail。
  改为抛 499 `client_closed`，由上层统一记 abort。
- **304 短路跳过停更熔断**：源一直回 304 时正文不变、日期却随时间变老，
  `sourceStaleDays` / 绕缓存复验 / 熔断整段不可达 —— 过期的免费证据被无限期沿用。
  短路前增加「快照里已有源按今天算停更」判据。
- **停更熔断不计入 `degradedSources`**：熔断轮名单残缺，下一轮各源回 304 时
  `prevWasDegraded=false` → 短路把残缺名单当成"最新"钉死。熔断也记进降级。
- **免 Key 实测转正的厂商被重建抹掉**：`anon` 继承只遍历本轮 `merged`，转正 host 本来
  就不在任何源里 → 每次重建丢一次。现在按上一轮 `hosts` 的 `anon` 标记补回。
- **`/api/providers` 无条件信任客户端声称的 `picked`**：`POST {"models":["gpt-4o"]}`
  可绕过免费闸门把收费模型塞进 auto 池（而全池体检对静默计费是瞎的）。改为只放行
  服务端刚在 `/api/fetchfree` 真实拉到过的 id（30 分钟 TTL），拿不出证据的一律隔离。
- **入池探活只拦 `isBlocked`**：401/403/404 时 `markFail` 不拉黑，模型照样进 auto 池，
  注释「验账号可调再入池」不成立。改为写入 `quarantine` 待下次扫描复验（429/5xx 不动，
  避免把暂时限流误杀成永久隔离）。
- **解除拉黑不清扫描隔离**：`reviewBlocked` 删了 `blocked` 但 `quarantine` 还在，
  池同步仍排除它，注释「自动放回池」不成立。
- **`sourceStaleDays` 的 NaN 与 `nowMs=0`**：非法日期（如 `0000-00-00`）返回 NaN，
  使 `<=14` 与 `>14` 同时为 false；`nowMs || Date.now()` 会把 epoch 悄悄换成"现在"。
- **`toast(..., 0)` 的「常驻告警」立即消失**：`0` 交给 `setTimeout` 等于下一轮事件循环
  就移除 —— 配置损坏 / Key 未注入 / 端口待重启三条最该被看见的告警全中招。
- **`run-all` 退出码只看子进程 code**：套件打印「3 通过 / 2 失败」却 exit 0 时 CI 是绿的。
- **`promo-page-check` 在 offline 组里真抓外网**：与 CI「不碰外网」冲突，无网时打一行
  SKIP 却仍计通过 —— 一条永远不执行的断言比没有更糟。移到 online 组。
- **`setup-client-check` 一条断言恒真**（`|| !/FAIL/.test(again)`），并新增
  「重复 apply 不产生新备份（即真的没写盘）」这条能真红的反断言。
- **`fetch-vendor-logos` 会把 26 个精选 logo 全部重下并覆盖**：`manifest.json` 早已改成
  手写结构 `{_comment, _brand_color_script, vendors:{…}}`，脚本仍按扁平表读 → `prev['groq']`
  永远是 undefined，"保留已有、只补缺"实际变成"全部覆盖"（sensenova 是手绘的 4 个 rect、
  zhipu 是真矢量，重下只会退化成 favicon 位图），写回时还会把 `vendors` 整层包装丢掉。
  现在两种形状都认、已有且文件在盘上就一个字节都不动、没有增删就不写盘（避免把
  手写对齐排版整份重排成 132 行格式 diff）。
- **`verify-providers` 用 `/"choices"/.test(text)` 判成功**：比"只看 HTTP 200"更糟 ——
  错误体里只要提到 `choices` 就算通过（`{"error":{"message":"model not found, choices…"}}`
  实测被判成功）。改为解析结构：有 `error` 即失败、`choices[0]` 既无内容也无
  `finish_reason` 即失败（`max_tokens=5` 时正常回答常是空 content + `finish_reason=length`，
  所以后者也算证据）。7 条判据用真实源码逐条验过。
- **`scripts/start.sh logs` 在 `logs/` 不存在时直接退出**：目录由服务端首启创建，
  从没启动过时 `touch` 失败，`set -e` 让整个脚本死在 touch 上，报错看不出真正原因。
- **`shot.cjs` / `webshot.cjs` 异常路径泄漏 headless Edge**：只有"成功"和"选择器没匹配到"
  两处 `kill`，其余任何一处抛错（CDP 超时 / evaluate 异常 / 写盘失败）都会把 Edge 永久
  留在后台 —— 不占端口却吃几百 MB。改为 `try/finally` 收尾，并对"元素尺寸为 0"
  （折叠面板没展开）给出人话报错，而不是让 `captureScreenshot` 抛底层错误。
- **`fetch-vendor-logos` 的代理注释是错的**：Node 内置 `fetch`（undici）**不读**
  `HTTP(S)_PROXY`，只有 Node ≥24 且显式设 `NODE_USE_ENV_PROXY=1` 才生效。原来设了
  `process.env.HTTPS_PROXY` 就当"走代理了"，实际一个请求都没走。现在检测到代理变量时
  明说"本版 fetch 不会走它"。
- **`dashboard.html` 的 `refresh()` 没有并发序号**：四个触发点（首屏 / 8 秒轮询 /
  切回前台 / 写操作后）可能重叠，"先发但慢"的那份响应会后到并把新数据盖回旧值 ——
  表现为偶发闪回（`LAST` 少一家、告警闪一下又消失），8 秒后自愈，极难复现。
  现在按序号丢弃过期响应，连 `setLive` 都不做。

#### Added

- **`POST /api/whitelist/sync?force=1`**：跳过「源没变就沿用」的短路，强制按各源当前
  内容重建一次。用于「名单看着少了几家、但源都回 304」——没有它只能删快照或等源更新。
  只绕过短路，**不绕过**停更熔断与免费闸门。
- `/api/state` 新增 `configWriteError`：异步写盘失败（磁盘满 / 只读）时管理接口早已回 200，
  用户只能从这里知道"其实没存上"。
- **`test/publish-rules-check.cjs`（43 项）**：把"判据只有一份""去敏不许伤品牌名"
  "自检不许回显命中原文"这三件原本**只写在注释里**的事变成会报红的断言。
  其中"品牌名"那条是本机特有陷阱 —— 系统用户名恰好也叫 `xiaoji`，裸词替换会把
  `xiaoji-launcher.vbs` 改坏而自检照样"通过"（包装上去起不来）。
  已用变异测试验证：往 `make-dist.cjs` 注入一份重复判据，本套件立刻红。

#### Changed

- 离线组扩到 **25 个套件 / 744 项**（原 24 / 701）。
- `test/stale-source-check.cjs` 扩到四阶段 **32 项**：新增「源全回 304 但已停更时短路
  必须让位」「停更源的旧厂商没有借短路留在名单里」「健康源不被误伤」「熔断记 degraded」。
- `test/protocol-test.cjs` **43 项**：新增「流式请求遇 200+JSON 错误体 → 502」与
  「同形态但正文合法 → 仍放行」一对反断言。
- `test/gate-check.cjs` **29 项**：新增「伪造 picked 被 400 拒绝且不创建供应商」。
- `test/setup-client-check.cjs` **32 项**。
- `docs/publishing.md` 第 3 条判据不再把内部目录名写成可 grep 的字面路径
  （`make-dist` 现在真的会查个人信息，文档自己得先过闸门）。

### [1.2.9] - 2026-11-07

这一版源自一次对标盘点（FreeLLMAPI / Magpie 等）。结论是**路由内核、五协议、动态回退链、
可解释响应头、零依赖自动化测试并不落后**；真正欠账的是「可信度与接入的最后一公里」。
按用户定的边界「尽量对标，但日常用不到的不做」，只补三件日常真会用到的事，
不追 34 家 / 635 endpoint 的规模，也不做多模态、插件、桌面端、订阅账号、多租户。

#### Added

- **Agent 一键接入**（`scripts/setup-client.cjs`）。对标 Magpie 的"替你改各 Agent 原生配置"：
  之前仪表盘只给七套复制片段，用户还得自己找到配置文件手填。现在扫描本机**确实装了**的
  Claude Code / Gemini CLI / Codex CLI，`--apply` 直接写入，`--remove` 只撤自己的键。
  安全边界全部做成反断言：默认预演一个字节都不写、未安装的客户端绝不凭空造目录、
  用户原有顶层键与 env 键一律保留、Codex 的 TOML 块只出现一次且不落明文 Key、
  写前 `.bak.<时间戳>` 备份、重复执行幂等、坏 JSON 明确拒绝且文件保持原样。
  Codex 用 `env_key = "XIAOJI_GATEWAY_KEY"` 让 shell 提供凭据，不把 Key 写进文件。
  回归 `test/setup-client-check.cjs`（31 项，临时 HOME，不碰真实目录、不占端口）。

- **`GET /healthz` 浅检回 `issues[]`**：把「代理上次探活不通 / 白名单源降级 / 本轮名单较上轮缩水」
  这几类最容易被误读成"网关坏了"的首要故障聚成可读短句。`/api/state` 的
  `ruleset.whitelist` 同步暴露 `droppedHosts` 与 `degradedSources`。

#### Fixed

- **缓存里的旧日期被当成"上游停更"，整源熔断。** `sourceStaleDays()` 判的是**正文里声明的日期**，
  但正文可能是 CDN / 代理缓存的旧副本 —— 此时"停更 17 天"说的是"这份缓存 17 天没换"。
  实测 11-07 白名单从 26 家掉到 12 家约 11.5 小时，源状态却全是正常的。
  现在 freellm 无条件请求带 `cache-control: no-cache` + query 破缓存；且在**即将熔断前**
  再发一次无条件请求复核，日期变新鲜就按新鲜源合并（日志明确写出"绕缓存复验"）。
  ⚠ 复验失败或复核后仍陈旧 → 维持原判，**1.2.8「停更源不沿用旧数据」的防扣费红线一点没动**。

- **熔断轮把归属知识一起抹掉。** `hosts` / `hostSources` 每轮从零重建；上游某个源本轮
  没收录某家时，它曾贡献过谁的记忆就消失了，之后即使只是普通「拉取失败」，
  1.2.8 的沿用防线也查不到该沿用谁（实测 `hostSources` 从 54 条被抹到 19 条）。
  新增 `contributionHistory`（只增不减的**诊断**账本）与 `droppedHosts`（名单缩水可见）。
  ⚠ 失败源沿用**仍然只查本轮生效的 `hostSources`**，所以被停更排除的厂商绝不会因为它复活。

- **`MANUAL_WHITELIST` 补回两家兜底**（`generativelanguage.googleapis.com` 保留 `hybrid: true`、
  `api.siliconflow.cn`）。沿用 2026-09 mnfst 停更时的同一先例：这不是判定免费，
  只是不让单一 README 的收录范围波动把已接入厂商抹掉；仍走封闭名单，真免费判定照旧由
  `gateUnverifiedModels` / `sweepPool` / 每日复审把守。

- **`probeProxyAlive()` 的 60s 缓存从来没命中过。** 存进去的是 `host:port`（展示值），
  命中判断却拿它跟完整代理 URL 比 → 每次 `/api/state` 轮询都真发一次 TCP 探测，
  而注释写着"每 60 秒才探一次"。把缓存 key 与展示 addr 拆成两个字段。
  又一处**"状态是编的，不是观察到的"**。

- **`/healthz` 浅检第一版在请求路径里 `await probeProxy()`**，代理不通时要阻塞 2.5s，
  破坏了"浅检秒回、不依赖外网"的既有承诺（它是 `.bat` 开关与客户端判活的唯一依据）。
  现在改为只消费 `_proxyAlive` 里**已观测到**的结果，绝不临时发起探测；
  `test/batch4-check.cjs` 与 `stale-source-check.cjs` 各有耗时/契约反断言守着。

- **`test/free-eval.cjs` 前置条件把数据临时缺席说成"该更新 CASES"**。
  这次事故里三个源状态全正常，只是上游本轮没收录 gemini / siliconflow，
  提示却催人去改测试用例 —— 改了就等于抹掉一条回归。现在按「降级 → 缩水 → 需核对」
  分级给提示，把"上游真的变了"降为核对完才轮到的最后一种可能。

#### Changed

- `test/stale-source-check.cjs` 扩到三阶段 28 项：新增「缓存陈旧 → 复验救回」
  「真停更源复验后仍不合并」「归属历史跨熔断轮仍在」「名单缩水可见」等断言；
  顺带在同一个网关上验 `/healthz issues[]` 契约与浅检 <800ms。
- `scripts/sync-skill-dist.cjs` 同步 `setup-client.cjs`（避免技能包"写了支持却没有文件"）；
  `README.md` / `docs/usage.md` / `docs/api.md` / `docs/testing.md` 同步更新。
- `test/model-type-check.cjs` 的 `AMD MinerU 已排除` 改三态 + 补一条不依赖模型名的通用反断言
  （上游下架模型造成的假红，见上）。

#### 验收

- `npm test`：**703 通过 / 0 失败**，26 个套件全绿，exit 0（含新增 31 项、扩容到 28 项的
  停更源三阶段、以及 `model-type-check` 的 24 项）。
- `npm run check`、`scripts/check-secrets.cjs`（111 文件 0 命中）、
  `scripts/sync-skill-dist.cjs --check`（密钥与个人信息 0 命中）全部通过。
- 技能包已同步到 v1.2.9 并验过包内脚本语法与 `xiaoji-launcher.vbs` 原文件名。

> ⚠ 改动在 `server.mjs` 里，**需要重启网关才生效**。本次全量回归时本机 8787 未监听；
> 按红线不在生产目录裸起临时网关，所以「网关在跑时整组连跑」仍欠一次复验（详见 ROADMAP）。

#### 明确不做（对标取舍，详见 ROADMAP）

MCP server、多模态端点、插件 / middleware、订阅账号聚合、Keychain 发现、隐私脱敏本地模型、
桌面托盘、60 语言 / RTL、自更新、LAN 多租户、计费、34 家 / 635 endpoint 规模竞赛。
**「网关中途静默死亡」的存活守护仍未加** —— 它是新增常驻进程，按既有约定须先经用户确认。

### [1.2.8] - 2026-10-29

这一版没有新面板、没有新开关。修的是**一个数据源的抖动会永久削掉半张白名单**，
以及一件用户明确要的运维小事（开机自启）。

#### Fixed

- **一家上游源拉取失败，它贡献的厂商会被整个丢掉，而且再也回不来。**
  `syncUpstreamWhitelist()` 里源 `rejected` 就 `continue`，该源这一轮的 hosts **一个都不合并** ——
  但同一段代码的注释明写着"候选沿用上一轮"，两处口径不一致。
  实测一次 freellm 的 TLS 断连（`Client network socket disconnected…`）把 hosts 从 **26 家削到 12 家**，
  丢的 14 家全是它的（gemini / zhipu / cohere / kilo / ollama …）。

- **更麻烦的是第二层：削掉之后不会自愈。**
  白名单有"各源都没变就沿用现有名单"的短路（这是 30 分钟一轮同步的前提，不能删）。
  可那个短路只看"这一轮变没变"，不看"现有名单是不是健全的" ——
  于是残缺的 12 家被当成"当前正确状态"锁死，日志每 30 分钟打印一次 `沿用现有名单 12 家`，
  看起来一切正常。**故障期间没有任何红色**，只有 `free-eval` 的 5 条断言在喊。
  修法两处：① 失败源按上一轮记录的 `hostSources` **把它贡献的厂商沿用回来**（不丢知识、也不扩大范围），
  并记进 `degradedSources`；② 短路前先看 `degradedSources` ——
  名单是在"有源缺数据"时建的，**这一轮强制重建**。
  ⚠ 沿用只对"拉取失败"生效，**不对"停更熔断"生效**：停更源是"上游真的不更新了"，
  沿用它的旧数据等于把过期信息当新鲜的（`test/stale-source-check.cjs` 里有专门的反断言）。

- **`fetchTextAuto()` 的报错只说了后一条腿。** 直连和代理都试过，但只把代理那次异常抛出去，
  于是日志写着"代理坏了"、而 `curl` 与独立 Node 脚本都 200。现在两条腿的错因都带上：
  `直连失败(ENOENT)；代理 http://… 也失败(…)`。这条修完才发现真实情况是**直连不通、代理是好的**，
  之前的判断正好反了 —— 掩盖一半失败的报错比不报更贵。

#### Added

- **开机自启（Windows，登录时启动）**：`node scripts/autostart.cjs install|status|uninstall`。
  写的是**启动文件夹**里一个 `.vbs`，不需要管理员权限，卸载就是删掉它。
  刻意不用计划任务：要 `schtasks.exe`（常被杀软拦，而"装不上"的表现是**你以为开了其实没开**），
  且会跑成 SYSTEM 进程、把 `config.json` 写成 SYSTEM 所有，之后用户自己双击开关反而写不进去。
  启动前先探 `/healthz`，已经活着就什么都不做（不撞端口）。
  **痕迹日志 `logs/autostart.log`**：每次登录追加一行时间 + `alive=` ——
  自启项坏掉是**静默失败**（不报错、不留日志、没有退出码），没有这行就无法区分"跑过"和"从没跑过"。

- **`test/autostart-check.cjs`（18 项，纯离线）**：验的是**字节**不是行为，因为那类故障没有任何
  运行时信号可抓。核心那条：`sh.Run` 里的 `""…""` 是 **VBScript** 的双引号转义，
  第一版按 shell 习惯写成 `"path"`，生成出来是 `sh.Run "wscript.exe "C:\…"" , 0, False`
  —— 整行语法错误，登录时静默不启动。另外还比对"已安装的那一份与生成器是否字节一致"，
  防止机器上留着旧的坏版本。

#### Changed

- `docs/usage.md` 里"**不做开机自启，一切启停都由你手动决定**"这句删掉了 —— 它曾经是设计边界，
  现在与事实相反。取而代之的是一节"开机自启（可选，默认关闭）"，写清语义是**登录后**启动
  （不是"开机就起、登录前可用"），以及怎么排查"开了没起来"。
- `scripts/autostart.cjs` 同步进技能包（`assets/gateway/scripts/`），
  免得技能包里写着支持自启、却没有那个文件。

### [1.2.7] - 2026-10-27

#### Fixed

- **`openrouter/free` 从来没真正生效过 —— 被我们自己拆错了模型名。**
  `expandExplicit()` 把 `厂商/模型` 拆成 `pname` + `m`，而聚合器的免费路由器 id 恰好**以厂商名开头**
  （`openrouter/free`），于是被拆成 provider=`openrouter` / model=`free`，上游收到的是 `free`，
  回 `404 No endpoints available for openrouter/free`。
  **误判成上游故障的过程**：面板显示 404、直连同一个 id 却能通（分别路由到
  `nvidia/nemotron-3.5-lightning:free` 和 `dots-studio/dots-3-note-preview:free`）——
  证据只有"网关这条路上是 404"。
  **怎么发现的**：查 `config.json` 的失败记账，模型 id 写的是 `free` 而不是 `openrouter/free` ——
  记账的 id 就是发给上游的 id。
  修法：拆完之后**先判"整串是否就是这家池里的模型 id"**，是就用整串；不是才走原来的
  "照原名发给上游"（那是尝鲜池外新模型的入口，不能删）。
  影响面只有"厂商名恰好是某家 provider 名"的路由型 id（`openrouter/free` 这一类）；
  `kilo-auto/free` 这种拆出来对不上任何厂商的写法，本来就走最后一层整串兜底，不受影响。

- **用户取消勾选的模型，显式点名 `厂商/模型` 时照样会被调用**（顺着上一条挖出来的）。
  `expandExplicit()` 判"这个模型能不能用"用的是 `isBlocked()`，而它**只看自动拉黑**
  （实测计费/下架，每天会自动复审、可能自己解除），**不看 `disabledModels`**（用户在仪表盘
  取消勾选，只能由用户自己勾回来）。于是取消勾选之后 `resolveModelId()` 返回 null，
  代码掉进 `resolveModelId(p, m) || m` 把裸 id 原样发出去 —— 关了还产生调用。
  修法：拆出独立的 `modelOff()` 专门判用户勾选，并在**两处**都用上：
  ①拆之前先用整串判（模型被关掉后已不在 `providerModels` 里，此时再解析就晚了）；
  ②解析出最终要发的 id 后再判一次（覆盖 `m` 那一层）。
  回归：`test/protocol-test.cjs` 里两条新断言直接盯**上游真实收到的 model 字符串**
  （这种情况网关可能回 200，看状态码抓不住），分别覆盖 `routerx/free` 与普通 id。
  **验证**：`openrouter/free` 经网关 200，三次分别落到 `cohere/north-mini-code:free`、
  `poolside/laguna-xs-2.1:free`、`dots-studio/dots-3-note-preview:free`，最后一次
  `finish_reason=stop`、内容 `1+1 等于 2`。

### [1.2.6] - 2026-10-27

#### Changed

- **openrouter 仍然逐个枚举 `:free` 模型，但「默认开」只留 `openrouter/free`。**
  官方元数据里它是 **Free Models Router**（`pricing: 0/0`，"从在架的免费模型里随机挑一个"）——
  一个 id 就覆盖这家全部免费模型，所以没必要默认把 17 个 `:free` 模型全部打开。
  **枚举保留**：点名某个具体模型是合法需求（"就用 gemma 写代码"），
  收窄的只是 auto 池里**新面孔**的默认状态。
  实现上只作用于**新出现**的模型（不在上一轮池子里的）：老模型的开关是用户自己拨的，
  每轮重设等于跟用户打架。新模型进 `disabledModels` 并写明原因，面板上仍可一键打开。
  ⚠ 顺带的好处：被默认关掉的模型不进每日全池体检，少烧一份免费额度。
  **验证**（沙箱 + 假上游，构造"新面孔"）：池子 `['openrouter/free','vendor/brand-new:free']`
  两个都在、新面孔自动进 `disabledModels`、路由器保持开启、老模型未被误关。

### [1.2.5] - 2026-10-27

跟着上游两个项目 10-25/10-26 的更新各学一条。三条改动都不新增面板、不新增开关 —— 全是"状态是编的"
这类问题的收口。

#### Fixed

- **freellm 源把"截断的模型 id"收进了白名单。** 上游 README 2026-10-25 做了一轮"移动端加固"，
  副作用是表格里的长 id 被截成 `xxx-re..`（实测 `nvidia/nemotron-3-nano-omni-30b-a3b-re..`）。
  这种 id 拿去请求必然 404：白烧一次回退，还会以"白名单里的模型"身份出现在面板上 —— 名字本身就是错的。
  同时上游把"退役/弃用"写进了 id（`glm-4-5-flash-retirement-announced`、
  `zai-glm-4-7-deprecated-aug-2026`），那是状态标记，不是能调用的模型名。
  已在解析处加两条过滤（`FREELLM_TRUNCATED_RE` / `FREELLM_STATUS_ID_RE`），宁可漏收一个。
  **验证**：沙箱里真跑一轮同步，同一份上游数据下脏 id 从 3 条降到 **0**，厂商仍是 26 家、
  模型 79 → 87（上游这轮确实新增了 `poolside/laguna-s-2.1:free`、`z-ai/glm-5.2`、
  `deepseek-v3-2-preview`、`gpt-oss:120b` 等）。

- **200 + 合法 JSON + 空回答，被当成了成功。** 这是"状态是编的"第三次同类事故：
  前两次是 `200+{error}`（非流式）和 `200+SSE error`（流式），都修了；剩下这一种
  `{choices:[{message:{content:""},finish_reason:"stop"}]}` 会原样转发给用户 ——
  用户拿到空回答，网关记 `ok:true` 且**不换下一家**。
  判据刻意收窄，三个条件同时成立才判失败：`finish_reason=stop`（模型自己说完，不是被
  `max_tokens` 截断、也不是风控拦下）+ 无正文 + 无工具调用 / 无思维链 / 无 refusal。
  所以 `finish_reason=length` 的空串照旧放行（那本来就合法，误杀会把正常模型踢出链）。
  `protocol-test` 里补了一正一反两条断言。

#### Security

- **Host 头白名单，堵住 DNS rebinding。** `/api/*` 刻意不加 CORS 头（防跨域偷 Key），
  但那只挡住"跨域读响应"：攻击者把自己的域名解析到 127.0.0.1，浏览器就认为请求**同源**，
  CORS 形同不存在 —— 而 `/api/config/export` 回的是**明文 Key**，`/api/providers` 能改配置。
  rebinding 时 Host 头必然是攻击者的域名，所以它就是唯一可靠的判据。
  只在网关绑环回（默认）时启用；`HOST` 被显式改成 `0.0.0.0`/局域网地址时不拦（那种部署本来就要
  用别的域名访问）；缺 Host 头（HTTP/1.0 裸客户端）放行 —— 没有 Host 就没有浏览器，也就没有这条路。
  **验证**：`Host: 127.0.0.1` / `localhost` → 200，`Host: evil.example.com`（带不带端口）→ 403。

### [1.2.4] - 2026-10-25

#### Changed

- **「发现更多免费厂商」改成默认展开。** 2026-09-25 曾刻意默认收起，理由是"展开态会把所在列顶得比
  另一列高一截"，但那条理由的两个前提现在都不成立了：
  - 当时这张卡在**右列**，而它后来被搬到左列（左列是"厂商维度"：已接入 → 还没接入）；
  - 当时目录只有 28 个模型，现在真实目录是 8 家 / 70 个模型。

  2026-10-25 用真数据实测：**收起态左列反而比右列矮 276~293px**（1200px 下 1499/1775、
  1440px 下 1517/1810），展开后两列差 48~56px —— **展开才是补齐缺口的那个方向**，
  收起态正是让左列空出一大块的原因。内容量本身有硬上限（未接入 12 家 + 「+N 家」chip、
  候选 5 行 + 搜索框），不会随数据无限长。
  `OPEN_BOX` 初始就带 `'discov'`，且与 `#discov-b` 的初始 `display` 保持一致 ——
  只改一边会出现"文案说收起、内容却开着"的自相矛盾（文案读的就是这个 Set）。

#### Fixed

- **`layout-check` 的版面基准偏了 347px（60px 红线的 5.8 倍），两个方向都判错。**
  它的目录样本还是 2026-09-26 的：7 家里 **2 家 0 模型**（empero / sensenova），等于 5 个满块；
  而真实目录是 8 家全部有模型。目录卡实测 **831px（旧样本）vs 1178px（真实）**。
  后果是上面那条改动被它报成 403px FAIL（真实页面是 56px 齐平），而"左列空出 300px"这种
  真问题它反而不一定抓得到 —— **基准本身偏了，断言就没有意义**。
  已按真实结构重做样本（8 家、每家 ≥1 模型、保留长名/失败家/限时活动/失效模型/`+N` 折叠），
  重做后目录卡 1177px（真实 1178px）。
  ⚠ 顺带删掉了样本里的 0 模型家：现实里已不存在这种厂商，留着会让基准偏高约 40px。
- **「发现更多免费厂商」的内容也钉进 `PROBE`。** 它现在默认展开、高度直接进左列（今天 406px），
  而这个数字随白名单同步与候选巡检浮动 —— 不钉的话又会回到"源数据会飘，每次调参都在掷骰子"。
  取样尺度按 2026-10-25 的真实值（未接入 15 家 / 候选 49 家），内容全是假厂商名
  （这里量的是版面，不是"名单里到底有谁"）。

  **反断言做过了**：把 `#discov-b` 临时改回 `display:none`，两列差 293px / 276px、报 2 红 ——
  证明这道闸门现在会主动守住"默认展开"这个状态，不是被改松了。
  ⚠ 也踩到一个：只改 `OPEN_BOX`（不改 DOM）跑出来仍然 13/13 全绿 —— 因为它只控制文案，
  收不收起由 DOM 的 `display` 决定。这正好印证上面"两处必须一起改"。

### [1.2.3] - 2026-10-25

#### Changed

- **免费清单从"每 6 小时"提到"每 30 分钟"，而打上游的请求量不增反降。**
  关键不是"扫得更勤"，而是分层 ——
  - **源层**（OpenRouter / freellm / models.dev）是静态 JSON，加了**条件请求**
    （`If-None-Match` / `If-Modified-Since`）：源没变就只回一个 304。
  - **上游层**（各家 `/v1/models`）只在**源真的变了**时才扫 —— 原来同步末尾是**无条件**
    触发一次目录扫描（`if (CFG.providers.length) refreshCatalogSafe()`），现在"没变"直接短路。
  目录扫描的兜底周期也从 6 小时降到 30 分钟（它只扫**已接入**的几家，`/v1/models` 很轻），
  这样"厂商自己上新模型"（源里根本看不到的那种）也能半小时内进池。
  另外限时活动公告页 6 小时 → **2 小时**，models.dev 发现源 20 小时 → **4 小时**。

#### Fixed

- **`Last-Modified` 会抖，光靠 304 会把"没变"误判成"变了"**：实测 OpenRouter 的
  `/api/v1/models`（791KB）带 `Cache-Control: max-age=120`，CDN 每 2 分钟回源刷新，所以
  `Last-Modified` 大约每 2~4 分钟就变一次 —— 30 分钟后带 `If-Modified-Since` 去问，几乎
  必然拿到 200，但正文可能**一个字节都没变**（连采三次 md5 完全相同）。只认 304 的话每轮都
  会被判成"源变了"，于是每 30 分钟重建名单并连带扫一遍所有已接入厂商 —— 实时机制反而变成
  负担。现在判据是"304 **或** 正文 SHA-256 与上一轮相同"。
- **短路判据写成了"所有源都成功且都没变"**：只要有一个源长期挂掉（实测本机
  `raw.githubusercontent.com` 解析不了，freellm 常年 ENOENT）就永远走不到短路 —— 等于把
  "某个源坏了"放大成"整个实时机制失效"。改成"**成功的源**都没变"；失败的源沿用上一轮贡献，
  与"全挂沿用本地缓存"是同一条原则。
- 全 304 短路时漏更新 `sourceFetchedAt`：它记的是"上次去拉的时刻"，降频判据靠它。不更新的话
  那个源从"超过间隔"那一刻起会被**每一轮**都拉一次（5.9MB 的源还要占住 60s 超时窗口）。

#### Added

- `test/wl-freshness-check.cjs`（**11 项**，端口 8833，全程离线：真实源被桩掉，行为由
  `FAKE_VER`/`FAKE_MODE` 控制）。同步间隔提到 30 分钟后，"变没变"成了实时机制的地基，
  判错两个方向**都不会报错**：把"没变"判成"变了"→ 每半小时重建并扫一遍所有已接入厂商；
  把"变了"判成"没变"→ 名单**永远不再更新**。锁三条：304 判没变 / 200 但指纹相同判没变 /
  内容真变了必须重建（反断言；已把短路改成"永远短路"实测 2 红）。
- 仪表盘「重新扫描」现在走**完整链路**（先同步源、再扫目录）。原来只扫上游，所以"点了刷新
  还是看不到新厂商"。白名单没变时同步会短路、不会自己触发扫描，所以这里显式再调一次；
  若同步内部已触发过，`catalogRefreshing` 旗标会挡住重复扫描。

#### 说明

- 30 分钟目录扫描不会放大另外两个重操作：全池真实体检有 `SWEEP_INTERVAL_H = 5` 小时的门槛，
  拉黑复审有 `REVIEW_DAYS` 控制，都不跟着变密。
- 白名单有变动触发的扫描加了 10 分钟防抖：源在短时间内连着变两次是常态（实测 OpenRouter
  批量上架时会这样），而一次扫描要打十几家上游、约 4 分钟，重复扫只是白烧请求。

### [1.2.2] - 2026-10-25

#### Fixed

- **上游自报的额度采了却不用**：`recordQuota` 早就把响应头里的 `x-ratelimit-*` 采了下来，但它
  只喂仪表盘那句"今天还剩多少"，**排序时完全没用** —— 于是"今天还剩 3 次"的家和"剩 900 次"的家
  在 `load` 项上同分，路由可能把这一轮送去一家马上就要用尽的家，撞 429 再回头。现在把额度余量
  乘进 `loadScore`（`load` 权重 0.10，影响温和），并在三处刻意收窄，避免"多知道一点反而更糟"：
  - **只做排序微调，不做准入**：各家 quota 口径完全不同（按分钟 / 按天 / 按美元，有的还是 token
    维度），拿它决定"能不能用"必然误伤。真的用完了仍由 429 → `quotaCooldownMs` 处理。
  - **只在濒临耗尽时降权**（剩 ≤20% 才开始衰减，保底 0.2）：按分钟限流的家 `remain/limit` 长期
    停在 900/1000，线性映射对它们几乎无感；反过来若拿它当主信号，一次读到 "3/1000" 就会把一家
    按天限流的家直接踢出候选 —— 而它可能刚好重置。
  - **分母未知就不猜比例**：只回 `remaining` 不回 `limit` 时，除非真的剩 0，否则不表态 ——
    编一个比例比不判断更糟。数据超 10 分钟不认（仪表盘可以展示 24 小时内的历史，路由要的是"此刻"）。

#### 说明

- **为什么不建"每家每模型 RPM/RPD 限额"静态表**：免费厂商改限额非常频繁，几百行手工数据必然
  过期，而**过期数据比没有数据更糟**（会主动把请求送进死路）。本项目已有的两条路径天然不过期：
  响应头（厂商自己报的，改限额它自动跟着变）与撞 429 学 `rpmCap`（真实观测，带自愈）。
  模型级限流其实**早就是模型级处理**的 —— 429 会写入 `modelCooldown[model]`（只冷却这个模型，
  同家其它模型照常竞争）并计入 `modelQ`（模型级质量窗口）；`rpmCap` 留在供应商级是口径正确的，
  它衡量的是"这家这一分钟挤不挤"。
- `test/quota-reload-check.cjs` 从 19 项扩到 24 项，新增【三】用 `/api/route` 的 `parts.load`
  （排序时真正用过的加权分项，不重算）验证四个方向：充裕不降权 / 用尽降权 / token 维度也算 /
  分母未知不猜。已用旧实现实测验证 3 红 2 绿 —— 绿的那两条正是"不该降权"的断言。
- 顺带修好该套件的夹具：假上游 `/v1/models` 原来返回**空列表**，网关启动 3 秒后的目录扫描会据此
  记 `accountIssue(no_models)` 把整家踢出候选链；改成返回模型列表后又会被 `judgeFree` 判成收费
  而全部 `quarantine`。根因是沙箱白名单 `hosts` 为空 —— 补上 `127.0.0.1` 条目让这些模型走
  `whitelist` 层判定才是它们的正常表达。原套件因为总时长恰好落在扫描之前，一直没暴露。

### [1.2.1] - 2026-10-25

#### Fixed

- **多 Key 供应商永远只用第 0 把 Key**：`pickKeyIdx()` 旧实现是"从下标 0 往后找第一把没冷却的"，
  于是**只要第 1 把没被限流，第 2、3 把永远不会被选中** —— 它们的额度一直是闲着的。而免费池的
  瓶颈恰恰是**每把 Key 各自的每日 / RPM 额度**：配了 3 把却只用 1 把，等于把 3 份额度当成 1 份花；
  更糟的是切换点是"第 1 把已经被限流(429)"，那次请求**已经白费**，第 2 把只是事后补救。
  现在改成在**可用**的 Key 里挑"最久没用过"的那把（`keyStats[i].lastUsed` 的 LRU；从没用过的
  最优先），冷却中的自动让位。为什么不用取模轮转：严格轮转在"某把 Key 一直 429"时会照样把请求
  送过去，而 LRU + `keyCooling` 跳过天然避开；且不需要维护额外游标（游标重启后归零，反而集中打
  第一把）。单 Key 供应商行为完全不变 —— 只有一把可选，所以对绝大多数用户是零感知的。
  回归：`test/key-rotate-check.cjs`（6 项，端到端读假上游收到的 `Authorization`；核心是**反断言**
  "任何一把不许被连续用两次"，旧实现在这条上必红 —— 已用旧代码实测验证过 3 红 3 绿）。
- **`stale-source-check` 在整组连跑时假红**：它的等待条件是"白名单文件里出现 `sources.fakesrc`"，
  而**上一轮留下的同名结果同样满足**这个条件 —— 于是网关没起来 / 端口被占 / 上一轮的进程还在写
  这个文件时，套件读到的是**上一轮的结果**：断言 1~4 假通过，第 5 条日期对不上而报 FAIL，看起来
  像被测代码坏了（2026-10-25 实测：整组跑红、单独跑绿，读到的 `list_date` 是两天前的陈旧值）。
  现在两件事一起做：① 判据收紧成 `list_date === 本轮 FRESH_DATE`，旧结果再也不可能冒充新结果；
  ② 监听网关进程的 `exit` / `error`，进程提前退出就立刻失败并把日志打出来 —— 以前要干等 20 秒，
  而且错误信息指向的是"断言失败"而不是"网关没起来"。
- **测试清理漏沙箱目录**：`cleanTestArtifacts()` 按一份手写的 `CLEAN_DIRS` 清单清沙箱，而这份
  清单历史上漏过五次（sb-feat / sb-why / sb-route / sb-eval / 本轮又漏 sb-dbg、sb-shot、sb-snap）。
  每次后果都一样：跑完 `--clean` 报了个漂亮数字，实际还有几百 KB 的 `server.mjs` 副本躺着。
  现在改成**动态扫描** `test/` 下所有 `sb-*` 目录（过滤 `isDirectory`，避免误伤 `sb-util.cjs` /
  `sb-build.cjs`），`CLEAN_DIRS` 降级为兜底。本轮实测清掉 452 个文件 / 17.28 MB（`test/` 从
  23 MB 降到 544 KB）。
  ⚠ 顺带评估了"让 `run-all` 自动清理"，**结论是不做**：本机 safe-delete 守卫按"单轮 unlink 计数"，
  一次删几百个文件会直接拒绝（实测删到第 49 个就 `SAFE_DELETE_BULK_GUARD_ERROR: state lock timeout`，
  整个 `run-all` 被 SIGTERM 掉）；而放在"跑完之后"更糟 —— 网关子进程刚被 kill 时句柄未释放，
  `unlink` 会 EPERM 并被逐文件 `catch {}` 吞掉，它报"删了 452 个"而实际还剩 313 个。
  这条只能手动跑 `node test/sb-util.cjs --clean`。

### [1.2.0] - 2026-10-23

#### Added

- **并发合并**（`coalesce`，默认开）：同一个非流式请求正在飞的时候又来一个**一模一样**的，就等它的
  结果，不重复消耗免费额度。key 是**整个 payload** 稳定序列化后的 sha1（不是 `stickyHash` 那种
  "取前 200 字符"的粗哈希 —— 那会把"同一句话但换了模型/温度/工具"并成一个，是**给出错误答案**
  级别的 bug）。流式**不合并**：要把一条上游流 tee 给多个客户端，而流式热路径在本项目历史上出过
  三次事故，省一次配额不值得拿它冒险。合并的那次失败时自己重跑一遍，不连坐；每个等待者拿到的是
  **独立的响应流副本**（共享可读流会导致"偶发空白回答"，极难查）。复用的响应带
  `x-xiaoji-coalesced: 1`，`STATS.coalesced` 记次数。关掉：`"coalesce": false`（热生效）。
- **限流兜底重试**（`retryOnRateLimit`，默认开）：免费池最难受的时刻不是"某家限流"（换一家就行），
  而是**全池同时限流** —— 客户端直接看到 502。这类失败里有很大一部分是"再等 2 秒就好了"：
  RPM 窗口是滑动的，上游回的 `Retry-After` 通常只有 1~10 秒，而 `markFail` 早就把它记进
  `modelCooldown` 了，"还要等多久"是**已知量**。四道闸门全过才等：① 只等 ≤5 秒的
  （没给 `Retry-After` 时冷却默认 90 秒，天然被排除，这条同时挡住"日额度用完"与"网络不通"）；
  ② **链上每个候选**都必须在窗口内恢复；③ 只重试一次，等待期间客户端断开立刻放弃；
  ④ 重试发生在拿到上游响应头之前。关掉：`"retryOnRateLimit": false`（热生效）。
  两个开关都加进了 `CFG_PURE_KEYS` —— 出问题必须能立刻关掉，而**重启网关会丢冷却/拉黑**，
  那等于把防扣费防线重置回出厂，代价比开关本身大得多。
  回归：`test/coalesce-retry-check.cjs`（24 项，重点在反断言：不同请求不许合并、流式不许合并、
  长 `Retry-After` 不许等、两个开关关掉后行为必须与改动前一致）。
- **上下文自动降级**（`compactPayload`）：请求比池里所有模型都大时，**裁一段历史重发**，而不是报
  "模型不在任何已启用供应商的可用池里"。免费池窗口普遍只有 8k~32k，而 agent 客户端会把整段历史原样
  发过来 —— 这类请求本来是**能答**的（丢掉中段、留 system + 最近几轮），旧行为却把它变成一个病因完全
  错误的 404。实测确认过：用 1.1.1 的 `server.mjs` 跑同一个 24622 字符的请求，`auto` 回
  `404 model_not_found`；现在回 200，且响应带 `x-xiaoji-compacted: 11msg;24622->8056c`。
  三条硬约束：开头连续的 `system` **一律保留**（删了模型不再守指令，比报错更糟）；`tools` 定义**一律不裁**
  （裁了等于客户端以为能调、上游看不到）；`role:"tool"` 必须带着它的 `assistant.tool_calls` 一起留
  （孤立的 tool 消息协议非法，等于把"太大"换成 400）。裁不动时**放弃裁剪**、原样发出，不做半吊子改动。
  回归：`test/ctx-compact-check.cjs`（21 项，含"小请求一个字节都不变"这条反断言）。

#### Fixed

- **`ctxLimit` 只在 `auto` 分支生效**：显式指定模型（`groq/gpt-oss-120b`）与路由组两条分支**完全不查**
  容量闸门，于是学到的结论白学 —— 每次照样发过去撞 413、白等一个完整往返，然后又把同一条结论重写一遍。
  现在三个分支统一在候选展开后补判（判据只写一份）。
- **容量不足由"硬跳过"改成"降档"**：硬跳过的后果是"池里每个模型都嫌大 → 链空 → 404"。改成只降一档
  （`demoted: ['ctx_tight']`，与 `very_slow` / `tier_short` 同一取舍）后，前面有健康候选时照样省掉那次
  必然失败的往返，池子小时却仍能拿到答案。
- **"这个模型不给你用" 不再被误判成 "你的 Key 失效"**：免费池里 401/403 的常见原因是"该模型只对某些
  客户端 / 付费档开放"（实测原文：`is only available on agentic harnesses`），与 Key 好坏无关。旧逻辑
  一律归 `auth` → 冷却**整把 Key 10 分钟**，一家 17 个模型里 16 个本来能用的被连坐。现在 401/403 的正文
  命中"范围受限"措辞（`only available on|for|via` / `requires a paid plan` / `restricted to specific` 等）
  时归 `retired`：只**拉黑这一个模型**，Key 与整家照常。措辞认不出时仍按 `auth` 处理（宁可漏判）。
- **连续失败退避**：固定冷却只挡得住"刚才抖了一下"。一个真过载的模型冷却到期后准时回到竞争队列，
  于是每 60/90 秒被选中一次、白等一个完整往返、再冷却 —— 循环到天荒地老。实测依据（`usage_log`）：
  `gemini/gemini-3.8-flash` 13 次调用里 10 次"过载"、全程 0% 成功；`mistral/mistral-medium-3-5` 15 次里
  13 次限流、同样 0%。现在按**连续**失败次数翻倍，**成功一次立刻清零**（所以偶发抖动不会被放大成
  "这模型被踢出池子"）：`overloaded` 60s → 120 → 240 → 480 → 600 封顶；`server`/`other` 90s → 180 →
  360 → 720 封顶。第 3 次起在日志里留 `[backoff]` 一行，不悄悄发生。
  ⚠ 两条曲线必须分开测：`503 "service unavailable"` 与 `503 "overloaded"` 落在**不同分支**，只改一个
  会以为覆盖了全部。回归：`test/fail-scope-check.cjs`（15 项，两条曲线各测一次）。
- **额度重置按厂商自己的时区**：`free-models-per-day` 这类"每天零点重置"是**厂商的零点**。
  旧代码一律按 UTC+8 算，而 openrouter 按 **UTC 零点** 重置 —— 额度早就回来了，我们还在冷却，
  实测最多白等 8 小时（日志里 40 条 `free-models-per-day` 全来自它）。现在只登记**确知**的厂商，
  认不出时仍按 UTC+8（宁可晚一点，也别早回来再撞一次）。
- **"代理没开"不再被当成厂商故障**：病因在本机，修法只有一种 —— 把代理打开。旧行为归 `network`，
  **整家冷却 90 秒**，于是用户打开代理后还要再等 90 秒才能用。现在只冷却 5 秒，且**不动**
  `downUntil` / `failStreak` / 质量统计（一次代理没开不该把模型降级 30 分钟），
  `lastError` 与使用记录都直接点名"代理"。**直连**连不上仍是原来的 90 秒处理，两条通道分开。
- **首字节超时"有退路才敢早放弃"**：15 秒是兜底值，对交互式网关偏长（实测 11 次失败都是干等满
  15 秒），但直接调小会把"慢但活着"的模型误杀成失败。现在只在**链上还有没试过的候选**、且该模型
  有 ≥3 个实测样本时，按它**自己的**常态 TTFB 收紧（5 倍，下限 6 秒、上限仍是 15 秒）；
  它是最后一个候选时保持 15 秒 —— 早放弃只会把"慢一点但能答"变成"报错"，而没人接手。
  回归：`test/fail-path-check.cjs`（20 项，含"没有退路时必须等满 15 秒"这条反断言）。

### [1.1.1] - 2026-10-17

#### Added

- **路由组**（`GET`/`POST /api/groups`，`config.json` 里的 `groups`）：一个名字 = 一组候选模型。
  别名只能指到**一个**目标，路由组能指到**一组** —— 用来表达"这次只想在这几个模型里选"
  （`local-only` / `vision` / 省钱组）。组名直接当模型名用，也会出现在 `/v1/models`（`owned_by: xiaoji-group`）。
  **组只收窄候选集合，不改变排序规则**：组内候选照样走同一套加权评分与故障转移，声明顺序只在
  同分时做 tiebreak。成员写法同显式指定模型（`厂商/模型` · `厂商/*` · 裸模型名）；不接受 `auto`、
  不能嵌套组、成员不能是别名（防 `组→别名→组` 绕环），别名指向组则可以（各解析一层）。
  排查入口 `GET /api/route?model=<组名>` 会回 `group`（认出来没有）与 `candidates`（展开几个）。
- **`/v1/responses`（OpenAI Responses API）**：Codex CLI 这类只讲 Responses 协议的客户端，
  现在可以直接接免费池了（以前回 501）。工具调用按规范平铺成独立的 `function_call` output item；
  流式发 `response.created` / `response.output_text.delta` / `response.completed` 等事件。
  不支持的专有能力（`store` / `previous_response_id` / 内置工具）一律静默忽略 —— 网关本来就无状态。
- **配置快照 / 一键回滚**（仪表盘「统一出口」卡 → 配置快照）：本项目没有 git，
  改坏 `config.json` 以前只能靠 `.prev` 退回上一版。现在可以主动打点，回滚前还会自动备份当前配置。
  回滚**只覆盖纯配置键**，冷却 / 拉黑 / 实测学习保留当前值（整份覆盖等于把防扣费防线重置回出厂状态）。
- **手工改动留痕**：直接编辑 `config.json` 时，热重载会记下合并了哪几项，并在仪表盘上显示一句 ——
  以前只写服务端日志，用户在界面上看不出"我改的到底生效没有"。

#### Changed

- **「免费模型目录」改成一行一个模型的表行**：原来的 chips 墙一屏 30 个等大标签，读不出主次；
  表行有固定左起点，模型名一列竖着就能扫。状态只标稀缺的两种（限时 / 已失效），
  「长期免费」不写。每组默认 3 个，其余收进「还有 N 个」。
  代价是右列长高约 286px，「免费池变动」的 `max-height` 由 588 调到 267 做补偿（两列差 44/45px）。
- **仪表盘降噪三处**（对照 Magpie 的客户端列表页学结构，不学配色）：
  ① 「还有 N 个」由强调色改常态灰、hover 才上色 —— 它每组都出现，一列蓝色链接等于把强调色用成背景色；
  ② 统一出口说明行里 4 个带边框的路径胶囊去掉，只留等宽字体 + 深墨色；
  ③ 目录卡头两行状态文字统一字号（原来同一行混着 10.5px 与 11.5px）。

#### Fixed

- **`.mrow` 类名撞车**：弹层里那条通用行规则（`margin-top:10px`）与「免费模型目录」的表行同名，
  且后定义 —— 于是目录每一行都被悄悄撑高 10px，代码里写的 `height:26px` **从来没生效过**。
  弹层那条改名为 `.drow`，表行显式定成 32px（比 26px 透气，又不至于像 46px 的客户端列表）。
  连带把「免费池变动」的补偿位从 267 重新配平到 244（两列差 47/29px）。
  这条的教训和"改共用类先 grep 全部用点"是同一个：**类名也会撞车，而且撞车是静默的**。

### [1.1.0] - 2026-10-17

#### Added

- **上游配额头采集**：把每个响应里的 `x-ratelimit-*` / `anthropic-ratelimit-*` 采下来（`recordQuota`），
  仪表盘供应商卡直接显示「剩余 123/1000 次 · 2 小时后重置」—— 不必等撞 429 才知道还剩多少。
  `x-ratelimit-reset-*` 的时长写法（`2m59.56s`）会被解析成秒。
  采集点刻意放在状态码判断**之前**：429 的 `remaining: 0` 恰恰是最有用的一条。
- **`config.json` 热重载**：手工改 proxy / 换 Key / 加别名保存即生效，不必重启。
  只合并**纯配置字段**（`CFG_PURE_KEYS` / `PROV_PURE_KEYS`），运行时状态（冷却 / 拉黑 / 实测学习 /
  配额快照）一律保留内存值 —— 否则等于把防扣费防线重置回出厂状态。
  端口改了没法热生效 → `/api/state.portPending` + 仪表盘提示"重启后生效"；
  手工新增的供应商**故意不接**（要走免费校验闸门），只提示"请重启"。
- `SECURITY.md`：威胁模型 + 报告流程（含"本机能读到 `config.json` 不算漏洞"这条前提，
  省掉一半无效报告）。README 的「文档」「安全」两节已挂上。
- `test/quota-reload-check.cjs`：上面两项的端到端回归，**重点在反断言** ——
  "上游不回配额头时不清空旧记录"、"运行时字段不被文件里的旧快照覆盖"、"手工新增的供应商不进池"、
  "网关自己写盘不触发重载（防写→重载→写自激）"。
- `test/startup-files-check.cjs`：启动入口的不变式。`小鸡开关.bat` / `xiaoji-launcher.vbs` 必须
  **全 CRLF、无 BOM、纯 ASCII**（这三条以前只写在文档里、**没有任何断言**），
  外加 `.gitattributes` 里那两条 `eol=crlf` 规则仍在、且**排在通配规则之后**
  （git 后出现者生效，顺序反了会被静默盖掉）。
- **建立版本控制基线**（2026-10-17）：项目此前没有 git，"恢复旧版"只能靠 `test/sb-dbg/` 里
  一份碰巧没被重建的沙箱副本 —— 这是本项目最大的工程风险，现补上 `.git` 与首次提交（101 个文件）。
  顺带修了两处 `.gitignore` 缺口：① `test/server.mjs` / `test/dashboard.html` / `test/.sandbox`
  原为**精确路径**、管不到嵌套沙箱，导致 `test/hedge/` 里那份 413KB 的 `server.mjs` 副本
  会被当成源码提交；② 新增 `*.prev`（`loadConfig` 每次写盘生成的运行时备份，与 `config.json*` 同类）。

#### Changed

- `test/console-check.cjs` 现在会打印 `N 通过 / M 失败` 汇总行 —— 以前它只打印问题清单，
  `run-all.cjs` 认不出，本机组的合计因此**少算它这一套**（显示成 `exit 0`）。
  ⚠ 顺带在代码与文档里都写明：这里的"通过"指的是**这一步没抛错**，不是"取值符合预期"，
  它是一次**冒烟**（真正的断言只有无 JS 报错 / 无失败请求 / hover 对比度三条）。
- `docs/testing.md` 的本机组项数按实测校正（layout-check 10→13、mobile 7→6）；
  `.github/workflows/tests.yml` 不再写死项数（项数会随白名单数据浮动，钉死就得每次改文档）。
- ⚠ **仪表盘视觉改版已整体回退，本次发布不含任何界面变更**（2026-10-11）。
  2026-10-10 曾把顶栏从深蓝渐变改为浅色、字号从 `10.5/11.5/14/21` 调成 `11/12/14/22`、
  按钮从胶囊改成 9px 圆角矩形、底/线/字收敛到中性灰；评审后用户要求恢复原样式，
  `dashboard.html` 已**整份回退到 10-09 版**（深蓝渐变顶栏 · 字号 `10.5/11.5/14/21` · 胶囊按钮）。
  保留此条只为说明"为什么版本号里看不到界面变化"，免得后来人以为是漏发了。
  ⚠ 回退时 `test/layout-check.cjs` 的 `ALLOWED_FS` 已同步改回 `['10.5px','11.5px','14px','21px']` ——
  这条断言依赖字号档位，不同步就会变成恒真/恒假的假 PASS。

#### Fixed

- `scripts/make-dist.cjs` 不再用 `fs.rmSync(DIST_ROOT, { recursive: true })` 清空产物目录 ——
  它在本机环境里会撞上批量删除守卫（垫片把递归删除转成"移到回收站"，超时后抛错），
  脚本崩在**清理步骤**上、报错却像打包逻辑坏了；而且那一崩已经把上一轮的 zip 删掉了，
  等于"什么都没产出、还丢了旧产物"。改成 `removeTree()`（逐文件 unlink + 逐目录 rmdir，
  与 `test/sb-util.cjs` 同一套做法），并且**只清本包的目录与本包产出的 zip**，不动 `dist/` 里的其它东西。
- `test/sb-util.cjs` 的清理器收尾 `rmdirSync` 会**静默失败**（`catch {}` 咽掉），留下空目录 ——
  `ls -d test/sb-*` 会出现幽灵目录，而本项目判"清理干净了没"恰恰是看目录实际状态。
  改为 `rmdirRetry()`：失败后退到 `fs.rmSync(recursive, force)`。
- 新增的运行时字段 `quota` 已补进 `test/sb-util.cjs` 的 `VOLATILE_KEYS` ——
  漏了它会让 `gate-check` / `batch4` 报"生产 config.json 被触碰"的**假失败**
  （同 `modelQ` 那次的坑）。
- `test/batch1-check.cjs` 的"端口冲突的第二个实例以非零码退出"把等待窗口 6s → 15s。
  Windows 上 node **冷启动**（首次加载 400KB 的 server.mjs，多半还叠加杀软实时扫描）
  实测要 9.7s 才走到 `EADDRINUSE` 退出（热启动仅 1.7s）—— 原窗口会让这条用例在冷缓存时
  **随机变红**，正是本项目最反对的"一直红着的闸门"。
- `小鸡开关.bat` 启动后不再"固定等 3 秒再查端口"，改为**轮询到端口真正 LISTENING（最多 20 秒）**。
  原逻辑在冷启动（~10s）时会先于 `listen` 去查，于是打印 `[x] Start failed` ——
  一个正在正常启动的网关被误报成失败。启动横幅也补了一句"首次启动最多约 10 秒"。

### [1.0.0] - 2026-10-08

首个公开发布版本。

#### 定位
把各家免费大模型 API 聚合成**一个 OpenAI 兼容端点 + 一个统一 Key**，支持 `auto` 自动路由与失败回退。
零依赖、单文件（`server.mjs`）、只监听 `127.0.0.1`。

#### 核心能力

**路由与容错**
- `auto` 路由：按健康度 / 实测首字节与吞吐 / 模型级质量统计排序，失败自动切下一家
- **对冲请求（hedge）**：领跑候选 3 秒不吐响应头就并行开下一家，谁先成功用谁；落败方不记失败、不冷却
- **分层冷却**：模型级（404 冷却 1h / 429·5xx 90s）、Key 级（401/403 10min）、供应商级（网络 90s）、计费级（拉黑）
- **实测学习**：`noTools`（上游明确拒收 tools）、`noVision`（拒收图片）、`ctxLimit`（装不下这么大的请求）—— 都是撞到才记，30 天自动作废重学
- 多 Key 轮换 + 速率学习（429 后学到 `rpmCap` 主动降权）
- 粘性会话：同一对话 30 分钟内优先粘同一家，但**仅当它仍接近最优**（落后队首 >4% 就不粘）

**免费判定（直接关系扣费）**
- 四层闸门：上游价格元数据 → 每 6 小时同步的多源白名单 → 开放视野厂商 → 兜底规则
- **宁可漏判，不可错判**；手动填的模型一律先进隔离区；真实调用撞上 402/收费特征**当场拉黑**
- 多源白名单：OpenRouter 实时接口 / freellm.net 每日实测 / models.dev 厂商发现源；停更源自动熔断（14 天）
- 免 Key 端点**实测可调用 = 自动转正**（唯一零风险扩容通道）
- 模型类型准入：TTS / 嵌入 / 审核 / OCR / 图像生成等非文字对话模型一律排除

**协议**
- OpenAI 兼容：`/v1/chat/completions`、`/v1/models`
- Anthropic：`/v1/messages`、`/v1/messages/count_tokens`（含图片块搬运）
- Gemini：`/v1beta/models/<model>:generateContent` / `:streamGenerateContent`
- Ollama：`/api/chat`、`/api/generate`、`/api/tags`
- 四者共用同一条路由链，统计口径完全一致

**可观测性**
- 每个响应（含错误与 401）都带 `x-request-id`；成功响应另带 `x-xiaoji-provider` / `-model` / `-attempts`
- 候选级 `usage_log.json` 与请求级 `metrics.json` **刻意分开**（混在一起会出现"一个请求 3 条失败 = 图上 3 个失败请求"的假象）
- `GET /healthz`（`?deep=1` 探就绪）、`/metrics`（Prometheus 文本，零依赖手写）、`/api/usage`、`/api/route`、`/api/why`

**安全**
- 服务**硬绑 `127.0.0.1`**；`/api/*` 不下发 CORS、写操作强制 `content-type: application/json`
- 管理接口回显的 Key 一律掩码；日志不记录明文网关 Key
- 预留管理令牌（`auth.mode = "token"`），与网关 Key 是分离的第二套凭据

#### 工程
- `test/` 下 **484 项**自动化测试，分离线 / 本机 / 联网三组，`node test/run-all.cjs` 一键跑
- GitHub Actions 在 Linux(Node 18/20/22) + Windows + macOS 上跑离线组
- `scripts/check-secrets.cjs` 密钥闸门（提交前 / CI 双重拦截）
- 原子写 + `.prev` 备份 + 损坏自动恢复（`config.json` 解析失败**绝不**静默重写成空配置）

#### 已知局限
见 [docs/security.md](docs/security.md) 末节。简言之：判定对不诚实的上游元数据仍可能误判（已用隔离区 + 实测拉黑兜住）；
活动型免费只能盯"能抓到静态文本"的公告页；不提供图像生成 / 音频 / 嵌入端点（设计边界）。
