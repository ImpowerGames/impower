import { describe, expect, test } from "vitest";
import { planned, planners, scene } from "./routePinPlans";

const LATER_MENU = [
  "  if not flag then",
  "    choose",
  "      * [Stay.]",
  "        Stayed.",
  "      * [Leave.]",
  "        Left.",
  "    end",
  "  end",
  "  Target.",
];

describe.each(planners)("%s", (_, budget) => {
  const routeOf = (
    lines: readonly string[],
    target: string,
    pins: readonly string[],
    played: readonly string[] = [],
  ) => {
    const { route, fallback } = planned(lines, target, pins, budget, played);
    expect(fallback).toBe(budget === 0);
    return route;
  };

  test.each([
    [
      "the option that closes the pinned menu is listed second",
      ["    * [First.]", "    * [Second.]", "      & flag = true"],
      "auto First.",
    ],
    [
      "the option that closes the pinned menu is listed first",
      ["    * [First.]", "      & flag = true", "    * [Second.]"],
      "auto Second.",
    ],
  ])(
    "takes an earlier option that leads to the pinned menu, where %s",
    (_, options, earlier) => {
      const lines = scene("  choose", ...options, "  end", ...LATER_MENU);
      expect(routeOf(lines, "Target.", ["[Leave.]"])).toEqual([
        earlier,
        "pinned Leave.",
      ]);
    },
    120_000,
  );

  test.each([
    [
      "in a block",
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse."],
    ],
    ["in an `if` on its own line", ["    * if no [Horse.]"], ["pinned if no Horse."]],
  ])(
    "takes the first-listed of two pins the menu can offer, the other ending the scene: %s",
    (_, horse, expected) => {
      const lines = scene(
        "  choose",
        "    * [Goat.]",
        "      done",
        ...horse,
        "    + [Leave.]",
        "  end",
        "  label goal",
        "  After.",
      );
      expect(routeOf(lines, "After.", ["[Goat.]", "[Horse.]"])).toEqual(expected);
    },
    120_000,
  );

  test.each([
    [
      "in a block, after a way round both menus",
      ["  if away then", "    -> goal", "  end"],
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse.", "auto Go."],
    ],
    [
      "in an `if` on its own line, after a way round both menus",
      ["  if away then", "    -> goal", "  end"],
      ["    * if no [Horse.]"],
      ["pinned if no Horse.", "auto Go."],
    ],
    [
      "in a block",
      [],
      ["    if no then", "      * [Horse.]", "    end"],
      ["forced no", "pinned Horse.", "auto Go."],
    ],
  ])(
    "follows a pin although a later menu's pin cannot be followed: %s",
    (_, before, horse, expected) => {
      const lines = scene(
        ...before,
        "  choose",
        "    + [Stay.]",
        ...horse,
        "  end",
        "  choose",
        "    * [Goat.]",
        "      done",
        "    + [Go.]",
        "  end",
        "  label goal",
        "  After.",
      );
      expect(routeOf(lines, "After.", ["[Horse.]", "[Goat.]"])).toEqual(expected);
    },
    120_000,
  );

  test.each([
    ["with a menu of its own", ["      choose", "        + [Step.]", "      end"], ["auto Step."]],
    ["with nothing under it", [], []],
  ])(
    "follows both pins of a menu met twice, the option offered already %s",
    (_, inner, step) => {
      const lines = [
        ...scene("  -> stable ->", "  -> stable ->", "  After."),
        "branch stable",
        "  choose",
        "    if no then",
        "      * [Horse.]",
        "    end",
        "    * [Goat.]",
        ...inner,
        "    + [Leave.]",
        "  end",
        "  ->->",
        "end",
        "",
      ];
      expect(routeOf(lines, "After.", ["[Horse.]", "[Goat.]"])).toEqual([
        "pinned Goat.",
        ...step,
        "forced no",
        "pinned Horse.",
      ]);
    },
    120_000,
  );

  test("takes the first-listed of two pins where the other is a shorter way", () => {
    const lines = scene(
      "  choose",
      "    + [Long.]",
      "      choose",
      "        + [Step.]",
      "      end",
      "    + [Short.]",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Long.]", "[Short.]"])).toEqual([
      "pinned Long.",
      "auto Step.",
    ]);
  }, 120_000);

  test("follows both pins where a way that forces nothing follows only one", () => {
    const lines = scene(
      "  choose",
      "    + [Past.]",
      "    + [Through.]",
      "      choose",
      "        + [Step.]",
      "        if no then",
      "          + [Horse.]",
      "        end",
      "      end",
      "  end",
      "  choose",
      "    + [Stay.]",
      "    + [Goat.]",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "auto Through.",
      "forced no",
      "pinned Horse.",
      "pinned Goat.",
    ]);
  }, 120_000);

  test("does not force the `if` around a pinned menu", () => {
    const lines = scene(
      "  if away then",
      "    choose",
      "      + [Near.]",
      "      + [Far.]",
      "    end",
      "  end",
      "  choose",
      "    + [Stay.]",
      "    if no then",
      "      + [Horse.]",
      "    end",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Far.]", "[Horse.]"])).toEqual([
      "forced no",
      "pinned Horse.",
    ]);
  }, 120_000);

  const AWAY = [
    "  if away then",
    "    choose",
    "      + [Near.]",
    "      + [Far.]",
    "    end",
    "  end",
  ];
  const INNER_MENU = ["  choose", "    + [Stay.]", "    + [Go.]", "  end"];

  test.each([
    ["before the line's own `if`", [...AWAY, "  if no then", "    Target.", "  end"], []],
    ["inside the line's own `if`", ["  if no then", ...AWAY, "    Target.", "  end"], []],
    [
      "before another menu and the line's own `if`",
      [...AWAY, ...INNER_MENU, "  if no then", "    Target.", "  end"],
      ["auto Stay."],
    ],
  ] as const)(
    "does not force the `if` around a pinned menu %s",
    (_, lines, taken) => {
      expect(routeOf(scene(...lines), "Target.", ["[Far.]"])).toEqual([
        ...taken,
        "forced no",
      ]);
    },
    120_000,
  );

  const NEEDS_HORSE = [
    "  choose",
    "    + [Out.]",
    "      done",
    "    if no then",
    "      + [Horse.]",
    "    end",
    "  end",
  ];

  test.each([
    ["before", [...AWAY, ...NEEDS_HORSE]],
    ["after", [...NEEDS_HORSE, ...AWAY]],
  ] as const)(
    "does not force the `if` around a pinned menu %s the pinned option the line needs forced",
    (_, lines) => {
      expect(
        routeOf(scene(...lines, "  Target."), "Target.", ["[Far.]", "[Horse.]"]),
      ).toEqual(["forced no", "pinned Horse."]);
    },
    120_000,
  );

  const twoWays = (...options: readonly string[]) => [
    "store shut = false",
    ...scene(
      "  if no then",
      "    -> hall",
      "  end",
      "  if away then",
      "    choose",
      "      + [Near.]",
      ...options,
      "    end",
      "    if not shut then",
      "      -> hall",
      "    end",
      "  end",
    ),
    "",
    "branch hall",
    "  Target.",
    "end",
  ];

  test("forces the `if` around a pinned menu in place of another one the line needs", () => {
    const lines = twoWays("      + [Far.]");
    expect(routeOf(lines, "Target.", ["[Far.]"])).toEqual([
      "forced away",
      "pinned Far.",
    ]);
  }, 120_000);

  test("forces one more where the option taken in place of another way needs it", () => {
    const lines = twoWays("      + [Far.]", "        & shut = true");
    expect(routeOf(lines, "Target.", ["[Far.]"])).toEqual([
      "forced away",
      "pinned Far.",
      "forced not shut",
    ]);
  }, 120_000);

  const LEAVES_UNLESS = (condition: string) => [
    `          if ${condition} then`,
    "            -> goal",
    "          end",
    "          done",
  ];

  test.each([
    [
      "the only pin",
      ["        + [Stay.]", "          -> goal", "        + [Horse.]", ...LEAVES_UNLESS("no")],
      ["[Horse.]"],
      ["auto Second.", "pinned Horse.", "forced no"],
    ],
    [
      "the first-listed of two",
      [
        "        * [Horse.]",
        ...LEAVES_UNLESS("no"),
        "        * [Goat.]",
        "          -> goal",
        "        + [Leave.]",
        "          -> goal",
      ],
      ["[Horse.]", "[Goat.]"],
      ["auto Second.", "pinned Horse.", "forced no"],
    ],
    [
      "on a second missed menu",
      [
        "        + [Stay.]",
        "        + [Horse.]",
        "      end",
        "      choose",
        "        + [Sit.]",
        "          -> goal",
        "        + [Goat.]",
        ...LEAVES_UNLESS("no"),
      ],
      ["[Horse.]", "[Goat.]"],
      ["auto Second.", "pinned Horse.", "pinned Goat.", "forced no"],
    ],
  ])(
    "follows a pin on a missed menu whose option needs an `if` forced after it: %s",
    (_, menu, pins, expected) => {
      const lines = scene(
        "  choose",
        "    + [First.]",
        "      -> goal",
        "    + [Second.]",
        "      choose",
        ...menu,
        "      end",
        "  end",
        "  label goal",
        "  Target.",
      );
      expect(routeOf(lines, "Target.", pins)).toEqual(expected);
    },
    120_000,
  );

  test("takes the first-listed of two pins in an `if` and its `else`", () => {
    const lines = [
      "store yes = true",
      ...scene(
        "  choose",
        "    + [First.]",
        "    + [Second.]",
        "      & yes = false",
        "  end",
        "  choose",
        "    if yes then",
        "      * [Horse.]",
        "        choose",
        "          + [Step.]",
        "        end",
        "    else",
        "      * [Goat.]",
        "    end",
        "    + [Leave.]",
        "  end",
        "  Target.",
      ),
    ];
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "auto First.",
      "pinned Horse.",
      "auto Step.",
    ]);
  }, 120_000);

  test("takes the first-listed of two pins in an `if` and its `else` although it forces more later", () => {
    const lines = [
      "store yes = true",
      ...scene(
        "  choose",
        "    if yes then",
        "      * [Horse.]",
        "        if no then",
        "          -> goal",
        "        end",
        "        done",
        "    else",
        "      * [Goat.]",
        "        -> goal",
        "    end",
        "    + [Leave.]",
        "      done",
        "  end",
        "  label goal",
        "  Target.",
      ),
    ];
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "pinned Horse.",
      "forced no",
    ]);
  }, 120_000);

  test("takes the first-listed of two pins in the arms of a `cycle`", () => {
    const lines = scene(
      "  choose",
      "    cycle",
      "      | * [Horse.]",
      "          if no then",
      "            -> goal",
      "          end",
      "          done",
      "      | * [Goat.]",
      "          -> goal",
      "    end",
      "    + [Leave.]",
      "      done",
      "  end",
      "  label goal",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Goat.]"])).toEqual([
      "forced cycle",
      "pinned Goat.",
    ]);
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "pinned Horse.",
      "forced no",
    ]);
  }, 120_000);

  test.each([
    [
      "beside it in the same `if`",
      [
        "  choose",
        "    if no then",
        "      * [Horse.]",
        "        done",
        "      + [Other.]",
        "        choose",
        "          + [Stay.]",
        "          + [Goat.]",
        "        end",
        "    end",
        "    + [Leave.]",
        "  end",
      ],
      ["[Horse.]", "[Goat.]"],
      ["auto Leave."],
    ],
    [
      "that the same `if` opens later",
      [
        "  choose",
        "    if no then",
        "      & flag = true",
        "      * [Horse.]",
        "        done",
        "    end",
        "    + [Leave.]",
        "  end",
        "  if flag then",
        "    choose",
        "      + [Stay.]",
        "      + [Goat.]",
        "    end",
        "  end",
      ],
      ["[Horse.]", "[Goat.]"],
      ["auto Leave."],
    ],
    [
      "that the same `if` opens later, another pinned option listed first",
      [
        "  choose",
        "    + [Cow.]",
        "    if no then",
        "      & flag = true",
        "      + [Horse.]",
        "    end",
        "  end",
        "  if flag then",
        "    choose",
        "      + [Stay.]",
        "      + [Goat.]",
        "    end",
        "  end",
      ],
      ["[Cow.]", "[Horse.]", "[Goat.]"],
      ["pinned Cow."],
    ],
  ] as const)(
    "does not force the `if` of a pinned option it does not take to reach a pinned menu %s",
    (_, body, pins, route) => {
      const lines = scene(...body, "  Target.");
      expect(routeOf(lines, "Target.", pins)).toEqual(route);
    },
    120_000,
  );

  test.each([
    [
      "past a pinned option",
      [
        "  choose",
        "    if no then",
        "      + [Horse.]",
        "        if x == 2 then",
        "          done",
        "        end",
        "    end",
        "  end",
      ],
      ["  Target."],
      ["forced no", "pinned Horse."],
    ],
    [
      "to the line",
      [
        "  if no then",
        "    if x == 1 then",
        "      choose",
        "        + [Stay.]",
        "        + [Horse.]",
        "      end",
        "      Target.",
        "    end",
        "  end",
      ],
      ["  done"],
      ["forced no", "pinned Horse."],
    ],
  ] as const)(
    "forces the `if` of a branch on the visit that needs no other condition, %s",
    (_, body, after, route) => {
      const lines = [
        "store x = 0",
        ...scene(
          "  & x = 1",
          "  -> stable ->",
          "  & x = 2",
          "  -> stable ->",
          ...after,
        ),
        "branch stable",
        ...body,
        "  ->->",
        "end",
        "",
      ];
      expect(routeOf(lines, "Target.", ["[Horse.]"])).toEqual(route);
    },
    120_000,
  );

  test("takes the first-listed of two pins in an `if` on a function that returns nothing and its `else`", () => {
    const lines = [
      "function nothing()",
      "end",
      ...scene(
        "  choose",
        "    if nothing() then",
        "      + [Horse.]",
        "        if no then",
        "          -> goal",
        "        end",
        "        done",
        "    else",
        "      + [Goat.]",
        "    end",
        "  end",
        "  label goal",
        "  Target.",
      ),
    ];
    expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
      "forced nothing()",
      "pinned Horse.",
      "forced no",
    ]);
  }, 120_000);

  test.each([
    ["alone", [], ["[Dead.]"], ["auto First.", "auto Go one."]],
    [
      "beside one it can follow",
      ["  choose", "    + [Stay.]", "    + [Hen.]", "  end"],
      ["[Dead.]", "[Hen.]"],
      ["auto First.", "auto Go one.", "pinned Hen."],
    ],
  ] as const)(
    "keeps to the menu of a pin it cannot follow: %s",
    (_, later, pins, route) => {
      const lines = scene(
        "  choose",
        "    + [First.]",
        "      choose",
        "        * [Dead.]",
        "          done",
        "        + [Go one.]",
        "      end",
        "    + [Second.]",
        "      choose",
        "        + [Go two.]",
        "      end",
        "  end",
        ...later,
        "  Target.",
      );
      expect(routeOf(lines, "Target.", pins)).toEqual(route);
    },
    120_000,
  );

  test.each([
    ["in the first menu", (menu: readonly string[]) => menu],
    [
      "after an earlier menu",
      (menu: readonly string[]) => [
        "  choose",
        "    * [First.]",
        ...menu.map((line) => `    ${line}`),
        "  end",
      ],
    ],
  ])(
    "leaves a loop the pinned option clips at its last pass, %s",
    (_, place) => {
      const lines = [
        "store clues = 0",
        "store noise = 0",
        ...scene(
          ...place([
            "  choose",
            "    * [Other.]",
            "      -> goal",
            "    * [Horse.]",
            "      for i = 1, 40000 do",
            "        clues += 1",
            "      end",
            "      for k = 1, 40000 do",
            "        noise += 1",
            "      end",
            "      -> goal",
            "  end",
          ]),
          "  label goal",
          "  Target.",
        ),
      ];
      const { decisions } = planned(lines, "Target.", ["[Horse.]"], budget);
      expect(
        decisions
          .filter(({ text }) => text.trim() !== "First.")
          .map(({ kind, passes }) => [kind, (passes ?? 0) > 1_000]),
      ).toEqual([
        ["pinned", false],
        ["clipped", true],
        ["clipped", true],
      ]);
    },
    120_000,
  );

  test.each([
    [
      "offered once, pinned at two offers",
      ["    + [Dead.]", "      done", "    + [Go one.]"],
      ["[Dead.]", "[Dead.] again"],
    ],
    [
      "behind a way out of its own `if`",
      [
        "    if no then",
        "      if not flag then",
        "        if away then",
        "          done",
        "        end",
        "        if away then",
        "          done",
        "        end",
        "        -> goal",
        "      end",
        "      * [Dead.]",
        "        done",
        "    end",
        "    + [Go one.]",
      ],
      ["[Dead.]"],
    ],
  ])(
    "keeps the longer way through the menu of a pin it cannot follow: %s",
    (_, menu, pins) => {
      const lines = scene(
        "  choose",
        "    + [First.]",
        "      choose",
        ...menu.map((line) => `    ${line}`),
        "      end",
        "      choose",
        "        + [Step.]",
        "      end",
        "    + [Second.]",
        ...[1, 2, 3].flatMap(() => [
          "      if no then",
          "        done",
          "      end",
        ]),
        "  end",
        "  label goal",
        "  Target.",
      );
      expect(routeOf(lines, "Target.", pins)).toEqual(
        routeOf(lines, "Target.", []),
      );
    },
    120_000,
  );

  test("says the search was cut where a played choice after the pinned option is left", () => {
    const flags = Array.from({ length: 12 }, (_, at) => `f${at}`);
    const lines = [
      ...flags.map((name) => `store ${name} = false`),
      ...scene(
        "  choose",
        "    + [Stay.]",
        "      -> goal",
        "    + [Horse.]",
        "      choose",
        "        + [Fast.]",
        "          -> goal",
        "        + [Long.]",
        ...flags.flatMap((name) => [
          "          choose",
          `            + [Set ${name}.]`,
          `              & ${name} = true`,
          `            + [Leave ${name}.]`,
          "          end",
        ]),
        "          -> goal",
        "      end",
        "  end",
        "  label goal",
        "  Target.",
      ),
    ];
    const { decisions } = planned(lines, "Target.", ["[Horse.]"], budget, [
      "[Long.]",
    ]);
    expect(
      decisions.map(({ kind, text, playedNotFollowed }) => [
        kind,
        text.trim(),
        playedNotFollowed,
      ]),
    ).toEqual([
      ["pinned", "Horse.", undefined],
      ["auto", "Fast.", "limit"],
    ]);
  }, 120_000);

  test("takes the first-listed pin where the second leads to a third", () => {
    const lines = scene(
      "  choose",
      "    if no then",
      "      + [Horse.]",
      "        choose",
      "          + [Step.]",
      "        end",
      "        -> goal",
      "    end",
      "    + [Goat.]",
      "      choose",
      "        + [Stay.]",
      "        + [Hen.]",
      "      end",
      "  end",
      "  label goal",
      "  Target.",
    );
    expect(
      routeOf(lines, "Target.", ["[Horse.]", "[Goat.]", "[Hen.]"]),
    ).toEqual(["forced no", "pinned Horse.", "auto Step."]);
  }, 120_000);

  test("follows more pins on a way whose first-listed pin ends the scene", () => {
    const lines = [
      ...scene(
        "  choose",
        "    + [Near.]",
        "      -> stable ->",
        "    + [Far.]",
        "      choose",
        "        * [Horse.]",
        "          done",
        "        * [Goat.]",
        "        + [Leave.]",
        "      end",
        "      -> stable ->",
        "  end",
        "  Target.",
      ),
      "branch stable",
      "  choose",
      "    + [Stay.]",
      "    + [Hen.]",
      "  end",
      "  ->->",
      "end",
      "",
    ];
    expect(
      routeOf(lines, "Target.", ["[Horse.]", "[Goat.]", "[Hen.]"]),
    ).toEqual(["auto Far.", "pinned Goat.", "pinned Hen."]);
  }, 120_000);

  const SHARED_MENU = [
    "branch stable",
    "  choose",
    "    + [Stay.]",
    "    if flag then",
    "      + [Horse.]",
    "    end",
    "  end",
    "  ->->",
    "end",
    "",
  ];
  const GOAT_WHERE_FORCED = [
    "      if open then",
    "        choose",
    "          + [Sit.]",
    "          + [Goat.]",
    "        end",
    "        -> goal",
    "      end",
    "      done",
  ];

  test.each([
    [
      "one way opens the first pinned option and the other holds the second pinned menu",
      [
        "    + [Near.]",
        "      & flag = true",
        "      -> stable ->",
        "      if away then",
        "        -> goal",
        "      end",
        "      done",
        "    + [Far.]",
        "      -> stable ->",
        ...GOAT_WHERE_FORCED,
      ],
      ["auto Far."],
    ],
    [
      "two ways meet before the second pinned menu",
      [
        "    + [Near.]",
        "      if away then",
        "        & flag = true",
        "        -> stable ->",
        "        -> join",
        "      end",
        "      done",
        "    + [Far.]",
        "      choose",
        "        + [Step.]",
        "      end",
        "      -> stable ->",
        "      label join",
        "      & flag = false",
        ...GOAT_WHERE_FORCED,
      ],
      ["auto Far.", "auto Step."],
    ],
  ])(
    "follows the pins of two menus the line can pass through: %s",
    (_, ways, before) => {
      const lines = [
        "store open = false",
        ...scene("  choose", ...ways, "  end", "  label goal", "  Target."),
        ...SHARED_MENU,
      ];
      expect(routeOf(lines, "Target.", ["[Horse.]", "[Goat.]"])).toEqual([
        ...before,
        "forced flag",
        "pinned Horse.",
        "forced open",
        "pinned Goat.",
      ]);
    },
    120_000,
  );

  test("meets a pinned option without forcing its `if` where an earlier option leaves it open", () => {
    const lines = scene(
      "  choose",
      "    + [First.]",
      "      & flag = true",
      "    + [Second.]",
      "  end",
      "  choose",
      "    + [Stay.]",
      "    if not flag then",
      "      + [Horse.]",
      "    end",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Horse.]"])).toEqual([
      "auto Second.",
      "pinned Horse.",
    ]);
  }, 120_000);

  test("follows a played choice past a pinned option that ends the scene", () => {
    const lines = scene(
      "  choose",
      "    + [First.]",
      "    + [Second.]",
      "      choose",
      "        * [Horse.]",
      "          done",
      "        + [Go.]",
      "      end",
      "  end",
      "  Target.",
    );
    expect(routeOf(lines, "Target.", ["[Horse.]"], ["[Second.]"])).toEqual([
      "played Second.",
      "auto Go.",
    ]);
  }, 120_000);
});
