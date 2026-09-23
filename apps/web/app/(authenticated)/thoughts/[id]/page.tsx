import { notFound } from "next/navigation";
import { ThoughtEditorPage } from "../../../../features/thoughts/thought-editor-page";
import { isThoughtId } from "../../../../lib/thoughts";

export default async function ThoughtRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isThoughtId(id)) notFound();
  return <ThoughtEditorPage id={Number(id)} />;
}
