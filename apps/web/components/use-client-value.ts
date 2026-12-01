"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};

export function useClientValue<T>(read: () => T, server: T): T {
  return useSyncExternalStore(noSubscription, read, () => server);
}

export function useIsClient(): boolean {
  return useClientValue(() => true, false);
}
