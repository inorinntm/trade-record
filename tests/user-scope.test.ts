import { describe, expect, it } from "vitest";
import { displayJournalDate, displayTicker, ownsScopedValue, requireOwnedValue, scopedJournalDate, scopedTicker, scopedValue, userDataScope, USER_SCOPE_HEADER } from "../lib/user-scope";

const request = new Request("https://app.example/api/state", { headers: { [USER_SCOPE_HEADER]: "usr:AbCdEfGhIjKlMnOpQr:" } });
const scope = userDataScope(request);

describe("per-account storage namespace", () => {
  it("namespaces primary keys and rejects foreign account keys", () => {
    expect(scopedValue(scope, "trade-1")).toBe("usr:AbCdEfGhIjKlMnOpQr:trade-1");
    expect(ownsScopedValue(scope, "usr:AbCdEfGhIjKlMnOpQr:trade-1")).toBe(true);
    expect(() => requireOwnedValue(scope, "usr:OtherWorkspace123:trade-1")).toThrow(/belong/i);
  });

  it("stores unique tickers and journal dates per account without changing display values", () => {
    expect(displayTicker(scope, scopedTicker(scope, "nvda"))).toBe("NVDA");
    expect(displayJournalDate(scope, scopedJournalDate(scope, "2026-07-31"))).toBe("2026-07-31");
  });

  it("keeps legacy owner keys unchanged", () => {
    const legacy = userDataScope(new Request("http://127.0.0.1:4173/api/state"));
    expect(scopedValue(legacy, "trade-1")).toBe("trade-1");
    expect(scopedTicker(legacy, "nvda")).toBe("NVDA");
  });
});
