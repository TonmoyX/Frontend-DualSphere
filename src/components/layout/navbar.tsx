"use client";

import { useQuery } from "@tanstack/react-query";
import { Bell, CircleUserRound, Clapperboard, Home, Search, Send, Users, UsersRound } from "lucide-react";
import { GroupsIcon } from "@/components/common/groups-icon";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ComponentType, type ReactNode } from "react";
import { Logo, UserAvatar } from "@/components/common/bits";
import { FeedModeDot } from "@/components/post/feed-mode-switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { get } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { useSettings } from "@/providers/settings-provider";
import { AccountMenu } from "./account-menu";
import { useHideOnScroll } from "./use-hide-on-scroll";

type IconType = ComponentType<{ className?: string; strokeWidth?: number }>;

/** Badge counts shared by the top bar and the mobile bottom bar (same query keys → one request each). */
function useNavCounts() {
  const { user } = useAuth();
  const settings = useSettings();
  const { data: unread } = useQuery({
    queryKey: ["notifications", "unread"],
    queryFn: () => get<{ count: number }>("/notifications/unread-count"),
    enabled: !!user,
    refetchInterval: 60_000,
  });
  const { data: friendCounts } = useQuery({
    queryKey: ["friends", "counts"],
    queryFn: () => get<{ incoming: number }>("/friends/counts"),
    enabled: !!user,
    refetchInterval: 120_000,
  });
  const { data: dmUnread } = useQuery({
    queryKey: ["dm", "unread"],
    queryFn: () => get<{ primary: number; requests: number }>("/conversations/unread-count"),
    enabled: !!user && settings.features.messagingEnabled,
    refetchInterval: 60_000,
  });
  return {
    notifications: unread?.count ?? 0,
    friendRequests: friendCounts?.incoming ?? 0,
    messages: (dmUnread?.primary ?? 0) + (dmUnread?.requests ?? 0),
  };
}

const isActive = (href: string, pathname: string) => (href === "/" ? pathname === "/feed" || pathname === "/" : pathname.startsWith(href));

function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span className="absolute -top-0.5 -right-0.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-background bg-destructive px-1 text-[11px] font-bold text-white">
      {n > 99 ? "99+" : n}
    </span>
  );
}

export function Navbar() {
  const { user, loading } = useAuth();
  const settings = useSettings();
  const pathname = usePathname();
  const router = useRouter();
  const [q, setQ] = useState("");
  const counts = useNavCounts();
  const hidden = useHideOnScroll();

  // Icon-only nav (label in a tooltip + aria-label for screen readers)
  const navLink = (href: string, label: string, Icon: IconType, badge?: number, className?: string) => {
    const active = isActive(href, pathname);
    return (
      <Tooltip key={href}>
        <TooltipTrigger asChild>
          <Link
            href={href}
            aria-label={badge ? `${label} (${badge} new)` : label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative grid size-11 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              active && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary",
              className,
            )}
          >
            <Icon className="size-6" strokeWidth={active ? 2.4 : 2} />
            <Badge n={badge} />
          </Link>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
    );
  };

  return (
    <header
      className={cn(
        "glass sticky top-0 z-40 border-b transition-transform duration-300 ease-out",
        // Mobile: slides away while scrolling down, back on scroll up
        hidden && "max-sm:-translate-y-full",
        // Phone Reels are full screen (like the app): no top bar
        pathname.startsWith("/reels") && "max-sm:hidden",
      )}
    >
      <div className="flex h-14 items-center gap-2 px-3 sm:px-4 lg:px-6">
        {/* Left: logo (+ search on bigger screens). Equal flex with the right side keeps the middle truly centred. */}
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Logo name={settings.site.name} hideName phoneName className="shrink-0 max-sm:gap-1.5" />
          <form
            className="relative hidden w-full max-w-64 min-w-0 lg:block"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim()) router.push(`/search?q=${encodeURIComponent(q.trim())}`);
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search DualSphere" className="h-10 rounded-full bg-muted pl-9" aria-label="Search" />
          </form>
          <Link href="/search" className="hidden size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent sm:grid lg:hidden" aria-label="Search">
            <Search className="size-6" />
          </Link>
        </div>

        {/* Centre (tablet/desktop): main sections. On phones these live in the bottom bar. */}
        <nav aria-label="Main" className="hidden shrink-0 items-center gap-2 sm:flex lg:gap-4">
          {navLink("/", "Home", Home)}
          {navLink("/reels", "Reels", Clapperboard)}
          {user && navLink("/friends", "Friends", Users, counts.friendRequests)}
          {navLink("/communities", "Communities", GroupsIcon)}
        </nav>

        {/* Right: phones → search + messages · bigger screens → messages, notifications, profile */}
        <nav aria-label="Account" className="flex min-w-0 flex-1 items-center justify-end gap-0.5 sm:gap-1.5">
          <Link href="/search" className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent sm:hidden" aria-label="Search">
            <Search className="size-6" />
          </Link>
          {user && settings.ai?.enabled && <AiButton active={pathname.startsWith("/ai")} />}
          {user && settings.features.messagingEnabled && navLink("/messages", "Messages", Send, counts.messages)}
          {user && navLink("/notifications", "Notifications", Bell, counts.notifications, "max-sm:hidden")}
          {/* Phones, on the feed: the feed filter dot (like the app) */}
          {(pathname === "/" || pathname === "/feed") && user && <FeedModeDot className="sm:hidden" />}

          {!loading && !user && (
            <div className="ml-1 flex items-center gap-1.5 sm:ml-2 sm:gap-2">
              <Button asChild variant="ghost" size="sm"><Link href="/login">Log in</Link></Button>
              {settings.features.registrationEnabled && <Button asChild size="sm"><Link href="/signup">Sign up</Link></Button>}
            </div>
          )}
          {user && <div className="hidden sm:block"><AccountMenu /></div>}
        </nav>
      </div>
    </header>
  );
}

/**
 * Phone-only bottom tab bar — the same floating, rounded water-drop glass bar as the Android app:
 * Home · Reels · Friends · Communities · Notifications · You. "You" opens the Menu page. Slides away on scroll down,
 * back on scroll up. Not shown in chats. Dark glass over Reels.
 */
export function MobileTabBar() {
  const { user } = useAuth();
  const pathname = usePathname();
  const counts = useNavCounts();
  const hidden = useHideOnScroll();
  if (!user || pathname.startsWith("/messages") || pathname.startsWith("/ai")) return null;
  const overVideo = pathname.startsWith("/reels");

  const tab = (href: string, label: string, icon: (active: boolean) => ReactNode, badge?: number) => {
    const active = isActive(href, pathname);
    return (
      <Link
        key={href}
        href={href}
        role="tab"
        aria-selected={active}
        aria-label={badge ? `${label} (${badge} new)` : label}
        aria-current={active ? "page" : undefined}
        className={cn("grid h-full flex-1 place-items-center", overVideo ? "text-white" : "text-foreground dark:text-white")}
      >
        <span className={cn("relative grid size-[46px] place-items-center rounded-full border border-transparent transition-colors", active && "border-primary/40 bg-primary/20")}>
          {icon(active)}
          <Badge n={badge} />
        </span>
      </Link>
    );
  };
  const ic = (Icon: IconType) => function TabIcon(active: boolean) { return <Icon className="size-[25px]" strokeWidth={active ? 2.5 : 2} />; };

  return (
    <nav
      aria-label="Main"
      role="tablist"
      className={cn(
        "glass-drop fixed inset-x-3 bottom-[max(env(safe-area-inset-bottom),4px)] z-40 flex h-[62px] items-stretch rounded-full px-1 transition-transform duration-300 ease-out sm:hidden",
        overVideo && "glass-dark",
        hidden && "translate-y-[calc(100%+env(safe-area-inset-bottom)+24px)]",
      )}
    >
      {tab("/", "Home", ic(Home))}
      {tab("/reels", "Reels", ic(Clapperboard))}
      {tab("/friends", "Friends", ic(Users), counts.friendRequests)}
      {tab("/communities", "Communities", ic(UsersRound))}
      {tab("/notifications", "Notifications", ic(Bell), counts.notifications)}
      {tab("/menu", "Your account", (active) => user.avatarUrl ? (
        // their photo, the same size as the other icons, with a thin ring in the icon colour
        <span className={cn("rounded-full border-current", active ? "border-2" : "border-[1.5px]")}><UserAvatar src={user.avatarUrl} name={user.displayName} className="size-6" /></span>
      ) : <CircleUserRound className="size-[25px]" strokeWidth={active ? 2.5 : 2} />)}
    </nav>
  );
}

/** "AI" in a glossy gradient circle, left of Messages — opens the DualSphere AI assistant. */
function AiButton({ active }: { active: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link href="/ai" aria-label="DualSphere AI" aria-current={active ? "page" : undefined} className="group grid size-11 shrink-0 place-items-center rounded-full">
          <span
            className={cn(
              "relative grid size-9 place-items-center overflow-hidden rounded-full bg-[conic-gradient(from_200deg,#6366f1,#a855f7,#ec4899,#f59e0b,#6366f1)] text-[14px] font-black tracking-wide text-white",
              "shadow-[0_4px_14px_-2px_rgba(168,85,247,0.6),inset_0_1px_1px_rgba(255,255,255,0.5),inset_0_-2px_4px_rgba(0,0,0,0.25)] transition-transform duration-200 group-hover:scale-105 group-active:scale-95",
              active && "ring-2 ring-primary/60 ring-offset-2 ring-offset-background",
            )}
          >
            {/* glossy highlight */}
            <span aria-hidden className="pointer-events-none absolute inset-x-1 top-0.5 h-[42%] rounded-full bg-gradient-to-b from-white/50 to-white/0" />
            <span className="relative [-webkit-text-stroke:0.5px_#fff] drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.45)]">AI</span>
          </span>
        </Link>
      </TooltipTrigger>
      <TooltipContent>DualSphere AI</TooltipContent>
    </Tooltip>
  );
}
