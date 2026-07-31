# Trade Record

[![CI](https://github.com/inorinntm/trade-record/actions/workflows/ci.yml/badge.svg)](https://github.com/inorinntm/trade-record/actions/workflows/ci.yml)

![Trade Record — Trading Journal and Equity Research](public/trade-record-social.png)

Trade Record is a full-stack trading journal and equity research workspace for active investors. It connects plans, executions, positions, account performance, and source-backed company research in one traceable workflow.

[Open the live product](https://trade-record-journal-2026.inorinnatsume.chatgpt.site) and choose **Try the demo** to explore an isolated sample workspace without connecting a brokerage account.

> Portfolio project. Research and AI-generated content require human verification and are not financial advice.

## Product highlights

- Trading journal with plans, fills, notes, review status, tags, and attachments.
- IBKR Flex synchronization for executions, positions, and account snapshots.
- Optional read-only IB Gateway bridge for local position and market-data refreshes.
- Range-aware NAV, P&L, strategy analytics, calendars, and candlestick charts.
- Position monitoring with market value, cost basis, unrealized P&L, return, and price history.
- Research Flow with company subscriptions, source documents, activities, claims, scenarios, catalysts, risks, and review queues.
- Google OpenID Connect, signed HTTP-only sessions, and per-account data isolation.
- A 24-hour demo workspace with fictional data, separated from personal and brokerage data.
- English and Simplified Chinese interfaces.

## Architecture

| Layer | Responsibility |
| --- | --- |
| Next.js 16 + React 19 | Trading, analytics, settings, authentication, and research interfaces |
| TypeScript + Zod | Strict domain models and validation at API boundaries |
| vinext + Vite | Cloudflare-compatible application build and local development |
| Cloudflare Worker | API routes, scheduled synchronization, authentication, and application delivery |
| Cloudflare D1 | Account-scoped trades, positions, snapshots, and normalized research data |
| Cloudflare R2 | Research source documents and user attachments |
| Drizzle ORM | Schema management and versioned SQL migrations |
| Vitest + ESLint | Regression tests and static quality checks |

The trading workspace and Research Flow share one deployment while keeping their routes, API surface, tables, and stored documents separated. User-owned records are scoped by the authenticated account; demo sessions receive a dedicated temporary scope.

## Run locally

Requirements: Node.js 22.13 or newer and npm.

```powershell
git clone https://github.com/inorinntm/trade-record.git
cd trade-record
npm ci
Copy-Item .dev.vars.example .dev.vars
npm run local
```

Open `http://127.0.0.1:4173`. On Windows, `Trade Record.cmd` provides a resilient launcher that waits for the application to become healthy before opening the browser. Run `scripts/stop-local.ps1` to stop the local services.

Real credentials are optional for exploring the UI. Configure only the integrations you need in `.dev.vars`; the available variables and safe placeholders are documented in `.env.example` and `.dev.vars.example`.

## Optional integrations

### Google sign-in

Create a Google OAuth web client and set:

```dotenv
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
AUTH_SESSION_SECRET=
```

Register `https://YOUR_HOST/api/auth/google/callback` as an authorized redirect URI. `AUTH_SESSION_SECRET` must be a random value of at least 32 characters.

### IBKR Flex and IB Gateway

IBKR Flex credentials can be entered from Settings or supplied as server-side secrets. LIVE and PAPER credentials remain separate. The optional Gateway bridge runs locally, uses a read-only connection, and posts synchronized data to the configured Trade Record endpoint.

Never commit brokerage tokens, OAuth secrets, API keys, `.dev.vars`, or `.ibkr-live.env`.

## Quality checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

The same checks run in GitHub Actions for every push and pull request.

## Data and safety notes

- Demo records are fictional and expire with the demo session.
- Each authenticated account receives an isolated data scope.
- Secrets are read server-side and excluded from version control.
- Research assistance organizes evidence; it does not create or execute trades.
- Brokerage connectivity should remain read-only unless the application is deliberately extended and independently reviewed.

## License

Released under the [MIT License](LICENSE).
