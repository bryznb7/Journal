"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { mapLegacyHash } from "../lib/hash-redirect";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    router.replace(mapLegacyHash(location.hash) ?? "/dashboard");
  }, [router]);

  return <p className="opening-status" role="status">Opening Daybook…</p>;
}
