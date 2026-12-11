"use client";

import { useParams } from "next/navigation";
import { AiChatScreen } from "@/components/ai/ai-chat";
import { useAiShell } from "@/components/ai/ai-shell";

export default function AiChatPage() {
  const { id } = useParams<{ id: string }>();
  const { fresh } = useAiShell();
  return <AiChatScreen key={`${id}-${fresh}`} chatId={id} />;
}
