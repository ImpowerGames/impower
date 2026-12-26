export const TRAILING_FRONT_MATTER_COMMENT = /\s+--.*$/;

export function startsFrontMatterField(text: string): boolean {
  const colon = text.indexOf(":");
  const keyword = text.slice(0, colon);
  return colon > 0 && !keyword.includes("=") && !TRAILING_FRONT_MATTER_COMMENT.test(keyword);
}
