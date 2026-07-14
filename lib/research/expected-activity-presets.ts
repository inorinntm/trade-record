export type ExpectedActivityPreset = {
  eventKey: string;
  ticker: string;
  title: string;
  summary: string;
  activityKind: "EARNINGS" | "INVESTOR_EVENT" | "PRODUCT_EVENT";
  documentType: "EARNINGS_RELEASE" | "INVESTOR_EVENT" | "CONFERENCE";
  windowStart: string;
  windowEnd: string;
  estimatedCenterDate: string;
  officialUrl: string;
  officialEvidenceUrl: string;
  marketEvidenceUrl: string;
  lastVerifiedAt: string;
};

const expectedActivityPresets: ExpectedActivityPreset[] = [{
  eventKey: "fy2027-q2-results",
  ticker: "NVDA",
  title: "NVIDIA FY2027 Q2 财报与电话会（预计窗口）",
  summary: "NVIDIA 尚未在官方 IR Upcoming Events 页面公布精确日期。市场日历目前以 2026 年 8 月 26 日为中心估计；系统以 8 月 24–28 日窗口展示，待官方公告后由确认事件替换。",
  activityKind: "EARNINGS",
  documentType: "EARNINGS_RELEASE",
  windowStart: "2026-08-24T00:00:00.000Z",
  windowEnd: "2026-08-28T23:59:59.999Z",
  estimatedCenterDate: "2026-08-26",
  officialUrl: "https://investor.nvidia.com/events-and-presentations/events-and-presentations/default.aspx",
  officialEvidenceUrl: "https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-First-Quarter-Fiscal-2027/default.aspx",
  marketEvidenceUrl: "https://www.marketbeat.com/stocks/NASDAQ/NVDA/earnings/",
  lastVerifiedAt: "2026-07-14T00:00:00.000Z",
}];

export function getAllExpectedActivityPresets(ticker: string): ExpectedActivityPreset[] {
  return expectedActivityPresets.filter((activity) => activity.ticker === ticker.toUpperCase());
}

export function getExpectedActivityPresets(ticker: string, asOf = new Date()): ExpectedActivityPreset[] {
  const now = asOf.getTime();
  return getAllExpectedActivityPresets(ticker).filter((activity) => activity.ticker === ticker.toUpperCase()
    && Date.parse(activity.windowEnd) >= now);
}
