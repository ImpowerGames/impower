import { type SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import { beforeAll, describe, expect, test } from "vitest";
import { compileProject, complete } from "./completionHarness";

const SOURCE = "define character.hero {\n  name = @`*Alice*`\n}\n\nscene start\n  Hi.\nend\n";

describe("a character whose name is story text in the editor (I-3276)", () => {
  let program: SparkProgram;

  beforeAll(() => {
    program = compileProject(SOURCE);
  });

  test("completion after `as` on a cue typed as the name's shown text offers the character define names", () => {
    const at = complete(SOURCE.replace("  Hi.\n", "  Alice as h@1\n"), { program });
    expect(at.labels).toContain("hero");
  });
});
