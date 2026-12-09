import { useSyncExternalStore } from "react";

/**
 * Your own stories: up to which view you've already looked at in the viewers list (per story, kept in this browser).
 * Viewers who came after that get a coloured dot until you've opened the list once with them in it. (Same as the app.)
 */
const KEY = "ds:story-viewers-checked";
const KEEP_MS = 3 * 24 * 3600_000; // stories last a day — older marks are dropped

type Marks = Record<string, number>; // storyId → newest viewedAt (ms) you've seen in the list
let marks: Marks | null = null;
const listeners = new Set<() => void>();

function load(): Marks {
  if (marks) return marks;
  try {
    const raw = typeof window === "undefined" ? null : window.localStorage.getItem(KEY);
    marks = raw ? (JSON.parse(raw) as Marks) : {};
  } catch {
    marks = {};
  }
  return marks;
}

/** Newest view (ms) already seen in this story's viewers list — 0 if never opened. */
export function viewersCheckedAt(storyId: string) {
  return load()[storyId] ?? 0;
}

export function useViewersCheckedAt(storyId: string | undefined) {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => (storyId ? viewersCheckedAt(storyId) : 0),
    () => 0,
  );
}

/** The viewers list was looked at with views up to `newest` (ms) in it. */
export function markViewersChecked(storyId: string, newest: number) {
  const cur = load();
  if ((cur[storyId] ?? 0) >= newest) return;
  const cutoff = newest - KEEP_MS;
  const next: Marks = {};
  for (const [id, at] of Object.entries(cur)) if (at > cutoff) next[id] = at;
  next[storyId] = newest;
  marks = next;
  try { window.localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* not saved — the dots just show again */ }
  listeners.forEach((l) => l());
}
