import { ResearchApp } from "../../../../components/research/research-app";

export default async function ResearchCompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ResearchApp view="company" companyId={id}/>;
}
