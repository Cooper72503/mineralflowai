import CampaignView from "../../CampaignView";
export default function CampaignPage({ params }: { params: { id: string } }) { return <CampaignView id={params.id} />; }
