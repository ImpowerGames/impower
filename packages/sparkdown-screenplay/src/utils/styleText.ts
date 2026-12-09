import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SPAN_CLOSE,
  isStyleCode,
  readSpanOpen,
  readTagCode,
} from "../../../sparkdown/src/display/displayStyle";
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
  return tag.known && tag.name in PRINTED_TAGS;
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
  if (has("center")) {
    template.align = "center";
  }
  if (fromSource) {
    template.color = SOURCE_COLOR;
  }
  return { ...template, ...overrides };
};

export const styleText = (
  text: string,
  overrides?: TextOptions,
  at?: number[],
): FormattedText[] => {
  const textChunks: FormattedText[] = [];
  const looks: { name: string; look: PrintedLook | undefined }[] = [];
  const spans: string[] = [];
  let source = 0;
  const chars = text.replace("\t", "    ");
  const tab = text.indexOf("\t");
  const placed =
    at && tab >= 0 ? [...at.slice(0, tab), ...new Array<number>(4).fill(at[tab]!), ...at.slice(tab + 1)] : at;
  let template: Omit<FormattedText, "text"> | undefined;
  for (let i = 0; i < chars.length; ) {
    const code = readTagCode(chars, i);
    if (code) {
      const tag = readStoryTag(code.content);
      if (tag.known && tag.name in PRINTED_TAGS) {
        if (tag.closes) {
          const index = looks.findLastIndex((entry) => entry.name === tag.name);
          if (index >= 0) looks.splice(index, 1);
        } else {
          looks.push({ name: tag.name, look: PRINTED_TAGS[tag.name]!(tag.argument) });
        }
        template = undefined;
      }
      i = code.next;
      continue;
    }
    const opened = readSpanOpen(chars, i);
    if (opened) {
      spans.push(opened.mark);
      i = opened.next;
      continue;
    }
    const char = chars[i]!;
    const position = placed?.[i];
    i += 1;
    if (char === SPAN_CLOSE) {
      spans.pop();
    } else if (char === SCAN_OPEN) {
      source += 1;
      template = undefined;
    } else if (char === SCAN_CLOSE) {
      source = Math.max(0, source - 1);
      template = undefined;
    } else if (!isStyleCode(char)) {
      template ??= styleTemplate(looks, source > 0, overrides);
      textChunks.push(position === undefined ? { text: char, ...template } : { text: char, ...template, at: [position] });
    }
  }
  return textChunks;
};
