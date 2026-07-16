export const MAX_DOCUMENT_PROMPT_CHARS = 36_000;

export function buildMaterialDocumentExcerpt(rawText: string, maxChars = MAX_DOCUMENT_PROMPT_CHARS): string {
  if (rawText.length <= maxChars) return rawText;
  const leadChars = Math.min(12_000, Math.floor(maxChars * 0.45));
  const sections: Array<{ start: number; end: number }> = [{ start: 0, end: leadChars }];
  const signal = /\b(?:revenue|sales|earnings|guidance|outlook|gross margin|operating margin|cash flow|free cash flow|capital expenditure|capex|customer|contract|backlog|inventory|supply|regulat|litigation|approval|delay|launch|competition|debt|liquidity|dilution|repurchase|dividend)\b|收入|营收|利润|毛利率|指引|展望|现金流|资本开支|客户|合同|积压订单|库存|供应|监管|诉讼|批准|延期|竞争|债务|流动性|稀释|回购|股息/gi;
  let match: RegExpExecArray | null;
  while ((match = signal.exec(rawText)) && sections.length < 12) {
    const start = Math.max(leadChars, match.index - 900);
    const end = Math.min(rawText.length, match.index + match[0].length + 1_800);
    const previous = sections.at(-1);
    if (previous && start <= previous.end + 200) previous.end = Math.max(previous.end, end);
    else sections.push({ start, end });
  }
  sections.push({ start: Math.max(leadChars, rawText.length - 2_500), end: rawText.length });
  sections.sort((left, right) => left.start - right.start);

  let excerpt = "";
  for (const section of sections) {
    if (excerpt.length >= maxChars) break;
    const marker = `\n[Source excerpt ${section.start}-${section.end}]\n`;
    const remaining = maxChars - excerpt.length - marker.length;
    if (remaining <= 0) break;
    excerpt += marker + rawText.slice(section.start, section.end).slice(0, remaining);
  }
  return excerpt.slice(0, maxChars);
}
