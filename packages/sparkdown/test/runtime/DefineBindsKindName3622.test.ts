import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";

function play(source: string) {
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
  const { program } = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  const runtimeErrors: string[] = [];
  const recorded: unknown[] = [];
  if (!program.chunks) return { runtimeErrors: ["NO_COMPILED"], recorded };
  const story = testStory(program.chunks);
  story.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  story.onError = (m: string) => runtimeErrors.push(m);
  story.ContinueMaximally();
  return { runtimeErrors, recorded };
}

const run = (body: string) => `
scene start
  & run()
  done
end

function run()
${body}
end
`;

describe("a define is filed only under the kind its header names (#3622)", () => {
  test("character.O resolves with its parent's stored default, and companion is no global", () => {
    const { runtimeErrors, recorded } = play(`external host_record(v)

define character.companion {
  store trust = 3
}

define character.O as companion {
  name = "Orion"
}
${run(`
host_record(character.O.name)
host_record(character.O.trust)
host_record(rawget(character.companion, "O") == nil)
host_record(rawget(_G, "companion") == nil)
`)}`);
    expect(runtimeErrors).toEqual([]);
    expect(recorded).toEqual(["Orion", 3, true, true]);
  });

  test("a define declared before its as parent links to it", () => {
    const { runtimeErrors, recorded } = play(`external host_record(v)

define character.O as companion {
  name = "Orion"
}

define character.companion {
  store trust = 3
  color = "teal"
}
${run(`
host_record(character.O.trust)
host_record(character.O.color)
`)}`);
    expect(runtimeErrors).toEqual([]);
    expect(recorded).toEqual([3, "teal"]);
  });

  test("new KIND.NAME() makes an instance of a kinded define", () => {
    const { runtimeErrors, recorded } = play(`external host_record(v)

define character.companion {
  store trust = 3
  greet()
    return "hi " .. self.trust
  end
}
${run(`
local pal = new character.companion()
pal.trust = 4
host_record(pal.trust)
host_record(character.companion.trust)
host_record(pal:greet())
`)}`);
    expect(runtimeErrors).toEqual([]);
    expect(recorded).toEqual([4, 3, "hi 4"]);
  });

  test("instances and iinstances follow the as chain", () => {
    const { runtimeErrors, recorded } = play(`external host_record(v)

define animal { }
define animal.mammal { }
define animal.dog as mammal { }
define animal.poodle as dog { }
${run(`
local function names(t)
  local out = {}
  for k in instances(t) do
    table.insert(out, k)
  end
  table.sort(out)
  return table.concat(out, ",")
end
local function inames(t)
  local out = {}
  for _, v in iinstances(t) do
    table.insert(out, v == animal.mammal and "mammal" or v == animal.dog and "dog" or v == animal.poodle and "poodle" or "?")
  end
  table.sort(out)
  return table.concat(out, ",")
end
host_record(names(animal))
host_record(names(animal.mammal))
host_record(names(animal.dog))
host_record(names(animal.poodle))
host_record(inames(animal))
host_record(inames(animal.mammal))
host_record(inames(animal.dog))
host_record(rawget(animal.mammal, "dog") == nil)
`)}`);
    expect(runtimeErrors).toEqual([]);
    expect(recorded).toEqual([
      "dog,mammal,poodle",
      "dog,poodle",
      "poodle",
      "",
      "dog,mammal,poodle",
      "dog,poodle",
      "poodle",
      true,
    ]);
  });
});

function saveAndLoad(source: string) {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      { uri: "inmemory:///main.sd", type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
    ],
  });
  const { program } = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } });
  if (!program.chunks) throw new Error("compile failed");
  const errors: string[] = [];
  const recorded: unknown[] = [];
  const before = testStory(program.chunks);
  before.BindExternalFunction("host_record", (v: unknown) => v);
  before.onError = (m: string) => errors.push(`[before] ${m}`);
  before.ContinueMaximally();
  const saved = before.state.ToJson() as string;
  const after = testStory(program.chunks);
  after.BindExternalFunction("host_record", (v: unknown) => {
    recorded.push(v);
    return v;
  });
  after.onError = (m: string) => errors.push(`[after] ${m}`);
  after.state.LoadJson(saved);
  after.ChooseChoiceIndex(0);
  after.ContinueMaximally();
  return { errors, recorded };
}

describe("a saved instance of a define with an as parent (#3622)", () => {
  test("keeps its own stored field and reads its define's and parent's fields after a load", () => {
    const { errors, recorded } = saveAndLoad(`external host_record(v)

define character.O as companion {
  name = "Orion"
}

define character.companion {
  store trust = 5
}

scene start
  & setup()
  choose
    * [go]
  then
    & check()
  end
  done
end

function setup()
  pal = new character.O()
  pal.trust = 9
end

function check()
  host_record(pal.trust)
  host_record(pal.name)
  host_record(character.O.trust)
  host_record(rawequal(getmetatable(pal).__index, character.O))
end
`);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([9, "Orion", 5, true]);
  });
});
