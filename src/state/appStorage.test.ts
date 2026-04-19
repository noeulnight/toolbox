import { beforeEach, describe, expect, it, vi } from "vitest";
import { toolRegistry } from "../features/tools/toolRegistry";
import {
  createDefaultAppState,
  loadAppState,
  persistAppState,
  updateRecentToolIds,
} from "./appStorage";

describe("appStorage", () => {
  beforeEach(() => {
    const store = new Map<string, string>();

    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
      },
    });
  });

  it("filters sensitive drafts before persisting", () => {
    const state = createDefaultAppState();
    state.toolDrafts.trim = " keep ";
    state.toolDrafts["jwt-decode"] = "secret";
    state.toolControlDrafts["tz-convert"] = { sourceTimeZone: "Asia/Seoul" };

    persistAppState(state, toolRegistry);

    const loaded = loadAppState();
    expect(loaded.toolDrafts.trim).toBe(" keep ");
    expect(loaded.toolDrafts["jwt-decode"]).toBeUndefined();
    expect(loaded.toolControlDrafts["tz-convert"]).toEqual({ sourceTimeZone: "Asia/Seoul" });
  });

  it("deduplicates recent tools", () => {
    expect(updateRecentToolIds(["trim", "format-json"], "trim")).toEqual([
      "trim",
      "format-json",
    ]);
  });

  it("provides the default tool list density", () => {
    expect(createDefaultAppState().ui.toolListDensity).toBe("comfortable");
  });
});
