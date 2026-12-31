import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { reportText } from "../reportText";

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

const TEXT = `define morph.blink {
  blend = "cut"
  unless = "mouth.open"
  keyframes {
    (from) {
      lids {
        state = "off"
      }
    }
    (50%) {
      lids {
        state = "on"
      }
    }
    (to) {
      lids {
        state = "off"
      }
    }
  }
}

define morph.wobble as blink {
  unless = "mouth.shut"
}

define layeredimage.kit {
  assets = {
    ["base"] = image.kit_base,
    ["mouth.closed default"] = image.kit_closed,
    ["mouth.open"] = image.kit_open,
    ["lids.on"] = image.kit_lids,
  }
}

define filteredimage.kit_talking {
  image = layeredimage.kit,
  attributes = { "mouth.open" }
}

override style.title {
  height = "100%"
}

scene start
  [[mia]]
  [[kit:lids.on]]
  The rain will not stop tonight.
end
`;

const NOTES = "file:///proj/notes.sd";
const NOTES_TEXT = `scene notes
  The lamp is out.
end
`;

const NOTES_MORPH = `const lamp = 1

define morph.glow {
  unless = "mouth.faded"
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}

`;

const SHIFTED = `const other = 1

define morph.bend {
  method = "bend"
  unless = "mouth.missing"
  timing {
    trigger = "change"
  }
  keyframes {
    {
      offset = 0
      mouth { state = "closed" }
    }
    (to) { mouth { state = "open" } }
  }
}

define morph.sway {
  unless = "mouth.lost"
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}

scene start
  [[mia]]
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

const configured = (text: string, notes: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      { uri: NOTES, type: "script", name: "notes", ext: "sd", text: notes, version: 1, languageId: "sparkdown" },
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
        JSON.stringify([uri, d.range, d.severity, reportText(d)]),
      ),
    )
    .sort();

const namesIn = (program: SparkProgram, uri: string): unknown[] =>
  (program.diagnostics?.[uri] ?? []).flatMap(({ data }) => Object.values(data?.values ?? {}));

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const session = (source = TEXT, notes = NOTES_TEXT) => {
  const compiler = configured(source, notes);
  const texts: Record<string, string> = { [MAIN]: source, [NOTES]: notes };
  let version = 1;
  const program = compile(compiler);
  return {
    compiler,
    program,
    replace(find: string, by: string, uri = MAIN) {
      const text = texts[uri]!;
      const from = text.indexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      const range = { start: positionOf(text, from), end: positionOf(text, from + find.length) };
      texts[uri] = text.slice(0, from) + by + text.slice(from + find.length);
      version += 1;
      compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [{ range, text: by }] } as never);
      return compile(compiler);
    },
    cold: () => compile(configured(texts[MAIN]!, texts[NOTES]!)),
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
    ["a style value", 'height = "100%"', 'height = "90%"'],
  ])("an edit to %s rebuilds neither the channel nor the morph checks and reports what a cold compile reports", (_kind, find, by) => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const program = edit.replace(find, by);
    expect(edit.compiler.morphWorkStats).toEqual(before);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test.each([
    ["a morph's field", 'unless = "mouth.shut"', 'unless = "mouth.gone"'],
    ["a morph's parent", "define morph.wobble as blink {", "define morph.wobble as blinky {"],
    ["a look's attributes", 'attributes = { "mouth.open" }', 'attributes = { "mouth.gone" }'],
    ["a picture's assets", '["lids.on"] = image.kit_lids,', '["lids.off"] = image.kit_lids,'],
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
    const find = 'unless = "mouth.shut"';
    const from = TEXT.indexOf(find);
    const range = { start: positionOf(TEXT, from), end: positionOf(TEXT, from + find.length) };
    quiet(() =>
      edit.compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges: [{ range, text: 'unless = "mouth.gone"' }],
      } as never),
    );
    const afterPreview = { ...edit.compiler.morphWorkStats };
    const program = compile(edit.compiler);
    expect(edit.compiler.morphWorkStats).toEqual(afterPreview);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test("both morphs of the shifted script are reported, and the mixed-forms error of its change morph is withdrawn", () => {
    const { program } = session(SHIFTED);
    expect(namesIn(program, MAIN)).toEqual(expect.arrayContaining(["missing", "lost"]));
    expect(program.diagnostics?.[MAIN]?.some((d) => d.code === "keyframes-mixed")).toBe(false);
  });

  test.each([
    ["a longer value above the morphs", "const other = 1", "const other = 22"],
    ["a shorter line above the morphs", "const other = 1", "const o = 1"],
    ["lines added above the morphs", "define morph.bend {", "\n\ndefine morph.bend {"],
    ["lines removed above the morphs", "const other = 1\n\n", ""],
    ["lines added between the morphs", "define morph.sway {", "const more = 333\n\ndefine morph.sway {"],
    ["a longer story line below the morphs", "The rain will not", "The cold spring rain will not"],
  ])("%s: no morph is checked again, and every diagnostic lands where a cold compile places it", (_kind, find, by) => {
    const edit = session(SHIFTED);
    const before = { ...edit.compiler.morphWorkStats };
    const program = edit.replace(find, by);
    expect(edit.compiler.morphWorkStats).toEqual(before);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
    expect(program.morphs).toEqual(edit.cold().morphs);
  });

  test("a morph edited after two shifts is checked once, and each step reports what a cold compile reports", () => {
    const edit = session(SHIFTED);
    const before = edit.compiler.morphWorkStats.issueCollections;
    const steps: [string, string, number][] = [
      ["const other = 1", "const other = 1\nconst more = 2", before],
      ["define morph.sway {", "\n\ndefine morph.sway {", before],
      ["mouth.lost", "mouth.strayed", before + 1],
      ["const more = 2", "const more = 22222", before + 1],
    ];
    for (const [find, by, collections] of steps) {
      expect(diagnosticsOf(edit.replace(find, by))).toEqual(diagnosticsOf(edit.cold()));
      expect(edit.compiler.morphWorkStats.issueCollections).toBe(collections);
    }
  });

  test.each([
    ["first", MAIN, "const other = 1", "const other = 1\nconst more = 2"],
    ["second", NOTES, "const lamp = 1", "const lamp = 1\nconst wick = 2"],
  ])("with morphs in two scripts, lines added above the morphs of the %s move the diagnostics of that script alone", (_which, uri, find, by) => {
    const edit = session(SHIFTED, NOTES_MORPH + NOTES_TEXT);
    const reported = (program: SparkProgram, script: string) => diagnosticsOf(program).filter((d) => JSON.parse(d)[0] === script);
    expect(namesIn(edit.program, NOTES)).toContain("faded");
    const before = { ...edit.compiler.morphWorkStats };
    const program = edit.replace(find, by, uri);
    const still = uri === MAIN ? NOTES : MAIN;
    expect(edit.compiler.morphWorkStats).toEqual(before);
    expect(reported(program, still)).toEqual(reported(edit.program, still));
    expect(reported(program, uri)).not.toEqual(reported(edit.program, uri));
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
  });

  test("a preview that shifts the morphs leaves the compiled text's diagnostics in place", () => {
    const edit = session(SHIFTED);
    const before = edit.compiler.morphWorkStats.issueCollections;
    const start = { line: 0, character: 0 };
    quiet(() =>
      edit.compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges: [{ range: { start, end: start }, text: "const first = 1\n" }],
      } as never),
    );
    const program = compile(edit.compiler);
    expect(edit.compiler.morphWorkStats.issueCollections).toBe(before);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
  });

  test("the word `morph` typed into a script that writes no morph checks no morph again", () => {
    const edit = session();
    const before = { ...edit.compiler.morphWorkStats };
    const program = edit.replace("The lamp is out.", "The shadows morph.", NOTES);
    expect(Object.keys(program.scripts)).toContain(NOTES);
    expect(edit.compiler.morphWorkStats).toEqual(before);
    expect(diagnosticsOf(program)).toEqual(diagnosticsOf(edit.cold()));
  });
});
