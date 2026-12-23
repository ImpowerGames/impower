import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { asScript, guideExamples } from "./guideExamples";

const STREAM_CLEAR_IGNORED =
  "A stream entry keeps its content for as long as the entry stays, so `#clear` has no effect inside a stream.";

const CLEAR_VALUE =
  "`#clear` should be written with no value, as `#clear=true` or `#clear=false`, or with a value in `{ }`, such as `#clear={flag}`; any other value is ignored\n> e.g. `#clear`";

const URI = "file:///main.sd";

const diagnosticsOf = (text: string): string[] => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return Object.values(compiler.compile({ textDocument: { uri: URI } }).program.diagnostics ?? {})
    .flat()
    .map(({ message }) => (typeof message === "string" ? message : message.value));
};

const phone = (body: string) => `store flag = true

define character.MIA {
  name = "MIA"
}

layout phone {
  ${body}
}

component note(brief) {
  ${body.replace("{flag}", "{brief}")}
}

scene start
  Hello.
end
`;

describe("a live `#clear` (I-3762)", () => {
  test.each([
    ["an element", "title #clear={flag} { text }"],
    ["an element, inside quotes", 'title #clear="{flag}" { text }'],
    ["an element, over several lines", "title #clear={\n    flag\n  } { text }"],
    ["an element limited to a speaker", "dialogue #speaker=MIA #clear={flag} { text }"],
    ["a stream", "stream.thread #clear={flag} { template.dialogue.bubble { text } }"],
    ["a cast's template", "cast { template.actor #clear={flag} { portrait { image } } }"],
    ["an element inside a cast's template", "cast { template.actor { portrait #clear={not flag} { image } } }"],
  ])("compiles with no diagnostic on %s", (_place, body) => {
    expect(diagnosticsOf(phone(body))).toEqual([]);
  });

  test.each([
    ["a stream's template", "stream.thread { template.dialogue.bubble #clear={flag} { text } }"],
    ["an element inside it", "stream.thread { template.bubble { dialogue #clear={flag} { text } } }"],
  ])("keeps the warning a written one has on %s", (_place, body) => {
    expect(diagnosticsOf(phone(body))).toEqual([STREAM_CLEAR_IGNORED, STREAM_CLEAR_IGNORED]);
    expect(diagnosticsOf(phone(body.replace("={flag}", "")))).toEqual([STREAM_CLEAR_IGNORED, STREAM_CLEAR_IGNORED]);
  });

  test.each([
    ["over several lines", "#clear={\n    not flag\n  }", [STREAM_CLEAR_IGNORED]],
    ["inside quotes", '#clear="{flag}"', [STREAM_CLEAR_IGNORED]],
    ["inside parentheses", "#clear=(not flag)", [STREAM_CLEAR_IGNORED, CLEAR_VALUE, "Invalid syntax"]],
    ["as a call", "#clear=lower(flag)", [STREAM_CLEAR_IGNORED, CLEAR_VALUE]],
  ])("warns inside a stream's template about a value written %s", (_form, prop, expected) => {
    const source = `store flag = true\nlayout phone {\n  stream { template.dialogue ${prop} { text } }\n}\nscene start\n  Hello.\nend\n`;
    expect(diagnosticsOf(source)).toEqual(expected);
  });

  test.each([
    ["no braces around a variable", "#clear=flag", [CLEAR_VALUE]],
    ["parentheses for braces", "#clear=(not flag)", [CLEAR_VALUE, "Invalid syntax"]],
    ["empty braces", "#clear={}", [CLEAR_VALUE]],
    ["a quoted word", '#clear="false"', [CLEAR_VALUE]],
    ["no value before the element's own block", "#clear=", ["Cannot find variable named `text`"]],
  ])("tells an author who writes %s what the prop takes", (_mistake, prop, expected) => {
    const source = `store flag = true\nlayout phone {\n  action ${prop} { text }\n}\nscene start\n  Hello.\nend\n`;
    expect(diagnosticsOf(source)).toEqual(expected);
  });

  test("the guide's example compiles with no diagnostics", () => {
    const examples = guideExamples("Structure.md").filter(({ code }) => code.includes("#clear={"));
    expect(examples).toHaveLength(1);
    expect(diagnosticsOf(`${asScript(examples[0]!.code)}\nscene start\n  Hello.\nend\n`)).toEqual([]);
  });
});
