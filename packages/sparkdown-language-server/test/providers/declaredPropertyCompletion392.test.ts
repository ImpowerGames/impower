// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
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
    expect(at("define config.assets {\n  pre@1\n}\n").labels).toEqual(expect.arrayContaining(["predict_distance", "load_timeout"]));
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
    expect(at("define style.card {\n  de@1\n}\n").labels).not.toContain("declare");
    expect(at("define framing.close {\n  de@1\n}\n").labels).not.toContain("declare");
    expect(at("define character.hero {\n  name = de@1\n}\n").labels).not.toContain("declare");
  });

  it("offers nothing while a new property is being named", () => {
    expect(at("define character.henchman as villain {\n  declare la@1\n}\n").labels).toEqual([]);
    expect(at("define animation.fade {\n  timing {\n    declare du@1\n  }\n}\n").labels).toEqual([]);
  });
});
