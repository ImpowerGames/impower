import { describe, expect, test } from "vitest";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const elementProgram = compileProject(
  `layout parts {\n  row { text "x" }\n}\n\nscene start\nend\n`,
);

interface Row {
  name: string;
  body: string;
  offers?: string[];
  omits?: string[];
  none?: boolean;
  edit?: { label: string; body: string };
}

const run = (
  wrap: (body: string) => string,
  program: any,
  row: Row,
) => {
  const source = wrap(row.body);
  const items = completeAt(source, program);
  const labels = items.map((i) => String(i.label));
  for (const label of row.offers ?? []) expect(labels, source).toContain(label);
  for (const label of row.omits ?? []) expect(labels, source).not.toContain(label);
  if (row.none) expect(labels, source).toEqual([]);
  for (const item of items) {
    const { replaced } = accept(source, item);
    expect(replaced, `${item.label} in ${source}`).toMatch(/^[\w.%-]*$/);
  }
  if (row.edit) {
    const item = items.find((i) => i.label === row.edit!.label);
    expect(item, `${row.edit.label} in ${source}`).toBeDefined();
    expect(accept(source, item!).text).toBe(wrap(row.edit.body.replace("|", "")));
  }
};

describe.each([
  ["view", "layout"],
  ["component", "component"],
])("%s element completion: where a brace entry starts", (_kind, keyword) => {
  const brace = (body: string) => `${keyword} hud {\n  ${body}\n}\n`;
  const rows: Row[] = [
    { name: "inside closed single-quoted content", body: `row { text 'a; te|' }`, omits: ["text", "row"] },
    { name: "inside closed single-quoted content glued to the name", body: `row { text'a; te|' }`, omits: ["text", "row"] },
    { name: "inside unclosed single-quoted content", body: `row { text 'a; te| }`, omits: ["text", "row"] },
    { name: "inside unclosed single-quoted content glued to the name", body: `row { text'a; te| }`, omits: ["text", "row"] },
    { name: "inside unclosed single-quoted content after a class", body: `row { text.title'a; te| }`, omits: ["text", "row"] },
    { name: "inside a closed single-quoted attribute", body: `row { text #label='a; te|' }`, omits: ["text", "row"] },
    { name: "inside an unclosed single-quoted attribute", body: `row { text #label='a; te| }`, omits: ["text", "row"] },
    { name: "inside unclosed double-quoted content", body: `row { text "a; te| }`, omits: ["text", "row"] },
    { name: "a `;` after closed single-quoted content", body: `row { text 'a'; te| }`, offers: ["text"], edit: { label: "text", body: `row { text 'a'; text }` } },
    { name: "a `;` after closed double-quoted content", body: `row { text "a"; te| }`, offers: ["text"] },
    { name: "a `;` after content holding a quote", body: `row { text 'a"b'; te| }`, offers: ["text"] },
    { name: "a `;` after content holding a bracket", body: `row { text 'a[b'; te| }`, offers: ["text"] },
    { name: "a `;` after a closed single-quoted attribute", body: `row { text #label='a'; te| }`, offers: ["text"] },
    { name: "`;`-separated entries", body: `row { text "a"; row; te| }`, offers: ["text"] },
    { name: "inside a handler closure on a later line", body: `row { text @click={\n    te|\n  } }`, omits: ["text", "row"] },
    { name: "inside a handler closure on its own line", body: `row { text @click={ te| } }`, omits: ["text", "row"] },
    { name: "inside an unclosed handler closure on a later line", body: `row { button "Go" @click={\n    te|`, omits: ["text", "row"] },
    { name: "after a handler closure closes", body: `row {\n    text @click={ go() }\n    te|\n  }`, offers: ["text"] },
  ];
  test.each(rows.map((r) => [r.name, r] as const))("brace: %s", (_n, row) =>
    run(brace, elementProgram, row),
  );

  test("root: an element line", () =>
    run((body) => `${keyword} hud {\n${body}\n}\n`, elementProgram, {
      name: "an element line",
      body: `  te|`,
      offers: ["text"],
    }));
});
