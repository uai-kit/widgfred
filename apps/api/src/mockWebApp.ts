// Stand-in for "our web app": the system that owns the data and emits change signals.
// The API talks to it only over HTTP (service token + acting user) and receives its signed webhooks,
// exactly as it would with the real product.
import { randomInt, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import type { Config } from "./config.ts";
import type { BookingsToday } from "./sources/bookingsToday.ts";
import { MAX_STORIES, type Story } from "./sources/newsTop.ts";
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

const SECTIONS = ["City", "Business", "Sports", "Culture", "Science", "Weather"];
const AUTHORS = ["Marta Ibáñez", "Diego Romero", "Lucas Prieto", "Irene Vallejo", "Paula Sanz", "Andrés Calvo"];
const HEADLINES = [
  "Council approves new cycle lanes along the river",
  "Harbour festival adds a third night after tickets sell out",
  "Local start-up raises funds to turn food waste into fertiliser",
  "Storm warning issued for the coast from midnight",
  "Museum unveils a lost portrait found in its archive",
  "Marathon organisers change the route to avoid roadworks",
  "Astronomers expect a bright meteor shower this weekend",
  "Bakery chain opens twenty new shops across the region",
];
const PARAGRAPHS = [
  "Officials said the decision follows months of consultation with residents and local businesses.",
  "Many people welcomed the news, although some raised questions about cost and timing.",
  "A full timetable is expected to be published in the coming weeks, with the first changes visible by the end of the month.",
  "Those affected can find more information on the official website or at the information desk.",
];

const pick = <T>(items: T[]): T => items[randomInt(items.length)]!;

type StorySeed = [section: string, title: string, summary: string, paragraphs: string[], author: string, minutesAgo: number];

const STORY_SEEDS: StorySeed[] = [
  ["City", "Old town trams return after two years of works", "Line 4 reopens on Monday with step-free stops and a ten-minute frequency.",
    ["The restored Line 4 will carry its first passengers on Monday morning, ending two years of detours through the old town.",
      "The council says every stop is now step-free and that trams will run every ten minutes between seven and ten at night.",
      "Shopkeepers along the route, who lost an estimated third of their footfall during the works, are planning a week of discounts."],
    "Marta Ibáñez", 14],
  ["Business", "Hotel bookings for the spring season are up 14%", "Coastal hotels report the strongest advance sales in five years.",
    ["Advance bookings for March to May are 14% above last year, according to the regional hotel association.",
      "Operators credit new direct flights and a longer shoulder season, with Easter week close to sold out in most coastal towns.",
      "Analysts warn that staffing remains the main constraint: many hotels still have a quarter of their seasonal positions open."],
    "Diego Romero", 58],
  ["Sports", "Local side win the derby with a late penalty", "An 89th-minute spot kick settles a tense game in front of a sold-out stadium.",
    ["A penalty converted in the 89th minute gave the home side a 2-1 win in Saturday's derby.",
      "The visitors had equalised just after the break and looked the likelier winners until a handball in the box changed the game.",
      "The result lifts the team to third place, two points behind the leaders with five matches to play."],
    "Lucas Prieto", 140],
  ["Culture", "Film festival opens with a restored silent classic", "A live orchestra will accompany the opening night screening on the main square.",
    ["The city's film festival opens on Thursday with a newly restored silent classic, screened outdoors with a live score.",
      "Organisers expect more than six thousand people on the square, and extra benches have been added along the arcades.",
      "The programme includes forty features from eighteen countries, with a retrospective devoted to women directors of the 1920s."],
    "Irene Vallejo", 300],
  ["Science", "Researchers map the seabed off the northern coast", "A three-week survey found two previously unknown underwater canyons.",
    ["A team from the marine institute has completed the most detailed survey yet of the seabed north of the harbour.",
      "Sonar data revealed two canyons more than a kilometre deep, which scientists believe act as nurseries for several fish species.",
      "The findings will feed into a proposal to extend the protected marine area next year."],
    "Paula Sanz", 620],
  ["Weather", "Warm and sunny weekend ahead, rain on Tuesday", "Temperatures will reach 24°C on Sunday before a front arrives from the west.",
    ["Expect clear skies and highs of 24°C on Sunday, the warmest day of the month so far.",
      "Clouds will build on Monday evening and rain is forecast for Tuesday, with up to 15 mm in the hills.",
      "Temperatures will drop by about six degrees midweek and recover slowly towards the following weekend."],
    "Andrés Calvo", 900],
  ["City", "Library extends opening hours through exam season", "The central library will stay open until midnight for the next three weeks.",
    ["The central library will open until midnight on weekdays and until ten on weekends through the exam period.",
      "Students asked for the change in a petition signed by more than two thousand people last month.",
      "Extra staff will be on hand, and the quiet rooms on the second floor can be booked online."],
    "Marta Ibáñez", 1300],
  ["Business", "Port authority reports record cruise arrivals", "More than 300 ships are expected this year, a quarter more than in 2025.",
    ["The port authority expects 310 cruise calls this year, the highest number in its history.",
      "Local guides and restaurants say reservations for shore excursions are already full through June.",
      "Residents' groups have asked for limits on simultaneous arrivals to ease pressure on the old town."],
    "Diego Romero", 1700],
];

const readMinutes = (body: string) => Math.max(1, Math.round(body.split(/\s+/).length / 40));

function seedStories(nowMs: number): Story[] {
  return STORY_SEEDS.map(([section, title, summary, paragraphs, author, minutesAgo], i) => {
    const body = paragraphs.join("\n\n");
    return { id: `n_${i + 1}`, title, summary, body, author, section, publishedAt: iso(nowMs - minutesAgo * 60_000), readMinutes: readMinutes(body) + 1 };
  });
}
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
  const stories = seedStories(clock.now()); // newest first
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

  /** `top` is every section; any other section name filters by section. */
  const feed = (section: string) =>
    (section === "top" ? stories : stories.filter((s) => s.section.toLowerCase() === section.toLowerCase())).slice(0, MAX_STORIES);

  app.get("/api/news/:section", (c) => c.json({ section: c.req.param("section"), items: feed(c.req.param("section")) }));

  app.post("/api/news/:section", async (c) => {
    const section = c.req.param("section");
    const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
    const nowMs = clock.now();
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim() : pick(HEADLINES);
    const text = [pick(PARAGRAPHS), pick(PARAGRAPHS), pick(PARAGRAPHS)].join("\n\n");
    const story: Story = {
      id: `n_${randomUUID().slice(0, 8)}`,
      title,
      summary: PARAGRAPHS[0]!,
      body: text,
      author: pick(AUTHORS),
      section: section === "top" ? pick(SECTIONS) : (SECTIONS.find((s) => s.toLowerCase() === section.toLowerCase()) ?? section),
      publishedAt: iso(nowMs),
      readMinutes: readMinutes(text) + 1,
    };
    stories.unshift(story);
    stories.length = Math.min(stories.length, MAX_STORIES);

    const payload = JSON.stringify({ type: "news.published", subscriptionKeys: [`news:${section}`], occurredAt: iso(nowMs) });
    try {
      await sendWebhook({ body: payload, signature: signBody(config.webhookSecret, payload) });
    } catch (err) {
      console.warn(`mock web app: webhook failed: ${(err as Error).message}`);
    }
    return c.json({ story }, 201);
  });

  return app;
}
