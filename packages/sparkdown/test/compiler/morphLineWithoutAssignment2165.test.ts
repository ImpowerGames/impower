import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { expectIncrementalEqualsCold } from "./defineReadings";

const URI = "inmemory:///main.sd";

const FACE =
  '<svg xmlns="http://www.w3.org/2000/svg"><g data-name="lids eyes.open default" id="open"/><g data-name="lids eyes.closed" id="closed"/></svg>';

function reportsOf(define: string, images: object[] = []): [line: number, at: string, message: string][] {
  const compiler = testCompiler();
  const script = { uri: URI, type: "script", name: "main", ext: "sd", text: `${define}scene start\n  Hi.\nend\n`, version: 1, languageId: "sparkdown" };
  compiler.configure({ files: [script, ...images] } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program;
  const lines = define.split("\n");
  return (program.diagnostics?.[URI] ?? [])
    .map(({ message, range: { start, end } }): [number, string, string] => {
      const text = message as string | { value: string };
      return [
        start.line,
        lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
        typeof text === "string" ? text : text.value,
      ];
    })
    .sort((a, b) => a[0] - b[0]);
}

const KEYFRAMES = [
  "keyframes {",
  '  (from) { eyes { state = "open" } }',
  '  (to) { eyes { state = "closed" } }',
  "}",
];

const morph = (header: string, ...body: string[]) => `define morph.${header} {\n${body.map((line) => `  ${line}\n`).join("")}}\n`;

const missing = (key: string) => `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`.`;
const missingInBlock = (key: string) =>
  `Nothing is set here, because the \`=\` after \`${key}\` is missing. Write \`${key} = …\`, or put \`,\` between two list entries.`;

const NEEDS_TWO = "A morph needs at least two keyframes to move between.";
const PLAIN_DELAY = "Timing values are numbers of seconds.";
const EASING = "`easing` is a timing function, such as `\"ease-out\"` or `\"steps(3)\"`.";

describe("a morph line without its `=` is reported on its own line (I-2165)", () => {
  test.each([
    ["duration 0.25", missing("duration")],
    ['duration "1s"', missingInBlock("duration")],
    ["easing linear", missingInBlock("easing")],
    ["trigger speech", missingInBlock("trigger")],
  ])("%s in `timing`, beside two invalid values", (line, message) => {
    const other = line.startsWith("easing") ? "frame_rate = 0" : "easing = 5";
    const reports = reportsOf(morph("blink", 'method = "bend"', "timing {", `  ${line}`, '  delay = "soon"', `  ${other}`, "}", ...KEYFRAMES));
    expect(reports).toEqual([
      [3, line, message],
      [4, '"soon"', PLAIN_DELAY],
      [5, other.split(" = ")[1], other === "easing = 5" ? EASING : expect.stringContaining("`frame_rate` is a number")],
    ]);
  });

  test("a label's field in `layers`, beside an invalid one", () => {
    const layers = (...fields: string[]) => reportsOf(morph("blink", 'method = "bend"', "layers {", `  mouth { ${fields.join("; ")} }`, "}", ...KEYFRAMES));
    expect(layers("fallback fade")).toEqual([[3, "fallback fade", missingInBlock("fallback")]]);
    expect(layers("fallback fade", 'blend = "melt"')).toEqual([
      [3, "fallback fade", missingInBlock("fallback")],
      [3, '"melt"', expect.stringContaining("is not a `blend`")],
    ]);
  });

  test("a state or a property in a keyframe, beside an invalid value", () => {
    const keyframes = (from: string) =>
      reportsOf(morph("blink", 'method = "bend"', "keyframes {", `  (from) { eyes { ${from} } }`, '  (to) { eyes { state = "closed" } }', "}"));
    expect(keyframes("state open")).toEqual([[3, "state open", missingInBlock("state")]]);
    expect(keyframes("state open; opacity = true")).toEqual([
      [3, "state open", missingInBlock("state")],
      [3, "true", expect.any(String)],
    ]);
    expect(keyframes('state = "open"; rim 1; opacity = true')).toEqual([
      [3, "rim 1", "Nothing is set here, because `rim` has neither an `=` nor a `{ … }` after it."],
      [3, "true", expect.any(String)],
    ]);
  });
});

describe("the other mistakes of a morph with such a line are still reported (I-2165)", () => {
  const blink = (...body: string[]) => reportsOf(morph("blink", ...body)).slice(1);

  test("in the root and in other blocks", () => {
    expect(
      reportsOf(morph("blink", 'method = "bent"', 'blend "fade"', "bogus = 1", "timing { duration = 0 }", "rest { mouth { } }", ...KEYFRAMES)),
    ).toEqual([
      [1, '"bent"', expect.stringContaining("is not a `method`")],
      [2, 'blend "fade"', missing("blend")],
      [3, "bogus", "Unknown morph field `bogus`."],
      [4, "0", "`duration` must be greater than 0."],
      [5, "mouth { }", expect.stringContaining("needs a `state`")],
    ]);
  });

  test("an absent field that no line names", () => {
    expect(reportsOf(morph("blink", "timing { duration 1 }", ...KEYFRAMES))).toEqual([
      [0, "blink", expect.stringContaining("`method` is required")],
      [1, "duration 1", missing("duration")],
    ]);
  });

  test("too few keyframes, though one of them holds the line", () => {
    expect(blink('method = "bend"', "keyframes {", "  (from) { eyes { state open } }", "}")).toEqual([[3, "state open", missingInBlock("state")]]);
    expect(reportsOf(morph("blink", 'method = "bend"', "keyframes {", "  (from) { eyes { state open } }", "}"))[0]).toEqual([2, "keyframes", NEEDS_TWO]);
  });

  test("an `eyes { }` that holds nothing", () => {
    expect(
      reportsOf(morph("blink", 'method = "bend"', "timing { duration 1 }", "keyframes {", "  (from) { eyes { } }", '  (to) { mouth { translate = "0 8px" } }', "}")),
    ).toEqual([
      [2, "duration 1", missing("duration")],
      [4, "eyes { }", expect.stringContaining("poses nothing")],
    ]);
  });

  test("a morph with a parent, whose parent holds the line", () => {
    const parent = morph("blink", "method bend", ...KEYFRAMES);
    expect(reportsOf(`${parent}${morph("wink as blink", "timing { delay = -1 }")}`)).toEqual([
      [1, "method bend", missing("method")],
      [8, "-1", "`delay` must not be negative."],
    ]);
  });
});

describe("no report follows from the line alone (I-2165)", () => {
  const PARENT = morph("blink", 'method = "bend"', 'depth = "eyes.closed"', "timing { iteration_delay_min = 1; iteration_delay_max = 2 }", ...KEYFRAMES);

  test("the parent alone reports nothing", () => {
    expect(reportsOf(PARENT)).toEqual([]);
  });

  test.each([
    ["timing { iteration_delay_min 3 }", "iteration_delay_min 3"],
    ["timing { iteration_delay_min 3; iteration_delay_max = 2.5 }", "iteration_delay_min 3"],
    ['timing { trigger speech; sync = "beep" }', "trigger speech"],
    ["replay { chance 0.5 }", "chance 0.5"],
    ["replay { { chance 0.5; delay_min = 1; delay_max = 2 } }", "chance 0.5"],
    ['replay { chance = 0.5; from = "50%"; to 1 }', "to 1"],
    ["replay { chance = 0.5; delay_min = 1; delay_max 2 }", "delay_max 2"],
    ['depth "eyes.open"', 'depth "eyes.open"'],
    ['keyframes { (from) { eyes { state wide } }; (to) { eyes { state = "shut" } } }', "state wide"],
    ['keyframes { { offset 0; eyes { state = "closed" } }; { offset = 1; eyes { state = "open" } } }', "offset 0"],
    ['rest { mouth { state open } }; keyframes { (from) { eyes { state = "closed" } }; (to) { mouth { state shut }; eyes { state = "open" } } }', "state open", "state shut"],
    ['layers { lash { partner "a" } }', 'partner "a"'],
    ['layers { lash { blend "morph" } }', 'blend "morph"'],
    ['when "mask.on"', 'when "mask.on"'],
    ["default true; timing { trigger speech }", "default true", "trigger speech"],
    ["default = true; timing { trigger speech }", "trigger speech"],
    ['clips { { between "a"; targets { "b" } } }', 'between "a"'],
    ['paints { { targets "a"; state = "eyes.closed"; fill = "red" } }', 'targets "a"'],
  ])("%s", (body, ...at) => {
    expect(reportsOf(`${PARENT}${morph("wink as blink", body)}`).map(([line, text]) => [line, text])).toEqual(at.map((text) => [10, text]));
  });

  test.each([
    'when { "a.b" "c.d" }',
    'unless { "a.b" "c.d" }',
    'replay { { "a.b" "c.d" } }',
    'keyframes { { "a.b" "c.d" }; { eyes { state = "open" } } }',
    'clips { { "a.b" "c.d" } }',
    'paints { { "a.b" "c.d" } }',
  ])("list entries with no `,` between them: %s", (line) => {
    const keyframes = line.startsWith("keyframes") ? [] : KEYFRAMES;
    expect(reportsOf(morph("blink", 'method = "bend"', line, ...keyframes)).map(([, , message]) => message)).toEqual([
      expect.stringContaining("Expected the end of the expression"),
      "Put `,` or `;` between fields written on the same line.",
    ]);
  });

  test("a child that sets the field its parent leaves unset is checked against its own value", () => {
    const parent = morph("blink", "method bend", 'blend = "morph"', "timing { iteration_delay_min 1 }", ...KEYFRAMES);
    expect(reportsOf(`${parent}${morph("wink as blink", 'method = "bend"', "timing { iteration_delay_min = 3; iteration_delay_max = 2 }")}`)).toEqual([
      [1, "method bend", missing("method")],
      [3, "iteration_delay_min 1", missing("iteration_delay_min")],
      [11, "iteration_delay_max", "`iteration_delay_max` (2) must be at least `iteration_delay_min` (3)."],
    ]);
  });

  test.each([
    ["the defaults of every morph", `override morph {\n  method bend\n}\n${morph("blink", "timing { delay = -1 }", ...KEYFRAMES)}`, [1, 4]],
    ["a morph an `override` adds to", `${morph("blink", "method bend", ...KEYFRAMES)}override morph.blink {\n  timing { delay = -1 }\n}\n`, [1, 8]],
    ["the `override` itself", `${PARENT}override morph.blink {\n  depth "eyes.open"\n  timing { delay = -1 }\n}\n`, [10, 11]],
  ])("the line in %s leaves only it and an invalid value reported", (_where, define, lines) => {
    expect(reportsOf(define).map(([line]) => line)).toEqual(lines);
  });

  test("a keyframe state no image has is still warned of, and an image is not called unfit", () => {
    const face = { uri: "inmemory:///face.svg", type: "image", name: "face", ext: "svg", src: "face.svg", data: FACE };
    const warnings = (line: string, from: string) =>
      reportsOf(morph("blink", 'method = "bend"', line, "keyframes {", `  (from) { eyes { ${from} } }`, '  (to) { eyes { state = "wide" } }', "}"), [face])
        .map(([, , message]) => message)
        .filter((message) => !message.startsWith("Nothing is set here"));
    const NO_WIDE = "No image's `eyes` group has a `wide` state.";
    const UNFIT = "`blink` does not apply to image `face`: its `eyes` group has no `wide` state.";
    expect(warnings("timing { duration 1 }", 'state = "open"')).toEqual([UNFIT, NO_WIDE]);
    expect(warnings("timing { duration = 1 }", "state open")).toEqual([NO_WIDE]);
    expect(warnings('when "eyes.open"', 'state = "open"')).toEqual([NO_WIDE]);
  });

  test("adding and removing the line in a parent matches a cold compile", () => {
    const parent = morph("blink", 'method = "bend"', "timing { iteration_delay_min 1 }", ...KEYFRAMES);
    expectIncrementalEqualsCold(`${parent}${morph("wink as blink", "timing { iteration_delay_max = 2 }")}scene start\n  Hi.\nend\n`);
  });
});

describe("a morph field set to a variable that has no value yet (I-2165)", () => {
  test("leaves the other mistakes of the morph reported", () => {
    const reports = reportsOf(`const m = 1 + 1\n${morph("blink", "method = m", "timing { duration = 0 }", ...KEYFRAMES)}`);
    expect(reports).toEqual([
      [2, "m", expect.stringContaining("A morph needs `method` before the game starts")],
      [3, "0","`duration` must be greater than 0."],
    ]);
  });
});
