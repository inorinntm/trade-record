"use client";

import { useEffect, useState } from "react";
import { Activity, ArrowRight, CandlestickChart, LogOut, Newspaper, ShieldCheck } from "lucide-react";

type AuthState = {
  authenticated: boolean;
  googleConfigured: boolean;
  user?: { email: string; displayName: string; picture: string | null };
  capabilities?: { owner: boolean; researchWrite: boolean; gateway: boolean };
  canLogout?: boolean;
};

function authErrorMessage(code: string | null) {
  if (!code) return null;
  if (code === "google_not_configured") return "Google 登录尚未完成服务端配置。";
  if (code === "invalid_state") return "登录请求已过期，请重新尝试。";
  if (code === "google_denied") return "Google 登录已取消。";
  return "Google 登录失败，请重新尝试。";
}

export function AuthBoundary({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => response.json() as Promise<AuthState>)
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
    const error = typeof window === "undefined"
      ? null
      : authErrorMessage(new URLSearchParams(window.location.search).get("auth_error"));

    return (
      <main className="public-gate">
        <nav className="public-gate-nav">
          <span className="public-gate-brand">Trade Record</span>
          <span className="public-gate-status"><i /> Public preview</span>
        </nav>
        <section className="public-gate-hero">
          <div className="public-gate-copy">
            <p className="public-gate-kicker">A decision system for active investors</p>
            <h1>把交易、持仓与研究<br />变成可复盘的决策记录。</h1>
            <p className="public-gate-lede">连接交易记录、实时执行与公司信息流，在同一个工作台里追踪计划、偏差和投资判断。</p>
            <div className="public-gate-actions">
              <a
                className={`google-signin${state.googleConfigured ? "" : " disabled"}`}
                href={state.googleConfigured ? "/api/auth/google/start" : "#"}
                aria-disabled={!state.googleConfigured}
              >
                <span className="google-g">G</span>
                <span>使用 Google 登录</span>
                <ArrowRight size={17} />
              </a>
              <span className="public-gate-privacy"><ShieldCheck size={15} /> 每个账号的数据独立保存</span>
            </div>
            {error ? <p className="auth-error">{error}</p> : null}
            {!state.googleConfigured ? <p className="auth-config-note">公开预览已经就绪，Google OAuth 配置完成后即可登录。</p> : null}
          </div>
          <div className="public-gate-panel" aria-label="Product capabilities">
            <div className="public-gate-panel-head"><span>Workspace</span><span className="panel-live"><i /> LIVE</span></div>
            <article><CandlestickChart /><div><strong>Trade intelligence</strong><span>Plans, executions, positions and candlestick history</span></div></article>
            <article><Activity /><div><strong>Performance review</strong><span>Interval NAV change, attribution and behavior review</span></div></article>
            <article><Newspaper /><div><strong>Research flow</strong><span>Company filings, claims and event-driven monitoring</span></div></article>
            <div className="public-gate-metric"><span>Designed for traceability</span><strong>Plan → Execute → Review</strong></div>
          </div>
        </section>
        <footer className="public-gate-footer">Portfolio project · Personal financial data is never part of the public workspace.</footer>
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
          <small>{state.capabilities?.owner ? "Owner workspace" : "Personal workspace"}</small>
        </span>
        {state.canLogout ? (
          <button
            type="button"
            title="退出登录"
            aria-label="退出登录"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              window.location.assign("/");
            }}
          >
            <LogOut size={16} />
          </button>
        ) : (
          <span className="auth-account-role">Owner</span>
        )}
      </div>
      {children}
    </>
  );
}
