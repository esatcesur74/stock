import { CLAUDE_CONTEXT, claudeUrl } from "@/lib/claude";

/** "Ask Claude" button: opens claude.ai in a new tab with the question and the data on screen. */
export function AskClaude({ prompt, label = "Ask Claude", variant = "secondary" }: { prompt: string; label?: string; variant?: "secondary" | "ghost" | "hero" }) {
  const cls =
    variant === "hero"
      ? "inline-flex items-center gap-1.5 rounded-full bg-[var(--hero-text)] px-3 py-1.5 text-xs font-semibold text-[var(--hero-from)] hover:opacity-85"
      : variant === "ghost"
        ? "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-neutral-500 hover:text-neutral-900"
        : "btn-secondary";
  return (
    <a href={claudeUrl(`${CLAUDE_CONTEXT}\n\n${prompt}`)} target="_blank" rel="noopener noreferrer" className={cls}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
      </svg>
      {label}
    </a>
  );
}
