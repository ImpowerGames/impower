import { describe, expect, it, vi } from "vitest";
import { CONFIG, type ProjectStep, projectSession, quiet, stable } from "./incrementalOracleHarness";
import { MAIN_URI, programCompiler, scriptFiles } from "./programHarness";

const SIDE = "inmemory:///scripts/side.sd";
const DEFS = "inmemory:///scripts/defs.sd";
const HELPER = "inmemory:///helper.luau";
const HUD = "inmemory:///scripts/hud.sd";
const RUNNER = "inmemory:///scripts/runner.sd";
const EMPTY = "inmemory:///scripts/empty.sd";

const SCENES = 6;
const LINES = 20;
const ONE_SCENE = 2 * LINES - 1;

const KEYFRAMES = '  keyframes {\n    (from) { eyes { state = "open" } }\n    { offset = 1, eyes = { state = "closed" } }\n  }\n';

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
    codesIn: (uri: string) => quiet(() => (session.c.compile().program.diagnostics?.[uri] ?? []).map((d) => d.code)),
    context: () => quiet(() => stable(session.c.compile().program.context)),
    coldContext: () => quiet(() => stable(programCompiler(session.texts, CONFIG).compile().program.context)),
    relower: () => vi.spyOn((session.c.compiler as any)._story, "relowerMemos"),
    remove(uri: string) {
      const [file] = scriptFiles({ [uri]: session.texts[uri]! });
      session.c.compiler.removeFile({ file } as never);
      delete session.texts[uri];
      return () => {
        session.c.compiler.addFile({ file } as never);
        session.texts[uri] = file!.text;
      };
    },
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
    const again = s.apply({ uri: SIDE, find: "Side 2 says line 3.", replace: "Side 2 tells line 3." });
    expect(again.divergence).toBeUndefined();
    expect(again.walkedIn[SIDE]).toBeLessThanOrEqual(ONE_SCENE);
  });

  it("keeps the definitions and the diagnostics of the scripts it reuses", () => {
    const s = start({
      ...project(),
      [SIDE]: `${scenes("Side", 2)}\ndefine morph.blink {\n${KEYFRAMES}}\n`,
    });
    for (const line of [7, 8]) {
      const { divergence, walkedIn } = s.apply(mainLine(3, line));
      expect(divergence).toBeUndefined();
      expect(Object.keys(walkedIn)).toEqual([MAIN_URI]);
    }
    expect(s.codesIn(SIDE)).toContain("keyframes-mixed");
    expect(s.context()).toContain("Hero");
    expect(s.context()).toBe(s.coldContext());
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

  it("walks a script edited during a failed compile again until a compile commits", () => {
    const s = start(project(`store v1 = 1\n\n${scenes("Main", SCENES)}`));
    s.apply({ uri: MAIN_URI, find: "store v1 = 1", replace: "store v1 = missingFn()" });
    s.apply({ uri: SIDE, find: "Side 1 says line 4.", replace: "Side 1 tells line 4." });
    const fixed = s.apply({ uri: MAIN_URI, find: "missingFn()", replace: "8" });
    expect(fixed.divergence).toBeUndefined();
    expect(Object.keys(fixed.walkedIn).sort()).toEqual([MAIN_URI, SIDE].sort());
    expect(Object.keys(s.apply(mainLine(1, 2)).walkedIn)).toEqual([MAIN_URI]);
  });

  it("walks every script again after another script was compiled as the root", () => {
    const s = start();
    s.compileRoot(SIDE);
    const { divergence, walkedIn } = s.apply(mainLine(1, 2));
    expect(divergence).toBeUndefined();
    expect(Object.keys(walkedIn).sort()).toEqual([MAIN_URI, DEFS, SIDE].sort());
    expect(Object.keys(s.apply(mainLine(1, 3)).walkedIn)).toEqual([MAIN_URI]);
  });

  for (const preview of [false, true]) {
    it(`compiles as a cold compile does when ${preview ? "a preview" : "an edit"} declares a name that a reused script's local has`, () => {
      const quietLines = Array.from({ length: LINES }, (_, i) => `    A quiet line, number ${i}.`);
      const s = start({
        ...project(),
        [SIDE]: ["scene Reader", "  if gold > 0 then", "    Line one.", ...quietLines, "    local here = 2", "    Here {here}.", "  end", "end", ""].join("\n"),
      });
      s.apply({ uri: SIDE, find: "Line one.", replace: "Line one!" });
      s.apply({ uri: SIDE, find: "Line one!", replace: "Line one?" });
      const relower = s.relower();
      const declared = s.apply({ uri: DEFS, find: "store gold = 1", replace: "store gold = 1\nstore here = 1", preview });
      expect(relower).toHaveBeenCalled();
      expect(declared.divergence).toBeUndefined();
      expect(s.apply(mainLine(2, 5)).divergence).toBeUndefined();
    });
  }

  it("compiles as a cold compile does after a script is removed from the project and after it is restored", () => {
    const s = start();
    const restore = s.remove(SIDE);
    const without = s.apply(mainLine(1, 2));
    expect(without.divergence).toBeUndefined();
    expect(Object.keys(without.walkedIn).sort()).toEqual([MAIN_URI, DEFS].sort());
    restore();
    const again = s.apply(mainLine(1, 3));
    expect(again.divergence).toBeUndefined();
    expect(Object.keys(again.walkedIn).sort()).toEqual([MAIN_URI, DEFS, SIDE].sort());
    expect(Object.keys(s.apply(mainLine(1, 4)).walkedIn)).toEqual([MAIN_URI]);
  });

  it("walks a script holding a layout or a run statement on every compile, and an empty script on none", () => {
    const s = start({
      ...project(),
      [HUD]: 'layout hud {\n  text "{gold}"\n}\n',
      [RUNNER]: 'scene Runs\n  run "helper"\n  It ran.\nend\n',
      [EMPTY]: "",
    });
    const walkedScripts = (walkedIn: Record<string, number>) =>
      Object.keys(walkedIn).filter((uri) => !uri.startsWith(HELPER)).sort();
    for (const step of [mainLine(3, 7, true), mainLine(3, 7), mainLine(4, 2)]) {
      const { divergence, walkedIn } = s.apply(step);
      expect(divergence).toBeUndefined();
      expect(walkedScripts(walkedIn)).toEqual([MAIN_URI, HUD, RUNNER].sort());
    }
    const changed = s.apply({ uri: HUD, find: "{gold}", replace: "{gold} coins" });
    expect(changed.divergence).toBeUndefined();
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
