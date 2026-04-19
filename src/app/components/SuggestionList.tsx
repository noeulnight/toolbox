import { useMemo } from "react";
import type { SearchResultItem, ToolGroup } from "../../features/tools/types";

type SuggestionListProps = {
  tools: SearchResultItem[];
  activeToolId: string | null;
  highlightedToolId: string | null;
  onSelect: (toolId: string) => void;
  query: string;
  totalCount: number;
  density: "comfortable" | "compact";
};

export function SuggestionList({
  tools,
  activeToolId,
  highlightedToolId,
  onSelect,
  query,
  totalCount,
  density,
}: SuggestionListProps) {
  const groupedTools = useMemo(() => groupTools(tools), [tools]);

  return (
    <div className="suggestions">
      <div className="suggestions__header">
        <span>{query.trim() ? "Suggestions" : ""}</span>
        <span>{totalCount} results</span>
      </div>
      {groupedTools.map(([group, items]) => (
        <div className="suggestions__group" key={group}>
          <h2 className="suggestions__title">{group}</h2>
          {items.map((item) => {
            const { tool, recommendation } = item;
            const isActive = tool.id === activeToolId || tool.id === highlightedToolId;

            return (
              <button
                key={tool.id}
                type="button"
                className={`suggestion-button suggestion-button--${density}${
                  isActive ? " is-active" : ""
                }`}
                onClick={() => onSelect(tool.id)}
              >
                <span className="suggestion-button__row">
                  <span className="suggestion-button__title">{tool.title}</span>
                  <span className="suggestion-button__badge">
                    {recommendation ? "Recommended" : tool.group}
                  </span>
                </span>
                {density === "comfortable" ? (
                  <>
                    <span className="suggestion-button__desc">
                      {recommendation?.reason ?? tool.description}
                    </span>
                    <span className="suggestion-button__keywords">
                      {(tool.aliases.length ? tool.aliases : tool.keywords)
                        .slice(0, 4)
                        .join(" · ")}
                    </span>
                  </>
                ) : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function groupTools(tools: SearchResultItem[]) {
  const grouped = new Map<ToolGroup, SearchResultItem[]>();

  for (const item of tools) {
    const { tool } = item;
    const current = grouped.get(tool.group);
    if (current) {
      current.push(item);
    } else {
      grouped.set(tool.group, [item]);
    }
  }

  return Array.from(grouped.entries());
}
