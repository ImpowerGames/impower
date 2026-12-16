import type { CompiledTag, StoryPart } from "../../src/display/storyParts";
import { tagMarks } from "../../src/display/shorthandTags";

export interface StyleSegment {
  text: string;
  marks?: string[];
  value?: true;
}

const contentOf = (tag: CompiledTag): string =>
  tag.argument !== undefined ? `${tag.name}=${tag.argument}` : tag.name;

export function styleSegments(runs: readonly StoryPart[]): StyleSegment[] {
  const out: StyleSegment[] = [];
  const marks: { mark: string; tag?: string }[] = [];
  let current: StyleSegment | null = null;
  const write = (text: string, value: boolean, extra?: string) => {
    for (const char of text) {
      if (!current || Boolean(current.value) !== value) {
        current = { text: "" };
        const shown = [...marks.map((entry) => entry.mark), ...(extra ? [extra] : [])];
        if (shown.length > 0) current.marks = shown;
        if (value) current.value = true;
        out.push(current);
      }
      current.text += char;
    }
  };
  for (const run of runs) {
    if (run.kind === "tag") {
      if (run.tag.closes) {
        const closed = marks.findLastIndex((entry) => entry.tag === run.tag.name);
        if (closed >= 0) {
          marks.splice(closed, 1);
          current = null;
        }
        continue;
      }
      const shorthand = tagMarks(contentOf(run.tag));
      if (shorthand) {
        marks.push({ mark: shorthand.marks, tag: shorthand.tag });
        current = null;
      }
      continue;
    }
    if (run.kind === "directive") continue;
    if (run.kind === "raw") {
      current = null;
      write(run.text, false, "`");
      current = null;
      continue;
    }
    write(run.text, run.kind === "value");
  }
  return out;
}
