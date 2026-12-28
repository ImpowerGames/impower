import { describe, expect, test } from "vitest";
import YAML from "yaml";
import { patternForm } from "../../../../definitions/scripts/compare-grammar/patternForm";
import { buildGrammarTopics } from "../../../../definitions/src/grammarFormat";
import { updateGrammarVariables } from "../../../../definitions/src/grammarVariables";
import { treeScopes, vscodeScopes } from "../textmate-conformance/engineScopes";
import { meaningOf } from "./grammarMeaning";

interface OldFile {
  variables?: Record<string, string | string[]>;
  repository?: Record<string, Record<string, any>>;
}

const NAME_EDGES = {
  STORY_NAME_START: "(?<![a-z])",
  STORY_NAME_END: "(?![a-z])",
  LUAU_NAME_START: "(?<![a-z_])",
  LUAU_NAME_END: "(?![a-z_])",
};

const OLD_FILE = "old.yaml";

const buildFiles = (files: Record<string, string>, old: OldFile = {}, luauLists: string[] = []) => {
  const variables: Record<string, string | string[]> = { ...NAME_EDGES, ...old.variables };
  const repository = structuredClone(old.repository ?? {});
  const topics = Object.entries(files).map(([file, text]) => ({ file, source: YAML.parse(text) }));
  const built = buildGrammarTopics(topics, {
    variables,
    repository,
    luauLists: new Set(luauLists),
    fileOf: () => OLD_FILE,
  });
  const grammar: any = {
    scopeName: "text.t",
    patterns: [{ include: "#Root" }],
    variables: { ...variables, ...built.variables },
    repository: { ...repository, ...built.repository },
  };
  return updateGrammarVariables(grammar, {
    luauLists: new Set([...luauLists, ...built.luauLists]),
    calledGroups: built.calledGroups,
  }) as any;
};

const build = (text: string, old: OldFile = {}, luauLists: string[] = []) => buildFiles({ "a.yaml": text }, old, luauLists);

const rulesOf = (text: string, old?: OldFile) => build(text, old).repository;

const includes = (...names: string[]) => ({ patterns: names.map((name) => ({ include: `#${name}` })) });

const readBoth = async (grammar: any, text: string) => {
  const ours = treeScopes(grammar, text);
  expect(ours).toEqual(await vscodeScopes(grammar, text));
  return ours.map((scopes) => scopes.replace(/^text\.t ?/, ""));
};

describe("the build turns each spelling of the short format into a plain rule (I-4059)", () => {
  test("`{{#Rule}}` captures the rule's own `match` and lets the rule read it", async () => {
    const grammar = build(String.raw`
repository:
  Root:
    match: '{{#Word}}={{#Number}}?'
  Word: { name: w, match: '[a-z]+' }
  Number: { name: n, match: '\d+' }
`);
    expect(grammar.repository.Root).toEqual({
      match: String.raw`([a-z]+)=(\d+)?`,
      captures: { 1: includes("Word"), 2: includes("Number") },
    });
    expect(await readBoth(grammar, "ab=12")).toEqual(["w", "w", "", "n", "n"]);
  });

  test("`$self` in a list of rules stands for the rules a script starts on", async () => {
    const grammar = build(String.raw`
repository:
  Root: { patterns: [Block, Word] }
  Block: { name: b, begin: '[{]', patterns: [$self], end: '[}]' }
  Word: { name: w, match: '[a-z]' }
`);
    expect(grammar.repository.Block.patterns).toEqual([{ include: "$self" }]);
    expect(await readBoth(grammar, "a{b{c}}")).toEqual(["w", "b", "b w", "b b", "b b w", "b b", "b"]);
  });

  test("the groups of an inserted pattern capture only where that pattern refers back to them", async () => {
    const grammar = build(String.raw`
repository:
  Root:
    match: '{{#Quoted}}{{#Pair}}(?<#Tail>;)'
  Quoted:
    name: q
    match: (?<quote>["'])[a-z]*\k<quote>
  Pair: { name: p, match: '(?<#Tail>[(])(?<#Tail>[)])' }
  Tail: { name: t, match: . }
`);
    expect(grammar.repository.Root).toEqual({
      match: String.raw`((["'])[a-z]*\2)((?:[(])(?:[)]))(;)`,
      captures: { 1: includes("Quoted"), 3: includes("Pair"), 4: includes("Tail") },
    });
    expect(await readBoth(grammar, `"ab"();`)).toEqual(["q", "q", "q", "q", "p t", "p t", "t"]);
  });

  test("`(?<#Rule>…)` and `(?<#RuleA|#RuleB>…)` capture and include the rules in order", async () => {
    const grammar = build(String.raw`
repository:
  Root:
    match: (?<#Number>\d)(?<#Number|#Word>.+)
  Word: { name: w, match: '[a-z]+' }
  Number: { name: n, match: '\d+' }
`);
    expect(grammar.repository.Root).toEqual({
      match: String.raw`(\d)(.+)`,
      captures: { 1: includes("Number"), 2: includes("Number", "Word") },
    });
    expect(await readBoth(grammar, "1a2")).toEqual(["n", "w", "n"]);
  });

  test("a rule with only `tag` and `name` goes into the capture itself", async () => {
    const grammar = build(`
repository:
  Root:
    match: (?<#Mark>-)(?<#Word|#Rest>.+)
  Mark: { tag: keyword, name: m }
  Rest: { name: r }
  Word: { name: w, match: '[a-z]+' }
`);
    expect(grammar.repository.Root.captures).toEqual({
      1: { tag: "keyword", name: "m" },
      2: includes("Word", "Rest"),
    });
    expect(grammar.repository.Mark).toBeUndefined();
    expect(await readBoth(grammar, "-ab1")).toEqual(["m", "w", "w", "r"]);
  });

  test("a label becomes the number of its group, in the pattern and in `end`", async () => {
    const grammar = build(String.raw`
repository:
  Root:
    name: b
    begin: (?<#Mark>\[)(?<level#Mark>=*)\[
    end: \]\k<level>\]
  Mark: { name: m, match: . }
`);
    expect(grammar.repository.Root).toMatchObject({ begin: String.raw`(\[)(=*)\[`, end: String.raw`\]\2\]` });
    expect(await readBoth(grammar, "[=[a]]b]=]c")).toEqual(["b m", "b m", "b", "b", "b", "b", "b", "b", "b", "b", ""]);
  });

  test("a label inside `end` refers to a group of `end`, which TextMate fills from no other pattern", async () => {
    const grammar = build(String.raw`
variables:
  COMMENT: --\[(?<level>=*)\[[^\]]*\]\k<level>\]
repository:
  Root:
    name: b
    begin: <{{COMMENT}}
    end: '>{{COMMENT}}'
`);
    expect(grammar.repository.Root).toMatchObject({
      begin: String.raw`<--\[(=*)\[[^\]]*\]\1\]`,
      end: String.raw`>--\[(?<level>=*)\[[^\]]*\]\k<level>\]`,
    });
    expect((await readBoth(grammar, "<--[[a]]x>--[=[b]=]c")).at(-1)).toBe("");
  });

  test("`(…)` groups without capturing, and a variable counts as one unit", () => {
    const { Root } = rulesOf(`
variables:
  PAIR: ab
  ONE: '[ab]'
repository:
  Root:
    match: ({{PAIR}}c)?{{PAIR}}*{{ONE}}*d
`);
    expect(Root.match).toBe("(?:abc)?(?:ab)*[ab]*d");
  });

  test("a list is a group of alternatives in a field and in a variable", () => {
    const { Root } = rulesOf(`
variables:
  PART:
    - a
    - (b)
repository:
  Root:
    begin: x{{PART}}+
    end:
      - y
      - '{{PART}}'
`);
    expect(Root).toMatchObject({ begin: "x(?:a|(?:b))+", end: "(?:y|(?:a|(?:b)))" });
  });

  test("`end` is the closer and each `stopBefore` a place to stop in front of", async () => {
    const grammar = build(String.raw`
repository:
  Root:
    name: r
    begin: '[(]'
    end: '(?<#Mark>[)])'
    stopBefore:
      - ;
      - $
  Mark: { name: m, match: . }
`);
    expect(grammar.repository.Root).toEqual({
      name: "r",
      begin: "[(]",
      end: "(?:([)])|(?=;)|(?=$))",
      endCaptures: { 1: includes("Mark") },
    });
    expect(await readBoth(grammar, "(a)b(c;d(e")).toEqual(["r", "r", "r m", "", "r", "r", "", "", "r", "r"]);
    expect(rulesOf("repository: { Root: { begin: a, stopBefore: b } }").Root.end).toBe("(?=b)");
  });

  test("a `|` that is a character of the closer is no alternative", () => {
    const endOf = (end: string) => build(`repository: { Root: { begin: a, end: '${end}' } }`).repository.Root.end;
    for (const end of [String.raw`\|(?=[a-z])`, String.raw`\|$`, "[|]$", "[|](?=b)"]) expect(endOf(end)).toBe(end);
  });

  test("a rule with only `patterns` lists bare names", () => {
    expect(
      rulesOf("repository: { Root: { patterns: [A, B] }, A: { match: a }, B: { match: b } }").Root,
    ).toEqual(includes("A", "B"));
  });

  test("a `words:` list takes the edges of its name and stays a list in the JSON", () => {
    const grammar = build(`
variables:
  VERBS: { words: [show, hide] }
  LUAU_VERBS: { words: [do] }
repository:
  Root: { match: '{{VERBS}}{{LUAU_VERBS}}' }
`);
    expect(grammar.repository.Root.match).toBe(
      "(?<![a-z])(?:show|hide)(?![a-z])(?<![a-z_])(?:do)(?![a-z_])",
    );
    expect(grammar.variables).toMatchObject({ VERBS: ["show", "hide"], LUAU_VERBS: ["do"] });
  });

  test("in a look-behind a `words:` list is bare words", () => {
    const { Root, OldRoot } = rulesOf(
      `
variables:
  VERBS: { words: [show, hide] }
  AFTER_VERB: (?<={{VERBS}} )
repository:
  Root: { match: '{{AFTER_VERB}}x' }
`,
      { repository: { OldRoot: { match: "{{AFTER_VERB}}y" } } },
    );
    expect(Root.match).toBe("(?<=(?:show|hide) )x");
    expect(OldRoot.match).toBe("(?<=(?:show|hide) )y");
  });

  test("in a look-behind a word list of the old files is bare words too", async () => {
    const grammar = build("repository: { Root: { name: r, match: '(?<={{VERBS}} )x' } }", { variables: { VERBS: ["show", "hide"] } });
    expect(grammar.repository.Root.match).toBe("(?<=(?:show|hide) )x");
    expect((await readBoth(grammar, "show x"))[5]).toBe("r");
  });

  test("a backslash before `g<` in a pattern is text, and calls no group", async () => {
    const grammar = build(String.raw`
variables:
  PARENS: '[(]{{PARENS}}?[)]'
repository:
  Root: { patterns: [Text, Call] }
  Text: { name: t, match: '\\g<PARENS>' }
  Call: { name: c, match: '\\g<NONE>{{PARENS}}' }
`);
    expect(grammar.repository.Text.match).toBe(String.raw`\\g<PARENS>`);
    expect(await readBoth(grammar, String.raw`\g<PARENS>`)).toEqual(Array(10).fill("t"));
    expect(await readBoth(grammar, String.raw`\g<NONE>(())`)).toEqual(Array(12).fill("c"));
  });

  test("a variable in a character class is its characters", () => {
    const { Root } = rulesOf(String.raw`
variables:
  LETTER: \p{L}_
  LETTERS: '{{LETTER}}-'
repository:
  Root: { match: '[^{{LETTERS}}][{{LETTER}}]' }
`);
    expect(Root.match).toBe(String.raw`[^\p{L}_-][\p{L}_]`);
  });
});

describe("a word list in a look-behind holds only the words, however it is reached (I-4059)", () => {
  const variables = { OLD_VERBS: ["show", "hide"], OLD_ACTION: "(?:{{OLD_VERBS}}|cut)" };

  test.each([
    ["a list of the topic file", "VERBS"],
    ["a variable that holds that list", "ACTION"],
    ["a list of the old files", "OLD_VERBS"],
    ["an old variable that holds a list", "OLD_ACTION"],
  ])("%s", async (_, name) => {
    const text = `
variables:
  VERBS: { words: [show, hide] }
  ACTION: '{{VERBS}}'
  AFTER: '(?<={{${name}}} )'
repository:
  Root: { patterns: [New, Old] }
  New: { name: n, match: '{{AFTER}}x' }
`;
    const grammar = build(text, { variables, repository: { Old: { name: "o", match: "{{AFTER}}y" } } });
    for (const { match } of [grammar.repository.New, grammar.repository.Old]) expect(match).not.toContain("[a-z]");
    expect(await readBoth(grammar, "show x hide y")).toEqual([..."     n      o"].map((scope) => scope.trim()));
  });

  test("the same list keeps its edges outside the look-behind", () => {
    const { Root } = rulesOf("repository: { Root: { match: '(?<={{OLD_ACTION}} ){{OLD_ACTION}}' } }", { variables });
    expect(Root.match).toBe("(?<=(?:(?:show|hide)|cut) )(?:(?<![a-z])(?:show|hide)(?![a-z])|cut)");
  });
});

describe("a named group of an old rule works like a numbered one (I-4059)", () => {
  const repository = { Level: { name: "l", match: "(?<level>=+)a\\k<level>" }, Mixed: { name: "m", match: "(b)(?<c>c)\\2\\1" } };

  test("an inserted rule refers back to its own group", async () => {
    const grammar = build("repository: { Root: { match: '(?<same>x){{#Level}}{{#Mixed}}\\k<same>' } }", { repository });
    expect(grammar.repository.Root.match).toBe("(x)((=+)a\\3)((b)(c)\\6\\5)\\1");
    expect((await readBoth(grammar, "x==a==bccbx"))[1]).toBe("l");
    expect((await readBoth(grammar, "x==a=bccbx"))[1]).toBe("");
  });

  test("an inserted rule whose alternatives give their groups one name refers back within each", async () => {
    const old = { Quoted: { name: "q", match: "(?:(?<q>')a\\k<q>|(?<q>[*])b\\k<q>)" } };
    const grammar = build("repository: { Root: { match: '{{#Quoted}}' } }", { repository: old });
    expect(grammar.repository.Root.match).toBe("((?:(')a\\2|([*])b\\3))");
  });

  test.each([
    ["(?:(?<q>a)|(?<q>b))\\k<q>", "refers back with `\\k<q>`, but more than one group before it has that name; give each a name of its own"],
    ["\\k<q>(?<q>a)", "refers back with `\\k<q>`, but no group before it has that name or number"],
    ["\\2(a)", "refers back with `\\2`, but no group before it has that name or number"],
  ])("inserting the old `match` %s is refused", (match, reason) => {
    expect(() => build("repository: { Root: { match: '{{#Old}}' } }", { repository: { Old: { match } } })).toThrow(
      `a.yaml: rule \`Root\` (\`match\`) inserts \`{{#Old}}\`, a rule of the old format whose \`match\` ${reason}`,
    );
  });

  test("a built `end` that refers back to its own group can be read for its meaning", () => {
    const { Root } = rulesOf("repository: { Root: { begin: a, end: '(?<quote>[xy])b\\k<quote>' } }");
    expect(meaningOf(Root).closers).toEqual(["[xy] 'b' (=[xy])"]);
  });
});

describe("a variable that includes itself becomes one group that calls itself (I-4059)", () => {
  const NESTED = `
variables:
  PARENS: '[(]{{PIECE}}*[)]'
  PIECE:
    - '[^()]'
    - '{{PARENS}}'
repository:
  Root: { name: r, match: 'x{{PARENS}}(?=y{{PARENS}})' }
  Other: { match: '{{PIECE}}z' }
`;

  test("the group stands once, at the pattern's end, and each use calls it", async () => {
    const grammar = build(NESTED);
    expect(grammar.repository.Root.match).toBe(
      String.raw`x\g<PARENS>(?=y\g<PARENS>)(?<PARENS>[(](?:[^()]|\g<PARENS>)*[)]){0}`,
    );
    expect(grammar.repository.Other.match).toBe(
      String.raw`(?:[^()]|\g<PARENS>)z(?<PARENS>[(](?:[^()]|\g<PARENS>)*[)]){0}`,
    );
    expect(await readBoth(grammar, "x(a(b))y(())")).toEqual([..."rrrrrrr", "", "", "", "", ""]);
  });

  test("two variables that include each other reach 20 levels in both engines, and neither reads 21", async () => {
    const grammar = build(NESTED);
    const nested = (levels: number) => `${"(".repeat(levels)}a${")".repeat(levels)}`;
    for (const [levels, reads] of [[19, true], [20, true], [21, false], [22, false]] as const) {
      const text = `x${nested(levels)}y()`;
      expect((await readBoth(grammar, text))[0], `${levels} levels`).toBe(reads ? "r" : "");
    }
  });

  test("a label with the variable's name keeps a name of its own", async () => {
    const grammar = build(String.raw`
variables:
  PARENS: '[(]{{PARENS}}?[)]'
repository:
  Root: { name: r, begin: s, end: '(?<PARENS>a)\k<PARENS>{{PARENS}}' }
`);
    expect(grammar.repository.Root.end).toBe(String.raw`(?<PARENS_2>a)\k<PARENS_2>\g<PARENS>(?<PARENS>[(]\g<PARENS>?[)]){0}`);
    expect(await readBoth(grammar, "s a() aa()x")).toEqual([...Array(10).fill("r"), ""]);
  });

  test("an old rule and an old variable that use it get the group too", async () => {
    const grammar = build(NESTED, {
      variables: { OLD: "(?:o{{PARENS}})" },
      repository: { Old: { match: "{{OLD}}+({{PIECE}})" } },
    });
    expect(grammar.repository.Old.match).toBe(
      String.raw`(?:o\g<PARENS>)+((?:[^()]|\g<PARENS>))(?<PARENS>[(](?:[^()]|\g<PARENS>)*[)]){0}`,
    );
  });
});

describe("the old files and the topic files use each other's rules and variables (I-4059)", () => {
  test("an old rule uses a new variable, and a new rule an old variable and an old rule", async () => {
    const grammar = build(
      `
variables:
  NEW:
    - a
    - b
repository:
  Root: { patterns: [NewRule, OldRule] }
  NewRule: { name: n, match: '{{OLD}}+{{#OldMark}}{{OLD_WORDS}}' }
`,
      {
        variables: { OLD: "(?:c|d)", OLD_WORDS: ["go"] },
        repository: {
          OldRule: { name: "o", match: "{{NEW}}+", captures: {} },
          OldMark: { name: "m", match: "([!])" },
        },
      },
    );
    expect(grammar.repository.OldRule.match).toBe("(?:a|b)+");
    expect(grammar.repository.NewRule).toEqual({
      name: "n",
      match: "(?:c|d)+((?:[!]))(?<![a-z])(?:go)(?![a-z])",
      captures: { 1: includes("OldMark") },
    });
    expect(await readBoth(grammar, "abcd!go")).toEqual(["o", "o", "n", "n", "n m", "n", "n"]);
  });

  test("a new variable reads all of a `words:` list or an old variable it names, in an old rule too", async () => {
    const grammar = build(
      `
variables:
  VERBS: { words: [show, hide] }
  VERB_ALIAS: '{{VERBS}}'
  MAYBE_VERB: '{{VERBS}}?!'
  MAYBE_ALIAS: '{{VERB_ALIAS}}?[?]'
  MAYBE_OLD: '{{OLD}}?-?{{OLD_WORDS}}?[.]'
  MAYBE_OLD_ALIAS: '{{OLD_ALIAS}}?;'
  AFTER_OLD_CHOICE: '~{{OLD_CHOICE}}~'
repository:
  Root: { patterns: [Old] }
`,
      {
        variables: { OLD: "ab", OLD_WORDS: ["go"], OLD_ALIAS: "{{OLD_WORDS}}", OLD_CHOICE: "a|b" },
        repository: {
          Old: { name: "o", match: "{{MAYBE_VERB}}|{{MAYBE_ALIAS}}|{{MAYBE_OLD}}|{{MAYBE_OLD_ALIAS}}|{{AFTER_OLD_CHOICE}}" },
        },
      },
    );
    expect(() => new RegExp(grammar.repository.Old.match, "u")).not.toThrow();
    for (const text of ["show!", "!", "hide?", "?", "ab-go.", "ab.", ".", "go;", ";", "~a~", "~b~"]) {
      expect(await readBoth(grammar, text), text).toEqual([...text].map(() => "o"));
    }
  });

  const NEW_KINDS = {
    LIST: { words: ["show", "hide"] },
    LIST_ALIAS: "{{LIST}}",
    LIST_ALIAS_ALIAS: "{{LIST_ALIAS}}",
    TEXT: "ab",
    CHOICE: ["a", "b"],
    CHOICE_ALIAS: "{{CHOICE}}",
    AHEAD: "(?=[a-z])",
    BEHIND: "(?<=[a-z])",
    LETTERS: "[a-z]",
    LETTERS_AGAIN: "[a-z]+",
    IN_A_CLASS: "ab",
    READS_IN_A_CLASS: "[{{IN_A_CLASS}}]",
    OF_OLD_LIST: "{{OLD_LIST_ALIAS}}",
    OF_OLD_CHOICE: "x{{OLD_AFTER_CHOICE}}",
  };
  const OLD_KINDS = {
    OLD_LIST: ["go", "stop"],
    OLD_LIST_ALIAS: "{{OLD_LIST}}",
    OLD_TEXT: "ab",
    OLD_TEXT_ALIAS: "{{OLD_TEXT}}",
    OLD_CHOICE: "a|b",
    OLD_CHOICE_ALIAS: "{{OLD_CHOICE}}",
    OLD_AFTER_CHOICE: "x{{OLD_CHOICE}}",
    OLD_AHEAD: "(?=[a-z])",
    OLD_LETTERS: "[a-z]",
    OLD_GROUP: "(?:a|b)",
  };
  const PLACES = ["_", "_?z", "_{2}", "y_z", "y_", ["_z", "y"], ["y", "z_"], "(?=_?z)y", "(_z)+", "__"];

  test.each([...Object.keys(NEW_KINDS), ...Object.keys(OLD_KINDS)])(
    "a new variable that names %s reads the same in an old rule and in a new one, in every place",
    (kind) => {
      const uses = Object.fromEntries(
        PLACES.map((place, i) => [`USE_${i}`, JSON.parse(JSON.stringify(place).replaceAll("_", `{{${kind}}}`))]),
      );
      const newRules = Object.fromEntries(Object.keys(uses).map((use) => [`New${use}`, { name: "n", match: `{{${use}}}q` }]));
      const grammar = build(
        YAML.stringify({
          variables: { ...NEW_KINDS, ...uses },
          repository: { Root: { patterns: ["Old", ...Object.keys(newRules)] }, ...newRules },
        }),
        {
          variables: OLD_KINDS,
          repository: {
            Old: { patterns: Object.keys(uses).map((use) => ({ include: `#Old${use}` })) },
            ...Object.fromEntries(Object.keys(uses).map((use) => [`Old${use}`, { name: "n", match: `{{${use}}}q` }])),
          },
        },
      );
      for (const [i, place] of PLACES.entries()) {
        const old = grammar.repository[`OldUSE_${i}`].match;
        expect(() => new RegExp(old, "u"), `${place}: ${old}`).not.toThrow();
        expect(patternForm(old), `${place}: ${old}`).toBe(patternForm(grammar.repository[`NewUSE_${i}`].match));
      }
    },
  );

  test("an old rule using a variable that moved builds to the text it had", () => {
    const old = {
      variables: { USES: "(?:x{{MOVED}}*{{MOVED_LIST}})" },
      repository: { Old: { begin: "({{MOVED}})[{{MOVED_CHARACTERS}}]", end: "{{USES}}|(?={{MOVED_LIST}})" } },
    };
    const before = updateGrammarVariables({
      variables: { ...NAME_EDGES, ...old.variables, MOVED: "(?:ab)", MOVED_LIST: "(?:a|b)", MOVED_CHARACTERS: "ab-" },
      repository: structuredClone(old.repository),
    } as any).repository;
    const after = rulesOf(
      `
variables:
  MOVED: ab
  MOVED_LIST: [a, b]
  MOVED_CHARACTERS: ab-
repository:
  Root: { patterns: [Old] }
`,
      old,
    );
    expect(after.Old).toEqual(before["Old"]);
  });
});

const SPANS = `
variables:
  END: ';'
  SPACE_AND_END: ' {{END}}'
repository:
  Root: { patterns: [Marks] }
  Marks: { patterns: [Bold, Quote] }
  Bold:
    name: b
    begin: '[*]'
    patterns: [Quote, Text]
    end: '[*]'
    stopBefore: '{{END}}'
  Quote: { name: q, match: '(?<#Text>"[^"]*")' }
  Text: { name: t, match: '[a-z]+' }
  OtherText: { name: o, match: '[a-z]+' }
`;

describe("a set under `variants:` copies rules that include each other (I-4059)", () => {
  test("the copies of an umbrella include each other, read `with` variables and take `replace`", () => {
    const rules = rulesOf(`${SPANS}
variants:
  Story:
    of: ...Marks
    node: $original
    with:
      END: '{{SPACE_AND_END}}'
    replace:
      Text: OtherText
`);
    expect(rules.StoryMarks).toMatchObject(includes("StoryBold", "StoryQuote"));
    expect(rules.StoryBold).toEqual({ ...rules.Bold, ...includes("StoryQuote", "OtherText"), end: "(?:[*]|(?= ;))", node: "Bold" });
    expect(rules.StoryQuote).toEqual({ ...rules.Quote, captures: { 1: includes("OtherText") }, node: "Quote" });
  });

  test("`from` gives the copies' names, and `Prefix*` copies the copies of another set", () => {
    const rules = rulesOf(`${SPANS}
variants:
  Choice:
    from: Story
    of: Story*
    replace:
      OtherText: ~
      StoryBold:
        name: ~
        begin: '\\G{{$original}}'
        patterns: [StoryQuote, Bold]
  Story:
    of: [Bold, Quote]
    replace: { Text: OtherText }
`);
    expect(rules.ChoiceBold).toEqual({ begin: "\\G[*]", ...includes("ChoiceQuote", "Bold"), end: "(?:[*]|(?=;))" });
    expect(rules.ChoiceQuote).toEqual({ name: "q", match: '(?:"[^"]*")' });
  });

  test("a rule field of the set applies to every copy it fits, `{{$original}}` being the original's", () => {
    const rules = rulesOf(`${SPANS}
  Plain: { begin: p, end: q }
variants:
  Line:
    of: [Marks, Bold, Plain, Quote]
    stopBefore:
      - '{{$original}}'
      - $
    replace:
      Bold: { replace: { Text: OtherText } }
      Plain: { stopBefore: '{{$original}}' }
`);
    expect(rules.LineBold).toMatchObject({ end: "(?:[*]|(?=;)|(?=$))", ...includes("LineQuote", "OtherText") });
    expect(rules.LinePlain).toEqual({ begin: "p", end: "q" });
    expect(rules.LineQuote).toEqual(rules.Quote);
    expect(rules.LineMarks).toEqual(includes("LineBold", "LineQuote"));
  });

  test("a copy can add `contentTag` to a rule that has none, and a copy of it can clear the field (I-4061)", () => {
    const rules = rulesOf(`${SPANS}
variants:
  Inner:
    of: [Bold, Quote]
    contentTag: string
  Plain:
    from: Inner
    of: Inner*
    replace:
      InnerBold: { contentTag: ~ }
`);
    expect(rules.InnerBold).toEqual({ ...rules.Bold, contentTag: "string", ...includes("InnerQuote", "Text") });
    expect(rules.InnerQuote).toEqual(rules.Quote);
    expect(rules.PlainBold).toEqual({ ...rules.Bold, ...includes("PlainQuote", "Text") });
  });

  test("a copy reads its own `with` variables in a group that an old variable calls", async () => {
    const source = (match: string) => `
variables:
  INNER: '[a]'
  PARENS: '[(]{{PIECE}}*[)]'
  PIECE: ['{{INNER}}', '{{PARENS}}']
repository:
  Root: { patterns: [Nest, OtherNest] }
  Nest: { name: n, match: '${match}' }
variants:
  Other: { of: [Nest], name: o, with: { INNER: '[b]' } }
`;
    const old = { variables: { WRAP: "(?:x|{{PARENS}})" } };
    const wrapped = build(source("{{WRAP}}"), old);
    expect(wrapped.repository.Nest.match).toBe("(?:x|\\g<PARENS>)(?<PARENS>[(](?:[a]|\\g<PARENS>)*[)]){0}");
    expect(wrapped.repository.OtherNest.match).toBe("(?:x|\\g<PARENS>)(?<PARENS>[(](?:[b]|\\g<PARENS>)*[)]){0}");
    expect(await readBoth(wrapped, "(a(a))(b)")).toEqual(["n", "n", "n", "n", "n", "n", "o", "o", "o"]);
    const both = build(source("{{PARENS}}{{WRAP}}"), old);
    expect(both.repository.OtherNest.match).toBe("\\g<PARENS>(?:x|\\g<PARENS>)(?<PARENS>[(](?:[b]|\\g<PARENS>)*[)]){0}");
  });

  test.each(["{{OUTER}}", "{{WRAP}}"])("a `with` value that uses the variable around it, reached by %s", async (match) => {
    const grammar = build(
      `
variables:
  OUTER: ['{{INNER}}', '[ab]']
  INNER: x
repository:
  Root: { patterns: [OtherWord, Word] }
  Word: { name: w, match: '${match}' }
variants:
  Other: { of: [Word], name: o, with: { INNER: '[(]{{OUTER}}[)]' } }
`,
      { variables: { WRAP: "(?:{{OUTER}})" } },
    );
    expect(await readBoth(grammar, "(x)ax(b)")).toEqual(["o", "o", "o", "o", "w", "o", "o", "o"]);
  });

  test.each([
    ["a rule nothing declares", "{ of: [Missing] }", "copies `Missing`, which no grammar file declares as a rule"],
    ["an old rule", "{ of: [Old] }", "copies `Old`, which is still in the old format; move that rule to a topic file first"],
    ["no `of`", "{ from: B }", "needs `of`, the names of the rules to copy"],
    ["a name outside `from`", "{ from: Bo, of: [Quote] }", "copies `Quote`, which does not start with `Bo`"],
    ["a rule that is no umbrella", "{ of: [...Bold] }", "spreads `...Bold`, but `Bold` is no group; write `Bold`"],
    ["a variable nothing declares", "{ of: [Bold], with: { NONE: a } }", "(`with`) `NONE` is no variable of any grammar file"],
    ["a replacement nothing includes", "{ of: [Bold], replace: { Marks: ~ } }", "names `Marks`, which none of its copies includes; remove it"],
    ["a replacement nothing declares", "{ of: [Bold], replace: { Text: Missing } }", "puts `Missing` in place of a rule, which no grammar file declares"],
    ["a field that fits no copy", "{ of: [Quote], stopBefore: a }", "has `stopBefore`, which fits none of its copies"],
    ["a `contentTag` on a rule without a `begin` (I-4061)", "{ of: [Quote], contentTag: string }", "has `contentTag`, which fits none of its copies"],
    ["a copy whose name is taken", "{ from: Bold, of: [Bold], replace: { Text: ~ } }", "makes the copy `Copy`, a name a.yaml declares too; rename one of the two"],
  ])("the build refuses a set with %s", (_, set, message) => {
    const text = `${SPANS}  Copy: { match: a }\nvariants:\n  ${message.includes("the copy") ? "Copy" : "Set"}: ${set}\n`;
    expect(() => build(text, { repository: { Old: { match: "a" } } })).toThrow(message);
  });
});

const refusals: [what: string, yaml: string, message: string][] = [
  [
    "a field left empty",
    "repository: { Root: { begin: a, end: } }",
    "a.yaml: rule `Root` has `end` without a value; write one, or remove the field",
  ],
  [
    "a rule's name in `stopBefore`",
    "repository: { Root: { begin: a, stopBefore: '{{#Mark}}' }, Mark: { name: m, match: b } }",
    "a.yaml: rule `Root` (`end`) lets `Mark` read text inside a look-around, which takes no text; write that place without the `#` and let the rule that takes the text read it",
  ],
  [
    "a group that a rule reads in a look-ahead",
    "repository: { Root: { match: 'a(?=(?<#Mark>b))' }, Mark: { name: m } }",
    "a.yaml: rule `Root` (`match`) lets `Mark` read text inside a look-around, which takes no text",
  ],
  [
    "an inserted rule that ends in `??`",
    "repository: { Root: { match: '{{#Word}}b' }, Word: { match: 'a??' } }",
    "a.yaml: rule `Root` (`match`) inserts `{{#Word}}`, whose pattern ends in a lazy repeat, so it would match differently here",
  ],
  [
    "an inserted rule whose look-ahead refuses the end of the text",
    "repository: { Root: { match: '{{#Word}}b' }, Word: { match: 'a(?!$)' } }",
    "a.yaml: rule `Root` (`match`) inserts `{{#Word}}`, whose pattern ends in a look-ahead, so it would match differently here",
  ],
  [
    "variables of a character class that include each other",
    "{ variables: { ONE: '{{TWO}}', TWO: '{{ONE}}' }, repository: { Root: { match: '[{{ONE}}]' } } }",
    "a.yaml: variable `ONE` uses `{{ONE}}` inside a character class, but it includes itself (ONE → TWO → ONE); write its characters out",
  ],
  [
    "`captures`",
    "repository: { Root: { match: a, captures: {} } }",
    "a.yaml: rule `Root` has `captures`, which the new format does not use; write `{{#Rule}}` or `(?<#Rule>…)` in the pattern",
  ],
  [
    "a `!` after an inserted rule's name",
    "repository: { Root: { match: 'a{{#Space!}}' }, Space: { match: ' *' } }",
    "a.yaml: rule `Root` (`match`) writes `{{#Space!}}`; remove the `!`, which means nothing after a name",
  ],
  [
    "a `!` after the name of a rule that reads a group",
    "repository: { Root: { match: '(?<#Mark|#Space!>a*)' }, Mark: { match: a }, Space: { match: ' *' } }",
    "a.yaml: rule `Root` (`match`) writes `(?<#Mark|#Space!>`; remove the `!`, which means nothing after a name",
  ],
  [
    "a `!` after a variable's name",
    "{ variables: { WS: ' ' }, repository: { Root: { match: 'a{{WS!}}' } } }",
    "a.yaml: rule `Root` (`match`) writes `{{WS!}}`; remove the `!`, which means nothing after a name",
  ],
  [
    "`beginCaptures`",
    "repository: { Root: { begin: a, end: b, beginCaptures: {} } }",
    "a.yaml: rule `Root` has `beginCaptures`, which the new format does not use; write `{{#Rule}}` or `(?<#Rule>…)` in `begin`",
  ],
  [
    "`endCaptures`",
    "repository: { Root: { begin: a, end: b, endCaptures: {} } }",
    "a.yaml: rule `Root` has `endCaptures`, which the new format does not use; write `{{#Rule}}` or `(?<#Rule>…)` in `end`",
  ],
  [
    "an `include`",
    'repository: { Root: { patterns: [{ include: "#Rule" }] } }',
    'a.yaml: rule `Root` (`patterns`) has `include: "#Rule"`; write the bare name, `Rule`',
  ],
  [
    "a `#` in a list of rules",
    'repository: { Root: { patterns: ["#Rule"] } }',
    "a.yaml: rule `Root` (`patterns`) lists `#Rule`; a name in a list has no `#`, so write `Rule`",
  ],
  [
    "`variantOf`",
    "repository: { Root: { variantOf: Rule } }",
    "a.yaml: rule `Root` has `variantOf`, which the new format does not use; make the copy with a set under `variants:`",
  ],
  [
    "`(?:a|b)`",
    "repository: { Root: { match: (?:a|b) } }",
    "a.yaml: rule `Root` (`match`) writes alternatives with `|`; write them as a list with `-`, one per line, in the field or in a variable",
  ],
  [
    "`(?:…)`",
    "variables: { PART: (?:ab)+ }",
    "a.yaml: variable `PART` writes a group as `(?:…)`; write `(…)`, which does not capture",
  ],
  [
    "`end: closer|(?=next)`",
    "repository: { Root: { begin: a, end: b|(?=c) } }",
    "a.yaml: rule `Root` (`end`) holds a place where the rule stops without its closer; keep the closer in `end` and write that place in `stopBefore`, without the look-ahead",
  ],
  [
    "a look-ahead for an `end`",
    "repository: { Root: { begin: a, end: [b, (?=c)] } }",
    "a.yaml: rule `Root` (`end`) holds a place where the rule stops without its closer",
  ],
  [
    "`\\1`",
    String.raw`repository: { Root: { match: '(a)\1' } }`,
    "a.yaml: rule `Root` (`match`) refers back with `\\1`; label the group, `(?<label>…)`, and write `\\k<label>`",
  ],
  [
    "a rule nothing declares",
    "repository: { Root: { patterns: [Missing], begin: a, end: b } }",
    "a.yaml: rule `Root` (`patterns`) names the rule `Missing`, which no grammar file declares",
  ],
  [
    "a rule nothing declares in a pattern",
    "repository: { Root: { match: (?<#Missing>a) } }",
    "a.yaml: rule `Root` (`match`) names the rule `Missing`, which no grammar file declares",
  ],
  [
    "a variable nothing declares",
    "repository: { Root: { match: '{{MISSING}}' } }",
    "a.yaml: rule `Root` (`match`) uses `{{MISSING}}`, which no grammar file declares as a variable",
  ],
  [
    "a rule's name without `#`",
    "repository: { Root: { match: '{{Word}}' }, Word: { match: a } }",
    "a.yaml: rule `Root` (`match`) uses `{{Word}}`, but `Word` is a rule; write `{{#Word}}`",
  ],
  [
    "a missing label",
    String.raw`repository: { Root: { match: '(a)\k<mark>' } }`,
    "a.yaml: rule `Root` (`match`) refers back to `mark`, which no group before it is labelled; write `(?<mark>…)` around the text to match again",
  ],
  [
    "a missing label in `end`",
    String.raw`repository: { Root: { begin: a, end: '\k<mark>' } }`,
    "a.yaml: rule `Root` (`end`) refers back to `mark`, which no group of `begin` and none before it here is labelled",
  ],
  [
    "a label nothing uses",
    "repository: { Root: { begin: (?<mark>a), end: b } }",
    "a.yaml: rule `Root` has a label nothing refers back to (`mark`); remove the label, or write `\\k<mark>` where the same text comes again",
  ],
  [
    "`stopBefore` without `begin`",
    "repository: { Root: { match: a, stopBefore: b } }",
    "a.yaml: rule `Root` has `stopBefore` without `begin`; only a rule that begins can stop, so add the `begin` or remove it",
  ],
  [
    "`begin` with no ending",
    "repository: { Root: { begin: a } }",
    "a.yaml: rule `Root` has `begin` but no `end` and no `stopBefore`, so it would never close",
  ],
  [
    "a rule that reads a group inside a repeat",
    "repository: { Root: { match: '({{#Word}},)*' }, Word: { match: a } }",
    "a.yaml: rule `Root` (`match`) lets `Word` read a group inside a repeat, which keeps only its last round; give the repeated part a rule of its own and let `(?<#Rule>…)` read the whole repeat",
  ],
  [
    "an inserted pattern that ends in a lazy repeat",
    "repository: { Root: { match: '{{#Word}};' }, Word: { match: a+? } }",
    "a.yaml: rule `Root` (`match`) inserts `{{#Word}}`, whose pattern ends in a lazy repeat, so it would match differently here; write the text it reads on the spot, `(?<#Word>…)`",
  ],
  [
    "an inserted pattern that ends in a look-ahead",
    "repository: { Root: { match: '{{#Word}};' }, Word: { match: a(?=;) } }",
    "a.yaml: rule `Root` (`match`) inserts `{{#Word}}`, whose pattern ends in a look-ahead, so it would match differently here; write the text it reads on the spot, `(?<#Word>…)`, and since `Word` then reads that text alone, where its look-ahead cannot hold, leave it only `tag` and `name` or give it a `match` that fits the text by itself",
  ],
  [
    "a rule with only `tag` and `name` in a list of rules",
    "repository: { Root: { patterns: [Mark] }, Mark: { tag: keyword, name: m } }",
    "a.yaml: rule `Root` (`patterns`) names `Mark` in a list of rules, but `Mark` has no pattern of its own; give it a `match`",
  ],
  [
    "a rule with no `match` to insert",
    "repository: { Root: { match: '{{#Mark}}' }, Mark: { tag: keyword, name: m } }",
    "a.yaml: rule `Root` (`match`) inserts `{{#Mark}}`, but `Mark` has no `match` of its own to insert; write the text it reads on the spot, `(?<#Mark>…)`",
  ],
  [
    "a word list holding a pattern",
    "variables: { VERBS: { words: [show, 'hi.*'] } }",
    "a.yaml: variable `VERBS` lists `hi.*` under `words:`, which holds whole words only; write `VERBS` as a list of alternatives",
  ],
  [
    "a variable that includes itself first",
    "variables: { LOOP: ['a', '{{LOOP}}b'] }",
    "a.yaml: variable `LOOP` uses `{{LOOP}}`, a variable that includes itself before it has matched any text, so it would never end; put the opening character first",
  ],
  [
    "a variable that includes itself every time",
    "variables: { LOOP: 'a{{LOOP}}b' }",
    "a.yaml: variable `LOOP` uses `{{LOOP}}`, a variable that includes itself in every way it can match, so it would never end",
  ],
  [
    "a variable that includes itself twice",
    "variables: { LOOP: 'a{{LOOP}}?{{LOOP}}?b' }",
    "a.yaml: variable `LOOP` uses `{{LOOP}}`, a variable that includes itself more than once",
  ],
  [
    "an unknown field",
    "repository: { Root: { match: a, matches: b } }",
    "a.yaml: rule `Root` has an unknown field `matches`",
  ],
  ["an unknown section", "rules: {}", "a.yaml has a section `rules`; a topic file holds only `variables`, `repository`, `variants`"],
];

describe("the build refuses what the short format does not allow and says what to write (I-4059)", () => {
  test.each(refusals)("%s", (_, yaml, message) => {
    expect(() => build(yaml)).toThrow(message);
  });

  test("a name that two files declare", () => {
    expect(() =>
      buildFiles({ "a.yaml": "variables: { PART: a }", "b.yaml": "variables: { PART: a }" }),
    ).toThrow("b.yaml: variable `PART` is declared in a.yaml too; a name is declared once, so keep one of the two");
    expect(() => build("repository: { Old: { match: a } }", { repository: { Old: { match: "a" } } })).toThrow(
      "a.yaml: rule `Old` is declared in old.yaml too; a name is declared once, so keep one of the two",
    );
  });

  test("an old variable that holds a capturing group, reached through another old variable or not", () => {
    const variables = { _HELD_: "([a-z])", REACHES: "(?:{{_HELD_}}x)", _NAMED_: "(?<level>=*)a", REFERS: "a\\k<level>" };
    for (const name of ["_HELD_", "REACHES", "_NAMED_", "REFERS"]) {
      expect(() => build(`repository: { Root: { match: 'a{{${name}}}' } }`, { variables })).toThrow(
        `a.yaml: rule \`Root\` (\`match\`) uses \`{{${name}}}\`, a variable of the old format that holds a numbered or named group or refers back to one; declare your own variable under another name, with a label or a rule's name on the group`,
      );
    }
  });

  test("a word list in a character class, of a topic file or of the old files", () => {
    const old = { variables: { OLD_VERBS: ["show"] } };
    for (const list of ["VERBS", "OLD_VERBS"]) {
      const text = `{ variables: { VERBS: { words: [show] } }, repository: { Root: { match: '[{{${list}}}]' } } }`;
      expect(() => build(text, old)).toThrow(`uses \`{{${list}}}\` inside a character class, but it is a list; only a variable that holds plain characters goes there`);
    }
  });

  test("a new and an old variable that include each other, in a pattern and in a character class", () => {
    for (const match of ["{{NEW}}", "[{{NEW}}]"]) {
      expect(() =>
        build(`{ variables: { NEW: 'a{{OLD}}' }, repository: { Root: { match: '${match}' } } }`, { variables: { OLD: "b{{NEW}}" } }),
      ).toThrow("which includes itself through a variable of the old format");
    }
  });

  test("a new variable that inserts a rule or holds a label, reached through an old one", () => {
    for (const value of ["{{#Word}}", "(?<#Word>a)", "(?<same>a)\\k<same>", "(?<=({{#Word}}) )b"]) {
      const source = JSON.stringify({
        variables: { HOLDS: value },
        repository: { Word: { match: "[a-z]" }, Root: { match: "{{OLD}}" } },
      });
      expect(() => build(source, { variables: { OLD: "{{HOLDS}}x" } }), value).toThrow(
        "a.yaml: rule `Root` (`match`) reaches `{{HOLDS}}`, which holds a label or lets a rule read text, through a variable of the old format; move that variable first",
      );
    }
  });

  test("a new and an old variable that include each other through a look-behind", () => {
    const variables = { OLD: "{{NEW}}b" };
    expect(() => build("variables: { NEW: '(?<={{PART}} )a', PART: '{{OLD}}' }", { variables })).toThrow(
      "a.yaml: variable `NEW` uses `{{NEW}}`, which includes itself through a variable of the old format (NEW → PART → OLD → NEW); move those variables to the new format",
    );
  });

  test("a rule's name in a group of an old rule's pattern", () => {
    expect(() => build("repository: { Root: { match: '{{#Old}}' } }", { repository: { Old: { match: "(?<#Word>a)" } } })).toThrow(
      "lets a rule read text with `(?<#Word>`, which only the new format may hold",
    );
  });

  test("a rule's name or `{{$original}}` in an old rule's pattern or an old variable", () => {
    for (const written of ["{{#Word}}", "{{$original}}"]) {
      const old = { variables: { HELD: `a${written}` }, repository: { Old: { match: `b${written}` }, Uses: { match: "{{HELD}}" } } };
      const start = "a.yaml: rule `Root` (`match`)";
      const reason = `holds \`${written}\`, which only the new format may hold`;
      const inserted = (name: string) => () => build(`repository: { Root: { match: '{{${name}}}' }, Word: { match: a } }`, old);
      expect(inserted("#Old")).toThrow(`${start} inserts \`{{#Old}}\`, a rule of the old format whose \`match\` ${reason}`);
      expect(inserted("#Uses")).toThrow(`${start} inserts \`{{#Uses}}\`, a rule of the old format whose \`match\` ${reason}`);
      expect(inserted("HELD")).toThrow(`${start} uses \`{{HELD}}\`, a variable of the old format whose pattern ${reason}`);
    }
  });

  test("an `end` that writes a stop and a closer with `|`, in either order", () => {
    for (const end of ["b|(?=c)", "(?=c)|b", "(?={{SPACE}}*(c|d))|b", "(?=(a(b)))|c", "$|b", "b|$", "b|$|c", "b|(?=c)|d"]) {
      const source = JSON.stringify({ variables: { SPACE: " " }, repository: { Root: { begin: "a", end } } });
      expect(() => build(source), end).toThrow("write that place in `stopBefore`, without the look-ahead");
    }
    for (const end of ["b|c", "x(a|(?=b))y", "x(a|$)y", "a|b$", "a|(?=b)c"]) {
      expect(() => build(JSON.stringify({ repository: { Root: { begin: "a", end } } })), end).toThrow("writes alternatives with `|`");
    }
  });

  test("an old rule that uses a variable holding a label or a rule's name", () => {
    expect(() =>
      build("variables: { PART: (?<#Word>a) }\nrepository: { Word: { match: a } }", {
        repository: { Old: { match: "{{PART}}" } },
      }),
    ).toThrow(
      "old.yaml: rule `Old` uses `{{PART}}`, a variable of the new format that holds a label or lets a rule read text, which an old rule cannot use; keep the old variable under its old name until this has moved",
    );
  });

  test("every problem is reported at once", () => {
    expect(() => build("repository: { A: { match: a|b }, B: { match: '(?:a)' } }")).toThrow(
      /2 problem\(s\) in the topic files:\n {2}- a\.yaml: rule `A` .*\n {2}- a\.yaml: rule `B` /,
    );
  });

  test("an inserted pattern whose look-ahead holds at the end of the text is inserted", () => {
    const { Root } = rulesOf("repository: { Root: { match: '{{#Mark}}' }, Mark: { match: ['#(?=$)'] } }");
    expect(Root.match).toBe("((?:#(?=$)))");
  });
});
