import { describe, expect, test } from "vitest";
import { createHarness, type UIHarness } from "./harness/uiTestHarness";
import { globalOf, setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";

const evalGlobal = (h: UIHarness, name: string): unknown =>
  globalOf(h.game.vm, name);

const created = (h: UIHarness, type: string): any[] =>
  h.snapshotFiltered("ui/create").filter((m: any) => m.params?.type === type);

describe("interactive widgets", () => {
  test("link is clickable (content + @click)", async () => {
    const h = createHarness(
      `store n = 0
function bump()
  n = n + 1
end
layout form {
  link "Continue" @click=bump
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const id = h.observedElementIds()[0];
    expect(id).toBeTruthy();
    h.emitEvent("click", id!, {});
    expect(evalGlobal(h, "n")).toBe(1);
  });

  test("dropdown renders a <select> with <option> children", async () => {
    const h = createHarness(
      `store difficulty = "normal"
layout form {
  dropdown #value={difficulty} @change={ difficulty = event.value } {
    option "Easy" #value="easy"
    option "Normal" #value="normal"
    option "Hard" #value="hard"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    expect(created(h, "select")).toHaveLength(1);
    expect(created(h, "option")).toHaveLength(3);
  });

  test("dropdown selects the bound value after its options exist", async () => {
    const h = createHarness(
      `store difficulty = "hard"
layout form {
  dropdown #value={difficulty} {
    option "Easy" #value="easy"
    option "Hard" #value="hard"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const update = h
      .snapshotFiltered("ui/update")
      .find(
        (m: any) => m.params?.attributes && "value" in m.params.attributes,
      ) as any;
    expect(update?.params?.attributes?.value).toBe("hard");
  });

  test("dropdown writes the chosen value back on @change", async () => {
    const h = createHarness(
      `store difficulty = "normal"
layout form {
  dropdown #value={difficulty} @change={ difficulty = event.value } {
    option "Easy" #value="easy"
    option "Hard" #value="hard"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const selectId = h.observedElementIds()[0];
    expect(selectId).toBeTruthy();
    h.emitEvent("change", selectId!, { value: "easy" });
    expect(evalGlobal(h, "difficulty")).toBe("easy");
  });

  test("an option's value defaults to its label text", async () => {
    const h = createHarness(
      `store choice = "Banana"
layout form {
  dropdown #value={choice} {
    option "Apple"
    option "Banana"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const optionCreates = created(h, "option");
    const values = optionCreates.map((m) => m.params?.attributes?.value);
    expect(values).toEqual(["Apple", "Banana"]);
  });

  test("a label-defaulted option value tracks a reactive label (no desync)", async () => {
    const h = createHarness(
      `store label = "Apple"
store choice = "Apple"
layout form {
  dropdown #value={choice} {
    option "{label}"
    option "Banana"
  }
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    h.reset();
    setGlobal(h.game.vm, "label", "Cherry");
    (h.game.module.ui as any).refreshLayouts();
    const valueUpdate = h
      .snapshotFiltered("ui/update")
      .find(
        (m: any) => m.params?.attributes?.value === "Cherry",
      );
    expect(valueUpdate).toBeTruthy();
  });

  test("an interpolated `\"…{expr}…\"` prop renders + reacts", async () => {
    const h = createHarness(
      `store who = "World"
function rename()
  who = "Friend"
end
layout form {
  input #placeholder="Hi {who}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const input = created(h, "input")[0];
    expect(input?.params?.attributes?.placeholder).toBe("Hi World");

    h.reset();
    callInStory(h.game, "rename");
    (h.game.module.ui as any).refreshLayouts();
    const update = h
      .snapshotFiltered("ui/update")
      .find((m: any) => m.params?.attributes?.placeholder === "Hi Friend");
    expect(update).toBeTruthy();
  });

  test("slider exposes an engine-computed --_fill-percentage", async () => {
    const h = createHarness(
      `store volume = 25
layout form {
  slider #value={volume} #min=0 #max=100
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const fill = h
      .snapshotFiltered("ui/update")
      .find(
        (m: any) => m.params?.style && "--_fill-percentage" in m.params.style,
      ) as any;
    expect(fill?.params?.style?.["--_fill-percentage"]).toBe("25%");
  });

  test("slider --_fill-percentage follows the value reactively", async () => {
    const h = createHarness(
      `store volume = 25
layout form {
  slider #value={volume} #min=0 #max=100
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    h.reset();
    setGlobal(h.game.vm, "volume", 75);
    (h.game.module.ui as any).refreshLayouts();
    const fill = h
      .snapshotFiltered("ui/update")
      .find(
        (m: any) => m.params?.style && "--_fill-percentage" in m.params.style,
      ) as any;
    expect(fill?.params?.style?.["--_fill-percentage"]).toBe("75%");
  });
});
