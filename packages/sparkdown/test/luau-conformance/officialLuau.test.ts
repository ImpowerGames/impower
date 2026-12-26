import { afterEach, describe, expect, test, vi } from "vitest";
import { OFFICIAL_CASES } from "./officialCases";
import { checkWithOfficialLuau, closeOfficialSession } from "./officialCheck";
import {
  caseProblems,
  checksOf,
  loadManifest,
  runPortedCase,
} from "./typecheck/portedCases";

afterEach(() => {
  closeOfficialSession();
  vi.unstubAllEnvs();
});

describe("real upstream cases run in the official checker", () => {
  for (const [file, cases] of Object.entries(OFFICIAL_CASES))
    for (const c of cases)
      test(`${file} ${c.name}`, () => {
        vi.stubEnv("LUAU_OFFICIAL_AREAS", file);
        const manifest = loadManifest();
        const upstream = manifest.files[file]!.find(
          (known) => known.name === c.name,
        );
        expect(upstream?.fixture).toBe(c.fixture);
        expect(caseProblems(c, manifest)).toEqual([]);
        const divergent = checksOf(c).some(
          (step) => step.load === undefined && step.unparsedModules,
        );
        const skip = vi.fn();
        runPortedCase(file, c, skip);
        expect(skip).toHaveBeenCalledTimes(divergent ? 1 : 0);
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
