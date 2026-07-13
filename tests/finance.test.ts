import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { calculatePlan, calculatePosition, calculateRMultiple, calculateSlippage, effectivePrice, findDuplicateExecutionIds, sumDecimal, toHkd } from "../lib/finance";

describe("精确财务计算", () => {
  it("多笔买入使用含佣金移动加权平均成本", () => {
    const result = calculatePosition([
      { side: "BUY", quantity: "5", fillPrice: "157.21", commission: "1.000015" },
      { side: "BUY", quantity: "0.65", fillPrice: "157.31", commission: "0.000002" },
    ]);
    expect(result.quantity).toBe("5.65");
    expect(new Decimal(result.averageCost).toDecimalPlaces(6).toString()).toBe("157.398499");
    expect(effectivePrice({ side: "BUY", quantity: "5", fillPrice: "157.21", commission: "1.000015" })).toBe("157.410003");
  });

  it("多笔卖出和部分平仓按移动加权成本分配", () => {
    const partial = calculatePosition([
      { side: "BUY", quantity: "10", fillPrice: "100", commission: "1", executedAtUtc: "1" },
      { side: "BUY", quantity: "10", fillPrice: "110", commission: "1", executedAtUtc: "2" },
      { side: "SELL", quantity: "5", fillPrice: "120", commission: "0.5", executedAtUtc: "3" },
      { side: "SELL", quantity: "3", fillPrice: "118", commission: "0.3", executedAtUtc: "4" },
    ]);
    expect(partial.quantity).toBe("12");
    expect(partial.averageCost).toBe("105.1");
    expect(partial.realized).toBe("112.4");
  });

  it("完整平仓扣除买卖双方佣金", () => {
    const result = calculatePosition([
      { side: "BUY", quantity: "10", fillPrice: "100", commission: "1", executedAtUtc: "1" },
      { side: "SELL", quantity: "10", fillPrice: "110", commission: "1", executedAtUtc: "2" },
    ]);
    expect(result.quantity).toBe("0");
    expect(result.realized).toBe("98");
    expect(result.commissions).toBe("2");
  });

  it("Slippage 正确区分买卖方向，缺 Bid/Ask 时不计算", () => {
    expect(calculateSlippage({ side: "BUY", quantity: "2", fillPrice: "101", commission: "0", bid: "99", ask: "101" }).perShare).toBe("1");
    expect(calculateSlippage({ side: "SELL", quantity: "2", fillPrice: "99", commission: "0", bid: "99", ask: "101" }).perShare).toBe("1");
    expect(calculateSlippage({ side: "BUY", quantity: "2", fillPrice: "101", commission: "0", bid: null, ask: null }).perShare).toBeNull();
    expect(calculateSlippage({ side: "BUY", quantity: "2", fillPrice: "101", commission: "0", benchmarkPrice: "100.5" })).toMatchObject({ perShare: "0.5", total: "1" });
  });

  it("R Multiple 固定使用初始风险", () => {
    expect(calculateRMultiple("200", "780", "7.8")).toBe("2");
  });

  it("HKD/USD 转换与仓位计划使用 Decimal", () => {
    expect(toHkd("157.21", "7.8")).toBe("1226.238");
    const plan = calculatePlan({ accountEquityHkd: "10000", riskPercent: "1", positionCapHkd: "2000", plannedEntry: "100", initialStop: "95", target: "110", fxRate: "7.8" });
    expect(plan.riskBudgetHkd).toBe("100");
    expect(new Decimal(plan.suggestedShares!).toDecimalPlaces(6).toString()).toBe("2.564103");
    expect(plan.targetRr).toBe("2");
    expect(calculatePlan({ accountEquityHkd: "10000", riskPercent: "1", positionCapHkd: "2000", plannedEntry: "100", initialStop: null, target: "110", fxRate: "7.8" }).riskBasedShares).toBeNull();
  });

  it("检测重复 Execution ID", () => {
    expect(findDuplicateExecutionIds(["a", "b", "a", "c", "b"])).toEqual(["a", "b"]);
  });
});

describe("种子数据核对", () => {
  const fills = [
    ["VT", "5", "1.000015"], ["VT", "0.65", "0.000002"],
    ["NVDA", "0.2945", "0.599721"], ["NVDA", "0.0001", "0.000204"],
    ["POET", "2", "0.174406"], ["POET", "0.85", "0.069771"],
  ];
  it.each([["VT", "5.65"], ["NVDA", "0.2946"], ["POET", "2.85"]])("%s 数量为 %s", (ticker, expected) => {
    expect(sumDecimal(fills.filter((fill) => fill[0] === ticker).map((fill) => fill[1]))).toBe(expected);
  });
  it("总佣金精确等于 1.844119 USD", () => {
    expect(sumDecimal(fills.map((fill) => fill[2]))).toBe("1.844119");
  });
});
