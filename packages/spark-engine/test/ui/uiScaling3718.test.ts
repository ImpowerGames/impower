import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { PageEntry } from "../../src/game/modules/ui/types/PageState";
import { createHarness, flattenMessages, normalizeMessages } from "./harness/uiTestHarness";
import { beatText } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///local/main.sd";

const config = (fields: string, layouts = `{ "textstream" }`) =>
  `override config.ui {\n  layouts_initial = ${layouts}\n${fields}\n}\n`;

const STORY = `scene start
  One.
  Two.
  choose
    + [Left.]
      Three.
    + [Right.]
      Four.
  end
end
`;

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program as SparkProgram;
}

function play(source: string) {
  const logged: { message: unknown; severity: string }[] = [];
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: (message: unknown, severity: string) => logged.push({ message, severity }),
    program: compile(source),
  } as never);
  const text = () => beatText(game.vm).trim();
  const page = () => game.module.ui.page.entries as PageEntry[];
  const tapTo = (shown: string) => {
    for (let i = 0; i < 12 && text() !== shown; i += 1) {
      game.clickedToContinue();
    }
    expect(text()).toBe(shown);
  };
  return { game, page, tapTo, logged };
}

const themeRequests = async (source: string) => {
  const h = createHarness(source);
  await h.ready;
  return flattenMessages(h.messages).filter((m: any) => m.method === "ui/theme");
};

describe("ui/theme carries normalized UI scaling settings (#3718)", () => {
  test("defaults match 1920x1080 height-matched scaling and omit root_text_size", async () => {
    const requests = await themeRequests(STORY);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.params.scale_with_screen_size).toBe(true);
      expect(request.params.reference_resolution).toEqual({ width: 1920, height: 1080 });
      expect(request.params.screen_match_mode).toBe("match");
      expect(request.params.match).toBe(1);
      expect(request.params.root_text_size).toBeUndefined();
    }
  });

  test("valid overrides are forwarded normalized and log nothing", async () => {
    const source = `${config(
      [
        "  scale_with_screen_size = false",
        "  reference_resolution = { width = 1280, height = 720 }",
        '  screen_match_mode = "expand"',
        "  match = 0.5",
      ].join("\n"),
    )}\n${STORY}`;
    const requests = await themeRequests(source);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.params.scale_with_screen_size).toBe(false);
      expect(request.params.reference_resolution).toEqual({ width: 1280, height: 720 });
      expect(request.params.screen_match_mode).toBe("expand");
      expect(request.params.match).toBe(0.5);
    }

    const h = play(source);
    h.game.start();
    h.tapTo("Two.");
    expect(h.logged).toEqual([]);
  });

  test("invalid runtime values log once per run and fall back or clamp safely", async () => {
    const source = `${config(
      [
        '  scale_with_screen_size = "yes"',
        "  reference_resolution = { width = 0, height = -720 }",
        '  screen_match_mode = "stretch"',
        "  match = 2.5",
      ].join("\n"),
    )}\n${STORY}`;
    const requests = await themeRequests(source);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.params.scale_with_screen_size).toBe(true);
      expect(request.params.reference_resolution).toEqual({ width: 1920, height: 1080 });
      expect(request.params.screen_match_mode).toBe("match");
      expect(request.params.match).toBe(1);
    }

    const h = play(source);
    h.game.start();
    h.tapTo("Two.");
    h.game.module.ui.loadTheme({});
    expect(h.logged.filter((l) => l.message === "ui.scale_with_screen_size must be true or false. Using true.")).toEqual([
      { message: "ui.scale_with_screen_size must be true or false. Using true.", severity: "warning" },
    ]);
    expect(h.logged.filter((l) => l.message === "ui.screen_match_mode must be match, expand or shrink. Using match.")).toEqual([
      { message: "ui.screen_match_mode must be match, expand or shrink. Using match.", severity: "warning" },
    ]);
    expect(h.logged.filter((l) => l.message === "ui.match must be a number between 0 and 1. Clamping to [0, 1].")).toEqual([
      { message: "ui.match must be a number between 0 and 1. Clamping to [0, 1].", severity: "warning" },
    ]);
    expect(h.logged.filter((l) => l.message === "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.")).toEqual([
      { message: "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.", severity: "warning" },
    ]);
  });

  test("negative match clamps to 0 and single invalid resolution axis falls back independently", async () => {
    const source = `${config(
      [
        "  reference_resolution = { width = 0, height = 720 }",
        "  match = -0.5",
      ].join("\n"),
    )}\n${STORY}`;
    const requests = await themeRequests(source);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.params.reference_resolution).toEqual({ width: 1920, height: 720 });
      expect(request.params.match).toBe(0);
    }
  });

  test("scalar non-table reference_resolution logs once and falls back to 1920x1080", async () => {
    const source = `${config('  reference_resolution = "1920x1080"')}\n${STORY}`;
    const requests = await themeRequests(source);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.params.reference_resolution).toEqual({ width: 1920, height: 1080 });
    }
    const h = play(source);
    h.game.start();
    h.tapTo("Two.");
    h.game.module.ui.loadTheme({});
    expect(
      h.logged.filter(
        (l) =>
          l.message ===
          "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.",
      ),
    ).toEqual([
      {
        message:
          "ui.reference_resolution width and height must be positive numbers. Using 1920x1080 fallback.",
        severity: "warning",
      },
    ]);
  });

  test("partial and empty reference_resolution tables inherit builtin defaults without warning", async () => {
    const partial = `${config("  reference_resolution = { width = 1280 }")}\n${STORY}`;
    for (const request of await themeRequests(partial)) {
      expect(request.params.reference_resolution).toEqual({ width: 1280, height: 1080 });
    }
    const hPartial = play(partial);
    hPartial.game.start();
    hPartial.tapTo("Two.");
    expect(hPartial.logged).toEqual([]);

    const empty = `${config("  reference_resolution = {}")}\n${STORY}`;
    for (const request of await themeRequests(empty)) {
      expect(request.params.reference_resolution).toEqual({ width: 1920, height: 1080 });
    }
    const hEmpty = play(empty);
    hEmpty.game.start();
    hEmpty.tapTo("Two.");
    expect(hEmpty.logged).toEqual([]);
  });
});

describe("scaling config is presentation, never game state (#3718)", () => {
  test("saves and checkpoints hold no scaling fields and load identically across scaling configs", () => {
    const configFor = (fields: string) => `${config(fields)}\n${STORY}`;
    const scaledFields = '  screen_match_mode = "expand"\n  scale_with_screen_size = true';
    const unscaledFields = '  screen_match_mode = "match"\n  scale_with_screen_size = false';
    const scaled = play(configFor(scaledFields));
    scaled.game.start();
    scaled.tapTo("Two.");
    const saved = scaled.game.saveHere();
    expect(saved).not.toBeNull();
    const loadUnder = (fields: string) => {
      const h = play(configFor(fields));
      expect(h.game.loadToResume(saved!.data)).toBe(true);
      h.game.start();
      return h;
    };
    const scaledLoaded = loadUnder(scaledFields);
    const unscaledLoaded = loadUnder(unscaledFields);
    expect(unscaledLoaded.page()).toEqual(scaledLoaded.page());
    expect(unscaledLoaded.game.module.ui.state).toEqual(scaledLoaded.game.module.ui.state);
    const checkpoints = Array.from(
      { length: scaled.game.checkpoints.length },
      (_, i) => scaled.game.checkpoints.getJson(i) ?? "",
    );
    for (const stored of [saved!.data, scaled.game.save(), ...checkpoints]) {
      expect(stored).not.toMatch(/scale_with_screen_size|reference_resolution|screen_match_mode|root_text_size/);
    }
  });

  test("scaling overrides leave the rest of the UI stream identical", async () => {
    const stream = async (fields: string) => {
      const h = createHarness(`${config(fields, `{ "textbox" }`)}\n${STORY}`);
      await h.ready;
      return JSON.stringify(
        normalizeMessages(
          flattenMessages(h.messages).map((m: any) =>
            m.method === "ui/theme"
              ? {
                  ...m,
                  params: {
                    ...m.params,
                    scale_with_screen_size: undefined,
                    reference_resolution: undefined,
                    screen_match_mode: undefined,
                    match: undefined,
                  },
                }
              : m,
          ),
        ),
      );
    };
    expect(await stream("  scale_with_screen_size = false")).toBe(
      await stream('  screen_match_mode = "shrink"\n  reference_resolution = { width = 1280, height = 720 }'),
    );
  });
});
