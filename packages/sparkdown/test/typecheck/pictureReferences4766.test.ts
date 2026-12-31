import { afterAll, describe, expect, test, vi } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { undeclaredKey } from "../missingNames";
import { coded } from "../reportText";
import { reports, SCENE, STRICT, wrong } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });
afterAll(disposeAnalyses);

const PICTURE = lines("define image.mia {", '  src = "mia.svg"', `  data = "<svg><g data-name='face.sad'/></svg>"`, "}");

const MODES: [string, string][] = [
  ["strict", STRICT],
  ["the default mode", ""],
];

describe.each(MODES)("the type checker reads a picture with options as the picture (I-4766) in %s", (_mode, header) => {
  const given = (declared: string, value: string) => `${header}${PICTURE}${lines("define hero {", `  ${declared} = ${value}`, "}")}${SCENE}`;

  test.each([
    ["number", [wrong("image.mia:sad", "number", "image")]],
    ["string", [wrong("image.mia:sad", "string", "image")]],
    ["image", []],
    ["any", []],
  ])("a property typed %s", async (type, expected) => {
    const plain = await reports(given(`portrait: ${type}`, "image.mia"));
    const look = await reports(given(`portrait: ${type}`, "image.mia:sad"));
    expect(look).toEqual(expected);
    expect(look).toEqual(plain.map((report) => report.replace("image.mia:", "image.mia:sad:")));
  });

  test("a picture the project does not have is reported beside the wrong type, as without options", async () => {
    const plain = await reports(given("portrait: number", "image.nosuch"));
    const look = await reports(given("portrait: number", "image.nosuch:sad"));
    expect(look).toEqual([`nosuch: ${coded("unresolved-name", { type: "image", name: "nosuch" })}`, wrong("image.nosuch:sad", "number", "image")]);
    expect(look).toEqual(plain.map((report) => report.replace("image.nosuch:", "image.nosuch:sad:")));
  });

  test("a value in a function", async () => {
    const text = (value: string) => `${header}${PICTURE}${lines("function pick()", `  local size: number = ${value}`, "  return size", "end")}${SCENE}`;
    const plain = await reports(text("image.mia"));
    expect(await reports(text("image.mia:sad"))).toEqual(plain.map((report) => report.replace("image.mia:", "image.mia:sad:")));
  });

  test("a character's avatar", async () => {
    const text = `${header}${PICTURE}${lines("define character.MIA {", '  name = "Mia"', "  avatar = image.mia:sad", "}")}${lines("scene start", "  MIA: Hello.", "end")}`;
    expect(await reports(text)).toEqual([]);
  });
});

describe("a picture with options is checked in every place the plain picture is (I-4766)", () => {
  const inScene = (...rows: string[]) => lines("scene start", ...rows.map((row) => `  ${row}`), "end");
  const PICK = lines("function pick(x)", "  return x", "end");

  test.each<[string, (picture: string) => string]>([
    ["a layout's handler", (picture) => PICK + lines("layout hud {", `  button "A" @click=pick((${picture}).nosuch)`, "}") + SCENE],
    ["a layout's handler with a body", (picture) => PICK + lines("layout hud {", `  button "A" @click={ pick((${picture}).nosuch) }`, "}") + SCENE],
    ["a definition's comparison", (picture) => lines("define hero {", `  a = (${picture}).nosuch == 1`, "}") + SCENE],
    ["a definition's `if` expression", (picture) => lines("define hero {", `  a = if (${picture}).nosuch then 1 else 2`, "}") + SCENE],
    ["a definition's `not`", (picture) => lines("define hero {", `  a = not (${picture}).nosuch`, "}") + SCENE],
    ["a property given to `new`", (picture) => lines("define hero {", "  a = 1", "}", "function make()", `  return new hero { a = (${picture}).nosuch }`, "end") + SCENE],
    ["a table in a definition", (picture) => lines("define hero {", `  a = { (${picture}).nosuch }`, "}") + SCENE],
    ["a definition's method", (picture) => lines("define hero {", "  look()", `    return (${picture}).nosuch`, "  end", "}") + SCENE],
    ["a function", (picture) => lines("function pick()", `  return (${picture}).nosuch`, "end") + SCENE],
    ["a function in a store", (picture) => lines(`store shown = (${picture}).nosuch`) + SCENE],
    ["a line's value", (picture) => inScene(`Hello {(${picture}).nosuch}.`)],
    ["a scene's local", (picture) => inScene(`& local shown = (${picture}).nosuch`, "Hello {shown}.")],
    ["a scene's condition", (picture) => inScene(`if (${picture}).nosuch then`, "  Hello.", "end")],
    ["an arm of a scene's alternator", (picture) => inScene("queue", `  | Hello {(${picture}).nosuch}.`, "  | Hello.", "end")],
    ["a choice's text", (picture) => inScene("choose", `  * Go {(${picture}).nosuch}`, "    Hello.", "end")],
  ])("%s", async (_place, text) => {
    for (const [, header] of MODES) {
      const plain = await reports(`${header}${PICTURE}${text("image.mia")}`);
      const look = await reports(`${header}${PICTURE}${text("image.mia:face.sad")}`);
      expect(look.map((report) => report.replace("image.mia:face.sad", "image.mia"))).toEqual(plain);
      expect(plain.filter((report) => report.startsWith("nosuch: "))).toEqual([`nosuch: ${undeclaredKey("nosuch", "mia")}`]);
    }
  });
});

test("a local, a parameter or a scene's own value named `image` does not stand for the picture", async () => {
  const inFunction = (...rows: string[]) => `${STRICT}${PICTURE}${lines(...rows, "end")}${SCENE}`;
  const inScene = (...rows: string[]) =>
    `${STRICT}${PICTURE}${lines(...rows, "  & local pic: image = image.mia:sad", "  & local size: number = image.mia:sad", "  Hello {image} {pic} {size}.", "end")}`;
  const wrongSize = [wrong("image.mia:sad", "number", "image")];
  const pictures = ["  local pic: image = image.mia:sad", "  local size: number = image.mia:sad", "  return image, pic, size"];
  expect(await reports(inFunction("function pick(image: string)", ...pictures))).toEqual(wrongSize);
  expect(await reports(inFunction("function pick()", "  local image = { mia = 42 }", ...pictures))).toEqual(wrongSize);
  expect(await reports(inScene("scene start", "  & local image = 1"))).toEqual(wrongSize);
  expect(await reports(inScene("scene start", "  -> later(1)", "end", "scene later(image: number)"))).toEqual(wrongSize);
  const missing = `nosuch: ${undeclaredKey("nosuch", "mia")}`;
  expect(await reports(inFunction("function pick()", "  local image = 1", "  define hero {", "    a = not (image.mia:sad).nosuch", "  }", "  return image"))).toContain(missing);
  expect(await reports(inFunction("function pick()", "  local image = 1", "  return (image.mia:sad).nosuch, image"))).toEqual([missing]);
});

describe.each(MODES)("a check that follows a picture's definition follows it through its options (I-4766) in %s", (_mode, header) => {
  const TINTED = lines("define image.mia {", '  src = "mia.svg"', "  function tint(_strength)", "    return 1", "  end", "}");
  const ITEM = lines("define item {", "  sharp = 1", "}");
  const inFunction = (...rows: string[]) => lines("function _use(_give)", ...rows.map((row) => `  ${row}`), "end");
  const both = async (text: (picture: string) => string) => {
    const [plain, look] = [await reports(header + TINTED + ITEM + text("image.mia") + SCENE), await reports(header + TINTED + ITEM + text("image.mia:face.sad") + SCENE)];
    expect(look.map((report) => report.replace("image.mia:face.sad", "image.mia"))).toEqual(plain);
    return look;
  };
  const unused = (given: string) => [`${given}: ${coded("unused-new-argument", { kind: "item" })}`];
  const inits = [`init: ${coded("undeclared-property", { property: "init", owner: "image `mia`" })}`, `shrap: ${coded("undeclared-property-with-match", { property: "shrap", owner: "item", match: "sharp" })}`];

  test.each<[string, (picture: string) => string[], string]>([
    ["itself", (picture) => [`return new item(${picture})`], "image.mia:face.sad"],
    ["in parentheses", (picture) => [`return new item((${picture}))`], "(image.mia:face.sad)"],
    ["held by a local", (picture) => [`local pic = ${picture}`, "return new item(pic)"], "pic"],
  ])("a picture given to `new` %s", async (_form, rows, given) => {
    expect(await both((picture) => inFunction(...rows(picture)))).toEqual(unused(given));
  });

  test("the arguments of a function the picture has", async () => {
    const found = await both((picture) => inFunction(`local pic = ${picture}`, `return pic:tint(), (${picture}):tint(1, 2), pic:tint(1)`));
    expect(found.map((report) => report.split(": ")[0])).toHaveLength(2);
  });

  test("an `init` written on a picture is no `init` of another kind", async () => {
    const made = inFunction("return new item { shrap = 2 }").replace("_use", "_make");
    expect(await both((picture) => inFunction(`local pic = ${picture}`, "pic.init = _give") + made)).toEqual(inits);
  });

  test("a comparison does not hand over a store's table of the picture's name", async () => {
    const crew = lines("store crew = { mia = { hp = 1 } }", "function _add(list, key)", "  list[1][key] = 1", "end");
    const found = await both((picture) => crew + inFunction(`return ${picture} == _give, crew.mia.hpp`));
    expect(found).toEqual([`hpp: ${undeclaredKey("hpp", "crew.mia", "hp")}`]);
  });
});
