"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Maximize2, Mic, MicOff, Minimize2, MonitorOff, MonitorUp, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/common/bits";
import { get } from "@/lib/api";
import { getChatPrefs, startRingVibration } from "@/lib/chat-prefs";
import { getSocket } from "@/lib/socket";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { canShareScreen, SpeakerButton, useCallAudio } from "./call-controls";

type Kind = "audio" | "video";
type Phase = "idle" | "outgoing" | "incoming" | "connecting" | "active" | "ended";
interface Peer { id: string; displayName: string; avatarUrl: string | null; username?: string }
interface CallInfo { callId: string | null; conversationId: string; peer: Peer; kind: Kind; direction: "out" | "in" }

interface Ctx {
  startCall: (conversationId: string, peer: Peer, kind: Kind) => void;
  busy: boolean;
}
const CallCtx = createContext<Ctx>({ startCall: () => {}, busy: false });
export const useCall = () => useContext(CallCtx);

// ── tones (generated, no audio files) ─────────────────────────────
// Only ONE ring/ringback can sound at a time across the whole app (1:1 + group calls). Starting a tone stops any
// other, and every tone stops by itself after 60 s — so a lost stop() can never leave a phone ringing mid-call.
let stopCurrentTone: (() => void) | null = null;
let ringbackLoud = false;
let setRingbackGain: ((loud: boolean) => void) | null = null;
const ringbackLevel = (loud: boolean) => (loud ? 1 : 0.3);
/** The call's earpiece / loudspeaker mode — the outgoing ringback follows it. */
export function setToneLoud(loud: boolean) {
  ringbackLoud = loud;
  setRingbackGain?.(loud);
}

export function tone(pattern: "ring" | "ringback") {
  stopCurrentTone?.();
  // Incoming ring follows Settings → Notifications (ringtone / vibration); the outgoing ringback always plays
  const { callSound, callVibrate } = pattern === "ring" ? getChatPrefs() : { callSound: true, callVibrate: false };
  const stopBuzz = callVibrate ? startRingVibration() : () => {};
  if (!callSound) {
    let done = false;
    const stopSilent = () => { if (done) return; done = true; clearTimeout(silentMax); stopBuzz(); if (stopCurrentTone === stopSilent) stopCurrentTone = null; };
    const silentMax = setTimeout(stopSilent, 60_000);
    stopCurrentTone = stopSilent;
    return stopSilent;
  }
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return stopBuzz;
  const ctx = new Ctx();
  let stopped = false;
  // Outgoing "ringing…" is at ear level (earpiece mode) until the loudspeaker is turned on
  const out = ctx.createGain();
  out.gain.value = pattern === "ringback" ? ringbackLevel(ringbackLoud) : 1;
  out.connect(ctx.destination);
  if (pattern === "ringback") setRingbackGain = (loud) => { out.gain.value = ringbackLevel(loud); };
  const beep = (freqs: number[], ms: number) => {
    const gain = ctx.createGain();
    gain.gain.value = 0.06;
    gain.connect(out);
    const oscs = freqs.map((f) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain); o.start(); return o; });
    setTimeout(() => oscs.forEach((o) => o.stop()), ms);
  };
  const cycle = () => {
    if (stopped) return;
    if (pattern === "ring") { beep([523, 659], 350); setTimeout(() => !stopped && beep([523, 659], 350), 500); }
    else beep([440, 480], 1500);
  };
  cycle();
  const t = setInterval(cycle, pattern === "ring" ? 2200 : 4000);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(t);
    clearTimeout(maxTimer);
    stopBuzz();
    if (pattern === "ringback") setRingbackGain = null;
    ctx.close().catch(() => {});
    if (stopCurrentTone === stop) stopCurrentTone = null;
  };
  const maxTimer = setTimeout(stop, 60_000);
  stopCurrentTone = stop;
  return stop;
}

/** Stop whatever ring is playing (used when a call connects). */
export function stopAllTones() {
  stopCurrentTone?.();
}

const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [phase, setPhaseState] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const setPhase = useCallback((p: Phase) => { phaseRef.current = p; setPhaseState(p); }, []);
  const [call, setCall] = useState<CallInfo | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [remoteVideo, setRemoteVideo] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [endText, setEndText] = useState("");
  const [minimized, setMinimized] = useState(false); // small floating window so the rest of the site stays usable
  const [sharing, setSharing] = useState(false);      // I'm sharing my screen
  const [remoteScreen, setRemoteScreen] = useState(false); // they're sharing theirs (show it whole, not cropped)

  const pc = useRef<RTCPeerConnection | null>(null);
  const local = useRef<MediaStream | null>(null);
  const remote = useRef<MediaStream | null>(null);
  const localEl = useRef<HTMLVideoElement>(null);
  const remoteEl = useRef<HTMLVideoElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const stopTone = useRef<() => void>(() => {});
  const callRef = useRef<CallInfo | null>(null);
  const startedAt = useRef(0);
  const screenTrack = useRef<MediaStreamTrack | null>(null);
  const screenStream = useRef<MediaStream | null>(null);
  const callBox = useRef<HTMLDivElement>(null); // the call screen — my preview can be dragged anywhere inside it
  const audio = useCallAudio(useCallback(() => [remoteAudio.current], []));
  useEffect(() => setToneLoud(audio.mode === "speaker"), [audio.mode]);
  // Single source of truth for the active call (state for rendering, ref for event handlers)
  const updateCall = useCallback((next: CallInfo | null) => {
    callRef.current = next;
    setCall(next);
  }, []);

  const attach = useCallback(() => {
    const preview = screenStream.current ?? local.current;
    if (localEl.current && preview && localEl.current.srcObject !== preview) localEl.current.srcObject = preview;
    if (remoteEl.current && remote.current) remoteEl.current.srcObject = remote.current;
    if (remoteAudio.current && remote.current) remoteAudio.current.srcObject = remote.current;
  }, []);

  const cleanup = useCallback(() => {
    stopTone.current();
    pc.current?.close();
    pc.current = null;
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    remote.current = null;
    pendingIce.current = [];
    screenTrack.current?.stop();
    screenTrack.current = null;
    screenStream.current = null;
    setMuted(false);
    setCameraOn(false);
    setRemoteVideo(false);
    setSharing(false);
    setRemoteScreen(false);
    setMinimized(false);
  }, []);

  const finish = useCallback((text: string) => {
    cleanup();
    setEndText(text);
    setPhase("ended");
    setTimeout(() => { setPhase("idle"); updateCall(null); setElapsed(0); }, 1600);
  }, [cleanup, updateCall, setPhase]);

  const signal = (data: unknown) => {
    const c = callRef.current;
    if (c?.callId) getSocket().emit("call:signal", { callId: c.callId, data });
  };

  const getMedia = async (kind: Kind) => {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: kind === "video" ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
    });
    local.current = s;
    setCameraOn(kind === "video");
    attach();
    return s;
  };

  const createPc = async () => {
    const { iceServers } = await get<{ iceServers: RTCIceServer[] }>("/calls/config").catch(() => ({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] }));
    const conn = new RTCPeerConnection({ iceServers });
    pc.current = conn;
    remote.current = new MediaStream();
    local.current?.getTracks().forEach((t) => conn.addTrack(t, local.current!));
    conn.onicecandidate = (e) => e.candidate && signal({ type: "ice", candidate: e.candidate.toJSON() });
    conn.ontrack = (e) => {
      remote.current!.addTrack(e.track);
      if (e.track.kind === "video") setRemoteVideo(true);
      e.track.onended = () => e.track.kind === "video" && setRemoteVideo(false);
      attach();
    };
    conn.onconnectionstatechange = () => {
      if (conn.connectionState === "connected") {
        stopTone.current();
        stopAllTones();
        if (!startedAt.current) startedAt.current = Date.now();
        setPhase("active");
      }
      if (conn.connectionState === "failed") {
        toast.error("Call connection failed. You may need a TURN server on this network.");
        const c = callRef.current;
        if (c?.callId) getSocket().emit("call:end", { callId: c.callId });
      }
    };
    return conn;
  };

  const flushIce = async () => {
    for (const c of pendingIce.current) await pc.current?.addIceCandidate(c).catch(() => {});
    pendingIce.current = [];
  };

  // ── outgoing ──
  const startCall = useCallback(async (conversationId: string, peer: Peer, kind: Kind) => {
    if (callRef.current) return toast.info("You're already in a call");
    if (!navigator.mediaDevices?.getUserMedia) return toast.error("Calls aren't supported in this browser");
    const attempt: CallInfo = { callId: null, conversationId, peer, kind, direction: "out" };
    // Hung up while we were still getting the mic / waiting for the server → this attempt is over
    const cancelled = () => callRef.current !== attempt || phaseRef.current !== "outgoing";
    try {
      updateCall(attempt);
      audio.startFor(kind);
      setPhase("outgoing");
      startedAt.current = 0;
      const media = await getMedia(kind);
      if (cancelled()) {
        media.getTracks().forEach((t) => t.stop());
        if (local.current === media) { local.current = null; setCameraOn(false); }
        return;
      }
      const r = await new Promise<{ callId?: string; error?: string }>((res) => getSocket().emit("call:invite", { conversationId, kind }, res));
      if (cancelled()) { if (r.callId) getSocket().emit("call:end", { callId: r.callId }); return; }
      if (r.error || !r.callId) { finish(r.error ?? "Call failed"); return; }
      updateCall({ ...attempt, callId: r.callId });
      stopTone.current = tone("ringback");
    } catch (e) {
      if (!cancelled()) finish(e instanceof Error && e.name === "NotAllowedError" ? "Microphone/camera permission denied" : "Couldn't start the call");
    }
  }, [finish, updateCall]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── incoming ──
  const accept = async () => {
    const c = callRef.current;
    if (!c?.callId) return;
    stopTone.current();
    try {
      setPhase("connecting");
      await getMedia(c.kind);
      await createPc();
      getSocket().emit("call:accept", { callId: c.callId });
    } catch (e) {
      getSocket().emit("call:reject", { callId: c.callId });
      finish(e instanceof Error && e.name === "NotAllowedError" ? "Microphone/camera permission denied" : "Couldn't join the call");
    }
  };
  const decline = () => {
    const c = callRef.current;
    if (c?.callId) getSocket().emit("call:reject", { callId: c.callId });
    finish("Call declined");
  };
  // The red button always works right away: tell the server, but don't wait for its answer (the connection may be
  // reconnecting, or the server may have restarted and forgotten the call) — end it here too.
  const hangUp = () => {
    const c = callRef.current;
    if (!c || phaseRef.current === "ended" || phaseRef.current === "idle") return;
    if (c.callId) getSocket().emit("call:end", { callId: c.callId });
    finish(phaseRef.current === "active" ? `Call ended · ${fmt(Math.floor((Date.now() - startedAt.current) / 1000))}` : "Call cancelled");
  };

  // ── in-call controls ──
  const toggleMute = () => {
    const next = !muted;
    local.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  };
  const toggleCamera = async () => {
    if (screenTrack.current) return toast.info("Stop sharing your screen to turn the camera on");
    const conn = pc.current;
    const existing = local.current?.getVideoTracks()[0];
    if (existing) {
      // Camera off: stop the track entirely (the light turns off)
      existing.stop();
      local.current!.removeTrack(existing);
      const sender = conn?.getSenders().find((s) => s.track === existing || s.track?.kind === "video");
      if (sender) await sender.replaceTrack(null);
      setCameraOn(false);
      signal({ type: "camera", on: false });
      return;
    }
    try {
      const v = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
      const track = v.getVideoTracks()[0];
      local.current?.addTrack(track);
      attach();
      setCameraOn(true);
      const sender = conn?.getSenders().find((s) => s.track === null || s.track?.kind === "video");
      if (sender) await sender.replaceTrack(track);
      else if (conn) {
        // Upgrading a voice call to video → renegotiate
        conn.addTrack(track, local.current!);
        const offer = await conn.createOffer();
        await conn.setLocalDescription(offer);
        signal({ type: "offer", sdp: offer });
      }
      signal({ type: "camera", on: true });
    } catch {
      toast.error("Couldn't turn on the camera");
    }
  };

  // ── screen share (desktop browsers) ──
  const renegotiate = async () => {
    const conn = pc.current;
    if (!conn) return;
    const offer = await conn.createOffer();
    await conn.setLocalDescription(offer);
    signal({ type: "offer", sdp: offer });
  };
  const videoTransceiver = (conn: RTCPeerConnection) =>
    conn.getTransceivers().find((t) => t.receiver.track?.kind === "video" && t.currentDirection !== "stopped");

  const stopShare = async () => {
    const t = screenTrack.current;
    if (!t) return;
    screenTrack.current = null;
    screenStream.current = null;
    t.onended = null;
    t.stop();
    const conn = pc.current;
    const cam = local.current?.getVideoTracks()[0] ?? null; // back to the camera if it was on
    const tr = conn ? videoTransceiver(conn) : undefined;
    if (tr) await tr.sender.replaceTrack(cam).catch(() => {});
    setSharing(false);
    attach();
    signal({ type: "screen", on: false });
    signal({ type: "camera", on: !!cam });
  };

  const startShare = async () => {
    const conn = pc.current;
    if (!conn || !canShareScreen()) return;
    let display: MediaStream;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
    } catch {
      return; // picker cancelled
    }
    const track = display.getVideoTracks()[0];
    if (!track) return;
    track.contentHint = "detail"; // keep text sharp
    screenTrack.current = track;
    screenStream.current = new MediaStream([track]);
    track.onended = () => void stopShare(); // "Stop sharing" in the browser bar
    try {
      const tr = videoTransceiver(conn);
      if (tr) {
        await tr.sender.replaceTrack(track);
        if (tr.direction === "recvonly" || tr.direction === "inactive") { tr.direction = "sendrecv"; await renegotiate(); }
      } else {
        conn.addTrack(track, screenStream.current); // voice call: add a video lane once
        await renegotiate();
      }
      setSharing(true);
      attach();
      signal({ type: "screen", on: true });
    } catch {
      toast.error("Couldn't share your screen");
      void stopShare();
    }
  };

  // ── socket events ──
  useEffect(() => {
    if (!user) return;
    const s = getSocket();
    const onIncoming = (p: { callId: string; conversationId: string; kind: Kind; from: Peer }) => {
      if (callRef.current) return; // server handles busy for the caller
      startedAt.current = 0;
      updateCall({ callId: p.callId, conversationId: p.conversationId, peer: p.from, kind: p.kind, direction: "in" });
      audio.startFor(p.kind);
      setPhase("incoming");
      stopTone.current = tone("ring");
    };
    const onAccepted = async ({ callId }: { callId: string }) => {
      if (callRef.current?.callId !== callId) return;
      stopTone.current();
      setPhase("connecting");
      const conn = await createPc();
      const offer = await conn.createOffer();
      await conn.setLocalDescription(offer);
      signal({ type: "offer", sdp: offer });
    };
    const onSignal = async ({ callId, data }: { callId: string; data: { type: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit; on?: boolean } }) => {
      if (callRef.current?.callId !== callId) return;
      const conn = pc.current;
      if (data.type === "camera") { setRemoteVideo(!!data.on); return; }
      if (data.type === "screen") { setRemoteScreen(!!data.on); if (data.on) setRemoteVideo(true); return; }
      if (!conn) return;
      if (data.type === "offer" && data.sdp) {
        await conn.setRemoteDescription(data.sdp);
        await flushIce();
        const answer = await conn.createAnswer();
        await conn.setLocalDescription(answer);
        signal({ type: "answer", sdp: answer });
      } else if (data.type === "answer" && data.sdp) {
        await conn.setRemoteDescription(data.sdp);
        await flushIce();
      } else if (data.type === "ice" && data.candidate) {
        if (conn.remoteDescription) await conn.addIceCandidate(data.candidate).catch(() => {});
        else pendingIce.current.push(data.candidate);
      }
    };
    const onEnded = ({ callId, reason, duration }: { callId: string; reason: string; duration: number }) => {
      if (callRef.current?.callId !== callId || phaseRef.current === "ended") return; // already ended here (hung up)
      const out = callRef.current.direction === "out";
      finish(
        reason === "ended" ? `Call ended · ${fmt(duration)}`
        : reason === "declined" ? (out ? "Call declined" : "Call ended")
        : reason === "busy" ? "User is busy"
        : out ? "No answer" : "Missed call",
      );
    };
    const onHandled = ({ callId, by }: { callId: string; by: string }) => {
      // Answered on another of my tabs/devices → stop ringing here
      if (callRef.current?.callId === callId && by !== s.id && phase === "incoming") { cleanup(); setPhase("idle"); updateCall(null); }
    };
    s.on("call:incoming", onIncoming);
    s.on("call:accepted", onAccepted);
    s.on("call:signal", onSignal);
    s.on("call:ended", onEnded);
    s.on("call:handled", onHandled);
    return () => {
      s.off("call:incoming", onIncoming);
      s.off("call:accepted", onAccepted);
      s.off("call:signal", onSignal);
      s.off("call:ended", onEnded);
      s.off("call:handled", onHandled);
    };
  }, [user, finish, cleanup, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ringing out but the server never says how it ended (e.g. it restarted) → stop after a minute
  useEffect(() => {
    if (phase !== "outgoing") return;
    const t = setTimeout(() => {
      if (phaseRef.current !== "outgoing") return;
      const c = callRef.current;
      if (c?.callId) getSocket().emit("call:end", { callId: c.callId });
      finish("No answer");
    }, 60_000);
    return () => clearTimeout(t);
  }, [phase, finish]);

  // Stuck on "Connecting…"? Usually a network that blocks direct connections and no TURN relay got through.
  useEffect(() => {
    if (phase !== "connecting") return;
    const t = setTimeout(() => {
      toast.error("Couldn't connect the call", { description: "One of you may be on a network that blocks calls. Try Wi-Fi or mobile data, then call again." });
      const c = callRef.current;
      if (c?.callId) getSocket().emit("call:end", { callId: c.callId });
      else finish("Couldn't connect");
    }, 30_000);
    return () => clearTimeout(t);
  }, [phase, finish]);

  // Call timer
  useEffect(() => {
    if (phase !== "active") return;
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 500);
    return () => clearInterval(t);
  }, [phase]);

  // Re-attach streams when the overlay re-renders video elements
  useEffect(attach, [attach, phase, cameraOn, remoteVideo, minimized, sharing]);

  // Hang up if the tab closes mid-call
  useEffect(() => {
    const bye = () => { const c = callRef.current; if (c?.callId) getSocket().emit("call:end", { callId: c.callId }); };
    window.addEventListener("beforeunload", bye);
    return () => window.removeEventListener("beforeunload", bye);
  }, []);

  const status =
    phase === "outgoing" ? (call?.callId ? "Ringing…" : "Calling…")
    : phase === "incoming" ? `Incoming ${call?.kind === "video" ? "video" : "voice"} call`
    : phase === "connecting" ? "Connecting…"
    : phase === "active" ? fmt(elapsed)
    : endText;
  const showVideo = phase === "active" && remoteVideo;
  const canMinimize = phase === "outgoing" || phase === "connecting" || phase === "active";
  const mini = minimized && canMinimize;
  const showPreview = (cameraOn || sharing) && !mini;

  const roundBtn = (on: boolean) => cn("grid size-14 place-items-center rounded-full backdrop-blur transition-colors disabled:opacity-40", on ? "bg-white text-black" : "bg-white/15 hover:bg-white/25");

  return (
    <CallCtx.Provider value={{ startCall, busy: phase !== "idle" }}>
      {children}
      <audio ref={remoteAudio} autoPlay playsInline className="hidden" />

      {/* Incoming call: a popup at the top, not a full-screen takeover */}
      <AnimatePresence>
        {phase === "incoming" && call && (
          <motion.div
            key="incoming"
            initial={{ opacity: 0, y: -24, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -24, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="fixed top-3 left-1/2 z-[210] w-[min(94vw,420px)] -translate-x-1/2 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#1b1740] to-[#0f1020] p-4 text-white shadow-2xl"
            role="alertdialog"
            aria-label={`Incoming ${call.kind === "video" ? "video" : "voice"} call from ${call.peer.displayName}`}
          >
            <div className="flex items-center gap-3">
              <span className="relative shrink-0">
                <span className="absolute inset-0 animate-ping rounded-full bg-green-400/25" />
                <UserAvatar src={call.peer.avatarUrl} name={call.peer.displayName} className="relative size-12 ring-2 ring-white/15" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{call.peer.displayName}</p>
                <p className="flex items-center gap-1.5 text-sm text-white/70">
                  {call.kind === "video" ? <Video className="size-3.5" /> : <Phone className="size-3.5" />}
                  Incoming {call.kind === "video" ? "video" : "voice"} call…
                </p>
              </div>
              <button onClick={decline} className="grid size-11 shrink-0 place-items-center rounded-full bg-red-500 shadow-lg shadow-red-500/30 transition-transform hover:scale-105" aria-label="Decline" title="Decline">
                <PhoneOff className="size-5" />
              </button>
              <motion.button
                onClick={accept}
                animate={{ scale: [1, 1.08, 1] }}
                transition={{ repeat: Infinity, duration: 1.2 }}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-green-500 shadow-lg shadow-green-500/30"
                aria-label="Accept"
                title="Accept"
              >
                {call.kind === "video" ? <Video className="size-5" /> : <Phone className="size-5" />}
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {phase !== "idle" && phase !== "incoming" && call && (
          <motion.div
            ref={callBox}
            key={mini ? "mini" : "full"}
            drag={mini}
            dragMomentum={false}
            initial={{ opacity: 0, scale: mini ? 0.9 : 1 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className={cn(
              "fixed z-[200] flex flex-col overflow-hidden bg-gradient-to-b from-[#1b1740] via-[#0f1020] to-black text-white",
              mini ? "right-3 bottom-20 h-52 w-72 cursor-grab rounded-2xl shadow-2xl ring-1 ring-white/15 active:cursor-grabbing sm:right-4 sm:bottom-4" : "inset-0",
            )}
            role="dialog"
            aria-label="Call"
          >
            {/* Their video (or shared screen — shown whole, not cropped) */}
            <video ref={remoteEl} autoPlay playsInline muted className={cn("absolute inset-0 size-full bg-black", remoteScreen ? "object-contain" : "object-cover", showVideo ? "opacity-100" : "opacity-0")} />
            {showVideo && <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/60 to-transparent" />}

            {mini ? (
              /* ── Minimized: small floating window ── */
              <>
                <div className="relative z-[5] flex items-start gap-2 p-3">
                  {!showVideo && <UserAvatar src={call.peer.avatarUrl} name={call.peer.displayName} className="size-10 text-sm ring-2 ring-white/10" />}
                  <div className="min-w-0 flex-1 drop-shadow">
                    <p className="truncate text-sm font-semibold">{call.peer.displayName}</p>
                    <p className="text-xs text-white/75 tabular-nums">{status}{sharing ? " · sharing screen" : ""}</p>
                  </div>
                  <button onClick={() => setMinimized(false)} className="grid size-8 shrink-0 place-items-center rounded-full bg-black/40 hover:bg-black/60" aria-label="Open full call screen" title="Full screen">
                    <Maximize2 className="size-4" />
                  </button>
                </div>
                <div className="relative z-[5] mt-auto flex items-center justify-center gap-2 p-3">
                  <button onClick={toggleMute} className={cn("grid size-9 place-items-center rounded-full", muted ? "bg-white text-black" : "bg-white/15 hover:bg-white/25")} aria-label={muted ? "Unmute" : "Mute"}>
                    {muted ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                  </button>
                  <SpeakerButton audio={audio} size="sm" />
                  <button onClick={hangUp} className="grid size-10 place-items-center rounded-full bg-red-500 hover:bg-red-600" aria-label="End call">
                    <PhoneOff className="size-5" />
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* My preview (camera, or the screen I'm sharing) */}
                {showPreview && (
                  <motion.video
                    drag={phase === "active"}
                    dragMomentum={false}
                    dragConstraints={callBox}
                    dragElastic={0}
                    style={{ touchAction: "none" }}
                    ref={localEl}
                    autoPlay
                    playsInline
                    muted
                    className={cn(
                      "absolute z-10 rounded-2xl border-2 border-white/20 bg-black shadow-2xl",
                      sharing ? "object-contain" : "object-cover [transform:scaleX(-1)]",
                      phase === "active" ? "top-4 right-4 h-44 w-32 cursor-grab active:cursor-grabbing sm:h-56 sm:w-40" : "inset-0 size-full rounded-none border-0 opacity-40",
                    )}
                  />
                )}

                {/* Minimize */}
                {canMinimize && (
                  <button onClick={() => setMinimized(true)} className="absolute top-4 left-4 z-20 grid size-10 place-items-center rounded-full bg-white/15 backdrop-blur hover:bg-white/25" aria-label="Minimize call" title="Minimize — keep using the site">
                    <Minimize2 className="size-5" />
                  </button>
                )}

                {/* Header / avatar */}
                <div className={cn("relative z-[5] flex flex-col items-center text-center", showVideo ? "pt-6" : "flex-1 justify-center")}>
                  {!showVideo && (
                    <div className="relative mb-6">
                      {phase === "outgoing" && (
                        <>
                          <span className="absolute inset-0 animate-ping rounded-full bg-white/10" />
                          <span className="absolute -inset-4 animate-pulse rounded-full bg-white/5" />
                        </>
                      )}
                      <UserAvatar src={call.peer.avatarUrl} name={call.peer.displayName} className="relative size-32 text-3xl ring-4 ring-white/10 sm:size-40" />
                    </div>
                  )}
                  <h2 className="text-2xl font-bold drop-shadow sm:text-3xl">{call.peer.displayName}</h2>
                  <p className={cn("mt-1 text-sm text-white/75 tabular-nums drop-shadow", phase === "ended" && "text-base text-white")}>{status}</p>
                  {phase === "active" && (muted || sharing || remoteScreen) && (
                    <p className="mt-1 text-xs text-white/60">
                      {[muted && "You're muted", sharing && "You're sharing your screen", remoteScreen && `${call.peer.displayName.split(" ")[0]} is sharing their screen`].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>

                {/* Controls */}
                <div className={cn("relative z-[5] flex flex-wrap items-center justify-center gap-4 px-6 pb-10 sm:gap-6", showVideo && "mt-auto")}>
                  {phase !== "ended" ? (
                    <>
                      <button onClick={toggleMute} className={roundBtn(muted)} aria-label={muted ? "Unmute" : "Mute"} title={muted ? "Unmute" : "Mute"}>
                        {muted ? <MicOff className="size-6" /> : <Mic className="size-6" />}
                      </button>
                      <SpeakerButton audio={audio} />
                      <button
                        onClick={toggleCamera}
                        disabled={(phase !== "active" && phase !== "outgoing") || sharing}
                        className={roundBtn(cameraOn)}
                        aria-label={cameraOn ? "Turn camera off" : "Turn camera on"}
                        title={cameraOn ? "Camera off" : "Camera on"}
                      >
                        {cameraOn ? <Video className="size-6" /> : <VideoOff className="size-6" />}
                      </button>
                      {canShareScreen() && (
                        <button
                          onClick={() => (sharing ? void stopShare() : void startShare())}
                          disabled={phase !== "active"}
                          className={roundBtn(sharing)}
                          aria-label={sharing ? "Stop sharing screen" : "Share screen"}
                          title={sharing ? "Stop sharing" : "Share screen"}
                        >
                          {sharing ? <MonitorOff className="size-6" /> : <MonitorUp className="size-6" />}
                        </button>
                      )}
                      <button onClick={hangUp} className="grid size-16 place-items-center rounded-full bg-red-500 shadow-lg shadow-red-500/30 transition-transform hover:scale-105" aria-label="End call">
                        <PhoneOff className="size-7" />
                      </button>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </CallCtx.Provider>
  );
}
