import { ArrowRight, Newspaper, Zap } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type EventLogEntry } from "../api.ts";
import { pairPushLatencies } from "../lib/events.ts";
import { formatLatency } from "../lib/format.ts";
import { ErrorBanner, Spinner } from "../ui/Common.tsx";
import { errorMessage, usePolling } from "../ui/hooks.ts";
import { useToast } from "../ui/Toast.tsx";

const BADGES: Record<string, { label: string; tone: string }> = {
  "event.received": { label: "Event received", tone: "blue" },
  "snapshot.resolved": { label: "Resolved", tone: "indigo" },
  "snapshot.unchanged": { label: "Unchanged", tone: "gray" },
  "push.scheduled": { label: "Push queued", tone: "amber" },
  "push.sent": { label: "Push sent", tone: "green" },
  "push.failed": { label: "Push failed", tone: "red" },
  "snapshot.fetched": { label: "Fetched", tone: "teal" },
  "snapshot.not_modified": { label: "Not modified", tone: "gray" },
  "screen.opened": { label: "Screen opened", tone: "teal" },
  "device.paired": { label: "Paired", tone: "green" },
  "device.revoked": { label: "Unpaired", tone: "red" },
  "definition.published": { label: "Published", tone: "purple" },
};

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString([], { hour12: false });
};

function detailChips(detail: Record<string, unknown>): string[] {
  return Object.entries(detail ?? {})
    .filter(([, v]) => v !== null && ["string", "number", "boolean"].includes(typeof v))
    .slice(0, 5)
    .map(([k, v]) => {
      const s = String(v);
      return `${k}: ${s.length > 36 ? s.slice(0, 35) + "…" : s}`;
    });
}

export function ActivityPage() {
  const toast = useToast();
  const [deviceId, setDeviceId] = useState("");
  const [guest, setGuest] = useState("");
  const [headline, setHeadline] = useState("");
  const [sending, setSending] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const events = usePolling((signal) => api.events({ deviceId: deviceId || undefined, limit: 100 }, signal), 3000, [deviceId]);
  const devices = usePolling((signal) => api.devices(signal), 10_000);

  const names = useMemo(() => new Map((devices.data ?? []).map((d) => [d.id, d.name])), [devices.data]);
  const latencies = useMemo(() => pairPushLatencies(events.data ?? []), [events.data]);
  const byPush = useMemo(() => new Map(latencies.map((l) => [l.pushId, l])), [latencies]);
  const byFetch = useMemo(() => new Map(latencies.map((l) => [l.fetchId, l])), [latencies]);

  // Highlight events that arrive after the first load.
  const seen = useRef<Set<EventLogEntry["id"]> | null>(null);
  const [fresh, setFresh] = useState<Set<EventLogEntry["id"]>>(new Set());
  useEffect(() => {
    if (!events.data) return;
    const ids = new Set(events.data.map((e) => e.id));
    if (seen.current) {
      const added = [...ids].filter((id) => !seen.current!.has(id));
      if (added.length) {
        setFresh((f) => new Set([...f, ...added]));
        setTimeout(() => setFresh((f) => new Set([...f].filter((id) => !added.includes(id)))), 3000);
      }
    }
    seen.current = ids;
  }, [events.data]);
  useEffect(() => {
    seen.current = null; // a different filter is a different list, not "new" events
  }, [deviceId]);

  const simulate = async () => {
    setSending(true);
    try {
      const r = await api.createBooking(guest.trim() || undefined);
      const who = typeof r.booking?.guest === "string" ? r.booking.guest : "a guest";
      toast.push("success", `Booking created for ${who}. Watch the timeline below.`);
      events.reload();
    } catch (e) {
      toast.push("error", errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const publishNews = async () => {
    setPublishing(true);
    try {
      const r = await api.createNews(headline.trim() || undefined);
      const title = typeof r.story?.title === "string" ? r.story.title : "a story";
      toast.push("success", `Published “${title}”. Watch the timeline below.`);
      events.reload();
    } catch (e) {
      toast.push("error", errorMessage(e));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p className="muted">Every step from a data change to a widget refresh on the phone, live.</p>
        </div>
      </div>

      <div className="simulate">
        <div className="simulate-text">
          <h2>See it work</h2>
          <p>Create a booking or publish a news story in the demo web app. Watch it travel through the pipeline, then check the widget on your phone. Tap a headline there and the opened screen shows up below.</p>
          <div className="pipeline">
            <span>Booking</span><ArrowRight size={14} /><span>Event</span><ArrowRight size={14} /><span>Resolve</span><ArrowRight size={14} /><span>Push</span><ArrowRight size={14} /><span>Widget fetches</span>
          </div>
        </div>
        <div className="simulate-action">
          <input className="input" placeholder="Guest name (optional)" value={guest} onChange={(e) => setGuest(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void simulate()} />
          <button className="btn btn-primary btn-xl" onClick={simulate} disabled={sending}><Zap size={18} /> Simulate a booking</button>
          <input className="input" placeholder="Headline (optional)" value={headline} onChange={(e) => setHeadline(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void publishNews()} />
          <button className="btn btn-xl" onClick={publishNews} disabled={publishing}><Newspaper size={18} /> Publish a news story</button>
        </div>
      </div>

      <div className="filter-bar">
        <label className="ctl">Device
          <select className="input input-small" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">All devices</option>
            {(devices.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <span className="muted small live-dot">Refreshing every 3 s</span>
      </div>

      <ErrorBanner error={events.error} onRetry={events.reload} />
      {events.loading && !events.data && <Spinner label="Loading events…" />}
      {events.data && events.data.length === 0 && <div className="empty"><h3>Nothing yet</h3><p>Press “Simulate a booking” or “Publish a news story” to generate some activity.</p></div>}

      <ul className="timeline">
        {(events.data ?? []).map((e) => {
          const badge = BADGES[e.type] ?? { label: e.type, tone: "gray" };
          const push = byPush.get(e.id);
          const fetch = byFetch.get(e.id);
          const chips = detailChips(e.detail);
          return (
            <li key={e.id} className={`event${fresh.has(e.id) ? " is-fresh" : ""}`}>
              <span className="event-time mono">{time(e.at)}</span>
              <span className={`badge badge-${badge.tone}`}>{badge.label}</span>
              <div className="event-body">
                <div className="event-line">
                  {e.deviceId && <span className="event-device">{names.get(e.deviceId) ?? e.deviceId}</span>}
                  {e.definitionId && <span className="muted">{e.definitionId}{e.family ? ` · ${e.family.replace("system", "")}` : ""}</span>}
                  {e.type === "screen.opened" && typeof e.detail?.screen === "string" && <span className="event-screen">screen: {e.detail.screen}</span>}
                  {push && <span className="latency" title="Time from push sent to the next snapshot fetch on that device">push → fetch {formatLatency(push.ms)}</span>}
                  {fetch && <span className="latency latency-soft">{formatLatency(fetch.ms)} after push</span>}
                </div>
                {chips.length > 0 && <div className="event-detail">{chips.map((c) => <span key={c}>{c}</span>)}</div>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
