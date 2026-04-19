import type { ToolDefinition } from "../features/tools/types";

const STORAGE_KEY = "toolbox-state";
const STORAGE_VERSION = 1;

export type AppState = {
  version: number;
  activeToolId: string | null;
  recentToolIds: string[];
  toolDrafts: Record<string, string>;
  toolControlDrafts: Record<string, Record<string, string>>;
  ui: {
    searchQuery: string;
    toolListDensity: "comfortable" | "compact";
  };
};

export function createDefaultAppState(): AppState {
  return {
    version: STORAGE_VERSION,
    activeToolId: null,
    recentToolIds: [],
    toolDrafts: {},
    toolControlDrafts: {},
    ui: {
      searchQuery: "",
      toolListDensity: "comfortable",
    },
  };
}

export function loadAppState(): AppState {
  if (typeof window === "undefined") {
    return createDefaultAppState();
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createDefaultAppState();
    }

    const parsed = JSON.parse(raw) as Partial<AppState>;
    if (parsed.version !== STORAGE_VERSION) {
      return createDefaultAppState();
    }

    return {
      ...createDefaultAppState(),
      ...parsed,
      activeToolId: null,
      ui: {
        ...createDefaultAppState().ui,
        ...parsed.ui,
      },
    };
  } catch {
    return createDefaultAppState();
  }
}

export function persistAppState(state: AppState, tools: ToolDefinition[]) {
  if (typeof window === "undefined") {
    return;
  }

  const toolMap = new Map(tools.map((tool) => [tool.id, tool]));
  const filteredDrafts = Object.fromEntries(
    Object.entries(state.toolDrafts).filter(([toolId, value]) => {
      const tool = toolMap.get(toolId);
      return tool && !tool.sensitive && value.trim().length > 0;
    }),
  );

  const payload: AppState = {
    ...state,
    version: STORAGE_VERSION,
    toolDrafts: filteredDrafts,
  };

  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export function updateRecentToolIds(recentToolIds: string[], toolId: string) {
  return [toolId, ...recentToolIds.filter((current) => current !== toolId)].slice(0, 8);
}
