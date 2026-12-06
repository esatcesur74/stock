"use client";

import { THEME_COOKIE } from "@/lib/theme";

/** Light / dark switch: flips the class on <html> and remembers it for a year. */
export function ThemeToggle() {
  function toggle() {
    const light = document.documentElement.classList.toggle("light");
    document.documentElement.classList.toggle("dark", !light);
    document.cookie = `${THEME_COOKIE}=${light ? "light" : "dark"}; path=/; max-age=31536000; samesite=lax`;
  }
  return (
    <button type="button" onClick={toggle} className="icon-btn" aria-label="Switch light / dark mode" title="Light / dark mode">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
    </button>
  );
}
