import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { isCoded, reportText, reported } from "../reportText";

const URI = "file:///main.sd";

const WINK = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="face.happy default" id="happy">
  <g data-name="lids eyes.open default" id="h-open"/>
  <g data-name="lids eyes.closed" id="h-closed"/>
</g>
<g data-name="face.sleepy" id="sleepy">
  <g data-name="lids eyes.open default" id="s-open"/>
</g>
</svg>`;

const BLINK = `define morph.blink {
  blend = "cut"
  keyframes {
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

const SCRIPT = `${BLINK}
scene start
  [[wink]]
  Hello.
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
      { uri: "file:///wink.svg", type: "image", name: "wink", ext: "svg", src: "/wink.svg", data: WINK, version: 1 },
    ],
  } as never);
  return compiler;
};

const compileOf = (compiler: SparkdownCompiler) => quiet(() => compiler.compile({ textDocument: { uri: URI } }).program!);

type Program = ReturnType<typeof compileOf>;

const diagnosticsOf = (program: Program) => (program.diagnostics?.[URI] ?? []).map((d) => JSON.stringify(d)).sort();

const messagesOf = (program: Program) =>
  (program.diagnostics?.[URI] ?? []).map((d) => (reportText(d)));

const session = () => {
  let text = SCRIPT;
  let version = 1;
  const compiler = compilerOf(text);
  compileOf(compiler);
  return {
    compiler,
    apply(find: string, by: string) {
      const from = text.lastIndexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      const range = { start: positionOf(text, from), end: positionOf(text, from + find.length) };
      version += 1;
      compiler.updateDocument({ textDocument: { uri: URI, version }, contentChanges: [{ range, text: by }] } as never);
      text = text.slice(0, from) + by + text.slice(from + find.length);
      const program = compileOf(compiler);
      expect(diagnosticsOf(program)).toEqual(diagnosticsOf(compileOf(compilerOf(text))));
      return program;
    },
    evaluated: (pass: string) => compiler.validationWorkStats[pass]?.evaluated ?? 0,
  };
};

describe("a morph or look edit re-checks only what it changed, as a fresh compile reports it (#3663)", () => {
  test("a new look the morph plays cleanly re-checks no morph, and a look it cannot play re-checks it and warns", () => {
    const run = session();
    run.apply("  Goodbye.\n", "  Goodbye.\n  [[wink:face.happy]]\n  Again.\n");
    expect(run.evaluated("validateMorphs")).toBe(0);
    const program = run.apply("  Again.\n", "  Again.\n  [[wink:face.sleepy]]\n  Sleepy.\n");
    expect(run.evaluated("validateMorphs")).toBe(1);
    expect(messagesOf(program)).toEqual(expect.arrayContaining([reported("look-without-morph-state", { look: "wink:face.sleepy" })]));
    const removed = run.apply("  [[wink:face.sleepy]]\n", "");
    expect(run.evaluated("validateMorphs")).toBe(1);
    expect(messagesOf(removed).filter((message) => isCoded(message, "image-without-morph-group", "image-without-morph-state", "look-without-morph-state", "look-without-morph-states"))).toEqual([]);
  });

  test("renaming a morph renames it in the pose warning of a picture line it plays on, and checks no other picture line again", () => {
    const run = session();
    const before = messagesOf(compileOf(run.compiler));
    expect(before).toEqual([expect.stringMatching(/^hidden-look-option .*"group":"eyes","morph":"blink","rest":"open"/)]);
    const renamed = run.apply("define morph.blink {", "define morph.squint {");
    expect(messagesOf(renamed)).toEqual([expect.stringMatching(/^hidden-look-option .*"group":"eyes","morph":"squint","rest":"open"/)]);
    expect(run.compiler.validationWorkStats["picture-references"]?.evaluated).toBe(2);
  });

  test("a change morph inheriting keyframes from another file is checked again when those keyframes change their positions", () => {
    const DEFS = "file:///defs.sd";
    const main = `define morph.shift as base {
  timing {
    trigger = "change"
  }
}

scene start
  Hello.
end
`;
    const defsOf = (start: string, end: string) => `define morph.base {
  blend = "cut"
  keyframes {
    (${start}) {
      eyes {
        state = "open"
      }
    }
    (${end}) {
      eyes {
        state = "closed"
      }
    }
  }
}
`;
    const compilerWith = (defs: string) => {
      const compiler = new SparkdownCompiler();
      compiler.configure({
        files: [
          { uri: URI, type: "script", name: "main", ext: "sd", text: main, version: 1, languageId: "sparkdown" },
          { uri: DEFS, type: "script", name: "defs", ext: "sd", text: defs, version: 1, languageId: "sparkdown" },
        ],
      } as never);
      return compiler;
    };
    let defs = defsOf("0%", "100%");
    const compiler = compilerWith(defs);
    const inherited = reported("middle-keyframe-in-change-morph-inherited");
    expect(messagesOf(compileOf(compiler))).toEqual([inherited, inherited]);
    for (const [version, next] of [
      [2, defsOf("from", "to")],
      [3, defsOf("0%", "100%")],
    ] as const) {
      compiler.updateDocument({
        textDocument: { uri: DEFS, version },
        contentChanges: [{ range: { start: positionOf(defs, 0), end: positionOf(defs, defs.length) }, text: next }],
      } as never);
      defs = next;
      const program = compileOf(compiler);
      expect(diagnosticsOf(program)).toEqual(diagnosticsOf(compileOf(compilerWith(defs))));
      expect(messagesOf(program)).toHaveLength(next.includes("(from)") ? 0 : 2);
    }
  });
});
