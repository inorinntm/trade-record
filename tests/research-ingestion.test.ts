import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => {
  interface PersistedRun {
    id: string;
    subscriptionId: null;
    companyId: string;
    provider: "SEC";
    status: string;
    failedCount: number;
    errorMessage: string;
    startedAt: string;
    completedAt: string;
  }

  const company = {
    id: "company-1",
    ticker: "BLOCKED",
    company_name: "Blocked Network Corp",
    website: null,
    investor_relations_url: null,
    cik: null,
    archived_at: null,
  };
  const state = {
    runs: [] as PersistedRun[],
    sourceFailureUpdates: 0,
  };

  class FakeStatement {
    private values: unknown[] = [];

    constructor(readonly sql: string) {}

    bind(...values: unknown[]): this {
      this.values = values;
      return this;
    }

    async first<T>(): Promise<T | null> {
      if (/FROM research_companies WHERE id=\?/i.test(this.sql)) return company as T;
      if (/FROM research_sources WHERE name=\?/i.test(this.sql)) {
        return { id: "research-source-sec-edgar", credibility_level: "A" } as T;
      }
      return null;
    }

    async all<T>(): Promise<{ results: T[] }> {
      if (/FROM research_companies WHERE archived_at IS NULL/i.test(this.sql)) return { results: [company as T] };
      return { results: [] };
    }

    async run(): Promise<{ success: true }> {
      if (/INSERT INTO research_fetch_runs/i.test(this.sql)) {
        state.runs.push({
          id: String(this.values[0]),
          subscriptionId: null,
          companyId: String(this.values[1]),
          provider: "SEC",
          status: String(this.values[2]),
          failedCount: 1,
          errorMessage: String(this.values[3]),
          startedAt: String(this.values[4]),
          completedAt: String(this.values[5]),
        });
      }
      if (/UPDATE research_sources SET last_failure_at/i.test(this.sql)) state.sourceFailureUpdates += 1;
      return { success: true };
    }
  }

  const d1 = {
    prepare(sql: string) {
      return new FakeStatement(sql);
    },
    async batch(statements: FakeStatement[]) {
      return Promise.all(statements.map((statement) => statement.run()));
    },
  };

  return {
    d1,
    state,
    reset() {
      state.runs.length = 0;
      state.sourceFailureUpdates = 0;
    },
  };
});

vi.mock("../db", () => ({
  getD1: () => fixtures.d1,
  getFiles: () => { throw new Error("R2 must not be reached during SEC preflight failure."); },
}));

vi.mock("../db/research-bootstrap", () => ({
  ensureResearchDatabase: vi.fn(async () => undefined),
}));

vi.mock("cloudflare:workers", () => ({
  env: {
    SEC_USER_AGENT: "Trade Record Research ops@research-tool.app",
  },
}));

import { canSynchronize, POST } from "../app/api/research/sync/route";
import { runResearchSync } from "../lib/research/ingestion";

describe("SEC ingestion preflight failure persistence", () => {
  beforeEach(() => fixtures.reset());
  afterEach(() => vi.unstubAllGlobals());

  it("persists a FAILED fetch run when ticker-to-CIK resolution cannot reach the network", async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError("fetch failed: network access is restricted"); });
    const now = new Date("2026-07-14T05:00:00.000Z");
    const result = await runResearchSync(
      { provider: "SEC", companyId: "company-1" },
      {
        secUserAgent: "Trade Record Research ops@research-tool.app",
        fetchImpl: fetchMock,
        now: () => now,
      },
    );

    expect(result).toMatchObject({
      ok: false,
      runs: [{
        subscriptionId: null,
        companyId: "company-1",
        provider: "SEC",
        status: "FAILED",
        failedCount: 1,
        errors: ["fetch failed: network access is restricted"],
      }],
    });
    expect(fixtures.state.runs).toEqual([expect.objectContaining({
      subscriptionId: null,
      companyId: "company-1",
      provider: "SEC",
      status: "FAILED",
      failedCount: 1,
      errorMessage: "fetch failed: network access is restricted",
      startedAt: now.toISOString(),
      completedAt: now.toISOString(),
    })]);
    expect(fixtures.state.sourceFailureUpdates).toBe(1);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("returns the structured failed run from the sync API instead of converting it to HTTP 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed: outbound network blocked"); }));
    const response = await POST(new Request("http://127.0.0.1/api/research/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "SEC", companyId: "company-1" }),
    }));
    const payload = await response.json() as {
      ok: boolean;
      runs: Array<{ subscriptionId: string | null; status: string; errors: string[] }>;
    };

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      ok: false,
      runs: [{
        subscriptionId: null,
        status: "FAILED",
        errors: ["fetch failed: outbound network blocked"],
      }],
    });
    expect(fixtures.state.runs).toHaveLength(1);
    expect(fixtures.state.runs[0]?.status).toBe("FAILED");
  });
});

describe("research sync authorization", () => {
  it("allows a signed-in same-origin browser request even when a scheduler secret exists", () => {
    const request = new Request("https://private.example.com/api/research/sync", {
      method: "POST",
      headers: { origin: "https://private.example.com" },
    });
    expect(canSynchronize(request, "scheduler-only-secret")).toBe(true);
  });

  it("keeps cross-origin requests blocked and permits secret-authenticated schedulers", () => {
    const crossOrigin = new Request("https://private.example.com/api/research/sync", {
      method: "POST",
      headers: { origin: "https://attacker.example.net" },
    });
    const scheduler = new Request("https://private.example.com/api/research/sync", {
      method: "POST",
      headers: { authorization: "Bearer scheduler-only-secret" },
    });
    expect(canSynchronize(crossOrigin, "scheduler-only-secret")).toBe(false);
    expect(canSynchronize(scheduler, "scheduler-only-secret")).toBe(true);
  });
});
