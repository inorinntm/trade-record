export type FeedDocumentClassification = {
  documentType: "FILING" | "PRESS_RELEASE" | "EARNINGS_RELEASE" | "PRESENTATION" | "CONFERENCE" | "INVESTOR_EVENT" | "TRANSCRIPT" | "NEWS" | "RESEARCH_REPORT";
  activityKind: "EARNINGS" | "PRESENTATION" | "CONFERENCE" | "ANNUAL_MEETING" | "INVESTOR_EVENT" | "PRODUCT_EVENT" | "PRESS_RELEASE" | "SEC_FILING" | "TRANSCRIPT" | "MEDIA_NEWS" | "MEDIA_ANALYSIS" | "OTHER";
};

export function isMaterialOfficialDisclosure(item: { title: string; summary: string | null }): boolean {
  const value = `${item.title} ${item.summary || ""}`.toLowerCase();
  const coreResearchEvent = /earnings|financial results|financial highlights|financial statements|guidance|revenue|profit|margin|cash flow|quarter(?:ly)? results|annual report|annual meeting|shareholder meeting|stockholder meeting|proxy statement|10-[kq]|8-k|investor day|conference|presentation|transcript|partnership|contract|agreement|purchase order|major customer|regulat|approval|acquisition|merger|capital raise|debt|offering|repurchase|buyback|dividend|chief executive|chief financial|\bceo\b|\bcfo\b|resign|appoint|supply|manufactur|investment|spend|billion|million/.test(value);
  if (coreResearchEvent) return true;
  const productAnnouncement = /product launch|launches|launched|unveils|introduced|commercial availability|mass production/.test(value);
  const lowSignalProductMarketing = /features?|developer|creator|studio|games?|entertainment|award|promotion|discount|coupon|wallpaper|how to/.test(value);
  return productAnnouncement && !lowSignalProductMarketing;
}

/** Keep the company-news lane focused on events that can change an equity thesis. */
export function isMaterialCompanyNews(item: { title: string; summary: string | null }): boolean {
  const value = `${item.title} ${item.summary || ""}`.toLowerCase();
  const lowSignal = /coupon|discount|giveaway|sweepstakes|game(?:s)? (?:coming|available)|celebrity|award show|wallpaper|how to watch|top \d+ stocks|best stocks? to buy|stock to buy now|price target screenshot|daily horoscope/.test(value);
  const materialEvent = /earnings|quarter(?:ly)? results|annual results|financial results|revenue|profit|margin|cash flow|guidance|outlook|forecast|preliminar(?:y|ily)|restatement|impairment|write[- ]?down|acquisition|merger|divest|spin[- ]?off|strategic review|contract|agreement|partnership|customer|order|backlog|product launch|production|shipment|supply|manufactur|capacity|capital expenditure|\bcapex\b|investment|layoff|workforce|restructur|chief executive|chief financial|\bceo\b|\bcfo\b|resign|appoint|regulat|approval|antitrust|investigation|subpoena|lawsuit|court|settlement|recall|data breach|cyber|export control|sanction|tariff|financing|capital raise|offering|debt|liquidity|repurchase|buyback|dividend|bankruptcy|default|credit loss|stress test/.test(value);
  if (!materialEvent) return false;
  return !lowSignal || /earnings|financial results|guidance|acquisition|regulat|lawsuit|financing|data breach|recall/.test(value);
}

export function classifyFeedDocument(connectorType: string, title: string, url: string, content = ""): FeedDocumentClassification {
  const value = `${title} ${content} ${url}`.toLowerCase();
  if (connectorType.startsWith("MEDIA_")) {
    return /analysis|opinion|column|research|outlook|deep dive|prediction|should|\bwhy\b|could|best stock|buy or sell|walk away|double down/.test(value)
      ? { documentType: "RESEARCH_REPORT", activityKind: "MEDIA_ANALYSIS" }
      : { documentType: "NEWS", activityKind: "MEDIA_NEWS" };
  }
  if (/transcript|prepared remarks/.test(value)) return { documentType: "TRANSCRIPT", activityKind: "TRANSCRIPT" };
  if (/annual meeting|shareholder meeting|stockholder meeting/.test(value)) return { documentType: "INVESTOR_EVENT", activityKind: "ANNUAL_MEETING" };
  if (/earnings|quarter(?:ly)? results|financial results|results for the/.test(value)) return { documentType: "EARNINGS_RELEASE", activityKind: "EARNINGS" };
  if (/presentation|slides|\.pdf(?:$|\?)/.test(value) || connectorType === "IR_PRESENTATION_RSS") return { documentType: "PRESENTATION", activityKind: "PRESENTATION" };
  if (/conference|fireside|investor day|analyst day|webcast|keynote/.test(value) || connectorType === "IR_EVENT_RSS") return { documentType: "CONFERENCE", activityKind: "CONFERENCE" };
  if (/launch|gtc|product|platform/.test(value)) return { documentType: "PRESS_RELEASE", activityKind: "PRODUCT_EVENT" };
  return /earnings|quarter(?:ly)? results|financial results|results for the/i.test(`${title} ${url}`)
    ? { documentType: "EARNINGS_RELEASE", activityKind: "PRESS_RELEASE" }
    : { documentType: "PRESS_RELEASE", activityKind: "PRESS_RELEASE" };
}
