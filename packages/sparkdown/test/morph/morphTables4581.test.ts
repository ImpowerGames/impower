import { buildApertures, morphSubpaths, type EdgeTrack, type Subpath } from "@impower/spark-morph/src/index";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkDiagnostic } from "../../src/compiler/types/diagnosticTypes";
import { bakeMorphArtifact } from "../../src/morph/bake";
import bakeDiagnostics from "../../src/morph/bake.diagnostics";
import { morphEditorDiagnostics } from "../../src/morph/diagnostics";
import { buildMorphRecipe } from "../../src/morph/recipe";
import { bakedDiagnostics } from "./bakedDiagnostics";

const MAIN = "file:///main.sd";
const ART = "file:///face.svg";

const EYES = `  method = "bend"
  keyframes {
    (from) { eyes { state = "open" } }
    (50%) { eyes { state = "closed" } }
    (to) { eyes { state = "open" } }
  }`;

const OPEN = "M0,50 C30,40 70,40 100,50 C70,45 30,45 0,50Z";
const CLOSED = "M0,50 C30,60 70,60 100,50 C70,65 30,65 0,50Z";

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const eye = (folder: string, closed = true) =>
  `<g data-name="${folder}"><path data-name="lash eyes.open default" d="${OPEN}"/>${closed ? `<path data-name="lash eyes.closed" d="${CLOSED}"/>` : ""}</g>`;

function reportsOf(text: string, art = svg(eye("left"))): SparkDiagnostic[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: `${text}\nscene start\n  Hi.\nend\n`, version: 1, languageId: "sparkdown" },
      { uri: ART, type: "image", name: "face", ext: "svg", data: art },
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: MAIN } }).program.diagnostics?.[MAIN] ?? [];
}

const morph = (fields: string, name = "blink") => `define morph.${name} {\n${EYES}\n${fields}\n}\n`;

describe("a morph diagnostic is published with a code of its own and the values of its blanks (I-4581)", () => {
  test.each([
    ["  duration = 1", "misplaced-timing-field", "duration"],
    ["  partner = \"a\"", "misplaced-layer-field", "partner"],
    ["  state = \"open\"", "misplaced-container-field", "state"],
    ["  between { \"a\" }", "misplaced-clip-field", "between"],
    ["  fill = \"red\"", "misplaced-paint-field", "fill"],
    ["  targets { \"a\" }", "misplaced-targets-field", "targets"],
    ["  chance = 1", "misplaced-replay-field", "chance"],
    ["  offset = 1", "misplaced-offset-field", "offset"],
    ["  timing { blend = \"cut\" }", "misplaced-policy-field", "blend"],
    ["  timing { clips = 1 }", "misplaced-root-field", "clips"],
    ["  timing { when = \"a.b\" }", "misplaced-when-field", "when"],
    ["  timing { spread = 1 }", "misplaced-spread-field", "spread"],
  ])("%s", (line, code, field) => {
    expect(reportsOf(morph(line))).toContainEqual(expect.objectContaining({ code, severity: 1, data: { values: { field } } }));
  });

  test("a field a child inherits is told apart from one it writes", () => {
    const parent = morph("  depth = \"eyes.closed\"", "base");
    const child = "define morph.child as base {\n  keyframes {\n    (from) { eyes { state = \"open\" } }\n    (to) { eyes { state = \"open\" } }\n  }\n}\n";
    expect(reportsOf(`${parent}${child}`)).toContainEqual(
      expect.objectContaining({ code: "depth-of-unshown-state-inherited", data: { values: expect.objectContaining({ field: "depth", value: "eyes.closed", group: "eyes", state: "closed" }) } }),
    );
  });

  test("an image a morph does not fit names the folder at fault and points to the artwork", () => {
    const [found] = reportsOf(morph(""), svg(eye("left") + eye("right", false)));
    expect(found).toMatchObject({
      code: "look-without-morph-state",
      severity: 2,
      data: { values: { morph: "blink", look: "face", image: "face", folder: "right", states: "`eyes.closed`" } },
      relatedInformation: [{ location: { uri: ART }, message: expect.stringContaining("`face`") }],
    });
  });

  test("two folders at fault are one report", () => {
    const found = reportsOf(morph(""), svg(eye("left") + eye("right", false) + eye("third", false)));
    expect(found.map(({ code }) => code)).toEqual(["look-without-morph-states"]);
    const { folders } = found[0]!.data.values;
    expect(folders).toContain('"right"');
    expect(folders).toContain('"third"');
  });
});

describe("a baking diagnostic holds a report (I-4581)", () => {
  const bake = (source: string) =>
    bakeMorphArtifact({
      source,
      selection: {},
      recipes: [
        buildMorphRecipe("blink", {
          blend: "morph",
          method: "bend",
          keyframes: [
            { offset: 0, eyes: { state: "open" } },
            { offset: 1, eyes: { state: "closed" } },
          ],
          clips: [{ between: ["lash"], targets: ["ball"] }],
        }),
      ],
      key: "k",
      variant: "face",
      uri: ART,
    });

  test("the editor shows its code and values after the names of the morph and the look", () => {
    const artifact = bake("not an artwork");
    expect(bakedDiagnostics(artifact)).toEqual([expect.objectContaining({ code: "source-unreadable", severity: "error", morphs: ["blink"], uri: ART })]);
    const [shown] = morphEditorDiagnostics([{ uri: ART, variant: "face", diagnostics: structuredClone(artifact.diagnostics) }]).get(ART)!;
    expect(shown).toMatchObject({ code: "source-unreadable", severity: 1, message: `Morph \`blink\` on \`face\`: ${bakeDiagnostics["source-unreadable"].text}` });
  });

  test("a problem two looks share is shown once for both, and two problems with one code are kept apart", () => {
    const missing = (id: string) => bakedReferences(id).diagnostics;
    const bakedReferences = (id: string) => bake(svg(`<g data-name="eyes.open default"/><g data-name="eyes.closed"/><use href="#${id}"/>`));
    const shown = morphEditorDiagnostics([
      { uri: ART, variant: "one", diagnostics: missing("a") },
      { uri: ART, variant: "two", diagnostics: missing("a") },
      { uri: ART, variant: "three", diagnostics: missing("b") },
    ]).get(ART)!;
    expect(shown.filter(({ code }) => code === "resource-missing").map(({ data }) => data)).toEqual([{ values: { id: "a" } }, { values: { id: "b" } }]);
  });

  test("an aperture that cannot be cut reads as the geometry package words it", () => {
    const outline = (d: number): Subpath => ({
      closed: true,
      segments: [
        { p0: [0, 50], c1: [30, 40 + d], c2: [70, 40 + d], p1: [100, 50] },
        { p0: [100, 50], c1: [70, 45 + d], c2: [30, 45 + d], p1: [0, 50] },
      ],
    });
    const result = morphSubpaths([outline(0)], [outline(20)], { method: "bend" });
    if (!result.ok) throw new Error(result.failure.message);
    const track = result.morph.tracks[0] as EdgeTrack["track"];
    const [lone] = buildApertures([{ id: "n0", label: "lash", track }]).diagnostics;
    const three = ["n0", "n1", "n2"].map((id) => ({ id, label: "lash", track }));
    const [shared] = buildApertures(three).diagnostics;
    const ball = `<rect data-name="ball eyes.open default" x="20" y="42" width="60" height="16"/>`;
    const oneEdge = svg(`${ball}<path data-name="lash eyes.open default" d="${OPEN}"/><path data-name="lash eyes.closed" d="${CLOSED}"/>`);
    const textOf = (source: string) => bake(source).diagnostics.map(({ report }) => report!.message.value);
    const worded = (message: string, ids: readonly string[]) => ids.reduce((text, id) => text.replaceAll(`"${id}"`, '"…"'), message);
    const anyNode = (text: string) => text.replace(/"n\d+<>n\d+"/g, '"…"');
    expect(textOf(oneEdge).map(anyNode)).toContain(`Clip 1: ${worded(lone!.message, lone!.edgeIds)}`);
    expect(shared!.code).toBe("ambiguous");
    const threeEdges = svg(
      `${ball}${[OPEN, "M0,50 C30,60 70,60 100,50 C70,55 30,55 0,50Z", "M0,50 C30,30 70,30 100,50 C70,35 30,35 0,50Z"].map((d) => `<path data-name="lash eyes.open default" d="${d}"/>`).join("")}<path data-name="lash eyes.closed" d="${CLOSED}"/>`,
    );
    expect(textOf(threeEdges).map(anyNode)).toContain(`Clip 1: ${worded(shared!.message, shared!.edgeIds)}`);
  });
});
