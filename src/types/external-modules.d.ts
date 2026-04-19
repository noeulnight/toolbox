declare module "@walmartlabs/json-to-simple-graphql-schema/lib" {
  export function jsonToSchema(input: { jsonInput: string }): { value: string };
}

declare module "generate-schema" {
  export function bigquery(input: unknown): unknown;
}

declare module "html2pug" {
  const html2pug: (
    input: string,
    options?: { fragment?: boolean },
  ) => string;
  export default html2pug;
}

declare module "htmltojsx" {
  export default class HTMLtoJSX {
    constructor(options?: { createClass?: boolean });
    convert(input: string): string;
  }
}

declare module "markdown-it" {
  export default class MarkdownIt {
    render(input: string): string;
  }
}

declare module "pug" {
  const pug: {
    compile(input: string): () => string;
  };
  export default pug;
}
