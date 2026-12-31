import { describe, expect, test } from "vitest";
import { compileSource } from "./compileSnapshot";
import { coded } from "../reportText";

function structOf(source: string, type: string, name: string): any {
  const entries = compileSource(source);
  const e = entries.find((x) => x.block?.context?.[type]?.[name]);
  return e?.block?.context?.[type]?.[name];
}

function messagesOf(source: string): string[] {
  return compileSource(source).flatMap((e) =>
    (e.block?.diagnostics ?? []).map((d) => (d.report ? coded(d.report.code, d.report.values) : d.message)),
  );
}

describe("keyframes written as position keys", () => {
  test("`from` / percentage / `to` keys lower to the same struct as the offset list", () => {
    const keyed = structOf(
      `define animation.fade {
  keyframes {
    (from) {
      opacity = "0"
    }
    (40%) {
      opacity = "1"
    }
    (to) {
      opacity = "0"
    }
  }
}
`,
      "animation",
      "fade",
    );
    const listed = structOf(
      `define animation.fade {
  keyframes {
    {
      offset = 0
      opacity = "0"
    }
    {
      offset = 0.4
      opacity = "1"
    }
    {
      offset = 1
      opacity = "0"
    }
  }
}
`,
      "animation",
      "fade",
    );
    expect(keyed).toEqual(listed);
    expect(keyed.keyframes).toEqual([
      { offset: 0, opacity: 0 },
      { offset: 0.4, opacity: 1 },
      { offset: 1, opacity: 0 },
    ]);
  });

  test("positions written out of order are sorted by offset", () => {
    const struct = structOf(
      `define animation.swap {
  keyframes {
    (to) {
      opacity = "1"
    }
    (0%) {
      opacity = "0"
    }
    (50%) {
      opacity = "0.5"
    }
  }
}
`,
      "animation",
      "swap",
    );
    expect(struct.keyframes).toEqual([
      { offset: 0, opacity: 0 },
      { offset: 0.5, opacity: 0.5 },
      { offset: 1, opacity: 1 },
    ]);
  });

  test("a fractional percentage keeps its precision", () => {
    const struct = structOf(
      `define animation.precise {
  keyframes {
    (12.5%) {
      opacity = "0"
    }
  }
}
`,
      "animation",
      "precise",
    );
    expect(struct.keyframes).toEqual([{ offset: 0.125, opacity: 0 }]);
  });

  test("the list form with explicit offsets is unchanged", () => {
    const struct = structOf(
      `override animation.ping {
  keyframes {
    {
      offset = 0.75
      opacity = "0"
    }
    {
      offset = 1
      opacity = "1"
    }
  }
}
`,
      "animation",
      "ping",
    );
    expect(struct.keyframes).toEqual([
      { offset: 0.75, opacity: 0 },
      { offset: 1, opacity: 1 },
    ]);
  });

  test("a container that is not `keyframes` keeps its keys verbatim", () => {
    const struct = structOf(
      `define animation.timed {
  timing {
    duration = 1
    easing = "ease"
  }
}
`,
      "animation",
      "timed",
    );
    expect(struct.timing).toEqual({ duration: 1, easing: "ease" });
  });

  test("a percentage written with a leading dot is a position", () => {
    const struct = structOf(
      `define animation.dotted {
  keyframes {
    (from) {
      opacity = "0"
    }
    (.5%) {
      opacity = "0.5"
    }
    (to) {
      opacity = "1"
    }
  }
}
`,
      "animation",
      "dotted",
    );
    expect(struct.keyframes).toEqual([
      { offset: 0, opacity: 0 },
      { offset: 0.005, opacity: 0.5 },
      { offset: 1, opacity: 1 },
    ]);
  });

  test("`from` and `0%` are the same position, and so are `to` and `100%`", () => {
    expect(
      messagesOf(
        `define animation.a {
  keyframes {
    (from) {
      opacity = "0"
    }
    (0%) {
      opacity = "1"
    }
  }
}
`,
      ).join("\n"),
    ).toMatch(/duplicate/i);
    expect(
      messagesOf(
        `define animation.b {
  keyframes {
    (100%) {
      opacity = "0"
    }
    (to) {
      opacity = "1"
    }
  }
}
`,
      ).join("\n"),
    ).toMatch(/duplicate/i);
  });

  test("a `keyframes` block written only as `{ … }` items reports nothing", () => {
    expect(
      messagesOf(
        `define animation.listed {
  keyframes {
    {
      offset = 0
      opacity = "0"
    }
    {
      offset = 1
      opacity = "1"
    }
  }
}
`,
      ),
    ).toEqual([]);
  });

  test("the position key wins over an `offset` written inside the keyframe", () => {
    const struct = structOf(
      `define animation.conflicting {
  keyframes {
    (25%) {
      offset = 0.9
      opacity = "1"
    }
  }
}
`,
      "animation",
      "conflicting",
    );
    expect(struct.keyframes).toEqual([{ offset: 0.25, opacity: 1 }]);
  });

  test("mixing position keys with `{ … }` items is an error", () => {
    const source = `define animation.mixed {
  keyframes {
    (from) {
      opacity = "0"
    }
    {
      offset = 1
      opacity = "1"
    }
  }
}
`;
    expect(messagesOf(source).join("\n")).toMatch(/mix/i);
  });

  test("a duplicate position is an error", () => {
    const source = `define animation.dupe {
  keyframes {
    (50%) {
      opacity = "0"
    }
    (50%) {
      opacity = "1"
    }
  }
}
`;
    expect(messagesOf(source).join("\n")).toMatch(/duplicate/i);
  });

  test("a position outside 0% to 100% is an error", () => {
    const source = `define animation.wild {
  keyframes {
    (0%) {
      opacity = "0"
    }
    (150%) {
      opacity = "1"
    }
  }
}
`;
    expect(messagesOf(source)).toContain(coded("keyframe-position-out-of-range", { position: "150%" }));
  });

  test("a valid keyed block reports no errors", () => {
    const source = `define animation.clean {
  keyframes {
    (from) {
      opacity = "0"
    }
    (to) {
      opacity = "1"
    }
  }
}
`;
    expect(messagesOf(source)).toEqual([]);
  });
});
