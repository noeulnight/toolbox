import { useEffect, useMemo, useRef, useState } from "react";
import { SearchBar } from "./components/SearchBar";
import { SuggestionList } from "./components/SuggestionList";
import { ToolWorkspace, type ToolWorkspaceHandle } from "./components/ToolWorkspace";
import { searchTools } from "../features/tools/searchTools";
import { toolRegistry } from "../features/tools/toolRegistry";
import type { SearchResultItem, ToolGroup } from "../features/tools/types";
import { loadAppState, persistAppState, updateRecentToolIds } from "../state/appStorage";

const CATEGORY_OPTIONS: Array<"All" | ToolGroup> = [
  "All",
  "Text",
  "JSON",
  "Code Format",
  "Markup",
  "Data Convert",
  "Code Generate",
  "Encoding",
  "Date & Time",
  "Regex",
  "Color",
  "Utility",
];

export function AppShell() {
  const [appState, setAppState] = useState(loadInitialAppState);
  const [query, setQuery] = useState(() => loadAppState().ui.searchQuery);
  const [highlightedToolId, setHighlightedToolId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<"All" | ToolGroup>("All");
  const [toolListDensity, setToolListDensity] = useState(
    () => loadAppState().ui.toolListDensity,
  );
  const [areCategoriesExpanded, setAreCategoriesExpanded] = useState(false);
  const [canExpandCategories, setCanExpandCategories] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toolWorkspaceRef = useRef<ToolWorkspaceHandle | null>(null);
  const categoriesRef = useRef<HTMLDivElement | null>(null);

  const searchResults = useMemo(() => searchTools(query, toolRegistry), [query]);
  const filteredSearchResults = useMemo(() => {
    if (selectedCategory === "All") {
      return searchResults;
    }

    return searchResults.filter((item) => item.tool.group === selectedCategory);
  }, [searchResults, selectedCategory]);
  const orderedSearchResults = useMemo(
    () => orderResultsForDisplay(filteredSearchResults),
    [filteredSearchResults],
  );
  const browseResults = useMemo(() => {
    const tools =
      selectedCategory === "All"
        ? toolRegistry
        : toolRegistry.filter((tool) => tool.group === selectedCategory);

    return tools.map((tool) => ({
      tool,
      score: 0,
    }));
  }, [selectedCategory]);
  const selectedTool = useMemo(
    () => resolveActiveTool(toolRegistry, appState.activeToolId),
    [appState.activeToolId],
  );
  const resolvedHighlightedToolId = useMemo(
    () =>
      resolveHighlightedTool(
        orderedSearchResults,
        highlightedToolId,
        selectedTool?.id ?? null,
      ),
    [orderedSearchResults, highlightedToolId, selectedTool?.id],
  );

  useEffect(() => {
    persistAppState(
      {
        ...appState,
        ui: {
          ...appState.ui,
          searchQuery: query,
          toolListDensity,
        },
      },
      toolRegistry,
    );
  }, [appState, query, toolListDensity]);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        focusSearchInput(searchInputRef.current);
      }
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    function handlePopState() {
      setAppState((current) => ({
        ...current,
        activeToolId: readToolIdFromPath(),
      }));
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    function measureCategories() {
      const element = categoriesRef.current;
      if (!element) {
        return;
      }

      const styles = window.getComputedStyle(element);
      const rowGap = Number.parseFloat(styles.rowGap || styles.gap || "0") || 0;
      const firstItem = element.firstElementChild;
      const lineHeight =
        firstItem instanceof HTMLElement ? firstItem.offsetHeight : 0;
      const collapsedHeight = lineHeight > 0 ? lineHeight * 2 + rowGap : 0;
      const shouldExpand = collapsedHeight > 0 && element.scrollHeight - 1 > collapsedHeight;

      element.style.setProperty("--category-collapsed-height", `${collapsedHeight}px`);
      setCanExpandCategories(shouldExpand);
      if (!shouldExpand) {
        setAreCategoriesExpanded(false);
      }
    }

    measureCategories();
    window.addEventListener("resize", measureCategories);
    return () => window.removeEventListener("resize", measureCategories);
  }, []);

  function handleToolSelect(toolId: string) {
    pushToolSelectionPath(toolId);
    setAppState((current) => ({
      ...current,
      activeToolId: toolId,
      recentToolIds: updateRecentToolIds(current.recentToolIds, toolId),
    }));
    setHighlightedToolId(toolId);
    window.requestAnimationFrame(() => {
      toolWorkspaceRef.current?.focusPrimaryInput();
    });
  }

  function handleCategorySelect(category: "All" | ToolGroup) {
    setSelectedCategory(category);
    setQuery("");
    setHighlightedToolId(null);
  }

  function handleDraftChange(toolId: string, value: string) {
    setAppState((current) => ({
      ...current,
      toolDrafts: {
        ...current.toolDrafts,
        [toolId]: value,
      },
    }));
  }

  function handleControlChange(toolId: string, controlId: string, value: string) {
    setAppState((current) => ({
      ...current,
      toolControlDrafts: {
        ...current.toolControlDrafts,
        [toolId]: {
          ...(current.toolControlDrafts[toolId] ?? {}),
          [controlId]: value,
        },
      },
    }));
  }

  const visibleSearchResults = filteredSearchResults;
  const toolSections = buildToolSections(browseResults);

  return (
    <div className="app-shell">
      <main className="workspace-shell">
        <aside className="tool-sidebar" aria-label="Tool list">
          <div className="tool-sidebar__header">
            <div className="tool-sidebar__title-row">
              <h1 className="tool-sidebar__title">Tool List</h1>
              <div className="tool-sidebar__view-toggle" aria-label="Tool list density">
                <button
                  type="button"
                  className={`tool-sidebar__view-button${
                    toolListDensity === "comfortable" ? " is-active" : ""
                  }`}
                  onClick={() => setToolListDensity("comfortable")}
                >
                  Default
                </button>
                <button
                  type="button"
                  className={`tool-sidebar__view-button${
                    toolListDensity === "compact" ? " is-active" : ""
                  }`}
                  onClick={() => setToolListDensity("compact")}
                >
                  Compact
                </button>
              </div>
            </div>
            <SearchBar
              ref={searchInputRef}
              value={query}
              onChange={setQuery}
              onMoveSelection={(offset) =>
                moveHighlightedTool({
                  offset,
                  results: orderedSearchResults,
                  highlightedToolId: resolvedHighlightedToolId,
                  onHighlight: setHighlightedToolId,
                })
              }
              onSelectHighlighted={() => {
                if (resolvedHighlightedToolId) {
                  handleToolSelect(resolvedHighlightedToolId);
                }
              }}
              onEscape={() => {
                if (query) {
                  setQuery("");
                  return;
                }

                searchInputRef.current?.blur();
              }}
            />
            <div className="tool-sidebar__category-panel">
              <div
                ref={categoriesRef}
                className={`tool-sidebar__categories${
                  areCategoriesExpanded ? " is-expanded" : " is-collapsed"
                }`}
                aria-label="Category filters"
              >
                {CATEGORY_OPTIONS.map((category) => (
                  <button
                    key={category}
                    type="button"
                    className={`tool-sidebar__category${
                      selectedCategory === category ? " is-active" : ""
                    }`}
                    onClick={() => handleCategorySelect(category)}
                  >
                    {category}
                  </button>
                ))}
              </div>
              {canExpandCategories ? (
                <button
                  type="button"
                  className="tool-sidebar__categories-toggle"
                  onClick={() => setAreCategoriesExpanded((current) => !current)}
                >
                  {areCategoriesExpanded ? "Collapse" : "Expand"}
                </button>
              ) : null}
            </div>
          </div>
          <SuggestionList
            tools={visibleSearchResults}
            activeToolId={appState.activeToolId}
            highlightedToolId={resolvedHighlightedToolId}
            onSelect={handleToolSelect}
            query={query}
            totalCount={visibleSearchResults.length}
            density={toolListDensity}
          />
        </aside>

        <section className="tool-running" aria-label="Running tool">
          <div className="tool-running__header">
            <div className="tool-running__title-row">
              <div>
                <h2 className="tool-running__title">
                  {selectedTool ? selectedTool.title : "Tool List"}
                </h2>
              </div>
              {selectedTool ? (
                <div className="tool-running__tags">
                  <span className="tool-workspace__pill">{selectedTool.group}</span>
                  <span className="tool-workspace__pill">{selectedTool.outputMode}</span>
                  {selectedTool.sensitive ? (
                    <span className="tool-workspace__pill tool-workspace__pill--sensitive">
                      sensitive
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            {selectedTool ? (
              <p className="tool-running__description">{selectedTool.description}</p>
            ) : null}
          </div>
          {!selectedTool ? (
            <div className="tool-workspace__surface">
              <div className={`tool-browser tool-browser--${toolListDensity}`}>
                {toolSections.length ? toolSections.map(([group, items]) => (
                  <section key={group} className="tool-browser__section">
                    <div className="tool-browser__section-header">
                      <h3 className="tool-browser__section-title">{group}</h3>
                      <span className="tool-browser__section-count">{items.length}</span>
                    </div>
                    <div className="tool-browser__grid">
                      {items.map((item) => {
                        const isHighlighted = item.tool.id === resolvedHighlightedToolId;

                        return (
                          <button
                            key={item.tool.id}
                            type="button"
                            className={`tool-browser__card${
                              isHighlighted ? " is-highlighted" : ""
                            }`}
                            onClick={() => handleToolSelect(item.tool.id)}
                          >
                            <div className="tool-browser__card-header">
                              <h4 className="tool-browser__card-title">{item.tool.title}</h4>
                              <span className="tool-browser__card-badge">
                                {item.recommendation ? "Recommended" : item.tool.outputMode}
                              </span>
                            </div>
                            <p className="tool-browser__card-description">
                              {item.recommendation?.reason ?? item.tool.description}
                            </p>
                            <p className="tool-browser__card-keywords">
                              {(item.tool.aliases.length ? item.tool.aliases : item.tool.keywords)
                                .slice(0, 4)
                                .join(" · ")}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )) : (
                  <div className="empty-state">
                    <div>
                      <h2>No results found</h2>
                      <p>Try a different search term or category.</p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <ToolWorkspace
              ref={toolWorkspaceRef}
              key={selectedTool.id}
              tool={selectedTool}
              draft={appState.toolDrafts[selectedTool.id] ?? ""}
              controlDrafts={appState.toolControlDrafts[selectedTool.id] ?? {}}
              onDraftChange={handleDraftChange}
              onControlChange={handleControlChange}
            />
          )}
        </section>
      </main>
    </div>
  );
}

function resolveActiveTool(
  tools: typeof toolRegistry,
  activeToolId: string | null,
){
  if (!activeToolId) {
    return undefined;
  }

  return tools.find((tool) => tool.id === activeToolId);
}

function resolveHighlightedTool(
  results: SearchResultItem[],
  highlightedToolId: string | null,
  activeToolId: string | null,
) {
  if (!results.length) {
    return null;
  }

  if (highlightedToolId && results.some((item) => item.tool.id === highlightedToolId)) {
    return highlightedToolId;
  }

  if (activeToolId && results.some((item) => item.tool.id === activeToolId)) {
    return activeToolId;
  }

  return results[0].tool.id;
}

function moveHighlightedTool({
  offset,
  results,
  highlightedToolId,
  onHighlight,
}: {
  offset: number;
  results: SearchResultItem[];
  highlightedToolId: string | null;
  onHighlight: (toolId: string | null) => void;
}) {
  if (!results.length) {
    onHighlight(null);
    return;
  }

  const currentIndex = highlightedToolId
    ? results.findIndex((item) => item.tool.id === highlightedToolId)
    : -1;
  const nextIndex =
    currentIndex < 0
      ? 0
      : (currentIndex + offset + results.length) % results.length;

  onHighlight(results[nextIndex].tool.id);
}

function orderResultsForDisplay(results: SearchResultItem[]) {
  const grouped = new Map<ToolGroup, SearchResultItem[]>();

  for (const item of results) {
    const current = grouped.get(item.tool.group);
    if (current) {
      current.push(item);
      continue;
    }

    grouped.set(item.tool.group, [item]);
  }

  return Array.from(grouped.values()).flat();
}

function focusSearchInput(input: HTMLInputElement | null) {
  if (!input) {
    return;
  }

  input.focus();
  const cursorPosition = input.value.length;
  input.setSelectionRange(cursorPosition, cursorPosition);
}

function loadInitialAppState() {
  const state = loadAppState();
  return {
    ...state,
    activeToolId: readToolIdFromPath(),
  };
}

function readToolIdFromPath() {
  if (typeof window === "undefined") {
    return null;
  }

  const pathSegments = window.location.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));

  if (pathSegments.length !== 1) {
    return null;
  }

  const [toolId] = pathSegments;
  return toolRegistry.some((tool) => tool.id === toolId) ? toolId : null;
}

function pushToolSelectionPath(toolId: string) {
  if (typeof window === "undefined") {
    return;
  }

  const nextPath = `/${encodeURIComponent(toolId)}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const nextUrl = `${nextPath}${window.location.search}${window.location.hash}`;

  if (nextUrl !== currentUrl) {
    window.history.pushState(window.history.state, "", nextUrl);
  }
}

function buildToolSections(tools: SearchResultItem[]) {
  const grouped = new Map<ToolGroup, SearchResultItem[]>();

  for (const item of tools) {
    const current = grouped.get(item.tool.group);
    if (current) {
      current.push(item);
    } else {
      grouped.set(item.tool.group, [item]);
    }
  }

  return Array.from(grouped.entries());
}
