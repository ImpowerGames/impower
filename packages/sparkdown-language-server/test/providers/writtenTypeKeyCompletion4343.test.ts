// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS } } as any;

const LAMP = `type Tone = { hue: number, sat: number? }

define lamp {
  look: { size: number, tone: Tone? } = { size = 1 }
  tint: Tone? = nil
  map: { [string]: number } = {}
}

`;

let program: SparkProgram;

const at = (body: string) => complete(`${LAMP}define lamp.red {\n${body}\n}\n`, { program, config }).labels;

describe("a key that only the written type names is offered (I-4343)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(`${LAMP}define lamp.red {\n}\n`);
  }, 300000);

  it("beside those of the default, inside it, and where the default is `nil`", () => {
    expect(at("  look {\n    @1\n  }")).toEqual(expect.arrayContaining(["size", "tone"]));
    expect(at("  look {\n    tone {\n      @1\n    }\n  }")).toEqual(expect.arrayContaining(["hue", "sat"]));
    expect(at("  tint {\n    @1\n  }")).toEqual(expect.arrayContaining(["hue", "sat"]));
  });

  it("without the mark for any property where the type takes any key", () => {
    expect(at("  map {\n    ..@1\n  }")).not.toContain("...");
    expect(at("  look {\n    ..@1\n  }")).toContain("...");
  });
});
