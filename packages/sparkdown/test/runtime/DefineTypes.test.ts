import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";

function compileAndCapture(source: string): {
  errors: string[];
  recorded: unknown[];
} {
  const compiler = testCompiler();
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
  if (!result.program.chunks) {
    return { errors: ["NO_COMPILED"], recorded: [] };
  }
  const story = testStory(result.program.chunks);
  const recorded: unknown[] = [];
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.onError = (m: string) => errors.push(m);
  story.ContinueMaximally();
  return { errors, recorded };
}

const COMPANION_PRELUDE = `external host_record(v)

define character.companion {
  store trust = 0
}

define character.O as companion {
  name = "Orion"
  color = "teal"
}

define character.N {
  name = "Nova"
  color = "violet"
}
`;

describe("define type/instance/namespace model", () => {
  test("members are reached through their kind, not their as parent", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
scene start
  & run()
  done
end

function run()
host_record(character.O.name)
host_record(character.O.color)
host_record(character.N.name)
host_record(rawget(character.companion, "O") == nil)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Orion", "teal", "Nova", true]);
  });

  test("the kind holds every define, as parents included", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
scene start
  & run()
  done
end

function run()
host_record(character.O.name)
host_record(character.N.name)
host_record(character.companion.trust)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Orion", "Nova", 0]);
  });

  test("store props are inherited as own keys; mutation is per-instance", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
scene start
  & run()
  done
end

function run()
host_record(character.O.trust)
host_record(rawget(character.O, "trust"))
character.O.trust = character.O.trust + 1
host_record(character.O.trust)
host_record(character.companion.trust)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([
      0,
      0,
      1,
      0,
    ]);
  });

  test("instances(T) iterates members only, yielding (name, instance)", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
define character.P as companion {
  name = "Pax"
}

scene start
  & run()
  done
end

function run()
local count = 0
for k, v in instances(character.companion) do
  count = count + 1
  host_record(k)
  host_record(v.name)
  host_record(v.trust)
end
host_record(count)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([
      "O",
      "Orion",
      0,
      "P",
      "Pax",
      0,
      2,
    ]);
  });

  test("iinstances(T) yields ordinals", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
scene start
  & run()
  done
end

function run()
for i, v in iinstances(character) do
  host_record(i)
  host_record(v.name)
end
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([1, null, 2, "Orion", 3, "Nova"]);
  });

  test("the reset loop: mutate every member through instances()", () => {
    const { errors, recorded } = compileAndCapture(`${COMPANION_PRELUDE}
scene start
  & run()
  done
end

function run()
character.O.trust = 5
for k, v in instances(character.companion) do
  v.trust = 0
end
host_record(character.O.trust)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0]);
  });

  test("new T() mints fresh anonymous instances of a define-type", () => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

define companion {
  store trust = 0
}

define companion.O {
  name = "Orion"
}

scene start
  & run()
  done
end

function run()
local c = new companion()
host_record(c.trust)
c.trust = 7
host_record(c.trust)
host_record(companion.trust)
host_record(companion.O.trust)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([0, 7, 0, 0]);
  });

  test("props(x) enumerates own + inherited DATA properties only", () => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

define character.Actor {
  store hp = 10
  greet()
    host_record(self.hp)
  end
}

define character.Hero as Actor {
  name = "Knight"
}

scene start
  & run()
  done
end

function run()
local seen = {}
for k, v in props(character.Hero) do
  seen[k] = v
end
-- own prop + inherited store default; the greet() METHOD and the
-- __storeProps bookkeeping key are BOTH hidden.
host_record(seen.name)
host_record(seen.hp)
host_record(seen.greet == nil)
host_record(seen.__storeProps == nil)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Knight", 10, true, true]);
  });

  test("methods + data coexist on a type; instances dispatch them", () => {
    const { errors, recorded } = compileAndCapture(`external host_record(v)

define character.Actor {
  store hp = 10
  greet()
    host_record(self.name)
  end
}

define character.Hero as Actor {
  name = "Knight"
}

scene start
  & run()
  done
end

function run()
host_record(character.Hero.name)
character.Hero:greet()
host_record(character.Hero.hp)
host_record(character.Hero.name)
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Knight", "Knight", 10, "Knight"]);
  });
});
