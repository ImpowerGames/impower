import { describe, expect, test } from "vitest";
import { compileUI, createHarness, type UIHarness } from "./harness/uiTestHarness";

const LAYOUT = `layout main {
  stage {
    backdrop #clear {
      image
    }
    portrait #clear {
      mask.shadow_1
      image
    }
  }
  textbox {
    speakerinfo {
      speakername #clear {
        text
      }
      speakerparen #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      stroke
      text
    }
    continuemark
  }
}
`;

describe.each(["system", "dark"])("reactive mount (Phase 3 I1), ui.color_scheme %s (#2062)", (colorScheme) => {
  const THEMED = `define config.ui {\n  color_scheme = "${colorScheme}"\n}\n\n${LAYOUT}`;
  test("the builtin `loading` layout is mounted from the prelude AST", async () => {
    const reactiveH = createHarness(THEMED, 0, { reactive: true });
    await reactiveH.ready;
    const created = reactiveH
      .snapshotFiltered("ui/create")
      .map((m: any) => m.params?.name);
    expect(created).toContain("loading");
    expect(created).toContain("loadingbar");
    expect(created).toContain("loadingfill");
    expect(created).toContain("main");
    expect(created).toContain("mask shadow_1");
  });
});

describe("a program with no layout trees", () => {
  const layoutRoots = (h: UIHarness) =>
    h
      .snapshotFiltered("ui/create")
      .filter((m: any) => m.params?.attributes?.["data-layout-root"])
      .map((m: any) => m.params.name);

  test("connects and creates no layout element", async () => {
    const withTrees = createHarness(LAYOUT);
    await withTrees.ready;
    expect(layoutRoots(withTrees)).toContain("main");

    const { program } = compileUI(LAYOUT);
    const withoutTrees = createHarness(LAYOUT, 0, {
      beforeConnect: (game) => game.updateProgram({ ...program, sparkle: undefined }),
    });
    await withoutTrees.ready;
    expect(withoutTrees.game.program?.sparkle).toBeUndefined();
    expect(withoutTrees.snapshotFiltered("ui/create")).not.toEqual([]);
    expect(layoutRoots(withoutTrees)).toEqual([]);
  });
});
