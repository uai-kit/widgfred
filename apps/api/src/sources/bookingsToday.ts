import type { DataSource } from "./types.ts";

export interface BookingsToday {
  hotel: { id: string; name: string };
  count: number;
  checkIns: number;
  checkOuts: number;
  /** 0..1 */
  occupancy: number;
  revenue: number;
  revenueTarget: number;
  currency: "EUR";
  byHour: { label: string; n: number }[];
  nextArrival?: { guest: string; room: string; at: string };
  lastBooking?: { guest: string; at: string };
}

const SCHEMA = {
  type: "object",
  required: ["hotel", "count", "checkIns", "checkOuts", "occupancy", "revenue", "revenueTarget", "currency", "byHour"],
  properties: {
    hotel: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } },
    count: { type: "integer", description: "Bookings with a stay event today" },
    checkIns: { type: "integer" },
    checkOuts: { type: "integer" },
    occupancy: { type: "number", minimum: 0, maximum: 1 },
    revenue: { type: "number" },
    revenueTarget: { type: "number" },
    currency: { type: "string", enum: ["EUR"] },
    byHour: {
      type: "array",
      items: { type: "object", required: ["label", "n"], properties: { label: { type: "string", description: "Hour, e.g. 08" }, n: { type: "integer" } } },
    },
    nextArrival: {
      type: "object",
      description: "Absent when nobody else arrives today",
      required: ["guest", "room", "at"],
      properties: { guest: { type: "string" }, room: { type: "string" }, at: { type: "string", format: "date-time" } },
    },
    lastBooking: {
      type: "object",
      required: ["guest", "at"],
      properties: { guest: { type: "string" }, at: { type: "string", format: "date-time" } },
    },
  },
} as const;

function sample(): BookingsToday {
  const inTwoHours = new Date(Date.now() + 2 * 3600_000).toISOString();
  return {
    hotel: { id: "h_mirador", name: "Hotel Mirador" },
    count: 12,
    checkIns: 7,
    checkOuts: 5,
    occupancy: 0.82,
    revenue: 8450,
    revenueTarget: 12000,
    currency: "EUR",
    byHour: ["08", "09", "10", "11", "12", "13", "14"].map((label, i) => ({ label, n: [1, 3, 2, 4, 1, 0, 1][i]! })),
    nextArrival: { guest: "Lucía Fernández", room: "204", at: inTwoHours },
    lastBooking: { guest: "Marcos Díaz", at: new Date().toISOString() },
  };
}

export interface BookingsSourceDeps {
  webAppUrl: string;
  serviceToken: string;
  fetch: typeof fetch;
  /**
   * Upper bound for one upstream call. A hung web app must fail the resolve, not hang it: the source cache
   * shares in-flight promises, so one stuck call would otherwise stall every resolve and webhook for that key.
   */
  timeoutMs: number;
}

export function createBookingsTodaySource({ webAppUrl, serviceToken, fetch, timeoutMs }: BookingsSourceDeps): DataSource {
  return {
    ref: "ds_bookings_today",
    title: "Bookings today",
    description: "Today's bookings, check-ins, check-outs, occupancy and revenue for one hotel.",
    schema: SCHEMA,
    get sample() {
      return sample();
    },
    async fetch({ user, params }) {
      const hotelId = params.hotelId;
      if (typeof hotelId !== "string" || !hotelId) throw new Error("param `hotelId` is required");
      // The acting-user pattern: the service credential says *who we are*, X-Acting-User says
      // *on whose behalf*, so the web app applies that user's permissions (never a global view).
      const res = await fetch(`${webAppUrl}/api/hotels/${encodeURIComponent(hotelId)}/bookings/today`, {
        headers: { Authorization: `Bearer ${serviceToken}`, "X-Acting-User": user.id },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`web app answered ${res.status}`);
      return res.json();
    },
    subscriptionKeys: (params) => [`hotel:${params.hotelId}`],
  };
}
