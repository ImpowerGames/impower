import { describe, expect, it } from "vitest";
import { FLOW_RUNS } from "../../src/compiler/diagnostics/passWork";
import { MAIN_URI } from "./programHarness";
import { coldProjectSurface, type ProjectStep, projectSession, quiet } from "./incrementalOracleHarness";

const DEFS = "inmemory:///scripts/defs.sd";
const SIDE = "inmemory:///scripts/side.sd";
const HELPER = "inmemory:///helper.sdm";

function mainScript(scenes = 8): string {
  const L: string[] = ["---", "title: Cross Scripts", "---", "", "store trust = 0", "", "scene start", "  -> scene_0", "end", ""];
  for (let s = 0; s < scenes; s++) {
    L.push(`scene scene_${s}`);
    L.push(`= INT. ROOM ${s} - DAY`);
    L.push(":");
    L.push(`  Action describing room ${s}.`);
    L.push("hero:");
    L.push(`  Line one of dialogue in scene ${s}.`);
    L.push(`  Speed is {cfg.speed}, limit {LIMIT} and gold {gold}.`);
    L.push("if trust > 2 then");
    L.push(`  hero: I trust you in scene ${s}.`);
    L.push("end");
    L.push("& trust = bonus(trust)");
    L.push("& local r = addup(1, 2)");
    L.push(s === 3 ? "-> side_0" : `-> scene_${(s + 1) % scenes}`);
    L.push("end");
    L.push("");
  }
  return L.join("\n");
}

const defsScript = () =>
  [
    "define character.hero {",
    '  name = "Hero"',
    "}",
    "",
    "override style.title {",
    '  height = "100%"',
    "}",
    "",
    "store cfg = { speed = 5 }",
    "",
    "const LIMIT = 5",
    "",
    "store gold = 1",
    "",
    "function bonus(x)",
    "  return x * 2 + 1",
    "end",
    "",
    "function addup(a, b)",
    "  return a + b",
    "end",
    "",
  ].join("\n");

const sideScript = () =>
  ["scene side_0", ":", "  A side room.", "-> scene_4", "end", "", "scene side_1", ":", "  Another side room.", "-> DONE", "end", ""].join("\n");

const project = () => ({ [MAIN_URI]: mainScript(), [DEFS]: defsScript(), [SIDE]: sideScript(), [HELPER]: "helped = 7\n" });

const ROOT_EDITS: ProjectStep[] = [
  { uri: MAIN_URI, find: "Line one of dialogue in scene 5.", replace: "Line one of dialogue in scene 5!" },
  { uri: MAIN_URI, find: "Line one of dialogue in scene 6.", replace: "Line one of dialogue in scene 6!" },
];
const ROOT_PREVIEW: ProjectStep = { uri: MAIN_URI, find: "Action describing room 2.", replace: "Action describing room 2?", preview: true };
const UNDO = "undo";
const PREVIEW_UNDO = "preview undo";
type Step = ProjectStep | typeof UNDO | typeof PREVIEW_UNDO;
const undoAll = (steps: readonly unknown[]): Step[] => steps.map(() => UNDO);

interface Scenario {
  steps: ProjectStep[];
}

const SCENARIOS: Record<string, Scenario> = {
  "a definition's value": { steps: [{ uri: DEFS, find: '  height = "100%"', replace: '  height = "90%"' }] },
  "a store's value": { steps: [{ uri: DEFS, find: "speed = 5", replace: "speed = 9" }] },
  "a const's value": { steps: [{ uri: DEFS, find: "const LIMIT = 5", replace: "const LIMIT = 6" }] },
  "a callee's body": { steps: [{ uri: DEFS, find: "return x * 2 + 1", replace: "return x * 3 + 1" }] },
  "a line of another script's scene": { steps: [{ uri: SIDE, find: "A side room.", replace: "A side room!" }] },
  "another script's scene's divert": { steps: [{ uri: SIDE, find: "-> scene_4", replace: "-> scene_5" }] },
  "a const removed": { steps: [{ uri: DEFS, find: "const LIMIT = 5\n", replace: "" }] },
  "a const renamed": { steps: [{ uri: DEFS, find: "const LIMIT = 5", replace: "const LIMIT2 = 5" }] },
  "a store added under a callee's name": { steps: [{ uri: DEFS, find: "store gold = 1", replace: "store gold = 1\nstore addup = 0" }] },
  "a store removed": { steps: [{ uri: DEFS, find: "store gold = 1\n", replace: "" }] },
  "a callee made variadic": { steps: [{ uri: DEFS, find: "function addup(a, b)", replace: "function addup(a, ...)" }] },
  "a callee losing a parameter": { steps: [{ uri: DEFS, find: "function addup(a, b)", replace: "function addup(a)" }] },
  "a callee renamed": { steps: [{ uri: DEFS, find: "function bonus(", replace: "function bonus_b(" }] },
  "a callee made external": { steps: [{ uri: DEFS, find: "function addup(a, b)\n  return a + b\nend", replace: "external addup(a, b)" }] },
  "an external added": { steps: [{ uri: DEFS, find: "store gold = 1", replace: "external shout(a)\n\nstore gold = 1" }] },
  "a function added under a root scene's name": { steps: [{ uri: DEFS, find: "store gold = 1", replace: "store gold = 1\n\nfunction scene_2()\n  return 1\nend\n" }] },
  "a scene added under a root scene's name": { steps: [{ uri: SIDE, find: "scene side_1", replace: "scene scene_2\n:\n  Twin.\n-> DONE\nend\n\nscene side_1" }] },
  "another script's scene renamed": { steps: [{ uri: SIDE, find: "scene side_0", replace: "scene side_zero" }] },
  "a run added to another script's scene, then its file edited": {
    steps: [
      { uri: SIDE, find: "-> scene_4", replace: 'run "../helper"\n-> scene_4' },
      { uri: HELPER, find: "helped = 7", replace: "helped = 9" },
    ],
  },
  "a run added to the root, a root scene reading its global, then its file edited": {
    steps: [
      { uri: MAIN_URI, find: "store trust = 0", replace: 'run "helper"\n\nstore trust = 0' },
      { uri: MAIN_URI, find: "Action describing room 0.", replace: "Action describing room {helped}." },
      { uri: HELPER, find: "helped = 7", replace: "helped = 8" },
    ],
  },
};

const flowRunsOf = (session: ReturnType<typeof projectSession>) => session.c.compiler.validationWorkStats[FLOW_RUNS]!;

const replay = (steps: Step[]) =>
  quiet(() => {
    const session = projectSession(project());
    const inverses: ProjectStep[] = [];
    return steps.map((entry) => {
      const step =
        entry === UNDO ? inverses.pop()! : entry === PREVIEW_UNDO ? { ...inverses.at(-1)!, preview: true } : entry;
      const { divergence, inverse } = session.apply(step);
      if (entry !== UNDO && !step.preview) inverses.push(inverse);
      return { step, divergence, flowRuns: flowRunsOf(session) };
    });
  });

const diverged = (log: ReturnType<typeof replay>) =>
  log
    .filter((entry) => entry.divergence)
    .map(({ step, divergence }) => `${step.preview ? "preview " : ""}${step.uri} ${JSON.stringify(step.replace)}: ${divergence}`);

describe("the incremental oracle over edits to a script other than the root (#3399)", () => {
  it("compiles the project cold with no error", () => {
    const cold = coldProjectSurface(project());
    expect(cold.reportsError, cold.diagnostics.join("\n")).toBe(false);
    expect(cold.chunks).not.toBeNull();
  });

  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    it(`${name}, between edits to the root and around preview compiles, compiles to what a cold compile does`, () => {
      const steps = scenario.steps.flatMap((step): Step[] =>
        step.uri === HELPER ? [step, ROOT_PREVIEW] : [{ ...step, preview: true }, step, ROOT_PREVIEW, PREVIEW_UNDO],
      );
      const log = replay([ROOT_EDITS[0]!, ...steps, ROOT_EDITS[1]!, UNDO, ...undoAll(scenario.steps), UNDO]);
      expect(diverged(log)).toEqual([]);
      if (scenario.steps.every((step) => step.uri === DEFS || step.uri === SIDE)) {
        const [edit, rootAfterPreviews] = log.filter((entry) => !entry.step.preview).slice(1);
        expect(Object.keys(edit!.flowRuns.evaluatedIn).filter((uri) => uri !== edit!.step.uri)).toEqual([]);
        expect(edit!.flowRuns.reused).toBeGreaterThan(8);
        expect(rootAfterPreviews!.flowRuns.evaluatedIn[MAIN_URI]).toBe(1);
        expect(Object.keys(rootAfterPreviews!.flowRuns.evaluatedIn).filter((uri) => uri !== MAIN_URI && uri !== edit!.step.uri)).toEqual([]);
      }
      if (scenario.steps.every((step) => step.uri !== MAIN_URI)) {
        const elsewhere = log.filter((entry) => !entry.step.preview && entry.step.uri !== MAIN_URI);
        expect(elsewhere.length).toBeGreaterThanOrEqual(2);
        expect(elsewhere.filter((entry) => entry.flowRuns.evaluatedIn[MAIN_URI] !== undefined).map((entry) => entry.step.replace)).toEqual([]);
      }
      const helperEdits = log.filter((entry) => !entry.step.preview && entry.step.uri === HELPER);
      expect(helperEdits.filter((entry) => !Object.keys(entry.flowRuns.evaluatedIn).some((uri) => uri.startsWith(HELPER))).map((entry) => entry.step.replace)).toEqual([]);
    });
  }

  it("every edit to another script, one after another on one compiler, compiles to what a cold compile does", () => {
    const steps = Object.values(SCENARIOS).flatMap((scenario) => [...scenario.steps, ...undoAll(scenario.steps)]);
    const log = replay([...ROOT_EDITS, ...steps]);
    expect(diverged(log)).toEqual([]);
    const elsewhere = log.filter((entry) => entry.step.uri === DEFS || entry.step.uri === SIDE);
    expect(elsewhere.filter((entry) => entry.flowRuns.evaluatedIn[MAIN_URI] !== undefined).map((entry) => entry.step.replace)).toEqual([]);
  });
});
