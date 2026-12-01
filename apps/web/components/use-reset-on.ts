"use client";

import { useState } from "react";

export function useResetOn(deps: readonly unknown[], reset: () => void): void {
  const [seen, setSeen] = useState(deps);
  if (deps.length !== seen.length || deps.some((value, index) => !Object.is(value, seen[index]))) {
    setSeen(deps);
    reset();
  }
}
