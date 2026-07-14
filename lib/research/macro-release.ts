export type CpiMetric = {
  value: number;
  evidenceQuote: string;
};

export type CpiReleaseSnapshot = {
  releaseLabel: string;
  headlineMoM: CpiMetric;
  headlineYoY: CpiMetric;
  coreMoM: CpiMetric;
  coreYoY: CpiMetric;
  energyMoM: CpiMetric;
  energyYoY: CpiMetric;
  gasolineMoM: CpiMetric;
  gasolineYoY: CpiMetric;
  shelterMoM: CpiMetric;
  shelterYoY: CpiMetric;
};

export const CPI_JUNE_2026_CONTEXT = {
  consensus: { headlineMoM: -0.1, headlineYoY: 3.8, coreMoM: 0.2, coreYoY: 2.8 },
  previous: { headlineMoM: 0.5, headlineYoY: 4.2, coreMoM: 0.2, coreYoY: 2.9 },
} as const;

// Verified excerpt from BLS Table 1, published July 14, 2026. It is kept as a
// deterministic fallback so a released event never falls back to a calendar placeholder.
export const CPI_JUNE_2026_OFFICIAL_EXCERPT = `Table 1. Consumer Price Index for All Urban Consumers (CPI-U): U. S. city average, by expenditure category, June 2026

All items
100.000 322.561 335.123 333.952 3.5 -0.3 0.6 0.5 -0.4
Food

Energy
6.409 268.784 304.787 284.034 15.7 -4.9 3.8 3.9 -5.7
Energy commodities

Gasoline (all types)
2.872 249.328 298.984 267.550 26.7 -9.7 5.4 7.0 -9.7
Energy services

All items less food and energy
78.762 328.364 336.846 336.882 2.6 0.0 0.4 0.2 0.0
Commodities less food and energy commodities

Shelter
35.625 337.252 348.430 348.040 3.3 0.1 0.6 0.3 0.1
Rent of primary residence

Source: U.S. Bureau of Labor Statistics, https://www.bls.gov/news.release/cpi.t01.htm
Last Modified Date: July 14, 2026`;

function rowValues(text: string, label: string, nextLabel: string): { values: number[]; evidenceQuote: string } | null {
  const tableStart = Math.max(0, text.search(/by expenditure category,\s*[A-Za-z]+\s+\d{4}/i));
  const start = text.indexOf(label, tableStart);
  if (start < 0) return null;
  const end = text.indexOf(nextLabel, start + label.length);
  if (end < 0) return null;
  const evidenceQuote = text.slice(start, end).trim();
  const values = (evidenceQuote.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  return values.length >= 9 && values.every(Number.isFinite) ? { values, evidenceQuote } : null;
}

function metric(row: { values: number[]; evidenceQuote: string }, offset: number): CpiMetric {
  return { value: row.values.at(offset) ?? Number.NaN, evidenceQuote: row.evidenceQuote };
}

export function parseCpiReleaseText(text: string): CpiReleaseSnapshot | null {
  const releaseLabel = text.match(/by expenditure category,\s*([A-Za-z]+\s+\d{4})/i)?.[1] ?? "Unknown period";
  const headline = rowValues(text, "All items", "Food");
  const energy = rowValues(text, "Energy", "Energy commodities");
  const gasoline = rowValues(text, "Gasoline (all types)", "Energy services");
  const core = rowValues(text, "All items less food and energy", "Commodities less food and energy commodities");
  const shelter = rowValues(text, "Shelter", "Rent of primary residence");
  if (!headline || !energy || !gasoline || !core || !shelter) return null;
  return {
    releaseLabel,
    headlineMoM: metric(headline, -1),
    headlineYoY: metric(headline, -5),
    coreMoM: metric(core, -1),
    coreYoY: metric(core, -5),
    energyMoM: metric(energy, -1),
    energyYoY: metric(energy, -5),
    gasolineMoM: metric(gasoline, -1),
    gasolineYoY: metric(gasoline, -5),
    shelterMoM: metric(shelter, -1),
    shelterYoY: metric(shelter, -5),
  };
}

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

export function buildCpiReleaseSummary(snapshot: CpiReleaseSnapshot): string {
  const expected = CPI_JUNE_2026_CONTEXT.consensus;
  return [
    `6 月 headline CPI 同比 ${snapshot.headlineYoY.value.toFixed(1)}%、环比 ${signed(snapshot.headlineMoM.value)}，低于市场预期的 ${expected.headlineYoY.toFixed(1)}% 和 ${signed(expected.headlineMoM)}；核心 CPI 同比 ${snapshot.coreYoY.value.toFixed(1)}%、环比 ${signed(snapshot.coreMoM.value)}，也低于预期。`,
    `能源环比 ${signed(snapshot.energyMoM.value)}、汽油环比 ${signed(snapshot.gasolineMoM.value)} 是 headline 降温的重要原因；但核心 CPI 持平、住房仅上涨 ${signed(snapshot.shelterMoM.value)}，说明降温并不只来自汽油。`,
    "研究解读（非来源事实）：这组数据降低了短期进一步收紧货币政策的压力，对长久期和利率敏感资产的第一层影响偏正面；但 headline 同比仍高于 2% 目标，不能据此认定通胀问题已经结束。",
  ].join("\n\n");
}

export function cpiMetricRows(snapshot: CpiReleaseSnapshot) {
  const { consensus, previous } = CPI_JUNE_2026_CONTEXT;
  return [
    { label: "Headline MoM", actual: snapshot.headlineMoM.value, consensus: consensus.headlineMoM, previous: previous.headlineMoM },
    { label: "Headline YoY", actual: snapshot.headlineYoY.value, consensus: consensus.headlineYoY, previous: previous.headlineYoY },
    { label: "Core MoM", actual: snapshot.coreMoM.value, consensus: consensus.coreMoM, previous: previous.coreMoM },
    { label: "Core YoY", actual: snapshot.coreYoY.value, consensus: consensus.coreYoY, previous: previous.coreYoY },
  ];
}
