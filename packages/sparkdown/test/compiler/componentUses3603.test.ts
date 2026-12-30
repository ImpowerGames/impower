import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { imageHolders, subjectHolds } from "../../src/compiler/syntax/layoutElementNames";
import { layoutStreams, templateKinds } from "../../src/compiler/syntax/layoutStreams";
import { holdsElement, holdsLine, variantLayoutKinds } from "../../src/compiler/syntax/variantLayouts";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const URI = "file:///main.sd";

const file = (text: string) => ({
  uri: URI,
  type: "script",
  name: "main",
  ext: "sd",
  text,
  version: 1,
  languageId: "sparkdown",
});

const started = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [file(text)] } as never);
  return compiler;
};

const programOf = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: URI } }).program;

const compile = (text: string) => programOf(started(text));

const found = (program: SparkProgram, text: string): string[] => {
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map(({ range: { start, end }, code, data, message }) => {
    expect(start.line).toBe(end.line);
    const words = reportText({ code, message, data });
    return `${start.line + 1} ${lines[start.line]!.slice(start.character, end.character)} | ${words}`;
  });
};

const START = "\nscene start\n  Hello.\nend\n";

const warned = (text: string) => found(compile(text + START), text + START);

const SEVERAL = (written: string, name: string) =>
  coded("prop-on-several-elements", { written, component: name });

const NONE = (written: string, name: string) =>
  coded("prop-without-outer-element", { written, component: name });

const used = (component: string, use: string) => `${component}
layout phone {
  ${use}
}
`;

const PAIR = `component pair {
  box.first
  box.second
}
`;

describe("what a component's use cannot pass on is marked where it is written (I-3603)", () => {
  test("a prop and an event on the use of a component with several outer elements", () => {
    const text = used(PAIR, `pair.wide #child_gap=8 #title={"a"} @click={ print("x") }`);
    expect(warned(text)).toEqual([
      `7 #child_gap=8 | ${SEVERAL("#child_gap", "pair")}`,
      `7 #title={"a"} | ${SEVERAL("#title", "pair")}`,
      `7 @click={ print("x") } | ${SEVERAL("@click", "pair")}`,
    ]);
  });

  test("a component whose body is only a slot", () => {
    const text = used("component passing {\n  slot\n}\n", "passing.wide #lang=fr {\n    box\n  }");
    expect(warned(text)).toEqual([`6 #lang=fr | ${NONE("#lang", "passing")}`]);
  });

  test("a component whose outer element is another component's, down to the last one", () => {
    const text = used(`${PAIR}\ncomponent around {\n  pair.inner\n}\n`, "around #lang=fr");
    expect(warned(text)).toEqual([`11 #lang=fr | ${SEVERAL("#lang", "around")}`]);
  });

  test.each([
    [
      "a component with several elements in one branch",
      `${PAIR}
component tile {
  if true then
    pair
  else
    column
  end
}
`,
      coded("prop-while-several-elements", { written: "#lang", component: "pair" }),
    ],
    [
      "a component without an element in one branch",
      `component passing {
  slot
}

component tile {
  if true then
    passing
  else
    column
  end
}
`,
      coded("prop-while-no-outer-element", { written: "#lang", component: "passing" }),
    ],
    [
      "its slot alone in one branch",
      `component tile {
  if true then
    slot
  else
    column
  end
}
`,
      coded("prop-on-slot-only", { written: "#lang", component: "tile" }),
    ],
  ])("a component that shows %s is marked for that branch only", (_, component, report) => {
    const marks = warned(used(component, "tile.wide #lang=fr"));
    expect(marks.map((mark) => mark.slice(mark.indexOf(" ") + 1))).toEqual([
      `#lang=fr | ${report}`,
    ]);
  });

  test("a component beside one that holds only a slot is told to wrap its body", () => {
    const text = used("component passing {\n  slot\n}\n\ncomponent tile {\n  passing\n  column\n}\n", "tile #lang=fr");
    expect(warned(text)).toEqual([`11 #lang=fr | ${SEVERAL("#lang", "tile")}`]);
  });

  test("a use inside a component, a layout, a branch and a loop", () => {
    const text = `${PAIR}
component around {
  box { pair #lang=a }
}

layout shell {
  slot { phone }
  pair #lang=b
}

layout phone {
  if true then
    pair #lang=c
  else
    for n in {1} do
      pair #lang=d
    end
  end
}
`;
    expect(warned(text).map((line) => line.split(" | ")[0]).toSorted()).toEqual([
      "12 #lang=b",
      "17 #lang=c",
      "20 #lang=d",
      "7 #lang=a",
    ]);
  });

  test.each([
    ["one element", "component tile {\n  box { slot }\n}\n"],
    ["one element beside a slot", "component tile {\n  box\n  slot\n}\n"],
    ["one element beside a slot in a branch", "component tile {\n  box\n  if true then\n    slot\n  end\n}\n"],
    ["one element in each branch", "component tile {\n  if true then\n    box\n  else\n    row\n  end\n}\n"],
    ["one element in each case", 'component tile {\n  match "a" do\n    case "a"\n      box\n    else\n      row\n  end\n}\n'],
    ["one element in each pass", "component tile {\n  for n in {1, 2} do\n    box\n  end\n}\n"],
    ["a component with one element", "component core {\n  box\n}\n\ncomponent tile {\n  core\n}\n"],
  ])("nothing is marked for a component with %s", (_, component) => {
    expect(warned(used(component, "tile.wide #lang=fr @click={ print(1) }"))).toEqual([]);
  });

  test("classes alone are never marked", () => {
    expect(warned(used(PAIR, "pair.wide"))).toEqual([]);
  });

  test("quoted text on a use is its first argument", () => {
    const note = "component note(label, size) {\n  text {label}\n}\n";
    for (const use of ['note "Hello"', 'note.big "Hello"', 'note("Hello")', 'note() "Hello"']) {
      expect(warned(used(note, use)), use).toEqual([]);
    }
  });

  test("quoted text a component has no place for is marked", () => {
    expect(warned(used("component note(label) {\n  text {label}\n}\n", 'note("One").big "Two"'))).toEqual([
      `6 "Two" | ${coded("quoted-text-beside-argument", { component: "note" })}`,
    ]);
    expect(warned(used("component note {\n  box\n}\n", 'note "Hello"'))).toEqual([
      `6 "Hello" | ${coded("quoted-text-without-parameter", { component: "note" })}`,
    ]);
  });

  test("an option written directly in a dropdown is an error that names select", () => {
    const text = `layout phone {
  dropdown "Size" {
    option "Small"
    if true then
      option "Large"
    end
    fill { option "Huge" }
    list { item { option "Not directly" } }
  }
  select { option "Small" }
}
`;
    expect(warned(text)).toEqual([
      `3 option | ${coded("option-in-dropdown")}`,
      `5 option | ${coded("option-in-dropdown")}`,
      `7 option | ${coded("option-in-dropdown")}`,
    ]);
    const [error] = compile(text + START).diagnostics?.[URI] ?? [];
    expect(error?.severity).toBe(1);
    expect(warned(used("replace component dropdown(label) {\n  select { slot }\n}\n", 'dropdown "Size" { option "Small" }'))).toEqual([]);
  });

  test("an edit to the component's body marks the use and unmarks it", () => {
    const one = used(PAIR.replace("  box.second\n", ""), "pair #lang=fr") + START;
    const compiler = started(one);
    expect(found(programOf(compiler), one)).toEqual([]);
    const at = { line: 2, character: 0 };
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ range: { start: at, end: at }, text: "  box.second\n" }],
    });
    const two = one.replace("  box.first\n", "  box.first\n  box.second\n");
    expect(found(programOf(compiler), two)).toEqual([`7 #lang=fr | ${SEVERAL("#lang", "pair")}`]);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [{ range: { start: at, end: { line: 3, character: 0 } }, text: "" }],
    });
    expect(found(programOf(compiler), one)).toEqual([]);
  });
});

describe("the compiler's checks read a use's props on its outer element (I-3603)", () => {
  const SPOKEN = "component spoken {\n  content #kind=dialogue { text }\n}\n";

  test("two layouts whose uses name the same variant are marked at the variant on each use, once", () => {
    const text = `${SPOKEN}
layout phone {
  spoken #variant=receive
}

layout poll {
  spoken #variant=receive
}
`;
    const marks = (compile(text).diagnostics?.[URI] ?? []).filter(({ code }) => code === "variant-layouts");
    expect(marks.map(({ range }) => range.start.line + 1)).toEqual([6, 10]);
  });

  test("a class two layouts claim a variant for is marked, whether or not a component has its name", () => {
    const text = (component: string) => `component ${component} {
  box
}

layout phone {
  box.note #variant=receive { text }
}

layout poll {
  box.note #variant=receive { text }
}
`;
    const marked = (component: string) =>
      (compile(text(component)).diagnostics?.[URI] ?? [])
        .filter(({ code }) => code === "variant-layouts")
        .map(({ range }) => range.start.line + 1);
    expect(marked("other")).toEqual([6, 10, 6, 10]);
    expect(marked("note")).toEqual(marked("other"));
  });

  test("a line's variant and speaker are matched against the use", () => {
    const { sparkle } = compile(used(SPOKEN, "spoken #variant=receive #speaker=mia"));
    const holds = (variant?: string, speaker?: string) =>
      holdsLine(sparkle, "phone", "dialogue", { ...(variant ? { variant } : {}), ...(speaker ? { speaker } : {}) });
    expect(holds("receive", "mia")).toBe(true);
    expect(holds("send", "mia")).toBe(false);
    expect(holds("receive", "sam")).toBe(false);
  });

  test("a use holds the line of the content in its component, whatever class is written on it", () => {
    const holds = (use: string) =>
      holdsLine(
        compile(used(SPOKEN, `if true then\n    content #kind=dialogue { text }\n  else\n    ${use}\n  end`)).sparkle,
        "phone",
        "dialogue",
        {},
      );
    expect(holds("spoken")).toBe(true);
    expect(holds("spoken.big")).toBe(true);
  });

  test("a component named after a kind of line does not hold that kind, and neither does a class on its use", () => {
    const { sparkle } = compile(used("component title_page {\n  box { text }\n}\n", "title.dialogue"));
    expect(holdsLine(sparkle, "phone", "title", {})).toBe(false);
    expect(holdsLine(sparkle, "phone", "dialogue", {})).toBe(false);
    expect(holdsElement(sparkle, "phone", new Set(["title"]))).toBe(false);
  });

  test("a component named after a kind of line claims no variant for that kind", () => {
    const { sparkle } = compile(used("component title_page {\n  box { text }\n}\n", "title.dialogue #variant=receive"));
    expect(variantLayoutKinds(sparkle, "phone", "receive")).toEqual(["box"]);
  });

  test("a template does not take the kind its component is named after, so a later template can", () => {
    const text = used(
      "component talk {\n  box { text }\n}\n",
      "stream {\n    template.entry { dialogue }\n    template.reply { content #kind=dialogue { text } }\n  }",
    ) + START;
    const { sparkle } = compile(text);
    expect(holdsLine(sparkle, "phone", "dialogue", {})).toBe(true);
  });

  test("a template takes the lines written to a class on a use inside it", () => {
    const text = used("component framed {\n  box { text }\n}\n", "stream {\n    template.entry { framed.note }\n  }") + START.replace("\nend", "\n  @note: Remember.\nend");
    const { sparkle, diagnostics } = compile(text);
    const template = layoutStreams(sparkle, "phone")[0]!.templates[0]!;
    expect([...templateKinds(template, sparkle?.components)]).toContain("note");
    expect((diagnostics?.[URI] ?? []).filter(({ code }) => code === "template-kind")).toEqual([]);
  });

  test("a stream's own props are taken on the use of a component around a stream, and refused elsewhere", () => {
    const feed = "component feed {\n  stream { template #kind=dialogue { text } }\n}\n";
    expect(warned(used(feed, "feed #carry=1"))).toEqual([]);
    expect(warned(used(feed, "feed #carry=lots")).map((line) => line.split(" | ")[0])).toEqual(["6 #carry=lots"]);
    expect(warned(used("component tile {\n  box\n}\n", "tile #carry=1")).map((line) => line.split(" | ")[0])).toEqual([
      "6 #carry=1",
    ]);
  });

  test("an element that holds a picture is found by the component's name and by a class on its use", () => {
    const holders = imageHolders(compile(used("component photo {\n  box { image }\n}\n", "photo.wide")));
    expect(subjectHolds(holders, "photo")).toBe(true);
    expect(subjectHolds(holders, "wide")).toBe(true);
  });

  test("`hide` may name a component and a class on its use when it has an outer element", () => {
    const unknown = (component: string, name: string) =>
      warned(`${used(component, "tile.wide")}
scene main
  [[hide ${name}]]
end
`).filter((line) => isUnresolved(line, "layer") && line.includes(name));
    const box = "component tile {\n  box { image }\n}\n";
    expect(unknown(box, "nowhere")).toHaveLength(1);
    expect([...unknown(box, "tile"), ...unknown(box, "wide")]).toEqual([]);
  });
});
