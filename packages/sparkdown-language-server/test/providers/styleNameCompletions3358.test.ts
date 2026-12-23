import { describe, expect, it } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const program = {
  context: {
    style: {
      exchange_bubble: { $type: "style", $name: "exchange_bubble" },
      textboxcontent: { $type: "style", $name: "textboxcontent" },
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
    expect(offered).not.toContain("textboxcontent");
    expect(offered).not.toContain("exchange_fade");
  });

  it("does not offer the name being typed", () => {
    const typing = {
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
    expect(items.map((i) => String(i.label))).not.toContain("textboxcontent");
    expect(accept(source, item!).text).toBe("define style.exchange_bubblech\n");
    expect(labels("define style.ex|foo\n")).toContain("exchange_bubble");
  });

  it("does not offer style names inside the kind", () => {
    expect(labels("define style|.panel\n")).not.toContain("exchange_bubble");
    expect(labels("define st|yle.panel\n")).not.toContain("exchange_bubble");
  });

  it("offers every style name right after the kind", () => {
    const offered = labels("define style.|\n");
    expect(offered).toEqual(
      expect.arrayContaining(["exchange_bubble", "textboxcontent", "base"]),
    );
    expect(offered).not.toContain("exchange_fade");
  });

  it("completes the typed name when accepted", () => {
    const source = "define style.exch|\n";
    const item = completeAt(source, program).find(
      (i) => i.label === "exchange_bubble",
    )!;
    expect(accept(source, item).text).toBe("define style.exchange_bubble\n");
  });

  it("offers style names after as", () => {
    expect(labels("define style.panel as |\n")).toEqual(
      expect.arrayContaining(["exchange_bubble", "textboxcontent", "base"]),
    );
    expect(labels("define style.panel as exch|\n")).toContain(
      "exchange_bubble",
    );
  });

  it("offers only a parent clause after a finished name", () => {
    expect(labels("define style.exchange_bubble |\n")).toEqual(["as"]);
    expect(labels("define style.panel as base |\n")).toEqual([]);
  });

  it("does not offer style names after a misspelled kind or separator", () => {
    expect(labels("define styles.|\n")).not.toContain("exchange_bubble");
    expect(labels("define style:|\n")).not.toContain("exchange_bubble");
  });

  it("does not offer style names after the brace or inside a body", () => {
    expect(labels("define style.panel {|\n}\n")).not.toContain(
      "exchange_bubble",
    );
    expect(labels("define style.panel {\n  |\n}\n")).not.toContain(
      "exchange_bubble",
    );
  });

  it("offers renamed builtin style and typewriter names from the real builtins prelude and omits legacy underscored names", () => {
    const preludeProgram = compileProject("scene start\n  Hello.\nend\n");
    const styleLabels = completeAt("define style.|\n", preludeProgram).map((item) => String(item.label));
    expect(styleLabels).toEqual(
      expect.arrayContaining([
        "speakerinfo",
        "speakername",
        "speakerparen",
        "continuemark",
        "endmark",
        "textline",
        "textword",
        "textspace",
        "textletter",
        "cutscenevideo",
        "screentextbox",
        "layoutdialogue",
        "layoutaction",
        "layouttitle",
        "layoutheading",
        "layouttransitional",
        "layoutchoices",
        "layouttextbox",
        "layouttextstream",
        "loadingbackdrop",
        "loadingcontent",
        "loadingbar",
        "loadingfill",
        "textboxbackground",
        "textboxcontent",
        "exchangenames",
        "exchangename",
        "exchangelines",
        "exchangeline",
        "chatwindow",
        "chatthread",
        "chatmessage",
        "chatbody",
        "chatname",
        "chatrow",
        "chatavatar",
        "chatbubble",
        "chattyping",
        "chatdot",
        "chattext",
        "chatnote",
        "chatreplies",
        "chatreply",
        "textstreamcolumn",
        "textstreamaction",
        "textstreamdialogue",
        "textstreamname",
        "textstreamheading",
        "textstreamrule",
        "textstreamoptions",
        "textstreamoption",
        "textstreamchosen",
        "textstreamend",
      ]),
    );
    expect(styleLabels).not.toContain(["character", "name"].join("_"));
    expect(styleLabels).not.toContain(["character", "parenthetical"].join("_"));
    expect(styleLabels).not.toContain(["continue", "indicator"].join("_"));
    expect(styleLabels).not.toContain(["chat", "text"].join("_"));
    expect(styleLabels).not.toContain(["textbox", "content"].join("_"));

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
