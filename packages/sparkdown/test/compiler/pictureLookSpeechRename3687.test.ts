import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const faceSvg = (prefix: string) => `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="face.happy default" id="${prefix}-happy">
  <g data-name="lids eyes.open default" id="${prefix}-open"/>
  <g data-name="lids eyes.closed" id="${prefix}-closed"/>
</g>
</svg>`;

const morph = (name: string, speech: boolean) => `define morph.${name} {
  blend = "cut"
${speech ? '  timing {\n    trigger = "speech"\n  }\n' : ""}  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`;

const SCRIPT = `${morph("chatter", true)}
${morph("mutter", true)}
scene start
  [[wink]]
  Hello.
  [[wave]]
  Hi.
  [[wink:eyes.closed]]
  Goodbye.
end
`;

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = () => {};
  console.error = () => {};
  console.log = () => {};
  try {
    return fn();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const compilerOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: "file:///wink.svg", type: "image", name: "wink", ext: "svg", src: "/wink.svg", data: faceSvg("wink"), version: 1 },
      { uri: "file:///wave.svg", type: "image", name: "wave", ext: "svg", src: "/wave.svg", data: faceSvg("wave"), version: 1 },
    ],
  } as never);
  return compiler;
};

const compileOf = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: URI } }).program!);

type Program = ReturnType<typeof compileOf>;

const diagnosticsOf = (program: Program) => (program.diagnostics?.[URI] ?? []).map((d) => JSON.stringify(d)).sort();

describe("renaming a speech morph leaves every picture's look untouched (#3687)", () => {
  test("a speech-morph rename that only renames pick entries recomputes no pictureLook key, and matches a fresh compile", () => {
    let text = SCRIPT;
    const compiler = compilerOf(text);
    const first = compileOf(compiler);
    expect(Object.keys(first.morphs?.picks ?? {}).sort()).toEqual(["wave", "wink", "wink:eyes.closed"]);
    expect(Object.keys(first.morphs?.picks?.["wink"] ?? {}).sort()).toEqual(["chatter", "mutter", "none"]);
    expect(compiler.validationWorkStats["pictureLook"]?.evaluated).toBeGreaterThan(0);
    const find = "define morph.chatter {";
    const from = text.indexOf(find);
    const by = "define morph.chitter {";
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: positionOf(text, from), end: positionOf(text, from + find.length) }, text: by }],
    } as never);
    text = text.slice(0, from) + by + text.slice(from + find.length);
    const renamed = compileOf(compiler);
    expect(Object.keys(renamed.morphs?.picks?.["wink"] ?? {}).sort()).toEqual(["chitter", "mutter", "none"]);
    expect(diagnosticsOf(renamed)).toEqual(diagnosticsOf(compileOf(compilerOf(text))));
    expect(compiler.validationWorkStats["pictureLook"]?.evaluated ?? 0).toBe(0);
  });

  test("renamed, added and removed speech picks reach a picture's morph clauses as a fresh compile reports them", () => {
    let text = SCRIPT.replace("  [[wave]]\n", "  [[wave morph mutter]]\n");
    let version = 1;
    const compiler = compilerOf(text);
    compileOf(compiler);
    const speech = '  timing {\n    trigger = "speech"\n  }\n';
    const apply = (find: string, by: string, at = text.indexOf(find)) => {
      expect(at).toBeGreaterThanOrEqual(0);
      version += 1;
      compiler.updateDocument({
        textDocument: { uri: URI, version },
        contentChanges: [{ range: { start: positionOf(text, at), end: positionOf(text, at + find.length) }, text: by }],
      } as never);
      text = text.slice(0, at) + by + text.slice(at + find.length);
      const program = compileOf(compiler);
      expect(diagnosticsOf(program)).toEqual(diagnosticsOf(compileOf(compilerOf(text))));
      return program;
    };
    const about = (program: Program, name: string) =>
      (program.diagnostics?.[URI] ?? [])
        .filter((d) => d.origin === "morph-clauses" && JSON.stringify(d.message).includes(`\`${name}\``))
        .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    apply("define morph.chatter {", "define morph.chitter {");
    const picked = apply("  Hi.\n", "  Hi.\n  [[wave morph chitter]]\n  Again.\n");
    expect(about(picked, "chitter")).toEqual([]);
    const mutterOff = apply(speech, "", text.indexOf(speech, text.indexOf("define morph.mutter")));
    expect(Object.keys(mutterOff.morphs?.picks?.["wave"] ?? {}).sort()).toEqual(["chitter", "none"]);
    expect(about(mutterOff, "mutter")).toEqual([expect.stringContaining("is not a speech morph")]);
    const bothOff = apply(speech, "");
    expect(bothOff.morphs?.picks?.["wave"]).toBeUndefined();
    expect(about(bothOff, "chitter")).toEqual([expect.stringContaining("is not a speech morph")]);
    const mutterOn = apply("define morph.mutter {\n", `define morph.mutter {\n${speech}`);
    expect(Object.keys(mutterOn.morphs?.picks?.["wave"] ?? {}).sort()).toEqual(["mutter", "none"]);
    expect(about(mutterOn, "mutter")).toEqual([]);
  });
});
