import type { PrintedPart } from "../../../sparkdown/src/display/storyParts";
import { readStoryTag } from "../../../sparkdown/src/display/storyTags";
import { FormattedText } from "../types/FormattedText";
import { TextOptions } from "../types/TextOptions";

export const SOURCE_COLOR = "#808080";

type PrintedLook = "bold" | "italic" | "underline" | "strike" | "center";

const PRINTED_TAGS: Readonly<Record<string, (argument: string | undefined) => PrintedLook | undefined>> = {
  b: () => "bold",
  i: () => "italic",
  u: () => "underline",
  s: () => "strike",
  align: (argument) => (argument?.trim().toLowerCase() === "center" ? "center" : undefined),
};

export const isPrintedTag = (content: string): boolean => {
  const tag = readStoryTag(content);
  return tag.known && Object.hasOwn(PRINTED_TAGS, tag.name);
};

const styleTemplate = (
  looks: readonly { name: string; look: PrintedLook | undefined }[],
  fromSource: boolean,
  overrides?: TextOptions,
): Omit<FormattedText, "text"> => {
  const template: Omit<FormattedText, "text"> = {};
  const has = (look: PrintedLook) => looks.some((entry) => entry.look === look);
  if (has("bold")) {
    template.bold = true;
  }
  if (has("italic")) {
    template.italic = true;
  }
  if (has("underline")) {
    template.underline = true;
  }
  if (has("strike")) {
    template.strike = true;
  }
  if (looks.findLast((entry) => entry.name === "align")?.look === "center") {
    template.align = "center";
  }
  if (fromSource) {
    template.color = SOURCE_COLOR;
  }
  return { ...template, ...overrides };
};

export const styleText = (
  runs: readonly PrintedPart[],
  overrides?: TextOptions,
  at?: number[],
): FormattedText[] => {
  const textChunks: FormattedText[] = [];
  const looks: { name: string; look: PrintedLook | undefined }[] = [];
  let template: Omit<FormattedText, "text"> | undefined;
  let index = 0;
  let tabbed = false;
  let source: boolean | undefined;
  for (const run of runs) {
    if (run.kind === "tag") {
      const tag = run.tag;
      if (Object.hasOwn(PRINTED_TAGS, tag.name)) {
        if (tag.closes) {
          const open = looks.findLastIndex((entry) => entry.name === tag.name);
          if (open >= 0) looks.splice(open, 1);
        } else {
          looks.push({ name: tag.name, look: PRINTED_TAGS[tag.name]!(tag.argument) });
        }
        template = undefined;
      }
      continue;
    }
    if (run.kind === "directive" || run.kind === "escape") continue;
    const fromSource = run.kind === "source";
    if (fromSource !== source) {
      source = fromSource;
      template = undefined;
    }
    for (let unit = 0; unit < run.text.length; unit += 1) {
      const char = run.text[unit]!;
      const position = at?.[index];
      index += 1;
      const shown = char === "\t" && !tabbed ? "    " : char;
      if (char === "\t") tabbed = true;
      for (const piece of shown) {
        template ??= styleTemplate(looks, fromSource, overrides);
        textChunks.push(position === undefined ? { text: piece, ...template } : { text: piece, ...template, at: [position] });
      }
    }
  }
  return textChunks;
};
