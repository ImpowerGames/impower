// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS } } as any;

const VILLAIN = `define character.villain {
  declare lair = "Volcano"
  declare hoard {
    gold = 1
  }
}

`;

const GADGET = `define gadget {
  power = 1
}

define gadget.phone {
  declare ringtone = "chime"
}

`;

let program: SparkProgram;

const at = (body: string) => complete(VILLAIN + GADGET + body, { program, config });

describe("a property added with `declare` completes where it is known (#392)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(
      `${VILLAIN}${GADGET}define character.henchman as villain {\n  name = "H"\n}\n\ndefine gadget.pager as phone {\n  power = 2\n}\n`,
    );
  }, 300000);

  it("offers it in a definition built on the one that declares it", () => {
    const character = at("define character.henchman as villain {\n  la@1\n}\n");
    expect(character.labels).toEqual(expect.arrayContaining(["lair", "hoard", "name"]));
    expect(character.items.find((item) => item.label === "lair")?.insertText).toBe("lair = ");
    expect(character.items.find((item) => item.label === "hoard")?.insertText).toBe("hoard { $0 }");
    expect(at("define gadget.pager as phone {\n  ri@1\n}\n").labels).toEqual(expect.arrayContaining(["ringtone", "power"]));
  });

  it("offers what a declared block holds inside that block", () => {
    expect(at("define character.henchman as villain {\n  hoard {\n    go@1\n  }\n}\n").labels).toContain("gold");
  });

  it("does not offer it in a definition of the same type built on something else", () => {
    expect(at("define character.hero {\n  la@1\n}\n").labels).not.toContain("lair");
  });

  it("offers the settings a built-in configuration declares", () => {
    expect(at("override config.assets {\n  pre@1\n}\n").labels).toEqual(expect.arrayContaining(["predict_distance", "load_timeout"]));
  });

  it("offers `declare` where a property is named", () => {
    for (const body of [
      "define character.hero {\n  de@1\n}\n",
      "define animation.fade {\n  timing {\n    de@1\n  }\n}\n",
      "define gadget.pager as phone {\n  de@1\n}\n",
    ]) {
      const found = at(body).items.find((item) => item.label === "declare");
      expect(found?.insertText, body).toBe("declare ");
    }
  });

  it("does not offer `declare` where it cannot be written or says nothing", () => {
    expect(at("define animation.fade {\n  timing = { de@1 }\n}\n").labels).not.toContain("declare");
    expect(at("define widget {\n  de@1\n}\n").labels).not.toContain("declare");
    expect(at("override style.card {\n  de@1\n}\n").labels).not.toContain("declare");
    expect(at("define framing.close {\n  de@1\n}\n").labels).not.toContain("declare");
    expect(at("define character.hero {\n  name = de@1\n}\n").labels).not.toContain("declare");
  });

  it("offers `...` where a level can be opened", () => {
    for (const body of [
      "define gadget.pager as phone {\n  .@1\n}\n",
      "define animation.fade {\n  timing {\n    .@1\n  }\n}\n",
      "define widget {\n  .@1\n}\n",
      "define widget {\n  parts {\n    .@1\n  }\n}\n",
    ]) {
      const found = at(body).items.find((item) => item.label === "...");
      expect(found?.textEdit, body).toMatchObject({ newText: "..." });
    }
    for (const body of [
      "define animation.fade {\n  timing = { .@1 }\n}\n",
      "override style.card {\n  .@1\n}\n",
      "define framing.close {\n  .@1\n}\n",
      "override config.ui {\n  breakpoints {\n    .@1\n  }\n}\n",
    ]) {
      expect(at(body).labels, body).not.toContain("...");
    }
  });

  it("offers neither in an element tree, a list or a method", () => {
    const places: [opening: string, closing: string][] = [
      ["replace layout main {\n  ", "\n}\n"],
      ["define synth.coin {\n  envelope {\n    points {\n      ", "\n    }\n  }\n}\n"],
      ["define animation.fade {\n  keyframes {\n    ", "\n  }\n}\n"],
      ["define gadget.pager as phone {\n  function spin()\n    ", "\n  end\n}\n"],
      ["define gadget.pager as phone {\n  spin()\n    ", "\n  end\n}\n"],
    ];
    for (const [opening, closing] of places) {
      expect(at(`${opening}.@1${closing}`).labels, opening).not.toContain("...");
      expect(at(`${opening}de@1${closing}`).labels, opening).not.toContain("declare");
    }
    expect(at("define gadget.pager as phone {\n  function spin()\n    return 1\n  end\n  .@1\n}\n").labels).toContain("...");
    expect(at("define synth.coin {\n  envelope {\n    points {\n      {\n        de@1\n      }\n    }\n  }\n}\n").labels).toContain("declare");
  });

  it("explains `declare` and `...` on hover, and leaves other uses of them alone", async () => {
    const text =
      "define gadget.pager {\n  declare tone = 1\n  ...\n}\n\nfunction play(...)\n  local declare = 1\n  return declare, ...\nend\n";
    const documents = new SparkdownDocumentRegistry(["references"]);
    const uri = "file:///marks.sd";
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(uri)!;
    const hoverAt = async (offset: number) => {
      const hover = await getHover(document, documents.tree(uri), documents.annotations(uri), undefined, undefined, document.positionAt(offset));
      return hover && { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) };
    };
    const declare = await hoverAt(text.indexOf("declare") + 2);
    expect(declare?.marked).toBe("declare");
    expect(declare?.value).toContain("Adds a property the type does not have");
    const open = await hoverAt(text.indexOf("...") + 1);
    expect(open?.marked).toBe("...");
    expect(open?.value).toContain("Lets any property be added at this level");
    expect(open?.value).toContain("write a type after it: `...: number`");
    for (const other of [text.indexOf("(...)") + 2, text.indexOf("local declare") + 8, text.lastIndexOf("...") + 1]) {
      expect((await hoverAt(other))?.value ?? "").not.toMatch(/Adds a property|Lets any property/);
    }
  });

  it("offers nothing while a new property is being named", () => {
    expect(at("define character.henchman as villain {\n  declare la@1\n}\n").labels).toEqual([]);
    expect(at("define animation.fade {\n  timing {\n    declare du@1\n  }\n}\n").labels).toEqual([]);
    expect(at("define character.henchman as villain {\n  declare store la@1\n}\n").labels).toEqual([]);
  });

  it("says what type of value a property holds only where one is written", () => {
    const items = at("define character.henchman as villain {\n  la@1\n}\n").items;
    expect(items.find((item) => item.label === "lair")?.labelDetails).toBeDefined();
    expect(items.filter((item) => item.labelDetails?.description?.includes("undefined"))).toEqual([]);
  });
});
