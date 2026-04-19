import type {
  SearchResultItem,
  ToolDefinition,
  ToolRecommendation,
} from "./types";

export function searchTools(
  query: string,
  tools: ToolDefinition[],
): SearchResultItem[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (!normalizedQuery) {
    return buildFallbackResults(tools);
  }

  const recommendations = getPatternRecommendations(query, tools);

  const results = tools
    .map((tool) => ({
      tool,
      score: scoreTool(normalizedQuery, tool),
      recommendation: recommendations.get(tool.id),
    }))
    .filter((entry) => entry.score > 0 || entry.recommendation)
    .sort((left, right) => {
      const leftRank = getResultRank(left);
      const rightRank = getResultRank(right);
      if (rightRank !== leftRank) {
        return rightRank - leftRank;
      }

      return left.tool.title.localeCompare(right.tool.title);
    });

  return results.length ? results : buildFallbackResults(tools);
}

function scoreTool(query: string, tool: ToolDefinition) {
  let score = 0;

  score = Math.max(score, scoreTerm(query, tool.title, 120, 90));

  for (const alias of tool.aliases) {
    score = Math.max(score, scoreTerm(query, alias, 95, 70));
  }

  for (const keyword of tool.keywords) {
    score = Math.max(score, scoreTerm(query, keyword, 80, 56));
  }

  score = Math.max(score, scoreTerm(query, tool.description, 48, 24));

  return score;
}

function getResultRank(entry: SearchResultItem) {
  return entry.score + (entry.recommendation?.scoreBoost ?? 0);
}

function scoreTerm(
  query: string,
  term: string,
  prefixScore: number,
  includeScore: number,
) {
  const normalizedTerm = term.toLowerCase();

  if (normalizedTerm === query) {
    return prefixScore + 18;
  }

  if (normalizedTerm.startsWith(query)) {
    return prefixScore;
  }

  if (normalizedTerm.includes(query)) {
    return includeScore;
  }

  const condensedTerm = normalizedTerm.replace(/[\s/_-]+/g, "");
  const condensedQuery = query.replace(/[\s/_-]+/g, "");
  if (condensedTerm.startsWith(condensedQuery)) {
    return includeScore - 6;
  }

  return 0;
}

function getPatternRecommendations(query: string, tools: ToolDefinition[]) {
  const recommendations = new Map<string, ToolRecommendation>();
  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();

  const addRecommendation = (recommendation: ToolRecommendation) => {
    const current = recommendations.get(recommendation.toolId);
    if (!current || recommendation.scoreBoost > current.scoreBoost) {
      recommendations.set(recommendation.toolId, recommendation);
    }
  };

  if (isJwt(trimmedQuery)) {
    addRecommendation({
      toolId: "jwt-decode",
      confidence: "high",
      reason: "JWT-like token detected",
      matchedBy: "pattern",
      scoreBoost: 1_000,
    });
  }

  if (/%[0-9a-f]{2}/i.test(trimmedQuery) && (trimmedQuery.match(/%[0-9a-f]{2}/gi)?.length ?? 0) >= 2) {
    addRecommendation({
      toolId: "url-decode",
      confidence: "high",
      reason: "URL-encoded text detected",
      matchedBy: "pattern",
      scoreBoost: 920,
    });
  }

  if (isJsonObjectOrArray(trimmedQuery)) {
    addRecommendation({
      toolId: "format-json",
      confidence: "high",
      reason: "JSON object or array detected",
      matchedBy: "pattern",
      scoreBoost: 960,
    });
  }

  if (isJsonStringLiteral(trimmedQuery)) {
    addRecommendation({
      toolId: "unescape-json",
      confidence: "high",
      reason: "Escaped JSON string detected",
      matchedBy: "pattern",
      scoreBoost: 980,
    });
  }

  if (looksLikeYaml(trimmedQuery)) {
    addRecommendation({
      toolId: "yaml-to-json",
      confidence: "high",
      reason: "YAML-like structure detected",
      matchedBy: "pattern",
      scoreBoost: 940,
    });
  }

  if (looksLikeToml(trimmedQuery)) {
    addRecommendation({
      toolId: "toml-to-json",
      confidence: "high",
      reason: "TOML-like structure detected",
      matchedBy: "pattern",
      scoreBoost: 940,
    });
  }

  if (looksLikeHtml(trimmedQuery)) {
    addRecommendation({
      toolId: "html-to-markdown",
      confidence: "high",
      reason: "HTML-like markup detected",
      matchedBy: "pattern",
      scoreBoost: 950,
    });
  } else if (looksLikeMarkdown(trimmedQuery)) {
    addRecommendation({
      toolId: "markdown-to-html",
      confidence: "medium",
      reason: "Markdown-like text detected",
      matchedBy: "pattern",
      scoreBoost: 830,
    });
  }

  if (looksLikeBase64(trimmedQuery) && !isJwt(trimmedQuery)) {
    addRecommendation({
      toolId: "base64-decode",
      confidence: "medium",
      reason: "Base64 text detected",
      matchedBy: "pattern",
      scoreBoost: 840,
    });
  }

  if (looksLikeHexString(trimmedQuery) && !looksLikeHexColor(trimmedQuery)) {
    addRecommendation({
      toolId: "hex-to-string",
      confidence: "medium",
      reason: "Hex string detected",
      matchedBy: "pattern",
      scoreBoost: 760,
    });
  }

  if (looksLikeTimestamp(trimmedQuery)) {
    addRecommendation({
      toolId: "timestamp-to-date",
      confidence: "high",
      reason: "Unix timestamp detected",
      matchedBy: "pattern",
      scoreBoost: 900,
    });
  } else if (looksLikeDateTime(trimmedQuery)) {
    addRecommendation({
      toolId: "date-to-timestamp",
      confidence: "medium",
      reason: "Date string detected",
      matchedBy: "pattern",
      scoreBoost: 780,
    });
  }

  if (looksLikeHexColor(trimmedQuery)) {
    addRecommendation({
      toolId: "hex-to-rgb",
      confidence: "high",
      reason: "Hex color detected",
      matchedBy: "pattern",
      scoreBoost: 910,
    });
  } else if (looksLikeRgb(trimmedQuery)) {
    addRecommendation({
      toolId: "rgb-to-hex",
      confidence: "high",
      reason: "RGB color detected",
      matchedBy: "pattern",
      scoreBoost: 910,
    });
  }

  if (trimmedQuery !== query && query.length > 0) {
    addRecommendation({
      toolId: "trim",
      confidence: "medium",
      reason: "Leading or trailing whitespace detected",
      matchedBy: "pattern",
      scoreBoost: 720,
    });
  }

  if (query.includes("\n") && /\bcount\b|\blines?\b/i.test(lowerQuery)) {
    addRecommendation({
      toolId: "count-lines",
      confidence: "medium",
      reason: "Multi-line input with count intent detected",
      matchedBy: "pattern",
      scoreBoost: 710,
    });
  }

  if (query.includes("\n") && /\b(duplicate|dedupe|unique)\b/i.test(lowerQuery)) {
    addRecommendation({
      toolId: "remove-duplicate-lines",
      confidence: "high",
      reason: "Duplicate-removal intent detected",
      matchedBy: "keyword",
      scoreBoost: 860,
    });
  }

  if (/\b(reverse|flip|invert)\b/i.test(lowerQuery)) {
    addRecommendation({
      toolId: query.includes("\n") ? "reverse-lines" : "reverse-string",
      confidence: "low",
      reason: "Reverse intent detected",
      matchedBy: "keyword",
      scoreBoost: 500,
    });
  }

  for (const tool of tools) {
    if (
      tool.recommendationTags?.some((tag) => lowerQuery.includes(tag.toLowerCase()))
    ) {
      addRecommendation({
        toolId: tool.id,
        confidence: "low",
        reason: `Matched recommendation tag`,
        matchedBy: "keyword",
        scoreBoost: 420 + (tool.recommendationPriority ?? 0),
      });
    }
  }

  return recommendations;
}

function isJwt(value: string) {
  if (!value.startsWith("eyJ")) {
    return false;
  }

  const parts = value.split(".");
  return (
    parts.length === 3 &&
    parts.slice(0, 2).every((part) => /^[A-Za-z0-9_-]+$/.test(part) && part.length > 4)
  );
}

function isJsonObjectOrArray(value: string) {
  return (
    (value.startsWith("{") && value.endsWith("}")) ||
    (value.startsWith("[") && value.endsWith("]"))
  );
}

function isJsonStringLiteral(value: string) {
  return value.startsWith('"') && value.endsWith('"');
}

function looksLikeYaml(value: string) {
  if (!value.includes("\n") || value.startsWith("{") || value.startsWith("[")) {
    return false;
  }

  if (!/^[\w-]+\s*:/m.test(value)) {
    return false;
  }

  return !isJsonObjectOrArray(value);
}

function looksLikeBase64(value: string) {
  return (
    value.length >= 8 &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

function looksLikeHexString(value: string) {
  return value.length >= 6 && value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value);
}

function looksLikeTimestamp(value: string) {
  return /^\d{10}(\d{3})?$/.test(value);
}

function looksLikeDateTime(value: string) {
  return !Number.isNaN(Date.parse(value)) && /[-/:T]/.test(value);
}

function looksLikeHexColor(value: string) {
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

function looksLikeRgb(value: string) {
  return /^\s*\d{1,3}(?:\s*,\s*|\s+)\d{1,3}(?:\s*,\s*|\s+)\d{1,3}\s*$/.test(value);
}

function looksLikeHtml(value: string) {
  return /<\/?[a-z][\w:-]*(?:\s[^>]*)?>/i.test(value);
}

function looksLikeMarkdown(value: string) {
  return (
    /(^|\n)(#{1,6}\s+\S|[-*]\s+\S|\d+\.\s+\S)/.test(value) ||
    /\[[^\]]+\]\([^)]+\)/.test(value) ||
    /\*\*[^*]+\*\*/.test(value)
  );
}

function looksLikeToml(value: string) {
  return (
    value.includes("=") &&
    /^[A-Za-z0-9_.-]+\s*=\s*.+$/m.test(value) &&
    !value.trim().startsWith("{")
  );
}

function buildFallbackResults(tools: ToolDefinition[]): SearchResultItem[] {
  return [...tools]
    .sort((left, right) => left.title.localeCompare(right.title))
    .map((tool) => ({ tool, score: 0 }));
}
