"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence } from "framer-motion";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { UserAvatar } from "@/components/common/bits";
import { StoryViewer } from "@/components/stories/story-viewer";
import { errorMessage, get, post } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import type { Conversation, FriendCard, StoryGroup } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { dmKeys } from "./dm";

/**
 * Messenger-style row of friends between the search box and the folder tabs.
 * Circle → their story (when they have one, ringed) or their chat; name → their chat.
 * Order: unseen stories, seen stories, online, recently chatted, everyone else.
 */
export function FriendsStrip({ filter }: { filter: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  // Snapshot of the story list when opened: the strip re-sorts as stories become "seen"
  const [viewing, setViewing] = useState<{ groups: StoryGroup[]; start: number } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const { data: friends = [] } = useQuery({
    queryKey: ["friends", "strip"],
    queryFn: async () => (await get<{ friends: FriendCard[] }>("/friends")).friends,
    enabled: !!user,
    staleTime: 60_000,
  });
  const { data: groups = [] } = useQuery({
    queryKey: ["stories", "feed"],
    queryFn: async () => (await get<{ groups: StoryGroup[] }>("/stories/feed")).groups,
    enabled: !!user,
    refetchInterval: 120_000,
  });
  // Same cache entry as the "All chats" list when the search box is empty
  const { data: convs = [] } = useQuery({
    queryKey: [...dmKeys.list("primary"), ""],
    queryFn: async () => (await get<{ conversations: Conversation[] }>("/conversations?folder=primary")).conversations,
    enabled: !!user,
  });

  useEffect(() => {
    const s = getSocket();
    const onStory = () => qc.invalidateQueries({ queryKey: ["stories"] });
    s.on("story:update", onStory);
    return () => void s.off("story:update", onStory);
  }, [qc]);

  const { list, storyGroups, dmOf } = useMemo(() => {
    const storyOf = new Map(groups.filter((g) => !g.isMe).map((g) => [g.author.id, g]));
    const dmOf = new Map<string, { id: string; online: boolean; rank: number }>();
    convs.forEach((c, i) => {
      if (c.isGroup) return;
      const other = c.participants.find((p) => p.id !== user?.id);
      if (other) dmOf.set(other.id, { id: c.id, online: !!other.online, rank: i });
    });
    const score = (f: FriendCard) => {
      const g = storyOf.get(f.id);
      const dm = dmOf.get(f.id);
      return [g ? (g.hasUnseen ? 0 : 1) : 2, dm?.online ? 0 : 1, dm ? dm.rank : 1e6] as const;
    };
    const term = filter.trim().toLowerCase();
    const list = friends
      .filter((f) => !term || f.displayName.toLowerCase().includes(term) || f.username.toLowerCase().includes(term))
      .map((f, i) => ({ f, s: score(f), i }))
      .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.s[2] - b.s[2] || a.i - b.i)
      .map(({ f }) => ({ f, story: storyOf.get(f.id), online: !!dmOf.get(f.id)?.online }));
    return { list, storyGroups: list.flatMap((x) => (x.story ? [x.story] : [])), dmOf };
  }, [friends, groups, convs, filter, user?.id]);

  const openChat = async (f: FriendCard) => {
    const known = dmOf.get(f.id);
    if (known) return router.push(`/messages/${known.id}`);
    setOpening(f.id);
    try {
      const r = await post<{ conversation: Conversation }>("/conversations", { userIds: [f.id] });
      qc.invalidateQueries({ queryKey: ["dm"] });
      router.push(`/messages/${r.conversation.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setOpening(null);
    }
  };

  if (!user || list.length === 0) return null;

  return (
    <>
      <div className="flex gap-1 overflow-x-auto px-2 pb-2 [scrollbar-width:none]">
        {list.map(({ f, story, online }) => (
          <div key={f.id} className={cn("flex w-[68px] shrink-0 flex-col items-center gap-1 rounded-xl py-1", opening === f.id && "opacity-60")}>
            <button
              onClick={() => (story ? setViewing({ groups: storyGroups, start: storyGroups.indexOf(story) }) : openChat(f))}
              aria-label={story ? `View ${f.displayName}'s story` : `Message ${f.displayName}`}
              title={story ? `View ${f.displayName}'s story` : `Message ${f.displayName}`}
              className="relative rounded-full transition-transform hover:scale-105"
            >
              <span className={cn("block rounded-full p-[2.5px]", story ? (story.hasUnseen ? "bg-gradient-to-tr from-primary via-fuchsia-500 to-anon" : "bg-muted-foreground/35") : "bg-transparent")}>
                <UserAvatar src={f.avatarUrl} name={f.displayName} className="size-[52px] border-[2.5px] border-card bg-card text-sm" />
              </span>
              {online && <span className="absolute right-0.5 bottom-0.5 size-3.5 rounded-full border-2 border-card bg-green-500" />}
            </button>
            <button
              onClick={() => openChat(f)}
              title={`Message ${f.displayName}`}
              className="w-full truncate px-0.5 text-center text-xs text-muted-foreground hover:text-foreground hover:underline"
            >
              {f.displayName.split(" ")[0]}
            </button>
          </div>
        ))}
      </div>
      <AnimatePresence>
        {viewing && <StoryViewer key={viewing.start} groups={viewing.groups} start={viewing.start} onClose={() => setViewing(null)} />}
      </AnimatePresence>
    </>
  );
}
