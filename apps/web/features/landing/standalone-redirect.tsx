"use client";

import { useEffect } from "react";
import { isStandaloneApp } from "../../lib/install";

export function StandaloneRedirect() {
  useEffect(() => {
    if (!location.hash && isStandaloneApp()) location.replace("/sign-in");
  }, []);
  return null;
}
