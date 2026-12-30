import { expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { marksClear } from "../../src/compiler/syntax/streamProps";
import { layoutStreams } from "../../src/compiler/syntax/layoutStreams";
import { asScript, guideExamples } from "./guideExamples";

const URI = "file:///main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

const diagnosticsOf = (text: string) =>
  Object.values(
    compile(text.includes("scene start") ? text : `${text}\nscene start\n  Hello.\nend\n`).diagnostics ?? {},
  ).flat();

test("the guide's example of `#clear` on a stream compiles with no diagnostics and marks the stream (I-3756)", () => {
  const examples = guideExamples("Streams.md").filter(({ code }) => /stream\.thread [^{]*#clear/.test(code));
  expect(examples).toHaveLength(1);
  const example = `define character.MIA {\n  name = "MIA"\n}\n\n${examples[0]!.code}`;
  expect(diagnosticsOf(example)).toEqual([]);
  expect(layoutStreams(compile(example).sparkle, "phone").map(marksClear)).toEqual([true]);
});

test("the guide's example of `#clear` on an element compiles with no diagnostics (I-3756)", () => {
  const examples = guideExamples("Structure.md").filter(({ code }) => code.includes("#clear"));
  expect(examples.length).toBeGreaterThan(0);
  for (const { code } of examples) {
    expect(diagnosticsOf(asScript(code)), code).toEqual([]);
  }
});

test.each([
  ["a stream", "stream.thread PROP { template.bubble #kind=dialogue { text } }"],
  ["a template", "stream.thread { template.bubble #kind=dialogue PROP { text } }"],
  ["an element", "title PROP { text }"],
])("a value `#clear` does not take is warned about on %s (I-3756)", (_place, body) => {
  const messages = (prop: string) =>
    diagnosticsOf(`layout phone {\n  ${body.replace("PROP", prop)}\n}\n`)
      .map((diagnostic) => JSON.stringify(diagnostic))
      .filter((diagnostic) => diagnostic.includes('"code":"invalid-clear-prop"'));
  for (const prop of ["#clear=run", '#clear="run"', "#clear=1", "#clear={}"]) {
    expect(messages(prop), prop).toHaveLength(1);
  }
  for (const prop of ["#clear", "#clear=true", "#clear=false", "#clear={shown}"]) {
    expect(messages(prop), prop).toEqual([]);
  }
});

test("a `#clear=` with nothing after it is warned about (I-3756)", () => {
  const messages = JSON.stringify(diagnosticsOf("layout phone {\n  portrait #clear=\n}\n"));
  expect(messages).toContain('"code":"invalid-clear-prop"');
});

test.each(["#clear", "#clear=true", "#clear=false"])("`%s` on a stream's own head has no warning, and on an element inside its template keeps its warning (I-3756)", (prop) => {
  const layout = (head: string, inner: string) =>
    `layout phone {\n  stream.thread ${head} {\n    template.bubble { content #kind=dialogue ${inner} { text } }\n  }\n}\n`;
  expect(diagnosticsOf(layout(prop, ""))).toEqual([]);
  expect(JSON.stringify(diagnosticsOf(layout("", "#clear")))).toContain("#clear");
});
