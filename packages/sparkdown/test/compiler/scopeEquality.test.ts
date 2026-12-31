import { readFileSync, readdirSync, statSync } from "fs";
import { dirname, join, sep } from "path";
import { fileURLToPath } from "url";
import { describe, expect, test } from "vitest";
import { compareEnginesFull, type EngineOptions, formatDivergences, vscodeScopeStacksPerChar } from "./scopeEquality";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORPUS_DIR = join(__dirname, "__snapshots__/grammar");
const TESTS_DIR = join(__dirname, "..");

const STRUCTURAL_WORDS = ["end", "then", "do", "until", "else", "elseif"];
const HEADER_WORDS = ["until", "else", "elseif"];

const TICKET_INPUTS: Record<string, string[]> = {
  "keyword-glued-non-ascii-2037": [
    "function名 text\nHello\n",
    "local名 x = 1\n",
    "function\u{897} text\nHello\n",
    "function\u{1e4d0} text\nHello\n",
    "function f()\n  return 1\nend\n",
    "if x == 1 then名\n",
    "while x < 3 do名\n",
  ],
  "structural-word-unread-2048": [
    ...STRUCTURAL_WORDS.map((word) => `Hello {x ${word}}\nAfter\n`),
    ...STRUCTURAL_WORDS.map((word) => `Hello {{x ${word}}}\nAfter\n`),
    ...["do", ...HEADER_WORDS].map((word) => `if x ${word} then\n  Hi.\nend\n`),
    ...["then", ...HEADER_WORDS].map((word) => `while x ${word} do\n  Hi.\nend\n`),
    ...["then", ...HEADER_WORDS].map((word) => `for i = 1, x ${word} do\n  Hi.\nend\n`),
  ],
  "comment-colon-dialogue-2068": [
    "Hello. // TODO: tidy this line",
    "Hello.// TODO: tidy",
    "Hello. // a: b: c",
    "Hello. // TODO:",
    "Hello. \\\\// TODO: tidy",
    "// TODO: tidy",
    "Hello.\t// TODO: tidy",
    "HERO: Hi. // note: later",
    "A/B: Hi.",
    "A//B: Hi.",
    "HERO //x: Hi.",
    "Hello. //TODO: tidy",
    "Hello. \\// TODO: tidy",
    "A\\\\B: Hi.",
    "HERO: Hi.",
  ].map((line) => `scene start\n  ${line}\nend\n`),
  "line-chain-space-2072": [
    "scene start\n  Hello. \\\nend\n",
    "scene start\n  Hello. \\\n  Next line.\nend\n",
    "scene start\n  Hello. \\",
    "scene start\n  HERO: Hi. \\\nend\n",
  ],
  "new-name-suffix-4506": ["item", "item.sword"].flatMap((name) =>
    ['["a"]', ' ["a"]', " .a", ". a", '["a"].b:c()', " --[[note]] .a"].flatMap((suffix) => [
      `function f()\n  local x = new ${name}${suffix}\n  return x\nend\n`,
      `scene start\n  & local x = new ${name}${suffix}\n  Hello.\nend\n`,
    ]),
  ),
  "alternator-arm-block-dialogue-2402": [
    "scene s\n  queue\n    | GUIDE (softly):\n        Welcome back.\n        It has been a while.\n    | Other line.\n  end\nend\n",
    "scene s\n  cycle\n    | GUIDE:\n        Welcome back.\n    Narration after.\n    |GUIDE:\n      Hi.\n  end\nend\n",
    "scene s\n  match x\n    | GUIDE:\n        Welcome back.\n    | Other line.\n  end\nend\n",
    "scene s\n  queue\n    | x = GUIDE:\n        Welcome back.\n  end\nend\n",
    "scene s\n  queue\n    | GUIDE:\n        Hello.\n      | Goodbye.\n  end\nend\n",
    "scene s\n  GUIDE:\n    Hello.\n    | Not an arm.\nend\n",
    ...["@hud:", "$:", "^:", "%:", ":"].map(
      (head) => `scene s\n  queue\n    | ${head}\n        First line.\n      | Other line.\n  end\n  ${head}\n    Line.\n    | Not an arm.\nend\n`,
    ),
  ],
  "unicode-15-names-2659": [
    'override style.card {\n  (x\u{1e4d0}y @hovered) { color = "red" }\n}\n',
    'override style.card {\n  (@supports \u{1e4f0}selector(card)) { color = "red" }\n}\n',
  ],
  "line-separator-in-speaker-line-3159": ["\u{2028}", "\u{2029}"].map(
    (separator) => `scene start\n  [[hide portrait]]${separator}[[hide backdrop]] Mia [<]: Hello.\nend\n`,
  ),
};

const TARGETED: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(TICKET_INPUTS).flatMap(([prefix, sources]) =>
      sources.map((source, index) => [`${prefix}-${index + 1}`, source]),
    ),
  ),
  "assign-trailing-space-in-function":
    "function greet()\n    x = \n    local z = 1\nend\n",
  "assign-no-trailing-space-in-function":
    "function greet()\n    x =\n    local z = 1\nend\n",
  "operator-at-line-end-before-statement":
    "function f(t)\n  store x = 1 +\n  local y = 2 +;\nend\n",
  "doc-param-tag-at-column-0":
    "function f()\n  --[[\n\\param x the value\n  ]]\n  return 1\nend\n",
  "assign-trailing-space-top-level": "x = \nlocal z = 1\n",
  "ampersand-statement-after-values":
    "scene s\n  local a = 0 & a = 2\n  store b = 0 & b = 2\n  a = 0 & a = 2\n  local c = 1 + 2&c = c * 2\n  c = -c & c = c .. \"x\"\n  local d = if a then 1 else 2 & d = #t\n  local e: A & B = f(1) & e = not e\n  & repeat n = 1 until a == b & a = a and b\n  x = a&b\nend\n",
  "next-line-method-trivia":
    "function f()\n  flag:\n\n  -- a note\n  m()\n  flag: --[[note]] m()\n  flag:\n  --[[note]] end\nend\nfunction g()\n  flag:\n  --[[note]] (1)\n  flag:\n  --[[note]] then\nend\nAfter {f()}.\n",
  "long-string-call-argument":
    "function f()\n  print [===[\nend\n]===]\nend\nAfter.\n",
  "long-string-call-chains":
    "function run()\n  a.b [=[x]=]\n  a:m [==[x]==]\n  f() [===[x]===]\n  a[1] [=[x]=]\n  local value = a[ [=[key]=] ]\nend\n",
  "struct-list-embedded-colons":
    "define theme.t {\nlinks {\n\"https://example.com\"\n\"12:30\"\n\"asset:icon\"\n}\n}\n",
  "scene-trailing-colon":
    "scene TEASER:\n\n    $: CLOSEUP - ACE OF SPADES\n\n    BUNNY:\n      Hello.\n",
  "branch-trailing-colon": "branch X:\n  Hello.\n",
  "scene-trailing-junk": "scene main :@!\n  Hello.\n",
  "scene-trailing-comment": "scene main // a note\n  Hello.\n",
  "scene-trailing-annotation": "scene main # tag\n  Hello.\n",

  "scene-nested-dialogue":
    "scene main\n\n    BUNNY:\n      Hello.\n\n    ACE:\n      Hi there.\n",
  "scene-colon-nested-dialogue":
    "scene main:\n\n    BUNNY:\n      Hello.\n",

  "blockaction-blank-lines":
    ":\n    Line one.\n\n    Line two.\n\nnot indented closes it\n",
  "dialogue-blank-lines":
    "BUNNY:\n  Hello there.\n\n  Still talking.\nACTION resumes.\n",

  "blockaction-comment-lines":
    ":\n    Line one.\n    // a comment line\n    Line two.\nnot indented\n",

  "column-0-after-if-expression-narrative":
    "scene s\n  x = if c then 1\nprint(x)\n  x = if c then\nHello.\n  if c then\n    x = if c\nprint(x)\n  end\nend\n",
  "column-0-after-else-narrative":
    "x = if c then 1 else\nprint(x)\nscene s\n  x = if c then 1 else\nHello.\n  x = if c then 1 else\ny = 6\nend\n",
  "column-0-after-if-expression-function":
    "function f(c)\n  x = if c then 1\nprint(x)\n  x = if c then\nprint(x)\n  return x\nend\n",
  "column-0-after-else-function":
    "function f(c)\n  x = if c then 1 else\nprint(x)\n  local y = if c then 1 else\ny = 6\n  return y\nend\n",

  "include": "include script.sd\n",
  "front-matter": "---\ntitle: Test\n---\n\nAction line.\n",
  "choice": "scene main\n  + a choice -> END\n  + another -> END\nend\n",
  "choice-header-newline-blank-line":
    "scene s\n  * label k\n\n  * B\nend\n",
  "choice-header-newline-suppressed-label":
    "scene s\n  * label k\n  Go [now] on -> END\n  * B\nend\n",
  "choice-header-newline-next-choice": "scene s\n  * label k\n  * B\nend\n",
  "option-label-comments-and-blanks":
    "scene s\n  * label k // a note\n\n  // another\n    \n    ADA [send]: Go [now] on # tag\n  body\nend\n",
  "option-label-incomplete": "scene s\n  * label\n  Go\n  * label 3 things\n  * label k of doom\n  Go\nend\n",
  "option-label-comment-kinds": "scene s\n  * label k /* a\n  b */ c\n  Go\n  * label k -- c\n  Go\nend\n",
  "option-label-then-lines":
    "scene s\n  choose\n    * label a\n      if x then\n        Hi.\n      end\n    * label b\n      & y = 1\n    * label c\n      label d\n    * label e\n      -> s\n    * label f\n      match: Hi.\n    * label g\n  then\n    label h\n  end\nend\n",
  "option-label-in-arm": "scene s\n  choose\n    match 1\n      | 1 => * label a\n        Go\n      | * label b\n      | 2 => * B\n    end\n  end\nend\n",
  "choice-bare-mark-menu-lines":
    "scene s\n  choose\n    if a then\n      *\n    elseif b then\n      *\n    else if c then // n\n      *\n    else\n      * A\n    end\n    cycle\n      | *\n      | * B\n    end\n    *\n    * C\n    +\n  then // n\n    D\n  end\n  choose\n    *\n  end // n\nend\n",
  "choice-bare-mark-text-lines":
    "scene s\n  choose\n*\nlabel a\n    *\n      label b c\n    *\n      if you dare\n    *\n      end of the road\n    *\n      then we run\n    *\n      else -- n\n    *\n      & x\n    *\n      <- y\n  end\nend\n",
  "choice-bare-mark-newline": "scene s\n  *\n  Label\nend\n",
  "choice-header-newline-at-end": "* label k\n",
  "choice-header-at-end-no-break": "* label k",
  "if-then-block": "if x > 0 then\n  Positive.\nend\n",
  "if-then-blank-lines": "if x > 0 then\n  Positive.\n\n  More.\nend\n",
  "do-block": "do\n  Inside the block.\nend\n",
  "interpolation": "The value is {x.name} today.\n",
  "knot": "= start\n  Hello.\n  -> END\n",
  "plain-action": "Just a line of action.\n\nAnother paragraph.\n",

  "struct-scalar-props":
    "define style.panel {\n  position = \"absolute\"\n  font_size = \"3.4cqh\"\n}\n",
  "struct-scalar-dash-value":
    "define style.panel {\n  margin = \"-3px\"\n  aspect_ratio = \"4/3\"\n}\n",
  "struct-object-headers":
    "override style.dialogue {\n  @screen_size(sm):\n    width = \"100%\"\n  > text:\n    color = \"black\"\n}\n",
  "struct-attr-selector-with-equals":
    "define style.shadow {\n  > #image^=raffles_:\n    background_color = \"#E5323E\"\n}\n",
  "struct-bare-markers":
    "replace layout main {\n  portrait:\n    mask shadow_1\n    image\n}\n",
  "struct-array-items":
    "override style.list {\n  items:\n    - \"first\"\n    - \"second\"\n}\n",
  "struct-comment-line":
    "define style.panel {\n  position = \"absolute\"\n  -- background_color = rgba(0,0,0,0.8)\n  font_size = \"3.4cqh\"\n}\n",
  "struct-brace-quoted-selector":
    "define style.panel {\n  (&[data-label=\"a b;{\"]) { color = \"red\" }\n  (&[data-label=\"x\" i], &.on) { color = \"blue\" }\n  (&[data-label='a;b']) { opacity = 0.5 }\n  (&[data-label='space ; { --'], &[data-kind=\"x\"]) = { opacity = 0.25 }\n}\n",
  "struct-brace-quoted-container":
    'define theme.t {\n  ("quoted key") { v = 1 }\n  ("other") = { w = 2 }\n  outer {\n    accents:,\n      v = 1\n  }\n}\n',
  "struct-brace-value-starts-with-comment-mark":
    "define theme.t {\n  g {\n    k = \"--gap\"\n    j = \"// note\"\n  }\n}\n",

  "tag-interpolation": "# pic{amount}{color}.jpg\n",
  "tag-interpolation-midbody": "# a tag {var} more\n",
  "tag-plain-no-interp": "# plain tag no interp\n",
  "tag-multi-with-interp": "# a # b {x}\n",
  "tag-midline-required-whitespace-886": "Text # a {var}\n",

  "struct-dollar-key-828":
    "define theme.t {\n  g:\n    $c = 3\n}\ndefine theme.u {\n  g { $c = 3 }\n}\n",

  "unread-attribute-list-921":
    "Value {g()}.\nfunction g()\n  @[deprecated]\n  local function f()\n    return 1\n  end\n  return f()\nend\n",
  "unread-semicolon-in-call-1258": "function f(t)\n  print(1;)\nend\nAfter.\n",
  "unread-table-type-assignment-1261":
    "function f(t)\n  local x: {\n    bar\n    baz = 1 +\n  } = {}\n  2\nend\nAfter.\n",
  "unread-stray-closers-1290":
    "function f()\n  print(1)\n  )\n  ]\n  }\n  print(1); )\n  return 5\nend\nAfter.\n",
  "unread-export-in-function-1318": "function f()\n  export local a = 1\n  return a\nend\n: {f()}\n",
  "unread-union-instantiation-1376":
    "local function g<T>() end\nfunction f()\n  g<<number | string>>()\n  return 1\nend\nValue {f()}.\n",
  "unread-stray-then-1596": "function f(c)\nthen\nend\nAfter.\n",
  "unread-if-expression-after-comment-1647":
    "function f(c)\n  local x = --[[ c ]] if c then\n    1\n  else 2\n  return x\nend\nValue {f(true)}.\n",
  "non-ascii-names-1266":
    "define theme.t {\n  g:\n    名 = 2\n    tail = 3\n}\nscene 場面\n  Hello.\nend\nfunction f()\n  local x名 = 1\nend\n",
  "token-classes-1906":
    "function f(c)\n  local style, match, queue, continue = 1, 2, 3, 4\n  local y = style + match + queue + continue\n  if match then y = layout end\n  if match == (2)then y = 2 end\n  while y == (0)do y = 1 end\n  repeat\n    repeat y = (y + 1)until true\n  until y > 2\n  local z =\n    if c then 1 else 2\n  do local w = (1)end\n  if c then\n    while c do y = 1 else y = 2 end\n  end\n  return y\nend\n",
  "story-line-rule-trailing-operator-1254":
    "local a = 1 +\nThe first story line.\nscene s\n  local b = \"x\" ..\n  Story.\n  b = true and\n  Story.\nend\n",
  "story-line-rule-if-arms-1658":
    "store ready = true\nstore x = 0\nx = if ready then 1 else\nThe hero waits.\nlocal y = if ready then\n  1 else 2\nlocal z = if ready then 1 else\nender\n",
  "story-line-rule-comments-1200-1207":
    "local --[[c]] r = 1\nlocal --[[c]]q = 1\nlocal a --[[b]]print(1)\nlocal a2: number --[[b]] print(1)\nlocal a3 --[[b\n]]print(1)\nstore s --[[b]]print(1)\nlocal s2 = [[a\nb]]\n",
  "story-line-rule-if-header-1199":
    "store flag = true\nif flag:\n  Went down the true side.\nend\nif\n  flag\nthen\n  Story.\nelseif\n  Story.\nend\n",
  "story-line-rule-brackets":
    "store inventory = {\n  sword = 1,\n}\nlocal x = math.max(1,\n  2)\n& print(1,\n  2)\nlocal t: {\n  a: number\n} = { a = 1 }\nstore f = @[\n  native\n] function() return 5 end\nlocal y = f(g(\n  1\nbranch b\n  After.\nend\n",
  "story-line-rule-type-lines":
    "local v: number?\n| string\nlocal w: number\n& w = 2\nstore second = @[native]\nfunction() return 9 end\n",
  "unread-character-in-open-statement":
    "function f()\n  x = 1 @@ 2\n  y = $5\nend\ndefine X {\n  b = $5\n}\nreplace layout main {\n  button @click={ x = 1 @@ 2 }\n}\n",
  "capture-context-trailing-whitespace-1566":
    "BUNNY:   \nHello there.   \n@ ACE  \n  Hi.  \n(quietly)  \nscene main\n  BUNNY:  \n  Hello.  \n  (beat)  \nend\n",
  "capture-context-doc-param-1566":
    "function f(x)\n  --[[ @param x the value ]]\n  -- @param y other\n  return x\nend\n",
  "capture-context-luau-names-1566":
    "local x: number? = 1\nfunction f(a: string?, b: {number}?): number?\n  scene = a\n  branch += 1\n  return nil\nend\nfunction a.b:c()\nend\n",
};

interface Fixture {
  category: string;
  name: string;
  source: string;
}

function loadCorpus(): Fixture[] {
  const fixtures: Fixture[] = [];
  for (const category of readdirSync(CORPUS_DIR)) {
    const categoryDir = join(CORPUS_DIR, category);
    if (!statSync(categoryDir).isDirectory()) continue;
    for (const file of readdirSync(categoryDir)) {
      if (!file.endsWith(".sd")) continue;
      fixtures.push({
        category,
        name: file.slice(0, -3),
        source: readFileSync(join(categoryDir, file), "utf8"),
      });
    }
  }
  return fixtures;
}

function loadLuauFiles(): Fixture[] {
  return (readdirSync(TESTS_DIR, { recursive: true }) as string[])
    .filter((file) => file.endsWith(".luau"))
    .sort()
    .map((file) => ({
      category: dirname(file).split(sep).join("/"),
      name: file.slice(dirname(file).length + 1, -".luau".length),
      source: readFileSync(join(TESTS_DIR, file), "utf8"),
    }));
}

async function assertEqual(source: string, options: EngineOptions = {}) {
  const result = await compareEnginesFull(source, options);
  expect(
    result.divergences,
    formatDivergences(result.source, result.divergences),
  ).toEqual([]);
}

describe("engine scope-stack equality", () => {
  describe("targeted fixtures", () => {
    test("include every engine-disagreement reproduction by ticket", () => {
      const counts: Record<string, number> = {};
      for (const name of Object.keys(TARGETED)) {
        const ticket = /-(2037|2048|2068|2072)-\d+$/.exec(name)?.[1];
        if (ticket) counts[ticket] = (counts[ticket] ?? 0) + 1;
      }
      expect(counts).toEqual({ "2037": 7, "2048": 24, "2068": 15, "2072": 4 });
    });

    for (const [name, source] of Object.entries(TARGETED)) {
      test(name, async () => {
        await assertEqual(source);
      });
    }
  });

  test("a same-line `&` after a declaration's, reassignment's or `until` condition's value is the statement mark", async () => {
    const statements = [
      "local a = 0 & a = 2",
      "store b = 0 & b = 2",
      "a = 0 & a = 2",
      "local c = 1 + 2 & c = 3",
      "c = -c & c = 1",
      'local f = "a" .. "b" & f = 1',
      "local e = not a & e = 1",
      "local d = if a then 1 else 2 & d = #t",
      "repeat\n    Hi.\n  until a == b & a = 1",
    ];
    const source = `scene s\n${statements.map((statement) => `  ${statement}\n`).join("")}end\n`;
    await assertEqual(source);
    const stacks = await vscodeScopeStacksPerChar(source);
    const marks = [...source.matchAll(/&/g)].map((match) => match.index!);
    expect(marks).toHaveLength(statements.length);
    expect(marks.map((mark) => stacks[mark]!.at(-1))).toEqual(marks.map(() => "keyword.other.statement.explicit.luau.mark.sd"));
  });

  test("new KIND.NAME() scopes the kind and the name alike in both editors", async () => {
    const statements = [
      "local pal = new character.left()",
      "local mood = new character.left():greet()",
      "return new character.left()",
      "local bird = new Bird()",
    ];
    const source = `define character.left { }\n\nfunction f()\n${statements.map((statement) => `  ${statement}\n`).join("")}end\n`;
    await assertEqual(source);
    const stacks = await vscodeScopeStacksPerChar(source);
    const innermost = (needle: string, from: number) => stacks[source.indexOf(needle, from)]!.at(-1);
    const body = source.indexOf("function f()");
    for (const statement of statements.slice(0, 3)) {
      const at = source.indexOf(statement, body);
      expect(innermost("character.", at), statement).toMatch(/^entity\.name\.type\.new\.kind\.luau/);
      expect(innermost("left()", at), statement).toMatch(/^entity\.name\.type\.new\.luau/);
    }
    expect(innermost("Bird", body)).toMatch(/^entity\.name\.type\.new\.luau/);
  });

  describe("snapshot corpus", () => {
    for (const fixture of loadCorpus()) {
      test(`${fixture.category}/${fixture.name}`, async () => {
        await assertEqual(fixture.source);
      });
    }
  });

  describe(".luau files under the .sdm root", () => {
    for (const fixture of loadLuauFiles()) {
      test(`${fixture.category}/${fixture.name}`, async () => {
        await assertEqual(fixture.source, { luauFile: true });
      });
    }
  });
});
