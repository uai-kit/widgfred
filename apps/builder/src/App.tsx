import { Activity, LayoutGrid, Smartphone, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ActivityPage } from "./pages/ActivityPage.tsx";
import { DevicesPage } from "./pages/DevicesPage.tsx";
import { EditorPage } from "./pages/EditorPage.tsx";
import { WidgetsPage } from "./pages/WidgetsPage.tsx";
import { ToastProvider } from "./ui/Toast.tsx";

type Route = { page: "widgets"; id?: string } | { page: "devices" } | { page: "activity" };

/** Tiny hash router: #/widgets, #/widgets/<id>, #/devices, #/activity. No library needed. */
export function parseRoute(hash: string): Route {
  const [, page, id] = hash.replace(/^#/, "").split("/");
  if (page === "devices") return { page: "devices" };
  if (page === "activity") return { page: "activity" };
  return { page: "widgets", id: id ? decodeURIComponent(id) : undefined };
}

function useRoute(): [Route, (hash: string) => void] {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [route, (hash) => { location.hash = hash; }];
}

const NAV: { page: Route["page"]; label: string; icon: LucideIcon }[] = [
  { page: "widgets", label: "Widgets", icon: LayoutGrid },
  { page: "devices", label: "Devices", icon: Smartphone },
  { page: "activity", label: "Activity", icon: Activity },
];

export function App() {
  const [route, go] = useRoute();
  const editing = route.page === "widgets" && route.id !== undefined;
  return (
    <ToastProvider>
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <span className="logo" aria-hidden><i /><i /><i /></span>
            <strong>widgfred</strong>
          </div>
          <span className="tagline">Design iOS widgets on the web. Bind them to live data. Push them to iPhones.</span>
        </header>
        <div className="shell">
          <nav className={`sidenav${editing ? " is-compact" : ""}`} aria-label="Main">
            {NAV.map(({ page, label, icon: Icon }) => (
              <a key={page} href={`#/${page}`} className={route.page === page ? "is-on" : ""} title={label}>
                <Icon size={18} /><span>{label}</span>
              </a>
            ))}
          </nav>
          <div className="content" data-focus-fallback="">
            {route.page === "widgets" && route.id === undefined && <WidgetsPage onOpen={(id) => go(`#/widgets/${encodeURIComponent(id)}`)} />}
            {route.page === "widgets" && route.id !== undefined && <EditorPage key={route.id} id={route.id} onBack={() => go("#/widgets")} />}
            {route.page === "devices" && <DevicesPage />}
            {route.page === "activity" && <ActivityPage />}
          </div>
        </div>
      </div>
    </ToastProvider>
  );
}
