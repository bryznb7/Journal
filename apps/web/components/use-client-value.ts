"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};

// A value that exists only in the browser (localStorage, navigator, the URL fragment, the DOM). The server and the
// hydrating render get `server`; the browser then renders with read(). read() must return a primitive, or the same
// object while nothing changed, because React compares snapshots with Object.is. It is read on every render and never
// subscribed to, so it suits values that change only through this component's own handlers or not at all.
export function useClientValue<T>(read: () => T, server: T): T {
  return useSyncExternalStore(noSubscription, read, () => server);
}

// True once rendering in the browser; false on the server and during hydration. For portals into document.body.
export function useIsClient(): boolean {
  return useClientValue(() => true, false);
}
