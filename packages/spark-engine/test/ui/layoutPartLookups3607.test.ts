import { imageHolders, parseStyleSubject } from "@impower/sparkdown/src/compiler/syntax";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { describe, expect, test } from "vitest";
import { savedShowingNames } from "../../src/game/modules/ui/utils/styleSubjects";
import { fades, letters, looks, marked, openStage, play, settle } from "./harness/swapStage";
import { compileUI, flattenMessages } from "./harness/uiTestHarness";

const branch = (styles: string) => `store shown = false

${styles}

layout main {
  frame {
    spot #swap=wait {
      if shown then
        badge { text "Badge" }
      else
        plate { text "Plate" }
      end
    }
  }
  caption #clear { text }
}
`;

const caption = { text: { caption: letters("Out.") } };

const swap = async (styles: string) => {
  const h = await openStage(branch(styles));
  await play(h, caption);
  await settle(h);
  h.reset();
  setGlobal(h.game.vm, "shown", true);
  await play(h, caption);
  return {
    waits: marked(h.messages).some(([, state]) => state === "waiting"),
    hides: looks(h.messages).filter(([, presence]) => presence === "hide").length,
  };
};

describe("an element that leaves a `#swap=wait` holder (#3607)", () => {
  test("is waited for when a style around it writes its hide motion", async () => {
    expect(await swap(fades("plate"))).toEqual({ waits: true, hides: 1 });
    expect(
      await swap(`define style.frame {
  (>> plate) { (@hide) { opacity = 0, transition = "opacity 0.3s" } }
}`),
    ).toEqual({ waits: true, hides: 1 });
  });

  test("is not waited for when only the element around it has a hide motion", async () => {
    expect(await swap(fades("frame"))).toEqual({ waits: false, hides: 0 });
    expect(
      await swap(`define style.frame {
  transition = "opacity 0.3s"
  (>> plate) { (@hide) { opacity = 0 } }
}`),
    ).toEqual({ waits: false, hides: 0 });
  });
});

const PICTURES = `define image.usual {
  src = "https://example.com/usual.png"
}

define image.special {
  src = "https://example.com/special.png"
}
`;

describe("a picture written for a part inside a layout's style (#3607)", () => {
  test("does not replace one that a line named for the part before the layout opened", async () => {
    const h = await openStage(`${PICTURES}
define style.tile {
  (>> photo) { image = "usual" }
}

layout main {
  caption #clear { text }
}

layout tile {
  photo { image }
}
`);
    await play(h, { ...caption, image: { photo: [{ control: "show", assets: ["special"] }] } });
    await settle(h);
    await h.game.module.ui.openLayout("tile", undefined, true);
    await settle(h);
    const ui = h.game.module.ui as any;
    const [photo] = ui.findElements("photo");
    expect(ui.parts.stateStore.state.styleImage?.[photo.id]).toMatchObject({ held: true, shows: [{ control: "show", assets: ["special"] }] });
  });

  test("counts as showing while the game runs ahead without a screen", () => {
    const { program } = compileUI(`${PICTURES}
replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
    continuemark { image }
  }
}

override style.textbox {
  (>> continuemark) { image = "usual" }
}

scene start
  Hello.
end
`);
    const subjects = Object.entries(program.styleImages ?? {}).flatMap(([key, list]) =>
      [list].flat().map((conditions) => ({ subject: parseStyleSubject(key), conditions })),
    );
    const names = savedShowingNames({ layout: [{ path: ["textbox", "action"] }] } as never, subjects as never, imageHolders(program));
    expect([...names]).toEqual(expect.arrayContaining(["textbox", "frame", "continuemark"]));
  });
});

describe("a write to an element that shares its layout's name (#3607)", () => {
  test.each(["photo", "photo#0"])("names the element for the page when a line sends a picture to `%s`", async (target) => {
    const h = await openStage(`${PICTURES}
replace layout textbox {
  content #kind=action #clear { text }
}

layout main {
  caption #clear { text }
}

layout photo {
  photo_part { image }
}
`);
    const ui = h.game.module.ui as any;
    h.game.context.system.composeBeats = false;
    await ui.openLayout("photo", undefined, true);
    await settle(h);
    h.reset();
    await play(h, { ...caption, image: { [target]: [{ control: "show", assets: ["special"] }] } });
    await settle(h);
    const written = ui.findElements("photo").filter((el: any) => el.parent.name === "photo").map((el: any) => el.id);
    const writes = flattenMessages(h.messages).filter((m) => m.method === "ui/write-image" && m.params.target === target);
    expect(written).toHaveLength(1);
    expect(writes.map((m) => m.params.elements)).toEqual([written]);
  });
});
