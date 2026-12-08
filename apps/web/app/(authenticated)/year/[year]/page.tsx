import { notFound } from "next/navigation";
import { YearPage } from "../../../../features/review/year-page";
import { isYearParam } from "../../../../lib/route-params";

export default async function YearRoute({ params }: {
  params: Promise<{ year: string }>;
}) {
  const { year } = await params;
  if (!isYearParam(year)) notFound();
  return <YearPage year={Number(year)} />;
}
