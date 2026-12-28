import { isWordList, type OldGrammar, type SourceRule, type VariableValue } from "./grammarFields.ts";
import {
  alwaysReaches,
  childrenOf,
  countNodes,
  fail,
  fieldPattern,
  mapChildren,
  openEnd,
  PatternError,
  reachesFirst,
  readOldPattern,
  replaceVariables,
  replaceVariablesByPlace,
  someNode,
  variablesInText,
  type PatternNode,
} from "./grammarPattern.ts";
import { renderPattern, type GroupCall, type RenderedPattern, type UsedLabels } from "./grammarRender.ts";

type Includes = (name: string) => string | null;

type Variables = ReadonlyMap<string, readonly VariableValue[]>;

export interface PatternReader {
  variables: Variables;
  includes: Includes;
}

export const SAME_NAME = (name: string): string => name;

export const PLAIN_READER: PatternReader = { variables: new Map(), includes: SAME_NAME };

const isCaptureOrReference = ({ type }: PatternNode) => type === "capture" || type === "reference";

const isGroupOrReference = ({ type }: PatternNode) => type === "numbered" || type === "numberedReference" || type === "reference";

const isWords = ({ type }: PatternNode) => type === "words";

class Memo<T> {
  private readonly values = new WeakMap<object, Map<string, T>>();

  get(key: object, name: string, make: () => T): T {
    let named = this.values.get(key);
    if (!named) this.values.set(key, (named = new Map()));
    if (!named.has(name)) named.set(name, make());
    return named.get(name)!;
  }
}

const loopIn = (names: string[], uses: Map<string, string[]>, cuts: ReadonlySet<string>): string[] | null => {
  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const pending = [from];
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      for (const used of uses.get(name) ?? []) {
        if (used === to) return true;
        if (cuts.has(used) || seen.has(used)) continue;
        seen.add(used);
        pending.push(used);
      }
    }
    return false;
  };
  const open = names.filter((name) => !cuts.has(name));
  const start = open.find((name) => reaches(name, name));
  return start === undefined ? null : open.filter((name) => name === start || (reaches(start, name) && reaches(name, start)));
};

const reasonsAfter = <T>(place: string, run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof PatternError) throw new PatternError(`${place} ${error.message}`);
    throw error;
  }
};

const asUnit = (text: string, place: "repeat" | "sequence" = "sequence"): string => {
  const { type } = readOldPattern(text);
  return ["text", "class", "group", "call"].includes(type) || (type === "look" && place === "sequence") ? text : `(?:${text})`;
};

const groupDefinition = (name: string, body: string) => `(?<${name}>${body}){0}`;

type NamedGroups = ReadonlyMap<string, readonly number[]>;

const withGroupLabels = (pattern: PatternNode): PatternNode => {
  const groups = new Set<number>();
  const labelOf = new Map<PatternNode, string>();
  const refer = (reference: PatternNode, text: string, indices: readonly number[]) => {
    if (indices.length === 0) fail(`refers back with \`${text}\`, but no group before it has that name or number`);
    if (indices.length > 1) fail(`refers back with \`${text}\`, but more than one group before it has that name; give each a name of its own`);
    labelOf.set(reference, `#${indices[0]}`);
  };
  const walk = (node: PatternNode, named: NamedGroups): NamedGroups => {
    if (node.type === "numberedReference") refer(node, `\\${node.index}`, groups.has(node.index) ? [node.index] : []);
    if (node.type === "reference") refer(node, `\\k<${node.label}>`, named.get(node.label) ?? []);
    if (node.type === "options") {
      const after = new Map<string, readonly number[]>();
      for (const option of node.options) {
        for (const [label, indices] of walk(option, named)) after.set(label, [...new Set([...(after.get(label) ?? []), ...indices])]);
      }
      return after;
    }
    const inside = childrenOf(node).reduce((seen, child) => walk(child, seen), named);
    if (node.type !== "numbered") return inside;
    groups.add(node.index);
    const { label, index } = node;
    return label === undefined ? inside : new Map([...inside, [label, [...(inside.get(label) ?? []), index]]]);
  };
  walk(pattern, new Map());
  const change = (node: PatternNode): PatternNode => {
    const label = labelOf.get(node);
    if (label !== undefined) return { type: "reference", label };
    const changed = mapChildren(node, change);
    return changed.type === "numbered" ? { type: "capture", label: `#${changed.index}`, readers: [], content: changed.content } : changed;
  };
  return change(pattern);
};

const withoutReaders = (node: PatternNode): PatternNode => {
  const labels = new Set<string>();
  someNode(node, (inner) => {
    if (inner.type === "reference") labels.add(inner.label);
    return false;
  });
  const change = (inner: PatternNode): PatternNode => {
    const changed = mapChildren(inner, change);
    if (changed.type !== "capture") return changed;
    return changed.label !== undefined && labels.has(changed.label)
      ? { ...changed, readers: [] }
      : { type: "group", content: changed.content };
  };
  return change(node);
};

export class GrammarExpansion {
  private readonly expanded = new WeakMap<object, Memo<PatternNode>>();

  private readonly pastedTexts = new Memo<string>();

  private readonly earlierReaders = new Memo<Variables>();

  private readonly pastedNodes = new Map<string, PatternNode>();

  private loopCuts: Set<string> | undefined;

  private classNames: Set<string> | undefined;

  private readonly rules: ReadonlyMap<string, SourceRule>;

  private readonly variables: ReadonlyMap<string, VariableValue>;

  private readonly old: OldGrammar;

  constructor(rules: ReadonlyMap<string, SourceRule>, variables: ReadonlyMap<string, VariableValue>, old: OldGrammar) {
    this.rules = rules;
    this.variables = variables;
    this.old = old;
  }

  isVariable(name: string): boolean {
    return this.variables.has(name) || Object.hasOwn(this.old.variables, name);
  }

  private isRule(name: string): boolean {
    return this.rules.has(name) || Object.hasOwn(this.old.repository, name);
  }

  checkRuleName(name: string) {
    if (this.isRule(name)) return;
    throw new PatternError(
      this.isVariable(name)
        ? `uses \`${name}\` as a rule, but it is a variable; write \`{{${name}}}\``
        : `names the rule \`${name}\`, which no grammar file declares`,
    );
  }

  private missingVariable(name: string): PatternError {
    return new PatternError(
      this.isRule(name)
        ? `uses \`{{${name}}}\`, but \`${name}\` is a rule; write \`{{#${name}}}\``
        : `uses \`{{${name}}}\`, which no grammar file declares as a variable`,
    );
  }

  private valueOf(name: string, reader: PatternReader): VariableValue | undefined {
    return reader.variables.get(name)?.at(-1) ?? this.variables.get(name);
  }

  private readerInside(name: string, reader: PatternReader): PatternReader {
    const values = reader.variables.get(name);
    if (!values) return reader;
    const variables = this.earlierReaders.get(reader.variables, name, () => {
      const earlier = new Map(reader.variables);
      if (values.length > 1) earlier.set(name, values.slice(0, -1));
      else earlier.delete(name);
      return earlier;
    });
    return { ...reader, variables };
  }

  private isGroupCall(name: string, reader: PatternReader): boolean {
    return !reader.variables.has(name) && this.cuts().has(name);
  }

  render(node: PatternNode, reader: PatternReader, usedLabels: UsedLabels, begin?: RenderedPattern): RenderedPattern {
    const rendered = renderPattern(this.expand(node, reader, []), {
      usedLabels,
      takenNames: this.cuts(),
      wordText: ({ words, luau }, isBehind) => this.wordText(words, luau, isBehind),
      ...(begin ? { begin: begin.labels } : {}),
    });
    return { ...rendered, text: rendered.text + this.calledGroups(rendered.calls) };
  }

  private plainText(node: PatternNode): RenderedPattern {
    return renderPattern(node, { wordText: ({ words, luau }, isBehind) => this.wordText(words, luau, isBehind) });
  }

  private wordText(words: string[], luau: boolean, isBehind: boolean): string {
    const list = `(?:${words.join("|")})`;
    if (isBehind) return list;
    const edge = luau ? "LUAU_NAME" : "STORY_NAME";
    return `${this.pasted(`${edge}_START`, PLAIN_READER)}${list}${this.pasted(`${edge}_END`, PLAIN_READER)}`;
  }

  private pastedNode(node: PatternNode): string {
    const mark = `__pasted_${this.pastedNodes.size}`;
    this.pastedNodes.set(mark, node);
    return `{{${mark}}}`;
  }

  private readPasted(text: string): PatternNode {
    const withNodes = (node: PatternNode): PatternNode =>
      node.type === "variable" ? this.pastedNodes.get(node.name)! : mapChildren(node, withNodes);
    return withNodes(readOldPattern(text));
  }

  private pasted(name: string, reader: PatternReader, isInClass = false, trail: string[] = []): string {
    if (trail.includes(name)) throw this.loopThroughOld(name, [...trail, name]);
    return this.pastedTexts.get(reader.variables, `${name}/${isInClass}`, () => {
      const inside = this.readerInside(name, reader);
      const inner = (used: string, isUsedInClass: boolean) =>
        this.pasted(used, inside, isInClass || isUsedInClass, inside === reader ? [...trail, name] : []);
      const value = this.valueOf(name, reader);
      if (value !== undefined) {
        if (isInClass) return this.classText(name, reader, trail);
        if (isWordList(value) || this.isGroupCall(name, reader)) return this.pastedNode(this.variable(name, reader, []));
        return replaceVariablesByPlace(this.textWithNames(name, value), inner);
      }
      if (!Object.hasOwn(this.old.variables, name)) throw this.missingVariable(name);
      const old = this.old.variables[name]!;
      if (!Array.isArray(old)) return replaceVariablesByPlace(old, inner);
      return isInClass ? this.classText(name, reader, trail) : this.pastedNode(this.variable(name, reader, []));
    });
  }

  private refuseGroups(name: string, node: PatternNode) {
    if (someNode(node, (inner) => inner.type === "rule" || isCaptureOrReference(inner))) {
      throw new PatternError(
        `reaches \`{{${name}}}\`, which holds a label or lets a rule read text, through a variable of the old format; move that variable first`,
      );
    }
  }

  private needsGroup(name: string, place: PatternNode["type"]): boolean {
    if (place !== "repeat" && place !== "sequence") return false;
    const value = this.variables.get(name);
    if (value !== undefined && !isWordList(value) && !this.isClassText(name)) return place === "repeat" && fieldPattern(value).type === "look";
    const text = value ?? this.old.variables[name];
    return typeof text === "string" ? asUnit(text, place) !== text : place === "repeat";
  }

  private textWithNames(name: string, value: string | string[], writtenOut?: (used: string) => PatternNode | undefined): string {
    const pattern = fieldPattern(value);
    this.refuseGroups(name, pattern);
    const keepNames = (node: PatternNode, isBehind: boolean, place: PatternNode["type"]): PatternNode => {
      if (node.type === "variable") {
        const written = (isBehind && writtenOut?.(node.name)) || { type: "text" as const, text: `{{${node.name}}}` };
        return this.needsGroup(node.name, place) ? { type: "group", content: written } : written;
      }
      return mapChildren(node, (child) => keepNames(child, isBehind || (node.type === "look" && node.kind.startsWith("?<")), node.type));
    };
    return asUnit(this.plainText(keepNames(pattern, false, pattern.type)).text);
  }

  private classText(name: string, reader: PatternReader, trail: string[] = []): string {
    if (trail.includes(name)) {
      throw new PatternError(
        `uses \`{{${name}}}\` inside a character class, but it includes itself (${[...trail, name].join(" → ")}); write its characters out`,
      );
    }
    const value = this.valueOf(name, reader);
    if (value === undefined && !Array.isArray(this.old.variables[name])) return this.pasted(name, reader, true, trail);
    if (typeof value !== "string") {
      throw new PatternError(
        `uses \`{{${name}}}\` inside a character class, but it is a list; only a variable that holds plain characters goes there`,
      );
    }
    const inside = this.readerInside(name, reader);
    return replaceVariables(value, (used) => this.classText(used, inside, inside === reader ? [...trail, name] : []));
  }

  private cuts(): Set<string> {
    return (this.loopCuts ??= this.findCuts());
  }

  private findCuts(): Set<string> {
    const names = [...this.variables.keys()];
    const uses = new Map(names.map((name) => [name, this.namesUsedBy(name)]));
    const cuts = new Set<string>();
    for (;;) {
      const loop = loopIn(names, uses, cuts);
      if (!loop) return cuts;
      const breaks = loop.filter((name) => !loopIn(loop, uses, new Set([...cuts, name])));
      const cut = breaks.find((name) => typeof this.variables.get(name) === "string") ?? breaks[0];
      if (!cut) {
        throw new PatternError(
          `is in a grammar whose variables ${loop.map((name) => `\`${name}\``).join(", ")} include each other in more than one loop; write them so that one of them includes itself and holds the rest`,
        );
      }
      cuts.add(cut);
    }
  }

  private namesUsedBy(name: string): string[] {
    const value = this.variables.get(name)!;
    if (isWordList(value)) return [];
    return [value].flat().flatMap(variablesInText);
  }

  checkLoop(name: string) {
    const cuts = this.cuts();
    if (cuts.has(name)) return;
    const from = new Map<string, string>();
    const pending = [name];
    for (let user = pending.pop(); user !== undefined; user = pending.pop()) {
      const old = this.old.variables[user];
      const uses = this.variables.has(user) ? this.namesUsedBy(user) : typeof old === "string" ? variablesInText(old) : [];
      for (const used of uses) {
        if (cuts.has(used) || from.has(used)) continue;
        from.set(used, user);
        pending.push(used);
      }
    }
    if (!from.has(name)) return;
    const loop = [name];
    do loop.unshift(from.get(loop[0]!)!);
    while (loop[0] !== name);
    throw this.loopThroughOld(name, loop);
  }

  private loopThroughOld(name: string, loop: string[]): PatternError {
    return new PatternError(
      `uses \`{{${name}}}\`, which includes itself through a variable of the old format (${loop.join(" → ")}); move those variables to the new format`,
    );
  }

  private variable(name: string, reader: PatternReader, trail: string[]): PatternNode {
    let memo = this.expanded.get(reader.variables);
    if (!memo) this.expanded.set(reader.variables, (memo = new Memo()));
    return memo.get(reader.includes, name, () => this.expandVariable(name, reader, trail));
  }

  private expandVariable(name: string, reader: PatternReader, trail: string[]): PatternNode {
    const value = this.valueOf(name, reader);
    if (value === undefined) {
      const old = this.old.variables[name];
      if (Array.isArray(old)) return { type: "words", words: old, luau: this.old.luauLists.has(name) };
      const text = this.pasted(name, reader);
      const content = reasonsAfter(`uses \`{{${name}}}\`, a variable of the old format whose pattern`, () => this.readPasted(text));
      if (someNode(content, isGroupOrReference)) {
        throw new PatternError(
          `uses \`{{${name}}}\`, a variable of the old format that holds a numbered or named group or refers back to one; declare your own variable under another name, with a label or a rule's name on the group`,
        );
      }
      return { type: "scope", content };
    }
    if (isWordList(value)) return { type: "words", words: value.words, luau: name.startsWith("LUAU_") };
    if (this.isGroupCall(name, reader)) return { type: "call", name, variables: reader.variables };
    return { type: "scope", content: this.expand(fieldPattern(value), this.readerInside(name, reader), trail, reader.includes) };
  }

  private expand(node: PatternNode, reader: PatternReader, trail: string[], includes: Includes = SAME_NAME): PatternNode {
    switch (node.type) {
      case "variable":
        return this.variable(node.name, reader, trail);
      case "class":
        return { ...node, text: replaceVariables(node.text, (name) => this.classText(name, reader)) };
      case "rule":
        return this.insertedRule(node, includes, trail);
      case "original":
        throw new PatternError("uses `{{$original}}`, which stands for an original's text and only means something in a set under `variants:`");
      case "capture": {
        const content = this.expand(node.content, reader, trail, includes);
        const readers = this.readersOf(node.readers, includes);
        return readers.length === 0 && node.label === undefined ? { type: "group", content } : { ...node, readers, content };
      }
      default:
        return mapChildren(node, (child) => this.expand(child, reader, trail, includes));
    }
  }

  private readersOf(readers: string[], includes: Includes): string[] {
    return readers.flatMap((reader) => {
      const name = includes(reader);
      if (name === null) return [];
      this.checkRuleName(name);
      return [name];
    });
  }

  private insertedRule({ name, silent }: PatternNode & { type: "rule" }, includes: Includes, trail: string[]): PatternNode {
    const [named] = silent ? [] : this.readersOf([name], includes);
    const content = this.ownPattern(named ?? name, trail);
    return named ? { type: "capture", readers: [named], content } : content;
  }

  private ownPattern(name: string, trail: string[]): PatternNode {
    if (trail.includes(name)) {
      throw new PatternError(`inserts \`{{#${name}}}\` into itself (${[...trail, name].join(" → ")})`);
    }
    this.checkRuleName(name);
    const rule = this.rules.get(name);
    const match = rule ? rule.fields["match"] : this.old.repository[name]!["match"];
    if (!match) {
      throw new PatternError(
        `inserts \`{{#${name}}}\`, but \`${name}\` has no \`match\` of its own to insert; write the text it reads on the spot, \`(?<#${name}>…)\``,
      );
    }
    const content = rule ? this.expand(match as PatternNode, rule, [...trail, name]) : this.oldMatch(name, match as string);
    const open = openEnd(content);
    if (open) {
      const alone =
        open === "look-ahead"
          ? `, and since \`${name}\` then reads that text alone, where its look-ahead cannot hold, leave it only \`tag\` and \`name\` or give it a \`match\` that fits the text by itself`
          : "";
      throw new PatternError(
        `inserts \`{{#${name}}}\`, whose pattern ends in a ${open}, so it would match differently here; write the text it reads on the spot, \`(?<#${name}>…)\`${alone}`,
      );
    }
    return { type: "scope", content: withoutReaders(content) };
  }

  private oldMatch(name: string, match: string): PatternNode {
    const text = replaceVariablesByPlace(match, (used, isInClass) => this.pasted(used, PLAIN_READER, isInClass));
    return reasonsAfter(`inserts \`{{#${name}}}\`, a rule of the old format whose \`match\``, () => withGroupLabels(this.readPasted(text)));
  }

  private calledGroups(calls: readonly GroupCall[]): string {
    const bodies = new Map<string, string>();
    const pending = [...calls];
    for (let call = pending.pop(); call; call = pending.pop()) {
      const body = this.selfCallingBody(call.name, (call.variables as Variables | undefined) ?? PLAIN_READER.variables);
      const before = bodies.get(call.name);
      if (before === body.text) continue;
      if (before !== undefined) {
        throw new PatternError(
          `uses \`{{${call.name}}}\` in two readings, which \`with\` in a set makes different; give one of them a variable of its own`,
        );
      }
      bodies.set(call.name, body.text);
      pending.push(...body.calls);
    }
    return [...bodies].map(([name, body]) => groupDefinition(name, body)).join("");
  }

  private selfCallingBody(name: string, variables: Variables): RenderedPattern {
    const reader: PatternReader = { variables, includes: SAME_NAME };
    const body = this.expand(fieldPattern(this.valueOf(name, reader) as string | string[]), reader, []);
    const isOwnCall = (node: PatternNode) => node.type === "call" && node.name === name;
    const refuse = (problem: string) => {
      throw new PatternError(`uses \`{{${name}}}\`, a variable that includes itself ${problem}`);
    };
    if (someNode(body, isCaptureOrReference)) refuse("and holds a label or lets a rule read text; move that part out of the variable");
    if (countNodes(body, isOwnCall) > 1) refuse("more than once, which would double its written-out text at every level; include it once, as one of a list of alternatives");
    if (reachesFirst(body, isOwnCall)) refuse("before it has matched any text, so it would never end; put the opening character first");
    if (alwaysReaches(body, isOwnCall)) refuse("in every way it can match, so it would never end; make that part one of several alternatives, or optional");
    return this.plainText(body);
  }

  checkVariable(name: string) {
    const value = this.variables.get(name)!;
    if (isWordList(value)) return;
    if (this.isClassText(name)) this.classText(name, PLAIN_READER);
    else if (this.cuts().has(name)) this.selfCallingBody(name, PLAIN_READER.variables);
    else this.variable(name, PLAIN_READER, []);
  }

  private isClassText(name: string): boolean {
    this.classNames ??= this.findClassNames();
    return this.classNames.has(name);
  }

  private findClassNames(): Set<string> {
    const found = new Set<string>();
    const texts: string[] = [];
    const collect = (value: unknown) => {
      if (typeof value === "string") texts.push(value);
      else if (value && typeof value === "object") Object.values(value).forEach(collect);
    };
    collect([...this.variables.values()]);
    collect([...this.rules.values()].map(({ fields }) => fields));
    collect(this.old.variables);
    collect(this.old.repository);
    for (const text of texts) {
      replaceVariablesByPlace(text, (name, isInClass) => {
        if (isInClass) found.add(name);
        return "";
      });
    }
    for (const name of found) {
      const value = this.variables.get(name) ?? this.old.variables[name];
      if (typeof value === "string") variablesInText(value).forEach((used) => found.add(used));
    }
    return found;
  }

  holdsGroups(name: string): boolean {
    const value = this.variables.get(name)!;
    return !isWordList(value) && !this.isClassText(name) && someNode(this.variable(name, PLAIN_READER, []), isCaptureOrReference);
  }

  textForOldRules(name: string): string {
    const value = this.variables.get(name) as string | string[];
    if (this.isClassText(name) && typeof value === "string") return value;
    if (this.cuts().has(name)) return `\\g<${name}>`;
    return this.textWithNames(name, value, (used) => {
      const written = this.variable(used, PLAIN_READER, []);
      return someNode(written, isWords) ? written : undefined;
    });
  }

  calledGroupsForOldRules(): Map<string, string> {
    const names = [...this.cuts()];
    return new Map(names.map((name) => [name, groupDefinition(name, this.selfCallingBody(name, PLAIN_READER.variables).text)]));
  }
}
