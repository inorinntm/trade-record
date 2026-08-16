import { describe, expect, it, vi } from "vitest";
import { accountScopedIbkrId, fetchFlexReport, flexInstrumentKey, IbkrAccountCurrencyError, IbkrFlexError, IbkrInstrumentCurrencyError, ibkrPositionKey, parseFlexDate, parseFlexReport, requireCompatibleIbkrCurrency, resolveIbkrFxRate, scopedIbkrId } from "../lib/ibkr";

const report = `<?xml version="1.0"?>
<FlexQueryResponse queryName="Trade Record">
  <FlexStatements count="1"><FlexStatement accountId="DU9999999" fromDate="20260115" toDate="20260116">
    <AccountInformation accountId="DU9999999" currency="USD" />
    <Trades>
      <Trade accountId="DU9999999" currency="USD" fxRateToBase="1" assetCategory="STK" symbol="DEMO" description="Demonstration Equity" dateTime="20260115;093000" exchange="NYSE" quantity="2" tradePrice="50" ibCommission="-0.2" buySell="BUY" ibOrderID="TEST-1001" ibExecID="DEMO-EXEC-1" openCloseIndicator="O" />
      <Trade accountId="DU9999999" currency="USD" fxRateToBase="1" assetCategory="STK" symbol="DEMO" description="Demonstration Equity" dateTime="20260115;093001" exchange="NYSE" quantity="1" tradePrice="50.25" ibCommission="-0.1" buySell="BUY" ibOrderID="TEST-1001" ibExecID="DEMO-EXEC-2" openCloseIndicator="O" />
      <Trade accountId="DU9999999" currency="USD" fxRateToBase="1" assetCategory="CASH" symbol="EUR.USD" description="EUR.USD" dateTime="20260115;093002" quantity="100" tradePrice="1.1" buySell="BUY" ibExecID="DEMO-FX-1" notes="AFx;P" />
      <Trade accountId="DU9999999" currency="USD" fxRateToBase="1" assetCategory="CASH" symbol="EUR.USD" description="EUR.USD" dateTime="20260115;093003" quantity="0.01" tradePrice="1.1" buySell="BUY" ibExecID="DEMO-FX-2" notes="" />
    </Trades>
    <OpenPositions><OpenPosition accountId="DU9999999" currency="USD" fxRateToBase="1" symbol="DEMO" position="3" markPrice="51" reportDate="20260116" /></OpenPositions>
    <EquitySummaryByReportDateInBase accountId="DU9999999" currency="USD" reportDate="20260116" cash="45000" stock="5250" total="50250" />
    <ChangeInNAV accountId="DU9999999" currency="USD" fromDate="20260116" toDate="20260116" startingValue="50000" endingValue="50250" depositsWithdrawals="200" mtm="60" realized="20" changeInUnrealized="40" commissions="-10" dividends="0" interest="0" fxTranslation="0" twr="0.001" />
  </FlexStatement></FlexStatements>
</FlexQueryResponse>`;

describe("IBKR Flex parser", () => {
  it("namespaces Paper IDs so LIVE and Paper data cannot collide", () => {
    expect(scopedIbkrId("live", "0001")).toBe("0001");
    expect(scopedIbkrId("paper", "0001")).toBe("PAPER-0001");
  });
  it("converts New York Flex timestamps to UTC with daylight saving", () => {
    expect(parseFlexDate("20260710;093000", "America/New_York")).toBe("2026-07-10T13:30:00.000Z");
    expect(parseFlexDate("20260110;093000", "America/New_York")).toBe("2026-01-10T14:30:00.000Z");
  });
  it("extracts executions, commissions and marked prices", () => {
    const parsed = parseFlexReport(report, "UTC");
    expect(parsed.trades).toHaveLength(2);
    expect(parsed.trades[0]).toMatchObject({ executionId: "DEMO-EXEC-1", orderId: "TEST-1001", ticker: "DEMO", quantity: "2", commission: "0.2", fxRate: "1" });
    expect(parsed.trades[0].tradeId).toBe("IBKR-U9999999-DEMO-20260115");
    expect(parsed.prices[0]).toMatchObject({ ticker: "DEMO", price: "51", source: "ibkr-flex-mark" });
    expect(parsed.ignoredAutoFx).toBe(2);
    expect(parsed.accountSummary).toEqual({ accountId: "DU9999999", currency: "USD", netLiquidation: "50250", cash: "45000", stock: "5250", reportDate: "20260116" });
    expect(parsed.accountSummaries).toHaveLength(1);
    expect(parsed.dailyPerformance[0]).toMatchObject({ currency: "USD", reportDate: "20260116", startingNav: "50000", endingNav: "50250", externalFlows: "200", dailyPnl: "50", mtm: "60", commissions: "-10" });
  });

  it("keeps broker accounts and derivative contracts in distinct identity keys", () => {
    expect(accountScopedIbkrId("live", "U123", "EXEC-1")).toBe("LIVE-U123-EXEC-1");
    expect(accountScopedIbkrId("paper", "DU123", "EXEC-1")).toBe("PAPER-DU123-EXEC-1");
    expect(ibkrPositionKey("U1", "AAPL")).not.toBe(ibkrPositionKey("U2", "AAPL"));
    expect(flexInstrumentKey({ assetCategory: "OPT", symbol: "AAPL", underlyingSymbol: "AAPL", expiry: "20260821", putCall: "C", strike: "200", conid: "123" }))
      .toBe("AAPL OPT 20260821 C 200 CONID-123");
  });

  it("retains account provenance for multi-account NAV rows", () => {
    const xml = `<FlexQueryResponse><FlexStatements>
      <FlexStatement accountId="U1"><AccountInformation accountId="U1" currency="USD"/>
        <EquitySummaryByReportDateInBase accountId="U1" currency="USD" reportDate="20260815" cash="40" stock="60" total="100"/>
        <ChangeInNAV accountId="U1" currency="USD" fromDate="20260815" toDate="20260815" startingValue="90" endingValue="100"/>
      </FlexStatement>
      <FlexStatement accountId="U2"><AccountInformation accountId="U2" currency="USD"/>
        <EquitySummaryByReportDateInBase accountId="U2" currency="USD" reportDate="20260815" cash="50" stock="200" total="250"/>
        <ChangeInNAV accountId="U2" currency="USD" fromDate="20260815" toDate="20260815" startingValue="245" endingValue="250"/>
      </FlexStatement>
    </FlexStatements></FlexQueryResponse>`;
    const parsed = parseFlexReport(xml);
    expect(parsed.accountSummaries.map((row) => row.accountId)).toEqual(["U1", "U2"]);
    expect(parsed.dailyPerformance.map((row) => row.accountId)).toEqual(["U1", "U2"]);
  });

  it("refuses to merge broker accounts with different base currencies", () => {
    expect(requireCompatibleIbkrCurrency(["USD", "USD"])).toBe("USD");
    expect(() => requireCompatibleIbkrCurrency(["USD", "HKD"])).toThrow(IbkrAccountCurrencyError);
    expect(() => requireCompatibleIbkrCurrency(["EUR"])).toThrow(IbkrInstrumentCurrencyError);
  });

  it("never silently substitutes an FX rate of one for a foreign instrument", () => {
    expect(resolveIbkrFxRate({ instrumentCurrency: "USD", accountCurrency: "USD" })).toBe("1");
    expect(resolveIbkrFxRate({ instrumentCurrency: "HKD", accountCurrency: "HKD" })).toBe("1");
    expect(resolveIbkrFxRate({ instrumentCurrency: "USD", accountCurrency: "HKD", reportedRate: "7.82" })).toBe("7.82");
    expect(resolveIbkrFxRate({ instrumentCurrency: "USD", accountCurrency: "HKD", configuredUsdHkdRate: "7.8" })).toBe("7.8");
    expect(resolveIbkrFxRate({ instrumentCurrency: "HKD", accountCurrency: "USD", configuredUsdHkdRate: "7.8" })).toBe("0.12820512820512820513");
    expect(resolveIbkrFxRate({ instrumentCurrency: "EUR", accountCurrency: "USD", reportedRate: "1.1" })).toBe("1.1");
    expect(() => resolveIbkrFxRate({ instrumentCurrency: "EUR", accountCurrency: "USD" })).toThrow(IbkrInstrumentCurrencyError);
    expect(() => resolveIbkrFxRate({ instrumentCurrency: "USD", accountCurrency: "HKD" })).toThrow(/缺少/);
  });

  it("removes deposits and transfers from daily account pnl", () => {
    const xml = `<FlexQueryResponse><FlexStatements><FlexStatement><AccountInformation currency="HKD"/><ChangeInNAV currency="HKD" fromDate="20260710" toDate="20260710" startingValue="10000" endingValue="11550" depositsWithdrawals="1000" internalCashTransfers="500" mtm="50"/></FlexStatement></FlexStatements></FlexQueryResponse>`;
    expect(parseFlexReport(xml).dailyPerformance[0]).toMatchObject({ externalFlows: "1500", dailyPnl: "50" });
  });

  it("uses the official two-step SendRequest/GetStatement flow", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("<FlexStatementResponse><Status>Success</Status><ReferenceCode>987654</ReferenceCode></FlexStatementResponse>", { status: 200 }))
      .mockResolvedValueOnce(new Response(report, { status: 200 }));
    const xml = await fetchFlexReport({ token: "secret", queryId: "123", fetchImpl: fetchMock as typeof fetch, maxAttempts: 1 });
    expect(xml).toContain("FlexQueryResponse");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/SendRequest?t=secret&q=123&v=3");
    expect(String(fetchMock.mock.calls[1][0])).toContain("/GetStatement?t=secret&q=987654&v=3");
  });

  it("retries a transient IBKR network failure before continuing the official flow", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValueOnce(new Response("<FlexStatementResponse><Status>Success</Status><ReferenceCode>987654</ReferenceCode></FlexStatementResponse>", { status: 200 }))
      .mockResolvedValueOnce(new Response(report, { status: 200 }));
    const xml = await fetchFlexReport({ token: "secret", queryId: "123", fetchImpl: fetchMock as typeof fetch, maxAttempts: 1, requestAttempts: 2, retryDelayMs: 0 });
    expect(xml).toContain("FlexQueryResponse");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("turns opaque worker network errors into an actionable retryable error", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("internal error; reference = opaque-reference"));
    const promise = fetchFlexReport({ token: "secret", queryId: "123", fetchImpl: fetchMock as typeof fetch, requestAttempts: 2, retryDelayMs: 0 });
    await expect(promise).rejects.toMatchObject({ code: "IBKR_FLEX_UNREACHABLE", httpStatus: 503 } satisfies Partial<IbkrFlexError>);
    await expect(promise).rejects.toThrow("系统已自动重试");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("explains an expired IBKR token instead of treating it as a currency problem", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("<FlexStatementResponse><Status>Fail</Status><ErrorCode>1012</ErrorCode><ErrorMessage>Token has expired.</ErrorMessage></FlexStatementResponse>", { status: 200 }));
    const promise = fetchFlexReport({ token: "expired", queryId: "123", fetchImpl: fetchMock as typeof fetch, requestAttempts: 1 });
    await expect(promise).rejects.toMatchObject({ code: "IBKR_FLEX_REJECTED", httpStatus: 401 });
    await expect(promise).rejects.toThrow("Token 已过期");
  });

  it("retries IBKR rate limiting before generating the report", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("<FlexStatementResponse><Status>Fail</Status><ErrorCode>1018</ErrorCode><ErrorMessage>Too many requests.</ErrorMessage></FlexStatementResponse>", { status: 200 }))
      .mockResolvedValueOnce(new Response("<FlexStatementResponse><Status>Success</Status><ReferenceCode>987654</ReferenceCode></FlexStatementResponse>", { status: 200 }))
      .mockResolvedValueOnce(new Response(report, { status: 200 }));
    const xml = await fetchFlexReport({ token: "secret", queryId: "123", fetchImpl: fetchMock as typeof fetch, maxAttempts: 1, requestAttempts: 2, retryDelayMs: 0 });
    expect(xml).toContain("FlexQueryResponse");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
