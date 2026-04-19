export type ToolGroup =
  | "Text"
  | "JSON"
  | "Code Format"
  | "Markup"
  | "Data Convert"
  | "Code Generate"
  | "Encoding"
  | "Date & Time"
  | "Regex"
  | "Color"
  | "Utility";

export type ToolOutputMode = "text" | "json" | "structured";

export type ToolMetaItem = {
  label: string;
  value: string;
};

export type ToolControlOption = {
  label: string;
  value: string;
};

export type ToolControlDefinition = {
  id: string;
  label: string;
  type: "select" | "number";
  defaultValue: string;
} & (
  | {
      type: "select";
      options: ToolControlOption[];
    }
  | {
      type: "number";
      min?: number;
      max?: number;
      step?: number;
      inputMode?: "numeric";
    }
);

export type ToolResult = {
  status: "idle" | "success" | "error";
  output: string;
  errorMessage?: string;
  meta?: ToolMetaItem[];
};

export type ToolDefinition = {
  id: string;
  title: string;
  group: ToolGroup;
  aliases: string[];
  keywords: string[];
  recommendationTags?: string[];
  recommendationPriority?: number;
  description: string;
  inputMode: "single-line" | "multi-line";
  outputMode: ToolOutputMode;
  example: string;
  sensitive: boolean;
  debounceMs?: number;
  controls?: ToolControlDefinition[];
  buildInput?: (draft: string, controls: Record<string, string>) => string;
  run: (input: string) => ToolResult;
};

export type ToolRunSuccess = {
  output: string;
  meta?: ToolMetaItem[];
};

export type ToolRecommendation = {
  toolId: string;
  confidence: "high" | "medium" | "low";
  reason: string;
  matchedBy: "pattern" | "keyword" | "alias" | "title";
  scoreBoost: number;
};

export type SearchResultItem = {
  tool: ToolDefinition;
  score: number;
  recommendation?: ToolRecommendation;
};
