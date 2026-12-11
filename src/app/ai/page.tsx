"use client";

import { AiChatScreen } from "@/components/ai/ai-chat";
import { useAiShell } from "@/components/ai/ai-shell";

/** A new chat. "New chat" remounts it (fresh) even when the address is already /ai. */
export default function NewAiChatPage() {
  const { fresh } = useAiShell();
  return <AiChatScreen key={`new-${fresh}`} chatId={null} />;
}
