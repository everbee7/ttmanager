import { create } from "zustand";

/** Pages whose right-hand details panel can be put away. */
export type SidePanelPage = "tasks" | "calendar";

type UiState = {
  sidebarCollapsed: boolean;
  commandPaletteOpen: boolean;
  sidePanels: Record<SidePanelPage, boolean>;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setCommandPaletteOpen: (open: boolean) => void;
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
  sidePanels: loadSidePanels(),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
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
