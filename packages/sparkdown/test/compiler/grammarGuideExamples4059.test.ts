import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import YAML from "yaml";
import { buildGrammarTopics } from "../../../../definitions/src/grammarFormat";
import { readGrammarSource, readGrammarTopics } from "../../../../definitions/src/grammarSource";
import { updateGrammarVariables } from "../../../../definitions/src/grammarVariables";
import { includesOf, meaningOf, type RuleMeaning } from "./grammarMeaning";
import { findUp } from "./grammarSource";

type Entries = Record<string, any>;

interface Example {
  place: string;
  isOld: boolean;
  variables: Entries;
  repository: Entries;
  variants: Entries;
}

const OMITTED = "...";

const YAML_DIR = join(dirname(findUp(join("definitions", "package.json"))), "yaml");

const GUIDES = ["GRAMMAR.md", "LOWERING.md"].map((name) => ({
  name,
  text: readFileSync(findUp(join("packages", "sparkdown", "docs", "compiler", name)), "utf8").replaceAll("\r\n", "\n"),
}));

const source = readGrammarSource(YAML_DIR);

const declaredSets: Entries = Object.assign({}, ...readGrammarTopics(YAML_DIR).map((topic) => (topic.source as Entries)["variants"] ?? {}));

const { variables, repository } = source.grammar as unknown as { variables: Entries; repository: Entries };

const isReal = (section: Entries, name: string) => Object.hasOwn(section, name);

const variableRule = (name: string) => `the variable ${name}`;

const expanded = (rules: Entries, vars: Entries, names: { luauLists: Iterable<string>; calledGroups: Iterable<[string, string]> }): Entries => {
  const readers = Object.keys(vars).map((name) => [variableRule(name), { match: `{{${name}}}` }]);
  const grammar: any = {
    patterns: [],
    variables: { ...variables, ...vars },
    repository: { ...structuredClone(rules), ...Object.fromEntries(readers) },
  };
  return updateGrammarVariables(grammar, {
    luauLists: new Set([...source.luauLists!, ...names.luauLists]),
    calledGroups: new Map([...source.calledGroups!, ...names.calledGroups]),
  }).repository;
};

const sourceRules = expanded(repository, variables, { luauLists: [], calledGroups: [] });

const readExamples = ({ name, text: guide }: { name: string; text: string }): Example[] => {
  const examples: Example[] = [];
  for (const block of guide.matchAll(/^```yaml( old)?\n([^]*?)^```$/gm)) {
    const [, old, text] = block;
    const parsed: Entries = YAML.parse(text!);
    const isSectioned = ["variables", "repository", "variants"].some((section) => isReal(parsed, section));
    const isVariables = Object.keys(parsed).every((name) => /^[A-Z_0-9]+$/.test(name));
    const sections = isSectioned ? parsed : { [isVariables ? "variables" : "repository"]: parsed };
    examples.push({
      place: `${name}:${guide.slice(0, block.index).split("\n").length + 1}`,
      isOld: !!old,
      variables: sections["variables"] ?? {},
      repository: sections["repository"] ?? {},
      variants: sections["variants"] ?? {},
    });
  }
  return examples;
};

const isListWithOmission = (value: unknown): value is string[] => Array.isArray(value) && value.includes(OMITTED);

const holdsInOrder = (list: string[], parts: string[]): boolean => {
  let at = 0;
  return parts.every((part) => (at = list.indexOf(part, at) + 1) > 0);
};

const isReadSomewhereAs = (name: string, text: string): boolean =>
  Object.values(sourceRules)
    .filter((rule) => JSON.stringify(rule).includes(`"#${name}"`))
    .some((rule) => JSON.stringify(meaningOf(rule)).includes(JSON.stringify(`<${name}: ${text}>`).slice(1, -1)));

const ruleDifferences = (name: string, written: Entries, example: Entries): string[] => {
  const rule = sourceRules[name];
  if (JSON.stringify(rule) === JSON.stringify(example)) return [];
  const [here, there]: RuleMeaning[] = [meaningOf(example), meaningOf(rule)];
  const found: string[] = [];
  const differ = (what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) found.push(`${name}: ${what} is\n  ${JSON.stringify(a)}\nand the source has\n  ${JSON.stringify(b)}`);
  };
  for (const key of new Set([...Object.keys(here!.fields), ...Object.keys(there!.fields)])) {
    differ(`\`${key}\``, here!.fields[key], there!.fields[key]);
  }
  for (const key of ["begin", "closers"] as const) differ(key, here![key], there![key]);
  if (!isListWithOmission(written["stopBefore"])) differ("stops", here!.stops, there!.stops);
  else differ("the shown part of `stopBefore`", here!.stops, there!.stops?.filter((stop) => here!.stops!.includes(stop)));
  if (there!.match === undefined && here!.match !== undefined && there!.begin === undefined) {
    if (!isReadSomewhereAs(name, here!.match)) found.push(`${name}: no rule of the source reads ${here!.match} with it`);
  } else differ("match", here!.match, there!.match);
  if (!isListWithOmission(written["patterns"])) differ("`patterns`", here!.patterns, there!.patterns);
  else if (!holdsInOrder(there!.patterns ?? [], here!.patterns!)) differ("the shown part of `patterns`", here!.patterns, there!.patterns);
  return found;
};

const namesIn = (list: string[], groups: Entries): string[] =>
  list.flatMap((item) => {
    if (item.startsWith("...")) return groups[item.slice(3)] ?? repository[item.slice(3)]?.patterns.map(({ include }: Entries) => include.slice(1)) ?? [item];
    return item.endsWith("*") ? Object.keys(repository).filter((name) => name.startsWith(item.slice(0, -1))) : [item];
  });

const setDifferences = (set: string, written: Entries, groups: Entries): string[] => {
  if (declaredSets[set]) {
    return JSON.stringify(declaredSets[set]) === JSON.stringify(written) ? [] : [`${set}: the source declares this set otherwise`];
  }
  const copyOf = (name: string) => set + (written["from"] ? name.slice(written["from"].length) : name);
  const originals = namesIn(written["of"], groups);
  const targets = new Map<string, string | null>(originals.map((name) => [name, copyOf(name)]));
  for (const [name, target] of Object.entries<any>(written["replace"] ?? {})) {
    targets.set(name, target && typeof target === "object" ? copyOf(name) : target);
  }
  const unknown = Object.entries<string>(written["with"] ?? {})
    .flatMap(([name, value]) => [name, value.replace(/^\{\{(\w+)\}\}$/, "$1")])
    .filter((name) => !isReal(variables, name));
  if (unknown.length > 0) return [`${set}: the source has no variable ${unknown.join(", ")}`];
  return originals.flatMap((name) => {
    const original = repository[name];
    const copy = repository[copyOf(name)];
    if (!original || !copy) return [`${set}: the source has no ${original ? copyOf(name) : name}`];
    const expectedIncludes = includesOf(original.patterns).flatMap((included) => (targets.has(included) ? targets.get(included) ?? [] : included));
    const found: string[] = [];
    if (JSON.stringify(expectedIncludes) !== JSON.stringify(includesOf(copy.patterns))) {
      found.push(`${copyOf(name)} would include ${expectedIncludes}, and the source's includes ${includesOf(copy.patterns)}`);
    }
    if ((written["node"] === "$original") !== (copy.node === name)) found.push(`${copyOf(name)}: \`node\` differs from the source's`);
    return found;
  });
};

const withoutOmissions = (entries: Entries): Entries =>
  JSON.parse(JSON.stringify(entries), (_, value) => (isListWithOmission(value) ? value.filter((item) => item !== OMITTED) : value));

const buildExample = (example: Example) => {
  const file = example.place;
  const withoutThose = (section: Entries, names: Entries) => Object.fromEntries(Object.entries(section).filter(([name]) => !isReal(names, name)));
  const built = buildGrammarTopics(
    [{ file, source: { variables: example.variables, repository: withoutOmissions(example.repository) } }],
    {
      variables: withoutThose(variables, example.variables),
      repository: withoutThose(repository, example.repository),
      luauLists: source.luauLists!,
      fileOf: () => "the source",
    },
  );
  return expanded(built.repository, built.variables, built);
};

const examples = GUIDES.flatMap(readExamples);

const groups: Entries = Object.fromEntries(
  examples.flatMap(({ repository }) => Object.entries<any>(repository).map(([name, rule]) => [name, rule.patterns])),
);

const differencesIn = (examples: Example[]) => {
  const compared: string[] = [];
  const differences: string[] = [];
  for (const example of examples.filter(({ isOld }) => !isOld)) {
    const built = buildExample(example);
    for (const name of Object.keys(example.repository)) {
      if (!isReal(repository, name)) continue;
      compared.push(name);
      differences.push(...ruleDifferences(name, example.repository[name], built[name]));
    }
    for (const name of Object.keys(example.variables)) {
      if (!isReal(variables, name)) continue;
      compared.push(name);
      const [here, there] = [built[variableRule(name)], sourceRules[variableRule(name)]];
      if (here.match !== there.match && meaningOf(here).match !== meaningOf(there).match) {
        differences.push(`${name}: the variable is\n  ${here.match}\nand the source has\n  ${there.match}`);
      }
    }
    for (const [name, set] of Object.entries(example.variants)) {
      compared.push(name);
      differences.push(...setDifferences(name, set, groups));
    }
  }
  return { compared, differences };
};

const changedValue = (value: any): any => {
  if (value === true) return undefined;
  if (typeof value === "string") return `${value}z`;
  if (Array.isArray(value)) return value.map((item) => (item === OMITTED ? item : isReal(repository, item) ? "Unknown" : `${item}z`));
  const [key, inner] = Object.entries<any>(value)[0]!;
  return { ...value, [key]: changedValue(inner) };
};

const changesOf = (example: Example) =>
  (["repository", "variables", "variants"] as const).flatMap((section) =>
    Object.entries<any>(example[section])
      .filter(([name]) => section === "variants" || isReal(section === "repository" ? repository : variables, name))
      .flatMap(([name, entry]) => {
        const changed = (value: unknown) => ({ ...example, [section]: { ...example[section], [name]: value } });
        if (typeof entry === "string") return [{ what: name, example: changed(changedValue(entry)) }];
        return Object.keys(entry).map((field) => {
          const { [field]: value, ...others } = entry;
          const replacement = changedValue(value);
          return { what: `${field} of ${name}`, example: changed(replacement === undefined ? others : { ...entry, [field]: replacement }) };
        });
      }),
  );

const isNoticed = (example: Example): boolean => {
  try {
    return differencesIn([example]).differences.length > 0;
  } catch {
    return true;
  }
};

describe("the YAML examples of the compiler guides (I-4059)", () => {
  test("each builds, and each that names a rule or a variable of the grammar matches the source", () => {
    const { compared, differences } = differencesIn(examples);
    expect(differences).toEqual([]);
    expect(compared.length).toBeGreaterThan(25);
  });

  test("an example in the old format names nothing of the grammar", () => {
    const named = examples
      .filter(({ isOld }) => isOld)
      .flatMap((example) => [
        ...Object.keys(example.repository).filter((name) => isReal(repository, name)),
        ...Object.keys(example.variables).filter((name) => isReal(variables, name)),
      ]);
    expect(named).toEqual([]);
  });

  test("a change to any field of an example that names a part of the grammar is noticed", () => {
    const changes = examples.filter(({ isOld }) => !isOld).flatMap(changesOf);
    expect(changes.filter(({ example }) => !isNoticed(example)).map(({ what }) => what)).toEqual([]);
    expect(changes.length).toBeGreaterThan(60);
  }, 60_000);
});
