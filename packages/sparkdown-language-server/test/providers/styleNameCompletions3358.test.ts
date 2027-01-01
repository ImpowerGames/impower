import { describe, expect, it } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const program = {
  sparkle: {
    layouts: { exchange_bubble: {}, base: {} },
    components: { bubble_tail: {} },
  },
  context: {
    style: {
      exchange_bubble: { $type: "style", $name: "exchange_bubble" },
      bubble_tail: { $type: "style", $name: "bubble_tail" },
      exchange_part: { $type: "style", $name: "exchange_part" },
      base: { $type: "style", $name: "base" },
    },
    animation: {
      exchange_fade: { $type: "animation", $name: "exchange_fade" },
    },
  },
} as any;

const labels = (source: string) =>
  completeAt(source, program).map((item) => String(item.label));

describe("style name completion in a define style header", () => {
  it("offers matching style names at the name position", () => {
    const offered = labels("define style.exch|\n");
    expect(offered).toContain("exchange_bubble");
    expect(offered).not.toContain("bubble_tail");
    expect(offered).not.toContain("exchange_fade");
    expect(offered).not.toContain("exchange_part");
  });

  it("does not offer the name being typed", () => {
    const typing = {
      sparkle: { layouts: { ...program.sparkle.layouts, exch: {} } },
      context: {
        style: { ...program.context.style, exch: { $type: "style", $name: "exch" } },
      },
    };
    const offered = completeAt("define style.exch|\n", typing).map((item) => String(item.label));
    expect(offered).toContain("exchange_bubble");
    expect(offered).not.toContain("exch");
  });

  it("matches and replaces only the text before a cursor inside the name", () => {
    const source = "define style.ex|ch\n";
    const items = completeAt(source, program);
    const item = items.find((i) => i.label === "exchange_bubble");
    expect(item).toBeDefined();
    expect(items.map((i) => String(i.label))).not.toContain("bubble_tail");
    expect(accept(source, item!).text).toBe("define style.exchange_bubblech\n");
    expect(labels("define style.ex|foo\n")).toContain("exchange_bubble");
  });

  it("does not offer style names inside the kind", () => {
    expect(labels("define style|.panel\n")).not.toContain("exchange_bubble");
    expect(labels("define st|yle.panel\n")).not.toContain("exchange_bubble");
  });

  it("offers every layout and component right after the kind, and no part", () => {
    const offered = labels("define style.|\n");
    expect(offered).toEqual(
      expect.arrayContaining(["exchange_bubble", "bubble_tail", "base"]),
    );
    expect(offered).toEqual(expect.arrayContaining(["button", "row", "box"]));
    expect(offered).not.toContain("exchange_part");
    expect(offered).not.toContain("exchange_fade");
  });

  it("offers a project's own layouts and components, styled or not, and none of its parts", () => {
    const project = compileProject(`layout phone {
  casing {
    text "Hi" .loud
  }
}

component medal {
  text "New"
}

define style.phone {
  (>> casing) { opacity = 1 }
}

define style.casing { opacity = 1 }

define style.loud { opacity = 1 }
`);
    const names = (source: string) => completeAt(source, project).map((item) => String(item.label));
    const defined = names("define style.|\n");
    expect(defined).toEqual(expect.arrayContaining(["phone", "medal", "textbox", "chat", "button", "span"]));
    for (const part of ["casing", "loud", "bubble", "content", "speakername", "portrait", "cast", "layouts"]) {
      expect(defined, part).not.toContain(part);
    }
    for (const keyword of ["override", "replace"]) {
      const amended = names(`${keyword} style.|\n`);
      expect(amended).toEqual(expect.arrayContaining(["phone", "chat", "button"]));
      for (const name of ["medal", "span", "casing", "loud", "cast", "layouts"]) expect(amended, name).not.toContain(name);
    }
  }, 60_000);

  it("completes the typed name when accepted", () => {
    const source = "define style.exch|\n";
    const item = completeAt(source, program).find(
      (i) => i.label === "exchange_bubble",
    )!;
    expect(accept(source, item).text).toBe("define style.exchange_bubble\n");
  });

  it("offers style names after as", () => {
    expect(labels("define style.box as |\n")).toEqual(
      expect.arrayContaining(["exchange_bubble", "bubble_tail", "base"]),
    );
    expect(labels("define style.box as exch|\n")).toContain(
      "exchange_bubble",
    );
  });

  it("offers only a parent clause after a finished name", () => {
    expect(labels("define style.exchange_bubble |\n")).toEqual(["as"]);
    expect(labels("define style.box as base |\n")).toEqual([]);
  });

  it("does not offer style names after a misspelled kind or separator", () => {
    expect(labels("define styles.|\n")).not.toContain("exchange_bubble");
    expect(labels("define style:|\n")).not.toContain("exchange_bubble");
  });

  it("does not offer style names after the brace or inside a body", () => {
    expect(labels("define style.box {|\n}\n")).not.toContain(
      "exchange_bubble",
    );
    expect(labels("define style.box {\n  |\n}\n")).not.toContain(
      "exchange_bubble",
    );
  });

  it("offers renamed builtin style and typewriter names from the real builtins prelude and omits legacy underscored names", () => {
    const preludeProgram = compileProject("scene start\n  Hello.\nend\n");
    const styleLabels = completeAt("define style.|\n", preludeProgram).map((item) => String(item.label));
    expect(styleLabels).toEqual(
      expect.arrayContaining([
        "loading",
        "cutscene",
        "ending",
        "stage",
        "textbox",
        "dialogue",
        "action",
        "title",
        "heading",
        "transitional",
        "exchange",
        "chat",
        "choices",
        "textstream",
      ]),
    );
    expect(styleLabels).not.toContain("layouts");
    expect(styleLabels).not.toContain(["character", "name"].join("_"));
    expect(styleLabels).not.toContain(["character", "parenthetical"].join("_"));
    expect(styleLabels).not.toContain(["continue", "indicator"].join("_"));
    expect(styleLabels).not.toContain(["chat", "text"].join("_"));
    expect(styleLabels).not.toContain(["textbox", "content"].join("_"));
    for (const part of ["bubble", "choice", "speakername", "continuemark", "page", "paper", "accent"]) {
      expect(styleLabels, part).not.toContain(part);
    }

    const typewriterLabels = completeAt("define typewriter.|\n", preludeProgram).map((item) => String(item.label));
    expect(typewriterLabels).toEqual(
      expect.arrayContaining(["speakername", "speakerparen", "dialogue", "action"]),
    );
    expect(typewriterLabels).not.toContain(["character", "name"].join("_"));
    expect(typewriterLabels).not.toContain(["character", "parenthetical"].join("_"));

    const filteredTypewriter = completeAt("define typewriter.sp|\n", preludeProgram).map((item) => String(item.label));
    expect(filteredTypewriter).toEqual(expect.arrayContaining(["speakername", "speakerparen"]));
    expect(filteredTypewriter).not.toContain("dialogue");
  }, 60_000);
});
