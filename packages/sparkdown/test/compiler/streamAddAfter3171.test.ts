import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { addsAfter, templatesReadScope, layoutStreams } from "../../src/compiler/syntax/layoutStreams";
import { coded, reportText } from "../reportText";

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
  return (program.diagnostics?.[uri] ?? []).map((d) => {
    const message = reportText(d);
    return `${d.range.start.line + 1}:${d.range.start.character}: ${message}`;
  });
}

function warnings(source: string): string[] {
  const { program, uri } = compile(source);
  return (program.diagnostics?.[uri] ?? [])
    .map((d) => {
      const message = reportText(d);
      return `${d.range.start.line + 1}:${d.range.start.character}: ${message}`;
    })
    .filter((line) => /: (?:invalid-template-add$|\S+ \{"prop":"add"\}$)/.test(line));
}

const VALUE =
  coded("invalid-template-add");

describe("the `#add` prop on a stream template (I-3171)", () => {
  test("`#add=after` on a stream template is accepted and read by the template", () => {
    const source = `layout phone {
  stream {
    template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    template.bubble #kind=dialogue { text }
  }
}
`;
    expect(warnings(source)).toEqual([]);
    const { program } = compile(source);
    const [stream] = layoutStreams(program.sparkle, "phone");
    expect(stream!.templates.map((template) => addsAfter(template))).toEqual([true, false]);
  });

  test("`#add` warns outside a stream template, on a cast template, with no value and with another value", () => {
    expect(
      warnings(`layout phone {
  strip #add=after { text }
  stream {
    template #kind=dialogue #add { text }
    template #kind=action #add=before { text }
    template #kind=heading #add="after" { text }
    template #kind=title #add={mode} { text }
    template.note #add=
  }
  cast {
    template.actor #add=after { portrait { image } }
  }
}
`),
    ).toEqual([
      `2:8: ${coded("prop-outside-stream-template", { prop: "add" })}`,
      `4:28: ${VALUE}`,
      `5:26: ${VALUE}`,
      `8:18: ${VALUE}`,
      `11:19: ${coded("stream-prop-on-cast-template", { prop: "add" })}`,
    ]);
  });
});

describe("a live `#add` (I-3761)", () => {
  test("gets no warning on a stream's template and the placement warning anywhere else", () => {
    for (const value of ["{mode}", '"{mode}"']) {
      const source = `store mode = "after"

layout phone {
  strip #add=${value} { text }
  stream {
    template #kind=dialogue #add=${value} { text }
  }
  cast {
    template.actor #add=${value} { portrait { image } }
  }
}
`;
      expect(warnings(source), value).toEqual([
        `4:8: ${coded("prop-outside-stream-template", { prop: "add" })}`,
        `9:19: ${coded("stream-prop-on-cast-template", { prop: "add" })}`,
      ]);
      const { sparkle } = compile(source).program;
      expect(addsAfter(layoutStreams(sparkle, "phone")[0]!.templates[0]), value).toBe(false);
      expect(templatesReadScope(sparkle, "phone"), value).toBe(true);
    }
  });
});

describe("the guide's `#add=after` section (I-3171)", () => {
  const guide = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/guide/Streams.md"), "utf8");
  const section = guide.slice(
    guide.indexOf("### Adding an entry when its line ends"),
    guide.indexOf("### Starting level with another element"),
  );
  const blocks = [...section.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

  test("both examples compile with no diagnostics", () => {
    expect(blocks).toHaveLength(2);
    const characters = 'define character.MIA {\n  name = "MIA"\n}\n\ndefine character.SAM {\n  name = "SAM"\n}\n\n';
    for (const block of blocks) {
      const scene = block.includes("scene start") ? "" : "\nscene start\n  MIA: hello\nend\n";
      expect(diagnostics(`${characters}${block}${scene}`), block).toEqual([]);
    }
  });
});
