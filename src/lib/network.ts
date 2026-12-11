"use client";

import { useSyncExternalStore } from "react";

type Conn = { saveData?: boolean; effectiveType?: string; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
const conn = (): Conn | undefined => (typeof navigator === "undefined" ? undefined : (navigator as Navigator & { connection?: Conn }).connection);

/** Data saver on, or a 2G/3G-class connection: play the small (360p) copy of videos when there is one. */
export function isSlowNetwork() {
  const c = conn();
  return !!c && (!!c.saveData || ["slow-2g", "2g", "3g"].includes(c.effectiveType ?? ""));
}

function subscribe(cb: () => void) {
  const c = conn();
  c?.addEventListener?.("change", cb);
  return () => c?.removeEventListener?.("change", cb);
}

export function useSlowNetwork() {
  return useSyncExternalStore(subscribe, isSlowNetwork, () => false);
}
