// Small display helpers shared by the pages.

/** "just now", "12 s ago", "5 min ago", "3 hr ago", "2 days ago". Empty for missing input. */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "never";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** "3.2 s", "850 ms", "2 min 5 s" */
export function formatLatency(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m} min ${s} s`;
}

/** Remaining time as "4:32"; "0:00" once expired. */
export function countdown(expiresAt: string, now: number = Date.now()): string {
  const left = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

export function isExpired(expiresAt: string, now: number = Date.now()): boolean {
  return new Date(expiresAt).getTime() <= now;
}

/** Extracts the API base URL the app needs from `widgfred://pair?code=…&api=…`. */
export function parsePairUrl(pairUrl: string): { code: string | null; api: string | null } {
  const q = pairUrl.includes("?") ? pairUrl.slice(pairUrl.indexOf("?") + 1) : "";
  const params = new URLSearchParams(q);
  return { code: params.get("code"), api: params.get("api") };
}

/** Display name for a family: "systemSmall" → "Small". */
export function familyLabel(family: string): string {
  return family.replace(/^system/, "");
}
