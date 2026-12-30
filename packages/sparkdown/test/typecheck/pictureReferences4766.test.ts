import { afterAll, describe, expect, test, vi } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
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
});
