import { describe, expect, test } from "vitest";
import { MAIN_URI, programCompiler } from "../program/programHarness";

const reports = (text: string) => {
  const lines = text.split("\n");
  return Object.values<any[]>((programCompiler({ [MAIN_URI]: text }).compile().program as any).diagnostics ?? {})
    .flat()
    .filter(({ code }) => code !== "class-name-of-target")
    .map(({ range: { start }, severity, code, data }) => ({
      severity,
      code,
      element: data?.values?.element,
      at: lines[start.line]!.slice(start.character).trim(),
    }));
};

const doubled = (element: string, at: string) => ({ severity: 2, code: "main-picture", element, at });

const doubledScreen = (at: string) => ({ severity: 2, code: "main-screen", element: undefined, at });

const scene = "\nscene start\n  Hello.\nend\n";

describe("an element in `main` that `stage` or `curtain` holds too (I-3606)", () => {
  test.each([
    ["directly in it", "replace layout main {\n  portrait #clear { image }\n}\n", [doubled("portrait", "portrait #clear { image }")]],
    [
      "in a stage of its own",
      "replace layout main {\n  playfield {\n    backdrop { image }\n    portrait { image }\n  }\n}\n",
      [doubled("backdrop", "backdrop { image }"), doubled("portrait", "portrait { image }")],
    ],
    [
      "in a branch",
      "store dark = true\nreplace layout main {\n  if dark then\n    backdrop { image }\n  end\n}\n",
      [doubled("backdrop", "backdrop { image }")],
    ],
    [
      "in a component it shows",
      "component scenery {\n  backdrop { image }\n}\nreplace layout main {\n  scenery\n}\n",
      [doubled("backdrop", "scenery")],
    ],
    [
      "in a component `stage` shows too",
      "component scenery {\n  backdrop { image }\n}\nreplace layout stage {\n  scenery\n}\nreplace layout main {\n  scenery\n}\n",
      [doubled("backdrop", "scenery")],
    ],
    [
      "when it is a cast's template",
      "replace layout main {\n  cast {\n    template.portrait #clear { image }\n  }\n}\n",
      [doubled("portrait", "template.portrait #clear { image }")],
    ],
    ["when another element takes its name for a picture", "replace layout main {\n  box.backdrop { image }\n}\n", [doubled("backdrop", "box.backdrop { image }")]],
    ["when an image takes its name", "replace layout main {\n  image.portrait\n}\n", [doubled("portrait", "image.portrait")]],
    ["when it is the layer of the fades", "replace layout main {\n  screen { animation }\n}\n", [doubledScreen("screen { animation }")]],
    [
      "beside a picture",
      "replace layout main {\n  backdrop { image }\n  screen { animation }\n}\n",
      [doubled("backdrop", "backdrop { image }"), doubledScreen("screen { animation }")],
    ],
  ])("is reported %s", (_, layouts, expected) => {
    expect(reports(`${layouts}${scene}`)).toEqual(expected);
  });

  test.each([
    ["the name is on an element that takes no picture from the story", 'replace layout main {\n  row.portrait { text "Level 3" }\n  row.screen { text "On air" }\n}\n'],
    ["the name is on an element with a picture of its own", 'define image.face {\n  src = "https://example.com/face.png"\n}\nreplace layout main {\n  box.portrait { image "face" }\n  frame.portrait #image=face { image }\n  image.portrait "face"\n}\n'],
    ["`main` holds other pictures", "replace layout main {\n  map { image }\n}\n"],
    ["the story's own `stage` has no such element", "replace layout stage {\n  map { image }\n}\nreplace layout main {\n  portrait { image }\n}\n"],
    ["it is written in the story's own `stage`", "replace layout stage {\n  backdrop { image }\n  portrait #clear { image }\n}\n"],
    ["the story's own `curtain` has no such element", "replace layout curtain {\n}\nreplace layout main {\n  screen { animation }\n}\n"],
    ["it is written in the story's own `curtain`", "replace layout curtain {\n  screen { animation }\n}\n"],
    ["another layout holds it", "layout gallery {\n  portrait { image }\n}\n"],
  ])("is not reported when %s", (_, layouts) => {
    expect(reports(`${layouts}${scene}`)).toEqual([]);
  });
});
