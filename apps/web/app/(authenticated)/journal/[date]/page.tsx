import { notFound } from "next/navigation";
import { JournalPage } from "../../../../features/journal/journal-page";
import { isValidDate } from "../../../../lib/dates";

export default async function JournalDateRoute({ params }: {
  params: Promise<{ date: string }>;
}) {
  const { date } = await params;
  if (!isValidDate(date)) notFound();
  return <JournalPage date={date} />;
}
