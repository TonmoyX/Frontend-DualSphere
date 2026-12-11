"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Check, Copy, ImagePlus, Lock, Menu, Mic, Pencil, RefreshCw, Square, SquarePen, Wrench, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Spinner } from "@/components/common/bits";
import { getAiChat, getAiStatus, isAiMaintenance, sendAiMessage, transcribeVoice, type AiChat, type AiImage, type AiMessage, type AiStatus, type SendInput } from "@/lib/ai";
import { errorMessage } from "@/lib/api";
import { uploadMedia } from "@/lib/upload";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { AiMark } from "./ai-mark";
import { useAiShell } from "./ai-shell";
import { Markdown } from "./markdown";

type Attachment = { key: string; file: File; preview: string; mediaId?: string; progress: number; error?: string };
type ChatData = { chat: AiChat; messages: AiMessage[] };
const TMP_USER = "tmp-user";
const TMP_REPLY = "tmp-reply";
const MAX_RECORD_SEC = 120;

export function AiChatScreen({ chatId: initialId }: { chatId: string | null }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { openList, newChat } = useAiShell();
  const [chatId, setChatId] = useState(initialId);
  // While under maintenance the status is checked again when the provider is due back, so the box returns by itself
  const status = useQuery({
    queryKey: ["ai-status"],
    queryFn: getAiStatus,
    refetchInterval: (q) => (q.state.data?.maintenance ? Math.min(Math.max(q.state.data.retryIn ?? 30, 15), 60) * 1000 : false),
  });
  const loaded = useQuery({ queryKey: ["ai-chat", initialId], queryFn: () => getAiChat(initialId!), enabled: !!initialId, retry: false });
  // While you're sending, the screen shows its own copy; otherwise the saved chat
  const [local, setLocal] = useState<AiMessage[] | null>(null);
  const saved = loaded.data?.messages;
  const messages = useMemo(() => local ?? saved ?? [], [local, saved]);
  const title = (chatId && qc.getQueryData<ChatData>(["ai-chat", chatId])?.chat.title) || loaded.data?.chat.title;
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A message that couldn't be saved goes back into the box (the box remounts with it)
  const [draft, setDraft] = useState({ text: "", n: 0 });
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  // ── scrolling: stay pinned to the bottom while the reply streams, unless you scrolled up ──
  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const onScroll = () => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  const toBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);
  useLayoutEffect(() => { if (atBottom) toBottom(); }, [messages, atBottom, toBottom]);

  const setStatus = (remaining: number | null) => {
    if (remaining !== null) qc.setQueryData<AiStatus>(["ai-status"], (s) => (s ? { ...s, remaining } : s));
  };

  /** Shows `base` + your message (if any) + an empty reply, then streams the answer into it. */
  const run = async (input: SendInput, base: AiMessage[], mine: AiMessage | null) => {
    if (busy) return;
    setError(null);
    setEditing(null);
    const reply: AiMessage = { id: TMP_REPLY, role: "assistant", content: "", images: [], createdAt: new Date().toISOString() };
    setLocal([...base, ...(mine ? [mine] : []), reply]);
    setAtBottom(true);
    setBusy(true);
    const ctrl = new AbortController();
    stop.current = ctrl;
    let id = chatId;
    let saved = input.mode !== "send";
    try {
      const res = await sendAiMessage(input, {
        onStart: ({ chat, userMessage }) => {
          saved = true;
          if (!id) {
            id = chat.id;
            setChatId(chat.id);
            window.history.replaceState(null, "", `/ai/${chat.id}`); // the address follows without reloading the screen
          }
          if (userMessage) setLocal((cur) => cur?.map((m) => (m.id === TMP_USER ? { ...m, id: userMessage.id, images: userMessage.images } : m)) ?? cur);
          qc.setQueryData<ChatData>(["ai-chat", chat.id], (d) => d ?? { chat, messages: [] });
        },
        onStatus: (st) => setLooking(st === "looking"),
        onPiece: (piece) => {
          setLooking(false);
          setLocal((cur) => cur?.map((m) => (m.id === TMP_REPLY ? { ...m, content: m.content + piece } : m)) ?? cur);
        },
      }, ctrl.signal);
      setStatus(res.remaining);
      setLocal((cur) => cur?.map((m) => (m.id === TMP_REPLY && res.assistantMessage ? { ...m, id: res.assistantMessage.id } : m)) ?? cur);
      if (res.title && id) qc.setQueryData<ChatData>(["ai-chat", id], (d) => (d ? { ...d, chat: { ...d.chat, title: res.title! } } : d));
    } catch (e) {
      if (!ctrl.signal.aborted && !saved && mine) setDraft((d) => ({ text: mine.content, n: d.n + 1 })); // nothing was saved → back in the box
      if (ctrl.signal.aborted) { /* stopped by you */ }
      else if (isAiMaintenance(e)) qc.setQueryData<AiStatus>(["ai-status"], (st) => (st ? { ...st, maintenance: true, retryIn: st.retryIn || 30 } : st));
      else setError(errorMessage(e));
    } finally {
      // An empty reply (failed / stopped before any text) is dropped; the rest is now the saved chat
      setLocal((cur) => {
        const next = (cur ?? []).filter((m) => !(m.id === TMP_REPLY && !m.content) && !(m.id === TMP_USER && !saved && !ctrl.signal.aborted));
        if (id) qc.setQueryData<ChatData>(["ai-chat", id], (d) => (d ? { ...d, messages: next } : d));
        return next;
      });
      setBusy(false);
      setLooking(false);
      stop.current = null;
      void qc.invalidateQueries({ queryKey: ["ai-chats"] });
      void qc.invalidateQueries({ queryKey: ["ai-status"] });
    }
  };

  const send = (content: string, images: { id: string; preview: string }[]) => {
    const mine: AiMessage = { id: TMP_USER, role: "user", content, images: images.map((i) => ({ id: i.id, url: i.preview })), createdAt: new Date().toISOString() };
    void run({ mode: "send", chatId: chatId ?? undefined, content, images: images.map((i) => i.id) }, messages, mine);
  };
  const saveEdit = (m: AiMessage, text: string) => {
    const at = messages.findIndex((x) => x.id === m.id);
    if (at < 0 || !chatId || !text.trim()) return;
    void run({ mode: "edit", chatId, messageId: m.id, content: text.trim() }, messages.slice(0, at), { ...m, content: text.trim() });
  };
  const regenerate = () => {
    if (!chatId) return;
    const base = [...messages];
    while (base.length && base[base.length - 1].role === "assistant") base.pop();
    void run({ mode: "regenerate", chatId }, base, null);
  };

  const off = status.data ? !status.data.enabled : false;
  const out = status.data?.remaining === 0;
  const resting = !off && !!status.data?.maintenance;
  const unanswered = !busy && !!chatId && messages[messages.length - 1]?.role === "user";
  const lastReply = [...messages].reverse().find((m) => m.role === "assistant");

  return (
    <>
      {/* top bar */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2 md:px-4">
        <button type="button" onClick={openList} className="rounded-lg p-2 hover:bg-accent md:hidden" aria-label="Your chats"><Menu className="size-5" /></button>
        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold">{chatId ? title ?? "Chat" : "New chat"}</p>
        <button type="button" onClick={newChat} className="rounded-lg p-2 hover:bg-accent" aria-label="New chat" title="New chat"><SquarePen className="size-5" /></button>
      </header>

      <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
        {initialId && loaded.isLoading ? (
          <div className="grid h-full place-items-center"><Spinner className="size-6 text-muted-foreground" /></div>
        ) : initialId && loaded.isError && !local ? (
          <div className="grid h-full place-items-center px-6 text-center">
            <div>
              <p className="font-semibold">This chat isn&apos;t available</p>
              <p className="mt-1 text-sm text-muted-foreground">It may have been deleted.</p>
              <button type="button" onClick={newChat} className="mt-4 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Start a new chat</button>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <Welcome name={user?.displayName.split(" ")[0] ?? ""} />
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
            {messages.map((m) => (
              m.role === "user" ? (
                <UserMessage
                  key={m.id}
                  m={m}
                  editing={editing?.id === m.id ? editing.text : null}
                  canEdit={!busy && !m.id.startsWith("tmp")}
                  onEdit={(text) => setEditing({ id: m.id, text })}
                  onCancel={() => setEditing(null)}
                  onSave={(text) => saveEdit(m, text)}
                />
              ) : (
                <AssistantMessage
                  key={m.id}
                  m={m}
                  streaming={busy && m.id === TMP_REPLY}
                  looking={looking && m.id === TMP_REPLY}
                  canRegenerate={!busy && !out && m.id === lastReply?.id}
                  onRegenerate={regenerate}
                />
              )
            ))}
            {error ? (
              <div className="flex items-center justify-center gap-3 text-sm text-destructive">
                <span>{error}</span>
                {unanswered && !resting && (
                  <button type="button" onClick={regenerate} className="rounded-full border border-destructive/40 px-3 py-1 font-medium hover:bg-destructive/10">Try again</button>
                )}
              </div>
            ) : unanswered && !resting && !out && !off ? (
              <div className="flex justify-center">
                <button type="button" onClick={regenerate} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium hover:bg-accent">
                  <RefreshCw className="size-3.5" /> Get answer
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="relative shrink-0 px-3 pb-3 pt-1 md:px-4">
        {!atBottom && messages.length > 0 && (
          <button type="button" onClick={() => { setAtBottom(true); toBottom(true); }} className="absolute -top-11 left-1/2 grid size-9 -translate-x-1/2 place-items-center rounded-full border bg-background shadow-md hover:bg-accent" aria-label="Scroll to the newest message">
            <ArrowDown className="size-4" />
          </button>
        )}
        <div className="mx-auto w-full max-w-3xl">
          {off ? (
            <p className="py-3 text-center text-sm text-muted-foreground">The AI assistant isn&apos;t available right now.</p>
          ) : resting ? (
            <MaintenanceNotice />
          ) : out ? (
            <p className="py-3 text-center text-sm text-muted-foreground">You&apos;ve used today&apos;s {status.data?.perDay} AI requests — come back tomorrow.</p>
          ) : (
            <Composer key={draft.n} initialText={draft.text} status={status.data} busy={busy} onSend={send} onStop={() => stop.current?.abort()} />
          )}
          <p className="mt-2 text-center text-[11px] text-muted-foreground">DualSphere AI can make mistakes. Check important info.</p>
        </div>
      </div>
    </>
  );
}

function Welcome({ name }: { name: string }) {
  return (
    <div className="grid h-full place-items-center px-6">
      <div className="max-w-md text-center">
        <AiMark className="mx-auto size-14 text-lg" />
        <p className="mt-4 text-2xl font-bold">Hi {name} 👋</p>
        <p className="mt-1 text-lg text-muted-foreground">What can I help with?</p>
        <p className="mx-auto mt-5 flex max-w-sm items-start gap-2 text-left text-xs leading-relaxed text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Only what you type (and pictures you add) goes to the AI service — never your name or account. The AI can&apos;t see
            anyone&apos;s posts or who wrote an anonymous post. Your chats are saved privately to your account so only you can see
            them, and deleting a chat removes it for good.
          </span>
        </p>
      </div>
    </div>
  );
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}
      className="rounded-md p-1.5 hover:bg-accent hover:text-foreground"
      aria-label={label}
      title={label}
    >
      {done ? <Check className="size-4" /> : <Copy className="size-4" />}
    </button>
  );
}

function Pictures({ images }: { images: AiImage[] }) {
  if (!images.length) return null;
  return (
    <div className={cn("grid gap-1.5", images.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
      {images.map((img) => (
        <a key={img.id} href={img.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border bg-muted">
          {/* eslint-disable-next-line @next/next/no-img-element -- user pictures from our storage */}
          <img src={img.url} alt="Attached picture" className={cn("w-full object-cover", images.length > 1 ? "aspect-square" : "max-h-72")} />
        </a>
      ))}
    </div>
  );
}

function UserMessage({ m, editing, canEdit, onEdit, onCancel, onSave }: {
  m: AiMessage; editing: string | null; canEdit: boolean; onEdit: (text: string) => void; onCancel: () => void; onSave: (text: string) => void;
}) {
  const [draft, setDraft] = useState(m.content);
  if (editing !== null) {
    return (
      <div className="ml-auto w-full max-w-[85%] rounded-2xl bg-muted p-3">
        <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value.slice(0, 4000))} rows={3} className="w-full resize-none bg-transparent text-[15px] outline-none field-sizing-content" aria-label="Edit your message" />
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-full px-3 py-1.5 text-sm font-medium hover:bg-background">Cancel</button>
          <button type="button" onClick={() => onSave(draft)} disabled={!draft.trim()} className="rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">Send</button>
        </div>
      </div>
    );
  }
  return (
    <div className="group flex flex-col items-end gap-1">
      <div className="max-w-[85%] space-y-2">
        <Pictures images={m.images} />
        {m.content && <div className="whitespace-pre-wrap break-words rounded-3xl bg-muted px-4 py-2.5 text-[15px] leading-relaxed">{m.content}</div>}
      </div>
      <div className="flex gap-0.5 text-muted-foreground opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100">
        {m.content && <CopyButton text={m.content} />}
        {canEdit && m.content && (
          <button type="button" onClick={() => { setDraft(m.content); onEdit(m.content); }} className="rounded-md p-1.5 hover:bg-accent hover:text-foreground" aria-label="Edit message" title="Edit">
            <Pencil className="size-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function AssistantMessage({ m, streaming, looking, canRegenerate, onRegenerate }: { m: AiMessage; streaming: boolean; looking: boolean; canRegenerate: boolean; onRegenerate: () => void }) {
  return (
    <div className="group flex gap-3">
      <AiMark className="mt-0.5 size-7 text-[10px]" />
      <div className="min-w-0 flex-1">
        {m.content ? <Markdown text={m.content} /> : looking ? <p className="animate-pulse py-1 text-sm text-muted-foreground">Looking at your picture…</p> : streaming ? <TypingDots /> : null}
        {streaming && m.content && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-foreground/70 align-middle" />}
        {!streaming && m.content && (
          <div className="mt-1 flex gap-0.5 text-muted-foreground">
            <CopyButton text={m.content} />
            {canRegenerate && (
              <button type="button" onClick={onRegenerate} className="rounded-md p-1.5 hover:bg-accent hover:text-foreground" aria-label="Regenerate reply" title="Regenerate">
                <RefreshCw className="size-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="inline-flex gap-1 py-2" aria-label="Thinking">
      <span className="size-2 animate-bounce rounded-full bg-muted-foreground" />
      <span className="size-2 animate-bounce rounded-full bg-muted-foreground [animation-delay:120ms]" />
      <span className="size-2 animate-bounce rounded-full bg-muted-foreground [animation-delay:240ms]" />
    </span>
  );
}

// ── Composer: text, pictures (button, paste or drop), voice ──

/** Shown instead of the message box while the AI provider is resting (limit reached / outage). */
function MaintenanceNotice() {
  return (
    <div role="status" className="flex items-start gap-3 rounded-3xl border bg-card px-4 py-3.5 shadow-sm">
      <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400">
        <Wrench className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold">DualSphere AI is under maintenance</p>
        <p className="mt-0.5 text-sm text-muted-foreground">We&apos;re making a few improvements. Your chats are safe — please check back in a little while.</p>
      </div>
    </div>
  );
}

function Composer({ initialText = "", status, busy, onSend, onStop }: {
  initialText?: string; status?: AiStatus; busy: boolean; onSend: (text: string, images: { id: string; preview: string }[]) => void; onStop: () => void;
}) {
  const [text, setText] = useState(initialText);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const maxImages = status?.maxImages ?? 4;
  const imagesOn = status?.images !== false;
  const uploading = files.some((f) => !f.mediaId && !f.error);

  const addFiles = (list: FileList | File[]) => {
    if (!imagesOn) return;
    const pics = [...list].filter((f) => f.type.startsWith("image/"));
    if (!pics.length) return;
    const room = maxImages - files.length;
    if (room <= 0) { toast.error(`Up to ${maxImages} pictures per message`); return; }
    if (pics.length > room) toast.error(`Up to ${maxImages} pictures per message`);
    for (const file of pics.slice(0, room)) {
      const key = `${Date.now()}-${Math.random()}`;
      const preview = URL.createObjectURL(file);
      setFiles((cur) => [...cur, { key, file, preview, progress: 0 }]);
      uploadMedia(file, "ai", (p) => setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, progress: p } : f))))
        .then((m) => setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, mediaId: m.id, progress: 100 } : f))))
        .catch((e) => setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, error: errorMessage(e) } : f))));
    }
  };
  const removeFile = (key: string) => setFiles((cur) => cur.filter((f) => f.key !== key));

  const submit = () => {
    const ready = files.filter((f) => f.mediaId);
    if (busy || uploading || (!text.trim() && !ready.length)) return;
    onSend(text.trim(), ready.map((f) => ({ id: f.mediaId!, preview: f.preview })));
    setText("");
    setFiles([]);
  };

  return (
    <div
      onDragOver={(e) => { if (imagesOn && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
      className={cn("rounded-3xl border bg-card px-3 pb-2 pt-2 shadow-sm transition-colors focus-within:border-primary/50", drag && "border-primary bg-primary/5")}
    >
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 px-1 pb-2 pt-1">
          {files.map((f) => (
            <div key={f.key} className="relative size-16 overflow-hidden rounded-xl border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
              <img src={f.preview} alt="" className={cn("size-full object-cover", !f.mediaId && "opacity-60")} />
              {!f.mediaId && !f.error && <span className="absolute inset-x-1 bottom-1 h-1 overflow-hidden rounded bg-black/30"><span className="block h-full bg-white" style={{ width: `${f.progress}%` }} /></span>}
              {f.error && <span className="absolute inset-0 grid place-items-center bg-destructive/70 px-1 text-center text-[10px] font-semibold text-white" title={f.error}>Failed</span>}
              <button type="button" onClick={() => removeFile(f.key)} className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-black/70 text-white" aria-label="Remove picture"><X className="size-3" /></button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, 4000))}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        rows={1}
        placeholder="Message DualSphere AI"
        aria-label="Message DualSphere AI"
        className="max-h-52 min-h-[28px] w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none field-sizing-content"
      />
      <div className="flex items-center gap-1">
        {imagesOn && (
          <>
            <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
            <button type="button" onClick={() => picker.current?.click()} disabled={files.length >= maxImages} className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40" aria-label="Add pictures" title="Add pictures">
              <ImagePlus className="size-5" />
            </button>
          </>
        )}
        {status?.voice !== false && <VoiceButton onText={(t) => { setText((cur) => (cur ? `${cur.trimEnd()} ${t}` : t)); box.current?.focus(); }} />}
        <div className="flex-1" />
        {busy ? (
          <button type="button" onClick={onStop} className="grid size-9 place-items-center rounded-full bg-foreground text-background" aria-label="Stop" title="Stop">
            <Square className="size-3.5 fill-current" />
          </button>
        ) : (
          <button type="button" onClick={submit} disabled={uploading || (!text.trim() && !files.some((f) => f.mediaId))} className="grid size-9 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40" aria-label="Send" title={uploading ? "Waiting for pictures…" : "Send"}>
            {uploading ? <Spinner className="size-4" /> : <ArrowUp className="size-5" />}
          </button>
        )}
      </div>
    </div>
  );
}

/** Tap to record, tap again to stop — the words land in the message box (nothing is sent until you press Send). */
function VoiceButton({ onText }: { onText: (text: string) => void }) {
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => { rec.current?.stream.getTracks().forEach((t) => t.stop()); if (timer.current) clearInterval(timer.current); }, []);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { toast.error("Voice input isn't supported in this browser"); return; }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      toast.error("Allow microphone access to talk to the AI");
      return;
    }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (timer.current) clearInterval(timer.current);
      const blob = new Blob(chunks, { type: (r.mimeType || "audio/webm").split(";")[0] });
      if (blob.size < 1000) { setState("idle"); return; }
      setState("working");
      try {
        const text = await transcribeVoice(blob);
        if (text) onText(text);
        else toast.error("Couldn't hear anything — try again");
      } catch (e) {
        if (isAiMaintenance(e)) toast(errorMessage(e));
        else toast.error(errorMessage(e));
      } finally {
        setState("idle");
      }
    };
    rec.current = r;
    r.start();
    setSecs(0);
    setState("recording");
    timer.current = setInterval(() => setSecs((s) => {
      if (s + 1 >= MAX_RECORD_SEC && r.state === "recording") r.stop();
      return s + 1;
    }), 1000);
  };

  if (state === "recording") {
    return (
      <button type="button" onClick={() => rec.current?.stop()} className="flex h-9 items-center gap-2 rounded-full bg-destructive/10 px-3 text-sm font-semibold text-destructive" aria-label="Stop recording">
        <span className="size-2.5 animate-pulse rounded-full bg-destructive" />
        {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}
        <Square className="size-3 fill-current" />
      </button>
    );
  }
  return (
    <button type="button" onClick={() => void start()} disabled={state === "working"} className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60" aria-label="Speak" title="Speak instead of typing">
      {state === "working" ? <Spinner className="size-4" /> : <Mic className="size-5" />}
    </button>
  );
}
