// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const PROJECT = `define gadget {
  power = 1
}

define gadget.phone {
  declare ringtone = "chime"
  declare size {
    width = 7
  }
}

component card(title) {
  text title
}

screen menu {
  slot
}

define crate {
  stages {
    {
      alpha = 1
      beta = 2
    }
  }
}

define crate.pine {
}

${["animation", "style", "theme", "framing", "morph", "texteffect"].map((kind) => `define ${kind}.box {\n}\n`).join("\n")}
`;

let program: SparkProgram;

const at = (body: string) => complete(PROJECT + body, { program });

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS } } as never;

describe("`override` and `replace` in the editor (#396)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(PROJECT);
  }, 300000);

  it("offers the kinds each keyword takes", () => {
    const override = at("override @1\n").labels;
    expect(override).toEqual(expect.arrayContaining(["gadget", "config", "style", "color"]));
    for (const kind of ["layout", "screen", "component", "view"]) expect(override).not.toContain(kind);
    const replace = at("replace @1\n").labels;
    expect(replace).toEqual(expect.arrayContaining(["gadget", "config", "layout", "screen", "component"]));
    expect(replace).not.toContain("view");
    expect(at("override gad@1 {\n}\n").labels).toContain("gadget");
    for (const labels of [override, replace]) expect(labels).not.toContain("script");
    expect(at("override script.@1\n").labels).toEqual([]);
  });

  it("offers both keywords where a definition can start", () => {
    expect(at("o@1\n").labels).toContain("override");
    expect(at("r@1\n").labels).toContain("replace");
  });

  it("offers the definitions of a kind after its dot", () => {
    expect(at("override gadget.@1\n").labels).toEqual(["phone"]);
    expect(at("replace gadget.ph@1 {\n}\n").labels).toEqual(["phone"]);
    expect(at("override config.@1\n").labels).toEqual(expect.arrayContaining(["ui", "assets"]));
    expect(at("override style.but@1 {\n}\n").items.find((item) => item.label === "button")?.textEdit).toMatchObject({
      newText: "button",
      range: { start: { character: "override style.".length }, end: { character: "override style.but".length } },
    });
  });

  it("offers layouts, screens and components after a space", () => {
    expect(at("replace layout @1\n").labels).toEqual(expect.arrayContaining(["main", "dialogue"]));
    expect(at("replace screen me@1\n").labels).toContain("menu");
    expect(at("replace component @1\n").labels).toContain("card");
    expect(at("replace layout.@1\n").labels).toEqual([]);
  });

  it("keeps layouts apart from the definitions of a kind the author names `view`", () => {
    const named = `${PROJECT}define view {
}

define view.hud {
}

`;
    const own = { program: compileProject(named) };
    expect(complete(`${named}override view.@1
`, own).labels).toEqual(["hud"]);
    const layouts = complete(`${named}replace layout @1
`, own).labels;
    expect(layouts).toContain("main");
    expect(layouts).not.toContain("hud");
  });

  it("offers neither a parent nor a brace after a property target or a screen", () => {
    for (const header of ["override gadget.phone", "replace gadget.phone", "replace screen menu"]) {
      for (const rest of ["@1\n", "@1 {\n}\n", "a@1 {\n}\n", "as @1 {\n}\n"]) {
        expect(at(`${header} ${rest}`).labels, header + rest).toEqual([]);
      }
    }
    expect(at("define gadget.watch @1 {\n}\n").labels).toEqual(["as"]);
  });

  it("offers after a replaced layout or component what its own header offers", () => {
    for (const header of ["layout main", "layout dialogue in menu", "component card", "component card(title)"]) {
      for (const rest of ["@1\n", "@1 {\n}\n", "a@1\n", "a@1 {\n}\n", "as @1\n", "as @1 {\n}\n"]) {
        const { labels } = at(`replace ${header} ${rest}`);
        expect(labels, header + rest).toEqual(at(`${header} ${rest}`).labels);
        if (!rest.startsWith("as")) expect(labels, header + rest).toEqual(["as"]);
      }
    }
    expect(at("replace layout main as @1\n").labels).toContain("dialogue");
  });

  it("offers the same targets on an indented line", () => {
    for (const header of [
      "override gadget.@1",
      "override gadget.@1 {\n}",
      "  override gadget.@1",
      "replace layout @1",
      "replace layout ma@1 {\n}",
      "override gad@1 {\n}",
    ]) {
      const { labels } = at(`${header.trimStart()}\n`);
      expect(labels.length, header).toBeGreaterThan(0);
      for (const indent of ["  ", "\t"]) expect(at(`${indent}${header.trimStart()}\n`).labels, header).toEqual(labels);
    }
  });

  it("offers no target inside a scene or a body", () => {
    expect(at("scene start\n  override @1\nend\n").labels).not.toContain("gadget");
    const inFunction = (word: string) => at(`function play()\n  ${word} @1\nend\n`).labels;
    for (const keyword of ["override", "replace"]) {
      expect(inFunction(keyword)).toEqual(inFunction("amount"));
      expect(inFunction(keyword)).not.toContain("config");
    }
  });

  it("offers the target's properties inside the block, but not those it already writes", () => {
    for (const keyword of ["override", "replace"]) {
      expect(at(`${keyword} gadget.phone {\n  ri@1\n}\n`).labels).toEqual(
        expect.arrayContaining(["power", "ringtone", "size", "declare"]),
      );
      expect(at(`${keyword} gadget.phone {\n  size {\n    wi@1\n  }\n}\n`).labels).toContain("width");
      expect(at(`${keyword} config.assets {\n  pre@1\n}\n`).labels).toContain("predict_distance");
    }
    expect(at("override gadget {\n  po@1\n}\n").labels).toEqual(["power", "declare"]);
  });

  it("offers no property the block already writes", () => {
    const labelsIn = (header: string, body: string) => at(`${header} {\n${body}\n}\n`).labels.sort();
    for (const keyword of ["override", "replace"]) {
      expect(labelsIn(`${keyword} gadget.phone`, "  power = 2\n  po@1")).toEqual(["declare", "ringtone", "size"]);
      expect(labelsIn(`${keyword} gadget.phone`, '  ri@1\n  ringtone = "bell"')).toEqual(["declare", "power", "size"]);
      expect(labelsIn(`${keyword} gadget.phone`, "  size {\n    width = 1\n  }\n  si@1")).toEqual(["declare", "power", "ringtone"]);
      expect(labelsIn(`${keyword} gadget.phone`, "  size {\n    width = 1\n    wi@1\n  }")).toEqual(["declare"]);
      expect(labelsIn(`${keyword} gadget.phone`, "  ringtone = \"bell\"\n  po@1 = 2")).toContain("power");
      expect(labelsIn(`${keyword} config.assets`, "  predict_distance = 2\n  pre@1")).not.toContain("predict_distance");
      expect(labelsIn(`${keyword} style.button`, '  text_color = "red"\n  te@1')).not.toContain("text_color");
    }
    expect(labelsIn("override gadget", "  power = 2\n  po@1")).toEqual(["declare"]);
  });

  it.each([
    ["animation", "@1", "timing"],
    ["animation", "ti@1", "timing"],
    ["animation", "de@1", "declare"],
    ["animation", "timing {\n    duration = 2\n    d@1\n  }", "delay"],
    ["animation", "keyframes {\n    (from) {\n      op@1\n    }\n  }", "opacity"],
    ["style", "@1", "text_color"],
    ["style", "co@1", "text_color"],
    ["style", "(@h@1", "@hide"],
    ["style", "(@hover) {\n    co@1\n  }", "text_color"],
    ["framing", "zoom = 1\n  x@1", "x"],
    ["morph", "@1", "timing"],
    ["morph", 'blend = "@1"', "fade"],
    ["morph", "timing {\n    @1\n  }", "duration"],
    ["texteffect", "ti@1", "timing"],
    ["texteffect", "timing {\n    st@1\n  }", "stagger_delay"],
    ["theme", "breakpoints {\n    @1\n  }", null],
  ])("offers in `override %s` at %j what a block on one definition offers", (kind, body, offered) => {
    const labelsIn = (target: string) => complete(`${PROJECT}override ${target} {\n  ${body}\n}\n`, { program, config }).labels;
    const labels = labelsIn(kind);
    expect(labels).toEqual(labelsIn(`${kind}.box`));
    if (offered) expect(labels).toContain(offered);
    else expect(labels).toEqual([]);
  });

  it("offers a property that another block on the target declares", () => {
    const declared = `${PROJECT}override gadget.phone {
  declare glow = 1
  size {
    declare depth = 2
  }
}

override gadget {
  declare weight = 3
}
`;
    const labelsIn = (header: string, body: string) => {
      const text = `${declared}${header} {\n${body}\n}\n`;
      return complete(text, { program: compileProject(text.replace(/@1/, "")) }).labels;
    };
    for (const keyword of ["override", "replace"]) {
      expect(labelsIn(`${keyword} gadget.phone`, "  gl@1"), keyword).toEqual(
        expect.arrayContaining(["glow", "power", "ringtone", "size", "weight"]),
      );
      expect(labelsIn(`${keyword} gadget.phone`, "  size {\n    de@1\n  }"), keyword).toEqual(
        expect.arrayContaining(["depth", "width"]),
      );
      expect(labelsIn(`${keyword} gadget.phone`, "  glow = 2\n  gl@1"), keyword).not.toContain("glow");
      expect(labelsIn(`${keyword} gadget.phone`, "  declare hum = 2\n  hu@1"), keyword).not.toContain("hum");
    }
    expect(labelsIn("override gadget", "  we@1")).toEqual(["power", "weight", "declare"]);
  });

  it("leaves out in a list item only what that item writes", () => {
    for (const target of ["crate", "crate.pine"]) {
      const labelsIn = (items: string) => at(`override ${target} {\n  stages {\n${items}\n  }\n}\n`).labels;
      expect(labelsIn("    {\n      alpha = 10\n    }\n    {\n      beta = 20\n      al@1\n    }")).toEqual(["alpha", "declare"]);
      expect(labelsIn("    {\n      alpha = 10\n      be@1\n    }\n    {\n      beta = 20\n    }")).toEqual(["beta", "declare"]);
    }
  });

  it("says what a block does to its target and what the target holds", async () => {
    const text = `${PROJECT}override gadget.phone {\n  power = 4\n}\n\noverride gadget tablet {\n}\n\nreplace component card(title) {\n  text title\n}\n\nreplace layout main extra {\n  stage\n}\n\nreplace screen menu\n\noverride script.main {\n}\n\noverride gadget {\n}\n\noverride animation {\n}\n`;
    const documents = new SparkdownDocumentRegistry(["references"]);
    const uri = "file:///proj/main.sd";
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const changed = compileProject(text);
    const hoverAt = async (offset: number) => {
      const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), changed, undefined, document.positionAt(offset));
      return (hover?.contents as { value: string } | undefined)?.value ?? "";
    };
    for (const part of ["override", "gadget.phone {\n  power", "phone {\n  power"]) {
      const value = await hoverAt(text.indexOf(part) + 1);
      expect(value, part).toContain("and keeps the rest. `nil` removes its own value");
      expect(value, part).toContain("power = 4");
      expect(value, part).toContain('ringtone = "chime"');
    }
    expect(await hoverAt(text.indexOf("gadget tablet") + 1)).not.toContain("defaults of every");
    expect(await hoverAt(text.indexOf("replace") + 1)).toContain("in the place of `component card`");
    expect(await hoverAt(text.indexOf("define gadget.phone") + 9)).not.toContain("keeps the rest");
    for (const header of ["replace layout main extra", "replace screen menu"]) {
      expect(await hoverAt(text.indexOf(header) + 1), header).not.toContain("in the place of");
    }
    expect(await hoverAt(text.indexOf("override script") + 1)).not.toContain("keeps the rest");
    expect(await hoverAt(text.indexOf("override gadget {") + 1)).toContain("stay as they are, and `nil` clears one.");
    const animation = await hoverAt(text.indexOf("override animation") + 1);
    expect(animation).toContain("stay as they are.");
    expect(animation).not.toContain("nil");
  });

  it.each([
    "override gadget as phone {",
    "replace gadget as phone {",
    "replace gadget {",
    "override gadget.phone big {",
    "override gadget.phone.size {",
    "override gadget.phone\n{",
    "replace style {",
    "replace morph {",
    "replace layout main\n{",
    "replace component card\n{",
    "override layout main {",
    "override component card {",
  ])("says nothing on %j, which changes nothing", async (header) => {
    const text = `${PROJECT}${header}\n}\n`;
    const documents = new SparkdownDocumentRegistry(["references"]);
    const uri = "file:///proj/main.sd";
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const compiled = compileProject(text);
    const words = [...header.matchAll(/[a-z]+/g)].map((word) => text.lastIndexOf(header) + word.index + 1);
    for (const offset of words) {
      const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), compiled, undefined, document.positionAt(offset));
      const shown = (hover?.contents as { value: string } | undefined)?.value ?? "";
      expect(shown).not.toMatch(/keeps the rest|stay as they are|Starts |in the place of/);
    }
  });
});
