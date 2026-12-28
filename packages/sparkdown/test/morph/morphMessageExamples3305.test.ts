import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { BlankValues, SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { messageText } from "../reportText";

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
<g data-name="eyeball-shadow-left" id="shadow-l"/>
<g data-name="creases" id="creases"/>
<g data-name="lid eye-lids.open default" id="lid-open"/>
<g data-name="lid eye-lids.closed" id="lid-closed"/>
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

const morph = (fields: string, keyframes = EYES, head = '  method = "bend"') => `define morph.example {\n${head}\n${keyframes}\n  ${fields}\n}\n`;
const timed = (timing: string, head = '  blend = "cut"') => morph(`timing { ${timing} }`, MOUTH, head);
const posed = (pose: string) =>
  morph("", `  keyframes {\n    (from) { eyes { state = "open" } }\n    (to) { eyes { state = "closed" }, ${pose} }\n  }`);
const mouthPose = (fields: string) =>
  morph("", `  keyframes {\n    (from) { mouth { state = "closed" } }\n    (to) { mouth { ${fields} } }\n  }`);
const entry = (fields: string) => morph(`paints { { targets { "eyelash-left" }, ${fields} } }`);

interface Compiled {
  text: string;
  diagnostics: { from: number; to: number; code: SparkDiagnostic["code"]; values?: BlankValues; message: string }[];
}

function compile(text: string): Compiled {
  const source = `${text}scene start\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      { uri: "file:///face.svg", type: "image", name: "face", ext: "svg", data: FACE },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lineStarts = [0];
  for (let i = 0; i < source.length; i += 1) if (source[i] === "\n") lineStarts.push(i + 1);
  const offset = (position: { line: number; character: number }) => lineStarts[position.line]! + position.character;
  return {
    text: source,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => ({
      from: offset(d.range.start),
      to: offset(d.range.end),
      code: d.code,
      values: d.data?.values,
      message: messageText(d.message),
    })),
  };
}

const spans = (message: string) => [...message.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);

const isExample = (span: string) => !span.includes("…") && (/ = |\{|^"/.test(span) || /^define /.test(span));

interface Case {
  name: string;
  source: string;
  message: RegExp | string;
  host: (example: string) => string;
  examples: string[];
  echo?: string[];
}

const eyesTo = (fields: string) =>
  morph("", `  keyframes {\n    (from) { eyes { state = "open" } }\n    (to) { eyes { ${fields} } }\n  }`);
const mouthTo = (fields: string) =>
  morph("", `  keyframes {\n    (from) { mouth { state = "open" } }\n    (to) { mouth { ${fields} } }\n  }`);

const changeMorph = (poses: string) =>
  `define morph.example {\n  method = "match"\n  keyframes {\n    ${poses}\n  }\n  timing { trigger = "change", duration = 0.04 }\n}\n`;

const value = (field: string) => (e: string) => (e.startsWith('"') ? `${field} = ${e}` : e);

const CASES: Case[] = [
  { name: "a depth written without its group", source: morph('depth = "closed"'), message: /names a state with its group/, host: (e) => morph(e), examples: ['depth = "eyes.closed"'] },
  { name: "a depth the keyframes never show", source: morph('depth = "eyes.squint"'), message: /never shows/, host: (e) => morph(value("depth")(e)), echo: ['"eyes.squint"', '"squint"'], examples: ['"rest"', '"eyes.open"', '"eyes.closed"'] },
  { name: "an empty partner", source: morph('layers { (eyeball-shadow-right) { partner = "" } }'), message: /`partner`/, host: (e) => morph(`layers { (eyeball-shadow-right) { ${e} } }`), examples: ['partner = "eyelash-left"', 'partner { "eyeball-shadow-left", "eyelash-left" }'] },
  { name: "a paints entry that is not an entry", source: morph("paints { 5 }"), message: /`paints`/, host: (e) => morph(`paints { ${e} }`), examples: ['{ targets { "eyelash-left" }, state = "eyes.closed", fill = "#c9c9c9" }'] },
  { name: "a paints state without its group", source: entry('state = "closed", fill = "#c9c9c9"'), message: /names a state with its group/, host: (e) => entry(`${e}, fill = "#c9c9c9"`), examples: ['state = "eyes.closed"'] },
  { name: "a paints state the keyframes never show", source: entry('state = "eyes.squint", fill = "#c9c9c9"'), message: /never shows/, host: (e) => entry(`state = ${e}, fill = "#c9c9c9"`), echo: ['"eyes.squint"', '"squint"'], examples: ['"eyes.closed"'] },
  { name: "a paints entry with no colour", source: entry('state = "eyes.closed"'), message: /needs a `fill`/, host: (e) => entry(`state = "eyes.closed", ${e}`), examples: ['fill = "#c9c9c9"', "opacity = 0"] },
  { name: "a paints span over 100%", source: entry('state = "eyes.closed", fill = "#c9c9c9", span = "140%"'), message: /`span`/, host: (e) => entry(`state = "eyes.closed", fill = "#c9c9c9", ${value("span")(e)}`), examples: ['"0%"', '"100%"', 'span = "40%"'] },
  { name: "a paints when on a driven group", source: entry('state = "eyes.closed", when = "eyes.open", fill = "#c9c9c9"'), message: /`when = /, host: (e) => entry(`state = "eyes.closed", ${value("when")(e)}, fill = "#c9c9c9"`), echo: ['when = "eyes.open"'], examples: ['"mask.on"'] },
  { name: "a paints colour that is not a colour", source: entry('state = "eyes.closed", fill = "plaid"'), message: /colour/, host: (e) => entry(`state = "eyes.closed", ${e}`), echo: ['"plaid"'], examples: ['fill = "#c9c9c9"'] },
  { name: "a rest written as a value", source: morph('rest = "mouth.teeth"', MOUTH), message: /`rest` is a block/, host: (e) => morph(e, MOUTH), examples: ['rest { mouth { state = "teeth" } }'] },
  { name: "a when without its group", source: morph('when = "teeth"', MOUTH), message: /`when`/, host: (e) => morph(e, MOUTH), examples: ['when = "mouth.teeth"'] },
  { name: "a when naming no state", source: morph('when = "squint"', MOUTH), message: /is not a state with its group/, host: (e) => morph(e, MOUTH), echo: ['"squint"'], examples: ['when = "mouth.teeth"', 'when { "eyes.closed", "mask.on" }'] },
  { name: "an unless without its group", source: morph('unless = "closed"'), message: /`unless`/, host: (e) => morph(e), examples: ['unless = "eyes.closed"'] },
  { name: "a container that chooses with option", source: posed('creases { option = "closed" }'), message: /Use `state`/, host: (e) => eyesTo(e), examples: ['state = "closed"'] },
  { name: "a layer that poses nothing", source: posed("creases { }"), message: /poses nothing/, host: (e) => posed(`creases { ${e} }`), examples: ['translate = "0 8px"'] },
  { name: "a state written with two groups", source: mouthPose('state = "mouth.mouth.closed"'), message: "nested-pose-state", host: (e) => mouthTo(e), examples: ['state = "closed"', 'state = "mouth.closed"'] },
  { name: "a state of another group", source: mouthPose('state = "eyes.closed"'), message: "pose-state-of-other-group", host: (e) => mouthTo(e), examples: ['state = "closed"', 'state = "mouth.closed"'] },
  { name: "layers written as a value", source: morph("layers = 5"), message: /`layers` holds labels/, host: (e) => morph(e), examples: ['layers { creases { fallback = "scale" } }'] },
  { name: "timing written as a value", source: morph("timing = 5"), message: /`timing` is a block/, host: (e) => morph(e), examples: ["timing { duration = 0.25 }"] },
  { name: "replay written as a value", source: morph("replay = 5"), message: /`replay` is a block/, host: (e) => morph(e), examples: ['replay { from = "0%", to = "66.667%", chance = "50%" }'] },
  { name: "a replay with no chance", source: morph('replay { from = "10%" }'), message: /needs a `chance`/, host: (e) => morph(`replay { ${e} }`), examples: ['chance = "50%"'] },
  { name: "a replay position past 100%", source: morph('replay { to = "140%", chance = "50%" }'), message: /`to` is a percentage/, host: (e) => morph(`replay { ${value("to")(e)}, chance = "50%" }`).replace('to = "0%"', 'from = "0%"'), examples: ['"0%"', '"100%"', 'to = "66.667%"'] },
  { name: "an unknown blend", source: morph('blend = "melt"'), message: /is not a `blend`/, host: (e) => morph(`blend = ${e}`), echo: ['"melt"'], examples: ['"morph"', '"fade"', '"cut"', '"scale"'] },
  { name: "an unknown fallback", source: morph('fallback = "morph"'), message: /is not a `fallback`/, host: (e) => morph(`fallback = ${e}`), echo: ['"morph"'], examples: ['"fade"', '"cut"', '"scale"'] },
  { name: "a method the blend needs", source: morph('blend = "morph"', EYES, '  depth = "rest"'), message: /`method` is required/, host: (e) => morph(e.startsWith('"') ? `method = ${e}` : `${e}\n  method = "bend"`, EYES, '  depth = "rest"'), examples: ['blend = "morph"', '"match"', '"bend"', '"trace"'] },
  { name: "an unknown trigger", source: timed('trigger = "swap"'), message: /is not a `trigger`/, host: (e) => timed(`trigger = ${e}`), echo: ['"swap"'], examples: ['"appear"', '"speech"', '"change"'] },
  { name: "an unknown sync", source: timed('trigger = "speech", sync = "typing"'), message: /is not a `sync`/, host: (e) => timed(`trigger = "speech", sync = ${e}`), echo: ['"typing"'], examples: ['"none"', '"beep"'] },
  { name: "a sync on a morph that is not a speech morph", source: timed('sync = "beep"'), message: /applies only to a speech morph/, host: (e) => timed(e), examples: ['trigger = "speech"'] },
  { name: "a delay on a speech morph", source: timed('trigger = "speech", delay = 1'), message: /does not apply to a speech morph/, host: (e) => timed(e), examples: ['trigger = "appear"'] },
  { name: "an iteration delay on a beep morph", source: timed('trigger = "speech", sync = "beep", iteration_delay_min = 1, iteration_delay_max = 2'), message: /does not apply to a morph with/, host: (e) => timed(e.startsWith("sync") ? `trigger = "speech", ${e}` : e), examples: ['sync = "beep"', 'sync = "none"'] },
  { name: "a default on a morph that is not a speech morph", source: timed("delay = 0").replace("  timing {", "  default = true\n  timing {"), message: /`default` marks/, host: (e) => timed(e), examples: ['trigger = "speech"'] },
  { name: "an unknown direction", source: timed('direction = "backwards"'), message: /is not a `direction`/, host: (e) => timed(`direction = ${e}`), echo: ['"backwards"'], examples: ['"normal"', '"reverse"', '"alternate"', '"alternate-reverse"'] },
  { name: "iterations that are not a count", source: timed('iterations = "often"'), message: /`iterations`/, host: (e) => timed(`iterations = ${e}`), examples: ['"infinite"'] },
  { name: "an unknown easing", source: timed('easing = "wobble"'), message: /is not an easing/, host: (e) => timed(`easing = ${e}`), echo: ['"wobble"'], examples: ['"linear"', '"ease"', '"ease-in"', '"ease-out"', '"ease-in-out"', '"step-start"', '"step-end"'] },
  { name: "a steps easing with no count", source: timed('easing = "steps(0)"'), message: /`steps\(\)`/, host: (e) => timed(`easing = ${e}`), examples: ['"steps(3)"', '"steps(3, jump-start)"'] },
  { name: "a spread that is not a length", source: morph('spread = "wide"'), message: /`spread` is a length/, host: (e) => morph(e), examples: ['spread = "1px"', 'spread = "-0.5px"'] },
  { name: "a translate with no unit", source: posed('creases { translate = "8" }'), message: /`translate`/, host: (e) => posed(`creases { translate = ${e} }`), examples: ['"0 8px"'] },
  { name: "a rotate that is not an angle", source: posed('creases { rotate = "far" }'), message: /`rotate`/, host: (e) => posed(`creases { rotate = ${e} }`), examples: ['"5deg"', '"-0.1turn"'] },
  { name: "a scale that is not a factor", source: posed('creases { scale = "big" }'), message: /`scale`/, host: (e) => posed(`creases { scale = ${e} }`), examples: ['"100% 90%"'] },
  { name: "a transform origin that is not a position", source: posed('creases { transform_origin = "middle" }'), message: /`transform_origin`/, host: (e) => posed(`creases { transform_origin = ${e} }`), examples: ['"left"', '"center"', '"right"', '"top"', '"bottom"'] },
  { name: "a transform origin with three values", source: posed('creases { transform_origin = "left top 0" }'), message: /`transform_origin`/, host: (e) => posed(`creases { transform_origin = ${e} }`), examples: ['"left top"', '"50% 0"'] },
  { name: "a transform that is not a list", source: posed('creases { transform = "spin" }'), message: /transform list/, host: (e) => posed(`creases { transform = ${e} }`), echo: ['"spin"'], examples: ['"rotate(2deg) translate(1px, 2px)"'] },
  { name: "a change pose written as a value", source: changeMorph('(from) { "eye-lids.closed" }\n    (to) { eye_lids_never { state = "open" } }'), message: /is not a pose/, host: (e) => changeMorph(`(from) { ${e} }`), echo: ['"eye-lids.closed"'], examples: ['(eye-lids) { state = "closed" }'] },
  { name: "a framing field it does not take", source: "define framing.sofa { w = 1 }\n", message: /not a framing field/, host: (e) => `${e}\n`, examples: ['define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }'] },
];

test("a diagnostic that sends a state to a group whose name is not a plain name parenthesises it", () => {
  const found = compile(mouthTo('state = "eye-lids.closed"')).diagnostics;
  expect(found.find((d) => d.code === "pose-state-of-other-group")?.values).toMatchObject({ group_named: "eye-lids", container: "(eye-lids)" });
});

describe("every example a morph or framing diagnostic gives compiles in a define body with no diagnostic about it (#3305)", () => {
  test.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const found = compile(c.source).diagnostics.filter((d) => (typeof c.message === "string" ? d.code === c.message : c.message.test(d.message)));
    expect(found.map((d) => d.message), "the diagnostic is reported").not.toEqual([]);
    const examples = [...new Set(found.flatMap((d) => spans(d.message)))].filter((s) => isExample(s) && !(c.echo ?? []).includes(s));
    expect(examples, `examples in ${JSON.stringify(found.map((d) => d.message))}`).toEqual(c.examples);
    for (const example of examples) {
      const hosted = compile(c.host(example));
      const at = hosted.text.indexOf(example);
      expect(at, `${example} is in ${hosted.text}`).toBeGreaterThanOrEqual(0);
      const about = hosted.diagnostics.filter((d) => d.from < at + example.length && d.to > at).map((d) => d.message);
      expect(about, `${example} in ${hosted.text}`).toEqual([]);
    }
  });
});
