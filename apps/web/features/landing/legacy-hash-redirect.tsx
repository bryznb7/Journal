"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { mapLegacyHash } from "../../lib/hash-redirect";

export function LegacyHashRedirect({ fallback }: { fallback: string | null }) {
  const router = useRouter();

  useEffect(() => {
    const to = mapLegacyHash(location.hash) ?? fallback;
    if (to) router.replace(to);
  }, [router, fallback]);

  return null;
}
