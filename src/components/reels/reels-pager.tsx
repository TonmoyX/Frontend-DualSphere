"use client";

import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Bookmark, Clapperboard, Heart, MessageCircle, Pause, Play, Volume2, VolumeX } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AnonAvatar, compact, Spinner, UserAvatar } from "@/components/common/bits";
import { ShareButton } from "@/components/post/share-menu";
import { del, errorMessage, get, post as apiPost } from "@/lib/api";
import type { FeedPage, Post } from "@/lib/types";
import { useSlowNetwork } from "@/lib/network";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";

const KEY = ["reels-pager"];
/** Room for the floating tab bar under the reel (bar 62 px + its gap + a little air). */
const NAV = "calc(76px + max(env(safe-area-inset-bottom), 4px))";

/**
 * Phone Reels: a full-screen vertical video pager, same as the Android app — one video per screen, snap scrolling,
 * the video in view plays (tap to pause), actions on the right, author and caption at the bottom.
 */
export function ReelsPager() {
  const qc = useQueryClient();
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(true); // browsers only autoplay muted; one tap turns the sound on for every reel
  const q = useInfiniteQuery({
    queryKey: KEY,
    queryFn: ({ pageParam }) => get<FeedPage>(`/feed?media=video&limit=8${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (l) => (l.hasMore && l.cursor ? l.cursor : undefined),
  });
  const reels = (q.data?.pages.flatMap((p) => p.posts) ?? []).filter((p) => !p.community && p.media.some((m) => m.type === "video"));

  // Near the end → load more
  useEffect(() => {
    if (reels.length && active >= reels.length - 2 && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
  }, [active, reels.length, q]);

  // Watched for 2 s → tell the ranker (watched reels sink next time, like the app)
  const activeId = reels[active]?.id;
  useEffect(() => {
    if (!activeId) return;
    const t = setTimeout(() => void apiPost("/feed/seen", { postIds: [activeId] }).catch(() => {}), 2000);
    return () => clearTimeout(t);
  }, [activeId]);

  const patch = (id: string, fn: (p: Post) => Post) =>
    qc.setQueryData<InfiniteData<FeedPage>>(KEY, (d) => d && { ...d, pages: d.pages.map((pg) => ({ ...pg, posts: pg.posts.map((p) => (p.id === id ? fn(p) : p)) })) });

  return (
    <div className="fixed inset-0 z-30 snap-y snap-mandatory overflow-y-auto overscroll-contain bg-black [scrollbar-width:none]">
      {q.isLoading ? (
        <div className="grid h-dvh place-items-center"><Spinner className="size-7 text-white" /></div>
      ) : !reels.length ? (
        <div className="grid h-dvh place-items-center text-center text-white/70">
          <div><Clapperboard className="mx-auto mb-2 size-9" /><p className="font-semibold">{q.error ? errorMessage(q.error) : "No reels yet"}</p></div>
        </div>
      ) : (
        reels.map((p, i) => (
          <Reel key={p.id} post={p} active={i === active} near={Math.abs(i - active) <= 1} muted={muted} onMute={setMuted} onVisible={() => setActive(i)} patch={patch} />
        ))
      )}
      <h1 className="pointer-events-none fixed top-[calc(env(safe-area-inset-top)+10px)] left-4 z-10 text-[22px] font-extrabold text-white drop-shadow">Reels</h1>
    </div>
  );
}

function Reel({ post, active, near, muted, onMute, onVisible, patch }: {
  post: Post; active: boolean; near: boolean; muted: boolean; onMute: (m: boolean) => void; onVisible: () => void; patch: (id: string, fn: (p: Post) => Post) => void;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const ref = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [paused, setPaused] = useState(false);
  const [flash, setFlash] = useState<"play" | "pause" | null>(null);
  const [progress, setProgress] = useState(0);
  const media = post.media.find((m) => m.type === "video")!;
  const slow = useSlowNetwork();
  const anon = post.visibility === "anonymous" || !post.author;
  const need = (fn: () => void) => () => (user ? fn() : router.push("/login"));

  // In view (60%+) → this is the active reel
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting && e.intersectionRatio >= 0.6) onVisible(); }, { threshold: [0.6] });
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible]);

  // Play the active reel from the start; pause the rest
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (active) {
      v.currentTime = 0;
      void v.play().then(() => setPaused(false)).catch(() => setPaused(true));
    } else {
      v.pause();
    }
  }, [active]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) { void v.play(); setPaused(false); setFlash("play"); } else { v.pause(); setPaused(true); setFlash("pause"); }
    setTimeout(() => setFlash(null), 600);
  };

  const like = useMutation({
    mutationFn: () => apiPost<{ liked: boolean; likesCount: number }>(`/posts/${post.id}/like`),
    onMutate: () => patch(post.id, (p) => ({ ...p, likedByMe: !p.likedByMe, likesCount: p.likesCount + (p.likedByMe ? -1 : 1) })),
    onSuccess: (r) => patch(post.id, (p) => ({ ...p, likedByMe: r.liked, likesCount: r.likesCount })),
    onError: (e) => { patch(post.id, (p) => ({ ...p, likedByMe: !p.likedByMe, likesCount: p.likesCount + (p.likedByMe ? -1 : 1) })); toast.error(errorMessage(e)); },
  });
  const save = useMutation({
    mutationFn: (on: boolean) => (on ? apiPost(`/posts/${post.id}/save`) : del(`/posts/${post.id}/save`)),
    onMutate: (on) => patch(post.id, (p) => ({ ...p, savedByMe: on })),
    onSuccess: (_r, on) => toast.success(on ? "Saved" : "Removed from saved"),
    onError: (e, on) => { patch(post.id, (p) => ({ ...p, savedByMe: !on })); toast.error(errorMessage(e)); },
  });

  const side = (icon: ReactNode, label: string | null, onClick: () => void, aria: string) => (
    <button type="button" onClick={onClick} aria-label={aria} className="flex flex-col items-center gap-1 text-[13px] font-bold text-white">
      {icon}{label !== null && <span>{label}</span>}
    </button>
  );

  return (
    <section ref={ref} className="relative h-dvh snap-start snap-always overflow-hidden bg-black" aria-label={`Reel by ${anon ? "Anonymous" : post.author!.displayName}`}>
      <video
        ref={video}
        src={near ? ((slow && media.sd) || media.url) : undefined}
        poster={media.poster}
        preload={near ? "auto" : "none"}
        muted={muted}
        loop
        playsInline
        onClick={toggle}
        onTimeUpdate={(e) => { const v = e.currentTarget; if (v.duration) setProgress(v.currentTime / v.duration); }}
        className="absolute inset-0 size-full object-contain"
      />
      {(flash || (paused && active)) && (
        <span className="pointer-events-none absolute top-1/2 left-1/2 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/40 text-white">
          {flash === "pause" || (paused && !flash) ? <Pause className="size-8 fill-white" /> : <Play className="ml-1 size-8 fill-white" />}
        </span>
      )}
      <button type="button" onClick={() => onMute(!muted)} aria-label={muted ? "Turn sound on" : "Mute"} className="absolute top-[calc(env(safe-area-inset-top)+12px)] right-3 grid size-9 place-items-center rounded-full bg-black/40 text-white">
        {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
      </button>

      {/* Actions */}
      <div className="absolute right-3 flex flex-col items-center gap-[22px]" style={{ bottom: `calc(40px + ${NAV})` }}>
        {side(<Heart className={cn("size-8 drop-shadow", post.likedByMe && "fill-pink-400 text-pink-400")} />, post.likesHidden ? null : compact(post.likesCount), need(() => like.mutate()), post.likedByMe ? "Unlike" : "Like")}
        {side(<MessageCircle className="size-[31px] drop-shadow" />, compact(post.commentsCount), () => router.push(`/post/${post.id}`), "Comments")}
        <ShareButton post={post} reel />
        {side(<Bookmark className={cn("size-[30px] drop-shadow", post.savedByMe && "fill-white")} />, null, need(() => save.mutate(!post.savedByMe)), post.savedByMe ? "Remove from saved" : "Save")}
      </div>

      {/* Author + caption */}
      <div className="absolute right-20 left-3.5 space-y-2 text-white" style={{ bottom: `calc(28px + ${NAV})` }}>
        {anon ? (
          <span className="flex items-center gap-2 font-bold"><AnonAvatar className="size-[34px]" /> Anonymous</span>
        ) : (
          <Link href={`/profile/${post.author!.username}`} className="flex items-center gap-2 font-bold drop-shadow"><UserAvatar src={post.author!.avatarUrl} name={post.author!.displayName} className="size-[34px]" /> {post.author!.displayName}</Link>
        )}
        {post.content && <p className="line-clamp-3 text-sm drop-shadow">{post.content}</p>}
      </div>

      {/* Progress (drag to scrub) */}
      <input
        type="range" min={0} max={1000} value={Math.round(progress * 1000)} aria-label="Seek"
        onChange={(e) => { const v = video.current; if (v?.duration) { v.currentTime = (Number(e.target.value) / 1000) * v.duration; setProgress(Number(e.target.value) / 1000); } }}
        className="absolute inset-x-3.5 h-1 cursor-pointer appearance-none rounded-full bg-white/25 accent-white [&::-webkit-slider-thumb]:size-2.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
        style={{ bottom: `calc(14px + ${NAV})`, background: `linear-gradient(to right, #fff ${progress * 100}%, rgb(255 255 255 / 0.25) ${progress * 100}%)` }}
      />
    </section>
  );
}
