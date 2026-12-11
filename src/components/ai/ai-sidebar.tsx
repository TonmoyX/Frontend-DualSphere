"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, MoreHorizontal, Pencil, Pin, PinOff, Search, SquarePen, Trash2, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { deleteAiChat, deleteAllAiChats, getAiStatus, listAiChats, updateAiChat, type AiChat } from "@/lib/ai";
import { errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AiMark } from "./ai-mark";
import { useAiShell } from "./ai-shell";

const DAY = 86_400_000;
/** Pinned · Today · Yesterday · Previous 7 days · Previous 30 days · Older */
function groupChats(chats: AiChat[]) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const groups: { label: string; items: AiChat[] }[] = [];
  const put = (label: string, c: AiChat) => {
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push((g = { label, items: [] }));
    g.items.push(c);
  };
  for (const c of chats) {
    const t = new Date(c.updatedAt).getTime();
    put(c.pinned ? "Pinned" : t >= today ? "Today" : t >= today - DAY ? "Yesterday" : t >= today - 7 * DAY ? "Previous 7 days" : t >= today - 30 * DAY ? "Previous 30 days" : "Older", c);
  }
  return groups;
}

export function AiSidebar({ onPicked }: { onPicked: () => void }) {
  const qc = useQueryClient();
  const pathname = usePathname();
  const { newChat } = useAiShell();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const chats = useQuery({ queryKey: ["ai-chats", term], queryFn: () => listAiChats(term || undefined), placeholderData: keepPreviousData });
  const status = useQuery({ queryKey: ["ai-status"], queryFn: getAiStatus });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<AiChat | "all" | null>(null);
  const activeId = pathname.startsWith("/ai/") ? pathname.split("/")[2] : null;

  const refresh = () => void qc.invalidateQueries({ queryKey: ["ai-chats"] });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; pinned?: boolean }) => updateAiChat(id, body),
    onSuccess: (chat) => { refresh(); qc.setQueryData(["ai-chat", chat.id], (d: { chat: AiChat } | undefined) => (d ? { ...d, chat } : d)); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (what: AiChat | "all") => (what === "all" ? deleteAllAiChats() : deleteAiChat(what.id)),
    onSuccess: (_r, what) => {
      refresh();
      toast.success(what === "all" ? "All chats deleted" : "Chat deleted");
      if (what === "all" || what.id === activeId) newChat();
      if (what !== "all") qc.removeQueries({ queryKey: ["ai-chat", what.id] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const startRename = (c: AiChat) => { setRenaming(c.id); setName(c.title); };
  const saveRename = (c: AiChat) => {
    const t = name.trim();
    setRenaming(null);
    if (t && t !== c.title) update.mutate({ id: c.id, title: t.slice(0, 80) });
  };

  const list = chats.data ?? [];
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2 px-1 pb-1">
          <AiMark className="size-7 text-[10px]" />
          <span className="flex-1 font-bold">DualSphere AI</span>
        </div>
        <button type="button" onClick={newChat} className="flex w-full items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-sm font-semibold shadow-sm hover:bg-accent">
          <SquarePen className="size-4" /> New chat
        </button>
        <div className="flex items-center gap-2 rounded-xl bg-muted px-3">
          <Search className="size-4 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" />
          {q && <button type="button" onClick={() => setQ("")} aria-label="Clear search"><X className="size-4 text-muted-foreground" /></button>}
        </div>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Your chats">
        {chats.isLoading ? (
          <div className="space-y-2 p-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8 w-full rounded-lg" />)}</div>
        ) : list.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">{term ? "No chats match your search." : "Your chats will show up here."}</p>
        ) : (
          groupChats(list).map((g) => (
            <div key={g.label} className="mb-2">
              <p className="px-3 pb-1 pt-3 text-xs font-semibold text-muted-foreground">{g.label}</p>
              {g.items.map((c) => {
                const active = c.id === activeId;
                return renaming === c.id ? (
                  <form key={c.id} onSubmit={(e) => { e.preventDefault(); saveRename(c); }} className="flex items-center gap-1 rounded-lg bg-accent px-2 py-1">
                    <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onBlur={() => saveRename(c)} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} className="h-7 min-w-0 flex-1 rounded bg-background px-2 text-sm outline-none ring-1 ring-primary/40" aria-label="Chat name" />
                    <button type="submit" aria-label="Save name" className="p-1"><Check className="size-4" /></button>
                  </form>
                ) : (
                  <div key={c.id} className={cn("group relative flex items-center rounded-lg", active ? "bg-accent" : "hover:bg-accent/60")}>
                    <Link href={`/ai/${c.id}`} onClick={onPicked} className="min-w-0 flex-1 truncate px-3 py-2 text-sm" title={c.title}>
                      {c.title}
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger className={cn("mr-1 rounded-md p-1 text-muted-foreground hover:bg-background hover:text-foreground data-[state=open]:opacity-100", active ? "opacity-100" : "opacity-100 md:opacity-0 md:group-hover:opacity-100")} aria-label={`Options for ${c.title}`}>
                        <MoreHorizontal className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem onClick={() => startRename(c)}><Pencil /> Rename</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => update.mutate({ id: c.id, pinned: !c.pinned })}>{c.pinned ? <><PinOff /> Unpin</> : <><Pin /> Pin</>}</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => setDeleting(c)}><Trash2 /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </nav>

      <div className="space-y-1 border-t p-3 text-xs text-muted-foreground">
        {status.data?.enabled && <p className="px-1">{status.data.remaining} of {status.data.perDay} AI requests left today</p>}
        {list.length > 0 && !term && (
          <button type="button" onClick={() => setDeleting("all")} className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left text-destructive hover:bg-destructive/10">
            <Trash2 className="size-3.5" /> Delete all chats
          </button>
        )}
      </div>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent className="sm:max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle>{deleting === "all" ? "Delete all chats?" : "Delete chat?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting === "all"
                ? "Every AI chat and the pictures in them will be permanently deleted. This can't be undone."
                : <>“{deleting ? deleting.title : ""}” and its pictures will be permanently deleted. This can&apos;t be undone.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { if (deleting) remove.mutate(deleting); setDeleting(null); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
