// Stand-in for "our web app": the system that owns the data and emits change signals.
// The API talks to it only over HTTP (service token + acting user) and receives its signed webhooks,
// exactly as it would with the real product.
import { randomInt, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import type { Config } from "./config.ts";
import type { BookingsToday } from "./sources/bookingsToday.ts";
import { iso, type Clock } from "./types.ts";
import { safeEqual, signBody, type WebhookSender } from "./webhook.ts";

export interface Booking {
  id: string;
  guest: string;
  room: string;
  kind: "check-in" | "check-out";
  at: string;
  amount: number;
  createdAt: string;
}

const HOTEL_ID = "h_mirador";
/** The web app's own permission model: who may see which hotel. */
const HOTEL_ACCESS: Record<string, string[]> = { [HOTEL_ID]: ["demo-user"] };

const GUESTS = [
  "Ana Ruiz", "Lucía Fernández", "Marcos Díaz", "Sofía Navarro", "Pablo Ortega", "Elena Marín",
  "Javier Castro", "Carmen Vidal", "Daniel Soler", "Irene Molina", "Hugo Prieto", "Laura Gil",
];
const TOTAL_ROOMS = 40;
const OCCUPIED_AT_DAWN = 20;
const REVENUE_TARGET = 12000;
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 20;

const pick = <T>(items: T[]): T => items[randomInt(items.length)]!;
const room = () => String(randomInt(101, 421));

function seed(nowMs: number): Booking[] {
  const today = (hour: number, minute: number) => {
    const d = new Date(nowMs);
    d.setHours(hour, minute, 0, 0);
    return iso(d.getTime());
  };
  const past: [number, number, Booking["kind"]][] = [
    [8, 5, "check-out"], [9, 10, "check-in"], [9, 40, "check-out"], [10, 20, "check-in"], [11, 0, "check-out"],
    [12, 30, "check-in"], [14, 15, "check-in"], [16, 45, "check-in"], [18, 30, "check-in"],
  ];
  // A few arrivals are always still ahead of "now", so `nextArrival` has something to show.
  const ahead = [25, 80, 170].map((minutes) => iso(nowMs + minutes * 60_000));
  return [
    ...past.map(([h, m, kind]) => ({ at: today(h, m), kind })),
    ...ahead.map((at) => ({ at, kind: "check-in" as const })),
  ].map((b, i) => ({
    id: `b_${i + 1}`, guest: GUESTS[i % GUESTS.length]!, room: room(), kind: b.kind, at: b.at,
    amount: 120 + randomInt(0, 200), createdAt: iso(nowMs - (60 - i * 4) * 60_000),
  }));
}

function summarize(bookings: Booking[], nowMs: number): Omit<BookingsToday, "hotel"> {
  const checkIns = bookings.filter((b) => b.kind === "check-in");
  const hours = bookings.map((b) => new Date(b.at).getHours());
  const first = Math.min(DAY_START_HOUR, ...hours);
  const lastHour = Math.max(DAY_END_HOUR, ...hours);
  const byHour = Array.from({ length: lastHour - first + 1 }, (_, i) => ({
    label: String(first + i).padStart(2, "0"),
    n: hours.filter((h) => h === first + i).length,
  }));
  const next = checkIns.filter((b) => Date.parse(b.at) > nowMs).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  const latest = [...bookings].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const occupied = OCCUPIED_AT_DAWN + checkIns.length - (bookings.length - checkIns.length);
  return {
    count: bookings.length,
    checkIns: checkIns.length,
    checkOuts: bookings.length - checkIns.length,
    occupancy: Math.min(1, Math.round((occupied / TOTAL_ROOMS) * 100) / 100),
    revenue: bookings.reduce((sum, b) => sum + b.amount, 0),
    revenueTarget: REVENUE_TARGET,
    currency: "EUR",
    byHour,
    ...(next && { nextArrival: { guest: next.guest, room: next.room, at: next.at } }),
    ...(latest && { lastBooking: { guest: latest.guest, at: latest.createdAt } }),
  };
}

export function createMockWebApp(deps: { config: Config; clock: Clock; sendWebhook: WebhookSender }) {
  const { config, clock, sendWebhook } = deps;
  const hotels = new Map([[HOTEL_ID, { name: "Hotel Mirador", bookings: seed(clock.now()) }]]);
  const app = new Hono();

  // Every call must say who we are (service token) and on whose behalf (acting user).
  app.use("/api/*", async (c, next) => {
    const auth = c.req.header("authorization") ?? "";
    if (!safeEqual(auth, `Bearer ${config.serviceToken}`)) return c.json({ error: "unauthorized" }, 401);
    const actingUser = c.req.header("x-acting-user");
    if (!actingUser) return c.json({ error: "acting_user_required" }, 403);
    await next();
  });

  /** The hotel, or the 404/403 response; the acting user's permissions are enforced here, not by the caller. */
  const hotelFor = (c: Context) => {
    const id = c.req.param("hotelId") ?? "";
    const hotel = hotels.get(id);
    if (!hotel) return { error: c.json({ error: "not_found" }, 404) };
    if (!HOTEL_ACCESS[id]?.includes(c.req.header("x-acting-user") ?? "")) return { error: c.json({ error: "forbidden" }, 403) };
    return { id, hotel };
  };

  app.get("/api/hotels/:hotelId/bookings/today", (c) => {
    const found = hotelFor(c);
    if (found.error) return found.error;
    const { id, hotel } = found;
    return c.json({ hotel: { id, name: hotel.name }, ...summarize(hotel.bookings, clock.now()) } satisfies BookingsToday);
  });

  app.post("/api/hotels/:hotelId/bookings", async (c) => {
    const found = hotelFor(c);
    if (found.error) return found.error;
    const { id, hotel } = found;
    const body = (await c.req.json().catch(() => ({}))) as { guest?: unknown };
    const nowMs = clock.now();
    const booking: Booking = {
      id: `b_${randomUUID().slice(0, 8)}`,
      guest: typeof body.guest === "string" && body.guest.trim() ? body.guest.trim() : pick(GUESTS),
      room: room(),
      kind: "check-in",
      at: iso(nowMs + randomInt(30, 240) * 60_000),
      amount: 120 + randomInt(0, 200),
      createdAt: iso(nowMs),
    };
    hotel.bookings.push(booking);

    const payload = JSON.stringify({ type: "booking.created", subscriptionKeys: [`hotel:${id}`], occurredAt: iso(nowMs) });
    try {
      await sendWebhook({ body: payload, signature: signBody(config.webhookSecret, payload) });
    } catch (err) {
      // The booking exists either way; a lost webhook only delays widgets until the fallback refresh.
      console.warn(`mock web app: webhook failed: ${(err as Error).message}`);
    }
    return c.json({ booking }, 201);
  });

  return app;
}
