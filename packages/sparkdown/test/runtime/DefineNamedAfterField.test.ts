import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const REFUSED_VALUE = "Initial value must be a number, string, boolean, or reference";

const textsOf = (source: string, context: RecordingContext, refusals: readonly string[] = []) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual(refusals);
  return texts;
};

describe("a define named after a field of its type", () => {
  test("is what the type gives under that name, and the type's defines still inherit the field", (context) => {
    expect(
      textsOf(
        `define tone {
  ring = { rate = 4 }
  level = 2
}

define tone.unison {
}

define tone.ring {
  level = 9
}

scene start
  {tone.ring.level} {tone.unison.ring.rate} {tone.unison.level}
  {tone.ring.ring.rate} {type(tone.ring.rate)}
end
`,
        context,
      ),
    ).toEqual(["9 4 2", "4 nil"]);
  });

  test("written before the type leaves a plain field to the type's defines", (context) => {
    expect(
      textsOf(
        `define tone.level {
  mine = 9
}

define tone.unison {
}

define tone {
  level = 2
}

scene start
  {tone.level.mine} {tone.unison.level} {tone.level.level}
end
`,
        context,
      ),
    ).toEqual(["9 2 2"]);
  });

  test("leaves the stored default and the method of that name to the type's defines", (context) => {
    expect(
      textsOf(
        `define foe {
  store hp = 5
  roar()
    return "RAWR"
  end
}

define foe.goblin {
}

define foe.hp {
}

define foe.roar {
}

scene start
  {foe.goblin.hp} {foe.goblin:roar()}
  & foe.goblin.hp = foe.goblin.hp - 1
  & local one = new foe()
  {foe.goblin.hp} {foe.hp.hp} {one.hp}
end
`,
        context,
      ),
    ).toEqual(["5 RAWR", "4 5 5"]);
  });

  test("leaves the initializer to `new`", (context) => {
    expect(
      textsOf(
        `define foe {
  store hp = 1
  init(start)
    self.hp = start
  end
}

define foe.init {
}

scene start
  & local one = new foe(10)
  {one.hp}
end
`,
        context,
      ),
    ).toEqual(["10"]);
  });

  test("leaves the field to `props`, which still skips the method", (context) => {
    expect(
      textsOf(
        `define foe {
  ring = { rate = 4 }
  roar()
    return "RAWR"
  end
}

define foe.goblin {
}

define foe.ring {
}

define foe.roar {
}

function listed()
  local seen = {}
  for k, v in props(foe.goblin) do
    seen[k] = v
  end
  return seen.ring.rate .. " " .. type(seen.roar)
end

scene start
  {listed()}
end
`,
        context,
      ),
    ).toEqual(["4 nil"]);
  });

  test.for(["before", "after"] as const)(
    "keeps its own fields when the type is written %s it",
    (order, context) => {
      const type = `define widget {
  size = { w = 1, h = 2 }
}
`;
      const member = `define widget.size {
  w = 99
}
`;
      expect(
        textsOf(
          `${order === "before" ? type + member : member + type}
scene start
  {widget.size.w} {widget.size.h} {widget.size.size.w}
end
`,
          context,
        ),
      ).toEqual(["99 nil 1"]);
    },
  );

  test("leaves a field that holds another type's define of that name", (context) => {
    expect(
      textsOf(
        `define palette {
  hex = "fff"
}

define palette.red {
  hex = "f00"
  tone = 7
}

define foe {
  store red = picked()
}

function picked()
  return palette.red
end

define foe.goblin {
}

define foe.red {
  hex = "000"
}

define foe.bat {
}

scene start
  {foe.goblin.red.hex} {foe.bat.red.hex} {foe.red.hex} {foe.red.tone}
end
`,
        context,
        [REFUSED_VALUE],
      ),
    ).toEqual(["f00 f00 000 nil"]);
  });
});
