"use client";

import { useEffect } from "react";
import { isStandaloneApp } from "../../lib/install";

// An installed app should open at sign-in, not the marketing page. A legacy #/ hash is left to LegacyHashRedirect.
export function StandaloneRedirect() {
  useEffect(() => {
    if (!location.hash && isStandaloneApp()) location.replace("/sign-in");
  }, []);
  return null;
}
