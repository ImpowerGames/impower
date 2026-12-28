import { buildCopySets, type CopySet } from "./grammarCopies.ts";
import { GrammarExpansion, PLAIN_READER } from "./grammarExpansion.ts";
import {
  GrammarProblems,
  isBare,
  isRecord,
  inField,
  isWordList,
  PLAIN_FIELDS,
  quoted,
  readFields,
  readVariable,
  type OldGrammar,
  type SourceRule,
  type VariableValue,
} from "./grammarFields.ts";
import { optionsOf, PatternError, type PatternNode } from "./grammarPattern.ts";
import { unusedLabels, type RenderedPattern, type UsedLabels } from "./grammarRender.ts";

export interface GrammarTopic {
  file: string;
  source: unknown;
}

export interface GrammarFormatResult {
  variables: Record<string, string | string[]>;
  repository: Record<string, Record<string, any>>;
  luauLists: string[];
  calledGroups: Map<string, string>;
}

const SECTIONS = ["variables", "repository", "variants"] as const;

const SELF = "$self";

const KIND = { variables: "variable", repository: "rule", variants: "set" };

const endPattern = (fields: Record<string, unknown>): PatternNode => {
  const end = fields["end"] as PatternNode | undefined;
  const stops = fields["stopBefore"] as PatternNode | undefined;
  if (!stops) return end!;
  const options = [
    ...(end ? optionsOf(end) : []),
    ...optionsOf(stops).map((content): PatternNode => ({ type: "look", kind: "?=", content })),
  ];
  return options.length === 1 ? options[0]! : { type: "options", options };
};

const checkShape = ({ fields }: SourceRule) => {
  const has = (key: string) => fields[key] !== undefined;
  if (has("match") && (has("begin") || has("patterns"))) {
    throw new PatternError("has `match` next to `begin` or `patterns`; a rule is one or the other");
  }
  if (has("begin") && !has("end") && !has("stopBefore")) {
    throw new PatternError("has `begin` but no `end` and no `stopBefore`, so it would never close");
  }
  if (has("begin")) return;
  if (has("stopBefore")) throw new PatternError("has `stopBefore` without `begin`; only a rule that begins can stop, so add the `begin` or remove it");
  if (has("end")) throw new PatternError("has `end` without `begin`; only a rule that begins can end, so add the `begin` or remove it");
};

const textsIn = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  return isRecord(value) ? Object.values(value).flatMap(textsIn) : [];
};

export const includedIn = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(includedIn);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    key === "include" && typeof item === "string" ? item.match(/(?<=^#).+/) ?? [] : includedIn(item),
  );
};

class GrammarFormat {
  private readonly problems = new GrammarProblems();

  private readonly fileOf = new Map<string, string>();

  private readonly rules = new Map<string, SourceRule>();

  private readonly variables = new Map<string, VariableValue>();

  private readonly copySets: CopySet[] = [];

  private readonly listedBareRules = new Set<string>();

  private readonly expansion: GrammarExpansion;

  private readonly old: OldGrammar;

  constructor(old: OldGrammar) {
    this.old = old;
    this.expansion = new GrammarExpansion(this.rules, this.variables, old);
  }

  read({ file, source }: GrammarTopic) {
    if (!isRecord(source)) {
      this.problems.add(file, `must be a map that holds ${quoted(SECTIONS)}`);
      return;
    }
    for (const section of Object.keys(source)) {
      if (!(SECTIONS as readonly string[]).includes(section)) {
        this.problems.add(file, `has a section \`${section}\`; a topic file holds only ${quoted(SECTIONS)}`);
      }
    }
    for (const section of SECTIONS) {
      const entries = source[section] ?? {};
      if (!isRecord(entries)) {
        this.problems.add(file, `(\`${section}\`) must be a map of names`);
        continue;
      }
      for (const [name, value] of Object.entries(entries)) {
        const where = `${file}: ${KIND[section]} \`${name}\``;
        this.problems.collect(where, () => this.readEntry(file, section, name, value));
      }
    }
  }

  private declaredIn(section: (typeof SECTIONS)[number], name: string): string | undefined {
    const file = this.fileOf.get(`${section}/${name}`);
    if (file || section === "variants" || !Object.hasOwn(this.old[section], name)) return file;
    return this.old.fileOf(section, name);
  }

  private readEntry(file: string, section: (typeof SECTIONS)[number], name: string, value: unknown) {
    const elsewhere = this.declaredIn(section, name);
    if (elsewhere) {
      throw new PatternError(`is declared in ${elsewhere} too; a name is declared once, so keep one of the two`);
    }
    this.fileOf.set(`${section}/${name}`, file);
    if (section === "variables") {
      this.variables.set(name, readVariable(name, value));
      return;
    }
    if (!isRecord(value)) throw new PatternError("must be a map of fields");
    if (section === "variants") {
      this.copySets.push({ name, file, raw: value });
      return;
    }
    const fields = readFields(value);
    const empty = Object.keys(fields).find((key) => fields[key] === null);
    if (empty) throw new PatternError(`has \`${empty}\` without a value; write one, or remove the field`);
    this.rules.set(name, { name, file, fields, ...PLAIN_READER });
  }

  build(): GrammarFormatResult {
    this.problems.throwIfAny();
    const checkSets = buildCopySets(this.copySets, this.rules, this.problems, {
      fileOfRule: (name) => this.declaredIn("repository", name),
      isOldRule: (name) => Object.hasOwn(this.old.repository, name),
      isVariable: (name) => this.expansion.isVariable(name),
    });
    this.problems.throwIfAny();
    for (const name of this.variables.keys()) {
      const where = `${this.fileOf.get(`variables/${name}`)}: variable \`${name}\``;
      this.problems.collect(where, () => this.expansion.checkVariable(name));
    }
    this.problems.throwIfAny();
    const repository: GrammarFormatResult["repository"] = {};
    for (const rule of this.rules.values()) {
      this.problems.collect(`${rule.file}: rule \`${rule.name}\``, () => {
        const built = this.buildRule(rule);
        if (!isBare(rule)) repository[rule.name] = built;
      });
    }
    for (const name of this.listedBareRules) repository[name] = { ...this.rules.get(name)!.fields, match: ".+" };
    checkSets();
    this.checkOldUses();
    this.problems.throwIfAny();
    const names = [...this.variables].filter(([name]) => !this.expansion.holdsGroups(name));
    return {
      variables: Object.fromEntries(names.map(([name, value]) => [name, isWordList(value) ? value.words : this.expansion.pastedText(name)])),
      repository,
      luauLists: names.flatMap(([name, value]) => (isWordList(value) && name.startsWith("LUAU_") ? [name] : [])),
      calledGroups: this.expansion.calledGroupsForOldRules(),
    };
  }

  private buildRule(rule: SourceRule): Record<string, any> {
    checkShape(rule);
    const built: Record<string, any> = {};
    const used: UsedLabels = new Set();
    let start: RenderedPattern | undefined;
    const write = (key: string, node: PatternNode, begin?: RenderedPattern) =>
      inField(key, () => {
        const rendered = this.expansion.render(node, rule, used, begin);
        built[key] = rendered.text;
        const captures = this.captures(rendered);
        if (captures) built[key === "match" ? "captures" : `${key}Captures`] = captures;
        return rendered;
      });
    for (const [key, value] of Object.entries(rule.fields)) {
      if (PLAIN_FIELDS.includes(key)) built[key] = value;
      else if (key === "patterns") built[key] = inField(key, () => this.patternsList(value as string[]));
      else if (key === "match" || key === "begin") start = write(key, value as PatternNode);
    }
    const parts = start ? [start] : [];
    if (rule.fields["begin"]) parts.push(write("end", endPattern(rule.fields), start));
    const unused = parts.flatMap((part) => unusedLabels(part, used));
    if (unused.length > 0) {
      throw new PatternError(
        `has a label nothing refers back to (${quoted(unused)}); remove the label, or write \`\\k<${unused[0]}>\` where the same text comes again`,
      );
    }
    return built;
  }

  private captures({ captures }: RenderedPattern): Record<string, unknown> | undefined {
    if (captures.length === 0) return undefined;
    return Object.fromEntries(
      captures.map(({ index, readers }) => {
        const bare = readers.map((name) => this.rules.get(name)).filter((rule) => !!rule && isBare(rule)) as SourceRule[];
        if (bare.length === 1 && readers.length === 1) return [index, this.plainFields(bare[0]!)];
        for (const { name, fields } of bare) {
          if (fields["patterns"]) throw this.bareRule(name, "next to other rules");
          this.listedBareRules.add(name);
        }
        return [index, { patterns: readers.map((name) => ({ include: `#${name}` })) }];
      }),
    );
  }

  private plainFields({ fields }: SourceRule): Record<string, unknown> {
    const { patterns, ...plain } = fields;
    return patterns ? { ...plain, patterns: this.patternsList(patterns as string[]) } : plain;
  }

  private bareRule(name: string, place: string): PatternError {
    return new PatternError(`names \`${name}\` ${place}, but \`${name}\` has no pattern of its own; give it a \`match\``);
  }

  private patternsList(names: string[]): { include: string }[] {
    return names.map((name) => {
      if (name === SELF) return { include: SELF };
      this.expansion.checkRuleName(name);
      const listed = this.rules.get(name);
      if (listed && isBare(listed)) throw this.bareRule(name, "in a list of rules");
      return { include: `#${name}` };
    });
  }

  private checkOldUses() {
    const holding = new Set([...this.variables.keys()].filter((name) => this.expansion.holdsGroups(name)));
    for (const section of ["variables", "repository"] as const) {
      for (const [name, value] of Object.entries(this.old[section])) {
        const where = `${this.old.fileOf(section, name)}: ${KIND[section]} \`${name}\``;
        const texts = textsIn(value);
        const group = [...holding].find((used) => texts.some((text) => text.includes(`{{${used}}}`)));
        if (group) {
          this.problems.add(
            where,
            `uses \`{{${group}}}\`, a variable of the new format that holds a label or lets a rule read text, which an old rule cannot use; keep the old variable under its old name until this has moved`,
          );
        }
        const bare = includedIn(value).find((included) => {
          const rule = this.rules.get(included);
          return rule && isBare(rule);
        });
        if (bare) this.problems.add(where, this.bareRule(bare, "in `include`").message);
      }
    }
  }
}

export const buildGrammarTopics = (topics: GrammarTopic[], old: OldGrammar): GrammarFormatResult => {
  const format = new GrammarFormat(old);
  for (const topic of topics) format.read(topic);
  return format.build();
};
