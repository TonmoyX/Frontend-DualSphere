import { cn } from "@/lib/utils";

/** The glossy gradient "AI" circle (same look as the navbar's AI button). */
export function AiMark({ className, text = true }: { className?: string; text?: boolean }) {
  return (
    <span
      className={cn(
        "relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full bg-[conic-gradient(from_200deg,#6366f1,#a855f7,#ec4899,#f59e0b,#6366f1)] text-[12px] font-black tracking-wide text-white shadow-[0_2px_10px_-2px_rgba(168,85,247,0.6),inset_0_1px_1px_rgba(255,255,255,0.5)]",
        className,
      )}
    >
      <span className="pointer-events-none absolute inset-x-[16%] top-[6%] h-[42%] rounded-full bg-gradient-to-b from-white/55 to-white/0" />
      {text && <span className="relative [-webkit-text-stroke:0.5px_#fff] drop-shadow-[0_1px_1.5px_rgba(0,0,0,0.45)]">AI</span>}
    </span>
  );
}
