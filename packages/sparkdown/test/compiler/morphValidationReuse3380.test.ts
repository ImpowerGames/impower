import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";

const MAIN = "file:///proj/main.sd";
const P = "file:///proj/assets/Images/Portraits";

const imageFile = (uri: string) => {
  const leaf = decodeURIComponent(uri.slice(uri.lastIndexOf("/") + 1));
  return {
    uri,
    type: "image",
    name: leaf.slice(0, leaf.lastIndexOf(".")),
    ext: "png",
    src: `/src/${uri.slice(P.length + 1)}`,
    version: 1,
  };
};

const FILES = [
  `${P}/mia/90 base.png`,
  `${P}/mia/50 mouth.closed default.png`,
  `${P}/mia/50 mouth.open.png`,
  `${P}/mia/10 lids.on.png`,
  `${P}/kit_base.png`,
  `${P}/kit_closed.png`,
  `${P}/kit_open.png`,
  `${P}/kit_lids.png`,
].map(imageFile);

const TEXT = `morph blink {
  blend = cut
  unless = mouth.open
  keyframes {
    from {
      lids {
        state = off
      }
    }
    50% {
      lids {
        state = on
      }
    }
    to {
      lids {
        state = off
      }
    }
  }
}

morph wobble as blink {
  unless = mouth.shut
}

define kit as layered_image with
  assets = {
    ["base"] = kit_base,
    ["mouth.closed default"] = kit_closed,
    ["mouth.open"] = kit_open,
    ["lids.on"] = kit_lids,
  }
end

define kit_talking as filtered_image with
  image = kit,
  attributes = { "mouth.open" }
end

style title {
  height = 100%
}

scene start
  [[mia]]
  [[kit:lids.on]]
  The rain will not stop tonight.
end
`;

const quiet = <T>(fn: () => T): T => {
  const warn = console.warn;
  const error = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const configured = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...FILES,
    ] as never,
  });
  return compiler;
};

const compile = (compiler: SparkdownCompiler) =>
  quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);

const diagnosticsOf = (program: SparkProgram) =>
  Object.entries(program.diagnostics ?? {})
    .flatMap(([uri, list]) =>
      list.map((d) =>
        JSON.stringify([uri, d.range, d.severity, typeof d.message === "string" ? d.message : d.message.value]),
      ),
    )
    .sort();

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const session = () => {
  const compiler = configured(TEXT);
  let text = TEXT;
  let version = 1;
  const program = compile(compiler);
  return {
    compiler,
    program,
    replace(find: string, by: string) {
      const from = text.indexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      const range = { start: positionOf(text, from), end: positionOf(text, from + find.length) };
      text = text.slice(0, from) + by + text.slice(from + find.length);
      version += 1;
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range, text: by }] } as never);
      return compile(compiler);
    },
    cold: () => compile(configured(text)),
  };
};

describe("morph checks reuse their results when an edit changes nothing they read (#3380)", () => {
  test("the first compile builds the morph channel and checks the morphs once", () => {
    const { compiler, program } = session();
    expect(compiler.morphWorkStats).toMatchObject({ basesPrepared: 1, issueCollections: 1 });
    expect(program.morphs?.variants["kit"]?.length).toBeGreaterThan(0);
  });

  test.each([
    ["a story line", "The rain will not stop tonight.", "The snow will not stop tonight."],
    ["a style value", "height = 100%", "height = 90%"],
  ])("an edit to %s rebuilds neither the channel nor the morph checks and reports what a cold compile reports", (_kind, find, by) => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const program = edit.replace(find, by);
    expect(edit.compiler.morphWorkStats).toEqual(before);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test.each([
    ["a morph's field", "unless = mouth.shut", "unless = mouth.gone"],
    ["a morph's parent", "morph wobble as blink", "morph wobble as blinky"],
    ["a look's attributes", 'attributes = { "mouth.open" }', 'attributes = { "mouth.gone" }'],
    ["a picture's assets", '["lids.on"] = kit_lids,', '["lids.off"] = kit_lids,'],
  ])("an edit to %s checks the morphs again and reports what a cold compile reports", (_kind, find, by) => {
    const edit = session();
    const before = edit.compiler.morphWorkStats.issueCollections;
    const program = edit.replace(find, by);
    expect(edit.compiler.morphWorkStats.issueCollections).toBe(before + 1);
    expect(diagnosticsOf(program)).not.toEqual(diagnosticsOf(edit.program));
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test("a preview of a morph edit leaves the morph results of the compiled text in place", () => {
    const edit = session();
    const find = "unless = mouth.shut";
    const from = TEXT.indexOf(find);
    const range = { start: positionOf(TEXT, from), end: positionOf(TEXT, from + find.length) };
    quiet(() =>
      edit.compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges: [{ range, text: "unless = mouth.gone" }],
      } as never),
    );
    const afterPreview = { ...edit.compiler.morphWorkStats };
    const program = compile(edit.compiler);
    expect(edit.compiler.morphWorkStats).toEqual(afterPreview);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test("lines added above the morphs move their diagnostics with them, as a cold compile places them", () => {
    const edit = session();
    const before = edit.compiler.morphWorkStats.issueCollections;
    const program = edit.replace("morph blink {", "\n\nmorph blink {");
    expect(edit.compiler.morphWorkStats.issueCollections).toBe(before + 1);
    expect(diagnosticsOf(program)).not.toEqual(diagnosticsOf(edit.program));
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
  });
});
