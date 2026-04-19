import { describe, expect, it } from "vitest";
import { searchTools } from "./searchTools";
import { toolRegistry } from "./toolRegistry";

describe("searchTools", () => {
  it("prefers title prefix matches", () => {
    const results = searchTools("trim", toolRegistry);
    expect(results[0]?.tool.id).toBe("trim");
  });

  it("matches aliases and keywords", () => {
    expect(searchTools("token inspect", toolRegistry)[0]?.tool.id).toBe("jwt-decode");
    expect(searchTools("stylesheet", toolRegistry)[0]?.tool.id).toBe("format-css");
    expect(searchTools("timezone convert", toolRegistry)[0]?.tool.id).toBe("tz-convert");
  });

  it("returns the full registry when query is empty", () => {
    expect(searchTools("", toolRegistry)).toHaveLength(toolRegistry.length);
  });

  it("falls back to simple tool listing when nothing matches", () => {
    const results = searchTools("zzzxxyyqqq", toolRegistry);
    expect(results).toHaveLength(toolRegistry.length);
    expect(results[0]?.tool.title).toBe("Base64 Decode");
  });

  it("promotes JWT-like input to JWT decode", () => {
    const results = searchTools(
      "eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoiVG9vbGJveCJ9.signature",
      toolRegistry,
    );
    expect(results[0]?.tool.id).toBe("jwt-decode");
    expect(results[0]?.recommendation?.reason).toContain("JWT-like");
  });

  it("promotes encoded content by pattern", () => {
    expect(searchTools("https%3A%2F%2Fexample.com", toolRegistry)[0]?.tool.id).toBe(
      "url-decode",
    );
    expect(searchTools('{"a":1}', toolRegistry)[0]?.tool.id).toBe("format-json");
    expect(searchTools("a: 1\nb: 2", toolRegistry)[0]?.tool.id).toBe("yaml-to-json");
    expect(searchTools("<div><strong>Hello</strong></div>", toolRegistry)[0]?.tool.id).toBe(
      "html-to-markdown",
    );
    expect(searchTools("# Hello\n\n- one", toolRegistry)[0]?.tool.id).toBe(
      "markdown-to-html",
    );
    expect(searchTools('name = "Toolbox"\ncount = 1', toolRegistry)[0]?.tool.id).toBe(
      "toml-to-json",
    );
  });

  it("recommends JSON tools from structure without parsing the input", () => {
    expect(searchTools('{"a":}', toolRegistry)[0]?.tool.id).toBe("format-json");
    expect(searchTools('"unterminated escape \\x"', toolRegistry)[0]?.tool.id).toBe(
      "unescape-json",
    );
  });

  it("promotes timestamp and color patterns", () => {
    expect(searchTools("1702400391", toolRegistry)[0]?.tool.id).toBe("timestamp-to-date");
    expect(searchTools("#51cf75", toolRegistry)[0]?.tool.id).toBe("hex-to-rgb");
    expect(searchTools("81,207,117", toolRegistry)[0]?.tool.id).toBe("rgb-to-hex");
  });

  it("recommends trim for surrounding whitespace", () => {
    expect(searchTools("  padded  ", toolRegistry)[0]?.tool.id).toBe("trim");
  });

  it("finds duplicate-removal tool by keyword intent", () => {
    expect(searchTools("remove duplicate lines", toolRegistry)[0]?.tool.id).toBe(
      "remove-duplicate-lines",
    );
  });
});
