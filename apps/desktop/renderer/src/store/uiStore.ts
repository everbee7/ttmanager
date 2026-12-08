import { create } from "zustand";

type ThemeMode = "light" | "dark" | "system";
/** Pages whose right-hand details panel can be put away. */
export type SidePanelPage = "tasks" | "calendar";

type UiState = {
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  theme: ThemeMode;
  sidePanels: Record<SidePanelPage, boolean>;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setTheme: (theme: ThemeMode) => void;
  setSidePanel: (page: SidePanelPage, open: boolean) => void;
};

const PANELS_KEY = "tt.sidePanels";

function loadSidePanels(): Record<SidePanelPage, boolean> {
  const fallback = { tasks: true, calendar: true };
  try {
    const saved = JSON.parse(window.localStorage.getItem(PANELS_KEY) ?? "{}") as Partial<Record<SidePanelPage, unknown>>;
    return { tasks: saved.tasks !== false, calendar: saved.calendar !== false };
  } catch {
    return fallback;
  }
}

export const useUiStore = create<UiState>((set) => ({
  sidebarCollapsed: false,
  commandPaletteOpen: false,
  theme: "system",
  sidePanels: loadSidePanels(),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setTheme: (theme) => set({ theme }),
  setSidePanel: (page, open) => set((state) => {
    const sidePanels = { ...state.sidePanels, [page]: open };
    try {
      // Remembered, so the page opens the way it was left.
      window.localStorage.setItem(PANELS_KEY, JSON.stringify(sidePanels));
    } catch {
      // Storage can be unavailable; the choice then lasts for this run only.
    }
    return { sidePanels };
  })
}));
