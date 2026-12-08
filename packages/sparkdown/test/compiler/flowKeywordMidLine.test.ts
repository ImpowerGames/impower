import { describe, expect, it } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { testCompiler } from "../engineUnderTest";
import { recordedScript } from "../program/programHarness";

const URI = "file:///main.sd";

function compile(text: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } } as never).program as any;
}

function defaults(text: string) {
  return compile(text).context?.["settings"]?.["$default"];
}

describe("scene and branch as names inside a define", () => {
  it.each([
    ['{ scene = "" }', { scene: "" }],
    ['{ scene = "", x = 1 }', { scene: "", x: 1 }],
    ['{ x = 1, scene = "" }', { x: 1, scene: "" }],
    ['{ scene = "none", x = 1 }', { scene: "none", x: 1 }],
    ['{ x = 1, scene = " " }', { x: 1, scene: " " }],
    ['{ branch = "b", x = 1 }', { branch: "b", x: 1 }],
    ['{ scene = "s", branch = "b", x = 1 }', { scene: "s", branch: "b", x: 1 }],
    ["{ scene_count = 1, branch_total = 2 }", { scene_count: 1, branch_total: 2 }],
  ])("t = %s keeps every field in the table", (literal, expected) => {
    const settings = defaults(
      ["define settings with", `  t = ${literal}`, "  y = 2", "end", ""].join(
        "\n",
      ),
    );
    expect(settings?.t).toEqual(expected);
    expect(settings?.y).toBe(2);
    expect(settings).not.toHaveProperty("x");
    expect(settings).not.toHaveProperty("scene");
    expect(settings).not.toHaveProperty("branch");
  });

  it("properties named scene and branch stay on the define", () => {
    const settings = defaults(
      [
        "define settings with",
        '  scene = "none"',
        '  branch = "b"',
        "  x = 1",
        "end",
        "",
      ].join("\n"),
    );
    expect(settings?.scene).toBe("none");
    expect(settings?.branch).toBe("b");
    expect(settings?.x).toBe(1);
  });

  it("a define directly followed by a scene declaration still ends there", (context) => {
    const source = [
      "",
      "define settings with",
      "  t = { x = 1 }",
      "scene start",
      ":",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const program = compile(source);
    expect(program.context?.["settings"]?.["$default"]?.t).toEqual({ x: 1 });
    expect(run(source, context).output).toContain("Hello.");
  });
});

describe("scene and branch as names inside a function", () => {
  it("a parameter and a local with those names stay in the function body", (context) => {
    const source = [
      "",
      "function echo(scene)",
      "  local branch = scene",
      "  return branch",
      "end",
      "scene start",
      ":",
      '  Got {echo("ok")}.',
      "end",
      "",
    ].join("\n");
    const { output, errors } = run(source, context);
    expect(errors).toEqual([]);
    expect(output).toContain("Got ok.");
  });

  it("assignments to a parameter named scene or branch stay in the function body", (context) => {
    const source = [
      "",
      "function pick(scene, branch)",
      '  scene = "left"',
      "  branch += 1",
      "  return scene .. branch",
      "end",
      "scene start",
      ":",
      '  Got {pick("x", 1)}.',
      "end",
      "",
    ].join("\n");
    const { output, errors } = run(source, context);
    expect(errors).toEqual([]);
    expect(output).toContain("Got left2.");
  });
});

function run(source: string, context: RecordingContext) {
  const story = recordedScript(source, context);
  const errors: string[] = [];
  story.onError = (message: string) => {
    errors.push(message);
  };
  return { output: story.ContinueMaximally(), errors };
}
