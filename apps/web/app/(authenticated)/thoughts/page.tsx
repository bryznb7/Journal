import { Suspense } from "react";
import { ThoughtListPage } from "../../../features/thoughts/thought-list-page";

export default function ThoughtsRoute() {
  return <Suspense fallback={<p role="status">Loading thoughts…</p>}><ThoughtListPage /></Suspense>;
}
