import bookingsToday from "../templates/bookings-today.json" with { type: "json" };
import nextArrival from "../templates/next-arrival.json" with { type: "json" };
import revenueGauge from "../templates/revenue-gauge.json" with { type: "json" };
import newsReader from "../templates/news-reader.json" with { type: "json" };
import type { WidgetDefinition } from "./types.ts";

/** Starter definitions shown in the builder. Each is a valid authored WidgetDefinition. */
export const TEMPLATES = [newsReader, bookingsToday, nextArrival, revenueGauge] as unknown as WidgetDefinition[];
