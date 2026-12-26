import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test, vi } from "vitest";
import { getAnnotatedScripts } from "../../src/utils/annotations/getAnnotatedScripts";
import { getCompletions } from "../../src/utils/providers/getCompletions";
import { compileProject, labelsAt } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";
const OTHER = "file:///proj/other.sd";

const members = (source: string) => labelsAt(source).sort();

const membersAcross = (source: string, other: string) => {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  const texts = { [MAIN]: source.replace("@1", ""), [OTHER]: other };
  for (const [uri, text] of Object.entries(texts)) {
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  }
  const document = documents.get(MAIN)!;
  const items = getCompletions(
    document,
    documents.tree(MAIN),
    getAnnotatedScripts(MAIN, { [MAIN]: 1, [OTHER]: 1 }, {
      document: (uri: string) => documents.get(uri),
      annotations: (uri: string) => documents.annotations(uri),
      tree: (uri: string) => documents.tree(uri),
    }),
    undefined,
    undefined,
    document.positionAt(source.indexOf("@1")),
    undefined,
  );
  return (items ?? []).map((item) => String(item.label)).sort();
};

const KIND = `define gadget {
  power = 1
  size {
    width = 1
  }
}
define gadget.base {
  heft = 1
}
define gadget.other {
  odd = 1
}
`;

const PHONE = `define gadget.phone as base {
  ring = 1
  case {
    lid = 1
  }
  tags = { first = 1 }
  function old() end
}
`;

const REPLACE = `replace gadget.phone {
  buzz = 2
}
`;

const OVERRIDE = `override gadget.phone {
  loud = 3
}
`;

const reading = (path: string) => `function main()\n  return ${path}@1\nend\n`;

const PHONE_MEMBERS = reading("gadget.phone.");

const INHERITED = ["heft", "power", "size"];
const DEFINED = ["case", "old", "ring", "tags"];

const sorted = (...labels: string[]) => labels.sort();

describe("members of a define changed by `replace` or `override` (I-4047)", () => {
  const TICKET = "define gadget {\n  power = 1\n}\ndefine gadget.phone {\n  ring = 1\n}\n";
  const body = (word: string, at: string) =>
    `${TICKET}${word} gadget.phone {\n  buzz = 2\n  function go()\n    return ${at}\n  end\n}\n`;

  test.each([
    ["replace", ["buzz", "go", "power"]],
    ["override", ["buzz", "go", "power", "ring"]],
  ])("the ticket's `%s` offers the same members in its body and after its target", (word, expected) => {
    const program = compileProject(body(word, "self.buzz"));
    for (const options of [{}, { program }]) {
      expect(labelsAt(body(word, "self.@1"), options).sort()).toEqual(expected);
      const outside = labelsAt(body(word, "self.buzz") + PHONE_MEMBERS, options).sort();
      expect(outside.filter((label) => label !== "go")).toEqual(expected.filter((label) => label !== "go"));
    }
  });

  test("a replaced define keeps the kind's and its `as` parent's members and none of its own", () => {
    expect(members(KIND + PHONE + REPLACE + PHONE_MEMBERS)).toEqual(sorted("buzz", ...INHERITED));
    expect(members(KIND + PHONE + REPLACE + reading("gadget.phone:"))).toEqual([]);
    expect(members(KIND + PHONE + OVERRIDE + reading("gadget.phone:"))).toEqual(["old"]);
  });

  test.each([
    ["replace", ["buzz", ...INHERITED]],
    ["override", ["buzz", ...INHERITED, ...DEFINED]],
  ])("`as` on a `%s` adds nothing, as the compiler warns and keeps the define's parent", (word, expected) => {
    const amended = `${word} gadget.phone as other {\n  buzz = 2\n}\n`;
    expect(members(KIND + PHONE + amended + PHONE_MEMBERS)).toEqual(sorted(...expected));
  });

  test("a `replace` written before the define drops its members too", () => {
    expect(members(REPLACE + KIND + PHONE + PHONE_MEMBERS)).toEqual(sorted("buzz", ...INHERITED));
  });

  test("a `replace` and its define may be in either script", () => {
    expect(membersAcross(KIND + PHONE + PHONE_MEMBERS, REPLACE)).toEqual(sorted("buzz", ...INHERITED));
    expect(membersAcross(REPLACE + PHONE_MEMBERS, KIND + PHONE)).toEqual(sorted("buzz", ...INHERITED));
  });

  test("a `replace` drops the overrides before it and keeps those after it, in script order", () => {
    expect(members(KIND + PHONE + OVERRIDE + REPLACE + PHONE_MEMBERS)).toEqual(sorted("buzz", ...INHERITED));
    expect(members(KIND + PHONE + REPLACE + OVERRIDE + PHONE_MEMBERS)).toEqual(sorted("buzz", "loud", ...INHERITED));
    expect(membersAcross(KIND + PHONE + OVERRIDE + PHONE_MEMBERS, REPLACE)).toEqual(sorted("buzz", ...INHERITED));
    expect(membersAcross(KIND + PHONE + REPLACE + PHONE_MEMBERS, OVERRIDE)).toEqual(sorted("buzz", "loud", ...INHERITED));
  });

  test("the last of several `replace` blocks is the one that counts", () => {
    const last = REPLACE.replace("buzz", "hum");
    expect(members(KIND + PHONE + REPLACE + last + PHONE_MEMBERS)).toEqual(sorted("hum", ...INHERITED));
  });

  test("a block or table of the replaced define goes with it", () => {
    for (const path of ["gadget.phone.case.", "gadget.phone.tags."]) {
      expect(members(KIND + PHONE + REPLACE + reading(path))).toEqual([]);
      expect(members(KIND + PHONE + OVERRIDE + reading(path))).toHaveLength(1);
    }
    const written = "replace gadget.phone {\n  case {\n    hinge = 1\n  }\n}\n";
    expect(members(KIND + PHONE + written + reading("gadget.phone.case."))).toEqual(["hinge"]);
    expect(members(KIND + PHONE + written.replace("replace", "override") + reading("gadget.phone.case."))).toEqual(["hinge", "lid"]);
  });

  test("a block of the kind is offered until the define or an applied block writes its own", () => {
    const size = (word: string) => `${word} gadget.phone {\n  size {\n    height = 2\n  }\n}\n`;
    const at = reading("gadget.phone.size.");
    expect(members(KIND + PHONE + REPLACE + at)).toEqual(["width"]);
    expect(members(KIND + PHONE + size("replace") + at)).toEqual(["height"]);
    expect(members(KIND + PHONE + size("override") + at)).toEqual(["height"]);
    expect(members(KIND + PHONE + size("override") + REPLACE + at)).toEqual(["width"]);
  });

  test("members assigned outside the define stay after a `replace`", () => {
    const assigned = "function gadget.phone:extra() end\nfunction setup()\n  gadget.phone.strap = 1\nend\n";
    const offered = members(KIND + PHONE + assigned + REPLACE + PHONE_MEMBERS);
    expect(offered).toEqual(expect.arrayContaining(["buzz", "extra", "strap", ...INHERITED]));
    for (const dropped of DEFINED) expect(offered).not.toContain(dropped);
  });

  test("other defines of the kind keep their members, and a child of the replaced one inherits the new ones", () => {
    const child = "define gadget.child as phone {\n  own = 1\n}\n";
    expect(members(KIND + PHONE + REPLACE + reading("gadget.base."))).toEqual(["heft", "power", "size"]);
    expect(members(KIND + PHONE + REPLACE + child + reading("gadget.child."))).toEqual(sorted("buzz", "own", ...INHERITED));
    expect(members(KIND + PHONE + REPLACE + reading("gadget."))).toEqual(["base", "other", "phone", "power", "size"]);
  });

  test("an `override` of the whole kind keeps the kind's own members", () => {
    expect(members(`${KIND}override gadget {\n  extra = 1\n}\n${PHONE}${PHONE_MEMBERS}`)).toEqual(
      sorted("extra", ...INHERITED, ...DEFINED),
    );
  });

  test.each([
    ["a `replace` of a whole kind", "replace gadget {\n  buzz = 2\n}\n"],
    ["a `replace` whose brace is on the next line", "replace gadget.phone\n{\n  buzz = 2\n}\n"],
    ["an `override` whose brace is on the next line", "override gadget.phone\n{\n  buzz = 2\n}\n"],
  ])("%s, which the compiler refuses, changes nothing", (_name, refused) => {
    expect(members(KIND + PHONE + refused + PHONE_MEMBERS)).toEqual(sorted(...INHERITED, ...DEFINED));
  });
});
