import { ownEntry } from "../../../core/utils/ownEntry";
import { shownText, type StoryText } from "@impower/sparkdown/src/display/storyParts";
import { FLAG_TAGS, VALUE_TAGS, tagClass } from "@impower/sparkdown/src/display/tagLooks";

export { FLAG_TAGS, VALUE_TAGS };

export interface RichTextSegment {
  text: string;
  classes?: string[];
  style?: Record<string, string>;
  tag?: string;
}

const ELEMENT_RUN_TAGS: Record<string, string> = {
  sub: "sub",
  sup: "sup",
};

const JOINED_STYLES: ReadonlySet<string> = new Set(["text-decoration-line"]);

export function mergeClasses(
  lists: readonly (readonly string[] | undefined)[],
): string[] | undefined {
  const merged: string[] = [];
  for (const list of lists) {
    if (!list) continue;
    for (const cls of list) {
      if (cls && !merged.includes(cls)) {
        merged.push(cls);
      }
    }
  }
  return merged.length > 0 ? merged : undefined;
}

export function sameClasses(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const aLen = a?.length ?? 0;
  const bLen = b?.length ?? 0;
  if (aLen !== bLen) return false;
  for (let i = 0; i < aLen; i += 1) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

export function mergeStyles(
  styles: readonly Record<string, string>[],
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const style of styles) {
    for (const [key, value] of Object.entries(style)) {
      const before = merged[key];
      if (!before || !JOINED_STYLES.has(key)) {
        merged[key] = value;
      } else if (!before.split(" ").includes(value)) {
        merged[key] = `${before} ${value}`;
      }
    }
  }
  return merged;
}

const TAG_RE = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)(?:=("[^"]*"|[^>]*))?>/;

export interface RichTextWriter {
  write(input: string): void;
  insert(segments: readonly RichTextSegment[]): void;
  finish(): RichTextSegment[];
}

export function richTextWriter(): RichTextWriter {
  const runs: RichTextSegment[] = [];
  const open: { tag: string; className?: string; style?: Record<string, string> }[] = [];
  let buffer = "";
  let inNoParse = false;

  const activeClasses = (): string[] | undefined =>
    mergeClasses(open.map((entry) => (entry.className ? [entry.className] : undefined)));

  const activeStyle = (): Record<string, string> | undefined => {
    const styles = open
      .map((entry) => entry.style)
      .filter((s): s is Record<string, string> => Boolean(s && Object.keys(s).length > 0));
    if (styles.length === 0) {
      return undefined;
    }
    return mergeStyles(styles);
  };

  const activeTag = (): string | undefined => {
    for (let d = open.length - 1; d >= 0; d--) {
      const mapped = ownEntry(ELEMENT_RUN_TAGS, open[d]!.tag);
      if (mapped) {
        return mapped;
      }
    }
    return undefined;
  };

  const push = (
    text: string,
    classes: string[] | undefined,
    style: Record<string, string> | undefined,
    tag: string | undefined,
  ): void => {
    const prev = runs[runs.length - 1];
    if (prev && prev.tag === tag && sameClasses(prev.classes, classes) && sameStyle(prev.style, style)) {
      prev.text += text;
    } else {
      const run: RichTextSegment = { text };
      if (classes && classes.length > 0) {
        run.classes = classes;
      }
      if (style && Object.keys(style).length > 0) {
        run.style = style;
      }
      if (tag) {
        run.tag = tag;
      }
      runs.push(run);
    }
  };

  const flush = (): void => {
    if (!buffer) {
      return;
    }
    push(buffer, activeClasses(), activeStyle(), activeTag());
    buffer = "";
  };

  const write = (input: string): void => {
    let i = 0;
    while (i < input.length) {
      if (inNoParse) {
        const end = input.toLowerCase().indexOf("</noparse>", i);
        if (end >= 0) {
          buffer += input.slice(i, end);
          i = end + "</noparse>".length;
          inNoParse = false;
          continue;
        }
        buffer += input.slice(i);
        i = input.length;
        continue;
      }

      if (input[i] !== "<") {
        buffer += input[i];
        i += 1;
        continue;
      }

      const rest = input.slice(i);

      if (/^<noparse>/i.test(rest)) {
        const end = rest.toLowerCase().indexOf("</noparse>");
        if (end >= 0) {
          buffer += rest.slice("<noparse>".length, end);
          i += end + "</noparse>".length;
          continue;
        }
        buffer += rest.slice("<noparse>".length);
        inNoParse = true;
        i = input.length;
        continue;
      }

      const m = TAG_RE.exec(rest);
      if (!m) {
        buffer += "<";
        i += 1;
        continue;
      }

      const [raw, closing, rawName, rawValue] = m;
      const name = rawName!.toLowerCase();

      if (!closing && name === "br") {
        buffer += "\n";
        i += raw.length;
        continue;
      }

      const isKnown =
        Object.hasOwn(FLAG_TAGS, name) || Object.hasOwn(VALUE_TAGS, name) || Object.hasOwn(ELEMENT_RUN_TAGS, name);
      if (!isKnown) {
        buffer += "<";
        i += 1;
        continue;
      }

      if (closing) {
        for (let d = open.length - 1; d >= 0; d--) {
          if (open[d]!.tag === name) {
            flush();
            open.splice(d, 1);
            break;
          }
        }
        i += raw.length;
        continue;
      }

      const value = rawValue?.trim().replace(/^"|"$/g, "") ?? "";
      const className = tagClass(name);
      const style = Object.hasOwn(VALUE_TAGS, name) ? VALUE_TAGS[name]!(value) : undefined;
      flush();
      open.push({
        tag: name,
        ...(className ? { className } : {}),
        ...(style ? { style } : {}),
      });
      i += raw.length;
    }
  };

  const insert = (segments: readonly RichTextSegment[]): void => {
    flush();
    const outerClasses = activeClasses();
    const outerStyle = activeStyle();
    const outerTag = activeTag();
    for (const segment of segments) {
      const classes = mergeClasses([outerClasses, segment.classes]);
      const style = outerStyle ? mergeStyles([outerStyle, segment.style ?? {}]) : segment.style;
      push(segment.text, classes, style, segment.tag ?? outerTag);
    }
  };

  return {
    write,
    insert,
    finish: () => {
      flush();
      return runs;
    },
  };
}

export function parseRichText(input: string): RichTextSegment[] {
  const writer = richTextWriter();
  writer.write(input);
  return writer.finish();
}

function sameStyle(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  if (!a && !b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k) => a[k] === b[k]);
}

export function hasRichText(text: string): boolean {
  return text.includes("<");
}

export function isPlainRichText(runs: RichTextSegment[]): boolean {
  return runs.length <= 1 && !runs[0]?.style && !runs[0]?.classes?.length && !runs[0]?.tag;
}

export function storyTextSegments(parts: StoryText): RichTextSegment[] {
  const runs: RichTextSegment[] = [];
  const open: { name: string; className?: string; style?: Record<string, string>; tag?: string }[] = [];
  const append = (text: string) => {
    if (!text) return;
    const classes = mergeClasses(open.map((entry) => (entry.className ? [entry.className] : undefined)));
    const styles = open
      .map((entry) => entry.style)
      .filter((s): s is Record<string, string> => Boolean(s && Object.keys(s).length > 0));
    const merged = styles.length > 0 ? mergeStyles(styles) : undefined;
    const style = merged && Object.keys(merged).length > 0 ? merged : undefined;
    const tag = open.findLast((entry) => entry.tag)?.tag;
    const previous = runs.at(-1);
    if (previous && previous.tag === tag && sameClasses(previous.classes, classes) && sameStyle(previous.style, style)) {
      previous.text += text;
      return;
    }
    const run: RichTextSegment = { text };
    if (classes) run.classes = classes;
    if (style) run.style = style;
    if (tag) run.tag = tag;
    runs.push(run);
  };
  for (const part of parts) {
    if (part.kind === "raw") append(part.text);
    else if (part.kind === "text") append(shownText([part]));
    else if (part.kind === "tag") {
      const { name, closes, className, look } = part.tag;
      const elementTag = ownEntry(ELEMENT_RUN_TAGS, name);
      if (closes) {
        const at = open.findLastIndex((entry) => entry.name === name);
        if (at >= 0) open.splice(at, 1);
      } else if (name === "br") {
        append("\n");
      } else if (className || look || elementTag) {
        open.push({
          name,
          ...(className ? { className } : {}),
          ...(look && Object.keys(look).length > 0 ? { style: { ...look } } : {}),
          ...(elementTag ? { tag: elementTag } : {}),
        });
      }
    }
  }
  return runs;
}
