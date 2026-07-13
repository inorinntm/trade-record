# Trade Record

一个以“按需同步 IBKR + 简洁 Dashboard + AI 自然语言补充”为核心的个人交易记录工具。

## 使用方式

```bash
npm install
copy .dev.vars.example .dev.vars
npm run dev
```

打开 `http://localhost:3000`。

## 连接 IBKR

App 使用官方 [IBKR Flex Web Service](https://ibkrcampus.com/campus/ibkr-api-page/flex-web-service/)，不保存 IBKR 用户名、密码或双重认证信息。

1. 登录 IBKR Client Portal。
2. 打开 `Reporting → Flex Queries`。
3. 在 Flex Web Service Configuration 中启用服务并生成 Token。
4. 建立 Activity Flex Query，并至少加入：
   - Trades：Account ID、Currency、FX Rate to Base、Symbol、Description、Date/Time、Exchange、Quantity、Trade Price、Commission、Buy/Sell、IB Order ID、IB Execution ID、Open/Close Indicator。
   - Open Positions：Symbol、Position、Mark Price 或 Close Price、FX Rate to Base。
   - Change in NAV：From Date、To Date、Starting Value、Ending Value、MTM、Realized、Change in Unrealized、Deposits/Withdrawals、Commissions、Dividends、Interest、FX Translation、TWR。
   - Equity Summary by Report Date in Base：Report Date、Cash、Stock、Total。
   - Audit Trail Fields 设为 Yes，以获得更多订单字段。
5. 把 Token 和 Query ID 写入 `.dev.vars`：

```dotenv
IBKR_FLEX_TOKEN=你的_token
IBKR_FLEX_QUERY_ID=你的_query_id
IBKR_FLEX_TIMEZONE=America/New_York
```

然后在页面点击“同步 IBKR”。同步具有 Execution ID 幂等保护，重复成交会跳过；带 `AFx` 标记的 IBKR 自动换汇和小额零碎换汇不会作为主动交易导入。

### 完整交易周期

同步会按“空仓 → 开仓/加仓/减仓 → 再次空仓”自动组成一笔完整交易，而不是按日期或单笔成交拆开：

- 分批买入、分批卖出会留在同一个持仓周期内。
- 仓位归零后该交易自动完成；之后再次开仓会建立新交易。
- 做空交易使用相同规则，从首次卖空到回补归零为一个周期。
- 单笔成交直接穿过零仓位时会显示反手警告，可在交易详情手工拆分。
- 交易详情支持合并同一账户、同一 Ticker 的交易，也可勾选部分 Fill 拆成新交易。

### Paper Trading

页面顶部的全局 `LIVE / PAPER` 开关会同时切换 Dashboard、成交、持仓、同步历史、AI 匹配和手工写入。两类数据在数据库内独立保存；旧数据自动归入 LIVE。

Paper 账户需要一套独立凭据：使用 Paper Trading 用户名和密码登录 Client Portal，再到 `Reporting → Flex Queries` 建立同样的 Activity Flex Query，并配置：

```dotenv
IBKR_PAPER_FLEX_TOKEN=你的_Paper_token
IBKR_PAPER_FLEX_QUERY_ID=你的_Paper_query_id
IBKR_PAPER_FLEX_TIMEZONE=America/New_York
```

Paper Flex 可以提供成交、持仓和账户摘要；IBKR 明确说明 Paper 账户不提供部分 Audit Trail 字段，因此订单参考号或下单时间缺失时，App 仍以 Execution ID、成交时间和成交价为准。尚未配置 Paper 凭据时，切换到 PAPER 会显示空白模拟账户，并禁用同步按钮，不会拿 LIVE 数据填充。

Activity Statement 通常每日收盘后更新；Trade Confirmation 一般在成交后约 5–10 分钟出现，因此 App 不轮询，只在你按按钮时同步。

价格来自 Flex Open Positions 的 Mark Price 或 Close Price。账户净值、现金和持仓市值优先采用 `EquitySummaryByReportDateInBase` 的本位币快照，并明确显示报告日期；不会伪装成实时行情。

交易日历默认使用 `ChangeInNAV` 生成每日账户盈亏：`期末净值 - 期初净值 - 外部资金流`。该口径包含未平仓持仓的每日市值变化，同时剔除入金、出金、账户间转账和资产转移；本位币固定显示为 HKD。日历仍可切换到“平仓交易结果”，用于只观察仓位归零后的完整交易绩效。每次按同步按钮时保存 Flex 已生成的所有日度报告；周末、休市日和 Flex 尚未出报表的当天不会新增记录。

## 连接 Market Data

在 `.dev.vars` 加入 `MASSIVE_API_KEY`。同步按钮会同时读取 Massive 历史分钟行情：

- 每笔成交以成交分钟的 1 分钟 VWAP 作为估算基准；买入 `成交价 - VWAP`、卖出 `VWAP - 成交价`。
- 只有不利成交计入 Slippage；有利成交单独显示为“价格改善”，不会用负 Slippage 抵扣。
- 总览累计 Slippage 只汇总不利部分，并按每笔数量及 IBKR 的 HKD 汇率换算。
- 持仓行情图使用最近 1 分钟延迟聚合行情，并明确显示最后更新时间。
- 如果 Massive 套餐没有逐笔 Quotes / Snapshot 权限，App 不会把分钟估算值标成精确 NBBO 或实时行情。

## 连接 AI

在 `.dev.vars` 加入：

```dotenv
OPENROUTER_API_KEY=你的_OpenRouter_API_Key
OPENROUTER_MODEL=openai/gpt-5.6-luna-pro
```

AI 通过 OpenRouter 的 `/api/v1/chat/completions` 和 Structured Outputs 工作。它只接收你输入的自然语言，以及匹配记录所需的 Trade ID、Ticker、分类和状态。普通 AI 记录会先显示结构化预览；交易复盘则把自然语言预填为受控选项，仍需你确认保存。模型可以随时通过 `OPENROUTER_MODEL` 更换。

示例：

- `把 NVDA 归为 Satellite，备注：开盘后追价`
- `记录今天情绪平静，没有 FOMO，也没有违反规则`
- `把 VT 归为 Core`

## 当前主界面

- 总览：净值、现金、持仓、盈亏、佣金、资产配置、策略表现，可选择显示哪些卡片。
- 绩效：仅按已平仓完整交易计算净盈亏、胜率、Profit Factor、期望值、最大回撤、盈亏比和平均回报；支持时间、策略、Ticker、USD/HKD 筛选，并提供累计盈亏、月度盈亏、策略归因和明细表。
- 交易日历：默认按 IBKR Change in NAV 每天更新账户盈亏（包含持仓浮盈亏、剔除外部资金流），可切换到完整平仓交易口径；支持月份切换、当日组成、星期模式和连续盈亏统计。
- 复盘：仓位归零后自动进入待复盘；用退出原因、执行质量、情绪、错误和优点预设快速记录，也可用 OpenRouter 一句话预填。Dashboard 会区分正常亏损与违规亏损，并统计重复错误。
- 交易记录：默认按完整持仓周期显示，可切换查看逐笔 Fill；内置不写入账户的分批交易示例，并支持手工合并和拆分。
- 持仓：当前数量、含费成本、同步价格、未实现盈亏；策略用预设按钮分类。
- AI 记录：自然语言生成分类、备注、Journal 或价格更新预览。
- 数据与设置：连接状态、JSON 备份恢复、CSV 导出和同步历史。

交易计划和长复盘表单已从主流程移除，只保留一分钟可完成的轻量复盘。同步进来的记录默认归为“未分类”，需要时点一次预设或交给 AI 整理。

## 数据位置

- 本地 SQLite / D1：`.wrangler/state/v3/d1/`
- 附件：`.wrangler/state/v3/r2/`
- 数据库迁移：`drizzle/`

## 验证

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

测试覆盖 Decimal 金融计算、部分/完整平仓、完整交易周期、做空与反手检测、佣金、Slippage、复盘预设与违规亏损归因、交易日历时区、币种口径与连续盈亏、Change in NAV 资金流剔除、重复 Execution ID、种子数据，以及 IBKR Flex 两步请求和 XML 解析。

## 安全边界

- IBKR 同步只读，不包含下单端点。
- OpenRouter、IBKR 和 Massive 密钥仅存在服务端环境变量中，不发送给浏览器，也不写入数据库。
- Client Portal Gateway 的个人账户登录无法安全地完全自动化，并且每天需要重新认证；本版优先采用无需保存登录凭据的 Flex Web Service。
