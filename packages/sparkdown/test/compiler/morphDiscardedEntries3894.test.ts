import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="rim.dialogue default"><path data-name="edge" d="M0,0 L100,0 L100,50 L0,50Z"/></g>
<g data-name="rim.action"><path data-name="edge" d="M0,0 L100,10 L100,40 L0,50Z"/></g>
<g data-name="offset.off default"><path data-name="wedge" d="M0,0 L10,0 L5,0Z"/></g>
<g data-name="offset.on"><path data-name="wedge" d="M0,0 L10,0 L5,-10Z"/></g>
</svg>`;

function diagnosticsOf(text: string) {
  const source = `${text}\nscene start\n  Hello.\nend\n`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      { uri: "file:///box.svg", type: "image", name: "box", ext: "svg", data: BOX },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = source.split("\n");
  return (program.diagnostics?.[URI] ?? []).map((d) => {
    const { start, end } = d.range;
    return [
      start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      typeof d.message === "string" ? d.message : d.message.value,
    ];
  });
}

const define = (head: string, keyframes: string, trigger?: string) =>
  `define ${head} {\n  method = "match"\n  keyframes {\n${keyframes}\n  }\n${trigger ? `  timing { trigger = "${trigger}" }\n` : ""}}\n`;

const POSE = `rim { state = "dialogue" }`;
const FROM = `(from) { ${POSE} }`;
const TO = `(to) { rim { state = "action" } }`;
const OFFSET_ON = `offset { state = "on" }`;
const OFFSET_OFF = `offset { state = "off" }`;

const REMOVE_OFFSET = "A keyframe written as `(from)` takes its offset from that position. Remove `offset`.";
const RESERVED =
  "A keyframe cannot pose a group named `offset`: in a keyframe `offset` is its position, so this pose is lost. Rename the group in the artwork.";
const NO_FIRST_STATE = [
  '"action"',
  "`rim` takes a `state` in a later keyframe but not in the first one. Each group a morph drives starts from the state written in its first keyframe: add `rim { state = … }` to the first keyframe.",
];
const BARE_WORD = "`dialogue` is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`.";
const POSES_NOTHING = "This keyframe poses nothing: add a container such as `eyes { state = … }`.";

describe.each([["default", undefined], ["appear", "appear"], ["speech", "speech"]] as const)(
  "a morph with the %s trigger reports each entry its keyframe positions discard (#3894)",
  (_name, trigger) => {
    const found = (keyframes: string) => diagnosticsOf(define("morph.shift", keyframes, trigger));

    test("keyframes that lose nothing give no diagnostic", () => {
      expect(found(`${FROM}\n${TO}`)).toEqual([]);
      expect(found(`{ offset = 0, ${POSE} }\n{ offset = 1, ${POSE} }`)).toEqual([]);
    });

    test("an assignment beside the positions is reported once", () => {
      expect(found(`from = rim.dialogue\n${FROM}\n${TO}`)).toEqual([
        ["from", "`from` is ignored here. A `keyframes` block with positions holds only positions such as `(from)`."],
      ]);
    });

    test("an `offset` inside a position is reported on its own line, whatever its value", () => {
      for (const written of ["offset = 0.5", "offset = 0", "offset = unset_name"]) {
        expect(found(`(from) {\n${written}\n${POSE}\n}\n${TO}`)).toEqual([[written, REMOVE_OFFSET]]);
      }
    });

    test("a position holding only an `offset` is told to remove it and still to pose something", () => {
      expect(found(`(from) {\noffset = 0.5\n}\n${TO}`)).toEqual([["(from) {", POSES_NOTHING], ["offset = 0.5", REMOVE_OFFSET], NO_FIRST_STATE]);
    });

    test("each bare item inside a position is reported on its own line, in place of a keyframe that poses nothing", () => {
      expect(found(`(from) {\nrim.dialogue\n"action"\n}\n${TO}`)).toEqual([
        ["rim.dialogue", "`rim.dialogue` is not a pose. Write `rim { state = \"dialogue\" }`."],
        ['"action"', "`action` is not a pose. Write a group with its state, such as `eyes { state = \"closed\" }`."],
        NO_FIRST_STATE,
      ]);
    });

    test("a bare word inside a position, alone or beside another item, is reported as an entry that is not a pose", () => {
      expect(found(`(from) { dialogue }\n${TO}`)).toEqual([["dialogue", BARE_WORD], NO_FIRST_STATE]);
      expect(found(`(from) {\nrim.dialogue\ncontent #kind=dialogue\n}\n${TO}`)).toEqual([
        ["rim.dialogue", "`rim.dialogue` is not a pose. Write `rim { state = \"dialogue\" }`."],
        ["dialogue", BARE_WORD],
        NO_FIRST_STATE,
      ]);
    });

    test("a picture group named `offset` is reported as a name a keyframe reserves", () => {
      expect(found(`(from) { ${OFFSET_OFF} }\n(to) { ${OFFSET_ON} }`)).toEqual([[OFFSET_OFF, RESERVED], [OFFSET_ON, RESERVED]]);
      expect(found(`(from) {\n${OFFSET_OFF}\n${POSE}\n}\n${TO}`)).toEqual([[OFFSET_OFF, RESERVED]]);
    });

    test("a position holding both an `offset` number and an `offset` group reports each as what it is", () => {
      const both = [[OFFSET_OFF, RESERVED], ["offset = 0.5", REMOVE_OFFSET]];
      expect(found(`(from) {\n${OFFSET_OFF}\noffset = 0.5\n${POSE}\n}\n${TO}`)).toEqual(both);
      expect(found(`(from) {\noffset = 0.5\n${OFFSET_OFF}\n${POSE}\n}\n${TO}`)).toEqual(both);
    });

    test("a list entry posing a group named `offset` names the reserved word, before or after its position", () => {
      const both = [[OFFSET_OFF, RESERVED], [OFFSET_ON, RESERVED]];
      expect(found(`{\n${OFFSET_OFF}\n}\n{\n${OFFSET_ON}\n}`)).toEqual(both);
      expect(found(`{\noffset = 0\n${OFFSET_OFF}\n}\n{\noffset = 1\n${OFFSET_ON}\n}`)).toEqual(both);
      expect(found(`{\n${OFFSET_OFF}\noffset = 0\n}\n{\n${OFFSET_ON}\noffset = 1\n}`)).toEqual(both);
    });
  },
);

describe("a morph that inherits its keyframes (#3894)", () => {
  test.each([
    ["its parent's trigger", "duration = 0.5"],
    ["a change trigger", 'trigger = "change"'],
  ])("with %s leaves the report to the morph that writes them", (_name, timing) => {
    const child = `\ndefine morph.shift as base {\n  timing { ${timing} }\n}\n`;
    const found = (from: string) => diagnosticsOf(define("morph.base", `(from) {\n${from}\n}\n(to) { rim { translate = "0 8px" } }`) + child);
    expect(found(`offset = 0.5\n${POSE}`).filter(([, message]) => message!.includes(REMOVE_OFFSET))).toEqual([["offset = 0.5", REMOVE_OFFSET]]);
    expect(found(`${OFFSET_OFF}\n${POSE}`).filter(([, message]) => message!.includes(RESERVED))).toEqual([[OFFSET_OFF, RESERVED]]);
    expect(found("rim.dialogue").filter(([, message]) => message!.includes("is not a pose"))).toEqual([
      ["rim.dialogue", "`rim.dialogue` is not a pose. Write `rim { state = \"dialogue\" }`."],
    ]);
  });
});

describe("a change morph reports each discarded entry once (#3894)", () => {
  const found = (keyframes: string) => diagnosticsOf(define("morph.shift", keyframes, "change"));

  test.each([
    ["an assignment beside the positions", `to = rim.dialogue\n${FROM}\n${TO}`, "to = rim.dialogue", "`to` is not a keyframe. Write each keyframe as a position holding its pose, such as `(from) { eyes { state = \"closed\" } }`."],
    ["an `offset` inside a position", `(from) {\noffset = 0.5\n${POSE}\n}\n${TO}`, "offset = 0.5", REMOVE_OFFSET],
    ["a position holding only an `offset`", `(from) {\noffset = 0.5\n}\n${TO}`, "offset = 0.5", REMOVE_OFFSET],
    ["a bare item inside a position", `(from) { rim.dialogue }\n${TO}`, "rim.dialogue", "`rim.dialogue` is not a pose. Write `rim { state = \"dialogue\" }`."],
    ["a bare word inside a position", `(from) { dialogue }\n${TO}`, "dialogue", BARE_WORD],
    ["a group named `offset`", `(from) { ${OFFSET_OFF} }\n${TO}`, OFFSET_OFF, RESERVED],
  ])("%s", (_name, keyframes, text, message) => {
    expect(found(keyframes)).toEqual([[text, message]]);
  });
});
