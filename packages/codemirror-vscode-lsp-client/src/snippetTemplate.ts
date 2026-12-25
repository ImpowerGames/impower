const SNIPPET_PART = /\\([\\$}])|\$(\d+)|\$\{(?:\\.|[^\\}])*\}|[^]/g;

export const snippetTemplate = (snippetText: string): string => {
  let template = "";
  for (const [part, escaped, tabStop] of snippetText.matchAll(SNIPPET_PART)) {
    if (tabStop !== undefined) {
      template += `\${${tabStop}}`;
      continue;
    }
    const text = escaped ?? part;
    template += /^[{}]$/.test(text) && /[\\$#]$/.test(template) ? `\\${text}` : text;
  }
  return template;
};
