import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { asScript, guideChapters, guideExamples } from "./guideExamples";
import { ENGINE_PROPS, isReservedAttribute } from "../../src/compiler/syntax/styleConstants";

const URI = "file:///main.sd";

const VALUE =
  "`#swap` should be `together`, where what arrives starts while the old one leaves, or `wait`, where it starts once the old one is gone";

const PLACE =
  "`#swap` only applies to an element whose contents trade places: a `cast`, a `stream`, or an element that directly holds a `slot`, an `if`, a `match`, a `for` or an element with `#clear`.";

function reports(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return (program.diagnostics?.[URI] ?? []).map(({ range, message }) => {
    const words = source.split("\n")[range.start.line]!.slice(range.start.character, range.end.character);
    return `${words} | ${typeof message === "string" ? message : message.value}`;
  });
}

const phone = (body: string, before = "") => `store shown = true
store mode = "wait"
store names = { "ada", "bo" }
${before}
layout phone {
${body}
}

layout home {
  row
}

layout settings {
  row
}

scene start
  Hello.
end
`;

const HOLDERS: [string, string][] = [
  ["a cast", "  cast PROP {\n    template { portrait { image } }\n  }"],
  ["a stream", "  stream PROP {\n    template.dialogue { text }\n  }"],
  ["the element around a slot", "  box PROP {\n    slot { home | settings }\n  }"],
  ["the element around an `if`", "  box PROP {\n    if shown then\n      row\n    end\n  }"],
  ["the element around a `match`", '  box PROP {\n    match mode do\n      case "wait" then\n        row\n    end\n  }'],
  ["the element around a `for`", "  box PROP {\n    for name in names do\n      row\n    end\n  }"],
  ["the element around a `#clear` element", "  box PROP {\n    portrait #clear { image }\n  }"],
];

describe("what `#swap` takes and where it applies (I-3802)", () => {
  test("the page is given neither the prop nor the state the engine marks", () => {
    expect(ENGINE_PROPS.has("swap")).toBe(true);
    expect(isReservedAttribute("data-swap-state")).toBe(true);
  });

  test.each(HOLDERS)("%s takes both values and a live one", (_name, body) => {
    for (const prop of ["#swap=wait", "#swap=together", "#swap={mode}"]) {
      expect(reports(phone(body.replace("PROP", prop)))).toEqual([]);
    }
  });

  test.each(HOLDERS)("%s reports any other written value once, on the prop", (_name, body) => {
    for (const prop of ["#swap=sideways", "#swap", '#swap=""', "#swap={}", "#swap=1"]) {
      expect(reports(phone(body.replace("PROP", prop)))).toEqual([`${prop} | ${VALUE}`]);
    }
  });

  test.each([
    ["plain contents", "  box #swap=wait {\n    row\n  }"],
    ["no contents", "  box #swap=wait"],
    ["an `if` one element further in", "  box #swap=wait {\n    row {\n      if shown then\n        mark\n      end\n    }\n  }"],
    ["a `#clear` element one element further in", "  box #swap=wait {\n    row {\n      portrait #clear { image }\n    }\n  }"],
  ])("an element with %s reports the place", (_name, body) => {
    expect(reports(phone(body))).toEqual([`#swap=wait | ${PLACE}`]);
  });

  test("a wrong value where nothing trades places is one message", () => {
    expect(reports(phone("  box #swap=sideways {\n    row\n  }"))).toEqual([`#swap=sideways | ${VALUE}`]);
  });

  test.each(["#swap=wait", "#swap=sideways", "#swap={mode}"])("`%s` on a slot is one message, the place", (prop) => {
    expect(reports(phone(`  box {\n    slot ${prop} { home | settings }\n  }`))).toEqual([`${prop} | ${PLACE}`]);
  });

  test("another prop on a slot keeps its own message", () => {
    expect(reports(phone("  box {\n    slot #gap=1 { home | settings }\n  }"))).toEqual([
      "#gap=1 | A `slot` in a layout takes its list and nothing else, as in `slot { home | settings }`, so this prop is ignored.",
    ]);
  });

  const AROUND = "component panel {\n  box {\n    if shown then\n      row\n    end\n  }\n}\n";
  const BARE = "component panel {\n  if shown then\n    box {\n      row\n    }\n  end\n}\n";
  const NESTED = "component panel {\n  if shown then\n    box {\n      if shown then\n        row\n      end\n    }\n  end\n}\n";
  const SEVERAL = "component panel {\n  box\n  row\n}\n";

  test("a use is judged by the element its component draws", () => {
    expect(reports(phone("  panel #swap=wait", AROUND))).toEqual([]);
    expect(reports(phone("  panel #swap=wait", BARE))).toEqual([`#swap=wait | ${PLACE}`]);
    expect(reports(phone("  panel #swap=wait", NESTED))).toEqual([]);
  });

  test("a use whose component has no outer element is reported once, as any prop is", () => {
    const found = reports(phone("  panel #swap=wait", SEVERAL));
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("`#swap` is not applied");
  });

  test("the element around a use counts what the component's body trades", () => {
    expect(reports(phone("  row #swap=wait {\n    panel\n  }", BARE))).toEqual([]);
    expect(reports(phone("  row #swap=wait {\n    panel\n  }", AROUND))).toEqual([`#swap=wait | ${PLACE}`]);
  });

  test("a component's own body is checked", () => {
    expect(reports(phone("  panel", "component panel {\n  box #swap=wait {\n    row\n  }\n}\n"))).toEqual([
      `#swap=wait | ${PLACE}`,
    ]);
  });
});

test("every sample in the guide that writes `#swap` compiles without a message (I-3802)", () => {
  const samples = guideChapters()
    .flatMap(guideExamples)
    .filter(({ code }) => code.includes("#swap"));
  expect(samples.map(({ chapter }) => chapter)).toEqual(["Layouts.md", "Streams.md", "Streams.md", "StyleProps.md", "TextBoxes.md"]);
  for (const { chapter, line, code } of samples) {
    const script = asScript(code);
    expect(reports(script.includes("scene start") ? script : `${script}
scene start
  Hello.
end
`), `${chapter}:${line}`).toEqual([]);
  }
});
