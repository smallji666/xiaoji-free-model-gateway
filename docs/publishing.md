# 打包与发布

> 本项目只发两种产物：**源码 zip**（给会装 Node 的人）和**便携包 zip**（给只想双击就能用的人）。
> 2026-12-02 起不再发布 WorkBuddy 技能包，相关脚本与文档已移除。

## 一、两种产物

| 命令 | 产物 | 给谁 |
|---|---|---|
| `npm run dist` | `dist/xiaoji-free-model-<日期>.zip`（约 1MB） | 源码用户：自己装 Node ≥18，双击 `start.bat` |
| `npm run portable` | `dist/xiaoji-free-model-portable-<日期>.zip`（约 34MB） | 普通用户：解压、双击 `start.vbs`，不用装 Node |

两者都**不含任何 API Key**；打包用白名单（明确列进 `COPY_FILES` / `COPY_DIRS` 才会进包），
不是"黑名单排除 config.json"这种早晚漏一次的做法。

## 二、便携包的额外规矩

```bash
npm run portable
# 等价于 node scripts/make-dist.cjs --portable
#   --dir            只组装目录不打包（调试用）
#   --list           只打印清单，一个字节都不写（测试在用）
#   --node <path>    指定要塞进去的 node.exe
```

产出里包含：官方 `node.exe` + `start.vbs`（无窗口起网关、等 `/healthz` 通了自动开浏览器）
+ `start.bat`（控制菜单）+ 便携版 `START-HERE.txt` / `README.md`。

四条不能破的规矩：

1. **不许有 `config.json` / `usage_log.json` / `metrics.json` / 任何 pid**。
   `startup-files-check` 用 `--list` 逐项反断言（只打印清单，不复制 87MB 的 node.exe）。
2. **不许改 `start.vbs` 的行尾/字符集**：CRLF、纯 ASCII、无 BOM —— 它在 zip 里，
   `.gitattributes` 管不到解压后的文件。
3. **`package.json` 要带，但要剥掉 `scripts` 段**：不带版本号会显示 `0.0.0-dev`；
   带着 npm scripts 会让没有 npm 的便携用户照着敲一条跑不通的命令。
4. **不能塞源码 `README.md` / `docs/`**：它们共 14 处 `node scripts/...` 命令，
   而便携包没有 `scripts/` 目录。用 `packaging/README-portable.md` 与便携版 START-HERE 顶掉。

为什么不是单文件 exe：`server.mjs` 有 21 处 `__dirname`，SEA 的虚拟文件系统没有真实目录；
便携文件夹体积一样、体验几乎一样、零代码改动。真要做单文件，先得把配置/日志/静态资源
全部改成可嵌入虚拟路径，那是另一个项目。

## 三、发布前盘查（每次都要重跑）

```bash
node scripts/check-secrets.cjs      # 工作区密钥闸门（跳过 .gitignore 覆盖的隐私文件）
npm run dist                        # 出包前再扫一遍：密钥 + 个人信息 + 违禁文件名
npm run portable                    # 便携包同理，扫 37 个文件
```

`scripts/publish-rules.cjs` 是判据的**唯一来源**，`check-secrets.cjs` 与 `make-dist.cjs`
都 `require` 它，命中任何一条就整体拒绝出包、不留产物。
`test/publish-rules-check.cjs` 守着"唯一"这件事：往任一打包脚本里抄第二份特征名，测试立刻红。

### 必须确认的五件事

| # | 查什么 | 怎么查 |
|---|---|---|
| 1 | 没有 API Key | 上面两道闸门；`config.json` / `*.prev` / `test/sb-*/config.json` 一律不进包 |
| 2 | 没有本机用户名与绝对路径 | `publish-rules.cjs` 的 `PERSONAL_RES`，只认 `Users/<名字>` 这种能定位到人的写法 |
| 3 | 没有内部目录名 | `PERSONAL_RES` 的「旧测试目录名」条目 |
| 4 | 没有真实用量截图 | README 里的截图由**合成数据沙箱**生成，真实 Key 递归替换后再截 |
| 5 | `free_whitelist.json` 是健康快照 | 它是**运行时每 30 分钟自动改写**的已跟踪文件。提交/出包前看 `sources` 里不能有 `失败:`、`degradedSources` 应为空、`list_date` 非空（代理开着跑一轮同步再提交）；否则等于把残缺名单固化进仓库 |

> `free_whitelist.json` 被跟踪是为了改善首启体验（首次启动不必等一轮同步）。代价是工作区经常出现大量机器生成的 diff —— 只在确认是健康快照时提交它，别把「代理断开期间沿用旧数据」的降级态带进版本库。

### 已知坑：品牌名与系统用户名同名

开发机的系统用户名恰好与本项目品牌名相同。早期版本的去敏规则做**裸词替换**，
会把 `xiaoji-free-model` / `logs\xiaoji.log` / `set "VBS=%DIR%xiaoji-launcher.vbs"` 一起改坏 ——
包**自检通过**，装上去却起不来（`.bat` 找不到 launcher）。

现已改为**只按路径上下文匹配**（`Users/<名字>`），品牌名一律不动。
回归验证：出包后 `grep launcher.vbs` 必须仍指向 `xiaoji-launcher.vbs`，且 `node --check server.mjs` 通过。

## 四、发版顺序

1. 改项目源码 → 跑 `npm test` 确认没坏
2. 改 `package.json` 的 `version`（包内版本号从这里取，不手抄）
3. 跑 `npm run dist` 与 `npm run portable`，两道自检都要 0 命中
4. Git 打 tag → push；把 zip 附到 Release，用户按 README 的两条路选一种
