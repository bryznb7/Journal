"use client";

import { useState } from "react";

// Calls reset() while rendering whenever a value in deps differs (Object.is) from the last render's. This is React's
// "adjusting state when a prop changes" pattern: a load's state is cleared in the same render that starts it, instead
// of in an effect after a frame with the previous load's state has been committed. reset() may only set this
// component's state. The first render never resets, since state starts out reset.
export function useResetOn(deps: readonly unknown[], reset: () => void): void {
  const [seen, setSeen] = useState(deps);
  if (deps.length !== seen.length || deps.some((value, index) => !Object.is(value, seen[index]))) {
    setSeen(deps);
    reset();
  }
}
