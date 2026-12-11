# 更新日志

本项目遵循 [Semantic Versioning](https://semver.org/)。正式发布前的候选版本可能继续调整 API、
配置和数据库结构；升级前必须阅读对应版本说明并备份 SQLite 数据库。

## [Unreleased]

## [0.6.6] - 2026-12-11

### 变更

- 管理后台评论页：搜索框、排序和刷新并排放在「已发布 / 已删除」所在行的右侧，排序菜单展开时不再遮住搜索框；窄屏时三者位于状态标签下方的同一行。

### 修复

- 英文与繁体中文后台中，评论排序按钮的读屏名称不再显示为简体中文。

## [0.6.5] - 2026-12-11

### 新增

- 公开评论列表接口支持 `around=<评论 ID>`：返回这条评论所在讨论串的那一页，并在 `page` 中给出页码；评论不存在或不属于该页面时返回第 1 页。`around` 不能与 `page`、`parentId`、`afterId` 同时使用，否则返回 `400`。

### 变更

- 评论区：打开带 `#ecoku-comment-<id>` 的链接时，评论区直接读取这条评论所在的那一页，展开折叠的回复，滚动到它并短暂高亮；找不到时提示「未找到链接指向的评论。」。发布评论或回复后，同样定位到服务器返回的新评论。评论区只读取地址，不改写地址或浏览历史。
- 评论区：「发布」「回复」不再因表单不完整而变灰，提交时指出第一个问题并把焦点移过去；邮箱、网址离开字段即校验，改对后提示立即消失；网址缺少协议时自动补 `https://`；超出字数时显示「超出 N 字」。
- 评论区：回复草稿按评论保存在当前页面内存中，切换回复或折叠讨论不再弹出确认框；空回复框按 Escape 取消，Ctrl+Enter（macOS 为 Cmd+Enter）提交。
- 评论区：翻页、排序时保留原列表，加载超过约 300 毫秒才变暗；表情面板和排序菜单可用方向键操作，各占一个 Tab 停靠点；插入表情可以撤销；触屏设备上的小按钮有不小于 44×44 的点击区。
- 评论区默认样式按评论区自身宽度（容器查询）切换窄版布局；`--ecoku-focus` 默认值改为 `var(--ecoku-primary)`，键盘焦点框为 2px；宿主在 `.ecoku-comments` 上覆盖的 token 在任何宽度下都生效。
- 评论区：刷新列表不再重置已完成的人机验证；结果无法确认时保留草稿且不重发，只静默刷新一次列表供核对。
- 管理后台：地址栏记录当前页面、站点、评论状态、页码和排序（不含搜索词），刷新、后退和前进都能回到对应位置，有未保存的修改时先确认。
- 管理后台：设置在别处被修改时提示「设置已在别处被修改。」，可「载入最新版本」或「继续编辑」；保存失败会在保存栏写明是哪一项；会话到期前 10 分钟提示剩余时间。
- 管理后台：设置页读取完成前显示「正在读取设置…」，读取失败可「重新读取」；搜索在当前一栏没有结果、另一栏有匹配时给出切换入口；超过约 12 行的长评论默认折叠。
- 管理后台：站点菜单、排序菜单和状态标签支持方向键、Home、End，站点菜单可输入站点名称或 ID 的开头跳转；按钮在请求进行中保持可聚焦；通知收件人忽略大小写去重；站点列表保持服务端顺序。

### 修复

- 服务端 `modernc.org/sqlite` 升级至 v1.64.0，`modernc.org/libc` 恢复为该驱动要求的精确版本 v1.80.1（此前被升到 v1.81.0）。驱动要求两者严格配对；数据库 schema（v12）与数据文件格式不变，无需迁移。

### 构建与发布

- 工具链升级至 Go 1.27.5、Node.js 26.15.0（LTS）与 pnpm 11.29.1（含上游安全修复）。镜像构建阶段改用 Alpine 3.25，Dockerfile 语法前端升级到 1.29，distroless 运行镜像更新到当前 digest。
- 服务端依赖升级 `golang.org/x/crypto` 0.61.0、`golang.org/x/net` 0.65.0，以及 sonic、quic-go 等间接依赖；govulncheck v1.11.0 未发现漏洞。
- 前端开发依赖升级 Vite 8.4、Vitest 5.1.2、Svelte 5.60、svelte-check 4.7.9、Playwright 1.65.2。锁文件中的 `ws` 8.23.2、`glob` 14.0.9、`minimatch` 11.0.12 修复 GHSA-37g9-w4hg-h9qr、GHSA-cf2h-pxjq-68xw、GHSA-hqmv-qgp3-jx75 与 GHSA-qxr8-q827-836c；这些包只用于开发与测试，不进入镜像或 npm SDK。
- 镜像漏洞扫描改用 Trivy 0.77.0；GitHub Actions 更新到各自最新补丁版本并继续固定完整提交 SHA。
- 仓库移除 HTML 设计原型目录 `designs/` 与本地 Agent 技能目录 `.agents/`（含 `skills-lock.json`），CI 不再审计这些技能自带的 npm 依赖。

## [0.6.4] - 2026-11-26

### 新增

- 管理后台评论页在「已发布 / 已删除」右侧加入搜索框，在当前站点、当前一栏内按昵称、邮箱、访客网站、正文、文章标题或页面 key 查找。空格分隔的多个词须全部命中，`#123` 按评论编号查找；已删除评论只能按文章标题、页面 key 和编号查找。停止输入片刻后自动搜索，Enter 立即搜索，Esc 清除。搜索时标题与两栏计数改为匹配条数，命中的词以底色标出；翻页、排序、切换栏目和刷新保留搜索，切换站点时清空。
- 后台评论列表接口 `GET /api/admin/sites/:siteId/comments` 新增 `q` 参数：最多 100 个字符，取前 8 个不同的词。带 `q` 时 `counts`、`total` 与 `pageCount` 只统计匹配的评论。

## [0.6.3] - 2026-11-24

### 新增

- 默认评论区右下角显示「Powered by Ecoku」，Ecoku 按评论区语言链接到文档站首页。署名在评论列表加载完成后出现，有分页时位于分页下方；首次加载失败时不显示。「Powered by」比时间等次要文字更淡，「Ecoku」略深，都低于正文对比度，颜色随 `--ecoku-secondary`、`--ecoku-primary` 变化，可用 `.ecoku-powered-by` 自定义样式。
- 管理后台登录后每个页面底部居中显示「Powered by Ecoku」与当前版本号，Ecoku 链接到文档站，版本号链接到 GitHub 上对应的 Release。版本号由镜像构建时写入，只在登录后的会话响应中返回（`version` 字段），登录页不显示；非发布构建显示 `dev`。

## [0.6.2] - 2026-11-23

### 变更

- 默认样式的回复改为树形连线：第二至第四级回复各由一个圆角拐角从父评论连到自己的作者行，后面还有同级回复时竖线才继续向下，最后一条回复以拐角收尾。更深的回复仍与第四级对齐、以「@昵称」标明回复对象，不画连线。原先贯穿整条回复的竖向引导线已移除。
- 新增 `--ecoku-thread-indent`、`--ecoku-thread-line`、`--ecoku-thread-line-width`、`--ecoku-thread-x`、`--ecoku-thread-gap`、`--ecoku-thread-radius` 变量，用于调整缩进与连线；窄屏缩进仍为 14px。自定义样式中若覆盖过回复缩进或旧的引导线，升级后请检查。

## [0.6.1] - 2026-11-19

### 修复

- Twikoo 预检和导入拒绝含 `isSpam: true` 的导出文件并报告数量。修复只有 `rid` 的回复无法挂到根评论，以及无路径的 HTTP(S) 首页地址无法导入的问题。
- 后台评论列表在同一个 SQLite 快照中读取状态计数、分页数据和回复存在标记，避免并发写入导致单次响应中的数据不一致。
- `site.trusted_proxies` 会拒绝实际覆盖全部 IPv4 地址的 IPv4 映射网段。升级前应改为实际受信代理的 IP 或有限网段。

### 性能

- 公开评论列表逐行读取评论 ID 与父评论关系，减少冷请求的内存分配。后台评论列表在一次聚合查询中统计已发布与已删除的评论。

### 构建与发布

- CI 在 Node.js 20、22、24 上验证 SDK 安装包的导入与类型声明，核对构建环境的工具链版本，并移除已撤回的 `deepmerge` 和 `picomatch` 审计豁免。

## [0.6.0] - 2026-11-17

### 变更

- 最终运行镜像迁移至固定 digest 的 distroless Debian 13 static，继续使用 UID/GID `10001:10001`、原有挂载及 schema v12。镜像不再包含 shell、wget 或包管理器；构建阶段仍使用 Alpine。
- 新增 `healthcheck [--port=12123]` 子命令，只请求回环健康接口，不读取配置或打开数据库。首次迁移时须将 Compose 的 `wget` 健康检查替换为 `/app/ecoku-server healthcheck`；自定义监听端口时同步指定 `--port`，回滚旧镜像时同时恢复旧探针。
- PR/master CI 在 amd64、arm64 上验证候选镜像的新建实例，以及 v0.5.7 临时数据升级、写入和回滚；保留权限、静态资源、持久密钥和安全停止检查。

## [0.5.7] - 2026-11-12

### 变更

- 公开读取改用独立的 SQLite 只读连接池，评论列表、来源校验和站点设置读取不再与写入及其他读取共用唯一连接排队。
- 评论列表根据同一快照中的评论关系一次读取全部回复，不再逐个父评论查询；超出读取上限时在读取正文前直接拒绝。
- 站点设置、来源校验、人机验证公开配置与列表响应在数据库没有新提交时直接复用，SQLite `data_version` 变化后立即失效。
- 评论列表响应返回 `ETag` 与 `Cache-Control: no-cache`，内容未变化时对 `If-None-Match` 返回 `304`。
- HTML 加载器在下载 SDK 的同时请求第一页评论；SDK 以内容哈希 `ecoku.umd.js?v=` 请求，哈希与实例文件一致时以 `immutable` 长期缓存。
- SQLite 驱动由 `glebarez/sqlite` 更换为 `libtnb/sqlite` v1.3.0，直接使用上游 `modernc.org/sqlite` v1.62.0 的驱动层；数据库结构、时间列存储格式与 DSN 参数不变，已有数据库无需迁移，回滚改回上一镜像即可。
- 构建与 CI 工具链升级至 Go 1.27.4、Node.js 26.13.1 LTS、pnpm 11.28.9，基础镜像升级至 Alpine 3.24.4。
- 更新 Go 依赖：Gin 1.12.0、GORM 1.31.2、modernc.org/sqlite 1.62.0、golang.org/x/crypto 0.59.0 等；mimetype 从已撤回的 v1.4.15 升级至 v1.4.16。
- 前端开发依赖升级至 TypeScript 7、Vitest 5、Vite 8.3、Playwright 1.65；管理后台类型检查改用 `svelte-check --tsgo`。
- 管理后台的评论时间与按日分组改用实例 `TZ`，与评论区和通知一致，不再固定为 UTC+8；`GET /api/admin/login-config` 增加 `timeZone`。部署模板中的 `TZ: Asia/Shanghai` 保持不变，未设置 `TZ` 时仍按 `Asia/Shanghai` 显示。启动时读取该配置失败会在后台按退避间隔重试。
- 移除服务端未被调用的 `Site.IsBloggerComment()`；历史迁移与 Twikoo 导入的博主标记回填不变。
- 文档站的固定流程图改用本地 SVG，保留三种语言和明暗主题，移除 Mermaid 运行时及依赖，减少构建与浏览器加载开销；窄屏下可横向滚动查看图表。

### 修复

- 同一页面刷新评论列表（调用 `reload()`，或以相同 `pageKey` 调用 `setPageKey()` 更新标题）时，不再移除正在编辑或提交中的回复；提交结果未确认时草稿与提示保留在原回复框，刷新结果在回复关闭（取消、发送、折叠该评论或改为回复其他评论）后再应用。同页刷新保留已折叠的评论。
- 换页或根评论提交成功清空正文后，已打开的预览同步更新，不再显示旧正文。
- 切换排序的请求失败时，排序标签恢复为当前列表的实际顺序，再次选择同一排序会重新请求；排序请求完成前发生的同页刷新沿用新选择的排序。排序或刷新请求进行中才打开、编辑或提交的回复，新列表同样在回复关闭后再显示，此前排序标签保持为所选排序；之后改选其他排序时，不再在回复关闭后恢复被替换的排序。回复或评论在列表请求进行中发送成功时，重新加载列表，新评论不再缺失。

## [0.5.6] - 2026-11-09

### 修复

- 运行时镜像将 musl、musl-utils 升级至 1.2.6-r3、zlib 至 1.3.2-r1 及以上，修复 CVE-2026-107891 与 CVE-2026-85091；v0.5.5 镜像因这两个高危漏洞未通过发布扫描，未推送版本 tag。

## [0.5.5] - 2026-11-09

### 修复

- 更新 `golang.org/x/net` 至 v0.62.0 及其必要依赖，修复 Twikoo 导入解析 HTML 时可能触发的文本节点合并二次复杂度漏洞（GO-2026-6860）。
- 更新测试依赖 Happy DOM 至 21.0.4，修复模块导入别名代码注入、SSRF 与 Cookie 域匹配漏洞；更新文档开发服务器 Vite 至 6.4.5，并更新 SDK 清理工具 rimraf 及其间接依赖 glob、minimatch，修复已知依赖漏洞。
- CI 将依赖审计拆为独立任务，新公告不再跳过 SDK 构建与测试，发布仍须通过审计；暂无修复版本的 deepmerge 告警（GHSA-gcqx-w48m-w2h4）仅影响管理后台构建时的 Svelte 配置合并，不进入产物，按编号豁免并在 CI 中校验豁免说明。

## [0.5.4] - 2026-10-23

### 修复

- SDK 刷新时若当前末页已因评论删除而消失，会重新加载仍有效的末页；评论全部删除后将页码恢复为 1，并继续忽略导航或销毁前的旧响应。
- 首次管理员设置使用原子快照更新运行时凭据与实例密钥，消除并发读取的数据竞争；CI 增加对应 race 回归检查。
- `setPageKey()` 复用初始化时的配置规范化，文章标题统一截取前 200 个 UTF-16 代码单元，避免导航后提交超长标题被拒绝。
- SDK 的 `init()` 拒绝缺少 `siteId` 的 JavaScript 配置，在挂载或发起请求之前报告错误。
- 更新 Vite、DOMPurify 和 Go 构建工具链至修复版本，修复阻断 CI 的依赖告警，并同步容器构建镜像与锁文件。

## [0.5.3] - 2026-10-19

### 变更

- 管理后台按已批准的 v17 打磨界面，功能不变：桌面顶栏导航居中，切换页面或「已发布 / 已删除」时相邻项不再移动；评论按「2026 年 10 月 18 日」分组，不再显示星期，英文界面显示为 October 18, 2026。删除确认改为评论下方的卡片，可按 Esc 取消；提示框不再带左侧竖线，选中评论时不再显示竖条。逐项列表的删除按钮移入输入框，与其他输入框右缘对齐；单选圆圈加大，选中时不再加粗；人机验证方式改为三张并排的选择卡。

### 修复

- 英文与繁体中文后台的评论分页按钮不再显示简体中文「上一页 / 下一页」。
- 更新 Vitest、文档图表依赖 DOMPurify 和 KaTeX，以及设计工具的 esbuild，修复已知依赖漏洞；CI 将低、中危依赖告警纳入阻断，并覆盖两个设计工具的独立锁文件。
- 逐页校正三语运维和接入文档：冷备份保持停服，恢复保留原文件并等待健康，补全升级与配置生效检查；修正队列设置、Cap CSP、预检响应、列表超限、加载器超时与共享样式说明，并补充 SDK 错误处理和子目录链接规则。
- 补齐三语 README 与部署文档的首次登录流程：等待初始化健康后单独生成临时密码，明确一次性命令输出与服务日志的区别，并同步后台、CLI、FAQ 和反向代理入口。

## [0.5.2] - 2026-10-18

### 变更

- 新增安全报告策略与三语 README 私密报告入口。

### 修复

- GitHub Release 明确列出对应镜像与 npm SDK 的精确版本；修正历史说明中混入下一版的文档 SDK 更新记录，后续文档同步不再作为下一版产品变更。
- 首次启动不再将可登录的管理员临时密码写入应用日志。新实例初始化后，停服并运行现有 `admin reset-password` 命令获取临时密码，再启动服务完成首次改密；已有正式账户不受影响。

## [0.5.1] - 2026-10-16

### 变更

- CI 的 SDK 浏览器测试只安装 Chromium headless shell，保留系统依赖安装与浏览器行为验证。
- 清理服务端配置模块中无调用的旧辅助函数、未读取的日志路径标记和仅供测试使用的重复常量别名；保留现有配置兼容行为。
- 三语 SDK 文档的 VitePress 示例统一使用服务地址和站点 ID 占位符，新增 Astro 静态页面与客户端路由接入示例。

## [0.5.0] - 2026-10-11

### 变更

- 管理端构建复用完整类型检查，CI 不再重复执行 Svelte 检查；Docker 构建上下文排除测试源码与浏览器测试产物。

### 修复

- 评论区按站点语言更新根评论框的预览、表情按钮及无障碍标签，保留 SDK 显式语言配置的优先级。
- 页面切换后忽略旧人机验证结果和提交收尾，避免误用新页面参数或解除新提交的锁；同页面刷新与排序、分页共用请求顺序，防止旧响应覆盖新列表。
- 评论提交期间禁止通过已打开或延迟加载的表情面板修改正文；失败后恢复编辑。
- 提前执行的 loader 在等待 DOM 就绪前保存脚本地址，继续从同目录加载 SDK。
- 实例密钥在全部校验通过后才写入；无效首次配置或失败的签名密钥轮换不再污染持久文件。
- Twikoo 导入保留孤儿与循环评论的有效后代关系，校验完整单个 JSON 数组及整个文件的 64 MiB 上限；移除 HTML 标签时保留 `<pre>` 内文本的缩进、制表符与内部空行，导入后仍按纯文本显示。
- SMTP 最终接收邮件后忽略退出连接的失败，避免因此重复投递；保存和测试配置时保留密码首尾空格，空输入仍沿用原密码。
- 规范化 Origin 的默认端口与前导零，兼容数据库中已保存的来源；启动时检查管理来源与数据库站点来源的冲突。
- 全新数据库应用 YAML 站点种子的语言设置，失败时整体回滚；既有数据库重启、升级继续保留数据库中的语言。
- 管理端首次设密及通知测试收到 401 时清除失效会话；空评论列表回到第 1 页；通知重试保存成功后清除旧错误，同时保留本次部分保存失败的提示。
- 墓碑删除及重复删除响应按实际直接回复返回 `has_children`。
- 真实 API 冒烟脚本先通过 Cookie 会话登录再创建测试评论，并按 `Retry-After` 有限重试明确的 429 响应；新增无需真实实例的脚本回归检查。

## [0.4.1] - 2026-10-09

### 变更

- 移除管理后台全局快捷键及界面提示，评论导航、刷新、查看原文、删除和保存设置通过界面控件操作；同步三语后台操作说明。

### 修复

- npm 包首页的安装示例同步至当前 SDK 版本，补齐包内更新日志，并将 README 安装版本与包内更新日志纳入发布校验，避免再次遗漏。

## [0.4.0] - 2026-10-09

### 变更

- 管理后台由 Vue 迁移至 Svelte 5，保留现有界面与交互。评论区 SDK 继续使用无框架 TypeScript；管理地址、API、会话、配置及数据库格式不因本次迁移改变。

## [0.3.8] - 2026-10-09

### 变更

- 三语文档按源码复核：修正后台冲突提示与容器端口描述、REST API 状态码与 `data` 说明、备份范围、邮箱必填默认值和博主标记回填条件，补齐 HTML 接入的属性取值域、`pageKey` 限制与 `import-twikoo` 的停服步骤。

### 修复

- Go 工具链与容器构建镜像升级至 `1.27.2`，`golang.org/x/net` 升级至 `v0.60.0` 并同步相关依赖，修复 Go 漏洞审计命中的 HTTP/2、HTTP/1、MIME 与 TLS 漏洞；依赖要求的最低 Go 版本相应提高至 `1.26.0`。

## [0.3.7] - 2026-10-06

### 变更

- 承接 v0.3.6 的列表性能优化、通知删除协调、安全加固和 CI/CD 调整；v0.3.6 未完成镜像发布，容器实例从 v0.3.5 直接升级至本版。

### 修复

- 镜像运行检查显式关闭单文件测试日志的压缩，修复 Docker 日志驱动拒绝启动验证容器的问题。
- 容器构建升级 OpenSSL 运行库，并要求 `libcrypto3`、`libssl3` 至少为 `3.5.8-r0`，修复最终镜像扫描发现的 `CVE-2026-14456` 依赖命中。

## [0.3.6] - 2026-10-06

### 变更

- Docker 构建固定 frontend 与 Node、Go、Alpine 基础镜像 digest；发布时对 amd64 / arm64 最终镜像分别执行运行时检查、生成 CycloneDX SBOM，并用固定版本 Trivy `0.75.0` 扫描。检查失败或发现高危、严重漏洞时不提升正式镜像 tag，不创建 GitHub Release。
- 公共列表复用同一快照内的父子关系，跳过叶节点查询；管理列表复用分组计数，保留既有分页和读取预算。Go 模块进入可导出的依赖层，client 与 admin 独立构建；CI 按任务选择安装范围并保留完整锁文件审计。
- 补充 Cap 反向代理的管理入口保护说明，区分宿主机回环端口、公开验证接口与管理页的访问边界。

### 修复

- 更新 Vue 至 `3.5.42`、`source-map-js` 至 `1.2.2`，修复依赖审计发现的高危漏洞。
- 评论墓碑删除与通知最终发送使用可取消的单进程协调，发送前重新检查事件及评论状态，防止删除完成后仍按旧快照开始投递；已开始的投递仍受 20 秒期限约束，已发邮件不能召回。
- 删除父评论后，刷新同站点、同页面直接回复的 Telegram 消息，去掉父引用并保留回复正文；回复后来被删除时重新排入撤回，旧一轮完成写回不覆盖新一轮待处理事件。
- 源码启动默认仅监听 `127.0.0.1`，保持容器监听契约不变；评论区开发 demo 固定使用本机 API，禁止 URL 查询参数覆盖服务端地址。
- Cap 公网地址分类拒绝 IPv6 `fec0::/10`；登录配置、管理查询和通知 worker 传播调用方取消。非法密码和已取消登录在 bcrypt 前退出，格式正常的未知用户名仍执行密码比较。
- 密钥文件替换失败时保留旧文件；构建上下文排除嵌套运行数据；文档产物拒绝软链接和特殊文件；npm 恢复发布先核验原发布记录及不可变 tag 提交，再执行该提交的检查脚本。

## [0.3.5] - 2026-10-05

### 变更


### 修复

- 管理后台切换「评论」「站点」「通知」「安全」时预留滚动条位置，修复长短页面切换和数据加载导致的整页横向抖动。

## [0.3.4] - 2026-10-05

### 变更

- CI 增加固定版本 `govulncheck` 与全工作区锁文件依赖审计；高危及严重 JavaScript 依赖漏洞、可达的 Go 漏洞及扫描失败会阻止通过。SDK 增加真实浏览器的加密身份存储边界检查。
- 根 README 默认使用英文，并提供简体中文与繁体中文版本。

### 修复

- 修复后台首次打开时，会话检查取消登录验证配置请求、导致验证码偶发不显示的问题。验证加载期间禁止提交；加载失败后可重试，保留已填账号密码，重试不会自动登录。
- 文档工具链使用已修复的 Vite 6.4.3，并更新 `brace-expansion` 间接依赖，修复持续安全检查发现的依赖漏洞。
- 提交遇到网络中断、超时、无效响应或服务端错误时，评论区保留草稿并提示结果尚未确认，避免误报「尚未提交」；不自动重试。来源检查、验证码配置与验证、写事务共用 8 秒处理预算并遵循请求取消，SDK 保留 10 秒请求超时。
- 可选访客身份读取不再阻塞首屏评论加载，保存身份不再延迟发布成功反馈；较晚恢复的身份不覆盖用户编辑。
- 公共列表和提交复用已验证的站点配置，减少重复查询；博主口令比较提前排除不符合既有口令规则的候选值。

## [0.3.3] - 2026-10-04

### 变更

- HTML 加载器支持 `data-i18n`（`zh-CN`、`zh-Hant`、`en`），作用与 SDK 的 `i18n` 参数相同，可以覆盖站点设置的评论区语言；无效值忽略。加载器自己的失败提示也随之切换语言，未设置时按页面 `<html lang>` 选择，其他情况为简体中文。
- 三语文档按源码复核并补齐缺失内容：英文与繁体中文 SDK 页补充文档站 Demo 的服务地址与站点 ID，Docker 部署、常见问题和升级页恢复与简体中文一致的步骤；备份与恢复页改为按步骤恢复；API 参考把 `i18n` 归入 `formConfig` 并补充 `login-config` 的 `locale`；SDK 页补充 `init()` 失败后的状态和 `reload()`、`setPageKey()` 的调用前提。
- 修正文档与实现不符之处：Smoji 图片来源自 v0.3.0 起提供；HTML 加载器只在脚本加载、初始化失败或超时时显示自己的重试按钮，评论接口出错由评论区提示；超长页面 key 会使评论区无法初始化；密钥文件问题只在启动时报错；Telegram 限速时取较长的等待时间。英文页引用的后台与评论区标签改为界面上的实际英文文案。
- 配置模板中站点 `i18n` 的说明改为各语言版本的译文；HTML 接入示例说明改用实际属性名，并补充 Cap instrumentation 需要的 `'unsafe-eval'`。
- 后台文档补充站点的「评论区语言」字段；API 参考补充 `EcokuSite` 站点管理凭据只能墓碑删除本站评论的规则。
- 开发环境的 `mise.lock` 补充 Windows 平台的 Go、Node.js 与 pnpm 下载地址和校验值。

### 修复

- 执行 `admin reset-password` 后，首次登录设置页预填当前用户名，不再固定填 `admin`，避免保存时把改过名的账户改回 `admin`。需要改密的会话在登录与会话接口中返回 `username`。
- 评论区不再为第 16 层评论显示「回复」按钮；服务端以 `422` 拒绝过深的回复时，评论区提示「回复层级已达上限，请回复较上层的评论。」，不再显示笼统的提交错误。

## [0.3.2] - 2026-10-04

### 修复

- 普通 CI 不再运行 npm 发布预演，避免已发布同版本导致主线打包任务失败；增加 CI 打包与发布边界检查。
- SDK 的 `i18n` 参数现在同时决定评论区文字、`lang` 属性和 Cap 验证组件的语言，不再被站点语言覆盖；首屏和首次加载失败时的按钮、标题也使用该语言。
- 英语与繁体中文评论区在未完成人机验证时显示「请完成验证」，不再显示笼统的「提交不符合要求」；繁体中文的「回覆」按钮不再显示简体字。默认的博主标志随评论区语言切换，简体中文默认无评论文案与站点设置一致。
- 管理后台刷新页面后保持 `ECOKU_ADMIN_LOCALE` 设定的语言；切换「已删除」等界面更新后的文字不再被翻译层改回旧值；访客昵称、邮箱、引用内容、页面标题与站点名称不再被当作界面文案翻译。日期分组按后台语言显示。
- 进入管理后台时不再自动聚焦导航，页面加载后不再出现焦点框；登录后焦点移到页面标题。
- 站点接口拒绝未知的 `i18n` 值并返回 `400`；`ECOKU_ADMIN_LOCALE` 无效时在启动日志中提示并改用 `zh-CN`。
- 英语与繁体中文后台补齐站点设置的说明文字、博主身份校验提示等此前未翻译的文案。

### 变更

- 更新 GitHub Actions 的固定 SHA，移除 pnpm setup 的 Node 20 弃用告警；工具链保持与开发环境一致。依赖优先读取缓存、统一 Go 的 CGO 设置，减少文档产物压缩开销与 manifest 合并的容器启动开销。
- 文档 Demo 改用 npm 发布包，移除对本地 SDK 构建的依赖；文档依赖版本在对应 SDK 发布后更新。
- 管理后台按已批准的 v16 减少横线与下划线：站点、通知和安全表单改用带边框的输入框，窄屏时标签位于输入框上方；「新增站点」和测试发送改为小按钮，文字操作平时不显示下划线，验证方式以底色标出所选项。评论区语言改为单选。
- 允许来源、通知收件人和 Telegram 接收目标改为逐项输入：按 Enter 新增下一项，空项按退格删除，粘贴多行或逗号分隔的内容自动拆分；离开该项后提示错误，来源缺少协议或带有路径时可一键改正，重复项保存时合并。
- 通知邮件页眉改用「區」印章：印章是服务端内置的 PNG，以 `multipart/related` 内嵌图片随邮件发送，不加载远程图片；邮件客户端不显示图片时页眉仍有文字 Ecoku。

## [0.3.1] - 2026-10-03

### 变更

- 评论区和管理后台增加 `zh-CN`、`zh-Hant`、`en` 三语配置：后台读取 `ECOKU_ADMIN_LOCALE`，站点保存默认评论区语言，SDK 的 `i18n` 参数可以覆盖站点设置；schema v12 为站点保存语言字段。
- 配置模板按源码中的实际作用说明参数，取消「旧版兼容」分类，移除被忽略的后台开关；三语部署页与配置参考同步区分默认行为、可选覆盖和固定约束。
- 文档以 v0.3.0 为公开部署起点，内测版本归档并移除旧镜像操作指引；补充 npm SDK 和 VitePress 接入，修正持久密钥、备份和 Smoji 的说明，统一中文排版与纸墨细滚动条。
- Woodpecker 仅保留文档部署运行，其余验证与 Forgejo 镜像工作流保留 YAML 并显式禁用；完整验证、镜像、npm SDK 和 Release 统一由 GitHub Actions 执行。Compose、当前部署文档及发布校验改用 GHCR 精确版本，历史发布说明保持原样。

### 修复

- 后台翻译仅在内容变化时更新文本，避免英语或繁体页面的观察器重复触发。
- 移除切换文章和评论翻页时的可见成功提示，翻页仍通过页码播报；保留发布成功与加载失败提示。文档 Demo 使用同版本 SDK。
- 文档站 Demo 评论区配色跟随 VitePress 手动明暗切换，保留正在输入的草稿；三语 SDK 接入示例补充主题变量映射。
- 修复 npm 发布 tarball 路径缺少 `./` 而被识别为 GitHub 仓库的问题，CI 增加真实 npm 发布 dry-run；支持从已验证的原始 Release 产物手动恢复 npm 发布，无需移动 tag。

## [0.3.0] - 2026-10-03

### 变更

- 新增 GitHub Actions 验证与 tag 发布流程：缓存依赖、并行验证前后端与文档，原生构建 GHCR 双架构镜像，以同版本发布 npm SDK，成功后创建附带 SDK 包与校验和的 GitHub Release。Woodpecker 配置和文档部署保持不变。
- 将 YAML 字段、默认值、可选值和示例集中到完整注释模板，部署页与配置参考直接引用四语模板；旧兼容字段保持注释。
- 文档在 Markdown 解析后统一补齐链接、粗体、斜体、删除线和行内代码与相邻正文之间的半角空格，保留代码块和链接地址原样。
- 站点的 Smoji 设置新增选填的图片来源，支持自行托管工作台导出的 JSON、继续从指定 CDN 加载图片；留空保持原来的清单同源规则。清单加载、评论提交、评论显示和邮件通知统一使用管理员配置的来源。
- schema v11 为站点新增 `smoji_image_origin`，旧站点默认留空，保留已有配置和评论。升级前应停服冷备份；回滚到 schema v10 需恢复升级前备份。
- Compose 模板直接设置 `TZ: Asia/Shanghai`；四种语言的部署文档补充公网地址、文件权限、可信代理和时区的用途及操作链接。
- 文档站保留原有布局，统一使用管理后台的纸墨明暗配色、系统字体、代码高亮与 Mermaid 图表颜色，调整正文排版和卡片样式。

### 修复

- 修正文档搜索翻译的初始化顺序与默认语言配置，简中搜索按钮和提示正确显示中文。

## [0.2.9] - 2026-10-02

### 变更

- 新实例不再要求填写管理员密码哈希、会话签名密钥或通知加密主密钥。首次启动自动创建 `admin`、随机临时密码和 `data/ecoku-secrets.json`，首次登录必须设置正式用户名和密码。
- 增加 schema v10 持久管理员账户表、首次改密会话和本机 `admin reset-password` 命令。改密成功后临时会话失效，并直接进入后台的「新增站点」状态。
- v0.2.8 及更早实例继续读取旧的管理员环境变量、通知主密钥、数据库路径、文件日志路径、YAML `sites` 和 `management_key_env`。升级时先导入持久状态；确认运行正常后可停服备份并删除旧环境变量，让程序改用 `/data`。
- 新部署 Compose 删除 `env_file` 和 `app/logs` 挂载，日志写到 stdout；旧 Compose 在兼容期内仍可运行。

### 修复

- 管理后台的标签页图标不再返回 404：服务端提供 `/admin/favicon.svg`；静态目录里没有该文件时服务照常启动。
- Chrome 中保存设置后，可编辑字段不再残留只读字段的虚线下划线。
- 通知收件人与接收目标 ID 的格式错误显示在说明文字下方，不再被挤成一字一行。
- 回复引用中的表情包显示为 `[表情：标签]`，不再显示原始标记。
- 删除评论后，该评论在原位淡出，列表不再闪现加载骨架，滚动位置保持不变；从回复引用跳到父评论时恢复短暂高亮。
- 保存栏打开时，提示消息显示在保存栏上方，不再与之重叠；连续出现相同的提示时会重新显示并重新朗读。
- 会话过期导致页面刷新后，登录页显示“管理会话已过期，请重新登录。”。
- 四种语言的文档首页统一使用已批准的「區」标识，与导航栏及 favicon 一致，移除旧首页图像。

### 文档

- 配置、API、部署、备份与本地开发说明同步精简；部署页改为自动创建管理员与密钥，旧实例迁移步骤独立说明。四种语言新增 v0.2.9 升级说明，包含 schema v10、首次启动、旧配置兼容、持久密钥迁移、日志挂载与回滚。
- 管理后台说明中的站点字段改为「访客邮箱」「访客网站」两行；英文、日文 Smoji 说明恢复与标记示例一致的清单示例和标记格式占位。

## [0.2.8] - 2026-10-01

### 变更

- 管理后台改为按日期分组的评论流与就地删除确认；设置表单采用行式字段，只在有修改时显示保存栏，并在离开前确认；增加键盘快捷键与窄屏底部导航。管理后台与文档站更新为「區」印章标识。
- 官方镜像内置容器路径：`site.log_path`、`client.static_dir`、`admin.static_dir`、`database.sqlite.path` 省略时分别取 `/var/log/ecoku/ecoku.log`、`/app/client`、`/app/admin`、`/data/ecoku.sqlite3`，`admin.enabled` 省略时为 `true`；源码运行的默认值不变，已显式写出的字段仍然优先，旧配置文件无需修改。
- `admin.username_env`、`admin.password_hash_env`、`admin.token_key_env`、`notifications.encryption_key_env` 省略时使用标准变量名 `ECOKU_ADMIN_USERNAME`、`ECOKU_ADMIN_PASSWORD_HASH`、`ECOKU_ADMIN_TOKEN_KEY`、`ECOKU_NOTIFICATION_ENCRYPTION_KEY`。
- `admin.allowed_origins` 省略时取 `notifications.instance_public_url` 的来源。
- 部署模板精简：`app/config.yaml` 只需 `notifications.instance_public_url`；`ecoku.env` 去掉 `GIN_MODE`（镜像已设置）；`compose.yaml` 去掉 `logging` 段，改用 Docker 守护进程的日志设置。

### 修复

- 站点保存失败时保留未保存的名称、博主口令等草稿，不再恢复为旧配置；通知和安全设置加载失败时禁用表单并提供重试。

### 文档

- Docker 部署页改为三个文件的填写说明：给出 `ecoku.env` 的字段与示例，只为密码哈希和两把密钥提供生成命令；配置参考标注容器内默认值。
- 管理后台操作说明同步评论流、设置保存与快捷键；新增四语言 v0.2.8 升级说明，注明 schema v9 不变，以及采用精简配置后的回滚步骤。

## [0.2.7] - 2026-09-29

### 变更

- 通知邮件按已批准的 v6 设计改版：配色、6px 圆角与深色模式改用评论区 v17 / 管理后台 v13「纸与墨」token，正文与标题使用系统自带的中英文无衬线字体栈（Georgia 只用于 `Ecoku` 字标），改为表格布局并兼容 Outlook；新增预览摘要，主按钮改为墨色。
- 邮件主题在原标题后追加“：[文章标题]”，不同文章的通知不再被邮箱合并成同一会话；页面没有标题时不追加。新回复邮件补充文章标题与发布时间，访客回复邮件补充文章标题与回复时间，博主本人的评论显示博主标志。
- 邮件发件人显示为站点名称，并补充 `Date`、`Message-ID`、`Auto-Submitted: auto-generated` 与 `X-Auto-Response-Suppress` 头。
- Telegram 通知增加发布时间，被回复的评论改用引用块并注明作者；正文上限由 1200 调整为 1000 个字符，确保加入新字段后仍不超过 Telegram 长度限制。
- 删除评论时同步处理通知：尚未发出的通知取消；发往被删除评论私有邮箱的访客回复邮件从队列中删除；已发出的 Telegram 消息改写为“这条评论已被删除，通知内容已移除。”。已发出的邮件无法撤回。
- 通知队列：收件邮箱被拒（SMTP 55x）或 Telegram 会话不可用（HTTP 400/403）时不再重复尝试；Telegram 限速（HTTP 429）按 `retry_after` 推迟；用完 8 次尝试的记录标为已放弃，不再被反复扫描；已完成的记录保留 30 天后自动清理。

### 修复

- 邮件中的表情包不再显示为 `![smoji:…](…)` 原始标记：与当前表情包清单同源时显示为图片，否则显示为 `[表情：标签]`；Telegram 与纯文本邮件同样显示为文字标签。
- 邮件时间改为与评论区相同的显示时区并注明 UTC 偏移，不再固定按 UTC 显示且不加说明。
- 在 Windows 等缺少对应字体的邮件客户端中，正文与标题的中文不再回落为宋体。
- 评论已被删除时，不再向博主投递内容为空的通知。

### 数据库

- schema v8 → v9：原位重建 `notification_outbox`，增加 `exhausted` 状态、Telegram 撤回事件、`provider_message_id` 与按评论的索引；保留全部记录、id 与自增序号，已用完 8 次尝试的失败记录改为 `exhausted`。迁移在单个事务中完成，无向下迁移，升级前需停服冷备份。

### 文档

- 「通知」页更新邮件内容、主题格式、时区与表情包显示、Telegram 字段、不可重试的失败与记录保留期，新增「删除评论之后」一节；「管理后台」的墓碑删除说明链接到该节。
- 按源码核对四语言的接口、命令行、配置、Docker 部署、备份恢复、人机验证、Twikoo 迁移与常见问题页面：补充 `405`/`413`/`429`/`503` 等状态码、`afterId` 分页、站点 `revision` 与 `409` 冲突、管理密钥权限范围、`--dry-run` 输出与快照恢复步骤；`ecoku.env.example` 顶部说明改为只列出为空时拒绝启动的变量。
- 新增 v0.2.7 升级说明。

## [0.2.6] - 2026-09-29

### 变更

- 管理后台按已批准的 v13 设计统一视觉：配色、圆角与深色 token 改用评论区 v17「纸与墨」，界面字体改为系统自带的 CJK 与英文字体栈，不加载网络字体；移除原系统衬线栈与蓝灰强调色。功能、接口与数据不变。
- 站点切换从顶栏移至「评论管理」列表左上角，窄屏同样可用；只有一个站点时显示为静态名称。「通知设置」「安全」不再显示站点选择器。
- 「评论管理」：详情操作移至顶部工具栏；仍有回复的墓碑显示“仍有回复，不能彻底删除”；删除确认框列出目标评论并以操作名作为按钮；列表增加加载骨架、失败重试与上下方向键切换；分页改为图标按钮与合计条数。
- 「站点管理」：表单分为基本信息、评论区、表情包、博主身份四组，保存栏固定在底部，校验失败时提示需要修改的数量并聚焦第一处错误。
- 「通知设置」：SMTP 服务器与端口同行，加密方式改为 SSL/TLS / STARTTLS 分段选择，端口占位随加密方式变化；渠道关闭时收起字段并提示需保存；移除固定勾选的「访客收到回复时」复选框，改为说明文字。
- 「安全」与登录页按新视觉重排；Cap 组件保留官方 260×58px 几何，外框圆角跟随后台 token。

### 文档

- 管理后台文档同步站点切换位置、表情包开关与“仍有回复，不能彻底删除”提示；通知文档移除固定勾选选项的说明。
- 按源码重写四语言文档站点：导航调整为指南、部署、接入、参考四组；新增「通知」「人机验证」「命令行」页面，配置参考移至 `reference/configuration`；被链接的标题统一使用跨语言共享的 ASCII 锚点。
- 修正与实现不符的说明：npm 包 `ecoku` 尚未发布，SDK 改为从实例加载 UMD；Cap 实例必须是公网 HTTPS 地址；`admin.allowed_origins` 不能与站点来源重复；删除与测试通知的限流分别计数；通知重试间隔与次数；深层回复 `@被回复者` 的显示层级；加载器缺少属性时静默跳过。
- 各版本升级说明统一为发布信息、变更、兼容性、升级、回滚五部分；文档站点自身的发布说明移至 `docs/contribute/docs-deploy.md`。

## [0.2.5] - 2026-09-26

### 变更

- 评论区默认样式改为已批准的 v17「纸与墨」：身份字段为横线填写栏，正文直接写在发表卡片上；唯一的实心墨色主按钮，表情、预览、取消与排序为文字按钮；悬停只改变文字颜色；6px / 3px 圆角，时间、折叠、字数与页码使用等宽字体；博主标志、链接悬停与表单错误使用朱砂强调色；Cap 保留官方 260×58px 几何，外框圆角改为跟随 Ecoku token。评论行为、文案与 DOM 类名不变。
- 默认 `--ecoku-*` 变量改为零优先级声明，宿主在 `.ecoku-comments` 上写同名变量即可覆盖，不再需要提高选择器优先级。新增 `--ecoku-accent`、`--ecoku-danger`、`--ecoku-radius`、`--ecoku-radius-sm`、`--ecoku-shadow`、`--ecoku-font-mono`、`--ecoku-font-size`、`--ecoku-font-size-small`、`--ecoku-font-size-title`；`--ecoku-focus` 现用于键盘焦点框。已有宿主覆盖样式可能与新默认值叠加，升级后请检查自定义 CSS。
- 触屏设备上的评论输入框不小于 16px，避免 iOS 聚焦时放大页面。

### 修复

- `data-theme="auto"` 不再固定 `color-scheme`，改为继承宿主页面；站点手动切换明暗且与系统设置不一致时，使用 `light-dark()` 定义颜色的宿主不再出现评论区反色。博主标志颜色随之跟随宿主明暗。
- Turnstile 服务端验证禁止跟随 HTTP 重定向；收到重定向时按验证服务不可用处理，保留现有超时和失败关闭行为。
- 修正四语言升级导航的最新版本标记，从 v0.2.2 移至已发布的 v0.2.4，与升级正文一致。
- 核对 v0.2.3 / v0.2.4 tag 与当前源码，同步四语言 VitePress 发布状态、配置默认值、API 响应示例与 SDK 接入片段；修正 SMTP 端口、环境变量重建、加密存储和 Twikoo 预检/导入说明，清除过时 Smoji 示例描述。v0.2.4 已发布，历史章节中的发布准备提示不再代表当前状态。
- 文档站点 Nginx 模板补充 `.html` 路径匹配，适配 VitePress `cleanUrls`，修复文档内页直接访问或刷新时返回 404。

### 部署

- 文档 CI 改为仅挂载单站点目录，使用 `html → releases/<发布标识>` 与站点内 `.deploy.lock`；保留原子切换，成功后仅保留当前版与刚被替换的上一版，清理更早发布目录；失败或过期发布不触发清理。首次发布前需将旧站点软链接改为实体目录，并调整 Web 服务根目录至 `html`。

## [0.2.4] - 2026-09-16

发布准备：等待 master CI 验收与 tag 发布；镜像尚未发布。

### 修复

- 验证码先于博主口令比较与身份校验，阻止缺少或无效 CAPTCHA 时探测口令是否命中。
- 访问日志仅记录路由模板，未知路由使用固定值，阻止路径控制字符注入及动态路径内容写入日志。
- 新回复最多 16 层后代，拒绝第 17 层并提示回复较上层评论；保留历史数据和既有读取预算。

### 管理会话

- 管理后台改为 HttpOnly Cookie 与 SQLite 可撤销会话，登录后固定 8 小时，刷新和关闭重开可恢复且不续期；退出撤销当前会话，失败保留界面并提示重试。
- 登录响应不再返回 token；新增会话恢复和退出接口。Cookie 写操作与登录校验管理端 Origin；旧版未登记 Bearer 失效。

### 升级

- schema v7 → v8，仅新增管理员会话表及索引，原位事务迁移，保留业务数据和历史迁移记录。回滚旧镜像必须恢复升级前整库冷备份。
- `admin.token_ttl_minutes` 固定为 480（可省略）；旧自定义值需调整。同步四语言会话、API、配置及 v0.2.4 升级指南，纠正历史回填与验证码 IP 文档。

### 文档


- 文档首页插图悬停时保持居中，修复向右下方偏移的问题；简繁中文标题按语义分行，避免单字落行。

## [0.2.3] - 2026-09-16

发布准备：等待 master CI 验收与 tag 发布；镜像尚未发布。

### 修复

- 停止站点设置保存时重授博主身份；口令显式校验 UTF-8 72 字节上限，保留已有 bcrypt 哈希。
- SMTP 全流程可取消并受 20 秒期限约束；通知完成写回失败时保留结果重试，输出脱敏诊断；Telegram 在转义前裁剪文本，保留完整链接。
- Twikoo 导入保持乱序父子关系，按最终关系统计根评论与回复。
- 评论和管理文本输入允许完整 Unicode 字符；管理请求取消、超时与迟到结果分离；Loader 超时可真正重试并销毁旧实例。
- Smoji 默认端口与括号路径正常往返；补齐选择器键盘与 ARIA 关联，清理迟到清单和回复验证码。
- SDK `setPageKey(pageKey, pageTitle?)` 同步标题，省略时清空；四语言同步权限安全的备份/升级流程、配置默认值、监听地址与版本导航。

### 升级

- 保持 schema v7、已有迁移、环境变量、挂载和已保存配置兼容，不清理或批量改写历史数据。旧版本已误标的博主记录无法自动识别，需另行核实处理；通知仍为至少一次投递语义。


## [0.2.2] - 2026-09-13

### 修复

- Smoji 选择器改为对齐评论或回复表单底栏右侧，宽度不超过底栏，修复窄屏下弹层左侧超出页面的问题；默认样式与无主题样式同步调整。

## [0.2.1] - 2026-09-12

### 修复

- Smoji 容量与当前素材库对齐：64 包、每包 600 项、总计 6000 项、1 MiB UTF-8；流式限制正文大小，8 秒超时覆盖完整下载，补齐 JSON 类型、标签控制字符和图片 URL 校验。

### 新增

- Smoji v1 支持可选 `base` URL 模板，条目可省略重复 `src`；保留旧格式和显式地址覆盖，展开后维持同源限制。无 UI 布局、数据库或配置键变化。

## [0.2.0] - 2026-09-12

### 文档与接入

- 全面审查并校正文档中的 API、配置、部署、备份恢复、反向代理与 Twikoo 导入说明，统一四套语言文档的运行时契约。
- 补充评论列表预算、游标分页、读取限流、状态码和管理端接口参考；完善 HTML、Hugo、SDK、Smoji 接入示例。
- 修正 `import-twikoo` CLI 语法与参数名称（`--site`），修正评论提交请求体字段（`mark`/`content`）与状态码（201 Created），补全管理端端点与配置字典种子说明。
- 重构 VitePress 文档导航、搜索、Mermaid 图表与响应式样式，并新增根 README 的快速开始和文档索引；`master` push 自动发布文档。

### 升级边界

- 本版本不改变 SQLite schema、运行时镜像构建契约、环境变量或 Compose 挂载；升级仍使用精确镜像 tag。
- 从 v0.1.9 升级：停服冷备份 → 修改精确镜像 tag → `sudo docker compose pull && sudo docker compose up -d` → 健康与业务检查。详见四套文档的 `self-hosting/upgrades/v0.2.0`。

## [0.1.9] - 2026-08-31

### 修复

- 修复公开评论列表 CWE-400：完整线程读取限制为 16 层后代、200 个节点及 1 MiB JSON；统计最多检查同站点/页面的 10,000 条 ID/父关系，查询共享只读快照与 2 秒超时，并限制最多 4 个列表处理并发。超预算返回 422，不静默截断；新增 `parentId` / `afterId` 单层游标分页，大页面可按需读取。现有 SDK 继续使用完整线程模式，超预算显示既有加载失败状态，不自动抓取分页。
- 新增 `rate_limit.comment_list`，默认每 IP 每 60 秒 60 次，复用可信代理与 429 / `Retry-After` 行为；各限流器最多保留 10,000 个活跃地址桶，容量用尽拒绝新地址而不淘汰活跃桶。未配置新键时使用默认值；无 schema、环境变量或 Compose 挂载变化。
- 列表限流、并发预算和超时在 CORS 查询前生效（包含预检和非法来源），来源查询改为单条存在性检查；SQLite 连接重建时重新应用外键、同步级别和忙等待设置，避免取消事务导致后续连接失去外键约束。

### 升级边界

- 从 v0.1.8 升级保持 schema v7，不新增迁移、环境变量、挂载或容器权限要求；旧配置省略 `rate_limit.comment_list` 时使用默认值。预算内的 SDK 响应不变，超大线程/页面可能返回 422；未配置可信代理时代理后的访客可能共享读取额度。详见四套文档的 `self-hosting/upgrades/v0.1.9`。
- 升级顺序：停服冷备份 → 修改精确镜像 tag → `sudo docker compose pull && sudo docker compose up -d` → 健康与业务检查。需等待目标镜像发布完成；CI 不部署生产、不操作生产库。
- 回滚到 v0.1.8 前删除新增的 `rate_limit.comment_list` 或恢复旧配置，否则旧版会因未知字段拒绝启动。两版都是 schema v7，通常可保留当前数据库回滚镜像；只有确认数据异常并接受丢失备份后新增数据时，才显式恢复冷备份。回滚会重新暴露 CWE-400。

## [0.1.8] - 2026-08-27

### 新增

- 站点管理新增可选 Smoji 开关与单一远程清单 URL；评论区只在首次打开选择器时动态加载 v1 清单，不在 Ecoku 镜像中打包表情资源；
- 表情选择结果以包含完整直链的 `![smoji:标签](URL)` 标记保存，公开渲染使用安全 DOM 图片节点，功能关闭时按纯文本显示历史标记；评论预览与管理端评论查看也遵循同一安全渲染边界。

### 升级边界

- SQLite schema 从 v6 原位、事务性升级至 v7，为 `sites` 增加 Smoji 启用状态与清单 URL。无新增环境变量、配置键、Compose 挂载或容器权限要求。升级前须停服冷备份；写入 v7 后若回滚旧镜像，必须恢复停服前的整库备份。

## [0.1.7] - 2026-08-26

### 变更

- 本地开发、CI 与容器构建工具链固定为 Node.js 24.19.0、Go 1.27.0、pnpm 11.24.0；移除 Corepack 依赖并统一使用 pnpm。运行时镜像仍为 Alpine 3.24.1；
- Woodpecker 完整前后端/服务端门禁改为只在 `master` push 与目标为 `master` 的 pull request 运行；`v*` tag 只做版本/Compose 一致性校验，随后直接并行构建 amd64/arm64 镜像并发布 manifest，不再重复同一提交的完整测试；
- 保留并说明每架构独立的 BuildKit registry cache（`mode=max`），避免多架构 cache manifest 相互覆盖；
- 文档改为 `docs/` 下的 VitePress 站点（pnpm workspace）：简体中文为默认语言，另有繁体中文、英语、日语；覆盖介绍、特性、Docker 自托管、反向代理、后台配置、备份、Twikoo 导入、按 tag 升级说明与常见问题。产品约束移至 `docs/internal/`，不进入站点导航。CI 增加 `pnpm docs:build` 与输出边界检查；
- 新增仅限 `master` manual 的文档构建/发布流程，固定调度到文档服务器 agent；候选完整验证后通过 trusted volume 原子替换 `/var/www/docs.via.moe` symlink，并立即尝试删除旧候选。该流程不依赖完整测试流程；
- 本地构建产物、运行数据与一次性发布验证统一放在根目录 `tmp/`，并从 Git 与 Docker 构建上下文排除。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v6；不新增环境变量、Compose 挂载或配置键；
- 容器仍以 UID/GID `10001:10001` 运行，`/data`、配置与日志挂载路径不变；从 `v0.1.6` 升级不需要调整容器权限；
- 从 `v0.1.6` 升级仍须先停服冷备份，再把 `compose.yaml` 的精确镜像 tag 改为 `v0.1.7`，然后执行 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.6`。两版均使用 schema v6，一般不必替换数据库；若启动或验证异常，仍使用停服前备份恢复。

## [0.1.6] - 2026-08-18

### 修复

- 修复启用 Cap instrumentation 后管理员登录持续 `instr_timeout`：当前 Cap 3.x 生成的 sandboxed instrumentation 脚本会调用 `eval` / `new Function`，管理端仅在 Cap 为当前启用方式时为其精确 Origin、WASM、Blob Worker 和 nonce 额外开放 `script-src 'unsafe-eval'`；关闭或切回 Turnstile 后即使保留 Cap 配置也不会继续放宽 CSP；
- 补充三态 CSP 回归测试，并修正严格 CSP 文档：`'wasm-unsafe-eval'` 只允许 WebAssembly，不能代替 instrumentation 所需的 JavaScript `'unsafe-eval'`。拒绝这一安全权衡的宿主必须关闭该 Cap Key 的 instrumentation 或改用 Turnstile，不能用 `*`、`unsafe-inline` 或自动降级绕过。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v6；不新增环境变量、Compose 挂载或配置键；
- 从 `v0.1.5` 升级仍须先停服冷备份，再把 `compose.yaml` 的精确镜像 tag 改为 `v0.1.6`，然后执行 `sudo docker compose pull && sudo docker compose up -d`；
- 若曾为恢复管理员登录而暂时关闭 Cap instrumentation，升级后先确认管理端响应 CSP 只在 Cap 模式包含 `'unsafe-eval'`，再重新开启 instrumentation，并分别验证管理员登录与评论提交；
- 回滚时改回 `v0.1.5`。两版均使用 schema v6，一般不必替换数据库；若启动或验证异常，仍使用停服前备份恢复。

## [0.1.5] - 2026-08-17

### 变更

- 实例级机器人验证改为关闭 / Cloudflare Turnstile / 自托管 Cap 三态选择，同时保护访客评论与管理员登录；Turnstile 兼容保留，Cap 从配置实例加载 Widget/WASM 并使用 JSON Siteverify，浏览器统一提交单次 `captchaToken`。
- 管理端和评论区采用已批准的安全 v12 / 评论 v16：Cap 保留官方 260×58px 几何、SVG 状态与署名，只映射 Ecoku 颜色和字体 token；两套 Secret 分别加密且只回显「已设置」。
- 增加停服运维命令 `captcha status` / `captcha disable`；故障恢复显式关闭当前验证但保留两套配置，不提供自动降级或环境变量绕过。
- 管理端 CSP 为 Cap 实例 Origin、WASM、Blob Worker 和 instrumentation 生成精确 nonce；Cap HTTPS 出站 Siteverify 拒绝重定向、localhost、私网和非公网解析结果。

### 升级边界

- SQLite schema 从 v5 升到 v6：事务性把 `turnstile_settings` 重命名为 `captcha_settings`，保留现有开关、Sitekey、加密 Secret 与 revision，默认 provider 为 Turnstile，再增加 Cap 实例、Site key 与加密 Secret 字段；
- 升级前必须停服冷备份。已写入 v6 的数据库不能只换回旧镜像；回滚必须恢复停服前的整库备份；
- 升级后若选择 Cap，需在 Cap Key 中允许管理端与全部评论站点 Origin，并验证严格 CSP、Widget/WASM、管理员登录和评论提交。

## [0.1.4] - 2026-08-15

### 变更

- 文档：新增 `docs/README.md` 索引与 `docs/development/local-setup.md` 本地开发指南；自托管指南补充目录、限流拓扑表、Cloudflare CDN 示例、`caddy fmt --overwrite`、定时冷备份与故障排查表。
- 测试：管理端站点更新保存博主口令时回填历史 `is_blogger` 评论。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v5；
- 从 `v0.1.3` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.4`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.3`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.3] - 2026-08-15

### 变更

- 博主身份改为口令证明：管理端配置昵称、邮箱和口令；公开评论区只在昵称栏填口令，服务端改写为配置昵称、私有邮箱和站点 URL。评论展示徽章、昵称与站点链接，无头像。`isBlogger` 读取存储字段；升级到 schema v5 以及保存口令时按昵称+邮箱回填历史博主评论。
- 通知按入队时的每个收件人/目标拆成 outbox 行，投递时不再重判渠道或是否博主；worker 启动收回全部 `processing` 行。SMTP 只允许 TLS/STARTTLS，邮件改用随机 MIME boundary 与 quoted-printable。
- management key 对评论 GET 列表/详情返回 403，只保留所属站点墓碑删除。评论提交请求体上限约 80KiB。禁止 `trusted_proxies` 为 `0.0.0.0/0` 或 `::/0`。
- 补记：Git 上存在 `v0.1.0-rc.4` 标签，当时未留下对应 CHANGELOG 章节。

### 升级边界

- 本版本把 SQLite schema 从 v4 升到 v5（博主口令哈希、`comments.is_blogger`、outbox `target`）；
- 从 `v0.1.2` 升级必须先停服做冷备份（主库 + 确认无 WAL/SHM），再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.3`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 启动后在管理端为站点设置口令，历史博主评论会被回填；
- 回滚必须换回 `v0.1.2` **并** 用停服前备份整库恢复。已写入 v5 的库不能跑在 `v0.1.2` 上。

## [0.1.2] - 2026-08-15

### 修复

- 评论昵称与时间按基线对齐，字号改为 14px，略大于时间与折叠/回复。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v4；
- 从 `v0.1.1` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.2`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.1`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.1] - 2026-08-15

### 修复

- 折叠按钮 `[+]` / `[-]` 按三字符等宽完整显示，不再被 16px 裁成竖条。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v4；
- 从 `v0.1.0` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.1`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.0`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0] - 2026-08-15

### 修复

- 评论提交的页面 key 只接受站内相对路径；通知「查看原文」链接解析后必须仍落在站点 host 上。

### 变更

- 评论区采用已批准的 v15：发表框/回复框与已发布正文同字号、同颜色、同行高；接入外壳不再显示
  「正在加载评论…」，保留加载失败重试与「评论服务尚未配置」。
- `[+]` / `[-]` 折叠控件提高选择器优先级，固定 16px 等宽，避免被宿主 `font: inherit` 撑成不等宽。
- 管理端采用已批准的 v11 系统衬线栈：`Noto Serif SC`、`Noto Serif CJK SC`、`Songti SC`、`STSong`，
  不加载网络字体。
- 接入可指定 JS/CSS URL。默认仍注入样式；设置 `data-css-url` / `cssURL` 后不再注入。容器提供
  `/client/ecoku.css` 与结构用 `/client/ecoku.unstyled.css`。Hugo 示例增加可选 `js_url` / `css_url`，
  并补充通用 HTML 示例。
- 浏览器 SDK npm 包版本改为 `0.1.0`。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v4；
- 从 `v0.1.0-rc.10` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.0-rc.10`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0-rc.10] - 2026-08-15

### 变更

- 评论区采用已批准的 v14：身份输入与标签同为 12px、正文色；Turnstile 宿主槽不超过 300px；
  已有身份时回复框不再显示「以某某身份回复 / 更换」。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v4；
- 从 `v0.1.0-rc.9` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0-rc.10`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.0-rc.9`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0-rc.9] - 2026-08-15

### 修复

- 管理端登录和评论区加载 Cloudflare Turnstile 时不再对带 `async` 的 `api.js` 调用
  `turnstile.ready()`。先前该调用会抛错且 Promise 挂起，登录页验证槽不出现，提交后提示
  「请完成验证后再登录」。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v4；
- 从 `v0.1.0-rc.8` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0-rc.9`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.0-rc.8`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0-rc.8] - 2026-08-15

### 变更

- 评论区采用已批准的 v13：根评论与回复发表框在正文下方挂载自适应 Cloudflare Turnstile；
  未启用时不显示验证槽。公共列表增加 `formConfig.turnstileSitekey`（空字符串表示关闭），不含 Secret key。
- 管理端增加已批准的「安全」页：实例级 Sitekey / Secret key，同时用于访客评论和管理员登录。
  Secret key 加密存储，界面只显示「已设置」。管理员静态页 CSP 允许 `challenges.cloudflare.com`。
- 评论区采用已批准的 v11：内联回复框与根评论发表框共用卡片与 32px 按钮；`[+]`/`[-]` 等宽；
  匹配博主身份的评论在昵称后显示可配置标志（默认 `[博主]`）。公共列表增加 `isBlogger` 与
  `formConfig.bloggerBadge`，不含邮箱。
- 评论区采用已批准的 v10 元信息行：时间戳、`[+]`/`[-]` 折叠与「回复」同列展示；时间格式为
  `YYYY-MM-DD HH:mm`，悬停提示为英文 IANA 时区与偏移。公共列表响应增加 `timeZone`，读取容器
  `TZ`（IANA）；未设置时回退 `Asia/Shanghai`。`TZ` 只写入 `ecoku.env`，不进入 `config.yaml`。
- 评论加载器在页面就绪后立即初始化，不再等待滚动到附近；宿主占位文案改为「正在加载评论…」。
- 自托管文档与仓库根 `compose.yaml`、`deploy/config.yaml.example` 对齐：推荐拓扑为宿主机
  `127.0.0.1:12123` 加本机反代；默认 `trusted_proxies` 保持空列表，不再要求填写 `127.0.0.1/32`。

### 升级边界

- 从 `v0.1.0-rc.7`（schema v2）升级会在原 SQLite 文件内依次事务性写入 v3 与 v4：v3 增加站点
  `blogger_badge`（默认 `[博主]`，可改成 `[OP]` 等或留空关闭），v4 增加实例级 `turnstile_settings`
  （默认关闭，不挑战访客或管理员登录）。启用 Turnstile 前必须先在 Cloudflare 把管理端与全部评论
  站点主机名加入小组件；
- 已有实例在 `ecoku.env` 增加 `TZ='<IANA>'` 后，用当前 `compose.yaml` 的 `env_file` 重建容器即可，
  不必改 `app/config.yaml`；
- 从 `v0.1.0-rc.7` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0-rc.8`，然后 `sudo docker compose pull && sudo docker compose up -d`；
- 回滚时改回 `v0.1.0-rc.7`，并用停服前备份替换已升级的数据库。已写入 v3/v4 的库不能只换回旧镜像。

## [0.1.0-rc.7] - 2026-08-15

### 变更

- 宿主接入改为 `data-ecoku-*` 选择器，外壳与挂载点 id 为 `ecoku-comments` / `ecoku-mount`，
  去掉 Twikoo 遗留的 `tcomment`。加载器暂时仍识别旧的 `#tcomment` 与 `.comment-*` 类名。
- 宿主 `ecoku.css` 仅用于滚动加载前的外壳，评论区样式仍由 SDK 注入。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v2；
- 从 `v0.1.0-rc.6` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0-rc.7`；
- 使用新 markup 的站点需要本版本加载器；旧接入方式仍可用。博客评论 partial 应在本镜像上线后再部署；
- 回滚时改回 `v0.1.0-rc.6`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0-rc.6] - 2026-08-15

### 变更

- 评论区采用已批准的紧凑发表框与列表标题布局，提交按钮文案为「发布」；
- 管理端默认 `auto` 配色，跟随系统浅色/深色，深色 token 与评论区对齐，不提供主题开关；
- 应用日志始终写入容器 stdout，因此 `docker compose logs -f` 可以跟随请求日志；`site.log_path`
  指向普通文件时仍额外保留进程内轮转副本。Compose 模板中的 `logging` 段只限制 Docker 日志体积，
  不是查看日志的前提。

### 升级边界

- 本版本不改变 SQLite schema，仍为 v2；
- 从 `v0.1.0-rc.5` 升级必须先停服做冷备份，再把 `compose.yaml` 的精确镜像 tag 改为
  `v0.1.0-rc.6`。`app/config.yaml` 的 `log_path` 可保持不变；
- 回滚时改回 `v0.1.0-rc.5`。本次未写入新 schema，一般不必替换数据库；若启动失败，仍用停服前备份恢复。

## [0.1.0-rc.5] - 2026-08-15

### 新增

- 站点注册表增加一组可选博主昵称与私有邮箱，用于服务端识别博主本人并按固定矩阵执行通知去重；
- 浏览器 SDK 支持在被回复评论下方直接填写身份与正文，并把共享身份使用非导出 AES-GCM 密钥加密后
  保存到 IndexedDB，保存后 7 天失效。

### 变更

- SQLite schema 从 v1 原文件内事务性升级到 v2；迁移只增加站点博主身份字段和版本记录，不自动删除
  数据库、WAL、业务数据或操作者备份；
- 管理端不展示通知判定预览，文档收敛为一份 Docker Compose 自托管指南。

## [0.1.0-rc.3] - 2026-08-14

### 变更

- 生产 Compose 固定使用 `v0.1.0-rc.3`，宿主目录收敛为 `app/config.yaml`、`app/logs/` 与
  `data/`，不再通过额外 `.env` 重复维护镜像版本；
- 容器默认使用 release 模式，运行环境文件只保留首次初始化所需的管理员与通知密钥；
- SQLite 启动时启用并验证 WAL、5 秒忙等待、`synchronous=NORMAL` 与外键约束；连接池仍保持
  单连接，避免在候选版本中未经压测扩大进程内并发边界；
- 服务收到 SIGTERM 后会先停止 HTTP 与通知 worker，再 checkpoint WAL 并关闭 SQLite，保证正常
  停服后的单文件冷备份边界；
- 管理端不再展示通知模板预览，也不再公开 `/admin/templates/*` 静态页面；实际 SMTP 与
  Telegram 通知模板及投递逻辑保持不变。

### 升级边界

- 本版本不改变 SQLite schema；首次启动会把现有数据库的持久化日志模式切换为 WAL。升级时必须
  原样保留 `data/ecoku.sqlite3`，并按停服备份流程处理运行期的 `-wal` / `-shm` 边车文件；
- 从 `v0.1.0-rc.2` 升级需要停服后把 `config.yaml` 移到 `app/config.yaml`，并把旧
  `data/ecoku.log`（若存在）移到 `app/logs/ecoku.log`。完整步骤和回滚方式见部署文档。

## [0.1.0-rc.2] - 2026-08-14

### 新增

- 容器内置并直接提供 `/client/ecoku-loader.js` 与 `/client/ecoku.umd.js`，静态站点无需复制 SDK；
- 增加从标准输入读取密码的 `hash-password` 命令，用于首次生成管理员 bcrypt 哈希。

### 变更

- 生产 Compose 改用当前目录下的 `config.yaml`、`ecoku.env` 和 `data/` 绑定挂载，不再声明命名卷；
- Hugo PaperMod 示例默认从 Ecoku 服务端延迟加载浏览器资源。

## [0.1.0-rc.1] - 2026-08-14

首个用于私有 Forgejo/Woodpecker 验证的候选版本。

### 新增

- 多站点纯文本评论、线程回复、墓碑删除和 SQLite3 持久化；
- 独立实例管理员、站点管理、SMTP/Telegram 通知与 Twikoo 首次导入；
- 可嵌入浏览器 SDK、同源管理端和 Hugo/通用静态站点示例；
- `linux/amd64`、`linux/arm64` 原生构建与 Forgejo 多架构容器镜像工作流。

### 安全边界

- 公共 DTO 不返回邮箱、管理字段、IP、UA 或地区；
- 生产 Compose 使用精确 RC 镜像标签、只读根文件系统、非 root 用户和持久化命名卷；
- CI 仅构建、测试并发布镜像，不连接部署服务器、不迁移数据库。

[0.1.0-rc.1]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.1
[0.1.0-rc.2]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.2
[0.1.0-rc.3]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.3
[0.1.0-rc.4]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.4
[0.1.0-rc.5]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.5
[0.1.0-rc.6]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.6
[0.1.0-rc.7]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.7
[0.1.0-rc.8]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.8
[0.1.0-rc.9]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.9
[0.1.0-rc.10]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0-rc.10
[0.1.0]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.0
[0.1.1]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.1
[0.1.2]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.2
[0.1.3]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.3
[0.1.4]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.4
[0.1.5]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.5
[0.1.6]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.6
[0.1.7]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.7
[0.1.8]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.8
[0.1.9]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.1.9
[0.2.0]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.0
[0.2.1]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.1
[0.2.2]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.2
[0.2.3]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.3
[0.2.4]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.4
[0.2.5]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.5
[0.2.6]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.6
[0.2.7]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.7
[0.2.8]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.8
[0.2.9]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.2.9
[0.3.0]: https://git.via.moe/dejavu/Ecoku/src/tag/v0.3.0
[0.3.1]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.1
[0.3.2]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.2
[0.3.3]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.3
[0.3.4]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.4
[0.3.5]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.5
[0.3.6]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.6
[0.3.7]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.7
[0.3.8]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.3.8
[0.4.0]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.4.0
[0.4.1]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.4.1
[0.5.0]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.0
[0.5.1]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.1
[0.5.2]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.2
[0.5.3]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.3
[0.5.4]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.4
[0.5.5]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.5
[0.5.6]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.6
[0.5.7]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.5.7
[0.6.0]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.0
[0.6.1]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.1
[0.6.2]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.2
[0.6.3]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.3
[0.6.4]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.4
[0.6.5]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.5
[0.6.6]: https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.6
[Unreleased]: https://github.com/DejavuMoe/Ecoku/compare/v0.6.6...master
