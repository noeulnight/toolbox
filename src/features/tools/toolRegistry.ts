import { reverse } from "esrever";
import { bigquery as generateBigQuerySchema } from "generate-schema";
import JSON5 from "json5";
import yaml from "js-yaml";
import { camelCase, kebabCase, size, snakeCase, startCase } from "lodash";
import MarkdownIt from "markdown-it";
import postcss from "postcss";
import postcssJs from "postcss-js";
import { format as formatSqlQuery } from "sql-formatter";
import { condense } from "strings-to-regex";
import vkbeautify from "vkbeautify";
import type { ToolDefinition, ToolMetaItem, ToolRunSuccess } from "./types";

const formatDebounce = 180;
const commonTimeZones = [
  "UTC",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
];

function defineTool(
  definition: Omit<ToolDefinition, "run"> & {
    transform: (input: string) => string | ToolRunSuccess;
  },
): ToolDefinition {
  return {
    ...definition,
    run(input) {
      try {
        const result = definition.transform(input);
        const normalized =
          typeof result === "string"
            ? { output: result, meta: undefined }
            : result;

        return {
          status: "success",
          output: normalized.output,
          meta: normalized.meta,
        };
      } catch (error) {
        return {
          status: "error",
          output: "",
          errorMessage:
            error instanceof Error ? error.message : "Unexpected tool failure",
        };
      }
    },
  };
}

function invalid(message: string): never {
  throw new Error(message);
}

function utf8ToBase64(value: string) {
  return btoa(String.fromCodePoint(...new TextEncoder().encode(value)));
}

function base64ToUtf8(value: string) {
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  return new TextDecoder().decode(bytes);
}

function decodeBase64Url(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return base64ToUtf8(padded);
}

function normalizeRgb(input: string) {
  const values = input
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (values.length !== 3) {
    invalid("Invalid RGB format");
  }

  return values.map((value) => {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric < 0 || numeric > 255) {
      invalid("Invalid RGB value");
    }

    return numeric;
  });
}

function hexColorToRgb(input: string) {
  const hex = input.trim().replace(/^#/, "");
  const normalized =
    hex.length === 3
      ? hex
          .split("")
          .map((char) => char + char)
          .join("")
      : hex;

  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    invalid("Invalid Hex color");
  }

  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function timestampMetadata(date: Date): ToolMetaItem[] {
  return [
    { label: "ISO", value: date.toISOString() },
    { label: "UTC", value: date.toUTCString() },
  ];
}

function lengthStats(input: string, output: string): ToolMetaItem[] {
  return [
    { label: "Input Length", value: String(input.length) },
    { label: "Output Length", value: String(output.length) },
    { label: "Delta", value: String(output.length - input.length) },
  ];
}

function trimStats(input: string, output: string): ToolMetaItem[] {
  return [
    { label: "Input Length", value: String(input.length) },
    { label: "Output Length", value: String(output.length) },
    { label: "Removed", value: String(input.length - output.length) },
  ];
}

function getTimeZoneParts(date: Date, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const partMap = new Map(
    formatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return {
    year: Number(partMap.get("year")),
    month: Number(partMap.get("month")),
    day: Number(partMap.get("day")),
    hour: Number(partMap.get("hour")),
    minute: Number(partMap.get("minute")),
    second: Number(partMap.get("second")),
  };
}

function parseDateTimeInput(input: string) {
  const match = input
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    invalid("Invalid date time format");
  }

  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] ?? "0"),
  };
}

function zonedDateTimeToEpoch(
  components: ReturnType<typeof parseDateTimeInput>,
  timeZone: string,
) {
  let guess = Date.UTC(
    components.year,
    components.month - 1,
    components.day,
    components.hour,
    components.minute,
    components.second,
  );

  for (let index = 0; index < 4; index += 1) {
    const actual = getTimeZoneParts(new Date(guess), timeZone);
    const desiredUtc = Date.UTC(
      components.year,
      components.month - 1,
      components.day,
      components.hour,
      components.minute,
      components.second,
    );
    const actualUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );

    const delta = desiredUtc - actualUtc;
    if (delta === 0) {
      return guess;
    }

    guess += delta;
  }

  return guess;
}

function formatInTimeZone(date: Date, timeZone: string) {
  const parts = getTimeZoneParts(date, timeZone);
  const padded = (value: number) => String(value).padStart(2, "0");
  return `${parts.year}-${padded(parts.month)}-${padded(parts.day)} ${padded(parts.hour)}:${padded(parts.minute)}:${padded(parts.second)} (${timeZone})`;
}

function isValidTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function stringToColor(input: string, outputFormat: "hex" | "rgb") {
  const trimmed = input.trim();
  if (!trimmed) {
    invalid("Invalid String");
  }

  let hash = 2166136261;
  for (const char of trimmed) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }

  const channel = (shift: number) => 64 + ((hash >> shift) & 0x7f);
  const red = channel(0);
  const green = channel(8);
  const blue = channel(16);
  const hexOutput = `#${[red, green, blue]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`.toUpperCase();
  const output = outputFormat === "rgb" ? `${red},${green},${blue}` : hexOutput;

  return {
    output,
    meta: [
      { label: "Red", value: String(red) },
      { label: "Green", value: String(green) },
      { label: "Blue", value: String(blue) },
    ],
  };
}

type InferredType =
  | { kind: "string"; nullable?: boolean }
  | { kind: "number"; nullable?: boolean }
  | { kind: "boolean"; nullable?: boolean }
  | { kind: "null"; nullable?: boolean }
  | { kind: "any"; nullable?: boolean }
  | { kind: "array"; element: InferredType; nullable?: boolean }
  | {
      kind: "object";
      fields: Record<string, { type: InferredType; optional: boolean }>;
      nullable?: boolean;
    };

function cloneInferredType(type: InferredType): InferredType {
  if (type.kind === "array") {
    return { ...type, element: cloneInferredType(type.element) };
  }

  if (type.kind === "object") {
    return {
      ...type,
      fields: Object.fromEntries(
        Object.entries(type.fields).map(([key, value]) => [
          key,
          {
            optional: value.optional,
            type: cloneInferredType(value.type),
          },
        ]),
      ),
    };
  }

  return { ...type };
}

function mergeInferredTypes(
  left: InferredType,
  right: InferredType,
): InferredType {
  if (left.kind === "null") {
    const cloned = cloneInferredType(right);
    cloned.nullable = true;
    return cloned;
  }

  if (right.kind === "null") {
    const cloned = cloneInferredType(left);
    cloned.nullable = true;
    return cloned;
  }

  if (left.kind === "any" || right.kind === "any") {
    return { kind: "any", nullable: left.nullable || right.nullable };
  }

  if (left.kind !== right.kind) {
    return { kind: "any", nullable: left.nullable || right.nullable };
  }

  if (left.kind === "array" && right.kind === "array") {
    return {
      kind: "array",
      element: mergeInferredTypes(left.element, right.element),
      nullable: left.nullable || right.nullable,
    };
  }

  if (left.kind === "object" && right.kind === "object") {
    const keys = new Set([
      ...Object.keys(left.fields),
      ...Object.keys(right.fields),
    ]);
    const fields: Record<string, { type: InferredType; optional: boolean }> =
      {};

    for (const key of keys) {
      const leftField = left.fields[key];
      const rightField = right.fields[key];

      if (leftField && rightField) {
        fields[key] = {
          optional: leftField.optional || rightField.optional,
          type: mergeInferredTypes(leftField.type, rightField.type),
        };
      } else if (leftField) {
        fields[key] = {
          optional: true,
          type: cloneInferredType(leftField.type),
        };
      } else if (rightField) {
        fields[key] = {
          optional: true,
          type: cloneInferredType(rightField.type),
        };
      }
    }

    return {
      kind: "object",
      fields,
      nullable: left.nullable || right.nullable,
    };
  }

  return {
    ...cloneInferredType(left),
    nullable: left.nullable || right.nullable,
  };
}

function inferInferredType(value: unknown): InferredType {
  if (value === null) {
    return { kind: "null" };
  }

  if (Array.isArray(value)) {
    return {
      kind: "array",
      element: value.length
        ? value.map(inferInferredType).reduce(mergeInferredTypes)
        : { kind: "any" },
    };
  }

  switch (typeof value) {
    case "string":
      return { kind: "string" };
    case "number":
      return { kind: "number" };
    case "boolean":
      return { kind: "boolean" };
    case "object":
      return {
        kind: "object",
        fields: Object.fromEntries(
          Object.entries(value).map(([key, fieldValue]) => [
            key,
            { type: inferInferredType(fieldValue), optional: false },
          ]),
        ),
      };
    default:
      return { kind: "any" };
  }
}

function toPascalIdentifier(value: string) {
  const normalized = camelCase(value).replace(/^\d+/, "");
  if (!normalized) {
    return "Field";
  }

  return normalized[0].toUpperCase() + normalized.slice(1);
}

function toCamelIdentifier(value: string) {
  const normalized = camelCase(value).replace(/^\d+/, "");
  return normalized || "value";
}

function toTsPropertyName(value: string) {
  return /^[$A-Z_][0-9A-Z_$]*$/i.test(value) ? value : JSON.stringify(value);
}

function applyNullable(type: string, nullable?: boolean) {
  return nullable ? `${type} | null` : type;
}

function renderTypescriptType(type: InferredType, level = 0): string {
  if (type.kind === "object") {
    const entries = Object.entries(type.fields);
    if (!entries.length) {
      return applyNullable("Record<string, never>", type.nullable);
    }

    const body = entries
      .map(
        ([key, value]) =>
          `${"  ".repeat(level + 1)}${toTsPropertyName(key)}${value.optional ? "?" : ""}: ${renderTypescriptType(value.type, level + 1)};`,
      )
      .join("\n");

    return applyNullable(`{\n${body}\n${"  ".repeat(level)}}`, type.nullable);
  }

  if (type.kind === "array") {
    return applyNullable(
      `Array<${renderTypescriptType(type.element, level)}>`,
      type.nullable,
    );
  }

  if (type.kind === "string") {
    return applyNullable("string", type.nullable);
  }

  if (type.kind === "number") {
    return applyNullable("number", type.nullable);
  }

  if (type.kind === "boolean") {
    return applyNullable("boolean", type.nullable);
  }

  if (type.kind === "null") {
    return "null";
  }

  return applyNullable("unknown", type.nullable);
}

function jsonToTypescript(input: string, format: "interface" | "type") {
  const value = JSON.parse(input);
  const inferred = inferInferredType(value);
  const rendered = renderTypescriptType(inferred);

  if (
    format === "interface" &&
    inferred.kind === "object" &&
    !inferred.nullable
  ) {
    return `interface Root ${rendered}`;
  }

  return `type Root = ${rendered}`;
}

function inferredToJsonSchema(type: InferredType): Record<string, unknown> {
  const base = (() => {
    if (type.kind === "object") {
      return {
        type: "object",
        properties: Object.fromEntries(
          Object.entries(type.fields).map(([key, value]) => [
            key,
            inferredToJsonSchema(value.type),
          ]),
        ),
        required: Object.entries(type.fields)
          .filter(([, value]) => !value.optional)
          .map(([key]) => key),
        additionalProperties: false,
      };
    }

    if (type.kind === "array") {
      return {
        type: "array",
        items: inferredToJsonSchema(type.element),
      };
    }

    if (type.kind === "string") {
      return { type: "string" };
    }

    if (type.kind === "number") {
      return { type: "number" };
    }

    if (type.kind === "boolean") {
      return { type: "boolean" };
    }

    if (type.kind === "null") {
      return { type: "null" };
    }

    return {};
  })();

  if (!type.nullable || !("type" in base) || typeof base.type !== "string") {
    return base;
  }

  return {
    ...base,
    type: [base.type, "null"],
  };
}

function jsonToJsonSchema(input: string) {
  const value = JSON.parse(input);
  const inferred = inferInferredType(value);
  return JSON.stringify(
    {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "Root",
      ...inferredToJsonSchema(inferred),
    },
    null,
    2,
  );
}

const markdownRenderer = new MarkdownIt();

function jsonToGraphql(input: string) {
  const inferred = inferInferredType(JSON.parse(input));
  const definitions: string[] = [];
  const emitted = new Set<string>();
  let usesJsonScalar = false;

  const renderType = (current: InferredType, name: string): string => {
    if (current.kind === "object") {
      const typeName = emitted.has(name) ? `${name}Type` : name;

      if (!emitted.has(typeName)) {
        emitted.add(typeName);
        const fields = Object.entries(current.fields)
          .map(([key, value]) => {
            const fieldType = renderFieldType(
              value.type,
              `${typeName}${toPascalIdentifier(key)}`,
            );
            const isRequired = !value.optional && !value.type.nullable;
            return `  ${toCamelIdentifier(key)}: ${fieldType}${isRequired ? "!" : ""}`;
          })
          .join("\n");

        definitions.push(`type ${typeName} {\n${fields}\n}`);
      }

      return typeName;
    }

    if (current.kind === "array") {
      const itemType = renderFieldType(current.element, `${name}Item`);
      return `[${itemType}${current.element.nullable ? "" : "!"}]`;
    }

    if (current.kind === "string") {
      return "String";
    }

    if (current.kind === "number") {
      return "Float";
    }

    if (current.kind === "boolean") {
      return "Boolean";
    }

    usesJsonScalar = true;
    return "JSON";
  };

  const renderFieldType = (current: InferredType, name: string) =>
    renderType(current, name);

  if (inferred.kind === "object") {
    renderType(inferred, "Root");
  } else {
    const valueType = renderFieldType(inferred, "RootValue");
    definitions.push(
      `type Root {\n  value: ${valueType}${inferred.nullable ? "" : "!"}\n}`,
    );
  }

  return `${usesJsonScalar ? "scalar JSON\n\n" : ""}${definitions.join("\n\n")}`.trim();
}

function scalarKotlinType(type: InferredType) {
  if (type.kind === "string") {
    return "String";
  }
  if (type.kind === "number") {
    return "Double";
  }
  if (type.kind === "boolean") {
    return "Boolean";
  }
  return "Any";
}

function jsonToKotlin(input: string) {
  const inferred = inferInferredType(JSON.parse(input));
  const definitions: string[] = [];
  const emitted = new Set<string>();

  const renderType = (current: InferredType, name: string): string => {
    let base: string;

    if (current.kind === "object") {
      const typeName = emitted.has(name) ? `${name}Model` : name;
      if (!emitted.has(typeName)) {
        emitted.add(typeName);
        const properties = Object.entries(current.fields)
          .map(([key, value]) => {
            const propertyType = renderType(
              value.type,
              `${typeName}${toPascalIdentifier(key)}`,
            );
            const optional = value.optional || value.type.nullable;
            return `  val ${toCamelIdentifier(key)}: ${optional ? `${propertyType}?` : propertyType}`;
          })
          .join(",\n");
        definitions.push(`data class ${typeName}(\n${properties}\n)`);
      }
      base = typeName;
    } else if (current.kind === "array") {
      base = `List<${renderType(current.element, `${name}Item`)}>`;
    } else {
      base = scalarKotlinType(current);
    }

    return current.nullable && !base.endsWith("?") ? `${base}?` : base;
  };

  const rootType = renderType(inferred, "Root");
  if (inferred.kind === "object") {
    return definitions.join("\n\n");
  }

  return `typealias Root = ${rootType}`;
}

function scalarGoType(type: InferredType) {
  if (type.kind === "string") {
    return "string";
  }
  if (type.kind === "number") {
    return "float64";
  }
  if (type.kind === "boolean") {
    return "bool";
  }
  return "interface{}";
}

function renderGoType(current: InferredType): string {
  if (current.kind === "object") {
    const body = Object.entries(current.fields)
      .map(([key, value]) => {
        const rendered = renderGoType(value.type);
        const tag = `json:"${key}${value.optional ? ",omitempty" : ""}"`;
        return `\t${toPascalIdentifier(key)} ${rendered} \`${tag}\``;
      })
      .join("\n");
    return `struct {\n${body}\n}`;
  }

  if (current.kind === "array") {
    return `[]${renderGoType(current.element)}`;
  }

  const base = scalarGoType(current);
  return current.nullable ? `*${base}` : base;
}

function jsonToGoStruct(input: string) {
  const inferred = inferInferredType(JSON.parse(input));
  return `type Root ${renderGoType(inferred)}`;
}

function jsonToGoBson(input: string) {
  return JSON.stringify(JSON.parse(input || "{}"), null, 2)
    .replace(/\{/gm, "bson.M{")
    .replace(/\[/gm, "bson.A{")
    .replace(/\]/gm, "}")
    .replace(/(\d|\w|")$/gm, "$1,")
    .replace(/(\}$)(\n)/gm, "$1,$2");
}

function jsonToBigQuery(input: string) {
  return JSON.stringify(generateBigQuerySchema(JSON.parse(input)), null, 2);
}

function renderJSDocType(
  current: InferredType,
  nestedNames: string[],
  name: string,
): string {
  if (current.kind === "object") {
    nestedNames.push(name);
    return name;
  }
  if (current.kind === "array") {
    return `Array<${renderJSDocType(current.element, nestedNames, `${name}Item`)}>`;
  }
  if (current.kind === "string") {
    return "string";
  }
  if (current.kind === "number") {
    return "number";
  }
  if (current.kind === "boolean") {
    return "boolean";
  }
  if (current.kind === "null") {
    return "null";
  }
  return "*";
}

function jsonToJSDoc(input: string) {
  const inferred = inferInferredType(JSON.parse(input));
  const definitions: string[] = [];
  const emitted = new Set<string>();

  const emitObject = (name: string, current: InferredType) => {
    if (current.kind !== "object" || emitted.has(name)) {
      return;
    }

    emitted.add(name);
    const nested: string[] = [];
    const lines = Object.entries(current.fields).map(([key, value]) => {
      const typeName = renderJSDocType(
        value.type,
        nested,
        `${name}${toPascalIdentifier(key)}`,
      );
      return ` * @property {${typeName}} ${value.optional ? `[${key}]` : key}`;
    });
    definitions.push(
      `/**\n * @typedef {Object} ${name}\n${lines.join("\n")}\n */`,
    );

    for (const nestedName of nested) {
      const matched = Object.entries(current.fields).find(
        ([key]) => `${name}${toPascalIdentifier(key)}` === nestedName,
      );
      if (matched) {
        emitObject(nestedName, matched[1].type);
      }
    }
  };

  if (inferred.kind === "object") {
    emitObject("Root", inferred);
    return definitions.join("\n\n");
  }

  return `/** @typedef {${renderJSDocType(inferred, [], "Root")}} Root */`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function formatTomlScalar(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  invalid("Unsupported TOML value");
}

function renderTomlSections(value: unknown, path: string[] = []): string[] {
  if (!isPlainObject(value)) {
    invalid("TOML root must be an object");
  }

  const lines: string[] = [];
  const sections: string[] = [];

  for (const [key, entry] of Object.entries(value)) {
    if (Array.isArray(entry) && entry.every((item) => !isPlainObject(item))) {
      lines.push(
        `${key} = [${entry.map((item) => formatTomlScalar(item)).join(", ")}]`,
      );
      continue;
    }

    if (!Array.isArray(entry) && !isPlainObject(entry)) {
      lines.push(`${key} = ${formatTomlScalar(entry)}`);
      continue;
    }

    if (Array.isArray(entry) && entry.every((item) => isPlainObject(item))) {
      for (const item of entry) {
        const heading = `[[${[...path, key].join(".")}]]`;
        const body = renderTomlSections(item, [...path, key]).join("\n");
        sections.push(`${heading}\n${body}`.trim());
      }
      continue;
    }

    if (isPlainObject(entry)) {
      const heading = `[${[...path, key].join(".")}]`;
      const body = renderTomlSections(entry, [...path, key]).join("\n");
      sections.push(`${heading}\n${body}`.trim());
    }
  }

  return [lines.join("\n").trim(), ...sections].filter(Boolean);
}

function stripTomlComment(line: string) {
  let inSingle = false;
  let inDouble = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const previous = line[index - 1];
    if (char === '"' && previous !== "\\" && !inSingle) {
      inDouble = !inDouble;
    } else if (char === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (char === "#" && !inSingle && !inDouble) {
      return line.slice(0, index);
    }
  }

  return line;
}

function splitTopLevel(value: string, separator = ",") {
  const parts: string[] = [];
  let buffer = "";
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    const previous = value[index - 1];
    if (char === '"' && previous !== "\\" && !inSingle) {
      inDouble = !inDouble;
    } else if (char === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (!inSingle && !inDouble) {
      if (char === "[" || char === "{") {
        depth += 1;
      } else if (char === "]" || char === "}") {
        depth -= 1;
      } else if (char === separator && depth === 0) {
        parts.push(buffer.trim());
        buffer = "";
        continue;
      }
    }
    buffer += char;
  }

  if (buffer.trim()) {
    parts.push(buffer.trim());
  }

  return parts;
}

function parseTomlScalar(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed.startsWith('"')) {
    return JSON.parse(trimmed);
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === "true" || trimmed === "false") {
    return trimmed === "true";
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    return inner ? splitTopLevel(inner).map(parseTomlScalar) : [];
  }

  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric)) {
    return numeric;
  }

  invalid("Invalid TOML value");
}

function ensureTomlPath(root: Record<string, unknown>, path: string[]) {
  let current: Record<string, unknown> = root;

  for (const segment of path) {
    if (!isPlainObject(current[segment])) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }

  return current;
}

function ensureTomlArrayPath(root: Record<string, unknown>, path: string[]) {
  const parent = ensureTomlPath(root, path.slice(0, -1));
  const last = path[path.length - 1];
  if (!Array.isArray(parent[last])) {
    parent[last] = [];
  }
  const item: Record<string, unknown> = {};
  (parent[last] as Record<string, unknown>[]).push(item);
  return item;
}

function parseTomlDocument(input: string) {
  const root: Record<string, unknown> = {};
  let current: Record<string, unknown> = root;

  for (const rawLine of input.split("\n")) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) {
      continue;
    }

    if (line.startsWith("[[") && line.endsWith("]]")) {
      current = ensureTomlArrayPath(
        root,
        line
          .slice(2, -2)
          .split(".")
          .map((part) => part.trim()),
      );
      continue;
    }

    if (line.startsWith("[") && line.endsWith("]")) {
      current = ensureTomlPath(
        root,
        line
          .slice(1, -1)
          .split(".")
          .map((part) => part.trim()),
      );
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      invalid("Invalid TOML");
    }

    const keyPath = line
      .slice(0, separatorIndex)
      .trim()
      .split(".")
      .map((part) => part.trim());
    const target = ensureTomlPath(current, keyPath.slice(0, -1));
    target[keyPath[keyPath.length - 1]] = parseTomlScalar(
      line.slice(separatorIndex + 1),
    );
  }

  return root;
}

type SimpleHtmlNode =
  | { type: "root"; children: SimpleHtmlNode[] }
  | { type: "text"; value: string }
  | {
      type: "element";
      tag: string;
      attrs: Record<string, string>;
      children: SimpleHtmlNode[];
    };

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const voidHtmlTags = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function parseHtmlFragment(input: string): SimpleHtmlNode {
  const root: SimpleHtmlNode = { type: "root", children: [] };
  const stack: Array<Extract<SimpleHtmlNode, { type: "root" | "element" }>> = [
    root,
  ];
  const tokens = input.match(/<!--[\s\S]*?-->|<\/?[^>]+>|[^<]+/g) ?? [];

  const current = () => stack[stack.length - 1];

  for (const token of tokens) {
    if (!token.trim() || token.startsWith("<!--")) {
      continue;
    }

    if (token.startsWith("</")) {
      stack.pop();
      continue;
    }

    if (token.startsWith("<")) {
      const match = token.match(/^<([a-z][\w:-]*)([^>]*)\/?>$/i);
      if (!match) {
        continue;
      }

      const attrs: Record<string, string> = {};
      for (const attr of match[2].matchAll(
        /([:@\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
      )) {
        attrs[attr[1]] = attr[2] ?? attr[3] ?? attr[4] ?? "";
      }

      const node: SimpleHtmlNode = {
        type: "element",
        tag: match[1],
        attrs,
        children: [],
      };
      current().children.push(node);

      if (!token.endsWith("/>") && !voidHtmlTags.has(match[1].toLowerCase())) {
        stack.push(node);
      }
      continue;
    }

    current().children.push({ type: "text", value: decodeHtmlEntities(token) });
  }

  return root;
}

function htmlNodeToPug(node: SimpleHtmlNode, level = 0): string[] {
  if (node.type === "root") {
    return node.children.flatMap((child) => htmlNodeToPug(child, level));
  }

  const pad = "  ".repeat(level);
  if (node.type === "text") {
    const text = node.value.trim();
    return text ? [`${pad}| ${text}`] : [];
  }

  const classes = (node.attrs.class ?? "").split(/\s+/).filter(Boolean);
  const id = node.attrs.id ? `#${node.attrs.id}` : "";
  const classSuffix = classes.map((value) => `.${value}`).join("");
  const restAttrs = Object.entries(node.attrs)
    .filter(([key]) => key !== "class" && key !== "id")
    .map(([key, value]) => (value ? `${key}=${JSON.stringify(value)}` : key))
    .join(", ");
  const attrBlock = restAttrs ? `(${restAttrs})` : "";
  const inlineText =
    node.children.length === 1 && node.children[0].type === "text"
      ? ` ${node.children[0].value.trim()}`
      : "";

  const line =
    `${pad}${node.tag}${id}${classSuffix}${attrBlock}${inlineText}`.trimEnd();
  if (inlineText) {
    return [line];
  }

  return [
    line,
    ...node.children.flatMap((child) => htmlNodeToPug(child, level + 1)),
  ];
}

function parsePugLine(line: string): SimpleHtmlNode {
  if (line.startsWith("| ")) {
    return { type: "text", value: line.slice(2) };
  }

  let cursor = 0;
  let tag = "";
  while (cursor < line.length && /[A-Za-z0-9-]/.test(line[cursor])) {
    tag += line[cursor];
    cursor += 1;
  }
  if (!tag) {
    tag = "div";
  }

  let id = "";
  const classes: string[] = [];
  while (
    cursor < line.length &&
    (line[cursor] === "." || line[cursor] === "#")
  ) {
    const marker = line[cursor];
    cursor += 1;
    let value = "";
    while (cursor < line.length && /[A-Za-z0-9_-]/.test(line[cursor])) {
      value += line[cursor];
      cursor += 1;
    }
    if (marker === "#") {
      id = value;
    } else {
      classes.push(value);
    }
  }

  const attrs: Record<string, string> = {};
  if (id) {
    attrs.id = id;
  }
  if (classes.length) {
    attrs.class = classes.join(" ");
  }

  if (line[cursor] === "(") {
    let depth = 1;
    let buffer = "";
    cursor += 1;
    while (cursor < line.length && depth > 0) {
      const char = line[cursor];
      if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
        if (depth === 0) {
          cursor += 1;
          break;
        }
      }
      if (depth > 0) {
        buffer += char;
      }
      cursor += 1;
    }

    for (const entry of splitTopLevel(buffer)) {
      const [key, rawValue] = entry.split("=").map((part) => part.trim());
      if (!key) {
        continue;
      }
      attrs[key] = rawValue ? JSON.parse(rawValue) : "";
    }
  }

  const text = line.slice(cursor).trim();
  return {
    type: "element",
    tag,
    attrs,
    children: text ? [{ type: "text", value: text }] : [],
  };
}

function parsePugDocument(input: string): SimpleHtmlNode {
  const root: SimpleHtmlNode = { type: "root", children: [] };
  const stack: Array<{
    indent: number;
    node: Extract<SimpleHtmlNode, { type: "root" | "element" }>;
  }> = [{ indent: -1, node: root }];

  for (const rawLine of input.split("\n")) {
    if (!rawLine.trim()) {
      continue;
    }
    const indent = rawLine.match(/^\s*/)?.[0].length ?? 0;
    const node = parsePugLine(rawLine.trim());
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    stack[stack.length - 1].node.children.push(node);
    if (
      node.type === "element" &&
      !(node.children.length === 1 && node.children[0].type === "text")
    ) {
      stack.push({ indent, node });
    }
  }

  return root;
}

function renderHtmlNode(node: SimpleHtmlNode): string {
  if (node.type === "root") {
    return node.children.map(renderHtmlNode).join("");
  }

  if (node.type === "text") {
    return escapeHtml(node.value);
  }

  const attrs = Object.entries(node.attrs)
    .map(([key, value]) =>
      value ? ` ${key}="${escapeHtml(value)}"` : ` ${key}`,
    )
    .join("");
  if (!node.children.length && voidHtmlTags.has(node.tag.toLowerCase())) {
    return `<${node.tag}${attrs} />`;
  }

  return `<${node.tag}${attrs}>${node.children.map(renderHtmlNode).join("")}</${node.tag}>`;
}

function jsonToToml(input: string) {
  return renderTomlSections(JSON.parse(input)).join("\n\n");
}

function yamlToToml(input: string) {
  return renderTomlSections(yaml.load(input) ?? {}).join("\n\n");
}

function tomlToJson(input: string) {
  return JSON.stringify(parseTomlDocument(input), null, 2);
}

function tomlToYaml(input: string) {
  return yaml.dump(parseTomlDocument(input));
}

function markdownToHtmlUsingLibrary(input: string) {
  return markdownRenderer.render(input).trim();
}

function htmlToMarkdownUsingLibrary(input: string) {
  return renderMarkdownBlocks(parseHtmlFragment(input.trim())).join("\n\n").trim();
}

function htmlToJsxUsingLibrary(input: string) {
  return input
    .replace(/\bclass=/g, "className=")
    .replace(/\bfor=/g, "htmlFor=")
    .replace(
      /<([a-z][\w:-]*)([^<>]*?)(?<!\/)>/gi,
      (match, tagName, attributes) => {
        const normalizedTag = String(tagName).toLowerCase();
        const voidTags = new Set([
          "area",
          "base",
          "br",
          "col",
          "embed",
          "hr",
          "img",
          "input",
          "link",
          "meta",
          "param",
          "source",
          "track",
          "wbr",
        ]);

        if (!voidTags.has(normalizedTag) || match.endsWith("/>")) {
          return match;
        }

        return `<${tagName}${attributes} />`;
      },
    )
    .replace(/^(.+)$/s, "<div>\n  $1\n</div>\n");
}

function htmlToPugUsingLibrary(input: string) {
  return htmlNodeToPug(parseHtmlFragment(input.trim())).join("\n");
}

function markdownToPugUsingLibrary(input: string) {
  return htmlToPugUsingLibrary(markdownToHtmlUsingLibrary(input));
}

function pugToHtmlUsingLibrary(input: string) {
  return renderHtmlNode(parsePugDocument(input.trim()));
}

function pugToMarkdownUsingLibrary(input: string) {
  return htmlToMarkdownUsingLibrary(pugToHtmlUsingLibrary(input));
}

function cssToJsObjectUsingLibrary(input: string) {
  const css = postcss.parse(input);
  return JSON.stringify(postcssJs.objectify(css), null, 2);
}

function stringToRegexUsingLibrary(
  input: string,
  separator: "," | " " | "\n",
  flags: string,
) {
  const values = input
    .split(separator === " " ? /\s+/ : separator)
    .map((part) => part.trim())
    .filter(Boolean);

  if (!values.length) {
    invalid("Invalid String");
  }

  return `/${condense(values).source}/${flags}`;
}

function slugifyText(input: string) {
  const output = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");

  if (!output) {
    invalid("Invalid String");
  }

  return output;
}

function normalizeInlineWhitespace(value: string) {
  return value.replace(/\s+/g, " ");
}

function textContentFromHtml(node: SimpleHtmlNode): string {
  if (node.type === "text") {
    return node.value;
  }

  return node.children.map(textContentFromHtml).join("");
}

function renderMarkdownInline(node: SimpleHtmlNode): string {
  if (node.type === "text") {
    return normalizeInlineWhitespace(node.value);
  }

  if (node.type === "root") {
    return node.children.map(renderMarkdownInline).join("");
  }

  const tag = node.tag.toLowerCase();
  const content = node.children.map(renderMarkdownInline).join("").trim();

  if (!content && tag !== "img" && tag !== "br") {
    return "";
  }

  if (tag === "strong" || tag === "b") {
    return `**${content}**`;
  }

  if (tag === "em" || tag === "i") {
    return `*${content}*`;
  }

  if (tag === "code") {
    return `\`${content.replace(/\s+/g, " ").trim()}\``;
  }

  if (tag === "a") {
    const href = node.attrs.href?.trim();
    return href ? `[${content || href}](${href})` : content;
  }

  if (tag === "br") {
    return "\n";
  }

  if (tag === "img") {
    const src = node.attrs.src?.trim();
    const alt = node.attrs.alt?.trim() ?? "";
    return src ? `![${alt}](${src})` : "";
  }

  return content;
}

function cleanMarkdownInline(value: string) {
  return value
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function renderMarkdownListItem(
  node: Extract<SimpleHtmlNode, { type: "element" }>,
  marker: string,
) {
  const blocks = renderMarkdownBlocks({ type: "root", children: node.children });
  const raw = blocks.join("\n\n").trim();

  if (!raw) {
    return marker;
  }

  const lines = raw.split("\n");
  return [
    `${marker} ${lines[0]}`,
    ...lines.slice(1).map((line) => `  ${line}`),
  ].join("\n");
}

function renderMarkdownBlocks(node: SimpleHtmlNode): string[] {
  if (node.type === "text") {
    const text = cleanMarkdownInline(normalizeInlineWhitespace(node.value));
    return text ? [text] : [];
  }

  if (node.type === "root") {
    return node.children.flatMap(renderMarkdownBlocks);
  }

  const tag = node.tag.toLowerCase();

  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag[1]);
    const text = cleanMarkdownInline(node.children.map(renderMarkdownInline).join(""));
    return text ? [`${"#".repeat(level)} ${text}`] : [];
  }

  if (tag === "p") {
    const text = cleanMarkdownInline(node.children.map(renderMarkdownInline).join(""));
    return text ? [text] : [];
  }

  if (tag === "pre") {
    const codeChild = node.children.find(
      (child): child is Extract<SimpleHtmlNode, { type: "element" }> =>
        child.type === "element" && child.tag.toLowerCase() === "code",
    );
    const source = (codeChild ?? node).children.map(textContentFromHtml).join("").trimEnd();
    const languageClass =
      codeChild?.attrs.class
        ?.split(/\s+/)
        .find((name) => name.startsWith("language-"))
        ?.slice("language-".length) ?? "";
    return source ? [`\`\`\`${languageClass}\n${source}\n\`\`\``.trim()] : [];
  }

  if (tag === "blockquote") {
    const content = renderMarkdownBlocks({ type: "root", children: node.children })
      .join("\n\n")
      .trim();
    if (!content) {
      return [];
    }
    return [
      content
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    ];
  }

  if (tag === "ul" || tag === "ol") {
    const items = node.children.filter(
      (child): child is Extract<SimpleHtmlNode, { type: "element" }> =>
        child.type === "element" && child.tag.toLowerCase() === "li",
    );
    return items.map((item, index) =>
      renderMarkdownListItem(item, tag === "ol" ? `${index + 1}.` : "-"),
    );
  }

  if (tag === "hr") {
    return ["---"];
  }

  if (tag === "br") {
    return [];
  }

  if (tag === "div" || tag === "section" || tag === "article" || tag === "main") {
    return node.children.flatMap(renderMarkdownBlocks);
  }

  const inline = cleanMarkdownInline(node.children.map(renderMarkdownInline).join(""));
  if (inline) {
    return [inline];
  }

  return node.children.flatMap(renderMarkdownBlocks);
}

function parseDelimitedToolInput(input: string, label: string) {
  const [first, second, ...rest] = input.split("\n---\n");
  if (!first?.trim() || !second || rest.length) {
    invalid(`Use: ${label}`);
  }

  return [first, second] as const;
}

function parseCsvDocument(input: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    const next = input[index + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (!inQuotes && char === ",") {
      row.push(cell);
      cell = "";
      continue;
    }

    if (!inQuotes && (char === "\n" || char === "\r")) {
      if (char === "\r" && next === "\n") {
        index += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  row.push(cell);
  if (row.length > 1 || row[0] !== "" || rows.length === 0) {
    rows.push(row);
  }

  return rows.filter((currentRow) =>
    currentRow.some((value) => value.length > 0),
  );
}

function csvToJson(input: string) {
  const rows = parseCsvDocument(input.trim());
  if (rows.length < 2) {
    invalid("CSV must include a header row and at least one data row");
  }

  const [headers, ...records] = rows;
  const output = records.map((record) =>
    Object.fromEntries(
      headers.map((header, index) => [header, record[index] ?? ""]),
    ),
  );

  return {
    output: JSON.stringify(output, null, 2),
    meta: [
      { label: "Columns", value: String(headers.length) },
      { label: "Rows", value: String(records.length) },
    ],
  };
}

function escapeCsvField(value: unknown) {
  const stringValue = String(value ?? "");
  if (/[",\n\r]/.test(stringValue)) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}

function jsonToCsv(input: string) {
  const parsed = JSON.parse(input);
  if (
    !Array.isArray(parsed) ||
    !parsed.length ||
    !parsed.every(isPlainObject)
  ) {
    invalid("JSON must be a non-empty array of objects");
  }

  const headers = Array.from(
    new Set(parsed.flatMap((entry) => Object.keys(entry))),
  );
  const lines = [
    headers.map(escapeCsvField).join(","),
    ...parsed.map((entry) =>
      headers
        .map((header) => {
          const value = entry[header];
          return escapeCsvField(
            isPlainObject(value) || Array.isArray(value)
              ? JSON.stringify(value)
              : (value ?? ""),
          );
        })
        .join(","),
    ),
  ];

  return {
    output: lines.join("\n"),
    meta: [
      { label: "Columns", value: String(headers.length) },
      { label: "Rows", value: String(parsed.length) },
    ],
  };
}

function queryStringToJson(input: string) {
  const params = new URLSearchParams(input.trim().replace(/^\?/, ""));
  const entries = new Map<string, string[]>();

  params.forEach((value, key) => {
    const current = entries.get(key);
    if (current) {
      current.push(value);
    } else {
      entries.set(key, [value]);
    }
  });

  const output = Object.fromEntries(
    Array.from(entries.entries()).map(([key, values]) => [
      key,
      values.length === 1 ? values[0] : values,
    ]),
  );

  return {
    output: JSON.stringify(output, null, 2),
    meta: [{ label: "Keys", value: String(entries.size) }],
  };
}

function jsonToQueryString(input: string) {
  const parsed = JSON.parse(input);
  if (!isPlainObject(parsed)) {
    invalid("JSON root must be an object");
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(parsed)) {
    if (Array.isArray(value)) {
      value.forEach((item) => params.append(key, String(item)));
      continue;
    }

    if (isPlainObject(value)) {
      params.set(key, JSON.stringify(value));
      continue;
    }

    params.set(key, value == null ? "" : String(value));
  }

  const output = params.toString();
  return {
    output,
    meta: lengthStats(input, output),
  };
}

function encodeHtmlEntities(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeHtmlEntityReferences(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function uuidV4() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuidBytes(bytes);
}

function formatUuidBytes(bytes: Uint8Array) {
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function uuidV7() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let timestamp = Date.now();

  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp & 0xff;
    timestamp = Math.floor(timestamp / 256);
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuidBytes(bytes);
}

function generateUuids(version: "v4" | "v7", count: number) {
  if (!Number.isInteger(count)) {
    invalid("Invalid Count");
  }

  const values = Array.from({ length: count }, () =>
    version === "v7" ? uuidV7() : uuidV4(),
  );
  return {
    output: `${values.join("\n")}\n`,
    meta: [
      { label: "Version", value: version },
      { label: "Count", value: String(count) },
    ],
  };
}

function buildRegexReport(input: string, flags: string) {
  const [pattern, testText] = parseDelimitedToolInput(
    input,
    "pattern\\n---\\ntext",
  );
  const regex = new RegExp(pattern.trim(), flags);
  const matches = Array.from(
    testText.matchAll(
      new RegExp(pattern.trim(), flags.includes("g") ? flags : `${flags}g`),
    ),
  ).map((match) => ({
    match: match[0],
    index: match.index ?? -1,
    groups: match.slice(1),
  }));

  const output = {
    matched: regex.test(testText),
    pattern: pattern.trim(),
    flags,
    matches,
  };

  return {
    output: JSON.stringify(output, null, 2),
    meta: [
      { label: "Flags", value: flags },
      { label: "Matches", value: String(matches.length) },
    ],
  };
}

function fnv1a32(input: string) {
  let hash = 0x811c9dc5;
  for (const char of input) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function djb2Hash(input: string) {
  let hash = 5381;
  for (const char of input) {
    hash = Math.imul(hash, 33) + (char.codePointAt(0) ?? 0);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const crc32Table = Array.from({ length: 256 }, (_, value) => {
  let current = value;
  for (let index = 0; index < 8; index += 1) {
    current = current & 1 ? 0xedb88320 ^ (current >>> 1) : current >>> 1;
  }
  return current >>> 0;
});

function crc32Hash(input: string) {
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(input)) {
    crc = crc32Table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0");
}

function hashText(input: string, algorithm: "fnv1a32" | "djb2" | "crc32") {
  const value = input.trim();
  if (!value) {
    invalid("Invalid String");
  }

  const output =
    algorithm === "crc32"
      ? crc32Hash(value)
      : algorithm === "djb2"
        ? djb2Hash(value)
        : fnv1a32(value);

  return {
    output,
    meta: [
      { label: "Algorithm", value: algorithm },
      { label: "Length", value: String(output.length) },
    ],
  };
}

function parseJsonPath(path: string) {
  const normalized = path.trim();
  if (!normalized) {
    invalid("Invalid JSONPath");
  }
  if (normalized === "$") {
    return [];
  }

  const value = normalized.startsWith("$.")
    ? normalized.slice(2)
    : normalized.startsWith("$")
      ? normalized.slice(1)
      : normalized;
  const segments: Array<string | number> = [];

  for (const match of value.matchAll(
    /(?:^|\.)([^.[\]]+)|\[(\d+|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\]/g,
  )) {
    if (match[1]) {
      segments.push(match[1]);
    } else if (match[2]) {
      const token = match[2];
      if (/^\d+$/.test(token)) {
        segments.push(Number(token));
      } else {
        segments.push(token.slice(1, -1));
      }
    }
  }

  return segments;
}

function jsonPathLookup(input: string) {
  const [path, jsonInput] = parseDelimitedToolInput(input, "path\\n---\\njson");
  const parsed = JSON.parse(jsonInput);
  let current: unknown = parsed;

  for (const segment of parseJsonPath(path)) {
    if (typeof segment === "number") {
      if (!Array.isArray(current) || segment >= current.length) {
        invalid("Path not found");
      }
      current = current[segment];
      continue;
    }

    if (!isPlainObject(current) || !(segment in current)) {
      invalid("Path not found");
    }
    current = current[segment];
  }

  const output =
    typeof current === "string" ? current : JSON.stringify(current, null, 2);
  return {
    output,
    meta: [{ label: "Path", value: path.trim() }],
  };
}

function parseCronField(field: string, min: number, max: number) {
  const values = new Set<number>();
  const parts = field.split(",");

  for (const part of parts) {
    const [rangePart, stepPart] = part.split("/");
    const step = stepPart ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step < 1) {
      invalid("Invalid cron step");
    }

    const [start, end] =
      rangePart === "*"
        ? [min, max]
        : rangePart.includes("-")
          ? rangePart.split("-").map(Number)
          : [Number(rangePart), Number(rangePart)];

    if (
      ![start, end].every(Number.isInteger) ||
      start < min ||
      end > max ||
      start > end
    ) {
      invalid("Invalid cron range");
    }

    for (let value = start; value <= end; value += step) {
      values.add(value);
    }
  }

  return values;
}

function cronMatches(
  date: Date,
  minute: Set<number>,
  hour: Set<number>,
  day: Set<number>,
  month: Set<number>,
  weekDay: Set<number>,
) {
  return (
    minute.has(date.getMinutes()) &&
    hour.has(date.getHours()) &&
    day.has(date.getDate()) &&
    month.has(date.getMonth() + 1) &&
    weekDay.has(date.getDay())
  );
}

function describeCron(fields: string[]) {
  return `Minute ${fields[0]}, Hour ${fields[1]}, Day ${fields[2]}, Month ${fields[3]}, Weekday ${fields[4]}`;
}

function parseCronExpression(input: string) {
  const fields = input.trim().split(/\s+/);
  if (fields.length !== 5) {
    invalid("Use a standard 5-field cron expression");
  }

  const [minuteField, hourField, dayField, monthField, weekDayField] = fields;
  const minute = parseCronField(minuteField, 0, 59);
  const hour = parseCronField(hourField, 0, 23);
  const day = parseCronField(dayField, 1, 31);
  const month = parseCronField(monthField, 1, 12);
  const weekDay = parseCronField(weekDayField, 0, 6);

  const cursor = new Date();
  cursor.setSeconds(0, 0);
  const matches: string[] = [];

  for (let index = 0; index < 525600 && matches.length < 5; index += 1) {
    cursor.setMinutes(cursor.getMinutes() + 1);
    if (cronMatches(cursor, minute, hour, day, month, weekDay)) {
      matches.push(
        formatInTimeZone(
          cursor,
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        ),
      );
    }
  }

  if (!matches.length) {
    invalid("No upcoming run found within one year");
  }

  return {
    output: `${describeCron(fields)}\n\nNext Runs\n${matches.join("\n")}`,
    meta: [
      { label: "Fields", value: "5" },
      { label: "Next Runs", value: String(matches.length) },
    ],
  };
}

function diffLines(input: string) {
  const [leftInput, rightInput] = parseDelimitedToolInput(
    input,
    "left text\\n---\\nright text",
  );
  const left = leftInput.split("\n");
  const right = rightInput.split("\n");
  const dp = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => 0),
  );

  for (let leftIndex = left.length - 1; leftIndex >= 0; leftIndex -= 1) {
    for (let rightIndex = right.length - 1; rightIndex >= 0; rightIndex -= 1) {
      dp[leftIndex][rightIndex] =
        left[leftIndex] === right[rightIndex]
          ? dp[leftIndex + 1][rightIndex + 1] + 1
          : Math.max(
              dp[leftIndex + 1][rightIndex],
              dp[leftIndex][rightIndex + 1],
            );
    }
  }

  const lines: string[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  let added = 0;
  let removed = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    if (left[leftIndex] === right[rightIndex]) {
      lines.push(`  ${left[leftIndex]}`);
      leftIndex += 1;
      rightIndex += 1;
    } else if (dp[leftIndex + 1][rightIndex] >= dp[leftIndex][rightIndex + 1]) {
      lines.push(`- ${left[leftIndex]}`);
      removed += 1;
      leftIndex += 1;
    } else {
      lines.push(`+ ${right[rightIndex]}`);
      added += 1;
      rightIndex += 1;
    }
  }

  while (leftIndex < left.length) {
    lines.push(`- ${left[leftIndex]}`);
    removed += 1;
    leftIndex += 1;
  }

  while (rightIndex < right.length) {
    lines.push(`+ ${right[rightIndex]}`);
    added += 1;
    rightIndex += 1;
  }

  return {
    output: lines.join("\n"),
    meta: [
      { label: "Added", value: String(added) },
      { label: "Removed", value: String(removed) },
      { label: "Changed", value: String(added + removed) },
    ],
  };
}

export const toolRegistry: ToolDefinition[] = [
  defineTool({
    id: "trim",
    title: "Trim",
    group: "Text",
    aliases: ["trim whitespace"],
    keywords: ["space", "empty", "whitespace"],
    recommendationTags: ["trim", "whitespace"],
    description: "Trims leading and trailing whitespace.",
    inputMode: "single-line",
    outputMode: "text",
    example: "    tool box     ",
    sensitive: false,
    transform: (input) => {
      const output = input.trim();
      return { output, meta: trimStats(input, output) };
    },
  }),
  defineTool({
    id: "trim-start",
    title: "Trim Start",
    group: "Text",
    aliases: ["ltrim"],
    keywords: ["space", "whitespace", "leading"],
    description: "Trims leading whitespace.",
    inputMode: "single-line",
    outputMode: "text",
    example: "    tool box",
    sensitive: false,
    transform: (input) => {
      const output = input.trimStart();
      return { output, meta: trimStats(input, output) };
    },
  }),
  defineTool({
    id: "trim-end",
    title: "Trim End",
    group: "Text",
    aliases: ["rtrim"],
    keywords: ["space", "whitespace", "trailing"],
    description: "Trims trailing whitespace.",
    inputMode: "single-line",
    outputMode: "text",
    example: "tool box     ",
    sensitive: false,
    transform: (input) => {
      const output = input.trimEnd();
      return { output, meta: trimStats(input, output) };
    },
  }),
  defineTool({
    id: "reverse-string",
    title: "Reverse String",
    group: "Text",
    aliases: ["flip string", "invert text"],
    keywords: ["reverse", "mirror", "flip"],
    recommendationTags: ["reverse", "flip", "invert"],
    description: "Reverses Unicode-aware text.",
    inputMode: "single-line",
    outputMode: "text",
    example: "aaa bbb ccc",
    sensitive: false,
    transform: (input) => ({
      output: reverse(input),
      meta: [
        { label: "Length", value: String(input.length) },
        { label: "Lines", value: String(input.split("\n").length) },
      ],
    }),
  }),
  defineTool({
    id: "reverse-lines",
    title: "Reverse Lines",
    group: "Text",
    aliases: ["flip lines"],
    keywords: ["reverse", "mirror", "flip"],
    recommendationTags: ["reverse", "flip", "invert"],
    description: "Reverses text while preserving Unicode characters.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "hello\nworld",
    sensitive: false,
    transform: (input) => ({
      output: reverse(input),
      meta: [
        { label: "Length", value: String(input.length) },
        { label: "Lines", value: String(input.split("\n").length) },
      ],
    }),
  }),
  defineTool({
    id: "count-words",
    title: "Count Words",
    group: "Text",
    aliases: ["word count"],
    keywords: ["count", "words", "length"],
    description: "Counts non-empty words.",
    inputMode: "multi-line",
    outputMode: "structured",
    example: "tool box",
    sensitive: false,
    transform: (input) => {
      const matches = input.trim().match(/\S+/g);
      if (!matches) {
        invalid("Invalid Word");
      }

      return {
        output: String(matches.length),
        meta: [
          { label: "Words", value: String(matches.length) },
          { label: "Characters", value: String(input.length) },
        ],
      };
    },
  }),
  defineTool({
    id: "count-lines",
    title: "Count Lines",
    group: "Text",
    aliases: ["line count"],
    keywords: ["count", "lines"],
    recommendationTags: ["count", "lines"],
    description: "Counts text lines.",
    inputMode: "multi-line",
    outputMode: "structured",
    example: "tool\nbox",
    sensitive: false,
    transform: (input) => {
      const count = input.split("\n").length;
      return {
        output: String(count),
        meta: [
          { label: "Lines", value: String(count) },
          { label: "Characters", value: String(input.length) },
        ],
      };
    },
  }),
  defineTool({
    id: "remove-duplicate-lines",
    title: "Remove Duplicate Lines",
    group: "Text",
    aliases: ["dedupe lines", "unique lines"],
    keywords: ["duplicate", "dedupe", "unique", "lines"],
    recommendationTags: ["duplicate", "dedupe", "unique"],
    description:
      "Removes duplicate lines while preserving the first occurrence order.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "apple\nbanana\napple\norange\nbanana",
    sensitive: false,
    transform: (input) => {
      const lines = input.split("\n");
      const seen = new Set<string>();
      const deduped = lines.filter((line) => {
        if (seen.has(line)) {
          return false;
        }
        seen.add(line);
        return true;
      });

      return {
        output: deduped.join("\n"),
        meta: [
          { label: "Total Lines", value: String(lines.length) },
          { label: "Unique Lines", value: String(deduped.length) },
          { label: "Removed", value: String(lines.length - deduped.length) },
        ],
      };
    },
  }),
  defineTool({
    id: "count-characters",
    title: "Count Characters",
    group: "Text",
    aliases: ["character count"],
    keywords: ["count", "characters", "length"],
    description: "Counts characters using lodash size.",
    inputMode: "multi-line",
    outputMode: "structured",
    example: "toolbox",
    sensitive: false,
    transform: (input) => {
      const count = size(input);
      return {
        output: String(count),
        meta: [
          { label: "Characters", value: String(count) },
          { label: "Lines", value: String(input.split("\n").length) },
        ],
      };
    },
  }),
  defineTool({
    id: "camel-case",
    title: "Camel Case",
    group: "Text",
    aliases: ["camelcase"],
    keywords: ["case", "convert"],
    description: "Converts text to camelCase.",
    inputMode: "single-line",
    outputMode: "text",
    example: "tool box",
    sensitive: false,
    transform: (input) => camelCase(input),
  }),
  defineTool({
    id: "start-case",
    title: "Start Case",
    group: "Text",
    aliases: ["title case"],
    keywords: ["case", "convert"],
    description: "Converts text to Start Case.",
    inputMode: "single-line",
    outputMode: "text",
    example: "aaa bbb ccc",
    sensitive: false,
    transform: (input) => startCase(input),
  }),
  defineTool({
    id: "snake-case",
    title: "Snake Case",
    group: "Text",
    aliases: ["snake_case"],
    keywords: ["case", "convert"],
    description: "Converts text to snake_case.",
    inputMode: "single-line",
    outputMode: "text",
    example: "aaa bbb ccc",
    sensitive: false,
    transform: (input) => snakeCase(input),
  }),
  defineTool({
    id: "kebab-case",
    title: "Kebab Case",
    group: "Text",
    aliases: ["kebab-case"],
    keywords: ["case", "convert"],
    description: "Converts text to kebab-case.",
    inputMode: "single-line",
    outputMode: "text",
    example: "aaa bbb ccc",
    sensitive: false,
    transform: (input) => kebabCase(input),
  }),
  defineTool({
    id: "upper-case",
    title: "Upper Case",
    group: "Text",
    aliases: ["uppercase"],
    keywords: ["case", "capital"],
    description: "Converts text to uppercase.",
    inputMode: "single-line",
    outputMode: "text",
    example: "toolbox",
    sensitive: false,
    transform: (input) => input.toUpperCase(),
  }),
  defineTool({
    id: "lower-case",
    title: "Lower Case",
    group: "Text",
    aliases: ["lowercase"],
    keywords: ["case", "lower"],
    description: "Converts text to lowercase.",
    inputMode: "single-line",
    outputMode: "text",
    example: "TOOLBOX",
    sensitive: false,
    transform: (input) => input.toLowerCase(),
  }),
  defineTool({
    id: "slugify",
    title: "Slugify",
    group: "Text",
    aliases: ["url slug", "slug"],
    keywords: ["slug", "url", "title"],
    description: "Converts text into a URL-friendly slug.",
    inputMode: "single-line",
    outputMode: "text",
    example: "Hello Toolbox World",
    sensitive: false,
    transform: (input) => {
      const output = slugifyText(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "format-json",
    title: "Format JSON",
    group: "JSON",
    aliases: ["prettify json"],
    keywords: ["json", "prettify", "format"],
    recommendationTags: ["json", "pretty"],
    description: "Formats JSON documents.",
    inputMode: "multi-line",
    outputMode: "json",
    example: '{"photos":{"total":10000,"total_pages":910}}',
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.json(input, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "minify-json",
    title: "Minify JSON",
    group: "JSON",
    aliases: ["compact json"],
    keywords: ["json", "minify"],
    description: "Cleans and minifies JSON documents.",
    inputMode: "multi-line",
    outputMode: "json",
    example: '{\n  "photos": {\n    "total": 10000\n  }\n}',
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.jsonmin(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "escape-json",
    title: "Escape JSON",
    group: "JSON",
    aliases: ["json stringify string"],
    keywords: ["json", "escape"],
    description: "Escapes text into a JSON string literal.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"photos":{"total":10000}}',
    sensitive: false,
    transform: (input) => JSON.stringify(input),
  }),
  defineTool({
    id: "unescape-json",
    title: "Unescape JSON",
    group: "JSON",
    aliases: ["parse json string"],
    keywords: ["json", "unescape"],
    description: "Unescapes a JSON string literal.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '"{\\"photos\\":{\\"total\\":10000}}"',
    sensitive: false,
    transform: (input) => {
      try {
        const parsed = JSON.parse(input);
        const output =
          typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "format-css",
    title: "Format CSS",
    group: "Code Format",
    aliases: ["prettify css"],
    keywords: ["css", "stylesheet", "format"],
    description: "Formats CSS stylesheets.",
    inputMode: "multi-line",
    outputMode: "text",
    example: ".headbg{margin:0 8px /*display:none*/ }",
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.css(input, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid CSS");
      }
    },
  }),
  defineTool({
    id: "css-to-js-object",
    title: "CSS to JS Object",
    group: "Code Generate",
    aliases: ["css to js", "stylesheet to object"],
    keywords: ["css", "js", "style", "object"],
    recommendationTags: ["css", "js"],
    description: "Transforms CSS declarations into a JavaScript style object.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "font-size: 14px;\nbackground-color: #111827;",
    sensitive: false,
    transform: (input) => {
      const output = cssToJsObjectUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "minify-css",
    title: "Minify CSS",
    group: "Code Format",
    aliases: ["compact css"],
    keywords: ["css", "stylesheet", "minify"],
    description: "Cleans and minifies CSS stylesheets.",
    inputMode: "multi-line",
    outputMode: "text",
    example: ".headbg{margin:0 8px /*display:none*/ }",
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.cssmin(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid CSS");
      }
    },
  }),
  defineTool({
    id: "format-sql",
    title: "Format SQL",
    group: "Code Format",
    aliases: ["prettify sql"],
    keywords: ["sql", "queries", "format"],
    description: "Formats SQL queries.",
    inputMode: "multi-line",
    outputMode: "text",
    example:
      "SELECT test, test, test FROM xxx WHERE xxx = 1 ORDER BY xxx LIMIT 1, 1",
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = formatSqlQuery(input, {
          keywordCase: "upper",
          tabWidth: 2,
        });
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid SQL");
      }
    },
  }),
  defineTool({
    id: "minify-sql",
    title: "Minify SQL",
    group: "Code Format",
    aliases: ["compact sql"],
    keywords: ["sql", "minify"],
    description: "Cleans and minifies SQL queries.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "SELECT test, test, test \nFROM xxx \nWHERE xxx = 1",
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.sqlmin(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid SQL");
      }
    },
  }),
  defineTool({
    id: "format-xml",
    title: "Format XML/HTML",
    group: "Code Format",
    aliases: ["prettify xml", "prettify html"],
    keywords: ["xml", "html", "format"],
    description: "Formats XML and HTML documents.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '<?xml version="1.0" encoding="UTF-8"><a><b>bbb</b><f>fff</f></a>',
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.xml(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid XML/HTML");
      }
    },
  }),
  defineTool({
    id: "minify-xml",
    title: "Minify XML/HTML",
    group: "Code Format",
    aliases: ["compact xml", "compact html"],
    keywords: ["xml", "html", "minify"],
    description: "Cleans and minifies XML and HTML documents.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '<?xml version="1.0" encoding="UTF-8"><a><b>bbb</b><f>fff</f></a>',
    sensitive: false,
    debounceMs: formatDebounce,
    transform: (input) => {
      try {
        const output = vkbeautify.xmlmin(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid XML/HTML");
      }
    },
  }),
  defineTool({
    id: "yaml-to-json",
    title: "YAML to JSON",
    group: "Data Convert",
    aliases: ["yaml json"],
    keywords: ["yaml", "json", "markup"],
    recommendationTags: ["yaml"],
    description: "Converts YAML to formatted JSON.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "photos:\n  total: 10000\n  total_pages: 910",
    sensitive: false,
    transform: (input) => {
      try {
        const output = JSON.stringify(yaml.load(input), null, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid YAML");
      }
    },
  }),
  defineTool({
    id: "json-to-yaml",
    title: "JSON to YAML",
    group: "Data Convert",
    aliases: ["json yaml"],
    keywords: ["yaml", "json", "markup"],
    description: "Converts JSON to YAML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"photos":{"total":10000,"total_pages":910}}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = yaml.dump(JSON.parse(input));
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "yaml-to-toml",
    title: "YAML to TOML",
    group: "Data Convert",
    aliases: ["yaml toml"],
    keywords: ["yaml", "toml", "markup"],
    description: "Converts YAML to TOML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "title: Toolbox\nitems:\n  - one\n  - two",
    sensitive: false,
    transform: (input) => {
      try {
        const output = yamlToToml(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid YAML");
      }
    },
  }),
  defineTool({
    id: "js-object-to-json",
    title: "JS Object to JSON",
    group: "JSON",
    aliases: ["javascript object to json"],
    keywords: ["js", "json", "object"],
    description: "Converts a JavaScript object literal to JSON.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "{ name: 'John', age: 30, city: 'New York' }",
    sensitive: false,
    transform: (input) => {
      try {
        const output = JSON.stringify(JSON5.parse(input), null, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JavaScript Object");
      }
    },
  }),
  defineTool({
    id: "string-to-json",
    title: "String to JSON",
    group: "JSON",
    aliases: ["json string literal", "escape string for json"],
    keywords: ["string", "json", "escape"],
    description: "Encodes text as a JSON string literal.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "hello\ntoolbox",
    sensitive: false,
    transform: (input) => {
      const output = JSON.stringify(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "json-to-js-object",
    title: "JSON to JS Object",
    group: "JSON",
    aliases: ["json object literal"],
    keywords: ["js", "json", "object"],
    description: "Converts JSON to a JavaScript object literal.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"John","age":30,"city":"New York"}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = JSON5.stringify(JSON.parse(input), null, 2);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-string",
    title: "JSON to String",
    group: "JSON",
    aliases: ["json string to text", "stringify decode"],
    keywords: ["json", "string", "unescape"],
    description: "Decodes a JSON string literal into plain text.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '"hello\\ntoolbox"',
    sensitive: false,
    transform: (input) => {
      try {
        const parsed = JSON.parse(input);
        if (typeof parsed !== "string") {
          invalid("JSON value must be a string");
        }

        return {
          output: parsed,
          meta: lengthStats(input, parsed),
        };
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "JSON value must be a string"
        ) {
          throw error;
        }

        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-typescript-interface",
    title: "JSON to Typescript Interface",
    group: "Code Generate",
    aliases: ["json to ts interface", "json to typescript"],
    keywords: ["json", "typescript", "interface", "ts"],
    description: "Transforms JSON into a TypeScript interface.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToTypescript(input, "interface");
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-typescript-type",
    title: "JSON to Typescript Type",
    group: "Code Generate",
    aliases: ["json to ts type", "json to type alias"],
    keywords: ["json", "typescript", "type", "ts"],
    description: "Transforms JSON into a TypeScript type alias.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToTypescript(input, "type");
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-json-schema",
    title: "JSON to JSON Schema",
    group: "Code Generate",
    aliases: ["json schema"],
    keywords: ["json", "schema"],
    description: "Transforms JSON into a JSON Schema document.",
    inputMode: "multi-line",
    outputMode: "json",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToJsonSchema(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-graphql",
    title: "JSON to GraphQL",
    group: "Code Generate",
    aliases: ["json graphql"],
    keywords: ["json", "graphql", "schema"],
    description: "Transforms JSON into a GraphQL schema.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToGraphql(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-kotlin",
    title: "JSON to Kotlin",
    group: "Code Generate",
    aliases: ["json kotlin"],
    keywords: ["json", "kotlin", "data class"],
    description: "Transforms JSON into Kotlin data classes.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToKotlin(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-go-struct",
    title: "JSON to Go Struct",
    group: "Code Generate",
    aliases: ["json golang struct"],
    keywords: ["json", "go", "golang", "struct"],
    description: "Transforms JSON into a Go struct.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToGoStruct(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-go-bson",
    title: "JSON to Go Bson",
    group: "Code Generate",
    aliases: ["json bson"],
    keywords: ["json", "go", "bson"],
    description: "Transforms JSON into Go bson helpers.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToGoBson(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-jsdoc",
    title: "JSON to JSDoc",
    group: "Code Generate",
    aliases: ["json jsdoc"],
    keywords: ["json", "jsdoc", "docs"],
    description: "Transforms JSON into JSDoc typedefs.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToJSDoc(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-big-query",
    title: "JSON to Big Query Schema",
    group: "Code Generate",
    aliases: ["json bigquery"],
    keywords: ["json", "bigquery", "schema"],
    description: "Transforms JSON into a BigQuery schema.",
    inputMode: "multi-line",
    outputMode: "json",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToBigQuery(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "json-to-toml",
    title: "JSON to TOML",
    group: "Data Convert",
    aliases: ["json toml"],
    keywords: ["json", "toml", "markup"],
    description: "Transforms JSON into TOML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"Toolbox","count":1}',
    sensitive: false,
    transform: (input) => {
      try {
        const output = jsonToToml(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "toml-to-json",
    title: "TOML to JSON",
    group: "Data Convert",
    aliases: ["toml json"],
    keywords: ["toml", "json", "markup"],
    recommendationTags: ["toml"],
    description: "Transforms TOML into JSON.",
    inputMode: "multi-line",
    outputMode: "json",
    example: 'name = "Toolbox"\ncount = 1',
    sensitive: false,
    transform: (input) => {
      try {
        const output = tomlToJson(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid TOML");
      }
    },
  }),
  defineTool({
    id: "toml-to-yaml",
    title: "TOML to YAML",
    group: "Data Convert",
    aliases: ["toml yaml"],
    keywords: ["toml", "yaml", "markup"],
    description: "Transforms TOML into YAML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: 'name = "Toolbox"\ncount = 1',
    sensitive: false,
    transform: (input) => {
      try {
        const output = tomlToYaml(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid TOML");
      }
    },
  }),
  defineTool({
    id: "csv-to-json",
    title: "CSV to JSON",
    group: "Data Convert",
    aliases: ["csv json"],
    keywords: ["csv", "json", "table"],
    description: "Transforms CSV data into JSON records.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "name,count\nToolbox,1",
    sensitive: false,
    transform: (input) => csvToJson(input),
  }),
  defineTool({
    id: "json-to-csv",
    title: "JSON to CSV",
    group: "Data Convert",
    aliases: ["json csv"],
    keywords: ["json", "csv", "table"],
    description: "Transforms a JSON array of objects into CSV.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '[{"name":"Toolbox","count":1}]',
    sensitive: false,
    transform: (input) => {
      try {
        return jsonToCsv(input);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "JSON must be a non-empty array of objects"
        ) {
          throw error;
        }
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "markdown-to-html",
    title: "Markdown to HTML",
    group: "Markup",
    aliases: ["md to html"],
    keywords: ["markdown", "html", "markup"],
    recommendationTags: ["markdown", "html"],
    description: "Transforms Markdown into HTML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "# Hello\n\n- one\n- two",
    sensitive: false,
    transform: (input) => {
      const output = markdownToHtmlUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "html-to-markdown",
    title: "HTML to Markdown",
    group: "Markup",
    aliases: ["html to md"],
    keywords: ["html", "markdown", "markup"],
    recommendationTags: ["html", "markdown"],
    description: "Transforms HTML into Markdown.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "<h1>Hello</h1><p>Toolbox</p>",
    sensitive: false,
    transform: (input) => {
      const output = htmlToMarkdownUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "html-to-jsx",
    title: "HTML to JSX",
    group: "Markup",
    aliases: ["html react jsx"],
    keywords: ["html", "jsx", "react"],
    recommendationTags: ["html", "jsx"],
    description:
      "Transforms HTML attributes and void tags into JSX-friendly markup.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '<label class="field" for="name">Name</label>',
    sensitive: false,
    transform: (input) => {
      const output = htmlToJsxUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "html-to-pug",
    title: "HTML to Pug",
    group: "Markup",
    aliases: ["html pug"],
    keywords: ["html", "pug", "markup"],
    description: "Transforms HTML into Pug.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '<div class="card"><h1>Hello</h1></div>',
    sensitive: false,
    transform: (input) => {
      const output = htmlToPugUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "markdown-to-pug",
    title: "Markdown to Pug",
    group: "Markup",
    aliases: ["md pug"],
    keywords: ["markdown", "pug", "markup"],
    description: "Transforms Markdown into Pug.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "# Hello\n\nToolbox",
    sensitive: false,
    transform: (input) => {
      const output = markdownToPugUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "pug-to-html",
    title: "Pug to HTML",
    group: "Markup",
    aliases: ["pug html"],
    keywords: ["pug", "html", "markup"],
    description: "Transforms Pug into HTML.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "div.card\n  h1 Hello",
    sensitive: false,
    transform: (input) => {
      const output = pugToHtmlUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "pug-to-markdown",
    title: "Pug to Markdown",
    group: "Markup",
    aliases: ["pug markdown"],
    keywords: ["pug", "markdown", "markup"],
    description: "Transforms Pug into Markdown.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "h1 Hello\np Toolbox",
    sensitive: false,
    transform: (input) => {
      const output = pugToMarkdownUsingLibrary(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "hex-to-string",
    title: "Hex to String",
    group: "Encoding",
    aliases: ["hex utf8 decode"],
    keywords: ["hex", "utf8", "decode"],
    description: "Converts a hexadecimal string to UTF-8 text.",
    inputMode: "single-line",
    outputMode: "text",
    example: "72617963617374",
    sensitive: true,
    transform: (input) => {
      const trimmed = input.trim();
      if (!trimmed || trimmed.length % 2 !== 0 || /[^0-9a-f]/i.test(trimmed)) {
        invalid("Invalid Hex");
      }
      const bytes = new Uint8Array(
        trimmed.match(/.{1,2}/g)?.map((part) => Number.parseInt(part, 16)) ??
          [],
      );
      const output = new TextDecoder().decode(bytes);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "string-to-hex",
    title: "String to Hex",
    group: "Encoding",
    aliases: ["utf8 to hex"],
    keywords: ["string", "hex", "encode"],
    description: "Converts UTF-8 text to hexadecimal.",
    inputMode: "single-line",
    outputMode: "text",
    example: "toolbox",
    sensitive: true,
    transform: (input) => {
      const output = Array.from(new TextEncoder().encode(input))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "string-to-regex",
    title: "String to Regex",
    group: "Regex",
    aliases: ["text to regex", "condense regex"],
    keywords: ["string", "regex", "pattern"],
    description:
      "Escapes text into a regex pattern and condenses comma, newline, or space-separated values.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "foo,bar,baz",
    sensitive: false,
    controls: [
      {
        id: "flags",
        label: "Flags",
        type: "select",
        defaultValue: "g",
        options: [
          { label: "g", value: "g" },
          { label: "gi", value: "gi" },
          { label: "gm", value: "gm" },
          { label: "gim", value: "gim" },
        ],
      },
    ],
    buildInput: (draft, controls) => `${draft}|||${controls.flags ?? "g"}`,
    transform: (input) => {
      const [patternSource, flags = "g"] = input.split("|||");
      const separator = (patternSource ?? "").includes("\n")
        ? "\n"
        : (patternSource ?? "").includes(",")
          ? ","
          : " ";
      const output = stringToRegexUsingLibrary(
        patternSource ?? "",
        separator as "," | " " | "\n",
        flags,
      );
      return {
        output,
        meta: [{ label: "Flags", value: flags }],
      };
    },
  }),
  defineTool({
    id: "regex-test",
    title: "Regex Test",
    group: "Regex",
    aliases: ["test regex", "regex tester"],
    keywords: ["regex", "test", "pattern"],
    description:
      "Tests a regex pattern against text and returns match details.",
    inputMode: "multi-line",
    outputMode: "json",
    example: "foo\\d+\n---\nfoo1 foo2 bar",
    sensitive: false,
    controls: [
      {
        id: "flags",
        label: "Flags",
        type: "select",
        defaultValue: "g",
        options: [
          { label: "g", value: "g" },
          { label: "gi", value: "gi" },
          { label: "gm", value: "gm" },
          { label: "gim", value: "gim" },
        ],
      },
    ],
    buildInput: (draft, controls) => `${draft}|||${controls.flags ?? "g"}`,
    transform: (input) => {
      const [value, flags = "g"] = input.split("|||");
      return buildRegexReport(value ?? "", flags);
    },
  }),
  defineTool({
    id: "string-to-color",
    title: "String to Color",
    group: "Color",
    aliases: ["text to color", "hash color"],
    keywords: ["string", "color", "hash"],
    recommendationTags: ["color", "string"],
    description: "Generates a stable color from a string.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "toolbox",
    sensitive: false,
    controls: [
      {
        id: "outputFormat",
        label: "Output Format",
        type: "select",
        defaultValue: "hex",
        options: [
          { label: "HEX", value: "hex" },
          { label: "RGB", value: "rgb" },
        ],
      },
    ],
    buildInput: (draft, controls) =>
      `${draft}|||${controls.outputFormat ?? "hex"}`,
    transform: (input) => {
      const [value, outputFormat = "hex"] = input.split("|||");
      return stringToColor(value ?? "", outputFormat as "hex" | "rgb");
    },
  }),
  defineTool({
    id: "base64-encode",
    title: "Base64 Encode",
    group: "Encoding",
    aliases: ["encode base64"],
    keywords: ["base64", "encode"],
    description: "Encodes text into Base64.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "https://example.com",
    sensitive: true,
    transform: (input) => {
      const output = utf8ToBase64(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "base64-decode",
    title: "Base64 Decode",
    group: "Encoding",
    aliases: ["decode base64"],
    keywords: ["base64", "decode"],
    recommendationTags: ["base64"],
    description: "Decodes Base64 into text.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "aHR0cHM6Ly93d3cucmF5Y2FzdC5jb20=",
    sensitive: true,
    transform: (input) => {
      try {
        const output = base64ToUtf8(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid Base64");
      }
    },
  }),
  defineTool({
    id: "url-encode",
    title: "URL Encode",
    group: "Encoding",
    aliases: ["encode url"],
    keywords: ["url", "encode"],
    description: "Encodes URL entities.",
    inputMode: "single-line",
    outputMode: "text",
    example: "https://example.com",
    sensitive: true,
    transform: (input) => {
      const output = encodeURIComponent(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "url-decode",
    title: "URL Decode",
    group: "Encoding",
    aliases: ["decode url"],
    keywords: ["url", "decode"],
    recommendationTags: ["url", "decode"],
    description: "Decodes URL entities.",
    inputMode: "single-line",
    outputMode: "text",
    example: "https%3A%2F%2Fexample.com",
    sensitive: true,
    transform: (input) => {
      try {
        const output = decodeURIComponent(input);
        return {
          output,
          meta: lengthStats(input, output),
        };
      } catch {
        invalid("Invalid URL encoding");
      }
    },
  }),
  defineTool({
    id: "jwt-decode",
    title: "JWT Decode",
    group: "Encoding",
    aliases: ["decode jwt", "token inspect"],
    keywords: ["jwt", "token", "decode"],
    recommendationTags: ["jwt", "token"],
    description: "Decodes JWT header and payload into JSON.",
    inputMode: "multi-line",
    outputMode: "json",
    example:
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJuYW1lIjoiUmF5Y2FzdCIsImlhdCI6MTUxNjIzOTAyMn0.Rq2-jOY190cFnTIsitqqY_FHLUV11fpXHGgw-ENbn9o",
    sensitive: true,
    transform: (input) => {
      const parts = input.trim().split(".");
      if (parts.length !== 3) {
        invalid("Invalid Token");
      }

      try {
        const header = JSON.parse(decodeBase64Url(parts[0]));
        const payload = JSON.parse(decodeBase64Url(parts[1]));
        const fullJson = { header, payload, signature: parts[2] };
        const meta: ToolMetaItem[] = [];

        meta.push({
          label: "Header Keys",
          value: String(Object.keys(header).length),
        });
        meta.push({
          label: "Payload Keys",
          value: String(Object.keys(payload).length),
        });
        meta.push({
          label: "Has exp",
          value: typeof payload.exp === "number" ? "Yes" : "No",
        });
        meta.push({
          label: "Has iat",
          value: typeof payload.iat === "number" ? "Yes" : "No",
        });

        if (typeof payload.iat === "number") {
          meta.push({
            label: "iat",
            value: new Date(payload.iat * 1000).toLocaleString(),
          });
        }

        if (typeof payload.exp === "number") {
          meta.push({
            label: "exp",
            value: new Date(payload.exp * 1000).toLocaleString(),
          });
        }

        return {
          output: JSON.stringify(fullJson, null, 2),
          meta,
        };
      } catch {
        invalid("Error while parsing JSON");
      }
    },
  }),
  defineTool({
    id: "query-string-parse",
    title: "Query String to JSON",
    group: "Encoding",
    aliases: ["parse query string", "qs parse"],
    keywords: ["query", "url", "params"],
    description: "Transforms a query string into formatted JSON.",
    inputMode: "single-line",
    outputMode: "json",
    example: "name=toolbox&tag=ui&tag=dev",
    sensitive: true,
    transform: (input) => queryStringToJson(input),
  }),
  defineTool({
    id: "query-string-stringify",
    title: "JSON to Query String",
    group: "Encoding",
    aliases: ["stringify query string", "qs stringify"],
    keywords: ["query", "url", "params", "json"],
    description: "Transforms a JSON object into a query string.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '{"name":"toolbox","tag":["ui","dev"]}',
    sensitive: true,
    transform: (input) => {
      try {
        return jsonToQueryString(input);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message === "JSON root must be an object"
        ) {
          throw error;
        }
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "html-entity-encode",
    title: "HTML Entity Encode",
    group: "Encoding",
    aliases: ["encode html entities"],
    keywords: ["html", "entity", "encode"],
    description: "Escapes text into HTML entities.",
    inputMode: "multi-line",
    outputMode: "text",
    example: '<div class="card">Toolbox</div>',
    sensitive: false,
    transform: (input) => {
      const output = encodeHtmlEntities(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "html-entity-decode",
    title: "HTML Entity Decode",
    group: "Encoding",
    aliases: ["decode html entities"],
    keywords: ["html", "entity", "decode"],
    description: "Decodes HTML entities back into plain text.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "&lt;div&gt;Toolbox&lt;/div&gt;",
    sensitive: false,
    transform: (input) => {
      const output = decodeHtmlEntityReferences(input);
      return {
        output,
        meta: lengthStats(input, output),
      };
    },
  }),
  defineTool({
    id: "date-to-timestamp",
    title: "Date to Timestamp",
    group: "Date & Time",
    aliases: ["unix timestamp"],
    keywords: ["date", "timestamp", "unix"],
    description: "Converts dates to Unix timestamps in seconds.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "2001-05-22 11:22:00",
    sensitive: false,
    transform: (input) => {
      const parsedDate = Date.parse(input);
      if (!Number.isFinite(parsedDate)) {
        invalid("Invalid Date format");
      }

      const timestamp = String(parsedDate / 1000);
      return {
        output: timestamp,
        meta: timestampMetadata(new Date(parsedDate)),
      };
    },
  }),
  defineTool({
    id: "date-to-utc",
    title: "Date to UTC",
    group: "Date & Time",
    aliases: ["utc date"],
    keywords: ["date", "utc"],
    description: "Converts dates and timestamps to UTC.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "2001-05-22 11:22:00",
    sensitive: false,
    transform: (input) => {
      const parsedDate = Date.parse(input);
      if (!Number.isFinite(parsedDate)) {
        invalid("Invalid Date format");
      }

      const date = new Date(parsedDate);
      return {
        output: date.toUTCString(),
        meta: [
          { label: "ISO", value: date.toISOString() },
          { label: "Timestamp", value: String(Math.floor(parsedDate / 1000)) },
        ],
      };
    },
  }),
  defineTool({
    id: "timestamp-to-date",
    title: "Timestamp to Date",
    group: "Date & Time",
    aliases: ["unix to date"],
    keywords: ["date", "timestamp", "unix"],
    recommendationTags: ["timestamp", "unix"],
    description: "Converts Unix timestamps to local dates.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "1702400391000 or 1702400391",
    sensitive: false,
    transform: (input) => {
      let timestamp = Number(input);
      if (Number.isNaN(timestamp)) {
        invalid("Invalid Unix Timestamp");
      }

      if (input.trim().length < 13) {
        timestamp *= 1000;
      }

      const date = new Date(timestamp);
      return {
        output: date.toString(),
        meta: [
          { label: "ISO", value: date.toISOString() },
          { label: "UTC", value: date.toUTCString() },
        ],
      };
    },
  }),
  defineTool({
    id: "time-to-seconds",
    title: "Time to Seconds",
    group: "Date & Time",
    aliases: ["hh:mm:ss to seconds"],
    keywords: ["time", "seconds"],
    description: "Converts hh:mm:ss to seconds.",
    inputMode: "single-line",
    outputMode: "text",
    example: "11:22:00",
    sensitive: false,
    transform: (input) => {
      const [hours = "0", minutes = "0", seconds = "0"] = input.split(":");
      const result =
        Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);

      if (!Number.isFinite(result)) {
        invalid("Invalid Time Format");
      }

      return {
        output: String(result),
        meta: [
          { label: "Hours", value: hours },
          { label: "Minutes", value: minutes },
          { label: "Seconds", value: seconds },
        ],
      };
    },
  }),
  defineTool({
    id: "tz-convert",
    title: "TZ Convert",
    group: "Date & Time",
    aliases: ["timezone convert", "time zone convert"],
    keywords: ["tz", "timezone", "convert", "zone"],
    recommendationTags: ["tz", "timezone"],
    description:
      "Converts a wall-clock date time from one timezone to another.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "2026-04-19 12:00",
    sensitive: false,
    controls: [
      {
        id: "sourceTimeZone",
        label: "Source TZ",
        type: "select",
        defaultValue: "Asia/Seoul",
        options: commonTimeZones.map((timeZone) => ({
          label: timeZone,
          value: timeZone,
        })),
      },
      {
        id: "targetTimeZone",
        label: "Target TZ",
        type: "select",
        defaultValue: "UTC",
        options: commonTimeZones.map((timeZone) => ({
          label: timeZone,
          value: timeZone,
        })),
      },
    ],
    buildInput: (draft, controls) =>
      `${draft} | ${controls.sourceTimeZone ?? "Asia/Seoul"} | ${controls.targetTimeZone ?? "UTC"}`,
    transform: (input) => {
      const [dateTimeRaw, sourceTimeZoneRaw, targetTimeZoneRaw] = input
        .split("|")
        .map((part) => part.trim());

      if (!dateTimeRaw || !sourceTimeZoneRaw || !targetTimeZoneRaw) {
        invalid("Use: YYYY-MM-DD HH:mm | Source/Zone | Target/Zone");
      }

      if (
        !isValidTimeZone(sourceTimeZoneRaw) ||
        !isValidTimeZone(targetTimeZoneRaw)
      ) {
        invalid("Invalid timezone");
      }

      const components = parseDateTimeInput(dateTimeRaw);
      const epoch = zonedDateTimeToEpoch(components, sourceTimeZoneRaw);
      const date = new Date(epoch);

      return {
        output: formatInTimeZone(date, targetTimeZoneRaw),
        meta: [
          { label: "Source TZ", value: sourceTimeZoneRaw },
          { label: "Target TZ", value: targetTimeZoneRaw },
          { label: "UTC", value: date.toISOString() },
        ],
      };
    },
  }),
  defineTool({
    id: "cron-parse",
    title: "Cron Parse",
    group: "Date & Time",
    aliases: ["cron explain", "cron parser"],
    keywords: ["cron", "schedule", "time"],
    description: "Explains a 5-field cron expression and shows upcoming runs.",
    inputMode: "single-line",
    outputMode: "text",
    example: "*/15 9-18 * * 1-5",
    sensitive: false,
    transform: (input) => parseCronExpression(input),
  }),
  defineTool({
    id: "random-number",
    title: "Random Number",
    group: "Utility",
    aliases: ["number random", "rng"],
    keywords: ["random", "number", "range"],
    description: "Generates a random integer in a range.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "1,100",
    sensitive: false,
    controls: [
      {
        id: "preset",
        label: "Preset",
        type: "select",
        defaultValue: "custom",
        options: [
          { label: "Custom", value: "custom" },
          { label: "1-10", value: "1,10" },
          { label: "1-100", value: "1,100" },
          { label: "1-1000", value: "1,1000" },
        ],
      },
    ],
    buildInput: (draft, controls) =>
      controls.preset && controls.preset !== "custom" ? controls.preset : draft,
    transform: (input) => {
      const [min, max] = input.split(",").map((part) => Number(part.trim()));
      if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
        invalid("Invalid Number");
      }

      const value = Math.floor(Math.random() * (max - min + 1) + min);
      return {
        output: String(value),
        meta: [
          { label: "Min", value: String(min) },
          { label: "Max", value: String(max) },
          { label: "Generated", value: String(value) },
        ],
      };
    },
  }),
  defineTool({
    id: "uuid-generate",
    title: "UUID Generate",
    group: "Utility",
    aliases: ["uuid", "guid"],
    keywords: ["uuid", "guid", "id"],
    description: "Generates UUID values.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "",
    sensitive: false,
    controls: [
      {
        id: "version",
        label: "Version",
        type: "select",
        defaultValue: "v4",
        options: [
          { label: "v4", value: "v4" },
          { label: "v7", value: "v7" },
        ],
      },
      {
        id: "count",
        label: "Count",
        type: "number",
        defaultValue: "1",
        min: 1,
        max: 20,
        step: 1,
        inputMode: "numeric",
      },
    ],
    buildInput: (_, controls) =>
      `${controls.version ?? "v4"}|||${controls.count?.trim() ? controls.count : "1"}`,
    transform: (input) => {
      const [version = "v4", count = "1"] = input.split("|||");
      return generateUuids(version as "v4" | "v7", Number(count));
    },
  }),
  defineTool({
    id: "hash-generator",
    title: "Hash Generator",
    group: "Utility",
    aliases: ["text hash", "checksum"],
    keywords: ["hash", "checksum", "text"],
    description: "Generates a deterministic hash string from text.",
    inputMode: "single-line",
    outputMode: "text",
    example: "toolbox",
    sensitive: true,
    controls: [
      {
        id: "algorithm",
        label: "Algorithm",
        type: "select",
        defaultValue: "fnv1a32",
        options: [
          { label: "FNV-1a 32", value: "fnv1a32" },
          { label: "DJB2", value: "djb2" },
          { label: "CRC32", value: "crc32" },
        ],
      },
    ],
    buildInput: (draft, controls) =>
      `${draft}|||${controls.algorithm ?? "fnv1a32"}`,
    transform: (input) => {
      const [value, algorithm = "fnv1a32"] = input.split("|||");
      return hashText(value ?? "", algorithm as "fnv1a32" | "djb2" | "crc32");
    },
  }),
  defineTool({
    id: "diff-text",
    title: "Diff Text",
    group: "Utility",
    aliases: ["text diff", "line diff"],
    keywords: ["diff", "compare", "text"],
    description: "Compares two texts and shows a line-by-line diff.",
    inputMode: "multi-line",
    outputMode: "text",
    example: "hello\nworld\n---\nhello\ntoolbox",
    sensitive: false,
    transform: (input) => diffLines(input),
  }),
  defineTool({
    id: "json-path",
    title: "JSON Path",
    group: "JSON",
    aliases: ["jsonpath", "json lookup"],
    keywords: ["json", "path", "extract"],
    description: "Extracts a value from JSON using dot or bracket path syntax.",
    inputMode: "multi-line",
    outputMode: "json",
    example: '$.items[0].name\n---\n{"items":[{"name":"Toolbox"}]}',
    sensitive: false,
    transform: (input) => {
      try {
        return jsonPathLookup(input);
      } catch (error) {
        if (error instanceof Error && error.message === "Path not found") {
          throw error;
        }
        invalid("Invalid JSON");
      }
    },
  }),
  defineTool({
    id: "hex-to-rgb",
    title: "Hex to RGB",
    group: "Color",
    aliases: ["color hex rgb"],
    keywords: ["color", "hex", "rgb"],
    recommendationTags: ["hex", "color"],
    description: "Converts a hex color to RGB.",
    inputMode: "single-line",
    outputMode: "structured",
    example: "#51cf75",
    sensitive: false,
    controls: [
      {
        id: "outputFormat",
        label: "Output Format",
        type: "select",
        defaultValue: "comma",
        options: [
          { label: "Comma", value: "comma" },
          { label: "Space", value: "space" },
        ],
      },
    ],
    buildInput: (draft, controls) =>
      `${draft}|||${controls.outputFormat ?? "comma"}`,
    transform: (input) => {
      const [value, outputFormat = "comma"] = input.split("|||");
      const [red, green, blue] = hexColorToRgb(value ?? "");
      const output =
        outputFormat === "space"
          ? `${red} ${green} ${blue}`
          : `${red},${green},${blue}`;
      return {
        output,
        meta: [
          { label: "Red", value: String(red) },
          { label: "Green", value: String(green) },
          { label: "Blue", value: String(blue) },
        ],
      };
    },
  }),
  defineTool({
    id: "rgb-to-hex",
    title: "RGB to Hex",
    group: "Color",
    aliases: ["color rgb hex"],
    keywords: ["color", "hex", "rgb"],
    recommendationTags: ["rgb", "color"],
    description: "Converts RGB to a hex color.",
    inputMode: "single-line",
    outputMode: "text",
    example: "81,207,117",
    sensitive: false,
    controls: [
      {
        id: "outputCase",
        label: "Output Case",
        type: "select",
        defaultValue: "upper",
        options: [
          { label: "Uppercase", value: "upper" },
          { label: "Lowercase", value: "lower" },
        ],
      },
    ],
    buildInput: (draft, controls) =>
      `${draft}|||${controls.outputCase ?? "upper"}`,
    transform: (input) => {
      const [value, outputCase = "upper"] = input.split("|||");
      const hex = `#${normalizeRgb(value ?? "")
        .map((channel) => channel.toString(16).padStart(2, "0"))
        .join("")}`;
      const output =
        outputCase === "lower" ? hex.toLowerCase() : hex.toUpperCase();
      return {
        output,
        meta: [
          { label: "Case", value: outputCase },
          { label: "Length", value: String(output.length) },
        ],
      };
    },
  }),
];
