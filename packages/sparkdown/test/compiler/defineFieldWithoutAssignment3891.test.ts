import { describe, expect, test } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { testCompiler } from "../engineUnderTest";
import { expectIncrementalEqualsCold } from "./defineReadings";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";
const STORY = "scene start\n  Hi.\nend\n";
const COLON = "Expected '=' when parsing field, got ':'";

const missing = (key: string) => `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`.`;

const missingInBlock = (key: string) =>
  `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`, or put \`,\` between two list entries.`;

const split = (key: string, opener: "=" | "{") =>
  `Nothing is set here, because the \`${opener}\` is on a later line. Write \`${key} ${opener === "=" ? "= …" : "{ … }"}\` with the \`${opener}\` on the line of its key.`;

function compile(define: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: define + STORY, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  const lines = define.split("\n");
  return {
    context: (program.context ?? {}) as Record<string, Record<string, Record<string, unknown>>>,
    reports: (program.diagnostics?.[URI] ?? []).map((diagnostic) => {
      const { range: { start, end }, severity } = diagnostic;
      const at = lines[start.line]?.slice(start.character, start.line === end.line ? end.character : undefined);
      const level = severity === DiagnosticSeverity.Error ? "error" : "warning";
      return [start.line, level, at, reportText(diagnostic)];
    }),
  };
}

const written = (value: Record<string, unknown> | undefined) =>
  Object.fromEntries(Object.entries(value ?? {}).filter(([key]) => !key.startsWith("$")));

const GADGET = "define gadget {\n  ...\n}\n";

describe("a config define's line without its `=` is reported on its own line (I-3891)", () => {
  const LINES: [line: string, at: string, message: string][] = [
    ['background_color "red"', 'background_color "red"', missing("background_color")],
    ["background_color 'red' -- note", "background_color 'red'", missing("background_color")],
    ["color: red", ":", COLON],
    ["color: rgb(255, 0, 0)", ":", COLON],
    ["opacity 0.5", "opacity 0.5", missing("opacity")],
    ["blend fade", "blend fade", missing("blend")],
    ["transition opacity ease", "transition opacity ease", missing("transition")],
    ["transition layout ease", "transition layout ease", missing("transition")],
    ['font "Arial" serif', 'font "Arial" serif', missing("font")],
  ];

  test.each(LINES)("%s at the root", (line, at, message) => {
    const { context, reports } = compile(`define style.mine {\n  before = 1\n  ${line}\n  after = 2\n}\n`);
    expect(reports).toEqual([[2, "error", at, message]]);
    expect(written(context["style"]?.["mine"])).toEqual({ before: "1", after: "2" });
  });

  test("two of them on one line are each reported", () => {
    const { context, reports } = compile('define style.mine { color "red", opacity = 1; blend: fade }\n');
    expect(reports).toEqual([
      [0, "error", 'color "red"', missing("color")],
      [0, "error", ":", COLON],
    ]);
    expect(written(context["style"]?.["mine"])).toEqual({ opacity: "1" });
  });

  test.each(["animation", "texteffect"])("a %s whose keyframes open on the next line has no other report", (kind) => {
    const { reports } = compile(
      `define ${kind}.mine {\n  timing { duration = 1 }\n  keyframes\n  {\n    (from) { opacity = 0 }\n    (to) { opacity = 1 }\n  }\n}\n`,
    );
    expect(reports).toEqual([[2, "error", "keyframes", split("keyframes", "{")]]);
  });

  test("adding and removing one matches a cold compile", () => {
    expectIncrementalEqualsCold(`define style.mine {\n  before = 1\n  blend fade\n  (> text) { color: red }\n}\n${STORY}`);
  });
});

describe("a line without its `=` in a block of a config define keeps the block's other fields (I-1832)", () => {
  test.each([
    ["color: red", ":", COLON],
    ["color: rgb(255, 0, 0)", ":", COLON],
    ["color: var(__accent)", ":", COLON],
    ['color "red"', 'color "red"', missingInBlock("color")],
    ["color red", "color red", missingInBlock("color")],
    ['font "Arial" serif', 'font "Arial" serif', missingInBlock("font")],
    ["opacity 0.5", "opacity 0.5", missing("opacity")],
    ["color\n    = 1", "color", split("color", "=")],
    ["hover\n    { lit = 1 }", "hover", split("hover", "{")],
    ["(> icon)\n    { lit = 1 }", "(> icon)", split("(> icon)", "{")],
  ])("%j", (line, at, message) => {
    const { context, reports } = compile(`define style.mine {\n  (> text) {\n    before = 1\n    ${line}\n    after = 2\n  }\n}\n`);
    expect(reports).toEqual([[3, "error", at, message]]);
    expect(context["style"]?.["mine"]?.["> text"]).toEqual({ before: "1", after: "2" });
  });

  test.each([
    "background-color: red",
    'background-color "red"',
    "background-color red",
    "opacity .5",
    "color == red",
    "color(1)",
    "color.x = 1",
  ])("a line read as something else is reported and leaves the other fields alone: %s", (line) => {
    const { context, reports } = compile(`define style.mine {\n  (> text) {\n    before = 1\n    ${line}\n    after = 2\n  }\n}\n`);
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.filter(([at]) => at === 3).length).toBeGreaterThan(0);
    expect(reports.filter(([, , , message]) => String(message).includes("is ignored here"))).toEqual([]);
    expect(context["style"]?.["mine"]?.["> text"]).toEqual({ before: "1", after: "2" });
  });

  test("a comment that spans lines ends the line, as a line break does", () => {
    const list = compile('define morph.blink {\n  method = "bend"\n  when {\n    "a.b" --[[ c\n    ]] "c.d"\n  }\n}\n');
    expect(list.context["morph"]?.["blink"]?.["when"]).toEqual(["a.b", "c.d"]);
    const names = compile("define style.mine {\n  names {\n    upper --[[ c\n    ]] lower\n  }\n}\n");
    expect(names.reports.map(([, , at, message]) => [at, message])).toEqual(
      expect.arrayContaining([
        ["upper", coded("unresolved-variable", { name: "upper" })],
        ["lower", coded("unresolved-variable", { name: "lower" })],
      ]),
    );
    expect(names.reports.map(([, , , message]) => message)).not.toContain(missingInBlock("upper"));
    const { reports } = compile("define style.mine {\n  blend fade --[[ c\n  ]] opacity 0.5\n  size: 1em --[[ c\n  ]] color: red\n}\n");
    expect(reports.filter(([, , , message]) => message !== "Malformed number")).toEqual([
      [1, "error", "blend fade", missing("blend")],
      [2, "error", "opacity 0.5", missing("opacity")],
      [4, "error", ":", COLON],
      [3, "error", ":", COLON],
    ]);
  });

  test("a list keeps its other entries beside one that cannot be read", () => {
    const { context } = compile('define style.mine {\n  names { "a", f(1), "b" }\n}\n');
    expect(context["style"]?.["mine"]?.["names"]).toEqual(["a", "b"]);
  });

  test("the ticket's one-line block", () => {
    const { reports } = compile("override style.button {\n  (> text) { color: red }\n}\n");
    expect(reports).toEqual([[1, "error", ":", COLON]]);
  });

  test("two list entries with no `,` between them are not read as a field", () => {
    const { reports } = compile('define animation.fade {\n  keyframes {\n    { opacity = 0 }\n    { opacity = 1 } { opacity = 0 }\n  }\n}\n');
    expect(reports.map(([line, , , message]) => [line, message])).toEqual([
      [3, "Put `,` or `;` between fields written on the same line."],
    ]);
  });
});

describe("a morph line without its `=` is the only report of the morph (I-1867)", () => {
  const KEYFRAMES = [
    "keyframes {",
    '  (from) { eyes { state = "open" } }',
    '  (50%) { eyes { state = "closed" } }',
    '  (to) { eyes { state = "open" } }',
    "}",
  ];
  const morph = (...body: string[]) => `define morph.blink {\n${body.map((line) => `  ${line}\n`).join("")}}\n`;

  test("the finished morph reports nothing", () => {
    expect(compile(morph('method = "bend"', 'blend = "fade"', ...KEYFRAMES)).reports).toEqual([]);
  });

  test.each([
    ['blend "fade"', "blend"],
    ["blend fade", "blend"],
    ["depth rest", "depth"],
  ])("%s", (line, key) => {
    const { context, reports } = compile(morph('method = "bend"', line, ...KEYFRAMES));
    expect(reports).toEqual([[2, "error", line, missing(key)]]);
    expect(context["morph"]?.["blink"]).toMatchObject({ method: "bend", keyframes: [{ offset: 0 }, { offset: 0.5 }, { offset: 1 }] });
  });

  test("spread -1px is reported on its own line", () => {
    const { reports } = compile(morph('method = "bend"', "spread -1px", ...KEYFRAMES));
    expect(reports).toContainEqual([2, "error", "spread -1px", missing("spread")]);
    expect(reports.map(([line]) => line)).toEqual(reports.map(() => 2));
  });

  test.each([
    ['method "bend"', 'method "bend"', missing("method")],
    ['method\n    = "bend"', "method", split("method", "=")],
  ])("a required field is not also reported as absent: %j", (line, at, message) => {
    expect(compile(morph(line, ...KEYFRAMES)).reports).toEqual([[1, "error", at, message]]);
  });

  test("keyframes whose `{` is on the next line are not also reported as absent", () => {
    const { reports } = compile(morph('method = "bend"', "keyframes", ...KEYFRAMES.map((line) => (line === "keyframes {" ? "{" : line))));
    expect(reports).toEqual([[2, "error", "keyframes", split("keyframes", "{")]]);
  });

  test.each([
    ['paints {\n    { targets { "lash" }; state "eyes.closed"; fill = "#c9c9c9" }\n  }', 'state "eyes.closed"', missingInBlock("state")],
    ['paints {\n    { targets { "lash" }; state = "eyes.closed"; opacity 0 }\n  }', "opacity 0", missing("opacity")],
    ['paints {\n    { targets { "lash" }; state = "eyes.closed"; opacity: rgb(1) }\n  }', ":", COLON],
    ["rest {\n    eyes { state open }\n  }", "state open", missingInBlock("state")],
    ['timing {\n    trigger speech; sync = "beep"\n  }', "trigger speech", missingInBlock("trigger")],
  ])("no rule that needs the unread field is reported: %j", (member, at, message) => {
    expect(compile(morph('method = "bend"', member, ...KEYFRAMES)).reports).toEqual([[3, "error", at, message]]);
  });

  test("a keyframe position whose `{` is on the next line is the only report", () => {
    const { reports } = compile(
      morph(
        'method = "bend"',
        'depth = "eyes.open"',
        "keyframes {",
        "  (from)",
        '  { eyes { state = "open" } }',
        '  (to) { eyes { state = "closed" } }',
        "}",
      ),
    );
    expect(reports).toEqual([[4, "error", "(from)", split("(from)", "{")]]);
  });

  test("a morph built on one with an unread field does not report the field either", () => {
    const base = morph("method bend", ...KEYFRAMES);
    const { reports } = compile(`${base}define morph.wink as blink {\n  blend = "morph"\n}\n`);
    expect(reports).toEqual([[1, "error", "method bend", missing("method")]]);
  });

  test("two labels with no `,` between them are told to put one there, and the list is not also reported as empty", () => {
    const { reports } = compile(
      morph('method = "bend"', ...KEYFRAMES, "clips {", '  { between { upper lower }; targets { "eyeball" } }', "}"),
    );
    expect(reports).toEqual([
      [8, "error", "upper lower", "Nothing is set here, because `upper` has neither an `=` nor a `{ … }` after it. If these are two list entries, put `,` between them."],
    ]);
  });

  test("a pose without its `=` is not also reported as an empty container", () => {
    const { reports } = compile(
      morph('method = "bend"', "keyframes {", "  (from) { eyes { state closed } }", '  (to) { eyes { state = "open" } }', "}"),
    );
    expect(reports).toEqual([[3, "error", "state closed", missingInBlock("state")]]);
  });
});

describe("a plain define's `name \"text\"` line is reported as a missing `=` (I-3891)", () => {
  test("the ticket's form", () => {
    const { reports } = compile('define character.x { name "Red" }\n');
    expect(reports).toEqual([[0, "warning", 'name "Red"', missing("name")]]);
  });

  test("a field after it on its line keeps its value", () => {
    const { context, reports } = compile(`${GADGET}define gadget.lamp {\n  name "Red"; after = 2\n}\n`);
    expect(reports).toEqual([[4, "warning", 'name "Red"', missing("name")]]);
    expect(written(context["gadget"]?.["lamp"])).toEqual({ after: 2 });
  });

  test("before a comment that spans lines", () => {
    const { reports } = compile(`${GADGET}define gadget.lamp {\n  name "Red" --[[ c\n  ]] after = 2\n  label "Blue" --[[ c\n  ]] other\n}\n`);
    expect(reports.filter(([at]) => at === 4 || at === 6)).toEqual([
      [4, "warning", 'name "Red"', missing("name")],
      [6, "warning", 'label "Blue"', missing("label")],
    ]);
  });

  test("in a function, beside a field that reads a local", () => {
    const { reports } = compile(
      `${GADGET}function _outer(v)\n  define gadget.lamp {\n    name "Red"\n    hover\n    { lit = v }\n    color\n    = v\n    after = v\n  }\n  return gadget.lamp.after\nend\n`,
    );
    expect(reports).toEqual([
      [5, "warning", 'name "Red"', missing("name")],
      [6, "warning", "hover", split("hover", "{")],
      [8, "error", "color", split("color", "=")],
    ]);
  });

  test("a call written with parentheses is still read as a statement", () => {
    const { reports } = compile(`${GADGET}define gadget.lamp {\n  print(1)\n}\n`);
    expect(reports).toEqual([[4, "warning", "print(1)", "Expected a field here: `key = value`, `key { … }` or `(key) { … }`."]]);
  });
});

describe("a define member whose `{` or `=` is on a later line is reported on its key (I-3940)", () => {
  const FORMS: [member: string, at: string, opener: "=" | "{"][] = [
    ["hover\n  { lit = true }", "hover", "{"],
    ["color\n  = 1", "color", "="],
    ["hover --[[ c\n  d ]] { lit = true }", "hover", "{"],
    ["color --[[ c\n  d ]] = 1", "color", "="],
    ["hover -- c\n\n  {\n    lit = true\n    inner { x = 1 }\n  }", "hover", "{"],
    ['["a b"]\n  = 1', '["a b"]', "="],
    ["(> text)\n  { lit = true }", "(> text)", "{"],
    ["declare hp\n  = 1", "declare hp", "="],
  ];

  test.each(FORMS)("plain define: %j", (member, at, opener) => {
    const { context, reports } = compile(`${GADGET}define gadget.lamp {\n  before = 1\n  ${member}\n  after = 2\n}\n`);
    expect(reports).toEqual([[5, expect.any(String), at, split(at, opener)]]);
    expect(written(context["gadget"]?.["lamp"])).toEqual({ before: 1, after: 2 });
  });

  test.each(FORMS)("config define: %j", (member, at, opener) => {
    const { context, reports } = compile(`define style.lamp {\n  before = 1\n  ${member}\n  after = 2\n}\n`);
    expect(reports).toEqual([[2, "error", at, split(at, opener)]]);
    expect(written(context["style"]?.["lamp"])).toEqual({ before: "1", after: "2" });
  });

  test("a stored field of a plain define", () => {
    const { reports } = compile(`${GADGET}define gadget.lamp {\n  store hp\n  = 1\n}\n`);
    expect(reports).toEqual([[4, "error", "store hp", split("store hp", "=")]]);
  });

  test("the key and its `=` on one line, with a comment between, is a field", () => {
    const { context, reports } = compile(`${GADGET}define gadget.lamp {\n  color --[[ c ]] = 1\n}\n`);
    expect(reports).toEqual([]);
    expect(written(context["gadget"]?.["lamp"])).toEqual({ color: 1 });
  });

  test("a value on the line after its `=` is a field", () => {
    const { context, reports } = compile(`${GADGET}define gadget.lamp {\n  color =\n    1\n}\n`);
    expect(reports).toEqual([]);
    expect(written(context["gadget"]?.["lamp"])).toEqual({ color: 1 });
  });

  test("in a plain block, a `=` on a later line is reported, and a name above a `{` is a list entry", () => {
    const { context, reports } = compile(
      `${GADGET}define gadget.lamp {\n  sub {\n    color\n    = 1\n    after = 2\n  }\n  list {\n    "a"\n    { b = 1 }\n  }\n}\n`,
    );
    expect(reports).toEqual([[5, "error", "color", split("color", "=")]]);
    expect(context["gadget"]?.["lamp"]).toMatchObject({ sub: { after: 2 }, list: ["a", { b: 1 }] });
  });

  test("adding and removing one matches a cold compile", () => {
    expectIncrementalEqualsCold(`${GADGET}define gadget.lamp {\n  color\n  = 1\n  hover\n  { lit = 2 }\n}\n${STORY}`);
  });
});
