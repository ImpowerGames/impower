export function strippedMarkdown(markdown: string): string {
  let output = markdown;

  output = output.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");

  output = output.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");

  output = output.replace(/^\s*>\s+/gm, "");

  output = output.replace(/^#{1,6}\s+(.*)$/gm, "$1");

  output = output.replace(/([\*_]{1,3})(\S.*?\S{0,1})\1/g, "$2");

  output = output.replace(/`(.+?)`/g, "'$1'");

  output = output.replace(/```([\s\S]*?)```/g, "$1");

  output = output.replace(/^([\s\t]*[\*\-\_]){3,}\s*$/gm, "");

  output = output.replace(/^[\s\t]*[\*\-\+]\s+/gm, "");
  output = output.replace(/^[\s\t]*\d+\.\s+/gm, "");

  return output.trim();
}
