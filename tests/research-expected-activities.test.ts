import { describe, expect, it } from "vitest";
import { getExpectedActivityPresets } from "../lib/research/expected-activity-presets";

describe("expected research activities", () => {
  it("keeps NVIDIA Q2 FY2027 as an expected window rather than a false confirmed date", () => {
    const [activity] = getExpectedActivityPresets("nvda", new Date("2026-07-14T00:00:00.000Z"));
    expect(activity).toMatchObject({
      eventKey: "fy2027-q2-results",
      activityKind: "EARNINGS",
      estimatedCenterDate: "2026-08-26",
      windowStart: "2026-08-24T00:00:00.000Z",
      windowEnd: "2026-08-28T23:59:59.999Z",
    });
    expect(activity?.summary).toMatch(/尚未.*精确日期/);
  });

  it("does not recreate an expired expected-event placeholder", () => {
    expect(getExpectedActivityPresets("NVDA", new Date("2026-08-29T00:00:00.000Z"))).toEqual([]);
  });
});
