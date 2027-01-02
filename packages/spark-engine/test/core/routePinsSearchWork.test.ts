import { describe, expect, test } from "vitest";
import { planned, planners, scene } from "./routePinPlans";

describe.each(planners)("%s", (_, budget) => {
  test("follows a pin in a scene with thousands of ways through it", () => {
    const menus = 12;
    const flags = Array.from({ length: menus }, (_, index) => index);
    const lines = [
      ...flags.map((index) => `store flag${index} = false`),
      ...scene(
        ...flags.flatMap((index) => [
          "  choose",
          `    + [A${index}.]`,
          `      & flag${index} = true`,
          `    + [B${index}.]`,
          "  end",
        ]),
        "  Target.",
      ),
    ];
    expect(planned(lines, "Target.", ["[B3.]"], budget).route).toEqual(
      flags.map((index) => (index === 3 ? "pinned B3." : `auto A${index}.`)),
    );
  }, 120_000);

  const PLAIN = (index: number) => [
    "  choose",
    `    + [A${index}.]`,
    `    + [B${index}.]`,
    `    + [C${index}.]`,
    "  end",
  ];
  const GATED = (index: number) => [
    "  choose",
    `    + [A${index}.]`,
    "    if no then",
    `      + [B${index}.]`,
    "    end",
    `    + [C${index}.]`,
    "  end",
  ];
  const MISSED = (index: number) => [
    "  choose",
    `    + [A${index}.]`,
    `    + [Enter${index}.]`,
    "      choose",
    `        + [Stay${index}.]`,
    `        + [B${index}.]`,
    `        + [C${index}.]`,
    "      end",
    "  end",
  ];
  const ONE_OF_TWO = (index: number) => [
    "  choose",
    `    + [Left${index}.]`,
    "      choose",
    `        + [A${index}.]`,
    `        + [B${index}.]`,
    "      end",
    `    + [Right${index}.]`,
    "      choose",
    `        + [Stay${index}.]`,
    `        + [C${index}.]`,
    "      end",
    "  end",
  ];
  const everyMenu = (menus: number) =>
    Array.from({ length: menus }, (_, index) => index);

  test.each([
    ["on every menu", PLAIN, everyMenu, (i: number) => [`pinned B${i}.`]],
    ["on the last menu", PLAIN, (menus: number) => [menus - 1], (i: number) => [`pinned B${i}.`]],
    [
      "on every menu, the first listed in an `if`",
      GATED,
      everyMenu,
      (i: number) => ["forced no", `pinned B${i}.`],
    ],
    [
      "on menus an earlier option leads to",
      MISSED,
      everyMenu,
      (i: number) => [`auto Enter${i}.`, `pinned B${i}.`],
    ],
    [
      "of which a way meets only one",
      ONE_OF_TWO,
      everyMenu,
      (i: number) => [`auto Left${i}.`, `pinned B${i}.`],
    ],
  ] as const)(
    "searches in proportion to the options, not to their combinations, with two pins %s",
    (_, menu, pinnedMenus, taken) => {
      const [four, eight] = [4, 8].map((menus) => {
        const at = pinnedMenus(menus);
        const { route, steps } = planned(
          scene(...everyMenu(menus).flatMap(menu), "  Target."),
          "Target.",
          at.flatMap((index) => [`[B${index}.]`, `[C${index}.]`]),
          budget,
        );
        expect(route).toEqual(
          everyMenu(menus).flatMap((index) =>
            at.includes(index) ? taken(index) : [`auto A${index}.`],
          ),
        );
        return steps;
      });
      expect(eight!).toBeLessThan(four! * 5);
    },
    240_000,
  );

  test("searches in proportion to the pinned options of one menu, each in an `if`", () => {
    const [four, eight] = [4, 8].map((options) => {
      const lines = scene(
        "  choose",
        "    + [Plain.]",
        ...everyMenu(options).flatMap((index) => [
          "    if no then",
          `      + [B${index}.]`,
          "    end",
        ]),
        "  end",
        "  Target.",
      );
      const pins = everyMenu(options).map((index) => `[B${index}.]`);
      const pinned = planned(lines, "Target.", pins, budget);
      expect(pinned.route).toEqual(["forced no", "pinned B0."]);
      return pinned.steps - planned(lines, "Target.", [], budget).steps;
    });
    expect(eight!).toBeLessThan(four! * 5);
  }, 240_000);
});
