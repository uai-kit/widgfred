import type { DataSource } from "./types.ts";
import type { BookingsSourceDeps } from "./bookingsToday.ts";

export interface Story {
  id: string;
  title: string;
  summary: string;
  /** Paragraphs separated by a blank line (`\n\n`). */
  body: string;
  author: string;
  section: string;
  /** ISO 8601 */
  publishedAt: string;
  readMinutes: number;
}

export interface NewsTop {
  source: string;
  /** Newest first, at most 20. */
  items: Story[];
}

export const NEWS_SOURCE_NAME = "Widgfred Daily";
export const MAX_STORIES = 20;

const SCHEMA = {
  type: "object",
  required: ["source", "items"],
  properties: {
    source: { type: "string", description: "Name of the publication" },
    items: {
      type: "array",
      description: "Newest first, at most 20",
      items: {
        type: "object",
        required: ["id", "title", "summary", "body", "author", "section", "publishedAt", "readMinutes"],
        properties: {
          id: { type: "string" },
          title: { type: "string" },
          summary: { type: "string", description: "One or two sentences" },
          body: { type: "string", description: "Paragraphs separated by a blank line" },
          author: { type: "string" },
          section: { type: "string", description: "City, Business, Sports, Culture, Science or Weather" },
          publishedAt: { type: "string", format: "date-time" },
          readMinutes: { type: "integer" },
        },
      },
    },
  },
} as const;

function sample(): NewsTop {
  const now = Date.now();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const items: Story[] = [
    {
      id: "n_sample_1", section: "City", author: "Marta Ibáñez", publishedAt: ago(12), readMinutes: 3,
      title: "Old town trams return after two years of works",
      summary: "Line 4 reopens on Monday with step-free stops and a ten-minute frequency.",
      body: "The restored Line 4 will carry its first passengers on Monday morning, ending two years of detours through the old town.\n\n" +
        "The council says every stop is now step-free and that trams will run every ten minutes between seven and ten at night.\n\n" +
        "Shopkeepers along the route, who lost an estimated third of their footfall during the works, are planning a week of discounts to welcome riders back.",
    },
    {
      id: "n_sample_2", section: "Business", author: "Diego Romero", publishedAt: ago(55), readMinutes: 4,
      title: "Hotel bookings for the spring season are up 14%",
      summary: "Coastal hotels report the strongest advance sales in five years.",
      body: "Advance bookings for March to May are 14% above last year, according to figures published by the regional hotel association.\n\n" +
        "Operators credit new direct flights and a longer shoulder season, with Easter week already close to sold out in most coastal towns.\n\n" +
        "Analysts warn that staffing remains the main constraint: many hotels still have a quarter of their seasonal positions open.",
    },
    {
      id: "n_sample_3", section: "Sports", author: "Lucas Prieto", publishedAt: ago(140), readMinutes: 2,
      title: "Local side win the derby with a late penalty",
      summary: "A 89th-minute spot kick settles a tense game in front of a sold-out stadium.",
      body: "A penalty converted in the 89th minute gave the home side a 2-1 win in Saturday's derby.\n\n" +
        "The visitors had equalised just after the break and looked the likelier winners until a handball in the box changed the game.\n\n" +
        "The result lifts the team to third place, two points behind the leaders with five matches to play.",
    },
    {
      id: "n_sample_4", section: "Culture", author: "Irene Vallejo", publishedAt: ago(300), readMinutes: 5,
      title: "Film festival opens with a restored silent classic",
      summary: "A live orchestra will accompany the opening night screening on the main square.",
      body: "The city's film festival opens on Thursday with a newly restored silent classic, screened outdoors with a live score.\n\n" +
        "Organisers expect more than six thousand people on the square, and extra benches have been added along the arcades.\n\n" +
        "The programme includes forty features from eighteen countries, with a retrospective devoted to women directors of the 1920s.",
    },
    {
      id: "n_sample_5", section: "Science", author: "Dr. Paula Sanz", publishedAt: ago(620), readMinutes: 6,
      title: "Researchers map the seabed off the northern coast",
      summary: "A three-week survey found two previously unknown underwater canyons.",
      body: "A team from the marine institute has completed the most detailed survey yet of the seabed north of the harbour.\n\n" +
        "Sonar data revealed two canyons more than a kilometre deep, which scientists believe act as nurseries for several fish species.\n\n" +
        "The findings will feed into a proposal to extend the protected marine area next year.",
    },
    {
      id: "n_sample_6", section: "Weather", author: "Andrés Calvo", publishedAt: ago(900), readMinutes: 2,
      title: "Warm and sunny weekend ahead, rain on Tuesday",
      summary: "Temperatures will reach 24°C on Sunday before a front arrives from the west.",
      body: "Expect clear skies and highs of 24°C on Sunday, the warmest day of the month so far.\n\n" +
        "Clouds will build on Monday evening and rain is forecast for Tuesday, with up to 15 mm in the hills.\n\n" +
        "Temperatures will drop by about six degrees midweek and recover slowly towards the following weekend.",
    },
    {
      id: "n_sample_7", section: "City", author: "Marta Ibáñez", publishedAt: ago(1300), readMinutes: 3,
      title: "Library extends opening hours through exam season",
      summary: "The central library will stay open until midnight for the next three weeks.",
      body: "The central library will open until midnight on weekdays and until ten on weekends through the exam period.\n\n" +
        "Students asked for the change in a petition signed by more than two thousand people last month.\n\n" +
        "Extra staff will be on hand, and the quiet rooms on the second floor can be booked online.",
    },
  ];
  return { source: NEWS_SOURCE_NAME, items };
}

export function createNewsTopSource({ webAppUrl, serviceToken, fetch, timeoutMs }: BookingsSourceDeps): DataSource {
  return {
    ref: "ds_news_top",
    title: "News: top stories",
    description: "The latest stories of the publication, newest first (up to 20), with full text for article screens.",
    schema: SCHEMA,
    get sample() {
      return sample();
    },
    async fetch({ user, params }) {
      const section = params.section;
      if (typeof section !== "string" || !section) throw new Error("param `section` is required");
      // Same acting-user pattern as bookings: service credential + who we act for.
      const res = await fetch(`${webAppUrl}/api/news/${encodeURIComponent(section)}`, {
        headers: { Authorization: `Bearer ${serviceToken}`, "X-Acting-User": user.id },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`web app answered ${res.status}`);
      const body = (await res.json()) as { items?: Story[] };
      return { source: NEWS_SOURCE_NAME, items: (body.items ?? []).slice(0, MAX_STORIES) } satisfies NewsTop;
    },
    subscriptionKeys: (params) => [`news:${params.section}`],
  };
}
