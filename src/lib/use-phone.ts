"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 639px)"; // below Tailwind's `sm`

/** True on phone-sized screens (false during server render). */
export function useIsPhone() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(QUERY); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
}
