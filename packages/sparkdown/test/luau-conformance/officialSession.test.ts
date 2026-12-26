import { afterEach, describe, expect, test, vi } from "vitest";
import { OFFICIAL_CASES } from "./officialCases";
import {
  checkOfficialLuau,
  checkWithOfficialLuau,
  closeOfficialSession,
  loadOfficialDefinitions,
  OfficialSession,
  type OfficialCheckResult,
  type OfficialSelector,
} from "./officialCheck";
import {
  FixtureFailure,
  fixtureBuildProblems,
  fixturePin,
  OfficialFixture,
  readFixtureBuild,
  readFixtureFile,
} from "./officialFixture";
import {
  runPortedCase,
  type PortedCase,
  type PortedCheck,
} from "./typecheck/portedCases";
import {
  createLuauCheckSession,
  type LuauCheckSession,
} from "./typecheckTestHarness";

const changedFlags = () =>
  OfficialFixture.open().call<string[]>("changedFlags");

const failureOf = (run: () => unknown): FixtureFailure => {
  try {
    run();
  } catch (error) {
    if (error instanceof FixtureFailure) return error;
    throw error;
  }
  throw new Error("nothing failed");
};

const runOfficially = (c: PortedCase) => {
  vi.stubEnv("LUAU_OFFICIAL_AREAS", "synthetic");
  const skip = vi.fn();
  runPortedCase("synthetic", c, skip, checkOfficialLuau);
  expect(skip).not.toHaveBeenCalled();
};

const codes = (result: OfficialCheckResult) =>
  result.diagnostics.map((d) => d.code);

let shared: LuauCheckSession | undefined;
const checkShared = (
  source: string,
  options: Parameters<typeof checkWithOfficialLuau>[1] = {},
) => {
  shared ??= createLuauCheckSession();
  return checkWithOfficialLuau(source, { session: shared, ...options });
};

afterEach(() => {
  closeOfficialSession();
  shared = undefined;
  vi.unstubAllEnvs();
});

const TWO_ALIASES = `
    type A = { x: number }
    local a: A = { x = 1 }
    local b = { a = a, n = 5, s = "hi" }
`;

describe("flags and limits stay inside the case that sets them", () => {
  const settings = {
    flags: { DebugLuauMagicTypes: true },
    limits: { LuauTypeInferRecursionLimit: 7 },
  };
  const settingNames = ["DebugLuauMagicTypes", "LuauTypeInferRecursionLimit"];
  const FIXTURE_FLAGS = [
    "DebugLuauAlwaysShowConstraintSolvingIncomplete",
    "DebugLuauFreezeArena",
  ];

  test("they apply while the session is open and are undone when it closes", () => {
    const session = new OfficialSession(settings);
    expect(changedFlags().sort()).toEqual([...FIXTURE_FLAGS, ...settingNames]);
    session.dispose();
    expect(changedFlags()).toEqual([]);
  });

  test("a case whose expectation fails leaves none behind", () => {
    expect(() =>
      runOfficially({
        name: "wrong expectation",
        fixture: "Fixture",
        ...settings,
        source: "local x = 1",
        expect: [{ errors: 3 }],
      }),
    ).toThrow("expected 3 errors");
    expect(changedFlags()).toEqual([]);
  });

  test("a case that Luau stops with an internal error leaves none behind", () => {
    const ice: PortedCase = {
      name: "luau_ice",
      fixture: "Fixture",
      source: "local a: _luau_ice = 55",
      expect: [{ error: 0, code: "UnknownSymbol" }],
    };
    expect(failureOf(() => runOfficially({ ...ice, ...settings })).kind).toBe(
      "internal-error",
    );
    expect(changedFlags()).toEqual([]);
    const { name: _name, fixture, ...check } = ice;
    expect(
      failureOf(() =>
        runOfficially({
          name: "luau_ice in a later check",
          fixture,
          shareFixture: true,
          ...settings,
          checks: [{ source: "local x = 1", expect: [] }, check as PortedCheck],
        }),
      ).kind,
    ).toBe("internal-error");
    expect(changedFlags()).toEqual([]);
    runOfficially(ice);
  });

  test("a limit takes any 32-bit integer, and nothing else", () => {
    for (const LuauTarjanChildLimit of [-(2 ** 31), -1, 0, 2 ** 31 - 1]) {
      const session = new OfficialSession({ limits: { LuauTarjanChildLimit } });
      expect(changedFlags()).toContain("LuauTarjanChildLimit");
      session.dispose();
      expect(changedFlags()).toEqual([]);
    }
    for (const LuauTarjanChildLimit of [2 ** 31, -(2 ** 31) - 1, 1.5, NaN]) {
      expect(
        failureOf(
          () => new OfficialSession({ limits: { LuauTarjanChildLimit } }),
        ).message,
      ).toContain("not a limit");
      expect(changedFlags()).toEqual([]);
    }
  });

  test("a case of several checks leaves none behind, whichever check ends it", () => {
    const right: PortedCheck = { source: "local x = 1", expect: [{ errors: 0 }] };
    const wrong: PortedCheck = { source: "local x = 1", expect: [{ errors: 3 }] };
    const guarded: PortedCheck = { ...right, doesNotPassNewSolver: true };
    const run = (...checks: PortedCheck[]) =>
      runOfficially({
        name: "several checks",
        fixture: "Fixture",
        shareFixture: true,
        ...settings,
        checks,
      });
    expect(() => run(wrong, right)).toThrow("expected 3 errors");
    expect(changedFlags()).toEqual([]);
    run(right, guarded);
    expect(changedFlags()).toEqual([]);
    run(right, right);
    expect(changedFlags()).toEqual([]);
  });

  test("a case that fails a Luau assertion leaves none behind", () => {
    const session = new OfficialSession(settings);
    failureOf(() => session.call("failAssertion"));
    expect(changedFlags()).toEqual([]);
  });

  test("opening a session closes one that was left open", () => {
    const left = new OfficialSession(settings);
    const next = new OfficialSession();
    expect(changedFlags().sort()).toEqual(FIXTURE_FLAGS);
    expect(left.isOpen).toBe(false);
    expect(failureOf(() => left.check("MainModule")).message).toContain(
      "this session has been disposed",
    );
    next.dispose();
  });

  test("a flag or limit Luau does not have is refused, and nothing it came with stays set", () => {
    for (const options of [
      { flags: { DebugLuauMagicTypes: true, LuauNoSuchFlag: true } },
      { ...settings, limits: { LuauNoSuchLimit: 1 } },
    ]) {
      const failure = failureOf(() => new OfficialSession(options));
      expect(failure.kind).toBe("request");
      expect(failure.message).toMatch(/Luau has no (flag|limit) LuauNoSuch/);
      expect(changedFlags()).toEqual([]);
    }
  });

  test("the old solver is refused", () => {
    const flags = { DebugLuauForceOldSolver: true };
    expect(
      failureOf(() => checkWithOfficialLuau("local x = 1", { flags })).message,
    ).toContain("would run Luau's old solver");
    expect(() => loadOfficialDefinitions("declare x: number", { flags })).toThrow(
      "would run Luau's old solver",
    );
    expect(changedFlags()).toEqual([]);
  });
});

describe("a failed Luau assertion", () => {
  const tooComplicated: PortedCase = {
    name: "limits that stop the builtin definitions from loading",
    fixture: "BuiltinsFixture",
    limits: { LuauTarjanChildLimit: 1, LuauTypeInferIterationLimit: 1 },
    source: "local x = 1",
    expect: [],
  };

  test("fails its own case with Luau's message, and the next case runs", () => {
    const failure = failureOf(() => runOfficially(tooComplicated));
    expect(failure.kind).toBe("assertion");
    expect(failure.message).toMatch(
      /loadResult\.success \(BuiltinDefinitions\.cpp:\d+, registerBuiltinGlobals\)/,
    );
    runOfficially({
      name: "the next case",
      fixture: "BuiltinsFixture",
      source: "local x = math.abs(1)",
      expect: [{ errors: 0 }, { type: "x", equals: "number" }],
    });
  });

  test("does not happen once the frontend is loaded before the limits, as upstream does it", () => {
    runOfficially({ ...tooComplicated, frontendFirst: true });
  });

  test("discards the instance, so its session and types answer nothing more", () => {
    const result = checkShared("local x = 1");
    const x = result.find({ type: "x" });
    const session = shared!.official!;
    failureOf(() => session.call("failAssertion"));
    expect(session.isOpen).toBe(false);
    expect(failureOf(() => x.print()).kind).toBe("request");
  });
});

describe("a check that runs out of time", () => {
  test("fails with the module's name, discards the instance and closes a shared session", () => {
    checkShared("local x = 1");
    const session = shared!.official!;
    session.call("timeLimit", "0");
    const failure = failureOf(() =>
      checkShared("local x = 2", { module: "game/A" }),
    );
    expect(failure.kind).toBe("time-limit");
    expect(failure.message).toContain("game/A");
    expect(session.isOpen).toBe(false);
    expect(failureOf(() => checkShared("local x = 3")).message).toContain(
      "this session has been disposed",
    );
    expect(checkWithOfficialLuau("local x = 4").typeOf("x")).toBe("number");
  });
});

describe("a shared session answers for the options of each check", () => {
  const REASSIGNED = "local x: number = 1\nx = true\nreturn {}";
  const named = { module: "game/A" };

  test("a check without a mode is strict, also after a nonstrict one", () => {
    checkShared("local a = 1", { mode: "nonstrict" });
    expect(codes(checkShared(REASSIGNED, named))).toEqual(["TypeMismatch"]);
  });

  test("an unchanged module is checked again when only the mode changes", () => {
    const inMode = (mode: "strict" | "nonstrict") =>
      codes(checkShared(REASSIGNED, { ...named, mode }));
    expect(inMode("nonstrict")).toEqual([]);
    expect(inMode("strict")).toEqual(["TypeMismatch"]);
    expect(inMode("nonstrict")).toEqual([]);
  });

  test("an unchanged dependency is checked again when only the mode changes", () => {
    const modules = (mode: "strict" | "nonstrict") =>
      checkShared("local A = require(game.A)", {
        fixture: "BuiltinsFixture",
        module: "game/Main",
        moduleSources: { "game/A": REASSIGNED },
        mode,
      }).diagnostics.map((d) => [d.module, d.code]);
    expect(modules("nonstrict")).toEqual([]);
    expect(modules("strict")).toEqual([["game/A", "TypeMismatch"]]);
  });

  test("an unchanged module is checked again when only its source type changes", () => {
    const required = (type?: "module" | "script") =>
      codes(
        checkShared("local M = require(game.M)", {
          fixture: "BuiltinsFixture",
          module: "game/Main",
          moduleSources: { "game/M": "return 1" },
          ...(type ? { sourceTypes: { "game/M": type } } : {}),
        }),
      );
    expect(required("module")).toEqual([]);
    expect(required("script")).toEqual(["IllegalRequire"]);
    expect(required()).toEqual([]);
  });

  test("an unchanged module is checked again when a definition, a setup or the kept graphs change", () => {
    const named = (options = {}) =>
      checkShared("local x = foo\nlocal y: BadCyclicUnion", {
        module: "game/A",
        ...options,
      });
    expect(codes(named())).toEqual(["UnknownSymbol", "UnknownSymbol"]);
    expect(codes(named({ definitions: ["declare foo: number"] }))).toEqual([
      "UnknownSymbol",
    ]);
    const complete = named({ setup: ["cyclicUnion"] });
    expect(codes(complete)).toEqual([]);
    expect(complete.typeOf("x")).toBe("number");
    named({ retainFullTypeGraphs: false });
    expect(named().typeOf("x")).toBe("number");
  });

  test("a module is checked again when a source it could not find arrives", () => {
    const check = (moduleSources: Record<string, string>) =>
      codes(
        checkShared("local M = require(game.M)", {
          fixture: "BuiltinsFixture",
          module: "game/Main",
          moduleSources,
        }),
      );
    expect(check({})).toEqual(["UnknownRequire"]);
    expect(check({ "game/M": "return 1" })).toEqual([]);
  });

  test("the first check of the main module leaves a module checked before it alone, also after a clear", () => {
    const fixture = "BuiltinsFixture";
    const checkBoth = () => [
      codes(checkShared(REASSIGNED, { ...named, fixture })),
      codes(checkShared("local A = require(game.A)", { fixture })),
    ];
    expect(checkBoth()).toEqual([["TypeMismatch"], []]);
    shared!.official!.call("clear");
    expect(checkBoth()).toEqual([["TypeMismatch"], []]);
  });

  test("a source type for a module without a source in the check is refused", () => {
    const source = "local M = require(game.M)";
    const options = { fixture: "BuiltinsFixture", module: "game/Main" };
    checkShared(source, {
      ...options,
      moduleSources: { "game/M": "return 1" },
      sourceTypes: { "game/M": "script" },
    });
    expect(() =>
      checkShared(source, { ...options, sourceTypes: { "game/M": "module" } }),
    ).toThrow(
      "sourceTypes names modules this check gives no source for: game/M",
    );
    expect(
      codes(
        checkShared(source, {
          ...options,
          sourceTypes: { "game/Main": "module" },
        }),
      ),
    ).toEqual(["IllegalRequire"]);
  });

  test("options that are refused open no session, set no flag and close no other session", () => {
    const other = new OfficialSession();
    for (const refused of [
      { sourceTypes: { "game/M": "module" as const } },
      { moduleSources: { MainModule: "return 1" } },
    ]) {
      const session = createLuauCheckSession();
      expect(() =>
        checkWithOfficialLuau("local x = 1", {
          session,
          fixture: "BuiltinsFixture",
          flags: { DebugLuauMagicTypes: true },
          ...refused,
        }),
      ).toThrow();
      expect(session.official === undefined).toBe(true);
      expect(other.isOpen).toBe(true);
      expect(changedFlags()).not.toContain("DebugLuauMagicTypes");
    }
    other.dispose();
  });

  test("a module may have the name of an object's own method", () => {
    const requiring = checkShared("local M = require(game.toString)", {
      fixture: "BuiltinsFixture",
      module: "game/constructor",
      moduleSources: { "game/toString": "return 1", toString: "return 2" },
    });
    expect(codes(requiring)).toEqual([]);
    const entry = checkShared("local x: number = 'a'", { module: "valueOf" });
    expect(codes(entry)).toEqual(["TypeMismatch"]);
    expect(() =>
      entry.diagnostics[0]!.fields!({ toString: {} }),
    ).toThrow("diagnostic field toString is not a type or type pack");
  });

  test("only own enumerable sources count, as in the TypeScript harness", () => {
    const moduleSources: Record<string, string> = {};
    Object.defineProperty(moduleSources, "game/M", { value: "return 1" });
    expect(
      codes(checkShared("local x = 1", { module: "game/M", moduleSources })),
    ).toEqual([]);
    const sourceTypes = { "game/M": "module" as const };
    expect(() =>
      checkShared("local x = 1", { moduleSources, sourceTypes }),
    ).toThrow("no source for: game/M");
  });

  test("clearing the modules drops their sources and source types, and keeps the globals", () => {
    const check = (options = {}) =>
      codes(
        checkShared("local M = require(game.M)\nlocal n: number = foo", {
          module: "game/Main",
          ...options,
        }),
      );
    const moduleSources = { "game/M": "return 1" };
    expect(
      check({
        fixture: "BuiltinsFixture",
        definitions: ["declare foo: number"],
        moduleSources,
        sourceTypes: { "game/M": "script" },
      }),
    ).toEqual(["IllegalRequire"]);
    expect(check({ clearModules: true })).toEqual(["UnknownRequire"]);
    expect(check({ moduleSources })).toEqual([]);
  });

  test("an internal error leaves the session open, and a failed assertion does not", () => {
    checkShared("local a = 1", {
      definitions: ["declare foo: number"],
      flags: { DebugLuauMagicTypes: true },
    });
    expect(
      failureOf(() => checkShared("local a: _luau_ice = 55")).kind,
    ).toBe("internal-error");
    expect(checkShared("local x = foo").typeOf("x")).toBe("number");
    failureOf(() => shared!.official!.call("failAssertion"));
    expect(failureOf(() => checkShared("local x = foo")).message).toContain(
      "this session has been disposed",
    );
  });

  test("the nonstrict fixture declares its globals at each check and is nonstrict in the main module only, as upstream's is", () => {
    const options = { fixture: "NonStrictTypeCheckerFixture" };
    const definitions = ["declare function abs(s: string): string"];
    expect(
      codes(
        checkShared("local x: string = abs('hello')", {
          ...options,
          definitions,
        }),
      ),
    ).toEqual(["CheckedFunctionCallError"]);
    const named = { ...options, module: "game/A" };
    expect(codes(checkShared(REASSIGNED, named))).toEqual(["TypeMismatch"]);
    expect(
      codes(checkShared(REASSIGNED, { ...named, mode: "nonstrict" })),
    ).toEqual([]);
    expect(codes(checkShared(REASSIGNED, options))).toEqual([]);
  });

  test("another fixture, flag or limit is refused, and repeating them is not", () => {
    const options = {
      fixture: "BuiltinsFixture",
      flags: { DebugLuauMagicTypes: true },
      limits: { LuauTypeInferRecursionLimit: 100 },
    };
    checkShared("local a = 1", options);
    expect(checkShared("local b = math.abs(1)", options).diagnostics).toEqual(
      [],
    );
    for (const [key, change] of Object.entries({
      fixture: { fixture: "Fixture" },
      flags: { flags: { DebugLuauMagicTypes: false } },
      limits: { limits: {} },
      frontendFirst: { frontendFirst: true as const },
    }))
      expect(() => checkShared("local c = 1", change)).toThrow(
        `shared fixture session cannot change ${key}`,
      );
  });
});

describe("an error's index in a case that ignores missing annotations", () => {
  test("counts the errors that are left, in every kind of selector", () => {
    const c: PortedCase = {
      name: "ignored annotation before a mismatch",
      fixture: "Fixture",
      flags: { DebugLuauWarnOnUnannotatedTopLevelFunctions: true },
      ignoreMissingAnnotations: true,
      source: `
        function f(x)
            return x
        end
        local n: number = "bad"
    `,
      expect: [
        { errors: 1 },
        { error: 0, code: "TypeMismatch" },
        { diagnosticType: [0, "wantedType"], sameAs: { builtin: "number" } },
        { builtin: "string", sameAs: { diagnosticType: [0, "givenType"] } },
        { builtin: "string", notSameAs: { diagnosticType: [0, "wantedType"] } },
        {
          builtin: "number",
          printedSameAs: { diagnosticType: [0, "wantedType"] },
        },
        {
          builtin: "never",
          subtypeOf: { diagnosticType: [0, "wantedType"] },
          isSubtype: true,
        },
      ],
    };
    runOfficially(c);
    const { ignoreMissingAnnotations: _ignored, ...unfiltered } = c;
    expect(() =>
      runOfficially({
        ...unfiltered,
        expect: [
          { errors: 2 },
          { diagnosticType: [1, "wantedType"], sameAs: { builtin: "number" } },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      runOfficially({
        ...c,
        expect: [{ diagnosticType: [1, "wantedType"] }],
      } as PortedCase),
    ).toThrow("no error at index 1");
  });
});

describe("type handles", () => {
  const typeNames: OfficialSelector[] = [{ type: "b" }, { alias: "A" }];

  test("answer until the next check, then are refused as stale", () => {
    const first = checkShared(TWO_ALIASES);
    const types = typeNames.map((selector) => first.find(selector));
    expect(types.map((t) => t.print({ exhaustive: true }))).toEqual([
      "{ a: { x: number }, n: number, s: string }",
      "{ x: number }",
    ]);
    const second = checkShared(TWO_ALIASES);
    for (const old of types) {
      const current = second.find({ type: "b" });
      for (const ask of [
        () => old.print(),
        () => old.refresh(),
        () => old.results,
        () => old.is(current),
        () => current.is(old),
        () => current.subtypeOf(old),
      ])
        expect(failureOf(ask).message).toMatch(/stale type handle \d+/);
    }
  });

  test("go stale when a source, a definition or the setup changes before the next check", () => {
    for (const change of [
      (s: OfficialSession) => s.source("MainModule", "local y = 1"),
      (s: OfficialSession) => s.define("declare y: number"),
      (s: OfficialSession) => s.setup("someExternTypes"),
      (s: OfficialSession) => s.call("clear"),
    ]) {
      const type = checkShared(TWO_ALIASES).find({ type: "b" });
      change(shared!.official!);
      expect(failureOf(() => type.print()).message).toMatch(/stale/);
      expect(
        failureOf(() => shared!.official!.select({ type: "b" })).message,
      ).toContain("nothing has been checked since the last change");
      shared!.official!.dispose();
      shared = undefined;
    }
  });

  test("of a program's types and errors go stale also when Luau answers with a builtin", () => {
    const check = () =>
      checkShared(`
        local x: number = 1
        local n: number = "bad"
        local function f(): number return 1 end
    `);
    const takeHandles = (result: OfficialCheckResult) => [
      result.find({ type: "x" }),
      result.find({ diagnosticType: [0, "wantedType"] }),
      result.find({ typeAt: [1, 26] }),
      result.find({ type: "f" }).results![0]!,
    ];
    for (const change of [
      () => check(),
      () => shared!.official!.source("MainModule", "local y = 1"),
      () => shared!.official!.call("clear"),
    ]) {
      const result = check();
      const [field] = result.diagnostics;
      const types = takeHandles(result);
      expect(types.map((t) => [t.print(), t.official.arena])).toEqual(
        types.map(() => ["number", "builtin"]),
      );
      change();
      for (const type of types)
        expect(failureOf(() => type.print()).message).toMatch(/stale/);
      expect(
        failureOf(() => field!.fields!({ wantedType: {} })).message,
      ).toMatch(/stale/);
    }
  });

  test("of globals and builtins last as long as the session", () => {
    const first = checkShared("local x = 1", { fixture: "BuiltinsFixture" });
    const math = first.find({ global: "math" });
    const abs = first.find({ global: "math", path: [{ property: "abs" }] });
    const number = first.find({ builtin: "number" });
    const second = checkShared("local y = 2");
    expect(second.find({ global: "math" }).sameObject(math)).toBe(true);
    expect(abs.results!.map((t) => t.print())).toEqual(["number"]);
    expect(second.find({ type: "y" }).is(number)).toBe(true);
    shared!.official!.dispose();
    expect(failureOf(() => math.print()).message).toContain("disposed");
  });

  test("of another session are refused", () => {
    const number = checkWithOfficialLuau("local x = 1").find({ type: "x" });
    const other = checkWithOfficialLuau("local x = 1");
    expect(failureOf(() => other.find({ type: "x" }).is(number)).message).toBe(
      "request: the type is from another session",
    );
    other.dispose!();
  });

  test("tell one object from an equal one", () => {
    const result = checkShared(`
        type A = { x: number }
        type B = { x: number }
        local a: A = { x = 1 }
        local a2: A = a
    `);
    const [a, b] = [result.find({ alias: "A" }), result.find({ alias: "B" })];
    expect(result.find({ type: "a" }).is(a)).toBe(true);
    expect(result.find({ type: "a2" }).is(a)).toBe(true);
    expect(a.is(b)).toBe(false);
    expect(a.print({ exhaustive: true })).toBe(b.print({ exhaustive: true }));
    expect(a.subtypeOf(b) && b.subtypeOf(a)).toBe(true);
  });
});

describe("native state a snippet alone cannot give", () => {
  const READ_CYCLIC = `
        function f(x: BadCyclicUnion)
            return x[0]
        end
    `;

  test("the cyclic union is a real cycle, and is missing without its setup", () => {
    const result = checkWithOfficialLuau(READ_CYCLIC, {
      setup: ["cyclicUnion"],
    });
    const union = result.find({ globalAlias: "BadCyclicUnion" });
    expect(union.kind).toBe("UnionType");
    expect(union.official.optionCount).toBe(2);
    const inside = (option: number) =>
      result.find({ globalAlias: "BadCyclicUnion", path: [{ option }] } as OfficialSelector);
    expect(inside(0).sameObject(union)).toBe(true);
    expect(inside(1).sameObject(union)).toBe(false);
    expect(inside(1).kind).toBe("TableType");
    expect(inside(1).propertyCount).toBe(0);
    expect(inside(1).official).toMatchObject({
      tableState: "Sealed",
      indexerIsReadOnly: false,
      persistent: false,
    });
    const number = result.find({ builtin: "number" });
    expect(number.official.persistent).toBe(true);
    for (const indexer of ["key", "result"] as const)
      expect(
        result
          .find({
            globalAlias: "BadCyclicUnion",
            path: [{ option: 1 }, { indexer }],
          } as OfficialSelector)
          .sameObject(number),
      ).toBe(true);
    expect(codes(result)).not.toContain("UnknownSymbol");

    const without = checkWithOfficialLuau(READ_CYCLIC);
    expect(codes(without)).toContain("UnknownSymbol");
    expect(
      without.findOptional({ globalAlias: "BadCyclicUnion" }),
    ).toBeUndefined();
    without.dispose!();
  });

  test("the read and write types of an extern type's property differ, and are inherited", () => {
    const result = checkWithOfficialLuau(
      `
        script.Parent.Part.Parent = script
        local parent = script.Parent
        script.Parent.Script = script
        local wrong: string = script.Parent
      `,
      { setup: ["readWriteExternTypes"] },
    );
    const script = result.find({ global: "script" });
    expect(script.official.propertyDirections).toEqual({ Parent: "separate" });
    const at = (path: object[]) =>
      result.find({ global: "script", path } as OfficialSelector);
    expect(at([{ property: "Parent" }]).name).toBe("Workspace");
    expect(at([{ writeProperty: "Parent" }]).name).toBe("Instance");
    expect(at([{ parent: true }]).name).toBe("Instance");
    expect(
      at([{ property: "Parent" }]).official.propertyDirections,
    ).toEqual({ Script: "read", Part: "read" });
    expect(script.subtypeOf(at([{ parent: true }]))).toBe(true);
    expect(at([{ parent: true }]).subtypeOf(script)).toBe(false);
    expect(result.typeOf("parent")).toBe("Workspace");
    expect(result.diagnostics.map((d) => [d.line, d.code])).toEqual([
      [3, "PropertyAccessViolation"],
      [4, "TypeMismatch"],
    ]);
    result.dispose!();
  });

  test("those extern types are one connected graph, and are missing without their setup", () => {
    const result = checkWithOfficialLuau("local x = 1", {
      setup: ["readWriteExternTypes"],
    });
    const at = (...path: object[]) =>
      result.find({ global: "script", path } as OfficialSelector);
    const script = at();
    const instance = at({ parent: true });
    const workspace = at({ property: "Parent" });
    const part = at({ property: "Parent" }, { property: "Part" });
    expect(
      [instance, workspace, script, part].map((t) => [
        t.kind,
        t.name,
        [...t.propertyNames!].sort(),
        t.official.persistent,
      ]),
    ).toEqual([
      ["ExternType", "Instance", ["Parent"], false],
      ["ExternType", "Workspace", ["Part", "Script"], false],
      ["ExternType", "Script", ["Parent"], false],
      ["ExternType", "Part", ["BrickColor", "Parent"], false],
    ]);
    const toPart = [{ property: "Parent" }, { property: "Part" }];
    for (const path of [[], toPart]) {
      expect(at(...path, { parent: true }).sameObject(instance)).toBe(true);
      expect(at(...path, { property: "Parent" }).sameObject(workspace)).toBe(
        true,
      );
      expect(
        at(...path, { writeProperty: "Parent" }).sameObject(instance),
      ).toBe(true);
    }
    for (const step of [{ property: "Parent" }, { writeProperty: "Parent" }])
      expect(at({ parent: true }, step).sameObject(instance)).toBe(true);
    expect(
      at({ property: "Parent" }, { property: "Script" }).sameObject(script),
    ).toBe(true);
    const string = result.find({ builtin: "string" });
    expect(string.official.persistent).toBe(true);
    for (const step of [
      { property: "BrickColor" },
      { writeProperty: "BrickColor" },
    ])
      expect(at(...toPart, step).sameObject(string)).toBe(true);
    expect(instance.sameObject(workspace)).toBe(false);

    const without = checkWithOfficialLuau("local x = script");
    expect(codes(without)).toEqual(["UnknownSymbol"]);
    expect(without.findOptional({ global: "script" })).toBeUndefined();
    without.dispose!();
  });

  test("a missing binding is absent rather than guessed", () => {
    const result = checkShared("local x = 1");
    expect(result.findOptional({ type: "missing" })).toBeUndefined();
    expect(result.findOptional({ global: "math" })).toBeUndefined();
    expect(() => result.find({ type: "missing" })).toThrow("no type for");
  });

  test("a captured function's level is Luau's own number, unchanged by a check", () => {
    const frexp: OfficialSelector = {
      global: "math",
      path: [{ property: "frexp" }],
    };
    const before = checkShared("local x = 1", {
      fixture: "BuiltinsFixture",
    }).find(frexp);
    const result = checkShared("local a = math.frexp");
    expect(result.diagnostics).toEqual([]);
    expect(before.official.level).toHaveLength(2);
    expect(before.refresh().official.level).toEqual(before.official.level);
    expect(result.typeOf("a")).toBe(before.print());
  });

  test("a table's state comes from Luau", () => {
    const result = checkShared(TWO_ALIASES);
    expect(result.find({ alias: "A" }).official.tableState).toBe("Sealed");
    expect(result.find({ type: "a" }).name).toBe("A");
  });

  test("the size of a module's arenas grows with the program", () => {
    const small = checkShared("local x = 1").moduleFacts();
    const large = checkShared(
      Array.from({ length: 50 }, (_, i) => `local t${i} = { x = ${i} }`).join(
        "\n",
      ),
    ).moduleFacts();
    expect(small.name).toBe("MainModule");
    expect(small.checkedInNewSolver).toBe(true);
    expect(large.internalTypes).toBeGreaterThan(small.internalTypes + 50);
  });

  test("the print hook's calls are counted for each check alone", () => {
    const flags = { DebugLuauMagicTypes: true };
    const printing = (times: number) =>
      checkShared("local a: _luau_print<number>\n".repeat(times), {
        flags,
      }).printCalls();
    expect(printing(2)).toBe(2);
    expect(printing(1)).toBe(1);
    expect(printing(0)).toBe(0);
  });

  test("the internal-error handler's calls are counted for each check alone", () => {
    const flags = { DebugLuauMagicTypes: true };
    const ice = () =>
      failureOf(() => checkShared("local a: _luau_ice = 55", { flags }));
    expect(ice().handlerCalls).toBe(1);
    expect(ice().handlerCalls).toBe(1);
    const failed = failureOf(() => shared!.official!.call("printCalls"));
    expect(failed.message).toContain("nothing has been checked");
    expect(failed.handlerCalls).toBeUndefined();
  });

  test("an annotation's recorded type is the alias's own object", () => {
    const result = checkShared(`
        type alias = typeof("hello")
        local function foo(param: alias)
        end
    `);
    const recorded = result.find({ argumentAnnotationAt: [2, 16] });
    expect(recorded.sameObject(result.find({ alias: "alias" }))).toBe(true);
    expect(recorded.sameObject(result.find({ builtin: "number" }))).toBe(false);
  });

  test("a diagnostic's types can be compared with the program's", () => {
    const result = checkShared(`
        local s = "text"
        local n: number = s
    `);
    const [number, string] = [
      result.find({ builtin: "number" }),
      result.find({ builtin: "string" }),
    ];
    expect(result.mismatchEquals(0, number, string)).toBe(true);
    expect(result.mismatchEquals(0, string, number)).toBe(false);
  });

  test("strict and nonstrict mode give different answers", () => {
    const source = "local x: number = 1\nx = true";
    expect(codes(checkShared(source, { mode: "strict" }))).toEqual([
      "TypeMismatch",
    ]);
    expect(codes(checkShared(source, { mode: "nonstrict" }))).toEqual([]);
  });
});

describe("definition files", () => {
  test("one that does not parse is reported and declares nothing", () => {
    const session = new OfficialSession();
    const load = session.define("declare foo: number\ndeclare bar: =");
    expect(load.success).toBe(false);
    expect(load.checked).toBe(false);
    expect(load.parseErrors.length).toBeGreaterThan(0);
    expect(new Set(load.parseErrors.map((e) => e.location[0]))).toEqual(
      new Set([1]),
    );
    session.source("MainModule", "local x = foo");
    expect(session.check("MainModule").map((d) => d.code)).toEqual([
      "UnknownSymbol",
    ]);
    session.dispose();
  });

  test("one that does not check is reported and declares nothing", () => {
    const session = new OfficialSession();
    const load = session.define("declare foo: Missing");
    expect(load.success).toBe(false);
    expect(load.parseErrors).toEqual([]);
    expect(load.errors.map((e) => e.code)).toEqual(["UnknownSymbol"]);
    expect(session.define("declare good: number").success).toBe(true);
    session.source("MainModule", "local x: number = good\nlocal y = foo");
    expect(
      session.check("MainModule").map((d) => [d.line, d.code]),
    ).toEqual([[1, "UnknownSymbol"]]);
    session.dispose();
  });

  test("the types in its errors live until the next change", () => {
    const session = new OfficialSession();
    const names = Array.from({ length: 40 }, (_, i) => `prop_${i}`);
    const table = names.map((name) => `${name}: T`).join(", ");
    const load = session.define(
      `export type Foo<T> = { ${table} } declare x: Foo<number, string>`,
    );
    expect(load.errors.map((e) => e.code)).toEqual([
      "IncorrectGenericParameterCount",
    ]);
    const print = () =>
      load.errors[0]!.fields!({ typeFun: { exhaustive: true } })["typeFun"];
    const printed = print();
    for (const name of names) expect(printed).toContain(`${name}: T`);
    for (let i = 0; i < 20; i++)
      expect(
        failureOf(() => session.call("describe", "x".repeat(65536))).kind,
      ).toBe("request");
    expect(print()).toBe(printed);
    session.define("declare y: number");
    expect(failureOf(print).message).toContain("stale type handle");
    session.dispose();
  });

  test("what one session declares is gone in the next", () => {
    const options = { definitions: ["declare foo: number"] };
    const first = checkWithOfficialLuau("local x = foo", options);
    expect(first.diagnostics).toEqual([]);
    expect(first.typeOf("x")).toBe("number");
    const second = checkWithOfficialLuau("local x = foo");
    expect(codes(second)).toEqual(["UnknownSymbol"]);
    second.dispose!();
  });
});

describe("modules that require each other", () => {
  const A = "local B = require(game.B)\nreturn { hello = B.hello }";
  const B = "local A = require(game.A)\nreturn { hello = A.hello }";
  const check = (b: string) =>
    checkShared(A, {
      fixture: "BuiltinsFixture",
      module: "game/A",
      moduleSources: { "game/B": b },
    });

  test("report the cycle in each module, until the dependency changes", () => {
    const cyclic = check(B);
    expect(
      cyclic.diagnostics.map((d) => [d.module, d.code, d.fields!({})["cycle"]]),
    ).toEqual([
      ["game/B", "ModuleHasCyclicDependency", ["game/A", "game/B"]],
      ["game/A", "ModuleHasCyclicDependency", ["game/B", "game/A"]],
    ]);
    const fixed = check("return { hello = 42 }");
    expect(fixed.diagnostics).toEqual([]);
    expect(fixed.find({ moduleReturn: true }).print()).toBe(
      "{ hello: number }",
    );
    expect(fixed.moduleFacts("game/B").errors).toEqual([]);
    const changed = check('return { hello = "text" }');
    expect(changed.find({ moduleReturn: true }).print()).toBe(
      "{ hello: string }",
    );
  });
});

describe("the modules of cycles_dont_make_everything_any", () => {
  const upstream = OFFICIAL_CASES["TypeInfer.modules.test.cpp"]!.find(
    (c) => c.name === "cycles_dont_make_everything_any",
  )!;
  const { source: A, moduleSources } = upstream as PortedCheck;
  const B = moduleSources!["game/B"]!;
  const acyclic = B.replace("require(game.A)", "module");
  const check = (b: string, session?: LuauCheckSession) =>
    checkWithOfficialLuau(A, {
      fixture: "BuiltinsFixture",
      module: "game/A",
      moduleSources: { "game/B": b },
      ...(session ? { session } : {}),
    });
  const returned = (result: OfficialCheckResult, module: string) =>
    result.find({ moduleReturn: true, module }).print();
  const cycles = (result: OfficialCheckResult) =>
    codes(result).filter((code) => code === "ModuleHasCyclicDependency").length;

  test("report a cycle only when each requires the other", () => {
    expect(cycles(check(B))).toBe(2);
    const result = check(acyclic);
    expect(result.diagnostics).toEqual([]);
    expect(returned(result, "game/B")).toBe("module");
    result.dispose!();
  });

  test("give each module its own return type, so a wrong module or a lost table is noticed", () => {
    const renamed = check(
      B.replace("local module", "local other")
        .replaceAll("module.", "other.")
        .replace("return module", "return other"),
    );
    expect(returned(renamed, "game/A")).toBe("module");
    expect(returned(renamed, "game/B")).toBe("other");
    renamed.dispose!();
    const lost = {
      ...upstream,
      moduleSources: { "game/B": B.replace("return module", "return 5") },
    } as PortedCase;
    expect(() => runOfficially(lost)).toThrow(/number/);
  });

  test("are checked again when the dependency changes, and are unknown to another session", () => {
    const session = (shared = createLuauCheckSession());
    expect(cycles(check(B, session))).toBe(2);
    expect(check(acyclic, session).diagnostics).toEqual([]);
    expect(cycles(check(B, session))).toBe(2);
    const alone = checkWithOfficialLuau(A, {
      fixture: "BuiltinsFixture",
      module: "game/A",
    });
    expect(codes(alone)).toEqual(["UnknownRequire"]);
    alone.dispose!();
  });

  test("keep their own strict or nonstrict directive", () => {
    const wrong = "local x: number = 1\nx = true\nreturn {}";
    const mismatches = (a: string, b: string) => {
      const result = checkWithOfficialLuau(
        `--!${a}\nlocal B = require(game.B)\n${wrong}`,
        {
          fixture: "BuiltinsFixture",
          module: "game/A",
          moduleSources: { "game/B": `--!${b}\n${wrong}` },
        },
      );
      return result.diagnostics.map((d) => [d.module, d.code]);
    };
    expect(mismatches("strict", "nonstrict")).toEqual([
      ["game/A", "TypeMismatch"],
    ]);
    expect(mismatches("nonstrict", "strict")).toEqual([
      ["game/B", "TypeMismatch"],
    ]);
  });

  test("are checked by Luau itself also when neither returns anything", () => {
    const result = checkWithOfficialLuau(
      "local B = require(game.B)\nlocal x: string = 1",
      {
        fixture: "BuiltinsFixture",
        module: "game/A",
        moduleSources: {
          "game/B": "local A = require(game.A)\nlocal y: string = 2",
        },
      },
    );
    expect(result.diagnostics.map((d) => [d.module, d.code])).toEqual([
      ["game/B", "TypeMismatch"],
      ["game/A", "TypeMismatch"],
    ]);
    result.dispose!();
  });
});

describe("the native build", () => {
  const build = readFixtureBuild();
  const pin = fixturePin();

  test("is of the sources checked in here, at the cases' pin", () => {
    expect(fixtureBuildProblems(build, pin, readFixtureFile)).toEqual([]);
  });

  test("is refused for another Luau, another compiler or a changed file", () => {
    expect(
      fixtureBuildProblems(build, "0".repeat(40), readFixtureFile),
    ).toEqual([expect.stringContaining("but the cases are pinned to")]);
    expect(
      fixtureBuildProblems(
        { ...build, emscripten: "4.0.9" },
        pin,
        readFixtureFile,
      ),
    ).toEqual([expect.stringContaining("built with Emscripten 4.0.9")]);
    for (const file of [
      ...Object.keys(build.sources),
      ...Object.keys(build.artifacts),
    ]) {
      const without = (hashes: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(hashes).filter(([name]) => name !== file),
        );
      expect(
        fixtureBuildProblems(
          {
            ...build,
            sources: without(build.sources),
            artifacts: without(build.artifacts),
          },
          pin,
          readFixtureFile,
        ),
      ).toEqual([`${file} is not recorded in build.json`]);
      expect(
        fixtureBuildProblems(build, pin, (name) =>
          name === file ? Buffer.from("changed") : readFixtureFile(name),
        ),
      ).toEqual([`${file} is not the file that was built`]);
    }
  });
});
