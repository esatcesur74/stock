/** Opens Claude with a ready-made question. Works with or without the EKIP connector. */
export function claudeUrl(prompt: string) {
  return `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;
}

export const CLAUDE_CONTEXT =
  "I run EKIP, a Norwegian clothing brand (ENK, VAT-registered from 1 July 2026). Amounts are NOK. If the EKIP connector is available, use it to look up anything you need.";
