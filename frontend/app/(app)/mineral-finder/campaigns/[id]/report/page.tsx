import CampaignReportView from "../../../CampaignReportView";
export default function CampaignReportPage({ params }: { params: { id: string } }) { return <CampaignReportView id={params.id} />; }
