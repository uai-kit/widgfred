import type { OpenAction } from "./types.ts";

export const URL_SCHEME = "widgfred";

/** Definition ids (`wd_<hex>`) and screen ids (identifiers). */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface OpenTarget {
  definitionId: string;
  screen: string;
  params: Record<string, string | number | boolean>;
}

/**
 * Deep link a widget uses to open a full screen in the app:
 * `widgfred://open?definition=<id>&screen=<screen>&params=<JSON, URL-encoded>`
 * Params keep their JSON types (numbers stay numbers) so the screen resolves exactly what the widget showed.
 */
export function openUrl(definitionId: string, open: OpenAction): string {
  const q = new URLSearchParams({ definition: definitionId, screen: open.screen, params: JSON.stringify(open.params ?? {}) });
  return `${URL_SCHEME}://open?${q.toString()}`;
}

export function parseOpenUrl(url: string): OpenTarget | undefined {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.protocol !== `${URL_SCHEME}:` || u.host !== "open") return undefined;
  const definitionId = u.searchParams.get("definition");
  const screen = u.searchParams.get("screen");
  // Any page or app can fire this link and both ids become API path segments: accept plain ids only.
  if (!definitionId || !screen || !PLAIN_ID.test(definitionId) || !PLAIN_ID.test(screen)) return undefined;
  let params: OpenTarget["params"] = {};
  try {
    const parsed = JSON.parse(u.searchParams.get("params") ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) params = parsed;
  } catch {
    // malformed params: open the screen without them
  }
  return { definitionId, screen, params };
}
