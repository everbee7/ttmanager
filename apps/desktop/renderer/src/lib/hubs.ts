/** Pages that belong together share one place in the menu and a row of tabs. */
export type HubTab = { to: string; label: string };
export type Hub = { id: string; label: string; tabs: HubTab[] };

export const HUBS: Hub[] = [
  { id: "clock", label: "Clock", tabs: [{ to: "/alarms", label: "Alarms" }, { to: "/timer", label: "Timer" }, { to: "/reminders", label: "Reminders" }, { to: "/clock", label: "World clock" }] },
  { id: "studio", label: "Studio", tabs: [{ to: "/record", label: "Record" }, { to: "/veditor", label: "VEditor" }, { to: "/transcripts", label: "Transcripts" }] },
  { id: "ai", label: "AI", tabs: [{ to: "/humanize", label: "Humanize" }, { to: "/simplify", label: "Simplify" }, { to: "/chat", label: "Chat" }] },
  { id: "tools", label: "Tools", tabs: [{ to: "/windows", label: "Windows" }, { to: "/colors", label: "Colors" }, { to: "/qr", label: "QR code" }, { to: "/authenticator", label: "Authenticator" }, { to: "/internet", label: "Internet" }] }
];

export const hubOf = (path: string) => HUBS.find((hub) => hub.tabs.some((tab) => tab.to === path)) ?? null;

const key = (id: string) => `tt.hub.${id}`;

/** The tab of a hub that was open last, or its first one. */
export function lastTab(hub: Hub) {
  try {
    const saved = localStorage.getItem(key(hub.id));
    if (hub.tabs.some((tab) => tab.to === saved)) return saved!;
  } catch {
    // Storage can be unavailable; the first tab does.
  }
  return hub.tabs[0].to;
}

export function rememberTab(path: string) {
  const hub = hubOf(path);
  try {
    if (hub) localStorage.setItem(key(hub.id), path);
  } catch {
    // Not kept, then.
  }
}
