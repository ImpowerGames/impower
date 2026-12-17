import { readDirective } from "@impower/sparkdown/src/compiler/utils/readDirective";
import {
  appendPart,
  compileDirective,
  compileTag,
  valuePart,
  type StoryPart,
} from "@impower/sparkdown/src/display/storyParts";
import { markTags } from "@impower/sparkdown/src/display/shorthandTags";

const TAG_OPEN = "⟨";
const TAG_CLOSE = "⟩";
const VALUE_OPEN = "⟪";
const VALUE_CLOSE = "⟫";
const RAW_OPEN = "⟦";
const RAW_CLOSE = "⟧";

export const tagCode = (content: string): string => `${TAG_OPEN}${content}${TAG_CLOSE}`;

export const scanned = (text: string): string => `${VALUE_OPEN}${text}${VALUE_CLOSE}`;

export const rawSpan = (text: string): string => `${RAW_OPEN}${text}${RAW_CLOSE}`;

export const opens = (mark: string): string => tagCode(markTags(mark)!.open);

export const closes = (mark: string): string => tagCode(markTags(mark)!.close);

export const span = (mark: string, text: string): string => opens(mark) + text + closes(mark);

const directiveAt = (
  text: string,
  at: number,
): { run: StoryPart; next: number } | undefined => {
  const bracket = text.startsWith("[[", at) ? "image" : text.startsWith("((", at) ? "audio" : undefined;
  if (!bracket) return undefined;
  const close = text.indexOf(bracket === "image" ? "]]" : "))", at + 2);
  if (close < 0) return undefined;
  let next = close + 2;
  while (text[next] === " " || text[next] === "\t") next += 1;
  return {
    run: { kind: "directive", directive: compileDirective(readDirective(bracket, text.slice(at + 2, close))) },
    next,
  };
};

export function partsOf(marked: string): StoryPart[] {
  const runs: StoryPart[] = [];
  let at = 0;
  while (at < marked.length) {
    const c = marked[at]!;
    const close = c === TAG_OPEN ? TAG_CLOSE : c === VALUE_OPEN ? VALUE_CLOSE : c === RAW_OPEN ? RAW_CLOSE : undefined;
    if (close) {
      const end = marked.indexOf(close, at + 1);
      const content = marked.slice(at + 1, end);
      if (c === TAG_OPEN) {
        const tag = compileTag(content);
        if (tag) runs.push({ kind: "tag", tag });
      } else {
        appendPart(runs, c === VALUE_OPEN ? valuePart(content) : { kind: "raw", text: content });
      }
      at = end + 1;
      continue;
    }
    const directive = directiveAt(marked, at);
    if (directive) {
      runs.push(directive.run);
      at = directive.next;
      continue;
    }
    if (c === "\\" && at + 1 < marked.length) {
      appendPart(runs, { kind: "text", text: marked.slice(at, at + 2) });
      at += 2;
      continue;
    }
    appendPart(runs, { kind: "text", text: c });
    at += 1;
  }
  return runs;
}
