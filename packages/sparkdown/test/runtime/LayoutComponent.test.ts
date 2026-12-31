import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

function compileUI(source: string): {
  layout: Record<string, any>;
  component: Record<string, any>;
  errors: string[];
} {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  const errors: string[] = [];
  for (const docDiags of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiags as any[]) {
      const msg =
        typeof d?.message === "string"
          ? d.message
          : (d?.message?.value ?? JSON.stringify(d));
      if (d?.severity === 1 || d?.severity == null) errors.push(msg);
    }
  }
  const context = result.program.context ?? {};
  return {
    layout: context["layout"] ?? {},
    component: context["component"] ?? {},
    errors,
  };
}

describe("layout · named-element tree", () => {
  test("nested elements + scalars + bare markers", () => {
    const r = compileUI(`replace layout main {
  playfield {
    backdrop {
      image "black"
    }
    portrait {
      mask.shadow_1
      mask.shadow_2
      image
    }
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["main"]).toEqual({
      $type: "layout",
      $name: "main",
      $recursive: true,
      playfield: {
        backdrop: { image: "black" },
        portrait: {
          "mask shadow_1": {},
          "mask shadow_2": {},
          image: {},
        },
      },
    });
  });
});

describe("layout · classed element with content", () => {
  test("`text.big \"…\"` splits into key = tag + classes, value = content", () => {
    const r = compileUI(`replace layout main {
  column {
    text.big "Sparkle x Pico"
    text "plain"
    image
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["main"]).toEqual({
      $type: "layout",
      $name: "main",
      $recursive: true,
      column: {
        "text big": "Sparkle x Pico",
        text: "plain",
        image: {},
      },
    });
  });

  test("inline attributes are still excised from a classed content line", () => {
    const r = compileUI(`replace layout main {
  column {
    text.big #padding=8 "Titled"
    button.primary "Go" @click=noop
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["main"]!["column"]).toEqual({
      "text big": "Titled",
      "button primary": "Go",
    });
  });
});

describe("layout · reactive content interpolation", () => {
  test("interpolated content compiles cleanly (binding evaluators hoisted)", () => {
    const r = compileUI(`store hp = 100
store max_hp = 100
layout hud {
  text "HP: {hp} / {max_hp + 0}"
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["hud"]["text"]).toBe("HP: {hp} / {max_hp + 0}");
  });
});

describe("layout · adjacency content", () => {
  test("`tag \"content\"` puts its content in the context struct", () => {
    const r = compileUI(`replace layout main {
  playfield {
    backdrop {
      image "black"
    }
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["main"]["playfield"]).toEqual({ backdrop: { image: "black" } });
  });
});

describe("layout · inline events", () => {
  test("`@event` handlers are dropped from the static struct + compile cleanly", () => {
    const r = compileUI(`store hp = 100
function use_item()
end
function take_damage(n)
end
layout hud {
  row {
    button "Use" @click=use_item
    button "Hit" @click=take_damage(10)
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["hud"]["row"]).toEqual({
      button: "Hit",
    });
  });
});

describe("layout · classes", () => {
  test("classes stay in the static struct key; content is the value", () => {
    const r = compileUI(`replace layout main {
  playfield {
    mask.shadow_1
    text.heading_text "Inventory"
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["main"]["playfield"]).toEqual({
      "mask shadow_1": {},
      "text heading_text": "Inventory",
    });
  });
});

describe("layout · control flow", () => {
  test("if/elseif/else compiles cleanly (condition evaluators hoisted)", () => {
    const r = compileUI(`store dead = false
store hp = 100
layout hud {
  if dead then
    text "over"
  elseif hp < 10 then
    text "low"
  else
    text "ok"
  end
}
scene start
end
`);
    expect(r.errors).toEqual([]);
  });
});

describe("layout · for loop", () => {
  test("for/in/do/else compiles cleanly (iterable binding hoisted)", () => {
    const r = compileUI(`store inventory = {}
function use_item()
end
layout bag {
  for item in inventory do
    button "Use" @click=use_item
  else
    text "empty"
  end
}
scene start
end
`);
    expect(r.errors).toEqual([]);
  });
});

describe("layout · match", () => {
  test("match/case/else compiles cleanly (matched expr hoisted)", () => {
    const r = compileUI(`store player_class = "knight"
layout sheet {
  match player_class do
  case "knight"
    text "Knight"
  else
    text "Other"
  end
}
scene start
end
`);
    expect(r.errors).toEqual([]);
  });
});

describe("component", () => {
  test("component produces $type component", () => {
    const r = compileUI(`replace component card {
  body {
    content #kind=title {
      text
    }
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    const c = r.component["card"];
    expect(c["$type"]).toBe("component");
    expect(c["$name"]).toBe("card");
    expect(c["body"]).toEqual({ content: { text: {} } });
  });

  test("component inheritance records $extends", () => {
    const r = compileUI(`component my_button as button {
  label {
    text
  }
}
scene start
end
`);
    expect(r.errors).toEqual([]);
    expect(r.component["my_button"]["$extends"]).toBe("button");
  });
});

describe("layout · coexistence", () => {
  test("layout + style + narrative compile together", () => {
    const r = compileUI(`override style.title {
  font_size = "lg"
}
layout s {
  talkbox {
    content #kind=title {
      text
    }
  }
}
scene start
  Hi.
  done
end
`);
    expect(r.errors).toEqual([]);
    expect(r.layout["s"]["talkbox"]).toEqual({ content: { text: {} } });
  });
});
