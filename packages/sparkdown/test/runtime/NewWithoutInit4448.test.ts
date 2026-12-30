import { describe, expect, test } from "vitest";
import { continueBeats, makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";
import { coded } from "../reportText";

const textOf = (source: string, context: RecordingContext) => {
  const { story, errorMessages, warningMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = [...errorMessages, ...warningMessages];
  story.onError = (message: string) => errors.push(message);
  const texts = continueBeats(story).map(({ text }) => text.trim());
  expect(errors).toEqual([]);
  return texts.join("\n");
};

const ITEM = `define item {
  sharpness = 1
  store uses = 3
  timing {
    duration = 1
    delay = 2
  }
  tags = { "old", "worn" }
}
define item.sword {
  sharpness = 5
}
`;

const scene = (...body: string[]) => `scene start\n${body.map((line) => `  ${line}\n`).join("")}end\n`;

const SHOWN = "Sharp {made.sharpness}, uses {made.uses}.";

describe("new sets the properties it is given when its kind has no init (I-4448)", () => {
  test.for<[string, string[], string]>([
    ["a table in braces", ["& local made = new item { sharpness = 2 }", SHOWN], "Sharp 2, uses 3."],
    ["a table in parentheses", ["& local made = new item({ sharpness = 2 })", SHOWN], "Sharp 2, uses 3."],
    ["a table held by a name", ["& local t = { sharpness = 2, uses = 9 }", "& local made = new item(t)", SHOWN], "Sharp 2, uses 9."],
    ["a table a function returns", ["& local made = new item(_given())", SHOWN], "Sharp 8, uses 3."],
    ["a stored property", ["& local made = new item { uses = 7 }", SHOWN], "Sharp 1, uses 7."],
    ["nothing", ["& local made = new item()", SHOWN], "Sharp 1, uses 3."],
    ["a nil entry", ["& local made = new item { sharpness = nil, uses = nil }", SHOWN], "Sharp 1, uses 3."],
    ["false", ["& local made = new item { sharpness = false }", SHOWN], "Sharp false, uses 3."],
    ["a definition of the kind", ["& local made = new item.sword { uses = 1 }", SHOWN], "Sharp 5, uses 1."],
    ["a definition's own property", ["& local made = new item.sword { sharpness = 2 }", SHOWN], "Sharp 2, uses 3."],
    ["a kind held by a name", ["& local kind = item", "& local made = new kind { sharpness = 2 }", SHOWN], "Sharp 2, uses 3."],
    ["a value that is not a table", ["& local made = new item(5)", SHOWN], "Sharp 1, uses 3."],
    ["story line braces", ["Sharp {(new item { sharpness = 2 }).sharpness}."], "Sharp 2."],
  ])("%s", ([_name, body, shown], context) => {
    expect(textOf(`${ITEM}function _given()\n  return { sharpness = 8 }\nend\n${scene(...body)}`, context)).toBe(shown);
  });

  test("a list it is given replaces the kind's, and a field that a given block writes is read, as with an assignment", (context) => {
    const shown = "{made.timing.duration} {#made.tags} {made.tags[1]}";
    expect(
      textOf(
        ITEM +
          scene(
            '& local made = new item { timing = { duration = 9 }, tags = { "new" } }',
            shown,
            "& made = new item()",
            "& made.timing = { duration = 9 }",
            '& made.tags = { "new" }',
            shown,
          ),
        context,
      ),
    ).toBe("9 1 new\n9 1 new");
  });

  test("a definition or a made object is not a table of properties", (context) => {
    const kinds = `define item.axe {
  sharpness = 4
  store uses = 9
  timing {
    duration = 5
  }
}
define hat {
  sharpness = 8
  brim = 2
}
`;
    const shown = 'Sharp {made.sharpness}, uses {made.uses}, lasts {made.timing.duration}, brim {made.brim or "none"}.';
    const givens = ["& local axe = new item.axe()", "& local made = new item(axe)", shown, "& made = new item(item.axe)", shown, "& made.timing.duration = 0", "Axe {item.axe.timing.duration}.", "& made = new item(hat)", shown, "& made = new item(new hat())", shown];
    const own = "Sharp 1, uses 3, lasts 1, brim none.";
    const after = "Sharp 1, uses 3, lasts 0, brim none.";
    expect(textOf(ITEM + kinds + scene(...givens), context)).toBe([own, own, "Axe 5.", after, after].join("\n"));
  });

  test("a made object keeps its own stored values when another is given to it", (context) => {
    const source = "define character.left {\n  declare store warmth = 4\n  declare store trust = 3\n}\ndefine character.right {\n  declare store trust = 5\n  declare store warmth = 6\n}\nstore a = new character.right(new character.left())\n";
    expect(textOf(source + scene("Values {a.trust} {a.warmth}."), context)).toBe("Values 5 6.");
  });

  test("the table, the kind and another made item stay as they were", (context) => {
    expect(
      textOf(
        ITEM +
          scene(
            "& local t = { sharpness = 2 }",
            "& local made = new item(t)",
            "& local other = new item()",
            "& made.sharpness = 4",
            "& made.uses = 0",
            "{t.sharpness} {t.uses or \"none\"} {made.sharpness} {other.sharpness} {other.uses} {item.sharpness} {item.uses}",
          ),
        context,
      ),
    ).toBe("2 none 4 1 3 1 3");
  });

  test("in a function, a stored value and a definition's function", (context) => {
    expect(
      textOf(
        `${ITEM}store held = new item { sharpness = 6 }
function make(n)
  return new item { sharpness = n }
end
define hero {
  forge = function()
    return new item { sharpness = 8 }
  end
}
${scene("{held.sharpness} {make(3).sharpness} {hero.forge().sharpness}")}`,
        context,
      ),
    ).toBe("6 3 8");
  });

  test("in a definition's value, which the compiler reports but plays", (context) => {
    const { story, errorMessages } = makeRuntimeStoryFromSource(
      `${ITEM}define hero {
  weapon = new item { sharpness = 7 }
}
${scene("{hero.weapon.sharpness} {hero.weapon.uses}")}`,
      context,
    );
    expect(errorMessages).toEqual([coded("unreadable-property-value")]);
    expect(continueBeats(story).map(({ text }) => text.trim())).toEqual(["7 3"]);
  });

  test("a property a parent definition sets", (context) => {
    expect(
      textOf(
        `${ITEM}define item.blade as sword {
  store uses = 4
}
${scene("& local made = new item.blade { sharpness = 2 }", SHOWN)}`,
        context,
      ),
    ).toBe("Sharp 2, uses 4.");
  });
});

describe("a kind with an init takes what new is given as before (I-4448)", () => {
  const WITH_INIT = `define item {
  sharpness = 1
  uses = 3
  init = function(self, given)
    self.uses = given.sharpness
  end
}
define item.blade {
  uses = 5
}
`;

  test("an init gets a made object it is given", (context) => {
    const text = WITH_INIT + scene("& local other = new item { sharpness = 6 }", "& local made = new item(item.blade)", SHOWN, "& made = new item(other)", SHOWN);
    expect(textOf(text, context)).toBe("Sharp 1, uses 1.\nSharp 1, uses 1.");
  });

  test.for(["item", "item.blade"])("%s", (kind, context) => {
    expect(textOf(WITH_INIT + scene(`& local made = new ${kind} { sharpness = 2 }`, SHOWN), context)).toBe("Sharp 1, uses 2.");
  });
});

test("a made item saves and loads the properties it was given (I-4448)", (context) => {
  const { story } = makeRuntimeStoryFromSource(
    `${ITEM}store worn = new item { sharpness = 7, tags = { "new" } }
${scene("Before.", "{worn.sharpness} {worn.uses} {worn.tags[1]}")}`,
    context,
  );
  expect(story.Continue()?.trim()).toBe("Before.");
  const saved = story.state.ToJson();
  story.state.LoadJson(saved);
  expect(story.Continue()?.trim()).toBe("7 3 new");
});

test.for<[string, string[]]>([
  ["given", ['worn = new item { uses = 7, sharpness = 4, tags = { "new" } }']],
  ["assigned", ["worn = new item()", "worn.uses = 7", "worn.sharpness = 4", 'worn.tags = { "new" }']],
])("an item made in a scene saves and loads its store properties, %s (I-4448)", ([, body], context) => {
  const source = `${ITEM}store worn = new item()
${scene(...body.map((line) => `& ${line}`), "Before {worn.sharpness} {worn.uses} {worn.tags[1]}.", "{worn.sharpness} {worn.uses} {worn.tags[1]}")}`;
  const { story } = makeRuntimeStoryFromSource(source, context);
  expect(story.Continue()?.trim()).toBe("Before 4 7 new.");
  const saved = story.state.ToJson();
  const { story: loaded } = makeRuntimeStoryFromSource(source, context);
  loaded.state.LoadJson(saved);
  expect(loaded.Continue()?.trim()).toBe("1 7 old");
});
