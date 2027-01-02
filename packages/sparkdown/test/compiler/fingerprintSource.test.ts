import { describe, expect, test } from "vitest";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { normalizeSource } from "../../src/compiler/syntax/fingerprintSource";

const kindsOf = (scope: "comment" | "string"): string[] =>
  createSparkdownParser()
    .grammar.nodes.filter((node) => {
      const name = node.props["name"];
      const scopes = typeof name === "string" ? name.split(" ") : [];
      const tag = scopes.some((s) => s.startsWith("entity.tag."));
      return scope === "string"
        ? tag || Boolean(scopes[0]?.startsWith("string."))
        : !tag && Boolean(scopes[0]?.startsWith("comment."));
    })
    .map((node) => node.typeId);

const UNREAD = [
  "SparkdownExplicitTag",
  "SparkdownExplicitTag_c2",
  "SparkdownExplicitTags",
];

const COMMENTS: [string, string][] = [
  ["& x = 1 -- a note", "& x = 1"],
  ["& y = --[[ a block ]] 2", "& y = 2"],
  ["& z = 3 --- a doc note", "& z = 3"],
  ["// a whole line\nHello there.", "Hello there."],
  ["Hello there. // a note", "Hello there."],
  ["Hello *there*. // a note", "Hello *there*."],
  ["/* a block\n  of notes */\nHello there.", "Hello there."],
  ["Hello /* a note */ there.", "Hello there."],
  ["Hello /*a note*/ there.", "Hello there."],
  ["x .. queue|-> a -- a note|b .. z", "x .. queue|-> a|b .. z"],
  ["x .. queue|-> a // a note|b .. z", "x .. queue|-> a|b .. z"],
  ["x .. queue|-> a /* a note */|b .. z", "x .. queue|-> a|b .. z"],
  [
    "replace layout main {\n  if ok then -- a note\n  end\n}",
    "replace layout main {\n  if ok then\n  end\n}",
  ],
  [
    'override style.card {\n  color = "red" -- a note\n}',
    'override style.card {\n  color = "red"\n}',
  ],
  [
    'override style.card {\n  (&[data-label="x"]) {\n    color = "red" -- a note\n  }\n}',
    'override style.card {\n  (&[data-label="x"]) {\n    color = "red"\n  }\n}',
  ],
  [
    "replace layout main {\n  row {\n    -- a line comment\n    text\n  }\n}",
    "replace layout main {\n  row {\n    text\n  }\n}",
  ],
  ["#!/usr/bin/env luau\n& x = 1", "#!/usr/bin/env other\n& x = 1"],
  ["& local x = 1 --[[c]] print(x)", "& local x = 1 print(x)"],
  ["& local x = foo --[[a\n]] print(1)", "& local x = foo print(1)"],
  ["& local x = 1 --[[a\n]]print(x)", "& local x = 1 --[[b\n]]print(x)"],
  ["& local x: number --[[c]] = 1", "& local x: number = 1"],
  [
    "function f(): number --[[a\n  b]]print(1)\nend",
    "function f(): number print(1)\nend",
  ],
];

const STRINGS: [string, string][] = [
  ['& s = "a  b"', '& s = "a b"'],
  ['layout a {\n  b = "x  y"\n}', 'layout a {\n  b = "x y"\n}'],
  [
    'override style.card {\n  margin = "4px  8px"\n}',
    'override style.card {\n  margin = "4px 8px"\n}',
  ],
  [
    'override style.card {\n  image = "url(a.png  ?v=2)"\n}',
    'override style.card {\n  image = "url(a.png ?v=2)"\n}',
  ],
  [
    'override style.card {\n  ("a  b") {\n  }\n}',
    'override style.card {\n  ("a b") {\n  }\n}',
  ],
  [
    'override style.card {\n  (@is("a  b")) {\n  }\n}',
    'override style.card {\n  (@is("a b")) {\n  }\n}',
  ],
  [
    'override style.card {\n  (#image="a  b") {\n  }\n}',
    'override style.card {\n  (#image="a b") {\n  }\n}',
  ],
  [
    'override style.card {\n  (@click="a  b") {\n  }\n}',
    'override style.card {\n  (@click="a b") {\n  }\n}',
  ],
  [
    'override style.card {\n  (@is(@click="a  b")) {\n  }\n}',
    'override style.card {\n  (@is(@click="a b")) {\n  }\n}',
  ],
  ["& s = 'a  b'", "& s = 'a b'"],
  ["& s = @`a  b`", "& s = @`a b`"],
  ["& s = [[a  b]]", "& s = [[a b]]"],
  ["& s = `a {x}  b`", "& s = `a {x} b`"],
  ["& s = @/a  b/", "& s = @/a b/"],
  ["Spaced  words.", "Spaced words."],
  ["HERO: Hi  there.", "HERO: Hi there."],
  ["HERO:\n  Hello  there.", "HERO:\n  Hello there."],
  ["* Choice  one", "* Choice one"],
  ["* [Choice  one] two", "* [Choice one] two"],
  ["# tag  one", "# tag one"],
  ["Line #tag  x", "Line #tag x"],
  ["Line <wait=a  b> on.", "Line <wait=a b> on."],
  [
    "A .. queue|red # red  x|white .. sequence.",
    "A .. queue|red # red x|white .. sequence.",
  ],
  ["^: A  title", "^: A title"],
  ["^:\n  A  title", "^:\n  A title"],
  ["$: A  heading", "$: A heading"],
  ["$:\n  A  heading", "$:\n  A heading"],
  ["%: CUT  TO", "%: CUT TO"],
  ["%:\n  CUT  TO", "%:\n  CUT TO"],
  ["@ note: A  write", "@ note: A write"],
  ["@ note:\n  A  write", "@ note:\n  A write"],
  ['run "other  one.sd"', 'run "other one.sd"'],
  ["run other  one", "run other one"],
  ["---\ntitle: A  B\n---", "---\ntitle: A B\n---"],
  [
    'override style.card {\n  color = "#ff0000"\n}',
    'override style.card {\n  color = "#ff0001"\n}',
  ],
  [
    "override style.card {\n  (@media (min-width: sm)) {\n  }\n}",
    "override style.card {\n  (@media (min-width: md)) {\n  }\n}",
  ],
  [
    'override style.card {\n  color = "rgb(1, 2,  3)"\n}',
    'override style.card {\n  color = "rgb(1, 2, 3)"\n}',
  ],
  [
    'override style.card {\n  color = "hsl(1, 2%,  3%)"\n}',
    'override style.card {\n  color = "hsl(1, 2%, 3%)"\n}',
  ],
  [
    'override style.card {\n  name = "a  b"\n}',
    'override style.card {\n  name = "a b"\n}',
  ],
  [
    'override style.card {\n  quip = "a {x}  b"\n}',
    'override style.card {\n  quip = "a {x} b"\n}',
  ],
  [
    'override style.card {\n  ["quoted  key"] = 1\n}',
    'override style.card {\n  ["quoted key"] = 1\n}',
  ],
  [
    'override style.card {\n  font = "serif  sans"\n}',
    'override style.card {\n  font = "serif sans"\n}',
  ],
  [
    'override style.card {\n  shadow = "calc(a  b)"\n}',
    'override style.card {\n  shadow = "calc(a b)"\n}',
  ],
  [
    'override style.card {\n  label = "some  words" -- note\n}',
    'override style.card {\n  label = "some words" -- note\n}',
  ],
  [
    "override style.card {\n  (> #image^=raffles_a) {\n  }\n}",
    "override style.card {\n  (> #image^=raffles_b) {\n  }\n}",
  ],
  [
    'override style.card {\n  (&[data-label="x  y"]) {\n  }\n}',
    'override style.card {\n  (&[data-label="x y"]) {\n  }\n}',
  ],
  [
    'replace layout main {\n  button primary "Use  it" @click=x\n}',
    'replace layout main {\n  button primary "Use it" @click=x\n}',
  ],
  [
    'replace layout main {\n  text "a {x}  b" #class=big\n}',
    'replace layout main {\n  text "a {x} b" #class=big\n}',
  ],
  [
    "replace layout main {\n  text 'a  b'\n}",
    "replace layout main {\n  text 'a b'\n}",
  ],
  [
    'replace layout main {\n  text "<color=a  b>Hi</color>"\n}',
    'replace layout main {\n  text "<color=a b>Hi</color>"\n}',
  ],
  [
    'replace layout main {\n  text "<shout=a  b>Hi</shout>"\n}',
    'replace layout main {\n  text "<shout=a b>Hi</shout>"\n}',
  ],
  [
    'replace layout main {\n  text #width="1  2"\n}',
    'replace layout main {\n  text #width="1 2"\n}',
  ],
  [
    'replace layout main {\n  if ok then\n    text "a  b"\n  end\n}',
    'replace layout main {\n  if ok then\n    text "a b"\n  end\n}',
  ],
  [
    "define character.x {\n  (a  b) = 1\n}",
    "define character.x {\n  (a b) = 1\n}",
  ],
  [
    "override style.card {\n  background_image = 'url(\"data:a  b\")'\n}",
    "override style.card {\n  background_image = 'url(\"data:a b\")'\n}",
  ],
];

const SAME_SPACING: [string, string][] = [
  ["& x  =  1 +   2", "& x=1+2"],
  ["HERO:\n  (softly)\n  Hi.", "HERO:\n      (softly)\n    Hi."],
  ["Hello there.   ", "Hello there."],
  ['& s = "a {x  +  1} b"', '& s = "a {x+1} b"'],
  ["& y = 1 - -2", "& y = 1 -  -2 -- a note"],
];

const OTHER_SPACING: [string, string][] = [
  ["Hello ((sfx)) there.", "Hello((sfx))there."],
  ["& y = 1 - -2", "& y = 1 - 2"],
  ["& local x = 1", "& localx = 1"],
];

const read = (script: string, kinds: ReadonlySet<string>): Set<string> => {
  const found = new Set<string>();
  createSparkdownParser()
    .parse(script)
    .iterate({
      enter: (node) => {
        if (kinds.has(node.name)) {
          found.add(node.name);
        }
      },
    });
  return found;
};

describe("the text a fingerprint hashes", () => {
  test("has a sample for every comment and string kind the grammar defines", () => {
    const comments = new Set(kindsOf("comment"));
    const strings = new Set(kindsOf("string"));
    const sampled = new Set([
      ...COMMENTS.flatMap(([script]) => [...read(script, comments)]),
      ...STRINGS.flatMap(([script]) => [...read(script, strings)]),
    ]);
    const unsampled = [...comments, ...strings]
      .filter((kind) => !sampled.has(kind))
      .sort();
    expect(unsampled).toEqual(UNREAD);
  });

  test.each(COMMENTS)("leaves out the comment of %j", (script, without) => {
    expect(normalizeSource(script)).toBe(normalizeSource(without));
  });

  test.each(STRINGS)(
    "keeps the string of %j as written",
    (script, respaced) => {
      expect(normalizeSource(script)).not.toBe(normalizeSource(respaced));
    },
  );

  test.each(SAME_SPACING)(
    "leaves out the spacing of %j",
    (script, respaced) => {
      expect(normalizeSource(script)).toBe(normalizeSource(respaced));
    },
  );

  test.each(OTHER_SPACING)("keeps the spacing of %j", (script, respaced) => {
    expect(normalizeSource(script)).not.toBe(normalizeSource(respaced));
  });
});
