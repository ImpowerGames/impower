import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { programDefinesOf } from "../harness/compileProgram";
import { convertDefine, readRuntimeDefine } from "@impower/sparkdown/src/compiler/context";
import type { Define } from "@impower/sparkdown/src/vm";

const URI = "file:///main.sd";

function compileStory(source: string): readonly Define[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as never);
  const result = compiler.compile({ textDocument: { uri: URI } });
  return programDefinesOf(result.program);
}

describe("same-TYPE builtin override with a choice in the story", () => {
  const SOURCE = `override channel.ambient {
  loop = true
}


scene start
  Hello.
  choose
    + [Go]
      Went.
  then
    Done.
end
`;

  test("the story still compiles and the authored override wins", () => {
    const struct: any = readRuntimeDefine(compileStory(SOURCE), "ambient", "channel", undefined);
    expect(struct.loop).toBe(true);
    expect(struct.mixer).toBe("sound");
    expect(struct.play_behavior).toBe("stack");
  });
});

describe("as-parent resolution for a dual-defined type name", () => {
  const SOURCE = `define typewriter.narrator {
  letter_pause = 0.05
}


scene start
  Hello.
end
`;

  test("an authored `as typewriter` chains through the ROOT type", () => {
    const story = compileStory(SOURCE);
    const narrator = story.find((define) => define.name === "narrator");
    expect(narrator?.type).toBe("typewriter");
    const root = story.filter((define) => define.name === "typewriter" && define.type === null);
    expect(root).toHaveLength(1);
    expect(narrator!.levels[1]).toEqual(root[0]!.levels[0]);
  });

  test("the root carries its own pacing at its one level, with no synth above it", () => {
    const root = compileStory(SOURCE).find((define) => define.name === "typewriter" && define.type === null)!;
    expect(root.levels).toHaveLength(1);
    expect(root.levels[0]).toMatchObject({
      letter_pause: 0,
      phrase_pause_scale: 5,
      em_dash_pause_scale: 16,
      min_syllable_length: 3,
    });
    expect(root.levels[0]).not.toHaveProperty("shape");
  });

  test("the chain carries the typewriter pacing and no synth voice fields", () => {
    const story = compileStory(SOURCE);
    const struct: any = convertDefine(story.find((define) => define.name === "narrator")!);
    expect(struct.letter_pause).toBe(0.05);
    expect(struct.phrase_pause_scale).toBe(5);
    expect(struct.em_dash_pause_scale).toBe(16);
    expect(struct.shape).toBeUndefined();
    expect(struct.envelope).toBeUndefined();
  });
});

describe("a type and a synth of the same name", () => {
  const TYPE = `define gadget {
  size = 3
}
`;
  const MEMBER = `define gadget.one {
  own = 1
}
`;
  const VOICE = `define synth.gadget {
  volume = 0.2
}
`;
  const SCENE = `
scene start
  Hello.
end
`;

  test.each([
    ["type, member, synth", [TYPE, MEMBER, VOICE]],
    ["synth, type, member", [VOICE, TYPE, MEMBER]],
    ["synth, member, type", [VOICE, MEMBER, TYPE]],
    ["member, synth, type", [MEMBER, VOICE, TYPE]],
  ])("the member inherits from the type when they are written %s", (_order, parts) => {
    const story = compileStory([...parts, SCENE].join("\n"));
    const one: any = readRuntimeDefine(story, "one", "gadget", undefined);
    expect(one).toMatchObject({ own: 1, size: 3 });
    expect(one).not.toHaveProperty("volume");
    const voice: any = readRuntimeDefine(story, "gadget", "synth", undefined);
    expect(voice).toMatchObject({ volume: 0.2 });
    expect(voice).not.toHaveProperty("size");
  });

  test("two members whose kinds and names join to the same text are both defined", () => {
    const story = compileStory(`define a {
}

define a_b {
}

define a_b.c {
  x = 1
}

define a.b_c {
  y = 2
}
${SCENE}`);
    expect(readRuntimeDefine(story, "c", "a_b", undefined)).toMatchObject({ x: 1 });
    expect(readRuntimeDefine(story, "b_c", "a", undefined)).toMatchObject({ y: 2 });
  });
});

describe("override back-fill for a dual-defined builtin instance", () => {
  const SOURCE = `override channel.typewriter {
  loop = true
}


scene start
  Hello.
end
`;

  test("a partial override keeps the builtin instance's other fields", () => {
    const struct: any = readRuntimeDefine(compileStory(SOURCE), "typewriter", "channel", undefined);
    expect(struct.loop).toBe(true);
    expect(struct.mixer).toBe("sound");
    expect(struct.play_behavior).toBe("replace");
  });
});
