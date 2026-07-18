# Trade Record

Trade Record 是一个部署在 Cloudflare 上的个人投资研究与交易记录工作台。交易记录和 Research 信息流共用同一套部署与 D1/R2 绑定，但数据、页面和业务逻辑相互隔离。

- 交易工作台：IBKR 成交同步、持仓、账户快照、绩效、交易日历和复盘。
- Research 信息流：公司订阅、Research Inbox、原始文档、Activities 时间轴、Claims、来源链、Scenario、Catalyst、Risk、Review Queue 和 Daily Brief。

Research 只协助整理信息与证据，不生成交易信号，也不会修改 Entry、Stop、Target、仓位或 PnL。

> Research assistance only. AI-generated content requires human verification.

## 技术栈

- Next.js App Router、React、TypeScript strict
- vinext / Vite / Cloudflare Worker
- Drizzle ORM + Cloudflare D1
- Cloudflare R2 保存原始文档与附件
- Zod 输入与 AI 输出验证
- Vitest

交易与研究共用部署，但 Research 使用独立的 `/research/**` 页面、`/api/research/**` API、`research_*` 表和 `research-documents/` R2 前缀。

## 本地启动

需要 Node.js 22.13 或更高版本。

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars
npm run local
```

日常使用直接双击桌面上的 **Trade Record** 快捷方式，或运行项目根目录的 `Trade Record.cmd`。启动器会检测已有服务、清理失效 PID，并在首次依赖优化时最多等待 3 分钟；成功后会自动打开 `http://127.0.0.1:4173`，同时启动本机 IBKR 盘后同步 Worker。停止时可运行 `scripts/stop-local.ps1`。

## IBKR 盘后自动同步与图表口径

- Cloudflare Worker 在美股交易日纽约时间 22:15 后执行 Flex 与持仓日线同步；夏令时和冬令时使用两个 UTC Trigger，并由 Worker 按纽约本地时间去重。
- 如果平台定时事件延迟，用户下一次打开站点会在后台补跑当日任务，不阻塞页面，也不会触发整页刷新。
- 本地启动器会常驻一个轻量 Worker，每 15 分钟检查一次是否到达盘后窗口；同一纽约交易日成功后不再重复。
- 总览的净值、盈亏成本、策略表现与持仓行情共用 `7天 / 30天 / 90天 / 今年 / 全部` 范围。账户结构是当前快照，不应用历史范围。
- 策略图只统计所选范围内按平仓日归属的完整交易。“非策略对账差额”仅用于解释 `IBKR 账户总盈亏 − 已平仓交易盈亏`，不再作为策略柱；差额可能包含未平仓市值变化、股息、利息、费用、汇率折算或未匹配成交。
- 净值历史只能展示 Flex 实际返回并已保存的报告日。账户更改本位币时，旧币种报告日保留原值，并使用该日期附近的 Flex `fxRateToBase` 换算为当前本位币后显示；周末和休市日不补造数据点。

Research 数据库会在第一次访问 Research API 时幂等建立。系统不会写入 Demo 文档或 Demo Claims。

## Research Live 数据与 Activities

公司详情页使用两条可横向滑动的时间轴：

- 未来 Activities：公司已公布的财报、会议、Webcast、Presentation、股东大会等；确认日期、公司指引、市场预期和推测日期会分开标记。
- 最新 Activities：按活动发生时间排列；长时间空档会压缩显示，但不会伪造中间事件。

Activity 卡片支持预览图；Presentation 优先使用 PDF 第一页。点开卡片可直接查看：

- 原始链接、保存的原文或附件、下载链接
- Transcript / Webcast
- AI 摘要、Key Points 和直接展示的市场相关 Claims
- 来源等级与发布时间
- 收藏、喜欢、个人笔记
- 英文材料一键翻译成简体中文；处理时显示阶段进度，失败原因在当前 Activity 内直接显示

AI 摘要、翻译和 Claims 都与原文分开保存，不会覆盖原始内容。没有 API Key 时，时间轴、原文、收藏、笔记和全部手动研究流程仍可使用。

每家公司都有独立的“财务分析”页。服务器直接读取 StockAnalysis.com 公开财务页中的结构化季度字段（上游 Fiscal.ai），只缓存和展示营收、利润率、净利润、EPS 与自由现金流等少量关键指标，不再依赖财报正文抽取。页面提供 8Q / 12Q / 20Q 图表、规则化财务表现评级与按数据版本缓存的 AI 解读；评级不是股票买卖评级或价格预测。结构化数据默认缓存 6 小时，手动更新只刷新财务区域。

“原始文档”默认是当前研究阅读清单，而不是全部历史记录：最新 10-K、最近四个季度 10-Q / 财报 / Transcript、重大 8-K、近期 Presentation、监管材料和高质量报道优先；例行持股申报、过旧材料、D/E 级噪音和重复转述默认收起。用户收藏的文档始终保留，完整记录可切换到“全部历史档案”查看，列表按原始发布时间倒序。

AI 摘要、Key Points 和通过严格结构校验的市场相关 Claims 会在生成后直接展示，不再进入逐条“待确认”队列。用户在 Activity 中同时看到原文、摘要、关键点、Claims 与证据，并可在 Activity 或按公司分组的 Claims 页面软删除低价值内容。软删除不会删除原文、AI 处理记录或审计历史；AI 仍不会自动修改 Thesis、Scenario 概率或建立正式 Claim Relation。

Research Inbox 使用每家公司的订阅基线和复查检查点，只保存基线之后真正可能改变基本面判断的变化。财报、重大官方文件、已确认的纠正/冲突、高严重度 Risk、临近 Catalyst 与来源故障会持久化；促销、社区活动和普通产品内容默认过滤。Critical 项必须由用户显式确认，打开页面不会自动清除。前端每 3 分钟做一次 due-only 后台检查，只在数据发生变化时局部更新研究区域。

大盘页顶部提供常驻 AI 市场总结。后台监控会基于过去 7 天及未来 30 天内已保存的 A/B/C 级宏观来源，整理当前市场状态、关键驱动、跨资产影响和下一批重要日程；每个驱动与日程都可回到保存的原始来源。结果写入 AI Processing Record 和 Audit Log，并默认至少缓存 180 分钟。页面访问只读取最后一次成功结果；模型失败或返回格式异常时保留旧结果并进入冷却，不会在刷新页面时重复调用。

### 一键订阅公司

在公司清单点击“添加公司”，只需输入 `MSFT` 这类 Ticker。系统会使用 SEC 官方 Ticker 映射精确识别法律实体、CIK 和交易所，可选使用 Massive 补充公司描述，并自动创建 SEC 与公司新闻发现订阅。官网和 IR 地址只在已验证的公司配置或可信资料可用时保存；无法确认的媒体来源不会被标记为 A 级。

### Live 来源

1. SEC EDGAR
   - 通过 ticker 解析 CIK。
   - 同步 10-K、10-Q、8-K、6-K、20-F、S-1、S-3、424B、Form 3/4/5、13D/13G、DEF 14A 等文件。
   - 保存 accession number、外部 ID、SHA-256 Hash、原始文件和可检索文本。
   - 官方 SEC 文件标记为 A · Primary。

2. 公司 IR RSS / Atom
   - 支持普通公告、Event 和 Presentation Feed。
   - 保存 ETag、Last-Modified、Feed 快照、原始 HTML/PDF、活动时间、预览图、Transcript/Webcast 和 PDF 下载地址。
   - 只有通过公司官网/IR 域名校验的内容才自动标记为 A。

3. 媒体 RSS / Atom
   - 媒体与公司原始信息分 Tab 显示。
   - 内置 NVIDIA discovery Feed 只作为发现层，并要求标题或摘要通过公司相关性校验。
   - Reuters、Bloomberg、FT、WSJ、AP 等事实媒体可标为 B；评论和研究型媒体默认为 C；聚合器不会自动成为独立证据。
   - 聚合内容只保存可合法取得的摘录和原始跳转，不冒充发布者全文。

同步失败不会影响交易数据，也不会修改 Thesis 或调整 Scenario 概率。通过严格结构验证且具有市场相关性的 AI Claims 会直接显示；A 级原始 FACT 只有在证据逐字存在于原文时才标记为 `VERIFIED`，其他内容保持 `UNVERIFIED` 并保留来源类别。

### 手动添加 Feed

在 Research 的来源管理中创建来源，再添加以下类型之一：

- `IR_EVENT_RSS`
- `IR_PRESENTATION_RSS`
- `IR_RSS` / `IR_ATOM`
- `MEDIA_RSS` / `MEDIA_ATOM`

来源等级是来源质量快照，不代表观点方向。用户修改等级时会记录 Audit Log。

## 环境变量

```dotenv
# SEC 要求自动客户端提供应用名称和联系邮箱
SEC_USER_AGENT=Trade Record Research admin@your-real-domain.com

# 可选：保护定时同步 API
RESEARCH_SYNC_SECRET=

# 本地后台同步为显式开启；页面上的手动同步始终可用
RESEARCH_AUTO_SYNC=false
RESEARCH_SYNC_INTERVAL_SECONDS=900

# 可选：Research AI、翻译和交易复盘 AI；仅服务端读取
OPENCODE_ZEN_API_KEY=
OPENCODE_ZEN_MODEL=deepseek-v4-flash
RESEARCH_AI_AUTO_DAILY_LIMIT=12
RESEARCH_MARKET_SUMMARY_MINUTES=180

# 可选：IBKR Flex
IBKR_FLEX_TOKEN=
IBKR_FLEX_QUERY_ID=
IBKR_FLEX_TIMEZONE=America/New_York
IBKR_PAPER_FLEX_TOKEN=
IBKR_PAPER_FLEX_QUERY_ID=
IBKR_PAPER_FLEX_TIMEZONE=America/New_York

# 可选：行情数据
MASSIVE_API_KEY=
```

不要把 `.dev.vars`、API Key 或 IBKR Token 提交到版本库。前端 API 不会返回密钥。

Research AI 通过 OpenCode Zen 的 OpenAI-compatible Chat Completions 接口运行，默认模型为低成本的
`deepseek-v4-flash`。自动预加载每天最多执行 `RESEARCH_AI_AUTO_DAILY_LIMIT` 次操作，失败不会自动重试；
官方宏观数据（目前包括 BLS CPI）使用确定性解析，即使 AI 关闭也会保存实际值、预期差、来源和基础研究解读。

## Research 数据模型

核心表统一以 `research_` 开头：

- Company、Company External ID
- Source、Feed Subscription、Fetch Run
- Document、Document Chunk、Document Engagement、Document Translation
- Claim、Claim Source、Claim Relation
- Scenario、Scenario Evidence
- Catalyst、Risk、Note
- Review Task、AI Processing Record、Audit Log
- Monitoring Checkpoint、Research Inbox Item
- Financial Snapshot（结构化季度数据、数据 Hash、缓存 AI 分析）

Document 额外保存 Activity 类型、活动开始/结束时间、日期可信度、预览图、Transcript/Webcast、下载链接和访问模式。原始文档不会因摘要、Claim 去重或 canonical 关联而删除。

删除和恢复使用软删除。确认、编辑、来源等级变化、收藏、笔记、AI 建议与翻译都会留下审计记录。

### Claim 去重和来源链

- `contentHash` 用于精确文档去重。
- `canonicalClaimId` 将语义相同的 Claim 指向统一 Claim，同时保留每份原始 Claim。
- `ClaimSource.sourceRole` 区分 ORIGINAL、INDEPENDENT_CONFIRMATION、SECONDARY_REPORT、COMMENTARY、REPOST 和 CORRECTION。
- 来源等级、观点方向、可信度、重要性和独立性分别保存。
- 合并与关系建立仍由用户显式执行；AI 摘要和 Claims 直接展示，可按需软删除。

## 数据库 Migration

修改 Drizzle Schema 后生成 Migration：

```powershell
npm run db:generate
```

Migration 位于 `drizzle/`。Research Inbox 与持续监控对应 `0011_mushy_james_howlett.sql`；运行时的 `ensureDatabase()` 与 `ensureResearchDatabase()` 也会为本地 D1 做幂等升级。

## 质量检查

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

## 当前限制

- URL 自动正文抓取受登录、付费墙、反爬、动态渲染和版权限制影响；无法获取时只保存摘录和直链。
- Event RSS 通常只提供当前/未来活动；历史会议档案的覆盖度取决于公司 IR Feed。
- PDF 卡片可直接预览第一页；服务端生成持久化缩略图仍是后续功能。
- Transcript 仅在公司或媒体实际提供时显示；否则保留 Webcast/Replay。
- AI 摘要和市场相关 Claims 通过严格校验后直接展示；没有 AI Key 时，结构化财务数据、规则评级和全部手动研究流程仍可使用。
- Worker 已配置 Research 定时监控和 IBKR 盘后 Cron Trigger，并保留页面访问时的 due-only 补跑机制。

下一阶段优先项：公司 IR 历史事件适配器、媒体原始发布者直链解析与来源链自动建议、PDF/Transcript 结构化解析和跨文档事件去重。
