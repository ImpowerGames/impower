import { afterAll, describe, expect, test, vi } from "vitest";
import { disposeAnalyses } from "../analysis-backend/analysisSession";
import { coded } from "../reportText";
import { reports, SCENE, STRICT } from "./typeReports";
import { lines } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });
afterAll(disposeAnalyses);

const PICTURE = lines("define image.mia {", '  src = "mia.svg"', `  data = "<svg><g data-name='face.sad'/></svg>"`, "}");

const MODES: [string, string][] = [
  ["strict", STRICT],
  ["the default mode", ""],
];

const doubled = (option: string, picture = "mia") => `${option}: ${coded("doubled-colon-in-picture", { picture, option })}`;

describe.each(MODES)("a picture reference with a doubled colon (I-4937) in %s", (_mode, header) => {
  const avatar = (value: string) => `${header}${PICTURE}${lines("define character.HERO {", '  name = "Hero"', `  avatar = ${value}`, "}")}${SCENE}`;

  test.each([
    ["image.mia::face.sad", [doubled("face.sad")]],
    ["image.mia::sad", [doubled("sad")]],
    ["image.mia:face.sad::arms.up", [doubled("arms.up", "mia:face.sad")]],
    ["image.mia::any", []],
  ])("%s as an avatar", async (value, expected) => {
    expect(await reports(avatar(value))).toEqual(expected);
  });

  test.each(["mia:face.sad", "mia:2"])("%s, written without image., gets no report of its types beside the one on the reference", async (value) => {
    expect(await reports(avatar(value))).toEqual([`severity 1 ${value}: ${coded("picture-without-kind", { reference: value })}`]);
  });

  test("on a typed property", async () => {
    const text = `${header}${PICTURE}${lines("define hero {", "  portrait: image = image.mia::face.sad", "}")}${SCENE}`;
    expect(await reports(text)).toEqual([doubled("face.sad")]);
  });

  test("in a function", async () => {
    const text = `${header}${PICTURE}${lines("function pick()", "  return image.mia::face.sad", "end")}${SCENE}`;
    expect(await reports(text)).toEqual([doubled("face.sad")]);
  });

  test("a value that is no picture keeps the type checker's report of the missing type", async () => {
    const text = `${header}${lines("function pick(value: any)", "  return value::nosuch", "end")}${SCENE}`;
    expect((await reports(text)).join("\n")).toContain("nosuch");
    expect((await reports(text)).join("\n")).not.toContain("doubled-colon-in-picture");
  });
});
