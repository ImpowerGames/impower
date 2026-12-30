import { withoutFrontMatterComment } from "./codeComments";

export function startsFrontMatterField(text: string): boolean {
  const colon = text.indexOf(":");
  const keyword = text.slice(0, colon);
  return colon > 0 && !keyword.includes("=") && withoutFrontMatterComment(keyword) === keyword;
}
