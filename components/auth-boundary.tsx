"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { ArrowRight, BarChart3, BookOpen, BrainCircuit, Building2, FileText, Languages, LogOut, Play, Search, ShieldCheck } from "lucide-react";

type AuthState = {
  authenticated: boolean;
  googleConfigured: boolean;
  demoAvailable?: boolean;
  demo?: boolean;
  user?: { email: string; displayName: string; picture: string | null };
  capabilities?: { owner: boolean; researchWrite: boolean; gateway: boolean };
};

type Locale = "en" | "zh";

async function loadAuthState(): Promise<AuthState> {
  const response = await fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) throw new Error("Unable to load the authentication session.");
  return response.json() as Promise<AuthState>;
}

const copy = {
  en: {
    status: "Live workspace",
    kicker: "A decision system for active investors",
    title: <>Trading Journal<br /><span>&amp; Equity Research</span></>,
    lede: "Connect plans, executions, positions and company research in one traceable workspace built for better decisions.",
    signIn: "Continue with Google",
    demo: "Try the demo",
    demoLoading: "Preparing demo…",
    privacy: "Private workspace for every account",
    config: "The public preview is ready. Google sign-in will be available after OAuth configuration.",
    footer: "Portfolio project · Personal financial data is never part of the public workspace.",
    switchLabel: "切换到中文",
    switchText: "中文",
    journal: ["JOURNAL", "Capture trades with context"],
    analyze: ["ANALYZE", "Evaluate results and performance"],
    research: ["RESEARCH", "Organize ideas and insights"],
    reflect: ["REFLECT", "Learn and refine your process"],
    market: "Market structure",
    positions: "Positions",
    thesis: "THESIS",
    company: "COMPANY OVERVIEW",
    risks: "RISKS & FACTORS",
  },
  zh: {
    status: "实时工作台",
    kicker: "为主动投资者构建的决策系统",
    title: <>交易日志<br /><span>与股票研究</span></>,
    lede: "把计划、成交、持仓和公司研究连接在同一个可追溯的工作台中，持续改善投资判断。",
    signIn: "使用 Google 登录",
    demo: "进入演示工作区",
    demoLoading: "正在准备演示…",
    privacy: "每个账号都有独立工作区",
    config: "公开预览已经就绪，完成 OAuth 配置后即可使用 Google 登录。",
    footer: "作品展示项目 · 个人财务数据不会进入公共工作区。",
    switchLabel: "Switch to English",
    switchText: "English",
    journal: ["日志", "记录交易与当时的决策背景"],
    analyze: ["分析", "评估结果、归因与绩效"],
    research: ["研究", "整理观点、证据与洞察"],
    reflect: ["复盘", "学习并持续优化流程"],
    market: "市场结构",
    positions: "持仓",
    thesis: "投资逻辑",
    company: "公司概览",
    risks: "风险与因子",
  },
} as const;

const candles = [
  { height: 48, body: 17, base: 31, up: true }, { height: 72, body: 29, base: 24, up: true },
  { height: 56, body: 20, base: 45, up: false }, { height: 82, body: 34, base: 51, up: false },
  { height: 66, body: 24, base: 72, up: true }, { height: 91, body: 39, base: 82, up: true },
  { height: 75, body: 26, base: 101, up: true }, { height: 64, body: 22, base: 112, up: false },
  { height: 98, body: 42, base: 84, up: false }, { height: 68, body: 23, base: 70, up: false },
  { height: 74, body: 28, base: 56, up: true }, { height: 105, body: 45, base: 44, up: true },
  { height: 88, body: 32, base: 33, up: true }, { height: 73, body: 25, base: 41, up: false },
  { height: 92, body: 38, base: 50, up: true }, { height: 70, body: 25, base: 61, up: true },
];

function authErrorMessage(code: string | null, locale: Locale) {
  if (!code) return null;
  const messages = locale === "en"
    ? {
      google_not_configured: "Google sign-in has not been configured yet.",
      invalid_state: "This sign-in request expired. Please try again.",
      google_denied: "Google sign-in was cancelled.",
      fallback: "Google sign-in failed. Please try again.",
    }
    : {
      google_not_configured: "Google 登录尚未完成服务端配置。",
      invalid_state: "登录请求已过期，请重新尝试。",
      google_denied: "Google 登录已取消。",
      fallback: "Google 登录失败，请重新尝试。",
    };
  return messages[code as keyof typeof messages] ?? messages.fallback;
}

export function AuthBoundary({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState | null>(null);
  const [locale, setLocale] = useState<Locale>("en");
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadAuthState()
      .then((next) => {
        if (active) setState(next);
      })
      .catch(() => {
        if (active) setState({ authenticated: false, googleConfigured: false });
      });
    return () => {
      active = false;
    };
  }, []);

  if (!state) {
    return (
      <div className="auth-loading">
        <div className="auth-loading-mark">TR</div>
        <span>Loading workspace…</span>
      </div>
    );
  }

  if (!state.authenticated) {
    const t = copy[locale];
    const error = typeof window === "undefined"
      ? null
      : authErrorMessage(new URLSearchParams(window.location.search).get("auth_error"), locale);
    const switchLocale = () => {
      const next = locale === "en" ? "zh" : "en";
      setLocale(next);
      document.documentElement.lang = next === "en" ? "en" : "zh-CN";
    };
    const startDemo = async () => {
      setDemoLoading(true);
      setDemoError(null);
      try {
        const response = await fetch("/api/auth/demo", { method: "POST", credentials: "same-origin" });
        const payload = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) throw new Error(payload.error || "Unable to create the demo workspace.");
        setState(await loadAuthState());
        setDemoLoading(false);
      } catch (demoSignInError) {
        setDemoError(demoSignInError instanceof Error ? demoSignInError.message : "Unable to create the demo workspace.");
        setDemoLoading(false);
      }
    };

    return (
      <main className="public-gate">
        <nav className="public-gate-nav">
          <span className="public-gate-brand"><i>TR</i> Trade Record</span>
          <span className="public-gate-status"><i /> {t.status}</span>
        </nav>

        <section className="public-gate-hero">
          <div className="public-gate-copy">
            <p className="public-gate-kicker">{t.kicker}</p>
            <h1>{t.title}</h1>
            <p className="public-gate-lede">{t.lede}</p>
            <div className="public-gate-actions">
              <div className="public-auth-buttons">
                <a
                  className={`google-signin${state.googleConfigured ? "" : " disabled"}`}
                  href={state.googleConfigured ? "/api/auth/google/start" : "#"}
                  aria-disabled={!state.googleConfigured}
                >
                  <span className="google-g">G</span>
                  <span>{t.signIn}</span>
                  <ArrowRight size={17} />
                </a>
                <button
                  className="demo-signin"
                  type="button"
                  onClick={() => void startDemo()}
                  disabled={!state.demoAvailable || demoLoading}
                >
                  <Play size={15} fill="currentColor" />
                  <span>{demoLoading ? t.demoLoading : t.demo}</span>
                </button>
              </div>
              <span className="public-gate-privacy"><ShieldCheck size={15} /> {t.privacy}</span>
            </div>
            {error || demoError ? <p className="auth-error">{error || demoError}</p> : null}
            {!state.googleConfigured ? <p className="auth-config-note">{t.config}</p> : null}

            <div className="public-feature-grid">
              <article><BookOpen /><div><strong>{t.journal[0]}</strong><span>{t.journal[1]}</span></div></article>
              <article><BarChart3 /><div><strong>{t.analyze[0]}</strong><span>{t.analyze[1]}</span></div></article>
              <article><FileText /><div><strong>{t.research[0]}</strong><span>{t.research[1]}</span></div></article>
              <article><BrainCircuit /><div><strong>{t.reflect[0]}</strong><span>{t.reflect[1]}</span></div></article>
            </div>
          </div>

          <div className="public-workspace" aria-label="Trade Record product preview">
            <section className="workspace-chart-card">
              <header><div><span>{t.market}</span><strong>NVDA · 1D</strong></div><em><i /> LIVE</em></header>
              <div className="workspace-chart">
                <div className="chart-y-axis"><span>142</span><span>136</span><span>130</span><span>124</span></div>
                <div className="chart-candles">
                  {candles.map((candle, index) => (
                    <i
                      className={`chart-candle ${candle.up ? "up" : "down"}`}
                      key={`${candle.height}-${index}`}
                      style={{ "--candle-height": `${candle.height}px`, "--body-height": `${candle.body}px`, "--base": `${candle.base}px` } as CSSProperties}
                    ><b /></i>
                  ))}
                </div>
              </div>
              <footer><div><span>Portfolio NAV</span><strong>$284,920</strong></div><div><span>Interval change</span><strong className="positive">+4.82%</strong></div><div><span>Risk used</span><strong>38.6%</strong></div></footer>
            </section>

            <section className="workspace-positions-card">
              <header><strong>{t.positions}</strong><span>4 ACTIVE</span></header>
              <div className="position-row position-head"><span>TICKER</span><span>SIZE</span><span>AVG</span><span>P&amp;L</span></div>
              <div className="position-row"><strong>NVDA</strong><span>120</span><span>128.40</span><em>+8.7%</em></div>
              <div className="position-row"><strong>MSFT</strong><span>42</span><span>506.18</span><em>+2.1%</em></div>
              <div className="position-row"><strong>GOOGL</strong><span>85</span><span>196.72</span><em className="negative">−1.4%</em></div>
            </section>

            <aside className="workspace-research-stack">
              <article className="research-paper thesis-paper"><Search /><div><strong>{t.thesis}</strong><span>AI infrastructure demand remains supply constrained.</span></div><i /></article>
              <article className="research-paper company-paper"><Building2 /><div><strong>{t.company}</strong><span>Quality · Growth · Capital allocation</span></div><b><i /><i /><i /></b></article>
              <article className="research-paper risk-paper"><ShieldCheck /><div><strong>{t.risks}</strong><span>Valuation · Cycle · Competition</span></div><b><i /><i /><i /></b></article>
            </aside>

            <div className="workspace-notebook"><i /><i /><span /></div>
            <div className="workspace-pen" />
          </div>
        </section>

        <footer className="public-gate-footer">{t.footer}</footer>
        <button className="public-language-toggle" type="button" onClick={switchLocale} aria-label={t.switchLabel} title={t.switchLabel}>
          <Languages size={16} /><span>{t.switchText}</span>
        </button>
      </main>
    );
  }

  const user = state.user!;
  return (
    <>
      <div className="account-chip">
        <span className="account-avatar">{user.displayName.slice(0, 1).toUpperCase()}</span>
        <span className="account-copy">
          <strong>{user.displayName}</strong>
          <small>{state.capabilities?.owner ? "Owner workspace" : state.demo ? "Demo workspace · 24h" : "Personal workspace"}</small>
        </span>
        <button
          type="button"
          title="Log out"
          aria-label="Log out"
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            setState(await loadAuthState());
          }}
        >
          <LogOut size={16} />
        </button>
      </div>
      {children}
    </>
  );
}
