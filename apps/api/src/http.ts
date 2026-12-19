import type { Context } from "hono";
import type { ValidationIssue } from "@widgfred/schema";

/** Thrown anywhere in a request; `app.onError` renders it as `{ error, message, issues? }`. */
export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 502,
    readonly code: string,
    message: string,
    readonly issues?: ValidationIssue[],
  ) {
    super(message);
  }
}

export const notFound = (what = "resource") => new HttpError(404, "not_found", `${what} not found`);

export async function readJson(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, "invalid_json", "request body must be valid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "invalid_request", "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

/** `{ path: ["families", "systemSmall"] }` → `/families/systemSmall` */
export function zodIssuesToValidation(issues: { path: PropertyKey[]; message: string }[]): ValidationIssue[] {
  return issues.map((i) => ({ level: "error", path: `/${i.path.map(String).join("/")}`, message: i.message }));
}

/** A plain JSON object whose values are all strings, numbers or booleans (screen params). */
export function isScalarRecord(v: unknown): v is Record<string, string | number | boolean> {
  return !!v && typeof v === "object" && !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean");
}

export const hasErrors = (issues: ValidationIssue[]): boolean => issues.some((i) => i.level === "error");
