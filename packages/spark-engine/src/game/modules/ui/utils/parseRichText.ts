import { FLAG_TAGS, VALUE_TAGS } from "@impower/sparkdown/src/display/tagLooks";

export { FLAG_TAGS, VALUE_TAGS };

export interface RichTextSegment {
  text: string;
  style?: Record<string, string>;
  tag?: string;
}

const ELEMENT_RUN_TAGS: Record<string, string> = {
  sub: "sub",
  sup: "sup",
};

const JOINED_STYLES: ReadonlySet<string> = new Set(["text-decoration-line"]);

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

export function parseRichText(input: string): RichTextSegment[] {
  const runs: RichTextSegment[] = [];
  const open: { tag: string; style: Record<string, string> }[] = [];
  let buffer = "";

  const activeStyle = (): Record<string, string> | undefined => {
    if (open.length === 0) {
      return undefined;
    }
    return mergeStyles(open.map((entry) => entry.style));
  };

  const activeTag = (): string | undefined => {
    for (let d = open.length - 1; d >= 0; d--) {
      const mapped = ELEMENT_RUN_TAGS[open[d]!.tag];
      if (mapped) {
        return mapped;
      }
    }
    return undefined;
  };

  const flush = (): void => {
    if (!buffer) {
      return;
    }
    const style = activeStyle();
    const tag = activeTag();
    const prev = runs[runs.length - 1];
    if (prev && prev.tag === tag && sameStyle(prev.style, style)) {
      prev.text += buffer;
    } else {
      const run: RichTextSegment = { text: buffer };
      if (style) {
        run.style = style;
      }
      if (tag) {
        run.tag = tag;
      }
      runs.push(run);
    }
    buffer = "";
  };

  let i = 0;
  while (i < input.length) {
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
    const style =
      Object.hasOwn(VALUE_TAGS, name) ? VALUE_TAGS[name]!(value) : Object.hasOwn(FLAG_TAGS, name) ? FLAG_TAGS[name]! : {};
    flush();
    open.push({ tag: name, style });
    i += raw.length;
  }

  flush();
  return runs;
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
  return runs.length <= 1 && !runs[0]?.style;
}
