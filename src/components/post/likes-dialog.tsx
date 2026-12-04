"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Heart, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Spinner, UserAvatar, VerifiedMark } from "@/components/common/bits";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage, get } from "@/lib/api";

interface Liker { id: string; username: string; displayName: string; avatarUrl: string | null; isVerified: boolean; isFriend: boolean; isMe: boolean }

/** Instagram-style "Likes" list: you first, then friends, then everyone else (newest first). */
export function LikesDialog({ postId, open, onOpenChange, count }: { postId: string; open: boolean; onOpenChange: (o: boolean) => void; count: number }) {
  const [q, setQ] = useState("");
  const list = useInfiniteQuery({
    queryKey: ["post-likes", postId],
    queryFn: ({ pageParam }) => get<{ users: Liker[]; cursor: string | null }>(`/posts/${postId}/likes${pageParam ? `?cursor=${pageParam}` : ""}`),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.cursor ?? undefined,
    enabled: open,
  });
  const people = (list.data?.pages.flatMap((p) => p.users) ?? []).filter((u) => {
    const t = q.trim().toLowerCase();
    return !t || u.displayName.toLowerCase().includes(t) || u.username.toLowerCase().includes(t);
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(80dvh,640px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[420px]">
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle className="text-center font-sans text-base font-semibold tracking-normal">Likes</DialogTitle>
          <DialogDescription className="text-center text-xs">{count.toLocaleString()} {count === 1 ? "person" : "people"} liked this</DialogDescription>
        </DialogHeader>
        <div className="border-b px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-9 w-full rounded-lg bg-muted pr-3 pl-9 text-sm outline-none" aria-label="Search likes" />
          </div>
        </div>
        <div
          className="min-h-40 flex-1 overflow-y-auto p-2"
          onScroll={(e) => {
            const el = e.currentTarget;
            if (list.hasNextPage && !list.isFetchingNextPage && el.scrollTop + el.clientHeight > el.scrollHeight - 120) void list.fetchNextPage();
          }}
        >
          {list.isLoading && <div className="grid place-items-center py-10"><Spinner /></div>}
          {list.error && <p className="px-3 py-8 text-center text-sm text-muted-foreground">{errorMessage(list.error)}</p>}
          {list.data && people.length === 0 && (
            <p className="flex flex-col items-center gap-2 px-3 py-10 text-center text-sm text-muted-foreground">
              <Heart className="size-6" /> {q ? "No one matches that name" : "No likes yet"}
            </p>
          )}
          {people.map((u) => (
            <Link key={u.id} href={`/profile/${u.username}`} onClick={() => onOpenChange(false)} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-accent">
              <span className="relative">
                <UserAvatar src={u.avatarUrl} name={u.displayName} className="size-11" />
                <span className="absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-pink-500 ring-2 ring-background">
                  <Heart className="size-2.5 fill-white text-white" />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 truncate text-sm font-semibold">{u.isMe ? "You" : u.displayName} {u.isVerified && <VerifiedMark />}</span>
                <span className="block truncate text-xs text-muted-foreground">@{u.username}{u.isFriend && !u.isMe ? " · Friend" : ""}</span>
              </span>
            </Link>
          ))}
          {list.isFetchingNextPage && <div className="grid place-items-center py-3"><Spinner /></div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
