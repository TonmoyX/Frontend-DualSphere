"use client";

import { ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";
import { Spinner } from "@/components/common/bits";
import { errorMessage } from "@/lib/api";
import { isAiMaintenance, checkAnonymity, type AnonCheckResult } from "@/lib/ai";
import { useSettings } from "@/providers/settings-provider";

/**
 * Anonymous drafts: an AI check for anything that could give the author away (names, numbers, school, office…),
 * with a rewritten version to use instead. Only the draft text is sent — never who is writing it.
 */
export function AnonCheck({ text, onUse }: { text: string; onUse: (rewritten: string) => void }) {
  const { ai } = useSettings();
  const [result, setResult] = useState<(AnonCheckResult & { for: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; resting: boolean } | null>(null);
  if (!ai?.enabled || ai.anonCheck === false) return null;
  const draft = text.trim();
  const current = result && result.for === draft ? result : null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult({ ...(await checkAnonymity(draft)), for: draft });
    } catch (e) {
      setError({ text: errorMessage(e), resting: isAiMaintenance(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-lg border px-3 py-2 text-sm">
      {!current ? (
        <button type="button" onClick={run} disabled={busy || draft.length < 3} className="flex w-full items-center gap-2 text-left font-medium text-anon disabled:opacity-50">
          {busy ? <Spinner className="size-4" /> : <Sparkles className="size-4" />}
          {busy ? "Checking…" : "Check if this could reveal who you are (AI)"}
        </button>
      ) : !current.risky ? (
        <p className="flex items-center gap-2 font-medium text-success"><ShieldCheck className="size-4" /> Nothing here seems to point to you.</p>
      ) : (
        <div className="space-y-2">
          <p className="flex items-center gap-2 font-semibold text-warning"><ShieldAlert className="size-4" /> This could help people recognise you</p>
          <ul className="space-y-1 text-[13px]">
            {current.items.map((it, i) => (
              <li key={i}><span className="rounded bg-warning/15 px-1 font-medium">{it.quote}</span> — <span className="text-muted-foreground">{it.reason}</span></li>
            ))}
          </ul>
          {current.suggestion && (
            <div className="rounded-md bg-muted p-2">
              <p className="mb-1 text-xs font-semibold text-muted-foreground">Safer version</p>
              <p className="whitespace-pre-wrap text-[13px]">{current.suggestion}</p>
              <button type="button" onClick={() => onUse(current.suggestion)} className="mt-2 rounded-full bg-anon px-3 py-1 text-xs font-semibold text-white">Use this version</button>
            </div>
          )}
        </div>
      )}
      {error && <p className={`mt-1 text-xs ${error.resting ? "text-muted-foreground" : "text-destructive"}`}>{error.text}</p>}
    </div>
  );
}
