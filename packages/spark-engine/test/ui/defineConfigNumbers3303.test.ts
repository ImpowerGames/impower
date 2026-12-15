import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { partsOf } from "../harness/markedParts";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SCENE = `
scene start
  [[show backdrop bg at sofa]]
  One.
end
`;

const ASSETS: File[] = [
  { uri: "inmemory:///bg.png", type: "image", name: "bg", ext: "png", src: "/file:/proj/bg.png?v=1" },
];

interface Case {
  kind: string;
  name: string;
  path: string[];
  number: string;
  quoted: string;
  expected: unknown;
}

const CASES: Case[] = [
  {
    kind: "style",
    name: "card",
    path: ["opacity"],
    number: "define style.card { opacity = 0.5 }",
    quoted: 'define style.card { opacity = "0.5" }',
    expected: "0.5",
  },
  {
    kind: "animation",
    name: "pulse",
    path: ["timing", "duration"],
    number: "define animation.pulse { timing { duration = 0.8 } }",
    quoted: 'define animation.pulse { timing { duration = "0.8" } }',
    expected: 0.8,
  },
  {
    kind: "theme",
    name: "dusk",
    path: ["scale"],
    number: "define theme.dusk { scale = 2 }",
    quoted: 'define theme.dusk { scale = "2" }',
    expected: 2,
  },
  {
    kind: "framing",
    name: "sofa",
    path: ["zoom"],
    number: 'define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }',
    quoted: 'define framing.sofa { x = "60%", y = "100%", zoom = "1.2" }',
    expected: 1.2,
  },
  {
    kind: "stream",
    name: "main",
    path: ["carry"],
    number: "define stream.main { carry = 1 }",
    quoted: 'define stream.main { carry = "1" }',
    expected: 1,
  },
  {
    kind: "morph",
    name: "blink",
    path: ["timing", "duration"],
    number: "define morph.blink { timing { duration = 0.25 } }",
    quoted: 'define morph.blink { timing { duration = "0.25" } }',
    expected: 0.25,
  },
];

const FRAMING = 'define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }';

const declared = async (declaration: string, kind: string, name: string) => {
  const source = `${kind === "framing" ? "" : `${FRAMING}\n`}${declaration}\n${SCENE}`;
  const h = createHarness(source, 0, { assets: ASSETS });
  await h.ready;
  return (h.game.context as Record<string, Record<string, unknown>>)[kind]?.[name] as Record<string, unknown> | undefined;
};

const at = (struct: Record<string, unknown> | undefined, path: string[]) =>
  path.reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], struct);

const PORTRAIT: File = { uri: "inmemory:///bunny.png", type: "image", name: "bunny", ext: "png", src: "/file:/proj/bunny.png?v=1" };

const played = async (declaration: string) => {
  const h = createHarness(`${declaration}\nscene start\n  Hi.\nend\n`, 0, { assets: [...ASSETS, PORTRAIT] });
  await h.ready;
  h.jumpToFlow("start");
  const ui = h.game.module.ui;
  await ui.image.write("portrait", [{ control: "show", assets: ["bunny"] }], true);
  await flushMicrotasks();
  const beat = h.game.module.interpreter.parse(partsOf("[[animate portrait with pulse]] Hello"), "main", {} as any);
  h.reset();
  await ui.image.write("portrait", beat.image!["portrait"]!, false);
  await flushMicrotasks();
  const animation = h.messages
    .filter((m: any) => m?.method === "ui/write-image" && m.params?.target === "portrait")
    .at(-1)?.params.instructions.at(-1)?.targetAnimations?.[0];
  return animation && { keyframes: animation.keyframes, timing: animation.timing };
};

describe("keyframes written in `define animation.NAME` play as the keyword form's do (I-3303)", () => {
  it("`(from)`, `(50%)` and `(to)` keys play the animation the keyword form's `from`, `50%` and `to` keys play", async () => {
    const keyword = await played(
      "animation pulse {\n  keyframes {\n    from { opacity = 0.4 }\n    50% { opacity = 1 }\n    to { opacity = 0.4 }\n  }\n  timing { duration = 0.8 }\n}",
    );
    expect(keyword?.keyframes?.length).toBe(3);
    const define = await played(
      'define animation.pulse {\n  keyframes {\n    (from) { opacity = 0.4 }\n    (50%) { opacity = 1 }\n    (to) { opacity = 0.4 }\n  }\n  timing { duration = "0.8" }\n}',
    );
    expect(define).toEqual(keyword);
  });

  it("a keyframe list plays the animation the keyword form's list plays", async () => {
    const keyword = await played(
      "animation pulse {\n  keyframes {\n    { offset = 0; opacity = 0 }\n    { offset = 1; opacity = 1 }\n  }\n  timing { duration = 0.8 }\n}",
    );
    expect(keyword?.keyframes?.length).toBe(2);
    const define = await played(
      "define animation.pulse {\n  keyframes {\n    { offset = 0, opacity = 0 }\n    { offset = 1, opacity = 1 }\n  }\n  timing { duration = 0.8 }\n}",
    );
    expect(define).toEqual(keyword);
  });
});

describe("a number property written as a number and as a string holding it behaves the same (I-3303)", () => {
  for (const c of CASES) {
    it(`in \`define ${c.kind}.${c.name}\`, \`${c.path.join(".")}\``, async () => {
      const number = await declared(c.number, c.kind, c.name);
      const quoted = await declared(c.quoted, c.kind, c.name);
      expect(number).toBeDefined();
      expect(at(number, c.path)).toEqual(c.expected);
      expect(quoted).toEqual(number);
    });
  }

  it("a framing's zoom written in quotes frames the picture as the number does", async () => {
    const framed = async (declaration: string) => {
      const h = createHarness(`${declaration}\n${SCENE}`, 0, { assets: ASSETS });
      await h.ready;
      h.jumpToFlow("start");
      const beat = h.nextBeat();
      expect(beat).toBeTruthy();
      await h.display(beat!, true);
      await flushMicrotasks();
      return h.messages
        .filter((m: any) => m?.method === "ui/write-image" && m.params?.target === "backdrop")
        .at(-1)
        ?.params.instructions.filter((i: any) => i.content)
        .map((i: any) => i.framing);
    };
    const number = await framed(CASES[3]!.number);
    expect(number).toEqual([{ x: 0.6, y: 1, zoom: 1.2 }]);
    expect(await framed(CASES[3]!.quoted)).toEqual(number);
  });
});
