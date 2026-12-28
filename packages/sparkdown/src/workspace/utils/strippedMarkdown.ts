const WRITTEN = new RegExp(
  [
    /^[ \t]*(?<fence>`{3,})[^`\n]*\n(?:(?<block>[\s\S]*?)\n)??[ \t]*\k<fence>`*[ \t]*$/u,
    /(?<!`)(?<ticks>`{2,})(?!`)(?<padded>.+?)(?<!`)\k<ticks>(?!`)/u,
    /(?<!`)`(?<span>[^`\n]+)`(?!`)/u,
    /(?<![\p{L}\p{N}])(?<quote>['"])[^`\n]*?\k<quote>(?![\p{L}\p{N}])/u,
    /[]+/u,
  ]
    .map((form) => form.source)
    .join("|"),
  "gmu",
);

type WrittenForms = { block?: string; padded?: string; span?: string; fence?: string };

function plainText(written: string, { fence, block, padded, span }: WrittenForms): string {
  if (fence !== undefined) return block ?? "";
  if (padded !== undefined) return `'${padded.replace(/^ (.*\S.*) $/, "$1")}'`;
  return span === undefined ? written : `'${span}'`;
}

export function strippedMarkdown(markdown: string): string {
  const kept: string[] = [];

  let output = markdown.replace(WRITTEN, (written, ...rest) => {
    kept.push(plainText(written, rest.at(-1) as WrittenForms));
    return `${kept.length - 1}`;
  });

  output = output.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");

  output = output.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

  output = output.replace(/^\s*>\s+/gm, "");

  output = output.replace(/^#{1,6}\s+(.*)$/gm, "$1");

  output = output.replace(/(\*{1,3})(\S.*?\S{0,1})\1/g, "$2");
  output = output.replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])(.*?[^\s_])\1(?![\p{L}\p{N}_])/gu, "$2");

  output = output.replace(/^([\s\t]*[\*\-\_]){3,}\s*$/gm, "");

  output = output.replace(/^[\s\t]*[\*\-\+]\s+/gm, "");
  output = output.replace(/^[\s\t]*\d+\.\s+/gm, "");

  return output.trim().replace(/(\d+)/g, (_, index) => kept[Number(index)]!);
}
