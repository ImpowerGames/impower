import { RangeSet } from "@codemirror/state";
import { NodeType, Tree } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { evaluationName, ProjectValidationRunner, replayEvaluation, type Evaluation } from "../../src/compiler/validators/ProjectValidationRunner";
import { SparkdownAnnotation } from "../../src/compiler/documents/SparkdownAnnotation";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { AnnotationItem, StatementValidator } from "../../src/compiler/validators/contracts";
import { DERIVED_TABLES, GROUP_VALIDATORS, PROJECT_CHECKS, STATEMENT_VALIDATORS } from "../../src/compiler/validators/registry";
import {
  EXPECTED_PROPERTY_VALUE,
  SCHEMA_SCALAR_TYPES,
} from "../../src/compiler/validators/tables/declarationExpectations";
import { reportUpstream } from "../../src/compiler/diagnostics/defineDiagnostics";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;

const SURFACE = [
  "define character.raffles {",
  '  name = "Raffles"',
  '  aliases = { "STRANGER", "Raffles", "BUNNY" }',
  "}",
  "",
  "define character.bunny {",
  '  name = "Bunny"',
  "}",
  "",
  "define config.pace {",
  '  speed = "fast"',
  "}",
  "",
  "override config.pace {",
  '  speed = 2',
  "}",
  "",
  "define layer.item as object {",
  "}",
  "",
  "define layer.lamp as item {",
  "}",
  "",
  "define style.box {",
  "  color = color.missing_color",
  "  text_align = sideways",
  "}",
  "",
  "layout tray {",
  "  column {",
  '    button "Go" @click=go_nowhere',
  "    clok",
  "    parenthetical #clear { text }",
  "  }",
  "}",
  "",
  "layout cupboard {",
  "  slot { shelf }",
  "}",
  "",
  "layout shelf {",
  '  text "Shelf"',
  "}",
  "",
  "replace layout cutscene {",
  '  text "Wait"',
  "}",
  "",
  "layout near {",
  "  content #kind=dialogue #variant=near { text }",
  "}",
  "",
  "layout close_by {",
  "  content #kind=dialogue #variant=near { text }",
  "}",
  "",
  "define style.tray {",
  "  (@showing(text)) { color = \"red\" }",
  "  (@showing(image)) { color = \"red\" }",
  "}",
  "",
  "define style.clok {",
  '  color = "red"',
  "}",
  "",
  "define layout.board {",
  "  panel = { text = 1 }",
  "}",
  "",
  "define layer.gem as object {",
  "}",
  "",
  "define gem.ruby as lamp {",
  "}",
  "",
  "define style.span as swell {",
  "}",
  "",
  "define filteredimage.loop_a {",
  "  image = filteredimage.loop_b",
  "}",
  "",
  "define filteredimage.loop_b {",
  "  image = filteredimage.loop_a",
  "}",
  "",
  "define animation.swell {",
  "  keyframes {",
  "    (from) { scale = 1 }",
  "    (to) { scale = 2 }",
  "  }",
  "}",
  "",
  "scene extra",
  "  (note)",
  "  @clokk: 12:00",
  "  [[hide tray with swell]]",
  "  [[hide hero]]",
  "  [[hide tray]]",
  "  [[open tray to tray]]",
  "  [[open shelf]]",
  "  STRANGER:",
  "    Hello.",
  "  RAFFLES:",
  "    <rainbow>Hi.</rainbow>",
  "end",
  "",
].join("\n");

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const fixtureCompile = () => {
  const files = [...buildPreviewFixture().files, ["scripts/surface3387.sd", SURFACE] as const].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  });
  const shared = ["one", "two"].map((folder) => {
    const uri = `${ROOT}assets/${folder}/shared3387.png`;
    return { uri, type: "image", name: "shared3387", ext: "png", src: uri, version: 1 };
  });
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [...files, ...shared] as never });
  const program = quiet(() => compiler.compile({ textDocument: { uri: MAIN } })).program;
  return { compiler, program };
};

const nameOf = (evaluation: Evaluation) => evaluationName(evaluation);

const mismatches = (evaluations: readonly Evaluation[]) =>
  evaluations.flatMap((evaluation) => {
    try {
      const replayed = replayEvaluation(evaluation);
      return replayed.matches ? [] : [`${nameOf(evaluation)} replayed to ${JSON.stringify(replayed.replayed)}, not ${JSON.stringify(replayed.recorded)}`];
    } catch (error) {
      return [`${nameOf(evaluation)}: ${(error as Error).message}`];
    }
  });

describe("replaying every evaluation against only what it read (#3387)", () => {
  test("every registered validator and table is evaluated over the fixture, and each evaluation replays to the same result", () => {
    const { compiler, program } = fixtureCompile();
    const direct = new ProjectValidationRunner({ strict: true });
    direct.run({
      program,
      commit: true,
      fill: [],
      fields: [
        {
          name: "unannotatedDeclarations",
          fill: (_, read) => {
            for (const key of [
              ["config", "pace", "speed"],
              ["style", "box", "text_align"],
              ["style", "box", "color"],
              ["character", "raffles", "name"],
            ] as const) {
              read.get(EXPECTED_PROPERTY_VALUE, key);
              read.get(SCHEMA_SCALAR_TYPES, key);
            }
          },
        },
      ],
      check: [],
      scripts: () => ({ uris: [], document: () => undefined, tree: () => undefined, annotations: () => undefined }),
      context: () => program.context,
      inputs: () => ({ context: program.context, sparkle: program.sparkle }),
    });
    const evaluations = [...compiler.validationRunner.evaluations, ...direct.evaluations];
    const evaluated = new Set(evaluations.map(nameOf));
    expect(
      [...STATEMENT_VALIDATORS, ...PROJECT_CHECKS, ...GROUP_VALIDATORS, ...DERIVED_TABLES]
        .map((entry) => entry.name)
        .filter((name) => !evaluated.has(name)),
    ).toEqual([]);
    expect(mismatches(evaluations)).toEqual([]);
  });

  const runOverOneStatement = (validator: StatementValidator<AnnotationItem<{ name: string }>>) => {
    const [script, statementType, nameType] = ["Script", "Statement", "Name"].map((name, id) => NodeType.define({ id, name, top: id === 0 })) as [
      NodeType,
      NodeType,
      NodeType,
    ];
    const text = "show bg";
    const mark = SparkdownAnnotation.mark({ name: "bg" });
    const tree = new Tree(script, [new Tree(statementType, [new Tree(nameType, [], [], 2)], [5], text.length)], [0], text.length);
    const runner = new ProjectValidationRunner({ strict: true });
    runner.run({
      program: { uri: "file:///s.sd", scripts: { "file:///s.sd": 1 }, files: {} } as SparkProgram,
      commit: true,
      fill: [],
      check: [validator],
      scripts: () => ({
        uris: ["file:///s.sd"],
        document: () => ({
          read: (from, to) => text.slice(from, to),
          range: (from, to) => ({ start: { line: 0, character: from }, end: { line: 0, character: to } }),
        }),
        tree: () => tree,
        annotations: () => RangeSet.of([mark.range(5, 7)]) as never,
      }),
      context: () => ({}),
      inputs: () => ({}),
    });
    return runner;
  };

  const missing = (item: AnnotationItem<unknown>) => ({
    kind: "diagnostic" as const,
    from: item.from,
    to: item.to,
    report: reportUpstream("missing", "warning", "missing"),
  });

  test("a validator that reports without reading the project is refused by name", () => {
    expect(() =>
      runOverOneStatement({ name: "single-script", items: { annotations: "references" }, check: (item) => [missing(item)] }),
    ).toThrow("Validator single-script reported without reading the project");
  });

  test("a validator that reads nothing and reports nothing is not refused", () => {
    const runner = runOverOneStatement({ name: "idle", items: { annotations: "references" }, check: () => [] });
    expect(mismatches(runner.evaluations)).toEqual([]);
  });

  test("a validator with a second path to the project fails its replay", () => {
    const outside = { declared: false };
    const runner = runOverOneStatement({
      name: "sneaky",
      items: { annotations: "references" },
      check: (item, read) => (read.has("image", item.value.name) || outside.declared ? [] : [missing(item)]),
    });
    expect(mismatches(runner.evaluations)).toEqual([]);
    outside.declared = true;
    expect(mismatches(runner.evaluations)).toEqual([`sneaky replayed to {"outcomes":[],"facts":[]}, not {"outcomes":[{"kind":"diagnostic","from":5,"to":7,"report":{"code":"missing","severity":"warning","message":{"kind":"markdown","value":"missing"},"values":{}}}],"facts":[]}`]);
  });
});
