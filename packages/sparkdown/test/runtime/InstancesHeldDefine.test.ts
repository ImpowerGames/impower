import { describe, expect, test } from "vitest";
import { REFUSED_VALUE } from "../compiler/valueRefusals";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

const textsOf = (defines: string, lines: string, context: RecordingContext, refusals: readonly string[] = []) => {
  const { story, errorMessages } = makeRuntimeStoryFromSource(
    `${defines}
function names(t)
  local out = {}
  for name in instances(t) do
    table.insert(out, name)
  end
  return table.concat(out, ",")
end

function levels(t)
  local out = {}
  for i, v in iinstances(t) do
    table.insert(out, i .. "=" .. v.level)
  end
  return table.concat(out, ",")
end

scene start
${lines}
end
`,
    context,
  );
  const errors = [...errorMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual(refusals);
  return texts;
};

const PALETTE = `define palette {
  level = 90
}

define palette.red {
  level = 91
}

function picked()
  return palette.red
end
`;

describe("the instances of a type whose fields hold a define", () => {
  test("leave out a define of another type held under its own name", (context) => {
    expect(
      textsOf(
        `${PALETTE}
define foe {
  level = 0
  store red = picked()
}

define foe.goblin {
  level = 1
}
`,
        "  [{names(foe)}] [{levels(foe)}] [{names(palette)}] {foe.red.level}",
        context,
        [REFUSED_VALUE],
      ),
    ).toEqual(["[goblin] [1=1] [red] 91"]);
  });

  test("list a define of the type once when another field holds it too", (context) => {
    expect(
      textsOf(
        `define foe {
  level = 0
  store boss = 0
}

define foe.goblin {
  level = 1
}

define foe.troll {
  level = 2
}
`,
        "  & foe.boss = foe.troll\n  [{names(foe)}] [{levels(foe)}] {foe.boss.level}",
        context,
      ),
    ).toEqual(["[goblin,troll] [1=1,2=2] 2"]);
  });

  test("list the type's own define when a field of its name holds another type's define", (context) => {
    expect(
      textsOf(
        `${PALETTE}
define foe {
  level = 0
  store red = picked()
}

define foe.goblin {
  level = 1
}

define foe.red {
  level = 2
}
`,
        "  [{names(foe)}] {foe.red.level}",
        context,
        [REFUSED_VALUE],
      ),
    ).toEqual(["[red,goblin] 2"]);
  });

  test("keep every level of the type and leave out a define one of the instances holds", (context) => {
    expect(
      textsOf(
        `${PALETTE}
define foe {
  level = 0
  store red = 0
}

define foe.goblin {
  level = 1
}

define foe.elite as goblin {
  level = 2
}

define foe.champion as elite {
  level = 3
}
`,
        `  & foe.goblin.red = palette.red
  [{names(foe)}] [{levels(foe)}]
  [{names(foe.goblin)}] [{levels(foe.goblin)}]
  [{names(foe.elite)}] [{names(foe.champion)}] {foe.goblin.red.level}`,
        context,
      ),
    ).toEqual([
      "[goblin,elite,champion] [1=1,2=2,3=3]",
      "[elite,champion] [1=2,2=3]",
      "[champion] [] 91",
    ]);
  });
});
