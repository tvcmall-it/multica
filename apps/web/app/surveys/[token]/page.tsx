import { SurveyPage } from "@multica/views/tickets/survey-page";

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SurveyPage token={token} />;
}
