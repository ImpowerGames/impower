import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const GUIDE = resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/guide");
const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z"/></g>
<g data-name="header.on"><path data-name="wedge" d="M0,0 L10,0 L5,5Z"/></g>
</svg>`;

const BUTTON = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40">
<g data-name="pose.rest default"><path data-name="face" d="M0,0 L100,0 L100,40 L0,40Z"/></g>
<g data-name="pose.raised"><path data-name="face" d="M0,-4 L100,-4 L100,36 L0,36Z"/></g>
<g data-name="pose.pressed"><path data-name="face" d="M0,4 L100,4 L100,44 L0,44Z"/></g>
</svg>`;

const chapter = (name: string) => readFileSync(resolve(GUIDE, name), "utf8");

const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

const sparkdownBlocks = (text: string): string[] => [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

const compile = (example: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${example}\nscene start\n  Hello.\nend\n`, version: 1, languageId: "sparkdown" },
      { uri: "file:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
      { uri: "file:///ui_button.svg", type: "image", name: "ui_button", ext: "svg", data: BUTTON },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

describe("the guide's `image` examples (#3062)", () => {
  const image = section(chapter("StyleProps.md"), "## Image", "## Effects");
  const [box, button] = sparkdownBlocks(image);

  test("the text box in Styling compiles, and its style tests `@showing(action)`", () => {
    const program = compile(box!);
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.styleImages).toEqual({ box: { showing: ["action"], always: true } });
    expect(program.morphs?.change).toEqual({ box_shape: {} });
  });

  test("the button in Styling compiles, with a named look for each state", () => {
    const program = compile(button!);
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.styleImages).toEqual({ confirm: { always: true } });
    expect(Object.keys(program.context?.["filtered_image"] ?? {})).toEqual(
      expect.arrayContaining(["ui_button:pose.raised", "ui_button:pose.pressed"]),
    );
  });

  test("the box in Screens compiles", () => {
    const screens = sparkdownBlocks(section(chapter("Screens.md"), "A screen's own elements can hold a picture", "The screen's root element"));
    expect(screens).toHaveLength(1);
    const program = compile(screens[0]!);
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.styleImages).toEqual({ box: { showing: ["action"], always: true } });
  });

  test("Portraits and Portrait Morphs point to it", () => {
    expect(chapter("Portraits.md")).toContain("[`image`](./StyleProps.md#image)");
    expect(section(chapter("PortraitMorphs.md"), "### Playing on a change", "### Replaying part of a play")).toContain(
      "[`image`](./StyleProps.md#image)",
    );
  });
});
