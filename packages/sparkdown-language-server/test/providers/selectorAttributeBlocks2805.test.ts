// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { beforeAll, describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";

const MAIN = "file:///proj/main.sd";

const DEFS = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}
`;

const SCENE = `
scene start
  RAFFLES [<]: Well--
  BUNNY [shout]: Busy!
end
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

let program: ReturnType<typeof compile>;

beforeAll(() => {
  program = compile(`${DEFS}${SCENE}`);
}, 60_000);

describe("hovering an attribute selector block in a style (#2805)", () => {
  const SOURCE = `${DEFS}
define style.text {
  (#variant=left) { opacity = 1 }
  (#speaker=bunny) { opacity = 1 }
  (#tooltip=hint) { opacity = 1 }
  ([data-variant=right]) { opacity = 1 }
  ([variant=right]) { opacity = 1 }
  ([type=submit]) { opacity = 1 }
  ([data-variant=LEFT i]) { opacity = 1 }
  ([data-speaker="Bunny"i]) { opacity = 1 }
  ([variant=shout i]) { opacity = 1 }
  ([data-variant=right s]) { opacity = 1 }
  ([data-tooltip="Say \\"hi\\""]) { opacity = 1 }
  ([data-tooltip='it\\'s' i]) { opacity = 1 }
  (#tooltip="Say \\"so\\"") { opacity = 1 }
}
${SCENE}`;

  const hoverOn = async (word: string) => {
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: MAIN, text: SOURCE, version: 1, languageId: "sparkdown" } });
    const document = documents.get(MAIN)!;
    const hover = await getHover(
      document,
      documents.tree(MAIN),
      documents.annotations(MAIN),
      program,
      undefined,
      document.positionAt(SOURCE.indexOf(word) + 2),
    );
    return hover
      ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
      : null;
  };

  it("describes #variant=left", async () => {
    const hover = await hoverOn("#variant=left");
    expect(hover?.marked).toBe("#variant=left");
    expect(hover?.value).toContain("selects the elements written with `#variant=left`");
    expect(hover?.value).toContain("labelled `left`");
  });

  it("describes #speaker=bunny", async () => {
    const hover = await hoverOn("#speaker=bunny");
    expect(hover?.marked).toBe("#speaker=bunny");
    expect(hover?.value).toContain("selects the elements written with `#speaker=bunny`");
    expect(hover?.value).toContain("character defined as `bunny`");
  });

  it("describes #tooltip=hint", async () => {
    const hover = await hoverOn("#tooltip=hint");
    expect(hover?.marked).toBe("#tooltip=hint");
    expect(hover?.value).toContain("selects the elements written with `#tooltip=hint`");
  });

  it("describes [data-variant=right] as the attribute #variant writes", async () => {
    const hover = await hoverOn("[data-variant=right]");
    expect(hover?.marked).toBe("[data-variant=right]");
    expect(hover?.value).toContain("whose `data-variant` attribute is `right`");
    expect(hover?.value).toContain("`#variant=right` writes this attribute");
  });

  it("explains that [variant=right] matches no element written with #variant", async () => {
    const hover = await hoverOn("[variant=right]");
    expect(hover?.value).toContain("whose `variant` attribute is `right`");
    expect(hover?.value).toContain("`#variant=right` writes `data-variant`");
  });

  it.each([
    ["[data-variant=LEFT i]", "whose `data-variant` attribute is `LEFT`, ignoring case", "A `#variant` prop writes this attribute."],
    ['[data-speaker="Bunny"i]', "whose `data-speaker` attribute is `Bunny`, ignoring case", "A `#speaker` prop writes this attribute."],
    ["[variant=shout i]", "whose `variant` attribute is `shout`, ignoring case", "A `#variant` prop writes `data-variant`, not `variant`"],
  ])("claims no prop selects the same elements as the case-insensitive %s", async (key, selects, prop) => {
    const hover = await hoverOn(key);
    expect(hover?.marked).toBe(key);
    expect(hover?.value).toContain(selects);
    expect(hover?.value).toContain(prop);
    expect(hover?.value).not.toContain("selects the same elements");
    expect(hover?.value).not.toContain("{ … }` does");
    expect(hover?.value).not.toContain("labelled");
  });

  it("keeps the prop equivalence for a case-sensitive flag", async () => {
    const hover = await hoverOn("[data-variant=right s]");
    expect(hover?.value).toContain("`#variant=right` writes this attribute, so `(#variant=right) { … }` selects the same elements");
  });

  it("describes a quoted value holding an escaped quote", async () => {
    const quoted = await hoverOn('[data-tooltip="Say \\"hi\\""]');
    expect(quoted?.marked).toBe('[data-tooltip="Say \\"hi\\""]');
    expect(quoted?.value).toContain('whose `data-tooltip` attribute is `Say \\"hi\\"`');
    const flagged = await hoverOn("[data-tooltip='it\\'s' i]");
    expect(flagged?.value).toContain("whose `data-tooltip` attribute is `it\\'s`, ignoring case");
    const prop = await hoverOn('#tooltip="Say \\"so\\""');
    expect(prop?.marked).toBe('#tooltip="Say \\"so\\""');
    expect(prop?.value).toContain('selects the elements written with `#tooltip="Say \\"so\\""`');
    expect(prop?.value).toContain('`#tooltip="Say \\"so\\""` shows its text');
    expect(quoted?.value).toContain('`#tooltip="Say \\"hi\\""` shows its text');
  });

  it("describes a plain attribute selector", async () => {
    const hover = await hoverOn("[type=submit]");
    expect(hover?.marked).toBe("[type=submit]");
    expect(hover?.value).toContain("whose `type` attribute is `submit`");
  });
});
