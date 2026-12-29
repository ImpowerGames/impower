const MARKDOWN_SYNTAX = /[\\`*_{}[\]()#+\-.!~<>|&:]/g;

export const plainMarkdown = (text: string): string =>
  text.replace(MARKDOWN_SYNTAX, "\\$&");
