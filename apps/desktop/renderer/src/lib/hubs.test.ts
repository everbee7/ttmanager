import { beforeEach, describe, expect, it, vi } from "vitest";
import { HUBS, hubOf, lastTab, rememberTab } from "./hubs";

describe("hubs", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
  });

  it("knows which pages belong together, and leaves the others alone", () => {
    expect(hubOf("/timer")?.id).toBe("clock");
    expect(hubOf("/veditor")?.id).toBe("studio");
    for (const path of ["/", "/timeline", "/tasks", "/calendar", "/notes", "/worklog", "/settings"]) expect(hubOf(path)).toBeNull();
  });

  it("opens where it was left", () => {
    const clock = HUBS[0];
    expect(lastTab(clock)).toBe("/alarms");
    rememberTab("/reminders");
    rememberTab("/tasks");
    expect(lastTab(clock)).toBe("/reminders");
    localStorage.setItem("tt.hub.clock", "/gone");
    expect(lastTab(clock)).toBe("/alarms");
  });
});
