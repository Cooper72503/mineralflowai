import ReportView from "../../../ReportView";
export default function InvestigationReportPage({ params }: { params: { id: string } }) { return <ReportView id={params.id} />; }
