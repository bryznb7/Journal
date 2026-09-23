"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { localDateString } from "../../../lib/dates";

export default function JournalTodayRoute() {
  const router = useRouter();
  useEffect(() => { router.replace(`/journal/${localDateString()}`); }, [router]);
  return <p role="status">Opening today’s journal…</p>;
}
