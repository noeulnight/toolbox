import { describe, expect, it } from "vitest";
import { toolRegistry } from "./toolRegistry";

function getTool(toolId: string) {
  const tool = toolRegistry.find((entry) => entry.id === toolId);
  if (!tool) {
    throw new Error(`Missing tool: ${toolId}`);
  }
  return tool;
}

describe("toolRegistry", () => {
  it("includes the extended transform tools", () => {
    [
      "html-to-pug",
      "markdown-to-pug",
      "pug-to-html",
      "pug-to-markdown",
      "json-to-big-query",
      "json-to-go-bson",
      "json-to-go-struct",
      "json-to-graphql",
      "json-to-jsdoc",
      "json-to-json-schema",
      "json-to-kotlin",
      "json-to-toml",
      "json-to-typescript-interface",
      "json-to-typescript-type",
      "toml-to-json",
      "toml-to-yaml",
      "yaml-to-toml",
      "slugify",
      "csv-to-json",
      "json-to-csv",
      "regex-test",
      "query-string-parse",
      "query-string-stringify",
      "html-entity-encode",
      "html-entity-decode",
      "cron-parse",
      "uuid-generate",
      "hash-generator",
      "diff-text",
      "json-path",
    ].forEach((toolId) => {
      expect(getTool(toolId).id).toBe(toolId);
    });
  });

  it("runs representative tools successfully", () => {
    expect(getTool("trim").run("  hi  ")).toMatchObject({
      status: "success",
      output: "hi",
      meta: [
        { label: "Input Length", value: "6" },
        { label: "Output Length", value: "2" },
        { label: "Removed", value: "4" },
      ],
    });
    expect(getTool("format-json").run('{"a":1}')).toMatchObject({
      status: "success",
      output: '{\n  "a": 1\n}',
      meta: [
        { label: "Input Length", value: "7" },
        { label: "Output Length", value: "12" },
        { label: "Delta", value: "5" },
      ],
    });
    expect(getTool("yaml-to-json").run("a: 1")).toMatchObject({
      status: "success",
      output: '{\n  "a": 1\n}',
    });
    expect(getTool("css-to-js-object").run("font-size: 14px;\nbackground-color: #111827;"))
      .toMatchObject({
        status: "success",
        output: '{\n  "fontSize": "14px",\n  "backgroundColor": "#111827"\n}',
      });
    expect(getTool("string-to-json").run("hello\ntoolbox")).toMatchObject({
      status: "success",
      output: '"hello\\ntoolbox"',
    });
    expect(getTool("json-to-string").run('"hello\\ntoolbox"')).toMatchObject({
      status: "success",
      output: "hello\ntoolbox",
    });
    expect(getTool("markdown-to-html").run("# Hello\n\n- one\n- two")).toMatchObject({
      status: "success",
      output: "<h1>Hello</h1>\n<ul>\n<li>one</li>\n<li>two</li>\n</ul>",
    });
    expect(
      getTool("html-to-markdown").run("<h1>Hello</h1><p><strong>Toolbox</strong></p>"),
    ).toMatchObject({
      status: "success",
      output: "# Hello\n\n**Toolbox**",
    });
    expect(
      getTool("html-to-jsx").run('<label class="field" for="name">Name</label><input />'),
    ).toMatchObject({
      status: "success",
      output: '<div>\n  <label className="field" htmlFor="name">Name</label><input />\n</div>\n',
    });
    expect(getTool("html-to-pug").run('<div class="card"><h1>Hello</h1></div>')).toMatchObject({
      status: "success",
      output: "div.card\n  h1 Hello",
    });
    expect(getTool("markdown-to-pug").run("# Hello")).toMatchObject({
      status: "success",
      output: "h1 Hello",
    });
    expect(getTool("pug-to-html").run("div.card\n  h1 Hello")).toMatchObject({
      status: "success",
      output: '<div class="card"><h1>Hello</h1></div>',
    });
    expect(getTool("pug-to-markdown").run("h1 Hello\np Toolbox")).toMatchObject({
      status: "success",
      output: "# Hello\n\nToolbox",
    });
    expect(getTool("string-to-regex").run("foo,bar,baz")).toMatchObject({
      status: "success",
      output: "/(foo|ba(r|z))/g",
    });
    expect(getTool("string-to-regex").run("foo,bar,baz|||gi")).toMatchObject({
      status: "success",
      output: "/(foo|ba(r|z))/gi",
    });
    const colorResult = getTool("string-to-color").run("toolbox");
    expect(colorResult.status).toBe("success");
    expect(colorResult.output).toMatch(/^#[0-9A-F]{6}$/);
    expect(getTool("string-to-color").run("toolbox|||rgb")).toMatchObject({
      status: "success",
      output: expect.stringMatching(/^\d+,\d+,\d+$/),
    });
    expect(getTool("json-to-typescript-interface").run('{"name":"Toolbox","count":1}'))
      .toMatchObject({
        status: "success",
        output: 'interface Root {\n  name: string;\n  count: number;\n}',
      });
    expect(getTool("json-to-typescript-type").run('{"name":"Toolbox","count":1}')).toMatchObject({
      status: "success",
      output: 'type Root = {\n  name: string;\n  count: number;\n}',
    });
    expect(getTool("json-to-json-schema").run('{"name":"Toolbox","count":1}').output).toContain(
      '"$schema": "https://json-schema.org/draft/2020-12/schema"',
    );
    expect(getTool("json-to-graphql").run('{"name":"Toolbox","count":1}').output).toContain(
      "type Root",
    );
    expect(getTool("json-to-kotlin").run('{"name":"Toolbox","count":1}').output).toContain(
      "data class Root",
    );
    expect(getTool("json-to-go-struct").run('{"name":"Toolbox","count":1}').output).toContain(
      "type Root struct",
    );
    expect(getTool("json-to-go-bson").run('{"name":"Toolbox","count":1}').output).toContain(
      "bson.M{",
    );
    expect(getTool("json-to-jsdoc").run('{"name":"Toolbox","count":1}').output).toContain(
      "@typedef {Object} Root",
    );
    expect(getTool("json-to-big-query").run('{"name":"Toolbox","count":1}').output).toContain(
      '"name": "name"',
    );
    expect(getTool("json-to-toml").run('{"name":"Toolbox","count":1}')).toMatchObject({
      status: "success",
      output: 'name = "Toolbox"\ncount = 1',
    });
    expect(getTool("toml-to-json").run('name = "Toolbox"\ncount = 1')).toMatchObject({
      status: "success",
      output: '{\n  "name": "Toolbox",\n  "count": 1\n}',
    });
    expect(getTool("toml-to-yaml").run('name = "Toolbox"\ncount = 1').output).toContain(
      "name: Toolbox",
    );
    expect(getTool("yaml-to-toml").run("name: Toolbox\ncount: 1").output).toContain(
      'name = "Toolbox"',
    );
    expect(getTool("base64-encode").run("toolbox")).toMatchObject({
      status: "success",
      output: "dG9vbGJveA==",
    });
    expect(getTool("url-decode").run("https%3A%2F%2Fexample.com")).toMatchObject({
      status: "success",
      output: "https://example.com",
    });
    expect(getTool("date-to-timestamp").run("2001-05-22 11:22:00").status).toBe(
      "success",
    );
    expect(
      getTool("tz-convert").run("2026-04-19 12:00 | Asia/Seoul | UTC"),
    ).toMatchObject({
      status: "success",
      output: "2026-04-19 03:00:00 (UTC)",
      meta: [
        { label: "Source TZ", value: "Asia/Seoul" },
        { label: "Target TZ", value: "UTC" },
        { label: "UTC", value: "2026-04-19T03:00:00.000Z" },
      ],
    });
    expect(getTool("rgb-to-hex").run("81,207,117")).toMatchObject({
      status: "success",
      output: "#51CF75",
    });
    expect(getTool("rgb-to-hex").run("81,207,117|||lower")).toMatchObject({
      status: "success",
      output: "#51cf75",
    });
    expect(getTool("hex-to-rgb").run("#51cf75|||space")).toMatchObject({
      status: "success",
      output: "81 207 117",
    });
    expect(getTool("slugify").run("Hello, Toolbox World!")).toMatchObject({
      status: "success",
      output: "hello-toolbox-world",
    });
    expect(getTool("csv-to-json").run("name,count\nToolbox,1")).toMatchObject({
      status: "success",
      output: '[\n  {\n    "name": "Toolbox",\n    "count": "1"\n  }\n]',
    });
    expect(getTool("json-to-csv").run('[{"name":"Toolbox","count":1}]')).toMatchObject({
      status: "success",
      output: "name,count\nToolbox,1",
    });
    const regexTestResult = getTool("regex-test").run("foo\\d+\n---\nfoo1 foo2 bar|||g");
    expect(regexTestResult.status).toBe("success");
    expect(regexTestResult.output).toContain('"matched": true');
    expect(regexTestResult.output).toContain('"match": "foo1"');
    expect(getTool("query-string-parse").run("name=toolbox&tag=ui&tag=dev")).toMatchObject({
      status: "success",
      output: '{\n  "name": "toolbox",\n  "tag": [\n    "ui",\n    "dev"\n  ]\n}',
    });
    expect(
      getTool("query-string-stringify").run('{"name":"toolbox","tag":["ui","dev"]}'),
    ).toMatchObject({
      status: "success",
      output: "name=toolbox&tag=ui&tag=dev",
    });
    expect(getTool("html-entity-encode").run('<div>"Toolbox"</div>')).toMatchObject({
      status: "success",
      output: "&lt;div&gt;&quot;Toolbox&quot;&lt;/div&gt;",
    });
    expect(
      getTool("html-entity-decode").run("&lt;div&gt;&quot;Toolbox&quot;&lt;/div&gt;"),
    ).toMatchObject({
      status: "success",
      output: '<div>"Toolbox"</div>',
    });
    const cronResult = getTool("cron-parse").run("*/30 9-10 * * 1-5");
    expect(cronResult.status).toBe("success");
    expect(cronResult.output).toContain("Minute */30, Hour 9-10");
    const uuidV4Result = getTool("uuid-generate").run("v4|||1");
    expect(uuidV4Result).toMatchObject({
      status: "success",
      output: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
    });
    expect(getTool("hash-generator").run("toolbox|||crc32")).toMatchObject({
      status: "success",
      output: "e193afc6",
    });
    expect(getTool("diff-text").run("hello\nworld\n---\nhello\ntoolbox")).toMatchObject({
      status: "success",
      output: "  hello\n- world\n+ toolbox",
    });
    expect(
      getTool("json-path").run('$.items[0].name\n---\n{"items":[{"name":"Toolbox"}]}'),
    ).toMatchObject({
      status: "success",
      output: "Toolbox",
    });
    expect(
      getTool("remove-duplicate-lines").run("apple\nbanana\napple\norange"),
    ).toMatchObject({
      status: "success",
      output: "apple\nbanana\norange",
      meta: [
        { label: "Total Lines", value: "4" },
        { label: "Unique Lines", value: "3" },
        { label: "Removed", value: "1" },
      ],
    });
  });

  it("produces structured JWT output", () => {
    const result = getTool("jwt-decode").run(
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJuYW1lIjoiVG9vbGJveCIsImlhdCI6MTUxNjIzOTAyMn0.yVLiY-IqFCWHR6CxaMSWRvv29gEzVQxRPO0qtz2M8rU",
    );

    expect(result.status).toBe("success");
    expect(result.output).toContain('"name": "Toolbox"');
    expect(result.output).toContain('"signature": "yVLiY-IqFCWHR6CxaMSWRvv29gEzVQxRPO0qtz2M8rU"');
    expect(result.meta).toEqual(
      expect.arrayContaining([
        { label: "Header Keys", value: "2" },
        { label: "Payload Keys", value: "2" },
        { label: "Has exp", value: "No" },
        { label: "Has iat", value: "Yes" },
      ]),
    );
  });

  it("declares select controls for timezone conversion", () => {
    expect(getTool("tz-convert").controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "sourceTimeZone", type: "select" }),
        expect.objectContaining({ id: "targetTimeZone", type: "select" }),
      ]),
    );
  });

  it("declares structured input controls for regex and color tools", () => {
    expect(getTool("string-to-regex").controls).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "flags", type: "select" })]),
    );
    expect(getTool("string-to-color").controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "outputFormat", type: "select" }),
      ]),
    );
    expect(getTool("rgb-to-hex").controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "outputCase", type: "select" }),
      ]),
    );
    expect(getTool("regex-test").controls).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "flags", type: "select" })]),
    );
    expect(getTool("uuid-generate").controls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "version", type: "select" }),
        expect.objectContaining({ id: "count", type: "number", min: 1, max: 20, step: 1 }),
      ]),
    );
    expect(getTool("hash-generator").controls).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "algorithm", type: "select" })]),
    );
  });

  it("returns readable errors for invalid input", () => {
    expect(getTool("format-json").run("{")).toMatchObject({
      status: "error",
      errorMessage: "Invalid JSON",
    });
    expect(getTool("jwt-decode").run("bad-token")).toMatchObject({
      status: "error",
      errorMessage: "Invalid Token",
    });
    expect(getTool("rgb-to-hex").run("999,0,0")).toMatchObject({
      status: "error",
      errorMessage: "Invalid RGB value",
    });
  });
});
