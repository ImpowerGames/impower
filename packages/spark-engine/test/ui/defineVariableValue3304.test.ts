import { describe, expect, it } from "vitest";
import { type File } from "@impower/sparkdown/src/compiler/types/File";
import { createHarness } from "./harness/uiTestHarness";

const SCENE = `
scene start
  [[show backdrop bg at sofa]]
  One.
end
`;

const ASSETS: File[] = [
  { uri: "inmemory:///bg.png", type: "image", name: "bg", ext: "png", src: "/file:/proj/bg.png?v=1" },
];

const FRAMING = 'define framing.sofa { x = "60%", y = "100%", zoom = 1.2 }';

interface Case {
  kind: string;
  name: string;
  path: string[];
  variable: string;
  declaration: string;
  expected: unknown;
}

const CASES: Case[] = [
  {
    kind: "style",
    name: "card",
    path: ["corner"],
    variable: 'const radius = "8px"',
    declaration: "define style.card { corner = radius }",
    expected: "8px",
  },
  {
    kind: "animation",
    name: "pulse",
    path: ["timing", "duration"],
    variable: "const pace = 0.8",
    declaration: "define animation.pulse { timing { duration = pace } }",
    expected: 0.8,
  },
  {
    kind: "theme",
    name: "dusk",
    path: ["scale"],
    variable: "const big = 2",
    declaration: "define theme.dusk { scale = big }",
    expected: 2,
  },
  {
    kind: "framing",
    name: "near",
    path: ["zoom"],
    variable: "const close_up = 1.5",
    declaration: 'define framing.near { x = "60%", y = "100%", zoom = close_up }',
    expected: 1.5,
  },
  {
    kind: "stream",
    name: "main",
    path: ["carry"],
    variable: "const kept = 3",
    declaration: "define stream.main { carry = kept }",
    expected: 3,
  },
  {
    kind: "morph",
    name: "blink",
    path: ["timing", "duration"],
    variable: "const blink_time = 0.25",
    declaration: "define morph.blink { timing { duration = blink_time } }",
    expected: 0.25,
  },
];

const declared = async (source: string, kind: string, name: string) => {
  const h = createHarness(`${FRAMING}\n${source}\n${SCENE}`, 0, { assets: ASSETS });
  await h.ready;
  return (h.game.context as Record<string, Record<string, unknown>>)[kind]?.[name] as Record<string, unknown> | undefined;
};

const at = (struct: Record<string, unknown> | undefined, path: string[]) =>
  path.reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], struct);

describe("a value naming a `const` takes the constant's value (I-3304)", () => {
  for (const c of CASES) {
    it(`in \`define ${c.kind}.${c.name}\`, \`${c.path.join(".")}\``, async () => {
      const struct = await declared(`${c.variable}\n${c.declaration}`, c.kind, c.name);
      expect(struct).toBeDefined();
      expect(at(struct, c.path)).toEqual(c.expected);
    });
  }
});

const runtimeStyles = async (source: string) => {
  const h = createHarness(`${source}\n${SCENE}`, 0, { assets: ASSETS });
  await h.ready;
  const defines = (h.game as any)._vm.defines() as { type: string | null; name: string }[];
  return { h, styles: defines.filter((d) => d.type === "style").map((d) => d.name) };
};

describe("only a style that names a variable is declared at initialisation (I-3304)", () => {
  it("the builtins and a style without a variable declare no style at initialisation", async () => {
    const { styles } = await runtimeStyles(
      ['define style.ledger { corner = "8px" }', "define style.tally {", "  opacity = 0.5", "}"].join("\n"),
    );
    expect(styles).toEqual([]);
  });

  it("a style naming a variable is the one style declared at initialisation", async () => {
    const { styles } = await runtimeStyles(
      ['const radius = "8px"', "define style.ledger { corner = radius }", 'define style.tally { corner = "4px" }'].join("\n"),
    );
    expect(styles).toEqual(["ledger"]);
  });

  it("a builtin style given a variable value keeps its other builtin fields", async () => {
    const plain = (await runtimeStyles("")).h;
    const builtin = (plain.game.context as Record<string, Record<string, unknown>>)["style"]?.["card"] as Record<string, unknown> | undefined;
    expect(builtin).toBeDefined();
    const { h } = await runtimeStyles(['const radius = "8px"', "define style.card { corner = radius }"].join("\n"));
    expect((h.game.context as Record<string, Record<string, unknown>>)["style"]?.["card"]).toEqual({ ...builtin, corner: "8px" });
  });
});

describe("a variable in a define that another extends gives what the written value gives (I-3304)", () => {
  const both = async (variable: string, written: string, kind: string, names: string[]) => {
    const fromVariable = await Promise.all(names.map((name) => declared(variable, kind, name)));
    const fromWritten = await Promise.all(names.map((name) => declared(written, kind, name)));
    for (const struct of fromWritten) expect(struct).toBeDefined();
    expect(fromVariable).toEqual(fromWritten);
    return fromVariable;
  };

  it("a style's parent naming a `const`", async () => {
    const [base, child] = await both(
      ['const radius = "8px"', "define style.ledger_base { corner = radius }", 'define style.ledger_child as ledger_base { text_color = "white" }'].join("\n"),
      ['define style.ledger_base { corner = "8px" }', 'define style.ledger_child as ledger_base { text_color = "white" }'].join("\n"),
      "style",
      ["ledger_base", "ledger_child"],
    );
    expect(base?.["corner"]).toBe("8px");
    expect(child?.["text_color"]).toBe("white");
  });

  it("a style's child overriding its parent's written value with a `const`", async () => {
    const [, child] = await both(
      ['const radius = "8px"', 'define style.ledger_base { corner = "4px" }', "define style.ledger_child as ledger_base { corner = radius }"].join("\n"),
      ['define style.ledger_base { corner = "4px" }', 'define style.ledger_child as ledger_base { corner = "8px" }'].join("\n"),
      "style",
      ["ledger_base", "ledger_child"],
    );
    expect(child?.["corner"]).toBe("8px");
  });

  it("an animation's parent naming a `const`", async () => {
    const [, child] = await both(
      ["const pace = 0.8", "define animation.pulse_base { timing { duration = pace } }", "define animation.pulse_child as pulse_base { timing { delay = 1 } }"].join("\n"),
      ["define animation.pulse_base { timing { duration = 0.8 } }", "define animation.pulse_child as pulse_base { timing { delay = 1 } }"].join("\n"),
      "animation",
      ["pulse_base", "pulse_child"],
    );
    expect(child?.["timing"]).toMatchObject({ duration: 0.8, delay: 1 });
  });

  it("an animation's child overriding its parent's written value with a `const`", async () => {
    const [, child] = await both(
      ["const pace = 0.8", "define animation.pulse_base { timing { duration = 2 } }", "define animation.pulse_child as pulse_base { timing { duration = pace } }"].join("\n"),
      ["define animation.pulse_base { timing { duration = 2 } }", "define animation.pulse_child as pulse_base { timing { duration = 0.8 } }"].join("\n"),
      "animation",
      ["pulse_base", "pulse_child"],
    );
    expect((child?.["timing"] as Record<string, unknown>)?.["duration"]).toBe(0.8);
  });
});

describe("a list item naming a `const` takes the constant's value (I-3304)", () => {
  it("in `define theme.dusk`", async () => {
    const source = ['const first = "amber"', 'define theme.dusk { palette = { first, "slate" } }'].join("\n");
    expect((await declared(source, "theme", "dusk"))?.["palette"]).toEqual(["amber", "slate"]);
  });

  it("in `define style.ledger`, the whole list reaching the game", async () => {
    const source = ['const lead = "Georgia"', 'define style.ledger { text_font = { lead, "serif" }, opacity = "0.5" }'].join("\n");
    const style = await declared(source, "style", "ledger");
    expect(style?.["text_font"]).toEqual(["Georgia", "serif"]);
    expect(style?.["opacity"]).toBe("0.5");
  });
});

describe("a value naming a `store` variable takes the variable's initial value, as in a `color` define (I-3304)", () => {
  it("in `define style.card` and `define color.accent`", async () => {
    const source = [
      'store tint = "rgb(255 120 0)"',
      "define color.accent { value = tint }",
      "define style.card { text_color = tint }",
    ].join("\n");
    const color = await declared(source, "color", "accent");
    expect(color?.["value"]).toBe("rgb(255 120 0)");
    const style = await declared(source, "style", "card");
    expect(style?.["text_color"]).toBe(color?.["value"]);
  });

  it("in `define animation.pulse`", async () => {
    const source = ["store pace = 0.6", "define animation.pulse { timing { duration = pace } }"].join("\n");
    expect(at(await declared(source, "animation", "pulse"), ["timing", "duration"])).toBe(0.6);
  });
});
