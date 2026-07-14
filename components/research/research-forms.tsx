"use client";

import { FormEvent, useState } from "react";
import { CalendarDays, FileText, GitBranch, Landmark, MessageSquareQuote, Rss, ShieldAlert, StickyNote, X } from "lucide-react";
import type { ResearchCompany, ResearchDocument, ResearchSource } from "./research-types";
import { companyLabel } from "./research-types";

export type ResearchFormKind = "company" | "source" | "document" | "claim" | "feed" | "scenario" | "catalyst" | "risk" | "note";
export type ResearchMutation = (action: string, data: Record<string, unknown>, successMessage: string) => Promise<void>;

const formMeta: Record<ResearchFormKind, { title: string; subtitle: string }> = {
  company: { title: "添加 Live 公司", subtitle: "建立研究对象；不会创建交易或仓位。" },
  source: { title: "创建信息来源", subtitle: "等级描述来源性质，不代表观点方向。" },
  document: { title: "导入原始文档", subtitle: "原文与来源将永久分开保存，摘要不会覆盖原文。" },
  claim: { title: "创建可验证 Claim", subtitle: "FACT 必须包含可在原文中定位的证据摘录。" },
  feed: { title: "添加信息 Feed", subtitle: "订阅公司官方活动、Presentation 或媒体 RSS / Atom；来源等级独立保存。" },
  scenario: { title: "创建研究 Scenario", subtitle: "只记录业务假设、信息 Trigger 与失效条件。" },
  catalyst: { title: "创建 Catalyst", subtitle: "记录未来可能改变研究判断的业务或监管事件。" },
  risk: { title: "创建 Risk", subtitle: "可能性、严重度与趋势分别记录。" },
  note: { title: "添加研究笔记", subtitle: "笔记属于研究档案，不会写入交易日志。" },
};

function textValue(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

function linesValue(form: FormData, key: string): string[] {
  return textValue(form, key).split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

export function ResearchFormModal({
  kind,
  companies,
  sources,
  documents,
  mutate,
  onClose,
  initialCompanyId,
}: {
  kind: ResearchFormKind;
  companies: ResearchCompany[];
  sources: ResearchSource[];
  documents: ResearchDocument[];
  mutate: ResearchMutation;
  onClose: () => void;
  initialCompanyId?: string;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = formMeta[kind];

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setSaving(true);
    try {
      if (kind === "company") {
        await mutate("createCompany", {
          ticker: textValue(form, "ticker").toUpperCase(),
          companyName: textValue(form, "companyName"),
          legalName: textValue(form, "legalName") || null,
          exchange: textValue(form, "exchange") || null,
          country: textValue(form, "country") || null,
          sector: textValue(form, "sector") || null,
          industry: textValue(form, "industry") || null,
          website: textValue(form, "website") || null,
          investorRelationsUrl: textValue(form, "investorRelationsUrl") || null,
          currentThesis: textValue(form, "currentThesis") || null,
          researchStatus: "WATCHING",
        }, "公司已加入 Live 研究清单");
      }
      if (kind === "source") {
        await mutate("createSource", {
          name: textValue(form, "name"),
          domain: textValue(form, "domain") || null,
          sourceType: textValue(form, "sourceType"),
          credibilityLevel: textValue(form, "credibilityLevel"),
          defaultReliabilityScore: Number(textValue(form, "defaultReliabilityScore") || 70),
          notes: textValue(form, "notes") || null,
          isActive: true,
        }, "信息来源已创建");
      }
      if (kind === "document") {
        const companyId = textValue(form, "companyId");
        const sourceId = textValue(form, "sourceId");
        const source = sources.find((item) => item.id === sourceId);
        await mutate("createDocument", {
          companyId,
          sourceId: sourceId || null,
          title: textValue(form, "title"),
          url: textValue(form, "url") || null,
          author: textValue(form, "author") || null,
          publishedAt: textValue(form, "publishedAt") || null,
          eventAt: textValue(form, "eventAt") || null,
          eventEndAt: textValue(form, "eventEndAt") || null,
          activityKind: textValue(form, "activityKind") || "OTHER",
          dateConfidence: textValue(form, "dateConfidence") || "UNKNOWN",
          rawText: textValue(form, "rawText"),
          summary: textValue(form, "summary") || null,
          documentType: textValue(form, "documentType"),
          sourceLevelSnapshot: source?.credibilityLevel || textValue(form, "sourceLevelSnapshot") || "C",
          language: textValue(form, "language") || "en",
          previewImageUrl: textValue(form, "previewImageUrl") || null,
          transcriptUrl: textValue(form, "transcriptUrl") || null,
          downloadUrl: textValue(form, "downloadUrl") || null,
          accessMode: "FULL_TEXT",
          isPrimarySource: form.get("isPrimarySource") === "on",
        }, "原始文档已保存");
      }
      if (kind === "claim") {
        const claimType = textValue(form, "claimType");
        const evidenceQuote = textValue(form, "evidenceQuote");
        if (claimType === "FACT" && !evidenceQuote) throw new Error("FACT 必须填写原文证据摘录。");
        const documentId = textValue(form, "documentId");
        const document = documents.find((item) => item.id === documentId);
        const companyId = textValue(form, "companyId") || document?.companyId || "";
        if (!documentId || !companyId) throw new Error("Claim 必须关联一家公司和一份原始文档。");
        await mutate("createClaim", {
          companyId,
          documentId,
          claimText: textValue(form, "claimText"),
          claimType,
          topic: textValue(form, "topic") || null,
          materiality: textValue(form, "materiality"),
          confidence: Number(textValue(form, "confidence") || 70),
          evidenceQuote: evidenceQuote || null,
          evidenceLocation: textValue(form, "evidenceLocation") || null,
          verificationStatus: claimType === "FACT" ? "UNVERIFIED" : "UNVERIFIED",
          reviewStatus: "PENDING",
        }, "Claim 已进入审核队列");
      }
      if (kind === "feed") {
        await mutate("createFeedSubscription", {
          companyId: textValue(form, "companyId"),
          sourceId: textValue(form, "sourceId") || null,
          feedUrl: textValue(form, "feedUrl"),
          feedType: textValue(form, "feedType") || "IR_RSS",
          pollIntervalMinutes: 30,
          isActive: true,
        }, "信息 Feed 订阅已创建");
      }
      if (kind === "scenario") {
        await mutate("createScenario", {
          companyId: textValue(form, "companyId"),
          scenarioType: textValue(form, "scenarioType"),
          title: textValue(form, "title"),
          thesis: textValue(form, "thesis"),
          probability: Number(textValue(form, "probability") || 50),
          assumptions: linesValue(form, "assumptions"),
          informationTriggers: linesValue(form, "informationTriggers"),
          invalidationConditions: linesValue(form, "invalidationConditions"),
          expectedDevelopments: linesValue(form, "expectedDevelopments"),
          timeHorizon: textValue(form, "timeHorizon") || null,
          status: "ACTIVE",
        }, "Scenario 已创建");
      }
      if (kind === "catalyst") {
        await mutate("createCatalyst", {
          companyId: textValue(form, "companyId"),
          title: textValue(form, "title"),
          description: textValue(form, "description") || null,
          catalystType: textValue(form, "catalystType"),
          expectedDate: textValue(form, "expectedDate") || null,
          importance: textValue(form, "importance"),
          status: "UPCOMING",
        }, "Catalyst 已创建");
      }
      if (kind === "risk") {
        await mutate("createRisk", {
          companyId: textValue(form, "companyId"),
          title: textValue(form, "title"),
          description: textValue(form, "description") || null,
          category: textValue(form, "category"),
          likelihood: textValue(form, "likelihood"),
          severity: textValue(form, "severity"),
          trend: textValue(form, "trend"),
          status: "ACTIVE",
          nextReviewAt: textValue(form, "nextReviewAt") || null,
        }, "Risk 已创建");
      }
      if (kind === "note") {
        await mutate("createNote", {
          companyId: textValue(form, "companyId"),
          content: textValue(form, "content"),
        }, "研究笔记已保存");
      }
      onClose();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="research-modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="research-modal" role="dialog" aria-modal="true" aria-labelledby="research-modal-title">
        <header className="research-modal-head">
          <div className="research-modal-icon">
            {kind === "company" && <Landmark size={20}/>} {kind === "source" && <Rss size={20}/>} {kind === "document" && <FileText size={20}/>} {kind === "claim" && <MessageSquareQuote size={20}/>} {kind === "feed" && <Rss size={20}/>} {kind === "scenario" && <GitBranch size={20}/>} {kind === "catalyst" && <CalendarDays size={20}/>} {kind === "risk" && <ShieldAlert size={20}/>} {kind === "note" && <StickyNote size={20}/>} 
          </div>
          <div><h2 id="research-modal-title">{meta.title}</h2><p>{meta.subtitle}</p></div>
          <button className="research-icon-button" type="button" onClick={onClose} aria-label="关闭"><X size={18}/></button>
        </header>
        <form className="research-form" onSubmit={submit}>
          {kind === "company" && <>
            <div className="research-form-grid"><label>Ticker<input name="ticker" required maxLength={16} placeholder="NVDA"/></label><label>公司名称<input name="companyName" required maxLength={160} placeholder="NVIDIA Corporation"/></label></div>
            <div className="research-form-grid"><label>Legal name<input name="legalName" maxLength={200}/></label><label>Exchange<input name="exchange" maxLength={40} placeholder="NASDAQ"/></label></div>
            <div className="research-form-grid"><label>Country<input name="country" maxLength={80} placeholder="US"/></label><label>Sector<input name="sector" maxLength={120}/></label></div>
            <label>Industry<input name="industry" maxLength={160}/></label>
            <div className="research-form-grid"><label>Website<input name="website" type="url" placeholder="https://..."/></label><label>Investor Relations URL<input name="investorRelationsUrl" type="url" placeholder="https://..."/></label></div>
            <label>当前研究 Thesis<textarea name="currentThesis" rows={4} maxLength={5000} placeholder="只写研究判断，不包含买卖和价格条件。"/></label>
          </>}
          {kind === "source" && <>
            <div className="research-form-grid"><label>来源名称<input name="name" required maxLength={160} placeholder="SEC EDGAR"/></label><label>Domain<input name="domain" maxLength={160} placeholder="sec.gov"/></label></div>
            <div className="research-form-grid"><label>来源类型<select name="sourceType" defaultValue="SEC"><option value="COMPANY_IR">Company IR</option><option value="SEC">SEC</option><option value="REGULATOR">Regulator</option><option value="GOVERNMENT">Government</option><option value="COURT">Court</option><option value="NEWS">News</option><option value="RESEARCH">Research</option><option value="SNS">SNS</option><option value="USER">User</option><option value="OTHER">Other</option></select></label><label>等级<select name="credibilityLevel" defaultValue="A"><option value="A">A · Primary</option><option value="B">B · Fact News</option><option value="C">C · Research</option><option value="D">D · SNS Lead</option><option value="E">E · Low Confidence</option></select></label></div>
            <label>默认可靠度<input name="defaultReliabilityScore" type="number" min={0} max={100} defaultValue={90}/></label>
            <label>说明<textarea name="notes" rows={3} maxLength={2000}/></label>
          </>}
          {kind === "document" && <>
            <div className="research-form-grid"><label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label><label>来源<select name="sourceId" defaultValue=""><option value="">用户手动导入</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.credibilityLevel || "?"} · {source.name}</option>)}</select></label></div>
            <label>标题<input name="title" required maxLength={500}/></label>
            <div className="research-form-grid"><label>原始 URL<input name="url" type="url" placeholder="https://..."/></label><label>作者<input name="author" maxLength={200}/></label></div>
            <div className="research-form-grid"><label>发布时间<input name="publishedAt" type="datetime-local"/></label><label>文档类型<select name="documentType" defaultValue="FILING"><option value="FILING">Filing</option><option value="PRESS_RELEASE">Press release</option><option value="EARNINGS_RELEASE">Earnings release</option><option value="PRESENTATION">Presentation</option><option value="CONFERENCE">Conference</option><option value="INVESTOR_EVENT">Investor event</option><option value="TRANSCRIPT">Transcript</option><option value="NEWS">News</option><option value="RESEARCH_REPORT">Research report</option><option value="SNS_POST">SNS post</option><option value="REGULATORY_DOCUMENT">Regulatory document</option><option value="COURT_DOCUMENT">Court document</option><option value="USER_NOTE">User note</option><option value="OTHER">Other</option></select></label></div>
            <div className="research-form-grid"><label>Activity 开始时间<input name="eventAt" type="datetime-local"/></label><label>Activity 结束时间<input name="eventEndAt" type="datetime-local"/></label></div>
            <div className="research-form-grid"><label>Activity 类型<select name="activityKind" defaultValue="OTHER"><option value="EARNINGS">财报与业绩</option><option value="PRESENTATION">Presentation</option><option value="CONFERENCE">会议</option><option value="ANNUAL_MEETING">股东大会</option><option value="INVESTOR_EVENT">投资者活动</option><option value="PRODUCT_EVENT">产品活动</option><option value="PRESS_RELEASE">公司公告</option><option value="SEC_FILING">SEC 文件</option><option value="TRANSCRIPT">Transcript</option><option value="MEDIA_NEWS">媒体新闻</option><option value="MEDIA_ANALYSIS">媒体分析</option><option value="OTHER">其他</option></select></label><label>日期依据<select name="dateConfidence" defaultValue="UNKNOWN"><option value="CONFIRMED">已确认</option><option value="GUIDED">公司指引</option><option value="EXPECTED">市场预期</option><option value="INFERRED">系统推测</option><option value="RUMORED">传闻</option><option value="UNKNOWN">待确认</option></select></label></div>
            <div className="research-form-grid"><label>预览图 URL<input name="previewImageUrl" type="url" placeholder="https://..."/></label><label>Transcript URL<input name="transcriptUrl" type="url" placeholder="https://..."/></label></div>
            <label>材料下载 URL<input name="downloadUrl" type="url" placeholder="https://...pdf"/></label>
            <div className="research-form-grid"><label>语言<input name="language" defaultValue="en" maxLength={12}/></label><label className="research-check"><input name="isPrimarySource" type="checkbox"/>这是原始来源</label></div>
            <label>原始正文<textarea name="rawText" required rows={10} minLength={2} placeholder="粘贴原文。系统不会用摘要覆盖这里。"/></label>
            <label>手动摘要（可选）<textarea name="summary" rows={4}/></label>
          </>}
          {kind === "claim" && <>
            <div className="research-form-grid"><label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label><label>关联文档<select name="documentId" required defaultValue=""><option value="" disabled>选择原始文档</option>{documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}</select></label></div>
            <label>Claim<textarea name="claimText" required rows={4} maxLength={5000}/></label>
            <div className="research-form-grid"><label>类型<select name="claimType" defaultValue="FACT"><option value="FACT">Fact</option><option value="INFERENCE">Inference</option><option value="OPINION">Opinion</option><option value="RUMOR">Rumor</option><option value="FORECAST">Forecast</option></select></label><label>Materiality<select name="materiality" defaultValue="MEDIUM"><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select></label></div>
            <div className="research-form-grid"><label>Topic<input name="topic" maxLength={160}/></label><label>置信度<input name="confidence" type="number" min={0} max={100} defaultValue={70}/></label></div>
            <label>原文证据摘录<textarea name="evidenceQuote" rows={5} placeholder="FACT 必填；必须逐字来自所选原文。"/></label>
            <label>证据位置<input name="evidenceLocation" maxLength={300} placeholder="例如 Item 2.02 / 第 4 页 / 第 12 段"/></label>
          </>}
          {kind === "feed" && <>
            <div className="research-form-grid"><label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label><label>来源（可选）<select name="sourceId" defaultValue=""><option value="">公司 IR</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.credibilityLevel || "?"} · {source.name}</option>)}</select></label></div>
            <label>Feed 类型<select name="feedType" defaultValue="IR_RSS"><option value="IR_EVENT_RSS">公司 Event RSS</option><option value="IR_PRESENTATION_RSS">公司 Presentation RSS</option><option value="IR_RSS">公司 IR RSS</option><option value="IR_ATOM">公司 IR Atom</option><option value="MEDIA_RSS">媒体 RSS</option><option value="MEDIA_ATOM">媒体 Atom</option></select></label>
            <label>RSS / Atom Feed URL<input name="feedUrl" type="url" required placeholder="https://investors.example.com/rss/news.xml"/></label>
          </>}
          {kind === "scenario" && <>
            <div className="research-form-grid"><label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label><label>Scenario<select name="scenarioType" defaultValue="BASE"><option value="BULL">Bull</option><option value="BASE">Base</option><option value="BEAR">Bear</option></select></label></div>
            <div className="research-form-grid"><label>标题<input name="title" required maxLength={300}/></label><label>概率<input name="probability" type="number" min={0} max={100} defaultValue={50} required/></label></div>
            <label>Scenario Thesis<textarea name="thesis" required rows={4} maxLength={5000}/></label>
            <label>关键假设（每行一项）<textarea name="assumptions" rows={3}/></label>
            <label>Information Triggers（每行一项）<textarea name="informationTriggers" rows={3} placeholder="收入增长高于预期；监管批准……"/></label>
            <label>失效条件（每行一项）<textarea name="invalidationConditions" rows={3}/></label>
            <div className="research-form-grid"><label>预期发展<textarea name="expectedDevelopments" rows={3}/></label><label>时间范围<input name="timeHorizon" maxLength={120} placeholder="6–12 months"/></label></div>
          </>}
          {kind === "catalyst" && <>
            <label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label>
            <label>事件标题<input name="title" required maxLength={300}/></label>
            <label>说明<textarea name="description" rows={3} maxLength={3000}/></label>
            <div className="research-form-grid"><label>类型<select name="catalystType" defaultValue="EARNINGS"><option value="EARNINGS">Earnings</option><option value="PRODUCT_LAUNCH">Product launch</option><option value="REGULATORY_DECISION">Regulatory decision</option><option value="COURT_DECISION">Court decision</option><option value="LOCKUP_EXPIRATION">Lockup expiration</option><option value="INVESTOR_DAY">Investor day</option><option value="CAPITAL_RAISE">Capital raise</option><option value="DEBT_MATURITY">Debt maturity</option><option value="CONTRACT_DECISION">Contract decision</option><option value="MANAGEMENT_CHANGE">Management change</option><option value="CLINICAL_RESULT">Clinical result</option><option value="TECHNOLOGY_MILESTONE">Technology milestone</option><option value="OTHER">Other</option></select></label><label>重要性<select name="importance" defaultValue="HIGH"><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select></label></div>
            <label>预期日期<input name="expectedDate" type="date"/></label>
          </>}
          {kind === "risk" && <>
            <label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label>
            <label>风险名称<input name="title" required maxLength={300}/></label>
            <label>说明<textarea name="description" rows={3} maxLength={3000}/></label>
            <div className="research-form-grid"><label>类别<select name="category" defaultValue="OPERATIONAL"><option value="FINANCIAL">Financial</option><option value="OPERATIONAL">Operational</option><option value="REGULATORY">Regulatory</option><option value="LEGAL">Legal</option><option value="COMPETITIVE">Competitive</option><option value="TECHNOLOGY">Technology</option><option value="GOVERNANCE">Governance</option><option value="DILUTION">Dilution</option><option value="LIQUIDITY">Liquidity</option><option value="CUSTOMER_CONCENTRATION">Customer concentration</option><option value="SUPPLY_CHAIN">Supply chain</option><option value="MACRO">Macro</option><option value="OTHER">Other</option></select></label><label>可能性<select name="likelihood" defaultValue="MEDIUM"><option value="VERY_HIGH">Very high</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option><option value="VERY_LOW">Very low</option><option value="UNKNOWN">Unknown</option></select></label></div>
            <div className="research-form-grid"><label>严重度<select name="severity" defaultValue="HIGH"><option value="CRITICAL">Critical</option><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></select></label><label>趋势<select name="trend" defaultValue="STABLE"><option value="INCREASING">Increasing</option><option value="STABLE">Stable</option><option value="DECREASING">Decreasing</option><option value="UNKNOWN">Unknown</option></select></label></div>
            <label>下次复查<input name="nextReviewAt" type="date"/></label>
          </>}
          {kind === "note" && <>
            <label>公司<select name="companyId" required defaultValue={initialCompanyId || ""}><option value="" disabled>选择公司</option>{companies.map((company) => <option key={company.id} value={company.id}>{company.ticker} · {companyLabel(company)}</option>)}</select></label>
            <label>研究笔记<textarea name="content" required rows={8} maxLength={10000} placeholder="记录问题、待验证假设或原文阅读备注。"/></label>
          </>}
          {error && <div className="research-form-error">{error}</div>}
          <footer className="research-form-actions"><button className="research-button research-button-quiet" type="button" onClick={onClose}>取消</button><button className="research-button research-button-primary" type="submit" disabled={saving}>{saving ? "保存中…" : "保存并进入审核"}</button></footer>
        </form>
      </section>
    </div>
  );
}
