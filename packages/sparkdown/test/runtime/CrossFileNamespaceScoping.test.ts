import { describe, expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";

function compileMultiFile(
  files: { rel: string; text: string }[],
): { errors: string[]; recorded: unknown[] } {
  const base = "inmemory://crossfile/";
  const compiler = testCompiler();
  compiler.configure({
    files: files.map((f) => ({
      uri: `${base}${f.rel}`,
      type: "script",
      name: f.rel.replace(/\.sd$/, ""),
      ext: "sd",
      text: f.text,
      version: 1,
      languageId: "sparkdown",
    })),
  });
  const result = compiler.compile({
    textDocument: { uri: `${base}main.sd` },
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

describe("cross-file namespace scoping", () => {
  test("`new X()` in main resolves a type X defined in another script", () => {
    const { errors, recorded } = compileMultiFile([
      {
        rel: "includes/defs.sd",
        text: `define Base {
  store hp = 10
}
define Base.Hero {
  name = "Knight"
}
`,
      },
      {
        rel: "main.sd",
        text: `external host_record(v)
scene start
  & run()
  done
end
function run()
  local h = new Base()
  host_record(h.hp)
  host_record(Base.Hero.name)
end
`,
      },
    ]);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([10, "Knight"]);
  });

  test("`as X` in another script resolves an X defined (as a leaf) in main", () => {
    const { errors, recorded } = compileMultiFile([
      {
        rel: "includes/defs.sd",
        text: `define character.Hero as Actor {
  name = "Knight"
}
function run()
  host_record(character.Hero.name)
  host_record(character.Hero.hp)
end
`,
      },
      {
        rel: "main.sd",
        text: `external host_record(v)
define character.Actor {
  store hp = 7
}
scene start
  & run()
  done
end
`,
      },
    ]);
    expect(errors).toEqual([]);
    expect(recorded).toEqual(["Knight", 7]);
  });

  test("a leaf with NO cross-file type use is still scoped (bare name stays free)", () => {
    const { errors, recorded } = compileMultiFile([
      {
        rel: "includes/defs.sd",
        text: `define character.companion {
  store trust = 0
}
define character.Orion as companion {
  name = "Orion"
}
`,
      },
      {
        rel: "main.sd",
        text: `external host_record(v)
store Orion = 42
scene start
  & run()
  done
end
function run()
  host_record(Orion)
  host_record(character.Orion.name)
end
`,
      },
    ]);
    expect(errors).toEqual([]);
    expect(recorded).toEqual([42, "Orion"]);
  });
});
