"use client";

import { Ear, Volume2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type SinkElement = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
export type AudioMode = "speaker" | "earpiece";

/** Browsers that let a page pick the audio output (Chrome/Edge desktop, Chrome on Android). */
const canPickOutput = () => typeof window !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
/** Screen sharing works on desktop browsers; phones' browsers don't offer it. */
export const canShareScreen = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

const EAR = /earpiece|receiver|headset|headphone|earbud|airpod|buds|bluetooth|hands-?free/i;
const LOUD = /speaker|built-?in|internal/i;

/**
 * Call audio mode, like a phone: LOUDSPEAKER (full volume on the speaker) or EARPIECE (headphones / Bluetooth /
 * earpiece when the browser can route there; otherwise a quieter, held-to-the-ear level). There's no "off".
 * Video calls start on the loudspeaker, voice calls on the earpiece.
 * (A web page can't force a phone's earpiece the way an app can — where the browser exposes outputs we pick the
 * right one, everywhere else the earpiece mode lowers the volume to ear level.)
 */
export function useCallAudio(getElements: () => (HTMLMediaElement | null)[]) {
  const [mode, setMode] = useState<AudioMode>("earpiece");
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);

  const sinkFor = useCallback((m: AudioMode) => {
    if (!outputs.length) return null;
    const pick = outputs.find((d) => (m === "earpiece" ? EAR : LOUD).test(d.label));
    return pick?.deviceId ?? (m === "speaker" ? "default" : null);
  }, [outputs]);

  // Apply on every render too, so audio elements that appear later (someone joins a group call) follow the mode
  useEffect(() => {
    const sink = canPickOutput() ? sinkFor(mode) : null;
    const earDevice = mode === "earpiece" && sink && sink !== "default";
    for (const el of getElements()) {
      if (!el) continue;
      el.muted = false;
      // On a real earpiece/headset use full volume; without one, "earpiece" means ear-level volume
      el.volume = mode === "speaker" || earDevice ? 1 : 0.35;
      const s = el as SinkElement;
      if (sink && s.setSinkId) void s.setSinkId(sink).catch(() => {});
    }
  });

  const refreshOutputs = useCallback(async () => {
    if (!canPickOutput() || !navigator.mediaDevices?.enumerateDevices) return;
    setOutputs((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput" && d.deviceId));
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void refreshOutputs(), 0);
    navigator.mediaDevices?.addEventListener?.("devicechange", refreshOutputs);
    return () => {
      clearTimeout(first);
      navigator.mediaDevices?.removeEventListener?.("devicechange", refreshOutputs);
    };
  }, [refreshOutputs]);

  return {
    mode,
    /** Call start: video → loudspeaker, voice → earpiece */
    startFor: useCallback((kind: "audio" | "video") => setMode(kind === "video" ? "speaker" : "earpiece"), []),
    toggle: () => setMode((m) => (m === "speaker" ? "earpiece" : "speaker")),
  };
}

/** Round call button: loudspeaker ⇄ earpiece. */
export function SpeakerButton({ audio, size = "lg" }: { audio: ReturnType<typeof useCallAudio>; size?: "lg" | "sm" }) {
  const big = size === "lg";
  const loud = audio.mode === "speaker";
  return (
    <button
      onClick={audio.toggle}
      className={cn(
        "grid place-items-center rounded-full backdrop-blur transition-colors",
        big ? "size-14" : "size-9",
        loud ? "bg-white text-black" : "bg-white/15 hover:bg-white/25",
      )}
      aria-label={loud ? "Loudspeaker on — tap for earpiece" : "Earpiece — tap for loudspeaker"}
      title={loud ? "Loudspeaker (tap for earpiece)" : "Earpiece (tap for loudspeaker)"}
    >
      {loud ? <Volume2 className={big ? "size-6" : "size-4"} /> : <Ear className={big ? "size-6" : "size-4"} />}
    </button>
  );
}
