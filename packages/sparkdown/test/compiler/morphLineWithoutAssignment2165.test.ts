import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { expectIncrementalEqualsCold } from "./defineReadings";
import { coded, reportText, reported } from "../reportText";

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
    .map((diagnostic): [number, string, string] => {
      const { start, end } = diagnostic.range;
      return [
        start.line,
        lines[start.line]!.slice(start.character, start.line === end.line ? end.character : undefined),
        reportText(diagnostic),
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

const missing = (key: string) => coded("unassigned-field", { key });
const missingInBlock = (key: string) =>
  coded("unassigned-field-or-entries", { key });

const NEEDS_TWO = reported("too-few-keyframes");
const PLAIN_DELAY = reported("timing-value-in-other-unit");
const EASING = reported("invalid-easing");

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
      [5, other.split(" = ")[1], other === "easing = 5" ? EASING : reported("invalid-frame-rate")],
    ]);
  });

  test("a label's field in `layers`, beside an invalid one", () => {
    const layers = (...fields: string[]) => reportsOf(morph("blink", 'method = "bend"', "layers {", `  mouth { ${fields.join("; ")} }`, "}", ...KEYFRAMES));
    expect(layers("fallback fade")).toEqual([[3, "fallback fade", missingInBlock("fallback")]]);
    expect(layers("fallback fade", 'blend = "melt"')).toEqual([
      [3, "fallback fade", missingInBlock("fallback")],
      [3, '"melt"', reported("unknown-morph-value", { field: "blend" })],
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
      [3, "rim 1", coded("unassigned-unknown-field", { key: "rim" })],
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
      [1, '"bent"', reported("unknown-morph-value", { field: "method" })],
      [2, 'blend "fade"', missing("blend")],
      [3, "bogus", reported("unknown-morph-field", { field: "bogus" })],
      [4, "0", reported("non-positive-time", { field: "duration" })],
      [5, "mouth { }", reported("stateless-rest-container", { container: "mouth" })],
    ]);
  });

  test("an absent field that no line names", () => {
    expect(reportsOf(morph("blink", "timing { duration 1 }", ...KEYFRAMES))).toEqual([
      [0, "blink", reported("morph-without-method")],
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
      [4, "eyes { }", reported("empty-pose-container")],
    ]);
  });

  test("a morph with a parent, whose parent holds the line", () => {
    const parent = morph("blink", "method bend", ...KEYFRAMES);
    expect(reportsOf(`${parent}${morph("wink as blink", "timing { delay = -1 }")}`)).toEqual([
      [1, "method bend", missing("method")],
      [8, "-1", reported("negative-time", { field: "delay" })],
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
      coded("unseparated-fields"),
    ]);
  });

  test("a child that sets the field its parent leaves unset is checked against its own value", () => {
    const parent = morph("blink", "method bend", 'blend = "morph"', "timing { iteration_delay_min 1 }", ...KEYFRAMES);
    expect(reportsOf(`${parent}${morph("wink as blink", 'method = "bend"', "timing { iteration_delay_min = 3; iteration_delay_max = 2 }")}`)).toEqual([
      [1, "method bend", missing("method")],
      [3, "iteration_delay_min 1", missing("iteration_delay_min")],
      [11, "iteration_delay_max", reported("reversed-iteration-delay", { delay_max: 2, delay_min: 3 })],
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
        .filter((message) => !message.startsWith("unassigned-field"));
    const NO_WIDE = reported("state-in-no-image", { group: "eyes", state: "wide" });
    const UNFIT = reported("image-without-morph-state", { morph: "blink", image: "face", group: "eyes", state: "wide" });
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
      [2, "m", reported("morph-value-unset-at-start", { field: "method" })],
      [3, "0",reported("non-positive-time", { field: "duration" })],
    ]);
  });
});
