"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Spinner } from "@/components/common/bits";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/providers/auth-provider";
import { AiSidebar } from "./ai-sidebar";

type Ctx = {
  /** Phone: open the chat list. */
  openList: () => void;
  /** Starts a fresh chat (works even when the address already says /ai). */
  newChat: () => void;
  /** Changes every time a new chat is started — the chat screen remounts on it. */
  fresh: number;
};
const AiCtx = createContext<Ctx>({ openList: () => {}, newChat: () => {}, fresh: 0 });
export const useAiShell = () => useContext(AiCtx);

/** ChatGPT-style layout: chat list on the left (a drawer on phones), the conversation on the right. */
export function AiShell({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [listOpen, setListOpen] = useState(false);
  const [fresh, setFresh] = useState(0);

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/ai");
  }, [loading, user, router]);
  // The old on-device copy of the chat (before chats were saved to the account)
  useEffect(() => { try { localStorage.removeItem("ds:ai-chat"); } catch {} }, []);

  const newChat = useCallback(() => {
    setListOpen(false);
    setFresh((n) => n + 1);
    router.push("/ai");
  }, [router]);
  const value = useMemo(() => ({ openList: () => setListOpen(true), newChat, fresh }), [newChat, fresh]);

  if (!user) return <div className="grid h-[calc(100dvh-3.5rem)] place-items-center"><Spinner className="size-6 text-muted-foreground" /></div>;

  return (
    <AiCtx.Provider value={value}>
      <div className="flex h-[calc(100dvh-3.5rem)] overflow-hidden bg-background">
        <aside className="hidden w-[280px] shrink-0 border-r bg-muted/30 md:block">
          <AiSidebar onPicked={() => {}} />
        </aside>
        <Sheet open={listOpen} onOpenChange={setListOpen}>
          <SheetContent side="left" className="w-[86%] max-w-[320px] gap-0 p-0" showCloseButton={false}>
            <SheetTitle className="sr-only">Your chats</SheetTitle>
            <AiSidebar onPicked={() => setListOpen(false)} />
          </SheetContent>
        </Sheet>
        <section className="flex min-w-0 flex-1 flex-col">{children}</section>
      </div>
    </AiCtx.Provider>
  );
}
