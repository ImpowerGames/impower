import { describe, expect, test } from "vitest";
import { parseSource } from "./grammarSnapshot";

function nodeNamesFor(source: string, key: string): string[] {
  const tree = parseSource(source);
  const names: string[] = [];
  const cur = tree.cursor();
  do {
    if (source.slice(cur.from, cur.to) === key) {
      names.push(cur.name);
    }
  } while (cur.next());
  return names;
}

describe("keyframe position keys are highlighted as positions", () => {
  const ANIMATION = `define animation.fade {
  keyframes {
    (from) {
      opacity = "0"
    }
    (40%) {
      opacity = "0.5"
    }
    (to) {
      opacity = "1"
    }
  }
  timing {
    duration = 0.4
  }
}
`;

  test("`from`, a percentage and `to` are keyframe selectors", () => {
    expect(nodeNamesFor(ANIMATION, "from")).toContain("LuauKeyframeSelector");
    expect(nodeNamesFor(ANIMATION, "40%")).toContain("LuauKeyframeSelector");
    expect(nodeNamesFor(ANIMATION, "to")).toContain("LuauKeyframeSelector");
  });

  test("an ordinary container key is not a keyframe selector", () => {
    expect(nodeNamesFor(ANIMATION, "timing")).not.toContain(
      "LuauKeyframeSelector",
    );
  });

  test("a leading-dot percentage is a keyframe selector", () => {
    const source = `define animation.dotted {
  keyframes {
    (.5%) {
      opacity = "0"
    }
  }
}
`;
    expect(nodeNamesFor(source, ".5%")).toContain("LuauKeyframeSelector");
  });

  test("a bare position word in another block is coloured as a position too", () => {
    const source = `define theme.home {
  (to) {
    color = "red"
  }
}
`;
    expect(nodeNamesFor(source, "to")).toContain("LuauKeyframeSelector");
  });

  test("a key that merely starts with a position word is not a selector", () => {
    const source = `define theme.menu {
  from_left {
    color = "red"
  }
}
`;
    expect(nodeNamesFor(source, "from_left")).not.toContain(
      "LuauKeyframeSelector",
    );
    expect(nodeNamesFor(source, "from")).not.toContain("LuauKeyframeSelector");
  });
});
