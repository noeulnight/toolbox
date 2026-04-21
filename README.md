# Toolbox

[![React](https://img.shields.io/badge/React-19-222222?logo=react)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8-222222?logo=vite)](https://vite.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-222222?logo=typescript)](https://www.typescriptlang.org/)
[![Vitest](https://img.shields.io/badge/Vitest-4-222222?logo=vitest)](https://vitest.dev/)

Toolbox is a browser-based collection of text, data, encoding, and formatting utilities built for quick everyday conversion work.

It provides 83 tools across text cleanup, JSON utilities, formatters, code generation helpers, encoders, date and time utilities, regex helpers, color conversion, and general-purpose developer utilities.

![Toolbox preview](./docs/tool.png)

## Installation & Usage

Toolbox is a Vite application with a React and TypeScript frontend.

```bash
npm install
npm run dev
```

Then open the local Vite URL in your browser.

## Highlights

- Search-first tool browser with category filters and keyboard-friendly navigation.
- Editor-based input and output workspace powered by CodeMirror.
- Structured result summaries for tools that return metadata in addition to output.
- Local state persistence for recent tools, UI preferences, and non-sensitive drafts.
- Sensitive tools are excluded from persisted draft storage.

## Included Tool Groups

- `Text`: case transforms, trimming, sorting, dedupe, slug helpers, and line utilities.
- `JSON`: formatting, minifying, escaping, path lookup, and schema-oriented helpers.
- `Code Format`: SQL, CSS, HTML, XML, Markdown, and related formatting tools.
- `Code Generate`: JSON to TypeScript, GraphQL, SQL, and other code generation helpers.
- `Data Convert`: cross-format conversion between common developer-facing formats.
- `Markup`: HTML, Markdown, and markup-oriented transforms.
- `Encoding`: Base64, URL, JWT, query string, and HTML entity utilities.
- `Date & Time`: timestamp conversion, timezone conversion, cron parsing, and time helpers.
- `Regex`: regex generation and matching helpers.
- `Color`: hex and RGB conversion helpers.
- `Utility`: UUID generation, random values, hashing, and text diff helpers.

## Development

```bash
npm run dev
npm run build
npm run preview
```

## Testing

```bash
npm run lint
npm run test
```
