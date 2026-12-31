import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { readSparkleSelectorNames, writeSparkleSelector } from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { parseSource } from "./grammarSnapshot";
import { vscodeScopeStacksPerChar } from "./scopeEquality";

const COMPONENT_NODES = new Set(["CustomComponentName", "BuiltinComponentName"]);

const COMPONENT_SCOPES = ["entity.name.type.class.view.sd", "keyword.other.component.builtin.name.sd"];

const STATE_SCOPE: string = "entity.name.function.attribute.name.view.sd";

const KEYS_PER_SCRIPT = 200;

const MARKER = "probeunit";

const WORDS = ["", "a", "1px", "true", "²", "Ⅳ", "-", "_", "a@b", "1px@a", "a-", "a_", "--"];

const LEADS = ["", "foo", "1px", "true", "-", "foo@", "²", "_", "&", "[x]", "(x)", "@hover ", ":hover", "#x", "#x=--%"];

const ATOMS = [
  MARKER,
  `@scope(${MARKER})`,
  `@supports selector(${MARKER})`,
  `@is(${MARKER})`,
  `selector(${MARKER})`,
  `:where(${MARKER})`,
  `[${MARKER}]`,
  `'${MARKER}'`,
  `"${MARKER}"`,
  `#x=${MARKER}`,
  `#x={ ${MARKER} }`,
  `#x={@is(${MARKER})}`,
  `#x='a ${MARKER}'`,
  `#x="a ${MARKER}"`,
  `#x=a,${MARKER}`,
  `#x= ${MARKER}`,
  `#x@is(${MARKER})`,
  `#-x@is(${MARKER})`,
];

const NESTED = [
  `@scope(${MARKER})`,
  `@is(${MARKER})`,
  `@media (${MARKER})`,
  "@hover",
  `@supports selector(${MARKER})`,
  `@lang(${MARKER})`,
  `@is(${MARKER})(${MARKER})`,
  `@nth_child(2n of ${MARKER})`,
  `@nth_last_child(odd of @scope(${MARKER}))`,
  `@nth_child(${MARKER})`,
  `@nth_child( of ${MARKER})`,
  `@nth_child(  of ${MARKER})`,
  `@hover=${MARKER}`,
  `@hover=a,${MARKER}`,
  `@hover=@is(${MARKER})`,
  `@hover={ ${MARKER} }`,
  `@hover={@focus}`,
  `@hover="@is(${MARKER})"`,
  `@hover~=${MARKER}`,
  `@nth_child(-n + 3 of ${MARKER}, @hover)`,
];

const PLACES: ((text: string) => string)[] = [
  (text) => text,
  (text) => `(${text})`,
  (text) => `[${text}]`,
  (text) => `&:where(${text})`,
  (text) => `@is(${text})`,
  (text) => `@nth_child(${text})`,
  (text) => `@nth_child(2n of ${text})`,
  (text) => `@lang(${text})`,
  (text) => `@lang((${text}))`,
  (text) => `@theme(${text})`,
  (text) => `@showing(${text})`,
  (text) => `@container_size(sm) ${text}`,
  (text) => `@container_size(sm) (${text})`,
  (text) => `@container_size((${text}))`,
  (text) => `@hovered(${text})`,
  (text) => `@unknown(${text})`,
  (text) => `@state(${text})`,
  (text) => `@media ${text}`,
  (text) => `@media a, ${text}`,
  (text) => `@media \\ , ${text}`,
  (text) => `@media \\, ${text}`,
  (text) => `@container_size(sm) \\ , ${text}`,
  (text) => `@media [${text}]`,
  (text) => `@media (a) and ${text}`,
  (text) => `@supports ${text}`,
  (text) => `@supports (${text})`,
  (text) => `@supports (x:${text})`,
  (text) => `@supports x:${text}`,
  (text) => `@supports a, ${text}`,
  (text) => `@supports \\ , ${text}`,
  (text) => `@supports x:\\ , ${text}`,
  (text) => `@supports [${text}]`,
  (text) => `@supports (x:${text}) selector(a)`,
  (text) => `@scope ${text}`,
  (text) => `@scope a, ${text}`,
  (text) => `@scope \\ , ${text}`,
  (text) => `@scope [${text}]`,
  (text) => `([${text}])`,
  (text) => `@lang([${text}])`,
];

const GLUE = ["", " ", ":", ",", "<", ">", "=", "@", "#", "[", "]", "'", '"', "\\", "(", ")"];

function generatedKeys(): string[] {
  const keys = new Set<string>();
  const put = (text: string) => {
    for (const place of PLACES) keys.add(place(text));
  };
  for (const word of WORDS) {
    for (const atom of ATOMS) put(word + atom);
    put(`${word}selector(a)(${MARKER})`);
    put(`${word}selector(a) (${MARKER})`);
  }
  for (const lead of LEADS) {
    for (const nested of NESTED) {
      put(lead + nested);
      put(`'${lead}${nested}`);
      put(`"${lead}${nested}`);
    }
  }
  put(`x:selector(${MARKER})`);
  put(`'x' selector(${MARKER})`);
  put(`'x'${MARKER}`);
  put(`[x]selector(${MARKER})`);
  put(`[x\\] @hover]${MARKER}`);
  put(`\\) @scope(${MARKER})`);
  put(`\\] @scope(${MARKER})`);
  put(`{@hover} ${MARKER}`);
  for (const name of ["@hover", MARKER, `@is(${MARKER})`]) {
    for (const held of ["[)]", '")"', "')'", '\\" )', "\\' )", "\\)"]) put(`${held} ${name}`);
  }
  put(`a > ${MARKER} + ${MARKER}, ${MARKER}`);
  for (const glue of GLUE) {
    for (const lead of ["", "x", "1px", "x@", "²", "selector(a)", "(x:y)", "(x)"]) {
      for (const tail of ["", " "]) keys.add(`@supports ${lead}${glue}selector${tail}(${MARKER})`);
      keys.add(`${lead}${glue}${MARKER}`);
      keys.add(`@is(${lead}${glue}${MARKER})`);
    }
  }
  return [...keys];
}

interface KeyReading {
  key: string;
  components: string[];
  states: string[];
}

interface EngineReadings {
  tree: KeyReading[];
  vscode: KeyReading[];
}

const place = (key: string, from: number, to: number) => `${from}:${key.slice(from, to)}`;

function writerReading(key: string): KeyReading {
  const names = readSparkleSelectorNames(key);
  const of = (kind: "component" | "state") =>
    names.filter((name) => name.kind === kind).map(({ from, to }) => place(key, from, to));
  return { key, components: of("component"), states: of("state") };
}

const script = (keys: readonly string[]) =>
  `override style.card {\n${keys.map((key) => `  (${key}) { color = "red" }\n`).join("")}}\n`;

async function engineReadings(keys: readonly string[]): Promise<EngineReadings> {
  const source = script(keys);
  const stacks = await vscodeScopeStacksPerChar(source);
  const tree: KeyReading[] = [];
  const vscode: KeyReading[] = [];
  let from = 0;
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === "LuauDefineParenKeyText") {
        from = node.from;
        const key = source.slice(node.from, node.to);
        tree.push({ key, components: [], states: [] });
        vscode.push(vscodeReading(key, stacks.slice(node.from, node.to)));
      }
      if (node.from === node.to) return;
      const reading = tree.at(-1);
      if (COMPONENT_NODES.has(node.name)) reading!.components.push(place(reading!.key, node.from - from, node.to - from));
      if (node.name === "SelectorStateName") reading!.states.push(place(reading!.key, node.from - from, node.to - from));
    },
  });
  return { tree, vscode };
}

function vscodeReading(key: string, stacks: readonly string[][]): KeyReading {
  const components: string[] = [];
  const states: string[] = [];
  for (const [scopes, starts, out] of [
    [COMPONENT_SCOPES, () => true, components],
    [[STATE_SCOPE], (at: number) => key[at - 1] === "@" && key[at] !== "@", states],
  ] as const) {
    let start = -1;
    for (let at = 0; at <= key.length; at++) {
      const named = !!stacks[at]?.some((scope) => scopes.includes(scope)) && /[\p{L}\p{N}_@-]/u.test(key[at]!);
      if (named && start < 0 && starts(at)) start = at;
      if (!named && start >= 0) {
        out.push(place(key, start, at));
        start = -1;
      }
    }
  }
  return { key, components, states };
}

const startsOnly = (names: readonly string[]) => names.map((name) => name.slice(0, name.indexOf(":")));

const starts = ({ components, states }: KeyReading) =>
  `components ${startsOnly(components)} states ${startsOnly(states)}`;

async function disagreements(keys: readonly string[]) {
  const found: string[] = [];
  let read = 0;
  for (let i = 0; i < keys.length; i += KEYS_PER_SCRIPT) {
    const readings = await engineReadings(keys.slice(i, i + KEYS_PER_SCRIPT));
    read += readings.tree.length;
    for (const engine of ["tree", "vscode"] as const) {
      for (const reading of readings[engine]) {
        const written = starts(writerReading(reading.key));
        const coloured = starts(reading);
        if (written !== coloured) found.push(`${reading.key}  writer: ${written}  ${engine}: ${coloured}`);
      }
    }
  }
  return { read, found };
}

describe("a style's selector key is coloured as the selector writer reads it (#2666)", () => {
  test("in every generated key, by the tree and by VS Code", { timeout: 1_200_000 }, async () => {
    expect(SparkdownCompiler).toBeDefined();
    const keys = generatedKeys();
    const { read, found } = await disagreements(keys);
    expect(read).toBe(keys.length);
    expect({ count: found.length, first: found.slice(0, 40) }).toEqual({ count: 0, first: [] });
  });
});

function diagnose(source: string): string[] {
  const uri = "inmemory:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri, type: "script" as const, name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const { program } = compiler.compile({ textDocument: { uri } });
  const lines = source.split("\n");
  return (program.diagnostics?.[uri] ?? []).map(({ range }) =>
    lines[range.start.line]!.slice(range.start.character, range.end.character),
  );
}

function leaves(source: string): [name: string, text: string][] {
  const found: [name: string, text: string][] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.from !== node.to && !node.node.firstChild) found.push([node.name, source.slice(node.from, node.to)]);
    },
  });
  return found;
}

async function scopesOf(source: string, text: string): Promise<string[]> {
  const stacks = await vscodeScopeStacksPerChar(source);
  const from = source.indexOf(text);
  return [...new Set(stacks.slice(from, from + text.length).map((scopes) => scopes.at(-1)!))];
}

const PAREN_CLOSE_SCOPE = "punctuation.definition.template-expression.end.sd";

const OPAQUE_KEYS: [key: string, states: string[]][] = [
  ["@lang(@scope(card))", ["lang"]],
  ["@lang(@hover)", ["lang"]],
  ["([@scope(card)])", []],
  ["@supports [selector(card)]", ["supports"]],
  ["@supports x:selector(card)", ["supports"]],
  ["@supports 'selector(card)", ["supports"]],
];

describe("plain CSS text in a selector key names no component and opens no state (#2666)", () => {
  test.each(OPAQUE_KEYS)("%s", async (key, states) => {
    const { tree, vscode } = await engineReadings([key]);
    for (const [reading] of [tree, vscode]) {
      expect(reading!.key).toBe(key);
      expect(reading!.components).toEqual([]);
      expect(reading!.states.map((name) => name.slice(name.indexOf(":") + 1))).toEqual(states);
    }
  });

  test("only the first group after a supports condition's selector function is a list", async () => {
    const { tree, vscode } = await engineReadings(["@supports selector(a)(card)"]);
    expect(tree[0]!.components).toEqual(["19:a"]);
    expect(vscode[0]!.components).toEqual(["19:a"]);
  });
});

describe("a leading -- in a selector list is no comment (#2618)", () => {
  test.each(["@is(--x)", "@nth_child(2n of --x)"])("%s marks the hyphens and names no component", async (key) => {
    const source = script([key]);
    const read = leaves(source);
    expect(read.filter(([name]) => name.includes("Comment"))).toEqual([]);
    expect(read).toContainEqual(["SelectorIllegalHyphens", "--"]);
    expect(read).toContainEqual(["SelectorCssWord", "x"]);
    expect(read.filter(([name]) => COMPONENT_NODES.has(name))).toEqual([]);
    expect(await scopesOf(source, "--")).toEqual(["invalid.illegal.illegal-char.sd"]);
    expect(await scopesOf(source, "))")).toEqual([PAREN_CLOSE_SCOPE]);
    expect((await scopesOf(source, "{ color")).join(" ")).not.toContain("comment");
    expect(writeSparkleSelector(key, { breakpoints: {}, colorScheme: "attribute" })).not.toContain(".");
    expect(diagnose(source)).toContain("--x");
  });

  test('@is("--x") reads the quoted text as a string and keeps the bracket after it', async () => {
    const source = script(['@is("--x")']);
    const read = leaves(source);
    expect(read.filter(([name]) => name.includes("Comment"))).toEqual([]);
    expect(read).toContainEqual(["LuauStructBlockKeyString", '"--x"']);
    expect(await scopesOf(source, '"--x"')).toEqual(["string.quoted.struct-block-key.sd"]);
    expect(await scopesOf(source, "))")).toEqual([PAREN_CLOSE_SCOPE]);
  });

  test("a morph's layer label may start with a hyphen", () => {
    const source = "define morph.blink {\n  (-shadow) = { opacity = 0 }\n}\n";
    expect(leaves(source).filter(([name]) => name === "SelectorIllegalHyphens")).toEqual([]);
    expect(diagnose(source)).not.toContain("-shadow");
  });
});
