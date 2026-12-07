"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { get, MAINTENANCE_EVENT } from "@/lib/api";
import { getSocket } from "@/lib/socket";
import type { PublicSettings } from "@/lib/types";

export const FALLBACK_SETTINGS: PublicSettings = {
  site: {
    name: "DualSphere",
    tagline: "Be yourself. Or be no one.",
    description: "A dual-mode social platform.",
    logoUrl: null,
    footerText: "© DualSphere",
    announcement: { enabled: false, text: "", variant: "info", link: null },
  },
  features: {
    registrationEnabled: true,
    anonymousPostingEnabled: true,
    commentsEnabled: true,
    mediaUploadsEnabled: true,
    messagingEnabled: true,
    videoUploadsEnabled: true,
    requireEmailVerification: false,
    maintenanceMode: false,
    maintenanceMessage: "",
  },
  limits: { maxPostLength: 2000, maxCommentLength: 500, maxMediaPerPost: 4, maxImageMb: 10, maxVideoMb: 100, anonAccountAgeHours: 24 },
};

const Ctx = createContext<PublicSettings>(FALLBACK_SETTINGS);

/** Admin-controlled site settings. Updates are pushed live over Socket.io. */
export function SettingsProvider({ children, initial }: { children: ReactNode; initial: PublicSettings | null }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: () => get<PublicSettings>("/settings/public"),
    initialData: initial ?? undefined,
    staleTime: 60_000,
    // While the site is in maintenance, poll so the page reopens by itself even if the socket push is missed
    refetchInterval: (q) => (q.state.data?.features.maintenanceMode ? 30_000 : false),
  });

  useEffect(() => {
    const s = getSocket();
    const onUpdate = (next: PublicSettings) => qc.setQueryData(["settings"], next);
    s.on("settings:update", onUpdate);
    // Any API call refused with 503 MAINTENANCE (stale tab, missed socket event) switches to the maintenance screen now
    const onMaintenance = (e: Event) => {
      const message = (e as CustomEvent<string>).detail;
      qc.setQueryData<PublicSettings>(["settings"], (prev) => {
        const base = prev ?? FALLBACK_SETTINGS;
        return { ...base, features: { ...base.features, maintenanceMode: true, maintenanceMessage: message || base.features.maintenanceMessage } };
      });
    };
    window.addEventListener(MAINTENANCE_EVENT, onMaintenance);
    return () => {
      s.off("settings:update", onUpdate);
      window.removeEventListener(MAINTENANCE_EVENT, onMaintenance);
    };
  }, [qc]);

  return <Ctx.Provider value={data ?? FALLBACK_SETTINGS}>{children}</Ctx.Provider>;
}

export const useSettings = () => useContext(Ctx);
