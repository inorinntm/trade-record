import { ResearchApp } from "../../../../../components/research/research-app";

export default async function CompanyFinancialsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ResearchApp view="financials" companyId={id}/>;
}
