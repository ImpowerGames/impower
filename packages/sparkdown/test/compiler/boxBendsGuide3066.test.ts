import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { streamPropsOf } from "./streamPropsOf";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");
const SAMPLE = resolve(HERE, "../../docs/samples/bending-box");
const URI = "file:///main.sd";

const ART = readdirSync(resolve(SAMPLE, "assets")).map((file) => {
  const [name, ext] = file.split(".");
  return { uri: `file:///assets/${file}`, type: "image", name, ext, data: readFileSync(resolve(SAMPLE, "assets", file), "utf8") };
});

const SAMPLE_SCRIPT = readFileSync(resolve(SAMPLE, "main.sd"), "utf8");

const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

const WORKED = section(readFileSync(resolve(GUIDE, "Layouts.md"), "utf8"), "### A box that bends between kinds of text", "### The `textstream` layout");

const sparkdownBlocks = (text: string): string[] => [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

const compile = (script: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: script, version: 1, languageId: "sparkdown" }, ...ART.map((art) => ({ ...art }))],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const diagnosticsOf = (program: ReturnType<typeof compile>) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => `${d.range?.start?.line + 1}: ${typeof d.message === "string" ? d.message : d.message?.value}`);

const CHANGE_MORPHS = {
  rim_in: { from: { rim: "dialogue" }, to: { rim: "action" } },
  rim_out: { from: { rim: "action" }, to: { rim: "dialogue" } },
  screen_on: { to: { screen: "on" } },
  screen_off: { to: { screen: "off" } },
  wedge_up: { to: { header: "on" } },
  wedge_down: { to: { header: "off" } },
  phone_in: { to: { shape: "phone" } },
  phone_out: { to: { shape: "box" } },
};

const pictures = (style: Record<string, any> | undefined): Record<string, string> =>
  Object.fromEntries(
    Object.entries(style ?? {}).flatMap(([key, value]) =>
      key === "image" ? [["", value]] : value && typeof value === "object" && "image" in value ? [[key, value.image]] : [],
    ),
  );

const BOX_PICTURES = {
  "": "ui_box",
  "@showing(action)": "ui_box:rim.action",
  "@showing(display)": "ui_box:screen.on",
  "@showing(exchange)": "ui_box:header.on",
  "@showing(phone)": "ui_box:shape.phone",
};

const BUTTON_PICTURES = {
  "": "ui_button",
  "@hovered": "ui_button:pose.raised",
  "@pressed": "ui_button:pose.pressed",
};

describe("the bending box sample and its worked example in Layouts (#3066)", () => {
  test("the sample project compiles with no diagnostics, and its box follows the kinds of line", () => {
    const program = compile(SAMPLE_SCRIPT);
    expect(diagnosticsOf(program)).toEqual([]);
    expect(program.context?.["typewriter"]?.["display"]?.["letter_pause"]).toBe(0.04);
    expect(streamPropsOf(program, "phone")).toEqual({ advance: "auto" });
    expect(program.styleImages?.["box"]).toEqual({ showing: ["action", "display", "exchange", "phone"], always: true });
    expect(pictures(program.context?.["style"]?.["box"])).toEqual(BOX_PICTURES);
    expect(pictures(program.context?.["style"]?.["hud"]?.[">> menu_button"])).toEqual(BUTTON_PICTURES);
    expect(pictures(program.context?.["style"]?.["textbox"]?.[">> continuemark"])).toEqual({ "": "ui_arrow" });
    expect(program.morphs?.change).toMatchObject(CHANGE_MORPHS);
  });

  test("the sample's story names the box in one directive only, the line that shows a picture in it", () => {
    const story = SAMPLE_SCRIPT.slice(SAMPLE_SCRIPT.indexOf("scene start"));
    const directives = story.split("\n").filter((line) => /\[\[.*\bbox\b.*\]\]/.test(line));
    expect(directives.map((line) => line.trim())).toEqual(["[[show box ui_box:header.on]]"]);
  });

  test("each example in the worked section compiles against the sample's art", () => {
    const blocks = sparkdownBlocks(WORKED);
    expect(blocks).toHaveLength(4);
    const [box, bends, around, story] = blocks;
    for (const example of [box!, bends!, `${box}\n${around}`]) {
      expect(diagnosticsOf(compile(`${example}\nscene start\n  Hello.\nend\n`))).toEqual([]);
    }
    expect(diagnosticsOf(compile(`define character.ben {\n  name = "BEN"\n}\n${box}\n${story}`))).toEqual([]);
    expect(pictures(compile(`${box}\nscene start\n  Hello.\nend\n`).context?.["style"]?.["box"])).toEqual(BOX_PICTURES);
    const aroundStyles = compile(`${box}\n${around}\nscene start\n  Hello.\nend\n`).context?.["style"];
    expect(pictures(aroundStyles?.["hud"]?.[">> menu_button"])).toEqual(BUTTON_PICTURES);
    expect(pictures(aroundStyles?.["textbox"]?.[">> continuemark"])).toEqual({ "": "ui_arrow" });
    expect(compile(bends!).morphs?.change).toEqual(CHANGE_MORPHS);
  });

  test("the worked section's examples are the sample's own text", () => {
    const [box, , around, story] = sparkdownBlocks(WORKED);
    for (const line of [...box!.split("\n"), ...story!.split("\n").slice(1, -2)]) {
      expect(SAMPLE_SCRIPT).toContain(line);
    }
    expect(SAMPLE_SCRIPT).toContain('  image = "ui_arrow"');
    expect(around).toContain('(@pressed) { image = "ui_button:pose.pressed" }');
  });

  test("the layer names in the worked section are the art's", () => {
    const listing = WORKED.slice(WORKED.indexOf("```\nshape.phone"), WORKED.indexOf("```", WORKED.indexOf("```\nshape.phone") + 3));
    const listed = new Set(listing.split("\n").map((line) => line.trim()).filter((line) => line && line !== "```"));
    const box = readFileSync(resolve(SAMPLE, "assets", "ui_box.svg"), "utf8");
    const drawn = new Set([...box.matchAll(/data-name="([^"]+)"/g)].map((m) => m[1]!));
    expect(listed).toEqual(drawn);
  });

  test("the section points to the reference text the other slices wrote", () => {
    expect(WORKED).toContain("](./StyleProps.md#image)");
    expect(WORKED).toContain("](./PortraitMorphs.md#naming-the-change)");
    expect(WORKED).toContain("](./StyleProps.md#appearing-and-leaving)");
    expect(WORKED).toContain("](./StyleProps.md#a-script-line-and-a-style-on-one-element)");
  });
});
