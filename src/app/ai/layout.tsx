import type { Metadata } from "next";
import { AiShell } from "@/components/ai/ai-shell";
import { privatePage } from "@/lib/seo";

export const metadata: Metadata = privatePage("DualSphere AI");

export default function Layout({ children }: { children: React.ReactNode }) {
  return <AiShell>{children}</AiShell>;
}
