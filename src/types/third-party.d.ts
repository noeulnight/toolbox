declare module "generate-schema" {
  export function bigquery(input: unknown): unknown;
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
