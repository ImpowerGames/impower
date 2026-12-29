// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { canRename } from "../../src/utils/providers/canRename";
import { getDefinition } from "../../src/utils/providers/getDefinition";
import { getHover } from "../../src/utils/providers/getHover";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { complete } from "./completionHarness";

const MAIN = "file:///proj/main.sd";

const EFFECTS = `define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}

define texteffect.flash {
  keyframes {
    { opacity = 0 }
    { opacity = 1 }
  }
  timing {
    duration = 0.25
    iterations = 1
    stagger_delay = 0.04
  }
}

define typewriter.robot {
  colon_effect = "wobble"
  tilde_effect = "wobble"
}
`;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN,
        name: "main",
        type: "script",
        ext: "sd",
        text,
        languageId: "sparkdown",
        version: 1,
      },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const makeWorkspace = (text: string) => {
  const documents = new SparkdownDocumentRegistry([
    "characters",
    "declarations",
    "references",
  ]);
  documents.set({
    textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" },
  });
  const workspace = {
    annotations: (uri: string) => documents.annotations(uri),
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    uris: () => [...documents.keys()],
    compilerConfig: undefined,
    findFiles: () => [],
  } as any;
  return { documents, workspace, program: compile(text) };
};

const posAt = (text: string, needle: string, occurrence = 1, delta = 1) => {
  let idx = -1;
  for (let i = 0; i < occurrence; i++) {
    idx = text.indexOf(needle, idx + 1);
  }
  if (idx < 0) {
    throw new Error(`needle not found: ${needle}`);
  }
  const offset = idx + delta;
  const before = text.slice(0, offset);
  const line = before.split("\n").length - 1;
  const character = offset - (before.lastIndexOf("\n") + 1);
  return { line, character };
};

describe("effect tag completion (I-3246)", () => {
  const program = compile(EFFECTS);
  const labels = (source: string) =>
    complete(source, { program, trigger: "<" }).labels;
  const tagLabels = (source: string) =>
    complete(source, { program, trigger: "<" })
      .items.filter((item) => item.textEdit)
      .map((item) => item.label);

  it("offers project and built-in effects after < in a dialogue line", () => {
    const items = labels(`${EFFECTS}scene start\n  ALICE: I feel <@0\nend\n`);
    expect(items).toEqual(
      expect.arrayContaining(["wobble", "flash", "wavy", "shaky", "rainbow"]),
    );
  });

  it("offers project and built-in effects after < in block dialogue and action lines", () => {
    const blockDialogue = labels(
      `${EFFECTS}scene start\n  ALICE:\n    I feel <@0\nend\n`,
    );
    expect(blockDialogue).toEqual(
      expect.arrayContaining(["wobble", "flash", "wavy", "shaky", "rainbow"]),
    );
    const action = labels(`${EFFECTS}scene start\n  The room feels <@0\nend\n`);
    expect(action).toEqual(
      expect.arrayContaining(["wobble", "flash", "wavy", "shaky", "rainbow"]),
    );
  });

  it("offers the closing tag of each effect after < and after </ (I-4661)", () => {
    const line = (typed: string) => `${EFFECTS}scene start\n  ALICE: I <wobble>feel ${typed}\nend\n`;
    const closing = ["/wobble", "/flash", "/wavy", "/shaky", "/rainbow", "/pop"];
    expect(labels(line("<@0"))).toEqual(expect.arrayContaining(["wobble", ...closing]));
    const { items } = complete(line("</wo@0"), { program });
    expect(items.map(({ label }) => label)).toEqual(expect.arrayContaining(closing));
    expect(items.filter(({ label }) => !label.startsWith("/"))).toEqual([]);
    const wobble = items.find(({ label }) => label === "/wobble");
    expect(wobble?.textEdit?.newText).toBe("/wobble");
    expect(wobble?.documentation).toEqual({ kind: "markdown", value: "`</wobble>` ends `<wobble>`." });
  });

  it("offers project and built-in effects after < in a choice", () => {
    const items = labels(
      `${EFFECTS}scene start\n  choose\n    * Feel <@0\n  end\nend\n`,
    );
    expect(items).toEqual(
      expect.arrayContaining(["wobble", "flash", "wavy", "shaky", "rainbow"]),
    );
  });

  it("completes a partly typed effect name with a textEdit replacing only the name after <", () => {
    const result = complete(
      `${EFFECTS}scene start\n  ALICE: I feel <wob@0>\nend\n`,
      { program },
    );
    const wobble = result.items.find((item) => item.label === "wobble");
    expect(wobble).toBeDefined();
    expect(wobble?.textEdit).toEqual({
      range: {
        start: { line: 29, character: 17 },
        end: { line: 29, character: 20 },
      },
      newText: "wobble",
    });
  });

  it("offers no effects after < in a Luau region, interpolation, comment or cue position", () => {
    const inFunction = tagLabels(
      `${EFFECTS}function check(a, b)\n  return a <@0 b\nend\n`,
    );
    expect(inFunction).not.toContain("wobble");
    expect(inFunction).not.toContain("wavy");

    const inInterpolation = tagLabels(
      `${EFFECTS}scene start\n  ALICE: {a <@0 b}\nend\n`,
    );
    expect(inInterpolation).not.toContain("wobble");
    expect(inInterpolation).not.toContain("wavy");

    const inComment = labels(
      `${EFFECTS}scene start\n  // note <@0\nend\n`,
    );
    expect(inComment).not.toContain("wobble");
    expect(inComment).not.toContain("wavy");

    const inCuePosition = labels(
      `${EFFECTS}scene start\n  ALICE [<@0]: Hi.\nend\n`,
    );
    expect(inCuePosition).not.toContain("wobble");
    expect(inCuePosition).not.toContain("wavy");
  });

  it("offers no effects after </", () => {
    const items = labels(
      `${EFFECTS}scene start\n  ALICE: <wobble>hi</@0\nend\n`,
    );
    expect(items).not.toContain("wobble");
    expect(items).not.toContain("wavy");
  });
});

describe("effect tag hover (I-3246)", () => {
  const hoverAt = async (text: string, needle: string, delta = 2) => {
    const { documents, program } = makeWorkspace(text);
    const hover = await getHover(
      documents.get(MAIN),
      documents.tree(MAIN),
      documents.annotations(MAIN),
      program,
      undefined,
      posAt(text, needle, 1, delta),
    );
    return (hover?.contents as { value: string } | undefined)?.value ?? "";
  };

  it("names a looping effect, its kind, duration and stagger_delay on opening and closing tags", async () => {
    const text = `${EFFECTS}scene start\n  ALICE: I feel <wobble>strange</wobble> today.\nend\n`;
    for (const needle of ["<wobble>", "</wobble>"]) {
      const value = await hoverAt(text, needle, needle.startsWith("</") ? 3 : 2);
      expect(value).toContain("wobble");
      expect(value).toMatch(/loop/i);
      expect(value).toContain("duration");
      expect(value).toContain("0.6");
      expect(value).toContain("stagger_delay");
      expect(value).toContain("0.08");
    }
  });

  it("names a one-time effect, its kind, duration and stagger_delay", async () => {
    const text = `${EFFECTS}scene start\n  ALICE: <flash>Now!</flash>\nend\n`;
    const value = await hoverAt(text, "<flash>");
    expect(value).toContain("flash");
    expect(value).toMatch(/plays once/i);
    expect(value).toContain("duration");
    expect(value).toContain("0.25");
    expect(value).toContain("stagger_delay");
    expect(value).toContain("0.04");
  });

  it("hovers a built-in effect tag", async () => {
    const text = `${EFFECTS}scene start\n  ALICE: <wavy>waves</wavy>\nend\n`;
    const value = await hoverAt(text, "<wavy>");
    expect(value).toContain("wavy");
    expect(value).toMatch(/loop/i);
    expect(value).toContain("0.75");
    expect(value).toContain("0.06");
  });

  it("returns no effect hover for an unknown tag or built-in formatting tag", async () => {
    const text = `${EFFECTS}scene start\n  ALICE: <bogus>text</bogus> and <b>bold</b>.\nend\n`;
    expect(await hoverAt(text, "<bogus>")).toBe("");
    expect(await hoverAt(text, "<b>", 1)).not.toContain("texteffect");
  });
});

describe("effect tag definition, references and rename (I-3246)", () => {
  const SOURCE = `${EFFECTS}scene start
  ALICE: I feel <wobble>very strange</wobble> today.
  The room <wobble>shifts</wobble>.
  choose
    * Stay <wobble>calm</wobble>
  end
  ALICE: <wavy>waves</wavy>
end
`;

  it("reaches the texteffect definition from opening tag, closing tag, colon_effect and tilde_effect", () => {
    const { documents, workspace, program } = makeWorkspace(SOURCE);
    const sites = [
      posAt(SOURCE, "<wobble>", 1, 2),
      posAt(SOURCE, "</wobble>", 1, 3),
      posAt(SOURCE, 'colon_effect = "wobble"', 1, 17),
      posAt(SOURCE, 'tilde_effect = "wobble"', 1, 17),
    ];
    for (const pos of sites) {
      const defs = getDefinition(
        documents.get(MAIN),
        documents.tree(MAIN),
        program,
        workspace,
        pos,
      );
      expect(defs?.map((d) => d.range.start.line)).toEqual([0]);
    }
  });

  it("find references on the texteffect definition lists opening tags, closing tags and typewriter values", () => {
    const { documents, workspace, program } = makeWorkspace(SOURCE);
    const { references } = getReferences(
      documents.get(MAIN),
      documents.tree(MAIN),
      program,
      workspace,
      posAt(SOURCE, "define texteffect.wobble", 1, 19),
      {
        searchOtherFiles: true,
        includeDeclaration: true,
        includeInterdependent: false,
        includeLinks: true,
      },
    );
    const hits = (references ?? []).map((r) => ({
      line: r.range.start.line,
      text: documents.get(MAIN)!.getText(r.range),
    }));
    expect(hits.every((h) => h.text === "wobble")).toBe(true);
    expect(hits.length).toBe(9);
  });

  it("renames from an opening tag, closing tag, or typewriter value across definition, all tag pairs and typewriter values", () => {
    const { documents, workspace, program } = makeWorkspace(SOURCE);
    const sites = [
      posAt(SOURCE, "<wobble>", 1, 2),
      posAt(SOURCE, "</wobble>", 1, 3),
      posAt(SOURCE, 'colon_effect = "wobble"', 1, 17),
    ];
    for (const pos of sites) {
      expect(canRename(documents.get(MAIN), documents.tree(MAIN), pos)).toBeTruthy();
      const edit = getRenameEdits(
        undefined,
        documents.get(MAIN),
        documents.tree(MAIN),
        program,
        workspace,
        "jiggle",
        pos,
      );
      const edits = edit?.changes?.[MAIN] ?? [];
      expect(edits.length).toBe(9);
      for (const e of edits) {
        expect(e.newText).toBe("jiggle");
        expect(documents.get(MAIN)!.getText(e.range)).toBe("wobble");
      }
    }
  });

  it("refuses renaming a built-in effect", () => {
    const { documents, workspace, program } = makeWorkspace(SOURCE);
    const wavyPos = posAt(SOURCE, "<wavy>", 1, 2);
    expect(() =>
      getRenameEdits(
        undefined,
        documents.get(MAIN),
        documents.tree(MAIN),
        program,
        workspace,
        "ripple",
        wavyPos,
      ),
    ).toThrow(/built-in/i);
  });

  it("does not emit duplicate diagnostics on unknown tags or unknown typewriter effects", () => {
    const bad = `define typewriter.robot {\n  colon_effect = "missing_effect"\n}\nscene start\n  ALICE: <unknown_tag>hi</unknown_tag>\nend\n`;
    const program = compile(bad);
    const diags = Object.values(program.diagnostics ?? {}).flat();
    const unknownTagDiags = diags.filter((d) =>
      String(typeof d.message === "string" ? d.message : d.message.value).includes("unknown_tag"),
    );
    const missingEffectDiags = diags.filter((d) =>
      String(typeof d.message === "string" ? d.message : d.message.value).includes("missing_effect"),
    );
    expect(unknownTagDiags.length).toBe(2);
    expect(missingEffectDiags.length).toBe(1);
  });

  it("built-in tags win over an effect of the same name", async () => {
    const clashing = `define texteffect.s {\n  keyframes { { opacity = 0 } }\n  timing { duration = 0.2 }\n}\nscene start\n  ALICE: <s>struck</s>\nend\n`;
    const { documents, workspace, program } = makeWorkspace(clashing);
    const tagPos = posAt(clashing, "<s>", 1, 1);
    const hover = await getHover(
      documents.get(MAIN),
      documents.tree(MAIN),
      documents.annotations(MAIN),
      program,
      undefined,
      tagPos,
    );
    const value = (hover?.contents as { value: string } | undefined)?.value;
    expect(value).toContain("Strikes the text through.");
    expect(value).not.toContain("texteffect");
    const defs = getDefinition(
      documents.get(MAIN),
      documents.tree(MAIN),
      program,
      workspace,
      tagPos,
    );
    expect(defs?.map((d) => d.range.start.line) ?? []).not.toContain(0);
    const items = complete(`${clashing.replace("<s>struck</s>", "<@0")}`, {
      program,
      trigger: "<",
    }).items.filter((item) => item.label === "s");
    expect(items.map((item) => item.labelDetails?.description)).toEqual(["tag"]);
  });
});
