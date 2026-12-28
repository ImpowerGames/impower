import { describe, expect, test } from "vitest";
import { diagnoseWithLints, diagnoseDetailed } from "./diagnosticTestHarness";
import { coded } from "../reportText";

const WARNING = 2;

describe("an unknown Sparkle event name", () => {
  test("@clik", () => {
    const found = diagnoseDetailed("layout s {\n  button @clik=go\n}\n");
    expect(found.map((d) => [d.severity, d.message])).toContainEqual([
      WARNING,
      coded("unknown-event", { event: "clik" }),
    ]);
  });
});

describe("an unknown Sparkle prop name", () => {
  test("#colr", () => {
    const found = diagnoseDetailed(
      'replace layout main {\n  row #colr=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        coded("unknown-prop", { prop: "colr", variable: "colr" }),
      ],
    ]);
  });

  test("#__gap is a custom property", () => {
    const found = diagnoseDetailed(
      'replace layout main {\n  row #__gap=4 {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([]);
  });

  test("#_accent is told to write #__accent", () => {
    const found = diagnoseDetailed(
      'replace layout main {\n  row #_accent=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        coded("unknown-prop", { prop: "_accent", variable: "accent" }),
      ],
    ]);
  });

  test("#__ with no name is not a custom property", () => {
    const found = diagnoseDetailed(
      'replace layout main {\n  row #__=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        coded("unknown-prop", { prop: "__", variable: "name" }),
      ],
    ]);
  });
});

describe("an unrecognized rich text tag", () => {
  test("<notatag>", () => {
    const found = diagnoseDetailed(
      'replace layout main {\n  text "a <notatag>x"\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        coded("unknown-rich-text-tag", { tag: "notatag" }),
      ],
    ]);
  });
});

describe("a misspelled asset command control", () => {
  test("[[shoe x]]", () => {
    expect(diagnoseWithLints("scene start\n  [[shoe x]]\nend\n")).toEqual([
      coded("unresolved-name", { type: "image", name: "shoe" }),
      coded("unresolved-name", { type: "image", name: "x" }),
    ]);
  });

  test("((pley x))", () => {
    expect(diagnoseWithLints("scene start\n  ((pley x))\nend\n")).toEqual([
      coded("unresolved-name", { type: "audio", name: "pley" }),
      coded("unresolved-name", { type: "audio", name: "x" }),
    ]);
  });
});

describe("an empty choice", () => {
  test("* []", () => {
    const messages = diagnoseWithLints(
      "scene start\n  choose\n    * []\n  end\nend\n",
    );
    expect(messages).toContain(
      "Blank choice - if you intended a default fallback choice, use the `* ->` syntax",
    );
  });
});

describe("varargs outside a vararg function", () => {
  test("only Luau reports the use", () => {
    expect(diagnoseWithLints("function add(x, y) return ... end\nscene start\n  & add(1, 2)\nend\n")).toEqual([
      "Cannot use '...' outside of a vararg function",
    ]);
  });
});
