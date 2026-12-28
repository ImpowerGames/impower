import { fail, repeatsMoreThanOnce, type PatternNode } from "./grammarPattern.ts";

export type CaptureEntry = { index: number; readers: string[] };

export interface Label {
  label: string;
  reference: string;
}

class LabelScope {
  readonly own: Label[] = [];

  readonly inner: Label[] = [];

  readonly parent: LabelScope | null;

  constructor(parent: LabelScope | null) {
    this.parent = parent;
  }

  add(label: Label) {
    this.own.push(label);
    for (let scope = this.parent; scope; scope = scope.parent) scope.inner.push(label);
  }

  find(name: string): Label | undefined {
    for (const list of ["own", "inner"] as const) {
      for (let scope: LabelScope | null = this; scope; scope = scope.parent) {
        const found = scope[list].findLast(({ label }) => label === name);
        if (found) return found;
      }
    }
    return undefined;
  }
}

export type UsedLabels = Set<Label>;

export type GroupCall = PatternNode & { type: "call" };

export interface RenderedPattern {
  text: string;
  captures: CaptureEntry[];
  calls: GroupCall[];
  labels: LabelScope;
}

type Place = "whole" | "item" | "repeated";

export interface RenderOptions {
  begin?: LabelScope;
  usedLabels?: UsedLabels;
  takenNames?: ReadonlySet<string>;
  wordText(node: PatternNode & { type: "words" }, behind: boolean): string;
}

class PatternWriter {
  readonly captures: CaptureEntry[] = [];

  readonly calls: GroupCall[] = [];

  private readonly names = new Set<string>();

  private groups = 0;

  private repeated = 0;

  private behind = 0;

  private looks = 0;

  private readonly options: RenderOptions;

  constructor(options: RenderOptions) {
    this.options = options;
  }

  write(node: PatternNode, place: Place, scope: LabelScope): string {
    switch (node.type) {
      case "text":
      case "class":
        return node.text;
      case "look":
        return this.writeLook(node, place, scope);
      case "sequence":
        return this.writeSequence(node.items, place, scope);
      case "options":
        return `(?:${node.options.map((option) => this.write(option, "whole", scope)).join("|")})`;
      case "words": {
        const text = this.options.wordText(node, this.behind > 0);
        return place === "repeated" ? `(?:${text})` : text;
      }
      case "group":
        return `(?:${this.unwrapped(node.content, scope)})`;
      case "scope":
        return this.write(node.content, place, new LabelScope(scope));
      case "repeat": {
        const many = repeatsMoreThanOnce(node.times);
        if (many) this.repeated++;
        const item = this.write(node.item, "repeated", scope);
        if (many) this.repeated--;
        return place === "repeated" ? `(?:${item}${node.times})` : `${item}${node.times}`;
      }
      case "capture":
        return this.writeCapture(node, scope);
      case "reference":
        return this.writeReference(node.label, scope);
      case "call":
        this.calls.push(node);
        return `\\g<${node.name}>`;
      default:
        return fail(`could not write a ${node.type}`);
    }
  }

  unwrapped(node: PatternNode, scope: LabelScope): string {
    if (node.type === "options") return node.options.map((option) => this.write(option, "whole", scope)).join("|");
    return this.write(node, "whole", scope);
  }

  private writeLook(node: PatternNode & { type: "look" }, place: Place, scope: LabelScope): string {
    const behind = node.kind.startsWith("?<") ? 1 : 0;
    this.behind += behind;
    this.looks++;
    const text = `(${node.kind}${this.unwrapped(node.content, scope)})`;
    this.looks--;
    this.behind -= behind;
    return place === "repeated" ? `(?:${text})` : text;
  }

  private writeSequence(items: PatternNode[], place: Place, scope: LabelScope): string {
    let text = "";
    for (const item of items) {
      const next = this.write(item, "item", scope);
      text += /^\d/.test(next) && /\\\d+$/.test(text) ? `(?:)${next}` : next;
    }
    return place === "repeated" ? `(?:${text})` : text;
  }

  private writeCapture(node: PatternNode & { type: "capture" }, scope: LabelScope): string {
    const index = ++this.groups;
    if (node.readers.length > 0) {
      const names = node.readers.join(", ");
      if (this.looks > 0) {
        fail(
          `lets \`${names}\` read text inside a look-around, which takes no text; write that place without the \`#\` and let the rule that takes the text read it`,
        );
      }
      if (this.repeated > 0) {
        fail(
          `lets \`${names}\` read a group inside a repeat, which keeps only its last round; give the repeated part a rule of its own and let \`(?<#Rule>…)\` read the whole repeat`,
        );
      }
      this.captures.push({ index, readers: node.readers });
    }
    if (node.label === undefined) return `(${this.unwrapped(node.content, scope)})`;
    const name = this.options.begin ? this.unusedName(node.label) : undefined;
    scope.add({ label: node.label, reference: name ? `\\k<${name}>` : `\\${index}` });
    return `(${name ? `?<${name}>` : ""}${this.unwrapped(node.content, scope)})`;
  }

  private unusedName(label: string): string {
    const wanted = label.replace(/^#/, "group_");
    let name = wanted;
    const isTaken = (each: string) => this.names.has(each) || !!this.options.takenNames?.has(each);
    for (let count = 2; isTaken(name); count++) name = `${wanted}_${count}`;
    this.names.add(name);
    return name;
  }

  private writeReference(name: string, scope: LabelScope): string {
    const label = scope.find(name) ?? this.options.begin?.find(name);
    if (!label) {
      return fail(
        this.options.begin
          ? `refers back to \`${name}\`, which no group of \`begin\` and none before it here is labelled; write \`(?<${name}>…)\` around the text to match again`
          : `refers back to \`${name}\`, which no group before it is labelled; write \`(?<${name}>…)\` around the text to match again`,
      );
    }
    this.options.usedLabels?.add(label);
    return label.reference;
  }
}

export const renderPattern = (node: PatternNode, options: RenderOptions): RenderedPattern => {
  const writer = new PatternWriter(options);
  const labels = new LabelScope(null);
  const text = writer.write(node, "whole", labels);
  return { text, captures: writer.captures, calls: writer.calls, labels };
};

export const unusedLabels = ({ labels }: RenderedPattern, used: UsedLabels): string[] => [
  ...new Set([...labels.own, ...labels.inner].filter((label) => !used.has(label)).map(({ label }) => label)),
];
