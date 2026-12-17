import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { FastTier } from "../../src/compiler/classes/FastTier";
import { FAST_TIER_ORIGIN } from "../../src/compiler/types/DiagnosticOrigin";
import type { SparkDiagnostic } from "../../src/compiler/types/SparkDiagnostic";
import { TOP_LEVEL_STATEMENT_MESSAGE } from "../../src/compiler/utils/declarationOnly";
import { LOCAL_OUTSIDE_FLOW_MESSAGE } from "../../src/compiler/utils/declarationPlacement";
import { describeDiagnostic, FastTierCompiler } from "./luauSyntaxParity";

const ROOT = "file:///project/";
const MAIN = `${ROOT}main.sd`;
const OTHER = `${ROOT}other.sd`;

type Texts = Map<string, string>;

const quietly = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const cold = (texts: Texts, config: object = {}) => {
  const compiler = new FastTierCompiler();
  compiler.configure({
    ...config,
    files: [...texts].map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.slice(uri.lastIndexOf("/") + 1).replace(/\.sd$/, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  } as never);
  const { program } = quietly(() => compiler.compile({ textDocument: { uri: MAIN } } as never));
  return { compiler, program };
};

const languageServerOf = (texts: Texts) => {
  const tier = cold(texts).compiler.languageServerTier();
  for (const [uri, text] of texts) {
    tier.documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
    tier.diagnostics(uri);
  }
  return {
    tier,
    reported: (uri: string) => tier.diagnostics(uri)!.diagnostics.map((d) => describeDiagnostic(uri, d)).sort(),
    replace(uri: string, find: string, by: string) {
      const document = tier.documents.get(uri)!;
      const text = document.getText();
      const from = text.lastIndexOf(find);
      expect(from, find).toBeGreaterThanOrEqual(0);
      const range = { start: document.positionAt(from), end: document.positionAt(from + find.length) };
      quietly(() => tier.documents.update({ textDocument: { uri, version: document.version + 1 }, contentChanges: [{ range, text: by }] }));
      texts.set(uri, text.slice(0, from) + by + text.slice(from + find.length));
      expect(tier.documents.get(uri)!.getText()).toBe(texts.get(uri));
    },
  };
};

const messageOf = ({ message }: SparkDiagnostic) => (typeof message === "string" ? message : message.value);

const bothThreads = (main: string, other?: string) => {
  const texts: Texts = new Map([[MAIN, main], ...(other === undefined ? [] : ([[OTHER, other]] as [string, string][]))]);
  const shown = (d: SparkDiagnostic) => `${d.range.start.line}:${d.range.start.character} ${d.code} ${messageOf(d)}`;
  const { compiler, program } = cold(texts);
  const compiled = program.diagnostics?.[MAIN] ?? [];
  const tier = languageServerOf(texts).tier;
  return {
    program: compiled.map((d) => ({ origin: d.origin, shown: shown(d) })),
    compile: (compiler.fastTierOf.get(MAIN) ?? []).map(shown),
    languageServer: tier.diagnostics(MAIN)!.diagnostics.map(shown),
  };
};

describe("the language server's thread reports an edited script's lowering diagnostics and own lints as a cold compile does (#3402)", () => {
  const SCRIPTS = ["main.sd", "scripts/definitions.sd"];
  const EDITS: [uri: string, label: string, find: string, by: string][] = [
    ["main.sd", "a story word", "A CRASH of thunder.", "A CRASH of lightning."],
    ["main.sd", "an unfinished interpolation", "A CRASH of lightning.", "A CRASH of {1 +} lightning."],
    ["main.sd", "a portrait look", "[[hero_concerned:gloves]]", "[[hero_tired:gloves]]"],
    ["main.sd", "a function with an unused local and an unfinished value", "  end\nend\n", "  end\nend\n\nfunction tally_up()\n  local unused = 1\n  local n = 1 +\nend\n"],
    ["main.sd", "a statement outside every scene", "\nfunction tally_up()", "\nThe house is quiet.\n\nfunction tally_up()"],
    ["main.sd", "the closer of the last block", "  local n = 1 +\nend\n", "  local n = 1 +\n"],
    ["main.sd", "the closer put back", "  local n = 1 +\n", "  local n = 1 + 2\n  return n\nend\n"],
    ["main.sd", "the interpolation finished", "{1 +}", "{1 + 1}"],
    ["scripts/definitions.sd", "a define property", '  height = "100%"', "  height = 90%"],
    ["scripts/definitions.sd", "an unterminated string in a define property", "  height = 90%", "  height = \"90%"],
    ["scripts/definitions.sd", "the define's closing brace", "  height = \"90%\n}", "  height = 90%\n"],
    ["scripts/definitions.sd", "the brace put back", "  height = 90%\n", "  height = 90%\n}\n"],
  ];

  test("after each edit of a sequence in the preview fixture, with statement reuse on", () => {
    const texts: Texts = new Map(
      [...buildPreviewFixture().files].filter(([path]) => path.endsWith(".sd")).map(([path, text]) => [`${ROOT}${path}`, text as string]),
    );
    const server = languageServerOf(texts);
    const kinds = new Set<string>();
    let served = 0;
    for (const [path, label, find, by] of EDITS) {
      const uri = `${ROOT}${path}`;
      server.replace(uri, find, by);
      const { compiler } = cold(texts);
      for (const script of SCRIPTS) {
        expect(server.reported(`${ROOT}${script}`), `${label}: ${script}`).toEqual(compiler.fastTierFor(`${ROOT}${script}`));
      }
      for (const d of compiler.fastTierOf.get(uri) ?? []) kinds.add(String(d.code));
      served += server.tier.documents.memoStats(uri)!.served;
    }
    expect([...kinds]).toEqual(expect.arrayContaining(["lowering", "top-level-statement", "SyntaxError", "LocalUnused"]));
    expect(served).toBeGreaterThan(1000);
  }, 600_000);
});

describe("the language server's thread keeps a script's lowering only while it is asked for (#3402)", () => {
  const SCENE = "\nscene start\n  Hi.\nend\n";
  const opened = (uri: string, text: string, languageId = "sparkdown") => {
    const tier = new FastTier();
    tier.documents.add({ textDocument: { uri, languageId, version: 1, text } });
    return tier;
  };
  const codes = (tier: FastTier, uri: string) => tier.diagnostics(uri)!.diagnostics.map((d) => d.code);
  const retype = (tier: FastTier, text: string) => {
    const document = tier.documents.get(MAIN)!;
    const end = document.positionAt(document.getText().length);
    tier.documents.update({ textDocument: { uri: MAIN, version: document.version + 1 }, contentChanges: [{ range: { start: { line: 0, character: 0 }, end }, text }] });
  };

  test("the first request lowers it, an edit keeps it, and a release drops it until the next request", () => {
    const tier = opened(MAIN, `Hello there.\n${SCENE}`);
    expect(tier.isReady(MAIN)).toBe(false);
    retype(tier, `Hello again.\n${SCENE}`);
    expect(tier.documents.memoStats(MAIN)!.topLevelAt).toEqual([]);
    expect(codes(tier, MAIN)).toEqual(["top-level-statement"]);
    expect(tier.isReady(MAIN)).toBe(true);
    tier.release(MAIN);
    expect(tier.isReady(MAIN)).toBe(false);
    retype(tier, `function f()\n  return 1\nend\n${SCENE}`);
    expect(codes(tier, MAIN)).toEqual([]);
    retype(tier, `Hello there.\n${SCENE}`);
    expect(codes(tier, MAIN)).toEqual(["top-level-statement"]);
  });

  test("a Luau file has no statements outside scenes and is not lowered", () => {
    const util = `${ROOT}util.luau`;
    const tier = opened(util, "local x = 1\nprint(x)\nreturn x\n", "luau");
    expect(codes(tier, util)).toEqual([]);
    expect(tier.isReady(util)).toBe(false);
  });

  test("the builtin type names arriving after a script was lowered are used for it, as the compile uses them", () => {
    const texts: Texts = new Map([[MAIN, `store character = 1\n${SCENE}`]]);
    const { compiler } = cold(texts, { useBuiltinsPrelude: true });
    const compiled = compiler.fastTierFor(MAIN);
    const names = compiler.builtinTypeNames();
    expect(names).toContain("character");
    const tier = opened(MAIN, texts.get(MAIN)!);
    const shown = () => tier.diagnostics(MAIN)!.diagnostics.map((d) => describeDiagnostic(MAIN, d)).sort();
    expect(shown()).not.toEqual(compiled);
    tier.useLoweringTypeNames(new Set(names));
    expect(shown()).toEqual(compiled);
  });
});

describe("each diagnostic of one script is reported once (#3402)", () => {
  test("an unterminated string in a define property", () => {
    const { program, compile, languageServer } = bothThreads('define character.hero {\n  name = "abc\n}\n\nscene start\n  Hi.\nend\n');
    const malformed = ["1:9 validation Malformed string; did you forget to finish it?"];
    expect(languageServer.filter((d) => /Malformed string/.test(d))).toEqual(malformed);
    expect(compile).toEqual(languageServer);
    expect(program.filter(({ shown }) => /Malformed string/.test(shown))).toEqual([{ origin: FAST_TIER_ORIGIN, shown: malformed[0] }]);
  });

  test("a top-level statement that is no declaration", () => {
    const { program, compile, languageServer } = bothThreads("Hello there.\n\nscene start\n  Hi.\nend\n");
    const expected = [`0:0 top-level-statement ${TOP_LEVEL_STATEMENT_MESSAGE}`];
    expect(languageServer).toEqual(expected);
    expect(compile).toEqual(expected);
    expect(program).toEqual([{ origin: FAST_TIER_ORIGIN, shown: expected[0] }]);
  });

  test("a top-level `local`, whose own message stands for the top-level statement's", () => {
    const { program, compile, languageServer } = bothThreads("local x = 1\n\nscene start\n  Hi.\nend\n");
    const messages = [LOCAL_OUTSIDE_FLOW_MESSAGE];
    const placement = (shown: readonly string[]) => shown.map((d) => d.split(" ").slice(2).join(" "));
    expect(placement(languageServer)).toEqual(messages);
    expect(placement(compile)).toEqual(messages);
    expect(placement(program.map(({ shown }) => shown))).toEqual(messages);
  });

  test("the script's own lints come from the fast tier, and a lint that reads every script from the compile alone", () => {
    const { program, compile, languageServer } = bothThreads("function f()\n  local unused = 1\nend\n\nscene start\n  Hi.\nend\n");
    expect(languageServer.map((d) => d.split(" ")[1])).toEqual(["LocalUnused"]);
    expect(compile).toEqual(languageServer);
    expect(program.map(({ origin, shown }) => [origin, shown.split(" ")[1]])).toEqual([
      [FAST_TIER_ORIGIN, "LocalUnused"],
      ["lints", "FunctionUnused"],
    ]);
  });
});

describe("a lowering diagnostic a validator withdraws is left to the compile (#3402)", () => {
  const SCENE = "\nscene start\n  Hi.\nend\n";
  const KEYFRAMES = "  keyframes {\n    (from) { eyes { state = \"open\" } }\n    { offset = 1, eyes = { state = \"closed\" } }\n  }\n";
  const mixedIn = (shown: readonly string[]) => shown.filter((d) => /cannot be mixed/.test(d));

  test("mixed keyframes of a morph that extends nothing", () => {
    const { program, compile, languageServer } = bothThreads(`define morph.blink {\n  method = \"match\"\n${KEYFRAMES}}\n${SCENE}`);
    expect(mixedIn(languageServer)).toEqual([]);
    expect(mixedIn(compile)).toEqual([]);
    const reported = program.filter(({ shown }) => /cannot be mixed/.test(shown));
    expect(reported).toEqual([{ origin: "parse", shown: expect.stringContaining(" keyframes-mixed ") }]);
  });

  test("mixed keyframes of a morph that inherits `trigger = change` from another script's morph", () => {
    const { program, compile, languageServer } = bothThreads(
      `define morph.blink as base {\n${KEYFRAMES}}\n${SCENE}`,
      "define morph.base {\n  method = \"match\"\n  timing {\n    trigger = \"change\"\n  }\n}\n",
    );
    expect(mixedIn(languageServer)).toEqual([]);
    expect(mixedIn(compile)).toEqual([]);
    expect(mixedIn(program.map(({ shown }) => shown))).toEqual([]);
    expect(program.length).toBeGreaterThan(0);
  });
});
