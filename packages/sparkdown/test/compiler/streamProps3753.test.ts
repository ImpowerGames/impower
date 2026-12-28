import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { templatesReadScope, layoutStreams } from "../../src/compiler/syntax/layoutStreams";
import {
  STREAM_PROP_NAMES,
  liveStreamProps,
  readStreamProp,
  streamSettingOf,
  type StreamPropName,
} from "../../src/compiler/syntax/streamProps";
import { ENGINE_PROPS } from "../../src/compiler/syntax/styleConstants";
import { guideExamples } from "./guideExamples";
import { streamPropsOf } from "./streamPropsOf";

const URI = "file:///main.sd";

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const written = (source: string, range: { start: any; end: any }): string =>
  source.split("\n")[range.start.line]!.slice(range.start.character, range.end.character);

function reports(source: string): string[] {
  return (compile(source).diagnostics?.[URI] ?? []).map((d) => {
    const message = typeof d.message === "string" ? d.message : d.message.value;
    return `${d.severity} ${written(source, d.range)} | ${message}`;
  });
}

const warnings = (source: string): string[] =>
  reports(source).filter((line) => /`?#(advance|pause|replace|carry|stack)/.test(line));

const layout = (props: string) => `layout phone {
  stream.thread ${props} {
    template.dialogue.bubble { text }
  }
}
`;

const VALUES: Record<StreamPropName, string> = {
  advance:
    "`#advance` should be `click`, where each line waits for a click, or `auto`, where each line follows the one before it\n> e.g. `#advance=auto`",
  pause:
    "`#pause` should be a time, how long after a line finishes typing the next one starts\n> e.g. `#pause=0.6s`, `#pause=600ms`",
  replace:
    "`#replace` should be `run`, where each new run replaces the entries of the runs before it; without `#replace` the stream adds to what it holds\n> e.g. `#replace=run`",
  carry:
    "`#carry` should be a count, how many of the newest entries stay through a replace and through `[[clear NAME]]`\n> e.g. `#carry=1`",
  stack:
    "`#stack` should be `top`, where lines fill the stream from its top, or `bottom`, where each line arrives at the bottom and the entries before it move up\n> e.g. `#stack=bottom`",
};

const NAMES: StreamPropName[] = ["advance", "pause", "replace", "carry", "stack"];

describe("the settings a `stream` element takes as props (I-3753)", () => {
  test("each prop is lowered on the stream node with its written value", () => {
    const source = layout("#advance=auto #pause=0.6s #replace=run #carry=1 #stack=bottom");
    expect(warnings(source)).toEqual([]);
    const [stream] = layoutStreams(compile(source).sparkle, "phone");
    expect(Object.fromEntries(Object.entries(stream!.props).map(([name, prop]) => [name, { ...prop }]))).toEqual({
      advance: { kind: "literal", value: "auto" },
      pause: { kind: "literal", value: "0.6s" },
      replace: { kind: "literal", value: "run" },
      carry: { kind: "literal", value: 1 },
      stack: { kind: "literal", value: "bottom" },
    });
  });

  test("the engine renders none of the five as an attribute", () => {
    expect([...STREAM_PROP_NAMES].sort()).toEqual([...NAMES].sort());
    expect(NAMES.filter((name) => !ENGINE_PROPS.has(name))).toEqual([]);
  });

  test.each([
    "#advance=click",
    "#advance=auto",
    '#advance="auto"',
    "#pause=0.6s",
    "#pause=600ms",
    "#pause=.5s",
    "#pause=2.5s",
    '#pause="0.6s"',
    '#pause="1"',
    "#pause=1",
    "#pause=0",
    "#replace=run",
    "#carry=0",
    "#carry=12",
    "#stack=top",
    "#stack=bottom",
  ])("`%s` gets no warning", (prop) => {
    expect(warnings(layout(prop))).toEqual([]);
  });

  test.each([
    ["advance", "#advance=fast"],
    ["advance", "#advance"],
    ["advance", "#advance=true"],
    ["pause", "#pause=soon"],
    ["pause", "#pause"],
    ["pause", "#pause=-1s"],
    ["pause", "#pause=-1"],
    ["pause", '#pause=""'],
    ["pause", '#pause="1.s"'],
    ["replace", "#replace=never"],
    ["replace", "#replace"],
    ["replace", '#replace=""'],
    ["carry", "#carry=some"],
    ["carry", "#carry"],
    ["carry", "#carry=1.5"],
    ["carry", "#carry=-1"],
    ["carry", '#carry="1"'],
    ["stack", "#stack=up"],
    ["stack", "#stack=Bottom"],
    ["stack", "#stack"],
  ] as const)("a wrong or missing value of `#%s` gets the warning that lists its values: `%s`", (name, prop) => {
    expect(warnings(layout(prop))).toEqual([`2 ${prop} | ${VALUES[name]}`]);
  });

  test.each(NAMES)("`#%s=` with nothing after the `=` gets the warning that lists its values", (name) => {
    const heads = [
      `stream #${name}=`,
      `stream #${name}= `,
      `stream #${name} =`,
      `stream #${name}=; strip { text }`,
      `stream { template.dialogue { text } }; stream #${name}=`,
      `stream #gap=4 #${name}=`,
      `thread { stream #${name}= }`,
    ];
    for (const head of heads) {
      const found = warnings(`layout phone {\n  ${head}\n}\n`);
      expect(found, head).toHaveLength(1);
      expect(found[0], head).toContain(`| ${VALUES[name]}`);
    }
    expect(warnings(`layout phone {\n  thread #${name}=\n}\n`)).toEqual([
      `2 #${name}= | \`#${name}\` only applies to a \`stream\`.`,
    ]);
  });

  test("each prop on an element that is not a stream gets the warning that names the stream", () => {
    const props = "#advance=auto #pause=0.6s #replace=run #carry=1 #stack=bottom";
    const placement = [
      "2 #advance=auto | `#advance` only applies to a `stream`.",
      "2 #pause=0.6s | `#pause` only applies to a `stream`.",
      "2 #replace=run | `#replace` only applies to a `stream`.",
      "2 #carry=1 | `#carry` only applies to a `stream`.",
      "2 #stack=bottom | `#stack` only applies to a `stream`.",
    ];
    const places: Record<string, string> = {
      "a plain element": `layout phone {\n  thread ${props} {\n    dialogue { text }\n  }\n}\n`,
      "a cast": `layout phone {\n  cast ${props} {\n    template.actor { portrait { image } }\n  }\n}\n`,
      "a stream's template": `layout phone {\n  stream {\n    template.dialogue ${props} { text }\n  }\n}\n`,
      "a cast's template": `layout phone {\n  cast {\n    template.actor ${props} { portrait { image } }\n  }\n}\n`,
      "an element inside a template": `layout phone {\n  stream {\n    template.dialogue {\n      line ${props} { text }\n    }\n  }\n}\n`,
      "a textstream": `layout phone {\n  textstream ${props} { text }\n}\n`,
      "an element in an `if`": `store open = true\nlayout phone {\n  if open then\n    thread ${props} { text }\n  end\n}\n`,
      "a component's element": `component thread() {\n  panel ${props} {\n    slot\n  }\n}\n`,
      "an outer layout's element": `layout shell {\n  frame ${props} {\n    slot { page }\n  }\n}\nlayout page {\n  text "Page"\n}\n`,
    };
    for (const [place, source] of Object.entries(places)) {
      expect(warnings(source).sort(), place).toEqual([...placement].sort());
    }
  });

  test("a wrong value away from a stream gets the placement warning alone", () => {
    expect(warnings("layout phone {\n  thread #advance=fast #pause { text }\n}\n")).toEqual([
      "2 #advance=fast | `#advance` only applies to a `stream`.",
      "2 #pause | `#pause` only applies to a `stream`.",
    ]);
  });

  test.each(["{setting}", '"{setting}"'])("a live value %s gets the placement warning away from a stream, and none on one", (value) => {
    const live = NAMES.map((name) => `#${name}=${value}`).join(" ");
    expect(warnings(`store setting = "auto"\n${layout(live)}`)).toEqual([]);
    expect(warnings(`store setting = "auto"\nlayout phone {\n  thread ${live} { text }\n}\n`)).toEqual(
      NAMES.map((name) => `2 #${name}=${value} | \`#${name}\` only applies to a \`stream\`.`),
    );
  });
});

describe("`stream` is not a define kind (I-3758)", () => {
  const PHONE = layout("#pause=600ms #carry=1");
  const SCENE = "\nscene start\n  [[open phone]]\n  Hello.\nend\n";

  test("`define stream.phone` gets what any unknown kind gets and no other message, and the layout's stream keeps its own props", () => {
    const source = `${PHONE}\ndefine stream.phone { advance = "auto" }\n${SCENE}`;
    const unknown = source.replace("define stream.", "define ledger.");
    expect(reports(source)).toEqual(reports(unknown).map((line) => line.replaceAll("ledger", "stream")));
    expect(reports(source).filter((line) => line.startsWith("1 "))).toEqual([
      "1 stream | `stream` is not a builtin kind or a type declared with `define stream { … }`.",
    ]);
    expect(streamPropsOf(compile(source), "phone")).toEqual({ pause: "600ms", carry: 1 });
    expect(compile(`${PHONE}${SCENE}`).context?.["stream"]).toBeUndefined();
  });
});

describe("the guide's streams and the attributes the engine sets", () => {
  const guideExample = (holds: (code: string) => boolean) => {
    const examples = guideExamples("Streams.md")
      .map((example) => example.code)
      .filter(holds);
    expect(examples).toHaveLength(1);
    return examples[0]!;
  };
  const besidesSpeakers = (source: string) =>
    reports(source).filter((line) => !line.includes("| Cannot find character named"));

  test("the guide's replacing example compiles, with only its undeclared speakers reported (I-2745)", () => {
    const code = guideExample((text) => text.includes("#carry=1") && !text.includes("#swap=wait"));
    expect(besidesSpeakers(code)).toEqual([]);
    expect(streamPropsOf(compile(code), "phone")).toEqual({ advance: "auto", pause: "0.6s", replace: "run", carry: 1 });
  });

  test("the guide's example of a page that waits compiles with nothing reported (I-3803)", () => {
    const code = guideExample((text) => text.includes("#carry=1") && text.includes("#swap=wait"));
    const source = `${code}\nscene start\n  [[open phone]]\nend\n`;
    expect(reports(source)).toEqual([]);
    expect(streamPropsOf(compile(source), "phone")).toEqual({ advance: "auto", pause: "0.6s", replace: "run", carry: 1, swap: "wait" });
  });

  test("the guide's stacking example compiles, with only its undeclared speakers reported (I-3167)", () => {
    const code = guideExample((text) => text.includes("#stack=bottom") && !text.includes("#add=after"));
    expect(besidesSpeakers(code)).toEqual([]);
    expect(streamPropsOf(compile(code), "phone")).toEqual({ advance: "auto", pause: "0.6s", stack: "bottom" });
  });

  test("the guide's example of live values compiles, with only its undeclared speakers reported (I-3760)", () => {
    const code = guideExample((text) => text.includes("#advance={"));
    expect(besidesSpeakers(code)).toEqual([]);
    const { sparkle } = compile(code);
    expect(liveStreamProps(layoutStreams(sparkle, "phone")[0]!).sort()).toEqual(["advance", "pause"]);
  });

  test("the attributes the engine sets for stacking are not author props, and ordinary data attributes of similar names still are (I-3167)", () => {
    const withProp = (name: string) =>
      layout("").replace("dialogue.bubble {", `dialogue.bubble #${name}=cards {`);
    const unrecognized = (name: string) =>
      reports(withProp(name)).filter((line) => line.includes(`| Unrecognized prop \`#${name}\``));
    for (const name of ["data_stream", "data_stream_stack", "data_stream_reserved"]) {
      expect(unrecognized(name), name).toHaveLength(1);
    }
    for (const name of ["data_stack", "data_reserved"]) {
      expect(unrecognized(name), name).toEqual([]);
    }
  });
});

describe("a layout whose stream has a live prop is read in its scope before its first line (I-3760)", () => {
  test.each(NAMES)("`#%s`", (name) => {
    const readsScope = (value: string) =>
      templatesReadScope(compile(`store setting = "auto"\n${layout(`#${name}=${value}`)}`).sparkle, "phone");
    expect(readsScope("{setting}")).toBe(true);
    expect(readsScope("1")).toBe(false);
  });
});

describe("the one reader of a stream prop's value (I-3753)", () => {
  test.each([
    ["advance", "auto", "auto"],
    ["pause", "0.6s", 0.6],
    ["pause", "600ms", 0.6],
    ["pause", ".5s", 0.5],
    ["pause", "2", 2],
    ["pause", 0, 0],
    ["replace", "run", "run"],
    ["carry", 0, 0],
    ["carry", 3, 3],
    ["stack", "bottom", "bottom"],
  ] as const)("`%s` reads `%s` as the setting %s", (name, value, setting) => {
    expect(readStreamProp(name, value)).toEqual({ valid: true, setting });
    expect(streamSettingOf(name, value)).toBe(setting);
  });

  test.each([
    ["advance", "fast", "click"],
    ["advance", true, "click"],
    ["advance", undefined, "click"],
    ["pause", "soon", 0.4],
    ["pause", "in 2s", 0.4],
    ["pause", "-1s", 0.4],
    ["pause", -1, 0.4],
    ["pause", "", 0.4],
    ["pause", Infinity, 0.4],
    ["pause", undefined, 0.4],
    ["replace", "never", undefined],
    ["replace", undefined, undefined],
    ["carry", -1, 0],
    ["carry", 1.5, 0],
    ["carry", "1", 0],
    ["carry", undefined, 0],
    ["stack", "up", "top"],
    ["stack", undefined, "top"],
  ] as const)("`%s` does not take `%s`, and its built-in value is %s", (name, value, builtIn) => {
    expect(readStreamProp(name, value)).toEqual({ valid: false });
    expect(streamSettingOf(name, value)).toBe(builtIn);
  });
});
