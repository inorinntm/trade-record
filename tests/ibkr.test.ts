import { describe, expect, it, vi } from "vitest";
import { fetchFlexReport, IbkrFlexError, parseFlexDate, parseFlexReport, scopedIbkrId } from "../lib/ibkr";

const report = `<?xml version="1.0"?>
<FlexQueryResponse queryName="Trade Record">
  <FlexStatements count="1"><FlexStatement accountId="U1234567" fromDate="20260710" toDate="20260711">
    <AccountInformation accountId="U1234567" currency="HKD" />
    <Trades>
      <Trade accountId="U1234567" currency="USD" fxRateToBase="7.8" assetCategory="STK" symbol="NVDA" description="NVIDIA" dateTime="20260710;133233" exchange="NASDAQ" quantity="0.2945" tradePrice="203.64" ibCommission="-0.599721" buySell="BUY" ibOrderID="2024840995" ibExecID="0001" openCloseIndicator="O" />
      <Trade accountId="U1234567" currency="USD" fxRateToBase="7.8" assetCategory="STK" symbol="NVDA" description="NVIDIA" dateTime="20260710;133233" exchange="NASDAQ" quantity="0.0001" tradePrice="203.67" ibCommission="-0.000204" buySell="BUY" ibOrderID="2024840995" ibExecID="0002" openCloseIndicator="O" />
      <Trade accountId="U1234567" currency="HKD" fxRateToBase="1" assetCategory="CASH" symbol="USD.HKD" description="USD.HKD" dateTime="20260710;133234" quantity="100" tradePrice="7.84" buySell="BUY" ibExecID="FX01" notes="AFx;P" />
      <Trade accountId="U1234567" currency="HKD" fxRateToBase="1" assetCategory="CASH" symbol="USD.HKD" description="USD.HKD" dateTime="20260710;133235" quantity="0.004" tradePrice="7.84" buySell="BUY" ibExecID="FX02" notes="" />
    </Trades>
    <OpenPositions><OpenPosition accountId="U1234567" currency="USD" fxRateToBase="7.8" symbol="NVDA" position="0.2946" markPrice="204.12" reportDate="20260711" /></OpenPositions>
    <EquitySummaryByReportDateInBase accountId="U1234567" currency="HKD" reportDate="20260711" cash="2350.89" stock="7655.00" total="10005.89" />
    <ChangeInNAV accountId="U1234567" currency="HKD" fromDate="20260711" toDate="20260711" startingValue="10000" endingValue="11055.89" depositsWithdrawals="1050" mtm="20.27" realized="5" changeInUnrealized="15.27" commissions="-14.38" dividends="0" interest="0" fxTranslation="0" twr="0.0589" />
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
    expect(parsed.trades[0]).toMatchObject({ executionId: "0001", orderId: "2024840995", ticker: "NVDA", quantity: "0.2945", commission: "0.599721", fxRate: "7.8" });
    expect(parsed.trades[0].tradeId).toBe("IBKR-U1234567-NVDA-20260710");
    expect(parsed.prices[0]).toMatchObject({ ticker: "NVDA", price: "204.12", source: "ibkr-flex-mark" });
    expect(parsed.ignoredAutoFx).toBe(2);
    expect(parsed.accountSummary).toEqual({ currency: "HKD", netLiquidation: "10005.89", cash: "2350.89", stock: "7655.00", reportDate: "20260711" });
    expect(parsed.accountSummaries).toHaveLength(1);
    expect(parsed.dailyPerformance[0]).toMatchObject({ currency: "HKD", reportDate: "20260711", startingNav: "10000", endingNav: "11055.89", externalFlows: "1050", dailyPnl: "5.89", mtm: "20.27", commissions: "-14.38" });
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
