import bookingsToday from "../templates/bookings-today.json" with { type: "json" };
import nextArrival from "../templates/next-arrival.json" with { type: "json" };
import revenueGauge from "../templates/revenue-gauge.json" with { type: "json" };
import newsReader from "../templates/news-reader.json" with { type: "json" };
import weather from "../templates/weather.json" with { type: "json" };
import hnReader from "../templates/hn-reader.json" with { type: "json" };
import cryptoPrice from "../templates/crypto-price.json" with { type: "json" };
import habitTracker from "../templates/habit-tracker.json" with { type: "json" };
import water from "../templates/water.json" with { type: "json" };
import daysSince from "../templates/days-since.json" with { type: "json" };
import mood from "../templates/mood.json" with { type: "json" };
import type { WidgetDefinition } from "./types.ts";

/** Starter definitions shown in the builder. Each is a valid authored WidgetDefinition. */
export const TEMPLATES = [newsReader, weather, hnReader, cryptoPrice, habitTracker, water, daysSince, mood, bookingsToday, nextArrival, revenueGauge] as unknown as WidgetDefinition[];
