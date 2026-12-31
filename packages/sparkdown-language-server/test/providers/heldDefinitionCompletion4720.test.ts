// @vitest-environment node
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { beforeAll, describe, expect, it } from "vitest";
import { compileProject, complete } from "./completionHarness";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS } } as any;

const KINDS = `define gem {
  hue = 1
}

define gem.ruby {
}

define weapon {
  power = 3
  grip {
    length = 1
  }
  socket = gem.ruby
}

define weapon.axe {
  declare blade = 2
}

define bag {
  size = 1
  ...
}

define bag.big {
}

define style.plain {
}

define animation.fade {
}

define texteffect.wave {
}

define character.kim {
}

`;

const HERO = `define hero {
  equipped = weapon.axe
  typed: weapon = weapon.axe
  either: weapon | { luck: number } = weapon.axe
  gear {
    main = weapon.axe
  }
  pack = bag.big
  look = style.plain
  entrance = animation.fade
  ripple = texteffect.wave
  rival = character.kim
  squad: { weapon } = { weapon.axe }
  loose = { weapon.axe }
}

define hero.alice {
}

`;

let program: SparkProgram;

const at = (body: string) => complete(KINDS + HERO + body, { program, config });

const inBob = (body: string) => at(`define hero.bob {\n  ${body}\n}\n`);

const sorted = (labels: readonly string[]) => [...labels].sort();

describe("completion in a block written over a property that holds a definition (I-4720)", { timeout: 60000 }, () => {
  beforeAll(() => {
    program = compileProject(`${KINDS}${HERO}define weapon.sword as axe {\n}\n`);
  }, 300000);

  describe.each(["equipped", "typed"])("`%s`", (property) => {
    it("offers what a definition built on the held one offers", () => {
      const control = at("define weapon.sword as axe {\n  p@1\n}\n");
      expect(sorted(control.labels)).toEqual(["blade", "declare", "grip", "power", "socket"]);
      const held = inBob(`${property} {\n    p@1\n  }`);
      expect(sorted(held.labels)).toEqual(sorted(control.labels));
      for (const label of control.labels) {
        const [wanted, found] = [control, held].map(({ items }) => items.find((item) => item.label === label));
        expect(found, label).toEqual(wanted);
      }
    });

    it("offers it on an empty line", () => {
      expect(inBob(`${property} {\n    @1\n  }`).labels).toEqual(expect.arrayContaining(["power", "blade", "declare"]));
    });

    it("offers the names without `declare` in a table", () => {
      expect(sorted(inBob(`${property} = { p@1 }`).labels)).toEqual(["blade", "grip", "power", "socket"]);
    });

    it.each(["override hero.alice", "override hero"])("offers the names in `%s`", (header) => {
      expect(at(`${header} {\n  ${property} {\n    p@1\n  }\n}\n`).labels).toEqual(expect.arrayContaining(["power", "blade", "declare"]));
    });

    it("offers what a block inside it holds", () => {
      expect(sorted(inBob(`${property} {\n    grip {\n      l@1\n    }\n  }`).labels)).toEqual(["declare", "length"]);
      expect(sorted(inBob(`${property} {\n    socket {\n      h@1\n    }\n  }`).labels)).toEqual(["declare", "hue"]);
    });

    it("offers `...` in it and in a block inside it", () => {
      expect(inBob(`${property} {\n    .@1\n  }`).labels).toEqual(["..."]);
      expect(inBob(`${property} {\n    grip {\n      .@1\n    }\n  }`).labels).toEqual(["..."]);
    });

    it("offers nothing while a new property is being named", () => {
      expect(inBob(`${property} {\n    declare p@1\n  }`).labels).toEqual([]);
    });

    it("offers the names in the table given to `new`", () => {
      const made = at(`scene main\n  & local made = new hero({ ${property} = { p@1 } })\nend\n`);
      expect(sorted(made.labels)).toEqual(["blade", "grip", "power", "socket"]);
    });
  });

  it("offers the names when the program was compiled from the half-typed text", () => {
    const places = ["equipped", "typed"].flatMap((property) => ["p", ""].map((entry) => ({ property, entry })));
    const written = (asked?: number) =>
      KINDS +
      HERO +
      places.map(({ property, entry }, at) => `define hero.h${at} {\n  ${property} {\n    ${entry}${at === asked ? "@1" : ""}\n  }\n}\n`).join("\n");
    const compiled = compileProject(written());
    for (const [at, place] of places.entries()) {
      const { labels } = complete(written(at), { program: compiled, config });
      expect(sorted(labels), JSON.stringify(place)).toEqual(["blade", "declare", "grip", "power", "socket"]);
    }
  });

  it("offers the names of a definition held inside a block", () => {
    expect(sorted(inBob("gear {\n    main {\n      p@1\n    }\n  }").labels)).toEqual(["blade", "declare", "grip", "power", "socket"]);
  });

  it("offers the names of each part of the written type", () => {
    expect(inBob("either {\n    p@1\n  }").labels).toEqual(expect.arrayContaining(["power", "luck", "declare"]));
  });

  it("offers the names of the kind in an item of a typed list", () => {
    expect(inBob("squad = { { p@1 } }").labels).toEqual(expect.arrayContaining(["power", "grip"]));
  });

  it("offers the optional names of a held kind", () => {
    const control = at("define character.lee {\n  n@1\n}\n").labels;
    expect(control).toContain("name");
    expect(sorted(inBob("rival {\n    n@1\n  }").labels)).toEqual(sorted(control));
  });

  it("offers what each block of a held animation holds", () => {
    for (const body of ["timing {\n    d@1\n  }", "keyframes {\n    f@1\n  }", "keyframes {\n    from {\n      op@1\n    }\n  }"]) {
      const control = at(`define animation.rise {\n  ${body}\n}\n`).labels;
      expect(control.length, body).toBeGreaterThan(0);
      expect(sorted(inBob(`entrance {\n  ${body}\n  }`).labels), body).toEqual(sorted(control));
    }
  });

  it("offers only positions in the keyframes of a held text effect", () => {
    expect(sorted(inBob("ripple {\n    keyframes {\n      f@1\n    }\n  }").labels)).toEqual(["from", "to"]);
    expect(inBob("ripple {\n    keyframes {\n      .@1\n    }\n  }").labels).toEqual([]);
  });

  it("leaves `declare` and `...` out where the held definition takes any name without them", () => {
    const control = at("override style.card {\n  c@1\n}\n").labels;
    expect(control).toContain("text_color");
    expect(sorted(inBob("look {\n    c@1\n  }").labels)).toEqual(sorted(control));
    expect(inBob("look {\n    .@1\n  }").labels).not.toContain("...");
    expect(inBob("pack {\n    .@1\n  }").labels).not.toContain("...");
    expect(sorted(inBob("pack {\n    s@1\n  }").labels)).toEqual(sorted(at("define bag.small {\n  s@1\n}\n").labels));
  });
});
