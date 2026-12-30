import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const URI = "inmemory:///main.sd";

const messages = (program: any): string[] => {
  const out: string[] = [];
  for (const list of Object.values(program.diagnostics ?? {})) {
    for (const d of list as any[]) {
      out.push(reportText(d));
    }
  }
  return out;
};

const compile = (text: string, seed: boolean) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: seed,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    ],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  return { program: result.program, messages: messages(result.program) };
};

const LAYOUT = `layout loading {
  loadingbackdrop
  loadingcontent {
    text "Loading {game.loading.name}... {game.loading.percent}% ahead {config.assets.predict_distance}"
    loadingbar {
      loadingfill #transform="scaleX({game.loading.progress})"
    }
  }
}

scene A
  & local ahead = 1 + config.assets.predict_distance
  Hi.
end
`;

const BARE_INSTANCE = `layout loading {
  loadingcontent {
    text "Ahead {assets.predict_distance}"
  }
}

scene A
  Hi.
end
`;

describe("references to builtin defines", () => {
  test.each([
    ["seeded", true],
    ["unseeded", false],
  ])("compile clean when the builtins are %s", (_label, seed) => {
    const { program, messages } = compile(LAYOUT, seed);
    expect(program.chunks).toBeTruthy();
    expect(messages.filter((m) => isUnresolved(m))).toEqual([]);
  });

  test.each([
    ["seeded", true],
    ["unseeded", false],
  ])("a bare instance name warns when the builtins are %s", (_label, seed) => {
    const { messages } = compile(BARE_INSTANCE, seed);
    expect(
      messages.some((m) =>
        m.includes(coded("unresolved-path", { path: "assets.predict_distance" })),
      ),
    ).toBe(true);
  });

  test("an unknown name still warns in an unseeded compile", () => {
    const { messages } = compile(
      `layout loading {\n  text "{nope.field}"\n}\n\nscene A\n  Hi.\nend\n`,
      false,
    );
    expect(messages.some((m) => m.includes(coded("unresolved-path", { path: "nope.field" })))).toBe(true);
  });

  test("an authored define may still take a builtin's name in an unseeded compile", () => {
    const { program, messages } = compile(
      `define config.assets {\n  predict_distance = 4\n}\n\nlayout loading {\n  text "{config.assets.predict_distance}"\n}\n\nscene A\n  Hi.\nend\n`,
      false,
    );
    expect(program.chunks).toBeTruthy();
    expect(messages.filter((m) => m.includes("Duplicate identifier"))).toEqual([]);
    expect(messages.filter((m) => isUnresolved(m))).toEqual([]);
  });
});
