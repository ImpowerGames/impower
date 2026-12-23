import { describe, expect, test } from "vitest";
import { diagnoseWithLints, diagnoseDetailed } from "./diagnosticTestHarness";

const WARNING = 2;

describe("an unknown Sparkle event name", () => {
  test("@clik", () => {
    const found = diagnoseDetailed("layout s {\n  button @clik=go\n}\n");
    expect(found.map((d) => [d.severity, d.message])).toContainEqual([
      WARNING,
      "Unrecognized event `@clik` — Sparkle dispatches a fixed set of events, so this handler never fires\n> e.g. `@click`, `@input`, `@change`, `@keydown`",
    ]);
  });
});

describe("an unknown Sparkle prop name", () => {
  test("#colr", () => {
    const found = diagnoseDetailed(
      'layout main {\n  row #colr=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        "Unrecognized prop `#colr` — not a known style property, so it has no effect\n> Sparkle props are style property names (`background_color`, `gap`, `padding`) or short aliases; use `#__colr` for a custom CSS variable",
      ],
    ]);
  });

  test("#__gap is a custom property", () => {
    const found = diagnoseDetailed(
      'layout main {\n  row #__gap=4 {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([]);
  });

  test("#_accent is told to write #__accent", () => {
    const found = diagnoseDetailed(
      'layout main {\n  row #_accent=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        "Unrecognized prop `#_accent` — not a known style property, so it has no effect\n> Sparkle props are style property names (`background_color`, `gap`, `padding`) or short aliases; use `#__accent` for a custom CSS variable",
      ],
    ]);
  });

  test("#__ with no name is not a custom property", () => {
    const found = diagnoseDetailed(
      'layout main {\n  row #__=red {\n    text "x"\n  }\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        "Unrecognized prop `#__` — not a known style property, so it has no effect\n> Sparkle props are style property names (`background_color`, `gap`, `padding`) or short aliases; use `#__name` for a custom CSS variable",
      ],
    ]);
  });
});

describe("an unrecognized rich text tag", () => {
  test("<notatag>", () => {
    const found = diagnoseDetailed(
      'layout main {\n  text "a <notatag>x"\n}\n',
    );
    expect(found.map((d) => [d.severity, d.message])).toEqual([
      [
        WARNING,
        "Unrecognized rich text tag `<notatag>` — not a known inline tag, so it renders literally instead of styling anything\n> Styling tags are `<b>`, `<i>`, `<u>`, `<s>`, `<sub>`, `<sup>`, `<mark=…>`, `<color=…>`, `<size=…>`; wrap text in `<noparse>…</noparse>` to keep angle brackets literal",
      ],
    ]);
  });
});

describe("a misspelled asset command control", () => {
  test("[[shoe x]]", () => {
    expect(diagnoseWithLints("scene start\n  [[shoe x]]\nend\n")).toEqual([
      "Cannot find image named `shoe`",
      "Cannot find image named `x`",
    ]);
  });

  test("((pley x))", () => {
    expect(diagnoseWithLints("scene start\n  ((pley x))\nend\n")).toEqual([
      "Cannot find audio named `pley`",
      "Cannot find audio named `x`",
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
  test("the warning names the internal variable", () => {
    expect(diagnoseWithLints("function add(x, y) return ... end\nscene start\n  & add(1, 2)\nend\n")).toEqual([
      "Cannot find variable named `__varargs$`",
      "Cannot use '...' outside of a vararg function",
    ]);
  });
});
