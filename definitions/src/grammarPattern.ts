export type LookKind = "?=" | "?!" | "?<=" | "?<!";

export type PatternNode =
  | { type: "text"; text: string }
  | { type: "class"; text: string }
  | { type: "look"; kind: LookKind; content: PatternNode }
  | { type: "sequence"; items: PatternNode[] }
  | { type: "options"; options: PatternNode[] }
  | { type: "repeat"; item: PatternNode; times: string }
  | { type: "group"; content: PatternNode }
  | { type: "words"; words: string[]; luau: boolean }
  | { type: "variable"; name: string }
  | { type: "original" }
  | { type: "rule"; name: string; silent?: boolean }
  | { type: "capture"; label?: string; readers: string[]; content: PatternNode }
  | { type: "numbered"; index: number; label?: string; content: PatternNode }
  | { type: "reference"; label: string }
  | { type: "numberedReference"; index: number }
  | { type: "scope"; content: PatternNode }
  | { type: "call"; name: string; variables?: ReadonlyMap<string, unknown> };

export class PatternError extends Error {}

export const fail = (message: string): never => {
  throw new PatternError(message);
};

const TEMPLATE = /^\{\{(#?)([A-Za-z_][A-Za-z0-9_]*|\$original)(!?)\}\}/;
const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;
const ESCAPE = /^\\(?:[pP]\{[^}]*\}|x\{[^}]*\}|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|[^])/;
const READERS = /^\(\?<([A-Za-z_][A-Za-z0-9_]*)?((?:\|?#[A-Za-z_][A-Za-z0-9_]*!?)*)>/;
const LOOKS: LookKind[] = ["?<=", "?<!", "?=", "?!"];

const VARIABLE = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

export const variablesInText = (text: string): string[] => Array.from(text.matchAll(VARIABLE), ([, name]) => name!);

export const replaceVariables = (text: string, value: (name: string) => string): string =>
  text.replace(VARIABLE, (_, name: string) => value(name));

export const replaceVariablesByPlace = (text: string, value: (name: string, isInClass: boolean) => string): string => {
  let replaced = "";
  let from = 0;
  let isInClass = false;
  const flush = (to: number) => {
    const inClass = isInClass;
    replaced += replaceVariables(text.slice(from, to), (name) => value(name, inClass));
    from = to;
  };
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    if (c === "\\") at++;
    else if (c === "[" && !isInClass) {
      flush(at);
      isInClass = true;
    } else if (c === "]" && isInClass) {
      flush(at);
      isInClass = false;
    }
  }
  flush(text.length);
  return replaced;
};

const readClass = (source: string, from: number): number => {
  let at = from + 1;
  if (source[at] === "^") at++;
  for (let first = true; at < source.length; first = false) {
    const c = source[at];
    if (c === "\\") {
      at += 2;
      continue;
    }
    if (c === "[") fail("has `[` inside a character class; write it as `\\[`");
    if (c === "]" && !first) return at + 1;
    if (c === "]") fail("has an empty character class, or a `]` first in one; write that as `\\]`");
    at++;
  }
  return fail("has a `[` that no `]` closes");
};

class PatternReader {
  private at = 0;

  private groups = 0;

  private readonly source: string;

  private readonly isBuilt: boolean;

  constructor(source: string, isBuilt: boolean) {
    this.source = source;
    this.isBuilt = isBuilt;
  }

  read(): PatternNode {
    const node = this.options();
    if (this.at < this.source.length) fail("has a `)` that no `(` opens");
    return node;
  }

  private options(): PatternNode {
    const options = [this.sequence()];
    while (this.source[this.at] === "|") {
      if (!this.isBuilt) {
        fail("writes alternatives with `|`; write them as a list with `-`, one per line, in the field or in a variable");
      }
      this.at++;
      options.push(this.sequence());
    }
    return options.length === 1 ? options[0]! : { type: "options", options };
  }

  private sequence(): PatternNode {
    const items: PatternNode[] = [];
    while (this.at < this.source.length && !"|)".includes(this.source[this.at]!)) {
      const item = this.item();
      const times = QUANTIFIER.exec(this.source.slice(this.at))?.[0];
      if (times === undefined) {
        items.push(item);
        continue;
      }
      this.at += times.length;
      items.push({ type: "repeat", item, times });
    }
    return items.length === 1 ? items[0]! : { type: "sequence", items };
  }

  private item(): PatternNode {
    const rest = this.source.slice(this.at);
    const template = TEMPLATE.exec(rest);
    if (template) return this.template(template);
    const c = rest[0]!;
    if (c === "[") {
      const end = readClass(this.source, this.at);
      const text = this.source.slice(this.at, end);
      this.at = end;
      return { type: "class", text };
    }
    if (c === "(") return this.group(rest);
    if (c === "\\") return this.escape(rest);
    if ("*+?".includes(c)) fail(`repeats nothing with \`${c}\`; write the character as \`[${c}]\``);
    if (rest.startsWith("{{")) fail(`has \`${rest.slice(0, 20)}\`, which is no name in double braces`);
    const text = String.fromCodePoint(rest.codePointAt(0)!);
    this.at += text.length;
    return { type: "text", text };
  }

  private template([whole, hash, name, mark]: RegExpExecArray): PatternNode {
    this.at += whole!.length;
    if (this.isBuilt && (hash || name === "$original")) fail(`holds \`${whole}\`, which no built pattern holds`);
    if (mark) fail(`writes \`${whole}\`; remove the \`!\`, which means nothing after a name`);
    if (hash) return { type: "rule", name: name! };
    return name === "$original" ? { type: "original" } : { type: "variable", name: name! };
  }

  private escape(rest: string): PatternNode {
    const reference = /^\\(?:([1-9]\d*)|k<([^>]*)>|g<([^>]*)>)/.exec(rest);
    if (reference) {
      const [whole, index, label, called] = reference;
      this.at += whole.length;
      if (index !== undefined) {
        if (!this.isBuilt) {
          fail(`refers back with \`${whole}\`; label the group, \`(?<label>…)\`, and write \`\\k<label>\``);
        }
        return { type: "numberedReference", index: Number(index) };
      }
      if (called !== undefined) return this.isBuilt ? { type: "call", name: called } : fail(`calls a group with \`${whole}\`; name the variable, which may include itself`);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(label!)) fail(`refers back with \`${whole}\`, which is no label`);
      return { type: "reference", label: label! };
    }
    const text = ESCAPE.exec(rest)?.[0] ?? fail("ends in a lone `\\`");
    this.at += text.length;
    return { type: "text", text };
  }

  private group(rest: string): PatternNode {
    const look = LOOKS.find((kind) => rest.startsWith(kind, 1));
    if (look) return { type: "look", kind: look, content: this.content(1 + look.length) };
    if (rest.startsWith("(?:")) {
      const content = this.content(3);
      if (!this.isBuilt) fail("writes a group as `(?:…)`; write `(…)`, which does not capture");
      return { type: "group", content };
    }
    if (!rest.startsWith("(?")) {
      if (!this.isBuilt) return { type: "group", content: this.content(1) };
      const index = ++this.groups;
      return { type: "numbered", index, content: this.content(1) };
    }
    const named = READERS.exec(rest);
    if (!named || (!named[1] && !named[2])) {
      return fail(
        `has \`${rest.slice(0, 16)}\`; a group is \`(…)\`, \`(?<#Rule>…)\`, \`(?<#RuleA|#RuleB>…)\`, \`(?<label>…)\`, \`(?<label#Rule>…)\` or a look-around`,
      );
    }
    if (this.isBuilt) {
      if (named[2]) fail(`lets a rule read text with \`${named[0]}\`, which no built pattern holds`);
      const index = ++this.groups;
      return { type: "numbered", index, label: named[1]!, content: this.content(named[0].length) };
    }
    if (named[2]?.includes("!")) fail(`writes \`${named[0]}\`; remove the \`!\`, which means nothing after a name`);
    const readers = (named[2] ?? "")
      .split("|")
      .filter(Boolean)
      .map((reader) => reader.slice(1));
    return {
      type: "capture",
      ...(named[1] ? { label: named[1] } : {}),
      readers,
      content: this.content(named[0].length),
    };
  }

  private content(opening: number): PatternNode {
    this.at += opening;
    const content = this.options();
    if (this.source[this.at] !== ")") fail("has a `(` that no `)` closes");
    this.at++;
    return content;
  }
}

export const readPattern = (source: string): PatternNode => new PatternReader(source, false).read();

export const readBuiltPattern = (source: string): PatternNode => new PatternReader(source, true).read();

export const childrenOf = (node: PatternNode): PatternNode[] => {
  switch (node.type) {
    case "sequence":
      return node.items;
    case "options":
      return node.options;
    case "repeat":
      return [node.item];
    case "look":
    case "group":
    case "capture":
    case "numbered":
    case "scope":
      return [node.content];
    default:
      return [];
  }
};

export const mapChildren = (node: PatternNode, change: (child: PatternNode) => PatternNode): PatternNode => {
  switch (node.type) {
    case "sequence":
      return { ...node, items: node.items.map(change) };
    case "options":
      return { ...node, options: node.options.map(change) };
    case "repeat":
      return { ...node, item: change(node.item) };
    case "look":
    case "group":
    case "capture":
    case "numbered":
    case "scope":
      return { ...node, content: change(node.content) };
    default:
      return node;
  }
};

export const someNode = (node: PatternNode, test: (node: PatternNode) => boolean): boolean =>
  test(node) || childrenOf(node).some((child) => someNode(child, test));

export const repeatsMoreThanOnce = (times: string): boolean => {
  const bounds = /^\{(\d*)(,?)(\d*)\}/.exec(times);
  if (!bounds) return times[0] !== "?";
  const most = bounds[2] ? bounds[3] : bounds[1];
  return most === "" || Number(most) > 1;
};

const MAY_REPEAT_ZERO_TIMES = /^(?:[*?]|\{0[,}])/;

const mayBeEmpty = (node: PatternNode, atEnd = false): boolean => {
  const isEmpty = (child: PatternNode) => mayBeEmpty(child, atEnd);
  switch (node.type) {
    case "text":
      return "^$".includes(node.text) || /^\\[bBAzZG]$/.test(node.text);
    case "look":
      return !atEnd || node.kind !== "?=" || isEmpty(node.content);
    case "reference":
    case "numberedReference":
      return true;
    case "repeat":
      return MAY_REPEAT_ZERO_TIMES.test(node.times) || isEmpty(node.item);
    case "sequence":
      return node.items.every(isEmpty);
    case "options":
      return node.options.some(isEmpty);
    case "class":
    case "words":
    case "call":
      return false;
    default:
      return childrenOf(node).every(isEmpty);
  }
};

type OpenEnd = "lazy repeat" | "look-ahead";

const isOpenLook = ({ kind, content }: PatternNode & { type: "look" }): boolean =>
  (kind === "?=" && !mayBeEmpty(content, true)) || (kind === "?!" && mayBeEmpty(content, true));

export const openEnd = (node: PatternNode): OpenEnd | null => {
  switch (node.type) {
    case "look":
      return isOpenLook(node) ? "look-ahead" : null;
    case "repeat":
      return node.times.length > 1 && node.times.endsWith("?") ? "lazy repeat" : openEnd(node.item);
    case "options": {
      const found = node.options.map(openEnd);
      if (found.includes("lazy repeat")) return "lazy repeat";
      return found.includes("look-ahead") && !mayBeEmpty(node, true) ? "look-ahead" : null;
    }
    case "sequence":
      for (const item of [...node.items].reverse()) {
        const found = openEnd(item);
        if (found || !mayBeEmpty(item)) return found;
      }
      return null;
    default:
      return childrenOf(node).map(openEnd).find((found) => found !== null) ?? null;
  }
};

export const fieldPattern = (value: string | string[]): PatternNode =>
  typeof value === "string" ? readPattern(value) : { type: "options", options: value.map(readPattern) };

export const optionsOf = (node: PatternNode): PatternNode[] => (node.type === "options" ? node.options : [node]);

export const countNodes = (node: PatternNode, test: (node: PatternNode) => boolean): number =>
  childrenOf(node).reduce((count, child) => count + countNodes(child, test), test(node) ? 1 : 0);

export const reachesFirst = (node: PatternNode, test: (node: PatternNode) => boolean): boolean => {
  if (test(node)) return true;
  if (node.type !== "sequence") return childrenOf(node).some((child) => reachesFirst(child, test));
  for (const item of node.items) {
    if (reachesFirst(item, test)) return true;
    if (!mayBeEmpty(item)) return false;
  }
  return false;
};

export const alwaysReaches = (node: PatternNode, test: (node: PatternNode) => boolean): boolean => {
  if (test(node)) return true;
  if (node.type === "options") return node.options.every((option) => alwaysReaches(option, test));
  if (node.type === "repeat" && MAY_REPEAT_ZERO_TIMES.test(node.times)) return false;
  return childrenOf(node).some((child) => alwaysReaches(child, test));
};
