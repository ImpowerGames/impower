import {
  type GrammarPlace,
  GrammarProblems,
  isGroup,
  isRecord,
  PATTERN_FIELDS,
  quoted,
  readFields,
  readVariable,
  type SourceRule,
  type VariableValue,
} from "./grammarFields.ts";
import { mapChildren, optionsOf, PatternError, someNode, type PatternNode } from "./grammarPattern.ts";

export interface CopySet {
  name: string;
  file: string;
  raw: Record<string, unknown>;
}

interface Names {
  fileOfRule: (name: string) => string | undefined;
  isOldRule: (name: string) => boolean;
  isVariable: (name: string) => boolean;
}

type Replacement = string | null;

interface ChangedCopy {
  fields: Record<string, unknown>;
  replace: Map<string, Replacement>;
}

const SET_FIELDS = ["of", "from", "with", "replace"];

const BEGIN_FIELDS = ["begin", "end", "stopBefore", "patterns", "contentName", "contentTag", "applyEndPatternLast"];

const ORIGINAL = "{{$original}}";

const hasOriginal = (node: PatternNode) => someNode(node, ({ type }) => type === "original");

const withOriginal = (node: PatternNode, original: PatternNode): PatternNode => {
  if (node.type === "original") return original;
  if (node.type === "options") {
    return {
      type: "options",
      options: node.options.flatMap((option) => (option.type === "original" ? optionsOf(original) : [withOriginal(option, original)])),
    };
  }
  return mapChildren(node, (child) => withOriginal(child, original));
};

const withoutOriginal = (node: PatternNode): PatternNode | null => {
  const options = optionsOf(node).filter(({ type }) => type !== "original");
  if (options.some(hasOriginal)) throw new PatternError(`adds to \`${ORIGINAL}\`, but the original has no such field; write the pattern out`);
  if (options.length === 0) return null;
  return options.length === 1 ? options[0]! : { type: "options", options };
};

const readReplacement = (name: string, value: unknown): Replacement => {
  if (value === null || typeof value === "string") return value === null ? null : value.replace(/^#/, "");
  throw new PatternError(`(\`replace\`) must give \`${name}\` a rule's name or \`~\` for nothing`);
};

const readMap = (key: string, value: unknown): Record<string, unknown> => {
  if (value === undefined) return {};
  if (isRecord(value)) return value;
  throw new PatternError(`(\`${key}\`) must be a map of names`);
};

const reasonsIn = <T>(key: string, name: string, run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof PatternError) throw new PatternError(`(\`${key}\`) \`${name}\` ${error.message}`);
    throw error;
  }
};

const placeOf = ({ name, file }: Pick<CopySet, "name" | "file">): GrammarPlace => ({ file, section: "variants", name });

export const replacementsIn = (sets: unknown): string[] => {
  const targetsOf = (fields: unknown): string[] => {
    const replace = isRecord(fields) ? fields["replace"] : undefined;
    if (!isRecord(replace)) return [];
    return Object.values(replace).flatMap((value) => (typeof value === "string" ? [value.replace(/^#/, "")] : targetsOf(value)));
  };
  return isRecord(sets) ? Object.values(sets).flatMap(targetsOf) : [];
};

class CopySetReader {
  readonly name: string;

  readonly file: string;

  readonly where: GrammarPlace;

  private readonly of: string[];

  private readonly from: string | undefined;

  private readonly variables = new Map<string, VariableValue>();

  private readonly replace = new Map<string, Replacement>();

  private readonly changed = new Map<string, ChangedCopy>();

  private readonly fields: Record<string, unknown>;

  private readonly unusedFields: Set<string>;

  private readonly unusedNames = new Set<string>();

  private readonly environments = new Map<SourceRule["variables"], SourceRule["variables"]>();

  private readonly names: Names;

  constructor({ name, file, raw }: CopySet, names: Names) {
    this.names = names;
    this.name = name;
    this.file = file;
    this.where = placeOf({ name, file });
    this.of = this.readOf(raw["of"]);
    this.from = this.readFrom(raw["from"]);
    this.readWith(raw["with"]);
    for (const [target, value] of Object.entries(readMap("replace", raw["replace"]))) {
      if (isRecord(value)) {
        this.changed.set(target, reasonsIn("replace", target, () => this.readChanged(value)));
        continue;
      }
      this.replace.set(target, readReplacement(target, value));
      this.unusedNames.add(target);
    }
    this.fields = readFields(Object.fromEntries(Object.entries(raw).filter(([key]) => !SET_FIELDS.includes(key))));
    this.unusedFields = new Set(Object.keys(this.fields));
  }

  private readOf(value: unknown): string[] {
    const of = typeof value === "string" ? [value] : value;
    if (Array.isArray(of) && of.length > 0 && of.every((item) => typeof item === "string")) return of;
    throw new PatternError("needs `of`, the names of the rules to copy: `Rule`, `Prefix*` or `...Umbrella`");
  }

  private readFrom(value: unknown): string | undefined {
    if (value === undefined || (typeof value === "string" && value !== "")) return value;
    throw new PatternError("(`from`) must be the start of the originals' names");
  }

  private readWith(value: unknown) {
    for (const [name, written] of Object.entries(readMap("with", value))) {
      reasonsIn("with", name, () => {
        if (!this.names.isVariable(name)) throw new PatternError("is no variable of any grammar file");
        this.variables.set(name, readVariable(name, written));
      });
    }
  }

  private readChanged({ replace, ...fields }: Record<string, unknown>): ChangedCopy {
    const nested = Object.entries(readMap("replace", replace));
    return {
      fields: readFields(fields),
      replace: new Map(nested.map(([name, value]) => [name, readReplacement(name, value)])),
    };
  }

  copyName(original: string): string {
    if (this.from === undefined) return this.name + original;
    if (original.startsWith(this.from)) return this.name + original.slice(this.from.length);
    throw new PatternError(`copies \`${original}\`, which does not start with \`${this.from}\` as \`from\` says; copy it in a set of its own`);
  }

  isReady(rules: ReadonlyMap<string, SourceRule>, waiting: readonly CopySetReader[]): boolean {
    return (
      [...this.changed.keys()].every((name) => rules.has(name)) &&
      this.of.every((entry) => {
        if (entry.endsWith("*")) {
          const prefix = entry.slice(0, -1);
          return !waiting.some(({ name }) => name !== this.name && (name.startsWith(prefix) || prefix.startsWith(name)));
        }
        if (!entry.startsWith("...")) return rules.has(entry);
        const umbrella = rules.get(entry.slice(3));
        return !!umbrella && (!isGroup(umbrella) || (umbrella.fields["patterns"] as string[]).every((name) => rules.has(name)));
      })
    );
  }

  originals(rules: ReadonlyMap<string, SourceRule>): SourceRule[] {
    const names = this.of.flatMap((entry) => {
      if (entry.endsWith("*")) {
        const found = [...rules.keys()].filter((name) => name.startsWith(entry.slice(0, -1)));
        if (found.length === 0) throw new PatternError(`(\`of\`) \`${entry}\` matches no rule of the new format`);
        return found;
      }
      if (!entry.startsWith("...")) return [entry];
      const umbrella = this.original(entry.slice(3), rules);
      if (!isGroup(umbrella)) {
        throw new PatternError(`(\`of\`) spreads \`${entry}\`, but \`${umbrella.name}\` is no group; write \`${umbrella.name}\``);
      }
      return [umbrella.name, ...(umbrella.fields["patterns"] as string[])];
    });
    return [...new Set([...names, ...this.changed.keys()])].map((name) => this.original(name, rules));
  }

  private original(name: string, rules: ReadonlyMap<string, SourceRule>): SourceRule {
    const rule = rules.get(name);
    if (rule) return rule;
    throw new PatternError(
      this.names.isOldRule(name)
        ? `copies \`${name}\`, which is still in the old format; move that rule to a topic file first`
        : `copies \`${name}\`, which no grammar file declares as a rule`,
    );
  }

  build(rules: Map<string, SourceRule>) {
    const originals = this.originals(rules);
    const mapping = new Map<string, Replacement>(originals.map(({ name }) => [name, this.copyName(name)]));
    this.replace.forEach((target, name) => mapping.set(name, target));
    for (const target of this.replace.values()) {
      if (target !== null && !rules.has(target) && !this.names.isOldRule(target)) this.targets.push(target);
    }
    for (const original of originals) {
      const name = this.copyName(original.name);
      const elsewhere = this.names.fileOfRule(name);
      if (elsewhere || rules.has(name)) {
        throw new PatternError(`makes the copy \`${name}\`, a name ${elsewhere ?? rules.get(name)!.file} declares too; rename one of the two`);
      }
      rules.set(name, this.copy(name, original, mapping));
    }
  }

  private readonly targets: string[] = [];

  private copy(name: string, original: SourceRule, shared: ReadonlyMap<string, Replacement>): SourceRule {
    const changed = this.changed.get(original.name);
    const mapping = changed && changed.replace.size > 0 ? new Map([...shared, ...changed.replace]) : shared;
    const map = (included: string): string | null => {
      if (!mapping.has(included)) return included;
      this.unusedNames.delete(included);
      return mapping.get(included)!;
    };
    return {
      name,
      file: this.file,
      copyOf: { set: this.name, original: original.name },
      fields: this.copiedFields(original, changed?.fields ?? {}, map),
      variables: this.environment(original.variables),
      includes: (included) => {
        const first = original.includes(included);
        return first === null ? null : map(first);
      },
    };
  }

  private environment(variables: SourceRule["variables"]): SourceRule["variables"] {
    const known = this.environments.get(variables);
    if (known) return known;
    const environment = new Map(variables);
    this.variables.forEach((value, name) => environment.set(name, [...(variables.get(name) ?? []), value]));
    this.environments.set(variables, environment);
    return environment;
  }

  private copiedFields(
    original: SourceRule,
    changes: Record<string, unknown>,
    map: (name: string) => string | null,
  ): Record<string, unknown> {
    const fields = { ...original.fields };
    const apply = (key: string, value: unknown) => {
      const written = this.writtenField(key, value, original);
      if (written === null || written === undefined) delete fields[key];
      else fields[key] = written;
    };
    for (const [key, value] of Object.entries(this.fields)) {
      if (!this.fits(key, original)) continue;
      this.unusedFields.delete(key);
      apply(key, value);
    }
    for (const [key, value] of Object.entries(changes)) apply(key, value);
    for (const [key, value] of Object.entries(fields)) {
      if (key === "patterns") fields[key] = (value as string[]).flatMap((name) => map(name) ?? []);
      else if (PATTERN_FIELDS.includes(key)) fields[key] = this.mapReaders(value as PatternNode, map);
    }
    return fields;
  }

  private fits(key: string, original: SourceRule): boolean {
    if (key === "node") return true;
    if (isGroup(original)) return false;
    if (key === "match") return original.fields["match"] !== undefined;
    return !BEGIN_FIELDS.includes(key) || original.fields["begin"] !== undefined;
  }

  private writtenField(key: string, value: unknown, original: SourceRule): unknown {
    const before = original.fields[key];
    if (key === "node" && value === "$original") return before ?? original.name;
    if (value === null) return null;
    if (PATTERN_FIELDS.includes(key)) {
      const node = value as PatternNode;
      if (!hasOriginal(node)) return node;
      return before === undefined ? withoutOriginal(node) : withOriginal(node, before as PatternNode);
    }
    if (typeof value !== "string" || !value.includes(ORIGINAL)) return value;
    if (typeof before === "string") return value.replaceAll(ORIGINAL, () => before);
    throw new PatternError(`(\`${key}\`) uses \`${ORIGINAL}\`, but \`${original.name}\` has no \`${key}\``);
  }

  private mapReaders(node: PatternNode, map: (name: string) => string | null): PatternNode {
    if (node.type === "rule") {
      const name = map(node.name);
      return name === null ? { ...node, silent: true } : { ...node, name };
    }
    const mapped = mapChildren(node, (child) => this.mapReaders(child, map));
    if (mapped.type !== "capture") return mapped;
    return { ...mapped, readers: mapped.readers.flatMap((reader) => map(reader) ?? []) };
  }

  checkUse(rules: ReadonlyMap<string, SourceRule>) {
    const missing = this.targets.filter((name) => !rules.has(name));
    if (missing.length > 0) throw new PatternError(`(\`replace\`) puts ${quoted(missing)} in place of a rule, which no grammar file declares as a rule`);
    if (this.unusedFields.size > 0) throw new PatternError(`has ${quoted(this.unusedFields)}, which fits none of its copies`);
    if (this.unusedNames.size > 0) {
      throw new PatternError(`(\`replace\`) names ${quoted(this.unusedNames)}, which none of its copies includes; remove it`);
    }
  }
}

export const buildCopySets = (
  sets: CopySet[],
  rules: Map<string, SourceRule>,
  problems: GrammarProblems,
  names: Names,
): (() => void) => {
  const readers: CopySetReader[] = [];
  for (const set of sets) {
    problems.collect(placeOf(set), () => readers.push(new CopySetReader(set, names)));
  }
  let waiting = readers;
  for (;;) {
    const ready = waiting.find((reader) => reader.isReady(rules, waiting));
    if (!ready) break;
    waiting = waiting.filter((reader) => reader !== ready);
    problems.collect(ready.where, () => ready.build(rules));
  }
  for (const reader of waiting) {
    problems.collect(reader.where, () => {
      reader.originals(rules);
      throw new PatternError(
        `copies rules of ${quoted(waiting.filter((other) => other !== reader).map(({ name }) => name))}, which waits for this set in turn; name the rules in \`of\` instead of \`Prefix*\``,
      );
    });
  }
  return () => readers.forEach((reader) => problems.collect(reader.where, () => reader.checkUse(rules)));
};
