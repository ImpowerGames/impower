import { afterEach, describe, expect, test, vi } from "vitest";
import { OFFICIAL_CASES } from "./officialCases";
import {
  checkWithOfficialLuau,
  OfficialSession,
  type OfficialPathStep,
  type OfficialSelector,
} from "./officialCheck";
import { loadManifest, runPortedCase } from "./typecheck/portedCases";

describe("real upstream cases run in the official checker", () => {
  for (const [file, cases] of Object.entries(OFFICIAL_CASES))
    for (const c of cases)
      test(`${file} ${c.name}`, () => {
        vi.stubEnv("LUAU_OFFICIAL_AREAS", file);
        const upstream = loadManifest().files[file]!.find(
          (known) => known.name === c.name,
        );
        expect(upstream?.fixture).toBe(c.fixture);
        const skip = vi.fn();
        runPortedCase(file, c, skip);
        expect(skip).not.toHaveBeenCalled();
      });
});

describe("class syntax, which Sparkdown does not read, still runs in the official checker alone", () => {
  test("TypeInfer.classes.test.cpp self_argument_has_self_type", () => {
    const result = checkWithOfficialLuau(
      `
        class I
            function m(self): I
                return self
            end
        end

        local i = I.new{}
        local i2 = i:m()
    `,
      { fixture: "ClassesFixture" },
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.typeOf("i2")).toBe("I");
    result.dispose!();
  });
});

describe("upstream assertions on facts the case format has no field for", () => {
  let session: OfficialSession | undefined;
  afterEach(() => session?.dispose());
  const define = (source: string, options = {}) => {
    session = new OfficialSession(options);
    return session.define(source);
  };
  const globalAlias = (name: string, ...path: OfficialPathStep[]) =>
    session!.select({ globalAlias: name, path } as OfficialSelector)!;

  test("TypeInfer.definitions.test.cpp definitions_documentation_symbols", () => {
    expect(
      define(`
        declare x: string

        export type Foo = string | number

        declare extern type Bar with
            prop: string
        end

        declare y: {
            x: number,
        }
    `).success,
    ).toBe(true);
    const x = session!.select({ global: "x" })!;
    expect(x.official.bindingDocumentation).toBe("@test/global/x");
    expect(globalAlias("Foo").official.documentation).toBe(
      "@test/globaltype/Foo",
    );
    const bar = globalAlias("Bar").official;
    expect(bar.documentation).toBe("@test/globaltype/Bar");
    expect(bar.propertyDocumentation).toEqual({
      prop: "@test/globaltype/Bar.prop",
    });
    const y = session!.select({ global: "y" })!.official;
    expect(y.bindingDocumentation).toBe("@test/global/y");
    expect(y.propertyDocumentation).toEqual({ x: "@test/global/y.x" });
  });

  test("TypeInfer.definitions.test.cpp definitions_symbols_are_generated_for_recursively_referenced_types", () => {
    define(`
        declare extern type MyClass with
            function myMethod(self)
        end

        declare function myFunc(): MyClass
    `);
    expect(globalAlias("MyClass").official.propertyDocumentation).toEqual({
      myMethod: "@test/globaltype/MyClass.myMethod",
    });
    expect(
      globalAlias("MyClass", { property: "myMethod" }).official.definition,
    ).toEqual({
      module: "@test",
      location: [2, 12, 2, 35],
      nameLocation: [2, 21, 2, 29],
    });
  });

  test("TypeInfer.definitions.test.cpp documentation_symbols_dont_attach_to_persistent_types", () => {
    define(`
        export type Evil = string
    `);
    const evil = globalAlias("Evil");
    expect(evil.official.persistent).toBe(true);
    expect(evil.official.documentation).toBeUndefined();
  });

  test("TypeInfer.definitions.test.cpp class_definition_malformed_string", () => {
    const load = define(`
        declare extern type Foo with
            ["a\\0property"]: string
        end
    `);
    expect(load.success).toBe(false);
    expect(load.parseErrors).toHaveLength(1);
  });

  test("TypeInfer.definitions.test.cpp definition_file_has_source_module_name_set", () => {
    expect(
      define(`
        declare extern type Foo with
        end
    `),
    ).toMatchObject({ success: true, sourceModuleName: "@test" });
    expect(globalAlias("Foo").official.definitionModule).toBe("@test");
  });

  test("TypeInfer.metatableOOP.test.cpp inferring_hundreds_of_self_calls_should_not_suffocate_memory", () => {
    const calls = (count: number) =>
      checkWithOfficialLuau(
        `
        ("foo")${"\n            :lower()".repeat(count)}
    `,
      ).moduleFacts().internalTypes;
    expect(calls(18)).toBeLessThanOrEqual(80);
    expect(calls(60)).toBeGreaterThan(80);
  });

  test("NonStrictTypeChecker.test.cpp non_testable_type_throws_ice", () => {
    const check = (time: string) =>
      checkWithOfficialLuau(
        `
os.time(${time})
`,
        { fixture: "NonStrictTypeCheckerFixture" },
      );
    expect(() =>
      check("{year = 0, month = 0, day = 0, min = 0, isdst = nil}"),
    ).toThrow(
      "internal-error: attempting to negate a non-testable type",
    );
    expect(check("").diagnostics).toEqual([]);
  });

  test("TypeInfer.builtins.test.cpp string_format_report_all_type_errors_at_correct_positions", () => {
    const result = checkWithOfficialLuau(
      `
        ("%s%d%s"):format(1, "hello", true)
        string.format("%s%d%s", 1, "hello", true)
    `,
      { fixture: "BuiltinsFixture" },
    );
    const [string, number, boolean] = (
      ["string", "number", "boolean"] as const
    ).map((builtin) => result.find({ builtin }));
    const expected = [
      [[1, 26, 1, 27], string, number],
      [[1, 29, 1, 36], number, string],
      [[1, 38, 1, 42], string, boolean],
      [[2, 32, 2, 33], string, number],
      [[2, 35, 2, 42], number, string],
      [[2, 44, 2, 48], string, boolean],
    ] as const;
    expect(
      result.diagnostics.map((d) => [d.line, d.column, d.endLine, d.endColumn]),
    ).toEqual(expected.map(([location]) => location));
    expected.forEach(([, wanted, given], i) => {
      expect(result.mismatchEquals(i, wanted!, given!)).toBe(true);
      expect(result.mismatchEquals(i, given!, wanted!)).toBe(false);
    });
    result.dispose!();
  });
});
