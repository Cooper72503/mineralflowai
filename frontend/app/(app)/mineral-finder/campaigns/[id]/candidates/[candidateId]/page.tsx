import OpportunityReportView from "../../../../OpportunityReportView";
export default function OpportunityReportPage({ params }: { params: { id: string; candidateId: string } }) { return <OpportunityReportView campaignId={params.id} candidateId={params.candidateId} />; }
