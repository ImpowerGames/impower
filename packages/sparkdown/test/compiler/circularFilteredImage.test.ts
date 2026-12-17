import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";
const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g data-name="face.happy default" id="happy"/><g data-name="face.sad" id="sad"/></svg>`;
const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [
    { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
    { uri: "file:///mia.svg", type: "image", name: "mia", ext: "svg", data: SVG },
  ] });
  return compiler.compile({ textDocument: { uri: URI } }).program;
};
const circularDiagnostics = (program: ReturnType<typeof compile>) =>
  (program.diagnostics?.[URI] ?? []).filter((diagnostic) =>
    /circular/i.test(typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value),
  );

describe("circular filtered_image chains", () => {
  it("reports one error at the declaration that closes the cycle", () => {
    const program = compile(`define filtered_image.loop_a {
  image = loop_b
}

define filtered_image.loop_b {
  image = loop_a
}
`);
    const diagnostics = circularDiagnostics(program);
    expect(diagnostics).toHaveLength(1);
    const [diagnostic] = diagnostics;
    expect(diagnostic!.severity).toBe(1);
    expect(diagnostic!.range.start.line).toBe(4);
    const message = typeof diagnostic!.message === "string" ? diagnostic!.message : diagnostic!.message.value;
    expect(message).toContain("loop_a");
    expect(message).toContain("loop_b");
  });

  it("reports a look that names itself", () => {
    const program = compile(`define filtered_image.selfie {
  image = selfie
}
`);
    const diagnostics = circularDiagnostics(program);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.range.start.line).toBe(0);
  });

  it("reports the cycle once, not at a look that only leads into it", () => {
    const program = compile(`define filtered_image.loop_a {
  image = loop_b
}

define filtered_image.loop_b {
  image = loop_a
}

define filtered_image.entry {
  image = loop_a
}
`);
    const diagnostics = circularDiagnostics(program);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.range.start.line).toBe(4);
  });

  it("reports at the look, not at a later define of another type with its name", () => {
    const program = compile(`define filtered_image.selfie {
  image = filtered_image.selfie
}
define character.selfie {
  name = "Selfie"
}
`);
    expect(program.context?.["character"]?.["selfie"]).toBeDefined();
    const diagnostics = circularDiagnostics(program);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.range.start.line).toBe(0);
  });

  it("puts a look's attribute warning on the look, not on a define of another type with its name", () => {
    const program = compile(`define filtered_image.mia_look {
  image = mia
  attributes = { "nowhere" }
}
define character.mia_look {
  name = "Mia"
}
`);
    const lines = (program.diagnostics?.[URI] ?? [])
      .filter((diagnostic) =>
        (typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value).includes('no attribute "nowhere"'),
      )
      .map((diagnostic) => diagnostic.range.start.line);
    expect(lines).toContain(0);
    expect(lines).not.toContain(4);
  });

  it("says nothing about a chain that reaches an image", () => {
    const program = compile(`define filtered_image.happy_mia {
  image = mia
  attributes = { "happy" }
}

define filtered_image.sad_mia {
  image = happy_mia
  attributes = { "sad" }
}
`);
    expect(circularDiagnostics(program)).toEqual([]);
  });
});
