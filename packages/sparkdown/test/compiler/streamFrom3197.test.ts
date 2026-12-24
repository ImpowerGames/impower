import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

function compile(source: string) {
  const uri = "file:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
  });
  const program = compiler.compile({ textDocument: { uri } }).program;
  return { program, uri };
}

function diagnostics(source: string): string[] {
  const { program, uri } = compile(source);
  return (program.diagnostics?.[uri] ?? [])
    .map((d) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      return `${d.range.start.line + 1}: ${message}`;
    })
    .filter((line) => !line.includes("Cannot find character"));
}

const fromWarnings = (source: string) => diagnostics(source).filter((line) => line.includes("`#from`") || line.includes("name or class"));

const phone = (template: string, compose = "dialogue.draft #variant=send #clear { rule\n text }") => `layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble.incoming #variant=receive { text }
      ${template}
    }
    compose {
      ${compose}
    }
  }
}

scene start
  [[open phone]]
  MIA [receive]: slight problem
  SAM [send]: Anything? >
end
`;

describe("#from names the element a stream entry starts level with (#3197)", () => {
  test("a word that names an element's class is accepted", () => {
    const source = phone("template.dialogue.bubble.outgoing #variant=send #add=after #from=draft { text }");
    expect(diagnostics(source)).toEqual([]);
  });

  test("a word that names an element by its name is accepted", () => {
    expect(diagnostics(phone("template.dialogue.bubble.outgoing #variant=send #from=compose { text }"))).toEqual([]);
    expect(
      diagnostics(phone("template.dialogue.bubble.outgoing #variant=send #from=draft { text }", "draft { text }")),
    ).toEqual([]);
  });

  test("a word no element written in the layout carries gets a warning that names the layout", () => {
    expect(fromWarnings(phone("template.dialogue.bubble.outgoing #variant=send #from=drft { text }"))).toEqual([
      "5: No element in `phone` has the name or class `drft`.",
    ]);
  });

  test("the `template` keyword of the stream's templates does not count as a name", () => {
    expect(fromWarnings(phone("template.dialogue.bubble.outgoing #variant=send #from=template { text }"))).toEqual([
      "5: No element in `phone` has the name or class `template`.",
    ]);
  });

  test("the template's own name and classes do not count", () => {
    expect(fromWarnings(phone("template.dialogue.bubble.outgoing #variant=send #from=outgoing { text }"))).toEqual([
      "5: No element in `phone` has the name or class `outgoing`.",
    ]);
  });

  test.each(["#from { text }", "#from="])("#from with no value gets a warning: %s", (prop) => {
    expect(fromWarnings(phone(`template.dialogue.bubble.outgoing #variant=send ${prop}`))).toEqual([
      "5: `#from` names the element the entry starts level with, by its name or one of its classes\n> e.g. `#from=draft`",
    ]);
  });

  test.each(["#from=.draft", '#from="draft strip"', "#from=dialogue.draft"])(
    "a value that is not one word gets the value warning: %s",
    (prop) => {
      expect(fromWarnings(phone(`template.dialogue.bubble.outgoing #variant=send ${prop} { text }`))).toEqual([
        "5: `#from` names the element the entry starts level with, by its name or one of its classes\n> e.g. `#from=draft`",
      ]);
    },
  );

  test("a live value gets no warning on a stream's template and the placement warning anywhere else (I-3761)", () => {
    for (const value of ["{origin}", '"{origin}"']) {
      expect(
        diagnostics(`store origin = "nowhere"

layout phone {
  strip #from=${value} { text }
  stream {
    template.dialogue #from=${value} { text }
  }
  cast {
    template.actor #from=${value} { portrait { image } }
  }
}

scene start
  MIA: hello
end
`),
        value,
      ).toEqual([
        "4: `#from` only applies to a `template` inside a stream.",
        "9: `#from` only applies to a `template` inside a stream, so it has no effect on a cast's `template`.",
      ]);
    }
  });

  test("the guide's examples compile with no diagnostics", () => {
    const guide = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/guide/Streams.md"), "utf8");
    const section = guide.slice(
      guide.indexOf("### Starting level with another element"),
      guide.indexOf("## A cast keeps one entry per character"),
    );
    const blocks = [...section.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);
    expect(blocks).toHaveLength(3);
    const characters = 'define character.MIA {\n  name = "MIA"\n}\n\ndefine character.SAM {\n  name = "SAM"\n}\n\n';
    for (const block of blocks) {
      const scene = block.includes("scene start") ? "" : "\nscene start\n  SAM [send]: hello\nend\n";
      expect(diagnostics(`${characters}${block}${scene}`), block).toEqual([]);
    }
  });

  test("#from outside a stream and on a cast's template warns where it applies", () => {
    expect(
      fromWarnings(`layout phone {
  strip #from=strip { text }
  stream {
    template.dialogue #from=strip { text }
  }
  cast {
    template.actor #from=strip { portrait { image } }
  }
}
`),
    ).toEqual([
      "2: `#from` only applies to a `template` inside a stream.",
      "7: `#from` only applies to a `template` inside a stream, so it has no effect on a cast's `template`.",
    ]);
  });
});
