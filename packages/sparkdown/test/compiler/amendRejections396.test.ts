import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { ChunkStore } from "../../src/program/ChunkStore";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { describeRoot, errorsOf, MAIN_URI, programCompiler, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

const PROJECT = `define ware {
  price = 1
}

define ware.lamp {
  price = 5
}

define animation.lamp {
}

define framing.lamp {
}

define morph.lamp {
  method = "bend"
  keyframes {
    (from) { mouth { state = "closed" } }
    (to) { mouth { state = "open" } }
  }
}

define style.lamp {
  color = "red"
}

define texteffect.lamp {
}

define theme.lamp {
}

component tile {
  text "tile"
}

scene start
  Hello.
  fin
end
`;

const compile = (block: string): SparkProgram =>
  programCompiler({ [MAIN_URI]: `${PROJECT}\n${block}\n` }, { seedBuiltinsIntoStory: true }).compile().program;

const storyOf = (chunks: ProgramRoot): string[] =>
  describeRoot(chunks)
    .filter((row) => !/^(declarations|initialization) /.test(row))
    .map((row) => row.replace(/ span .*/, ""));

const effectOf = (program: SparkProgram): Record<string, string> => {
  const { context, sparkle, morphs, assets, definitionLayers, defineBindings, styleImages, imageThings } = program;
  const parts = {
    context,
    sparkle,
    morphs: { ...morphs, revision: undefined },
    assets,
    definitionLayers,
    defineBindings: [...(defineBindings ?? [])],
    styleImages,
    imageThings,
    live: buildDefinesContext(new ChunkStore().runtimeDefines(program.chunks!)),
    story: storyOf(program.chunks!),
  };
  return Object.fromEntries(Object.entries(parts).map(([part, value]) => [part, JSON.stringify(value) ?? ""]));
};

const partsChangedBy = (program: SparkProgram, without: Record<string, string>): string[] =>
  Object.entries(effectOf(program)).flatMap(([part, value]) => (value === without[part] ? [] : [part]));

const reportsOf = (program: SparkProgram) => [...errorsOf(program), ...warningsOf(program)];

const BODIES: Record<string, { name: string; reads: string; fails?: string }> = {
  ware: { name: "lamp", reads: "price = 9", fails: 'prise = 9\n  price = "cheap"' },
  config: { name: "ui", reads: "breakpoints { xs = 1 }", fails: "brakepoints { xs = 1 }" },
  character: { name: "$default", reads: 'name = "Lamp"', fails: "nane = 9\n  name = 9" },
  typewriter: { name: "title", reads: "letter_pause = 9", fails: "leter_pause = 9" },
  synth: { name: "$default", reads: "pitch { frequency = 9 }", fails: "pich { frequency = 9 }" },
  animation: { name: "lamp", reads: "timing { duration = 2 }", fails: 'speed = 3\n  timing { duration = "long" }' },
  style: { name: "lamp", reads: 'color = "blue"', fails: 'image_slice = "-5"\n  image = "nowhere"' },
  theme: { name: "lamp", reads: "breakpoints { sm = 100 }", fails: "store note = 1" },
  framing: { name: "lamp", reads: "zoom = 2", fails: "zoom = -2" },
  morph: { name: "lamp", reads: 'blend = "fade"', fails: 'method = "nope"\n  speed = 2' },
  texteffect: { name: "lamp", reads: "timing { duration = 2 }", fails: "speed = 2" },
  layout: { name: "main", reads: "playfield" },
  component: { name: "tile", reads: "playfield" },
};

const TREES: ReadonlySet<string> = new Set(["layout", "component"]);

const headersOf = (kind: string, name: string): string[] =>
  TREES.has(kind)
    ? [
        `override ${kind} ${name} {`,
        `override ${kind} {`,
        `override ${kind}.${name} {`,
        `replace ${kind} {`,
        `replace ${kind}.${name} {`,
        `replace ${kind} ${name} big {`,
        `replace ${kind} ${name}\n{`,
        `replace ${kind} ${name} // note\n{`,
      ]
    : [
        `replace ${kind} {`,
        `override ${kind} as lamp {`,
        `replace ${kind} as lamp {`,
        `override ${kind} big {`,
        `replace ${kind} big {`,
        `override ${kind}. {`,
        `override define ${kind} {`,
        ...(name.startsWith("$")
          ? []
          : [
              `override ${kind}.${name} big {`,
              `replace ${kind}.${name} big {`,
              `override ${kind}.${name}.size {`,
              `replace ${kind}.${name}.size {`,
              `override ${kind}.${name}\n{`,
              `replace ${kind}.${name}\n{`,
              `override ${kind}.${name} // note\n{`,
              `replace ${kind}.${name} /* note */\n{`,
            ]),
      ];

describe("a header that cannot be used", () => {
  const without = effectOf(compile(""));

  describe.each(Object.entries(BODIES))("on a %s", (kind, { name, reads, fails }) => {
    test.each(headersOf(kind, name))("%j is one report and changes nothing", (header) => {
      const program = compile(`${header}\n  ${[reads, ...(fails ? [fails] : [])].join("\n  ")}\n}`);
      expect(errorsOf(program)).toEqual([]);
      expect(warningsOf(program).slice(1)).toEqual([]);
      expect(warningsOf(program)).toHaveLength(1);
      expect(partsChangedBy(program, without)).toEqual([]);
    });
  });

  test.each([
    ["override view.main {", coded("unknown-override-kind", { kind: "view" })],
    ["replace view.main {", coded("unknown-replace-kind", { kind: "view" })],
    ["override view {", coded("unknown-override-kind", { kind: "view" })],
    ["replace view {", coded("unknown-replace-kind", { kind: "view" })],
    ["replace view main {", coded("unread-amend-header", { mode: "replace", header: "replace view", form: "replace view.main { … }" })],
    ["override view main {", coded("unread-amend-header", { mode: "override", header: "override view", form: "override view.main { … }" })],
    ["override script.main {", coded("unknown-override-kind", { kind: "script" })],
    ["replace script.main {", coded("unknown-replace-kind", { kind: "script" })],
  ])("%j names no kind and changes nothing", (header, report) => {
    const program = compile(`${header}\n  price = 9\n}`);
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program).map(([, message]) => message)).toEqual([
      expect.stringContaining(report),
    ]);
    expect(partsChangedBy(program, without).filter((part) => part !== "story")).toEqual([]);
  });

  test("the layout `main` is no definition of a kind the author names `view`", () => {
    const kind = "define view {\n  price = 1\n}\n\ndefine view.hud {\n}\n";
    const plain = effectOf(compile(kind));
    const shown = (block: string) => {
      const program = compile(`${kind}\n${block}`);
      expect(errorsOf(program), block).toEqual([]);
      expect(partsChangedBy(program, plain).filter((part) => part !== "story"), block).toEqual([]);
      return warningsOf(program).map(([, message]) => message);
    };
    expect(shown("override view.main {\n  price = 9\n}")).toEqual([coded("amend-target", { name: "main", kind: "view" })]);
    expect(shown("replace view.main {\n  prise = 9\n}")).toEqual([coded("amend-target", { name: "main", kind: "view" })]);
    expect(shown("replace hud {\n}")).toEqual([coded("unknown-replace-kind", { kind: "hud" })]);
  });

  test("changes something when it can be used", () => {
    for (const [kind, { name, reads }] of Object.entries(BODIES)) {
      const target = TREES.has(kind) ? `replace ${kind} ${name}` : name.startsWith("$") ? `override ${kind}` : `override ${kind}.${name}`;
      for (const comment of ["", "/* note */ "]) {
        const program = compile(`${target} ${comment}{\n  ${reads}\n}`);
        expect(reportsOf(program), kind).toEqual([]);
        expect(partsChangedBy(program, without), kind).not.toEqual([]);
      }
    }
  });
});
