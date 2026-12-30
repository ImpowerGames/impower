import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const URI = "file://proj/main.sd";

const UNSEEN =
  "This `with` is not seen: the picture is hidden at once. Give the hide a length (`over 1s`), a delay (`after 1s`) or a transition (`using fade`).";

function warningsOn(line: string, prelude = ""): string[] {
  const source = `${prelude}scene start\n  ${line}\n  Hello.\nend\n`;
  const lineNumber = prelude.split("\n").length;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  const result = compiler.compile({ textDocument: { uri: URI } });
  const documents = new SparkdownDocumentRegistry([]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const doc = documents.get(URI)!;
  return (result.program.diagnostics?.[URI] ?? [])
    .filter((d: any) => d.severity === 2 && d.range.start.line >= lineNumber)
    .map((d: any) => {
      const message = typeof d.message === "string" ? d.message : d.message.value;
      const from = doc.offsetAt(d.range.start);
      return `${doc.read(from, doc.offsetAt(d.range.end))}: ${message}`;
    });
}

const unseen = (line: string, prelude?: string) => warningsOn(line, prelude).filter((warning) => warning.includes("is not seen"));

const TIMED_HIDE = `define animation.hide {
  target = layer.self
  keyframes {
    {
      opacity = "0"
    }
  }
  timing {
    duration = "0.5s"
  }
}

`;

describe("a `with` on a `hide` line that cannot be seen is warned about (I-2884)", () => {
  test("`[[hide portrait with spin over 1s once]]` warns on the `with`", () => {
    expect(unseen("[[hide portrait with spin over 1s once]]")).toEqual([`with spin: ${UNSEEN}`]);
  });

  test("every `with` on such a line that sets no opacity is warned about", () => {
    expect(unseen("[[hide portrait with spin over 1s once with shake]]")).toEqual([
      `with spin: ${UNSEEN}`,
      `with shake: ${UNSEEN}`,
    ]);
  });

  test("a `with` whose animation sets opacity shows the picture over the instant hide, so no `with` on the line gets the warning", () => {
    expect(unseen("[[hide portrait with pulse over 1s once]]")).toEqual([]);
    expect(unseen("[[hide portrait with fadeout over 1s]]")).toEqual([]);
    expect(unseen("[[hide portrait with pulse over 1s once with shake]]")).toEqual([]);
    expect(unseen("[[hide portrait with shake with fadeout over 1s]]")).toEqual([]);
  });

  test.each([
    "[[hide portrait over 1s with spin once]]",
    "[[hide portrait after 1s with spin over 1s once]]",
    "[[hide portrait using fade with spin over 1s once]]",
    "[[hide portrait]]",
    "[[show portrait with spin over 1s once]]",
    "[[animate portrait with spin over 1s once]]",
  ])("no warning on `%s`", (line) => {
    expect(unseen(line)).toEqual([]);
  });

  test("no warning when the project's `hide` animation declares a duration", () => {
    expect(unseen("[[hide portrait with spin over 1s once]]", TIMED_HIDE)).toEqual([]);
  });

  test("a `with` that fades a part of the picture does not show the hidden picture, so it is still warned about", () => {
    const childFade = 'define animation.childfade {\n  target = layer.instance\n  keyframes {\n    {\n      opacity = "0"\n    }\n  }\n  timing {\n    duration = "1s"\n  }\n}\n\n';
    expect(unseen("[[hide portrait with childfade]]", childFade)).toEqual([`with childfade: ${UNSEEN}`]);
  });

  test("a `with` that fades the picture's element under its own name is seen over the instant hide, so no warning", () => {
    const fadeOf = (target: string) =>
      `define animation.localfade {\n  target = layer.${target}\n  keyframes {\n    {\n      opacity = "0"\n    }\n  }\n  timing {\n    duration = "1s"\n  }\n}\n\n`;
    expect(unseen("[[hide portrait with localfade]]", fadeOf("portrait"))).toEqual([]);
    expect(unseen("[[hide portrait bunny with localfade]]", fadeOf("instance"))).toEqual([]);
    expect(unseen("[[hide portrait with localfade]]", fadeOf("instance"))).toEqual([`with localfade: ${UNSEEN}`]);
  });

  test("a `with` that fades the layer under an extra class of its element is seen, as the renderers resolve that class to the layer", () => {
    const framed =
      'replace layout stage {\n  portrait.framed { image }\n}\n\ndefine animation.framefade {\n  target = layer.framed\n  keyframes {\n    {\n      opacity = "0"\n    }\n  }\n  timing {\n    duration = "1s"\n  }\n}\n\n';
    expect(unseen("[[hide portrait with framefade]]", framed)).toEqual([]);
    expect(unseen("[[hide backdrop with framefade]]", framed)).toEqual([`with framefade: ${UNSEEN}`]);
    const namedLikeAPart = framed.replace("replace layout stage {\n  portrait.framed", "layout album {\n  bubble.framed");
    expect(unseen("[[hide bubble with framefade]]", namedLikeAPart)).toEqual([]);
  });

  test("on a spoken line the speaker's variant typewriter decides whether the hide is instant, as it does in playback", () => {
    const typewriters = (portrait: number, soft: number) =>
      `define typewriter.portrait {\n  fade_duration = ${portrait}\n}\n\ndefine typewriter.soft {\n  fade_duration = ${soft}\n}\n\n`;
    const spoken = "BUNNY [soft]:\n    [[hide portrait with spin over 1s once]] Hello.";
    expect(unseen(spoken, typewriters(0, 1))).toEqual([]);
    expect(unseen(spoken, typewriters(1, 0))).toEqual([`with spin: ${UNSEEN}`]);
  });

  test("no warning when the layer's typewriter fades, since its fade length times the hide", () => {
    const fading = "define typewriter.backdrop {\n  fade_duration = 5\n}\n\n";
    expect(unseen("[[hide backdrop with spin over 1s once]]", fading)).toEqual([]);
    expect(unseen("[[hide portrait with spin over 1s once]]", fading)).toEqual([`with spin: ${UNSEEN}`]);
  });
});
