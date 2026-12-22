import { describe, expect, it } from "vitest";
import { type ProjectStep, projectSession, quiet } from "./incrementalOracleHarness";
import { MAIN_URI } from "./programHarness";

const SIDE = "inmemory:///scripts/side.sd";
const DEFS = "inmemory:///scripts/defs.sd";
const HELPER = "inmemory:///helper.luau";

const SCENES = 6;
const LINES = 20;
const ONE_SCENE = 2 * LINES - 1;

const scenes = (name: string, count: number): string =>
  Array.from({ length: count }, (_, s) =>
    [
      `scene ${name}${s}`,
      ...Array.from({ length: LINES }, (_, i) => `  ${name} ${s} says line ${i}.`),
      "end",
      "",
    ].join("\n"),
  ).join("\n");

const defs = () =>
  [
    "define character.hero {",
    '  name = "Hero"',
    "}",
    "",
    "store gold = 1",
    "",
    "function bonus(x)",
    "  return x * 2 + 1",
    "end",
    "",
    "This line has no scene.",
    "",
  ].join("\n");

const project = (main = scenes("Main", SCENES)) => ({
  [MAIN_URI]: main,
  [SIDE]: scenes("Side", 3),
  [DEFS]: defs(),
  [HELPER]: "helped = 7\n",
});

const start = (texts: Record<string, string> = project()) => {
  const session = quiet(() => projectSession(texts));
  const { work } = session.c.compiler.validationRunner;
  const swap = work.swap.bind(work);
  let previewed: ReturnType<typeof work.reading> = {};
  work.swap = (entries) => {
    previewed = work.reading();
    return swap(entries);
  };
  return {
    compileRoot: (uri: string) => quiet(() => void session.c.compile(uri)),
    apply(step: ProjectStep) {
      const { divergence, inverse } = quiet(() => session.apply(step));
      const walk = (step.preview ? previewed : work.reading())["blockWalk"];
      return {
        divergence,
        inverse,
        reused: walk?.reused ?? 0,
        walkedIn: walk?.evaluatedIn ?? { "every script": Infinity },
      };
    },
  };
};

const mainLine = (scene: number, line: number, preview = false): ProjectStep => ({
  uri: MAIN_URI,
  find: `Main ${scene} says line ${line}.`,
  replace: `Main ${scene} now says line ${line}.`,
  preview,
});

describe("an incremental compile walks only the block records an edit can change (#3679)", () => {
  for (const preview of [false, true]) {
    it(`${preview ? "a suggestion preview" : "an accepted edit"} walks the edited scene and no other script`, () => {
      const s = start();
      const { divergence, reused, walkedIn } = s.apply(mainLine(3, 7, preview));
      expect(divergence).toBeUndefined();
      expect(Object.keys(walkedIn)).toEqual([MAIN_URI]);
      expect(walkedIn[MAIN_URI]).toBeGreaterThanOrEqual(LINES);
      expect(walkedIn[MAIN_URI]).toBeLessThanOrEqual(ONE_SCENE);
      expect(reused).toBeGreaterThanOrEqual((SCENES - 1) * LINES + 3 * LINES);
    });
  }

  it("walks an edited script again and reuses the scripts beside it", () => {
    const s = start();
    const edit = { uri: SIDE, find: "Side 1 says line 4.", replace: "Side 1 tells line 4." };
    const previewed = s.apply({ ...edit, preview: true });
    expect(previewed.divergence).toBeUndefined();
    expect(previewed.walkedIn[SIDE]).toBeGreaterThanOrEqual(LINES);
    const edited = s.apply(edit);
    expect(edited.divergence).toBeUndefined();
    expect(edited.walkedIn[SIDE]).toBeGreaterThanOrEqual(LINES);
    expect(edited.walkedIn[DEFS]).toBeUndefined();
    const next = s.apply(mainLine(2, 5));
    expect(next.divergence).toBeUndefined();
    expect(Object.keys(next.walkedIn)).toEqual([MAIN_URI]);
  });

  it("walks the neighbour of a header whose change gives its lines to another scene", () => {
    const s = start();
    const { divergence, walkedIn, inverse } = s.apply({ uri: MAIN_URI, find: "scene Main3", replace: "branch Main3" });
    expect(divergence).toBeUndefined();
    expect(walkedIn[MAIN_URI]).toBeGreaterThanOrEqual(2 * LINES);
    const undone = s.apply(inverse);
    expect(undone.divergence).toBeUndefined();
    expect(undone.walkedIn[MAIN_URI]).toBeGreaterThanOrEqual(2 * LINES);
    const next = s.apply(mainLine(3, 7));
    expect(next.divergence).toBeUndefined();
    expect(next.walkedIn[MAIN_URI]).toBeLessThanOrEqual(ONE_SCENE);
  });

  it("compiles as a cold compile does when an edit moves the lines of every later scene", () => {
    const s = start();
    for (const preview of [true, false]) {
      const { divergence, walkedIn } = s.apply({
        uri: MAIN_URI,
        find: "  Main 1 says line 2.\n",
        replace: "  Main 1 says line 2.\n  One more.\n",
        preview,
      });
      expect(divergence).toBeUndefined();
      expect(Object.keys(walkedIn)).toEqual([MAIN_URI]);
    }
    const next = s.apply(mainLine(4, 9));
    expect(next.divergence).toBeUndefined();
    expect(next.walkedIn[MAIN_URI]).toBeLessThanOrEqual(ONE_SCENE);
  });

  it("still reuses unchanged records after a compile that failed before committing", () => {
    const s = start(project(`store v1 = 1\n\n${scenes("Main", SCENES)}`));
    const failed = s.apply({ uri: MAIN_URI, find: "store v1 = 1", replace: "store v1 = missingFn()" });
    expect(failed.divergence).toBeUndefined();
    for (const step of [
      { uri: MAIN_URI, find: "missingFn()", replace: "7", preview: true },
      { uri: MAIN_URI, find: "missingFn()", replace: "8" },
    ]) {
      const { divergence, walkedIn } = s.apply(step);
      expect(divergence).toBeUndefined();
      expect(Object.keys(walkedIn)).toEqual([MAIN_URI]);
      expect(walkedIn[MAIN_URI]).toBeLessThanOrEqual(2 + SCENES * 3);
    }
  });

  it("compiles as a cold compile does when scenes and other scripts change while the build keeps failing", () => {
    const s = start(project(`store v1 = 1\n\n${scenes("Main", SCENES)}`));
    for (const step of [
      { uri: MAIN_URI, find: "store v1 = 1", replace: "store v1 = missingFn()" },
      { uri: MAIN_URI, find: "  Main 2 says line 3.\n", replace: "  Main 2 says line 3.\n  One more.\n" },
      { uri: SIDE, find: "Side 1 says line 4.", replace: "Side 1 tells line 4." },
      mainLine(4, 6),
      mainLine(4, 7, true),
      { uri: MAIN_URI, find: "missingFn()", replace: "8" },
      { uri: SIDE, find: "Side 2 says line 4.", replace: "Side 2 tells line 4." },
    ]) {
      expect(s.apply(step).divergence, step.replace).toBeUndefined();
    }
  });

  it("walks every script again after another script was compiled as the root", () => {
    const s = start();
    s.compileRoot(SIDE);
    const { divergence, walkedIn } = s.apply(mainLine(1, 2));
    expect(divergence).toBeUndefined();
    expect(Object.keys(walkedIn).sort()).toEqual([MAIN_URI, DEFS, SIDE].sort());
    expect(Object.keys(s.apply(mainLine(1, 3)).walkedIn)).toEqual([MAIN_URI]);
  });

  it("walks the story of a run statement again only when its file changes", () => {
    const s = start(project(`run "helper"\n\n${scenes("Main", SCENES)}`));
    const elsewhere = s.apply(mainLine(3, 7));
    expect(elsewhere.divergence).toBeUndefined();
    expect(Object.keys(elsewhere.walkedIn)).toEqual([MAIN_URI]);
    const helper = s.apply({ uri: HELPER, find: "helped = 7", replace: "helped = 9" });
    expect(helper.divergence).toBeUndefined();
    expect(Object.keys(helper.walkedIn).filter((uri) => uri.startsWith(HELPER))).toHaveLength(1);
  });
});
