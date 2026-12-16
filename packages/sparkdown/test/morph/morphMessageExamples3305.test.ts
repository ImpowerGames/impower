import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const FACE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
<g data-name="lips mouth.closed default" id="m-closed"/>
<g data-name="lips mouth.open" id="m-open"/>
<g data-name="lips mouth.teeth" id="m-teeth"/>
<g data-name="visor mask.on" id="visor-on"/>
<g data-name="visor mask.off default" id="visor-off"/>
<g data-name="eyelash-left" id="lash-l"/>
<g data-name="eyelash-right" id="lash-r"/>
<g data-name="eyelash-top-right" id="lash-tr"/>
<g data-name="eyeball-shadow-right" id="shadow-r"/>
<g data-name="creases" id="creases"/>
</svg>`;

const EYES = `  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }`;

const MOUTH = `  keyframes {
    (from) { mouth { state = "closed" } }
    (50%) { mouth { state = "teeth" } }
  }`;

const morph = (body: string, example: string) => `define morph.example {\n  method = "bend"\n${body}\n  ${example}\n}\n`;

function diagnosticsAt(text: string, example: string) {
  const source = `${text}scene start\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      { uri: "file:///face.svg", type: "image", name: "face", ext: "svg", data: FACE },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const from = source.indexOf(example);
  expect(from, example).toBeGreaterThanOrEqual(0);
  const to = from + example.length;
  const lineStarts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === "\n") lineStarts.push(i + 1);
  const offset = (position: { line: number; character: number }) => lineStarts[position.line]! + position.character;
  return (program.diagnostics?.[URI] ?? [])
    .filter((d) => offset(d.range.start) < to && offset(d.range.end) > from)
    .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
}

const ROOT_EXAMPLES = [
  'blend = "morph"',
  'depth = "rest"',
  'depth = "eyes.closed"',
  'spread = "1px"',
  'spread = "-0.5px"',
  'when = "mask.on"',
  'when { "eyes.closed", "mask.on" }',
  'unless = "eyes.closed"',
  'unless { "eyes.closed", "mask.on" }',
  'layers { creases { fallback = "scale" } }',
  'layers { (eyeball-shadow-right) { partner = "eyelash-left" } }',
  'layers { (eyeball-shadow-right) { partner { "eyelash-right", "eyelash-top-right" } } }',
  'paints { { targets { "eyelash-left" }, state = "eyes.closed", fill = "#c9c9c9" } }',
  'paints { { targets { "eyelash-left" }, state = "eyes.closed", when = "mask.on", fill = "#c9c9c9", span = "40%" } }',
  'paints { { targets { "eyelash-left" }, state = "eyes.closed", opacity = 0 } }',
  'clips { { between { "eyelash-right", "eyelash-top-right" }, targets { "eyelash-left" } } }',
  "timing { duration = 0.25 }",
  'timing { trigger = "appear" }',
  'timing { iterations = "infinite" }',
  'timing { easing = "ease-out" }',
  'timing { easing = "steps(3)" }',
  'timing { easing = "steps(3, jump-start)" }',
  'timing { easing = "linear(0, 0.5 25%, 1)" }',
  'timing { trigger = "speech", sync = "beep" }',
  'timing { trigger = "speech", sync = "none" }',
  'replay { from = "0%", to = "66.667%", chance = "50%" }',
  'replay { chance = "50%" }',
  'replay { { from = "40%", to = "80%", chance = "25%" } }',
];

describe("every example a morph diagnostic gives compiles in a define body with no diagnostic about it (#3305)", () => {
  test.each(ROOT_EXAMPLES)("%s", (example) => {
    expect(diagnosticsAt(morph(EYES, example), example)).toEqual([]);
  });

  test('rest { mouth { state = "teeth" } }', () => {
    const example = 'rest { mouth { state = "teeth" } }';
    expect(diagnosticsAt(morph(MOUTH, example), example)).toEqual([]);
  });

  test("keyframe positions and poses", () => {
    for (const example of ['(from) { eyes { state = "closed" } }', 'eyes { state = "closed" }', 'eyes { state = "eyes.closed" }']) {
      const text = `define morph.example {\n  method = "bend"\n  keyframes {\n    (from) { eyes { state = "open" } }\n    (50%) { eyes { state = "closed" } }\n  }\n}\n`;
      const body = example.startsWith("(from)")
        ? text.replace('(from) { eyes { state = "open" } }', example).replace('(50%) { eyes { state = "closed" } }', '(to) { eyes { state = "open" } }')
        : text.replace('(50%) { eyes { state = "closed" } }', `(50%) { ${example} }`);
      expect(diagnosticsAt(body, example), example).toEqual([]);
    }
  });

  test("a layer moved in a pose", () => {
    const example = 'creases { translate = "0 8px" }';
    const text = `define morph.example {\n  method = "bend"\n  keyframes {\n    (from) { eyes { state = "open" } }\n    (to) { eyes { state = "closed" }, ${example} }\n  }\n}\n`;
    expect(diagnosticsAt(text, example)).toEqual([]);
  });

  test("a framing's fields", () => {
    const example = 'define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }';
    expect(diagnosticsAt(`${example}\n`, example)).toEqual([]);
  });

  test("a speech morph marked as the one that plays", () => {
    const example = "default = true";
    const text = `define morph.example {\n  blend = "cut"\n${MOUTH}\n  timing { trigger = "speech" }\n  ${example}\n}\n`;
    expect(diagnosticsAt(text, example)).toEqual([]);
  });
});
