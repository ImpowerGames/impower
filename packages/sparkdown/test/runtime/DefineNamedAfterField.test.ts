import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const textsOf = (source: string, context: RecordingContext) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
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
});
