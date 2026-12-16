import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import {
  STREAM_BLOCK_DESCRIPTION,
  STREAM_SETTING_DOCS,
} from "../../src/utils/providers/streamElementHelp";
import { compileProject, complete } from "./completionHarness";

const LAYOUT = `layout phone {
  thread {
    stream {
      template.dialogue.bubble { text }
    }
  }
}
`;

const BLOCK = `${LAYOUT}
define stream.phone {
  advance = "auto"
  stack = "bottom"
}
`;

const program = compileProject(`${BLOCK}
scene start
  [[open phone]]
  Hello.
end
`);

let version = 0;

const hoverOn = async (text: string, needle: string) => {
  const uri = `file:///stack${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(text.indexOf(needle) + 1),
  );
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

describe("editor help for `stack` (I-3167)", () => {
  test("offers `stack` among a stream block's settings", () => {
    const labels = complete(`${LAYOUT}\ndefine stream.phone {\n  advance = "auto"\n  st@0\n}\n`, {
      program,
    }).labels;
    expect(labels).toEqual(expect.arrayContaining(["stack"]));
    for (const setting of ["advance", "pause", "clear", "carry"]) {
      expect(
        complete(`${LAYOUT}\ndefine stream.phone {\n  stack = "bottom"\n  ${setting.slice(0, 2)}@0\n}\n`, {
          program,
        }).labels,
        setting,
      ).toContain(setting);
    }
  });

  test("offers `top` and `bottom` after `stack =`", () => {
    const { items, labels } = complete(`${LAYOUT}\ndefine stream.phone {\n  stack = "@0"\n}\n`, {
      program,
    });
    expect(labels).toEqual(expect.arrayContaining(["top", "bottom"]));
    const top = items.find((item) => item.label === "top")!;
    expect(top.documentation).toMatchObject({ value: expect.stringContaining("built-in") });
    expect(complete(`${LAYOUT}\ndefine stream.phone {\n  stack = "bo@0"\n}\n`, { program }).labels).toContain(
      "bottom",
    );
    expect(complete(`${LAYOUT}\ndefine stream.phone {\n  clear = "@0"\n}\n`, { program }).labels).not.toContain(
      "bottom",
    );
  });

  test("describes the setting on hover, and the keyword's help names it", async () => {
    expect(await hoverOn(BLOCK, "stack =")).toEqual({
      value: STREAM_SETTING_DOCS["stack"],
      marked: "stack",
    });
    expect(STREAM_BLOCK_DESCRIPTION).toContain("- `stack`:");
  });

  test("the compiled project has no diagnostics for the setting", () => {
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.filter((m) => /stack/.test(m))).toEqual([]);
  });
});
