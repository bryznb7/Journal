import { notFound } from "next/navigation";
import { YearPage } from "../../../../features/review/year-page";

export default async function YearRoute({ params }: {
  params: Promise<{ year: string }>;
}) {
  const { year } = await params;
  if (!/^\d{4}$/.test(year)) notFound();
  return <YearPage year={Number(year)} />;
}
