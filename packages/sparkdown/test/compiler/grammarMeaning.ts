import { readBuiltPattern, type PatternNode } from "../../../../definitions/src/grammarPattern";

type Captures = Record<string, Record<string, any>> | undefined;

type Rule = Record<string, any>;

export interface RuleMeaning {
  fields: Record<string, unknown>;
  match?: string;
  begin?: string;
  closers?: string[];
  stops?: string[];
  patterns?: string[];
}

const PATTERN_KEYS = ["match", "begin", "end", "captures", "beginCaptures", "endCaptures", "patterns"];

const SINGLE_CHARACTER_CLASS = /^\[\\?([^\\^])\]$/;

export const includesOf = (patterns: Rule[]): string[] => patterns.map(({ include }) => String(include).replace(/^#/, ""));

const readerOf = ({ patterns, emit, ...own }: Rule): string =>
  [...(patterns ? [includesOf(patterns).join("|")] : []), ...(Object.keys(own).length > 0 ? [JSON.stringify(own)] : [])].join(" ");

class PatternMeaning {
  private readonly groups = new Map<number, PatternNode>();

  private readonly labels = new Map<string, number>();

  private readonly captures: Captures;

  private readonly begin: PatternMeaning | undefined;

  readonly root: PatternNode;

  constructor(source: string, captures: Captures, begin?: PatternMeaning) {
    this.captures = captures;
    this.begin = begin;
    this.root = readBuiltPattern(source);
    this.collect(this.root);
  }

  private collect(node: PatternNode) {
    if (node.type === "numbered") {
      this.groups.set(node.index, node.content);
      if (node.label !== undefined) this.labels.set(node.label, node.index);
    }
    if (node.type === "sequence") node.items.forEach((item) => this.collect(item));
    else if (node.type === "options") node.options.forEach((option) => this.collect(option));
    else if (node.type === "repeat") this.collect(node.item);
    else if ("content" in node) this.collect(node.content);
  }

  alternatives(node: PatternNode): PatternNode[][] {
    if (node.type === "options") return node.options.flatMap((option) => this.alternatives(option));
    const items = this.items(node);
    return items.length === 1 && items[0]!.type === "options" ? this.alternatives(items[0]!) : [items];
  }

  private items(node: PatternNode): PatternNode[] {
    if (node.type === "sequence") return node.items.flatMap((item) => this.items(item));
    if (node.type === "group") return this.items(node.content);
    if (node.type === "numbered" && !this.captures?.[node.index]) return this.items(node.content);
    return [node];
  }

  text(node: PatternNode): string {
    return this.alternatives(node).map((items) => this.write(items)).join(" | ");
  }

  write(items: PatternNode[]): string {
    return items.map((item) => this.one(item)).join(" ");
  }

  private one(node: PatternNode): string {
    switch (node.type) {
      case "text":
        if ("^$.".includes(node.text)) return node.text;
        return /^\\[A-Za-z0-9]/.test(node.text) ? node.text : `'${node.text.replace(/^\\(?=.)/, "")}'`;
      case "class": {
        const [, only] = SINGLE_CHARACTER_CLASS.exec(node.text) ?? [];
        return only === undefined ? node.text : `'${only}'`;
      }
      case "options":
        return `(${this.text(node)})`;
      case "look":
        if (node.kind.endsWith("!")) {
          return this.alternatives(node.content).map((items) => `(${node.kind}${this.write(items)})`).join(" ");
        }
        return `(${node.kind}${this.text(node.content)})`;
      case "repeat":
        return this.repeated(node.item, node.times);
      case "numbered":
        return this.read(node.index, node.content);
      case "numberedReference":
        return `(=${(this.begin ?? this).textOfGroup(node.index)})`;
      case "reference":
        return `(=${this.textOfGroup(this.labels.get(node.label))})`;
      case "call":
        return `call of ${node.name}`;
      default:
        throw new Error(`cannot read a ${node.type} of a built pattern`);
    }
  }

  private textOfGroup(index: number | undefined): string {
    const group = index === undefined ? undefined : this.groups.get(index);
    if (!group) throw new Error(`refers back to group ${index}, which no pattern before it has`);
    return this.text(group);
  }

  private repeated(item: PatternNode, times: string): string {
    const [only, ...others] = this.items(item);
    if (only && others.length === 0) {
      if (times === "?" && only.type === "numbered") {
        const [part, ...parts] = this.items(only.content);
        if (parts.length === 0 && part?.type === "repeat" && part.times === "+") {
          return this.read(only.index, { ...part, times: "*" });
        }
      }
      return `${this.one(only)}${times}`;
    }
    return `(${this.text(item)})${times}`;
  }

  private read(index: number, content: PatternNode): string {
    const reader = readerOf(this.captures![index]!);
    const alternatives = this.alternatives(content);
    if (alternatives.length > 1) return `<${reader}: ${this.text(content)}>`;
    const items = [...alternatives[0]!];
    const before: PatternNode[] = [];
    const after: PatternNode[] = [];
    while (items[0]?.type === "look" && items[0].kind.startsWith("?<")) before.push(items.shift()!);
    for (let last = items.at(-1); last?.type === "look" && !last.kind.startsWith("?<"); last = items.at(-1)) {
      after.unshift(items.pop()!);
    }
    return [...before.map((node) => this.one(node)), `<${reader}: ${this.write(items)}>`, ...after.map((node) => this.one(node))].join(" ");
  }

  private isZeroWidth(node: PatternNode): boolean {
    return node.type === "look" || (node.type === "text" && ["^", "$", "\\G"].includes(node.text));
  }

  ends(): { closers: string[]; stops: string[] } {
    const closers: string[] = [];
    const stops = new Set<string>();
    const stop = (lead: PatternNode[], items: PatternNode[]) => {
      const last = items.at(-1);
      if (last?.type === "look" && last.kind === "?=" && items.every((item) => this.isZeroWidth(item))) {
        for (const inner of this.alternatives(last.content)) stop([...lead, ...items.slice(0, -1)], inner);
      } else stops.add(this.write([...lead, ...items]));
    };
    for (const items of this.alternatives(this.root)) {
      if (items.every((item) => this.isZeroWidth(item))) stop([], items);
      else closers.push(this.write(items));
    }
    return { closers, stops: [...stops].sort() };
  }
}

export const meaningOf = (rule: Rule): RuleMeaning => {
  const fields = Object.fromEntries(Object.entries(rule).filter(([key]) => !PATTERN_KEYS.includes(key)));
  const meaning: RuleMeaning = { fields };
  const read = (key: string, captures: string, begin?: PatternMeaning) =>
    new PatternMeaning(rule[key], rule[captures], begin);
  if (rule["match"] !== undefined) {
    const match = read("match", "captures");
    meaning.match = match.text(match.root);
  }
  if (rule["begin"] !== undefined) {
    const begin = read("begin", "beginCaptures");
    meaning.begin = begin.text(begin.root);
    Object.assign(meaning, read("end", "endCaptures", begin).ends());
  }
  if (rule["patterns"]) meaning.patterns = includesOf(rule["patterns"]);
  return meaning;
};
