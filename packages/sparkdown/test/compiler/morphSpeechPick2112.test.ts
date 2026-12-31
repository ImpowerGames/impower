import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { channelRefs } from "../../src/morph/channel";
import directiveSyntax from "../../src/compiler/validators/syntax/directiveSyntax.diagnostics";
import strayClauses from "../../src/compiler/validators/syntax/strayClauses.diagnostics";
import { coded, isCoded, reportText, reported } from "../reportText";

const URI = "file:///main.sd";

const FACE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="lids eyes.open default" id="open"/>
<g data-name="lids eyes.closed" id="closed"/>
<g data-name="lips mouth.closed default" id="m-closed"/>
<g data-name="lips mouth.open" id="m-open"/>
<g data-name="lips mouth.teeth" id="m-teeth"/>
</svg>`;

const speech = (name: string, peak: string, extra = "", head = `define morph.${name} {`) => `${head}
  blend = "cut"
${extra}  keyframes {
    (from) {
      mouth {
        state = "closed"
      }
    }
    (50%) {
      mouth {
        state = "${peak}"
      }
    }
    (to) {
      mouth {
        state = "closed"
      }
    }
  }
  timing {
    trigger = "speech"
    duration = 0.16
  }
}
`;

const BLINK = `define morph.blink {
  blend = "cut"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (50%) {
      eyes {
        state = "closed"
      }
    }
    (to) {
      eyes {
        state = "open"
      }
    }
  }
}
`;

const TALK = speech("talk", "open", "  default = true\n");
const GRITTED = `define morph.talk_gritted as talk {
  keyframes {
    (from) {
      mouth {
        state = "closed"
      }
    }
    (50%) {
      mouth {
        state = "teeth"
      }
    }
    (to) {
      mouth {
        state = "closed"
      }
    }
  }
}
`;

const story = (morphs: string, lines: string) => `${morphs}

scene start
${lines}
end
`;

function compile(text: string, images: Record<string, string> = { bunny: FACE }) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" },
      ...Object.entries(images).map(([name, data]) => ({ uri: `file:///${name}.svg`, type: "image", name, ext: "svg", data })),
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

function diagnosticsOf(text: string, images?: Record<string, string>) {
  const program = compile(text, images);
  const lines = text.split("\n");
  return (program.diagnostics?.[URI] ?? []).map((d) => {
    const { start, end } = d.range;
    return {
      message: reportText(d),
      severity: d.severity,
      line: start.line,
      text:
        start.line === end.line
          ? lines[start.line]!.slice(start.character, end.character)
          : lines[start.line]!.slice(start.character),
    };
  });
}

const about = (text: string, codes: readonly string[], images?: Record<string, string>) => diagnosticsOf(text, images).filter((d) => isCoded(d.message, ...codes));

const COMPETING = ["competing-speech-morphs", "competing-speech-morphs-on-images", "competing-default-speech-morphs", "competing-default-speech-morphs-on-images"];

describe("the `morph` clause and `default = true` (I-2112)", () => {
  test("the program lists every speech morph that plays on a look, and its write carries the default", () => {
    const program = compile(story(`${TALK}\n${GRITTED}\n${BLINK}`, "  [[bunny]]"));
    const channel = program.morphs!;
    expect(channel.speech).toEqual({ talk: { default: true }, talk_gritted: {} });
    const picks = channel.picks!["bunny"]!;
    expect(Object.keys(picks).sort()).toEqual(["none", "talk", "talk_gritted"]);
    expect(channel.variants["bunny"]!.flatMap((ref) => ref.morphs)).toEqual(["blink", "talk"]);
    expect(picks["talk_gritted"]!.flatMap((ref) => ref.morphs)).toEqual(["blink", "talk_gritted"]);
    expect(picks["none"]!.flatMap((ref) => ref.morphs)).toEqual(["blink"]);
    expect(new Set(Object.values(picks).flatMap((refs) => refs.map((ref) => ref.key))).size).toBe(3);
    expect(channelRefs(channel).map(({ ref }) => ref.morphs.join("+")).sort()).toEqual(["blink+talk", "blink+talk_gritted"]);
  });

  test("`default` is not inherited through `as`: the child is unmarked in the program and the morph context", () => {
    const program = compile(story(`${TALK}\n${GRITTED}`, "  [[bunny]]"));
    expect(program.morphs!.speech!["talk_gritted"]).toEqual({});
    expect((program.context as any).morph.talk.default).toBe(true);
    expect((program.context as any).morph.talk_gritted.default).toBeUndefined();
    expect(about(story(`${TALK}\n${GRITTED}`, "  [[bunny]]"), COMPETING)).toEqual([]);
  });

  test("a child of a `default = true` morph that is not a speech morph is not reported for its parent's mark", () => {
    const text = story(
      `${BLINK.replace("define morph.blink {\n", "define morph.blink {\n  default = true\n")}\ndefine morph.blink_slow as blink {\n  blend = "fade"\n}\n`,
      "  [[bunny]]",
    );
    const found = about(text, ["default-outside-speech-morph"]);
    expect(found).toEqual([
      expect.objectContaining({ severity: 1, text: "default", line: 1 }),
    ]);
  });

  test("`default` on a morph that is not a speech morph is an error on the field", () => {
    const text = story(BLINK.replace("define morph.blink {\n", "define morph.blink {\n  default = false\n"), "  [[bunny]]");
    expect(about(text, ["default-outside-speech-morph"])).toEqual([
      expect.objectContaining({ severity: 1, text: "default" }),
    ]);
  });

  test("`default` takes `true` or `false`", () => {
    const text = story(speech("talk", "open", "  default = 1\n"), "  [[bunny]]");
    expect(about(text, ["invalid-default-mark"])).toEqual([
      expect.objectContaining({ severity: 1, text: "1" }),
    ]);
  });

  test("a clause naming an unknown morph is an error on the clause", () => {
    const text = story(TALK, "  [[bunny morph nope]]");
    expect(about(text, ["morph-clause-unknown"])).toEqual([
      expect.objectContaining({ severity: 1, text: "nope" }),
    ]);
  });

  test("a word after the clause's name that is not a clause is an error on that word", () => {
    const text = story(`${TALK}\n${GRITTED}`, "  [[bunny morph talk gritted]]\n  [[bunny morph talk_gritted with shake]]\n  [[bunny morph none wait]]");
    const scene = text.split("\n").indexOf("scene start");
    expect(diagnosticsOf(text).filter((d) => d.line > scene)).toEqual([
      expect.objectContaining({ severity: 1, text: "gritted", message: coded("second-morph-name", { word: "gritted" }) }),
    ]);
  });

  test("the whole clause tail is read from the directive's syntax: a tag is not a stray word, and a word after a flag is", () => {
    const lines = ["  [[bunny morph talk # note]]", "  [[bunny morph talk wait garbage]]", "  [[bunny with shake extra]]"];
    const text = story(`${TALK}\n${GRITTED}`, lines.join("\n"));
    const all = text.split("\n");
    const scene = all.indexOf("scene start");
    expect(diagnosticsOf(text).filter((d) => d.line > scene)).toEqual([
      expect.objectContaining({ severity: 1, line: all.indexOf(lines[1]!), text: "garbage", message: coded("value-after-bare-clause", { word: "garbage", clause: "wait" }) }),
      expect.objectContaining({ severity: 1, line: all.indexOf(lines[2]!), text: "extra", message: coded("second-clause-value", { word: "extra", clause: "with" }) }),
    ]);
  });

  test("a speech morph named like a clause word is picked as the interpreter reads it, and `morph` alone still needs a name", () => {
    const morphs = [TALK, speech("wait", "teeth", "", "define morph.wait as talk {"), speech("ease", "teeth", "", "define morph.ease as talk {")].join("\n");
    const lines = ["  [[bunny morph wait]]", "  [[bunny morph ease over 1s]]", "  [[bunny morph]]"];
    const text = story(morphs, lines.join("\n"));
    const all = text.split("\n");
    const scene = all.indexOf("scene start");
    expect(diagnosticsOf(text).filter((d) => d.line > scene)).toEqual([
      expect.objectContaining({ severity: 1, line: all.indexOf(lines[2]!), text: "morph", message: coded("unnamed-morph-clause") }),
    ]);
  });

  test("`morph = name` reads `=` as the morph, as the interpreter does: an error on `=` that shows the form, and the name after it is a stray word", () => {
    const text = story(`${TALK}\n${GRITTED}`, "  [[bunny morph = talk_gritted]]");
    const scene = text.split("\n").indexOf("scene start");
    expect(diagnosticsOf(text).filter((d) => d.line > scene)).toEqual([
      expect.objectContaining({ severity: 1, text: "=", message: coded("equals-in-morph-clause") }),
      expect.objectContaining({ severity: 1, text: "talk_gritted", message: coded("second-morph-name", { word: "talk_gritted" }) }),
    ]);
  });

  test("a name with a clause word after a `-`, `.` or `:` is one name, and a tag before any clause is a tag", () => {
    const text = story(TALK, "  [[mia-morph]]\n  [[mia-morph with shake]]\n  [[bunny # note]]\n  [[bunny # note morph none]]");
    const scene = text.split("\n").indexOf("scene start");
    const after = diagnosticsOf(text, { bunny: FACE, "mia-morph": FACE }).filter((d) => d.line > scene);
    expect(after).toEqual([]);
    const qualified = story(TALK, "  [[bunny:mouth.morph]]\n  [[bunny:mouth.morph with shake]]");
    const lines = qualified.split("\n");
    expect(
      diagnosticsOf(qualified, { bunny: FACE.replace("</svg>", `<g data-name="lips mouth.morph" id="m-morph"/>\n</svg>`) })
        .filter((d) => d.line > lines.indexOf("scene start") && !isCoded(d.message, "hidden-look-option")),
    ).toEqual([]);
  });

  test("a word no clause takes in an audio directive is an error on that word", () => {
    const lines = ["  ((theme wait garbage))", "  ((theme with echo garbage))", "  ((play music theme loop with over))"];
    const text = story(TALK, lines.join("\n"));
    const all = text.split("\n");
    const scene = all.indexOf("scene start");
    const tail = diagnosticsOf(text).filter((d) => d.line > scene && isCoded(d.message, ...Object.keys(strayClauses)));
    expect(tail).toEqual([
      expect.objectContaining({ severity: 1, line: all.indexOf(lines[0]!), text: "garbage", message: coded("value-after-bare-clause", { word: "garbage", clause: "wait" }) }),
      expect.objectContaining({ severity: 1, line: all.indexOf(lines[1]!), text: "garbage", message: coded("second-clause-value", { word: "garbage", clause: "with" }) }),
    ]);
  });

  test("a transition or an ease named like a clause word is a value of `with` or `ease`, not a clause", () => {
    const text = story(TALK, "  [[bunny with wait]]\n  [[bunny ease ease over 1s]]\n  [[bunny with over]]");
    const scene = text.split("\n").indexOf("scene start");
    const after = diagnosticsOf(text).filter((d) => d.line > scene);
    expect(after.filter((d) => isCoded(d.message, ...Object.keys(strayClauses), ...Object.keys(directiveSyntax)))).toEqual([]);
  });

  test("a clause naming a morph that is not a speech morph is an error on the clause", () => {
    const text = story(`${TALK}\n${BLINK}`, "  [[bunny morph blink]]");
    expect(about(text, ["morph-clause-not-speech"])).toEqual([
      expect.objectContaining({ severity: 1, text: "blink" }),
    ]);
  });

  test("a clause naming a speech morph that plays on no image in the directive is a warning", () => {
    const smile = speech("talk_smile", "open", '  when = "mouth.teeth"\n');
    const text = story(`${TALK}\n${smile}`, "  [[bunny morph talk_smile]]\n  [[bunny:mouth.teeth morph talk_smile]]");
    expect(about(text, ["morph-clause-unplayed"])).toEqual([
      expect.objectContaining({ severity: 2, text: "talk_smile", line: text.split("\n").indexOf("  [[bunny morph talk_smile]]") }),
    ]);
  });

  test("`morph none`, and a clause naming a speech morph that plays there, are not reported", () => {
    const text = story(`${TALK}\n${GRITTED}`, "  [[bunny morph none]]\n  [[bunny morph talk_gritted]]\n  [[bunny with shake morph talk]]");
    const scene = text.split("\n").indexOf("scene start");
    expect(diagnosticsOf(text).filter((d) => d.line > scene)).toEqual([]);
  });

  test("the ambiguous case is reported once on each morph and names an image", () => {
    const text = story(`${speech("talk", "open")}\n${speech("talk_gritted", "teeth")}`, "  [[bunny]]\n  [[rabbit]]");
    const found = about(text, COMPETING, { bunny: FACE, rabbit: FACE });
    expect(found.map((d) => d.text).sort()).toEqual(["talk", "talk_gritted"]);
    for (const d of found) {
      expect(d.severity).toBe(2);
      expect(d.message).toEqual(reported("competing-speech-morphs-on-images", { morphs: "`talk` and `talk_gritted`", image: "bunny", images_more: 1 }));
    }
  });

  test("the ambiguous case writes no reference: nothing is prepared for a look where nothing plays", () => {
    const program = compile(story(`${speech("talk", "open")}\n${speech("talk_gritted", "teeth")}`, "  [[bunny]]"));
    const channel = program.morphs!;
    expect(channel.variants["bunny"]).toBeUndefined();
    expect(channel.picks!["bunny"]!["none"]).toEqual([]);
    expect(channelRefs(channel).map(({ ref }) => ref.morphs)).toEqual([["talk"], ["talk_gritted"]]);
  });

  test("a morph ambiguous in different sets on different looks is still reported once", () => {
    const morphs = [
      speech("talk", "open"),
      speech("closed_talk", "open", '  unless = "mouth.teeth"\n'),
      speech("teeth_talk", "open", '  when = "mouth.teeth"\n'),
      `define filteredimage.bunny_teeth {\n  image = image.bunny\n  attributes = { "mouth.teeth" }\n}\n`,
    ].join("\n");
    const found = about(story(morphs, "  [[bunny]]\n  [[bunny_teeth]]"), COMPETING);
    expect(found.map((d) => d.text).sort()).toEqual(["closed_talk", "talk", "teeth_talk"]);
    expect(found.find((d) => d.text === "talk")!.message).toEqual(reported("competing-speech-morphs-on-images", { images_more: 1 }));
  });

  test("the same art in two images lists a reference for each, so each artwork gets its bake diagnostics", () => {
    const program = compile(story(TALK, "  [[bunny]]\n  [[rabbit]]"), { bunny: FACE, rabbit: FACE });
    const refs = channelRefs(program.morphs);
    expect(refs.map(({ variant }) => variant).sort()).toEqual(["bunny", "rabbit"]);
  });

  test("two morphs marked `default = true` on one look are the ambiguous case too", () => {
    const text = story(`${speech("talk", "open", "  default = true\n")}\n${speech("talk_gritted", "teeth", "  default = true\n")}`, "  [[bunny]]");
    const found = about(text, COMPETING);
    expect(found).toHaveLength(2);
    expect(found[0]!.message).toEqual(reported("competing-default-speech-morphs", { morphs: "`talk` and `talk_gritted`", morphs_marked: "`talk` and `talk_gritted`" }));
  });

  test("a speech morph's override is not warned, whichever morph the clause chooses (I-2442)", () => {
    const text = story(`${TALK}\n${GRITTED}`, "  [[bunny:mouth.teeth]]\n  [[bunny:mouth.teeth morph none]]\n  [[bunny:mouth.teeth morph talk]]");
    expect(about(text, ["hidden-look-option"])).toEqual([]);
  });
});
