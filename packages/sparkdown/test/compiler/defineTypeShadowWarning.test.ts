import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

function diagnosticsFor(source: string): string[] {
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
  const out: string[] = [];
  for (const docDiagnostics of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiagnostics) {
      const raw = (d as any).message;
      out.push(typeof raw === "string" ? raw : raw?.value ?? JSON.stringify(d));
    }
  }
  return out;
}

const shadowed = (diags: string[]) =>
  diags.some((m) => m.includes("bare name now refers to this variable"));

const COMPANION = `define character.companion {
  store trust = 0
}
define character.O as companion {
  name = "Orion"
}
`;

describe("define-type shadow warning", () => {
  test("`store` reusing an as parent's name does not warn, since the parent is no global", () => {
    expect(shadowed(diagnosticsFor(COMPANION + `store companion = 5\n`))).toBe(
      false,
    );
  });

  test("`const` reusing a declared type's name warns", () => {
    expect(shadowed(diagnosticsFor(`define Bird {\n  store wings = 2\n}\ndefine Bird.robin { }\nconst Bird = 5\n`))).toBe(
      true,
    );
  });

  test("`store` reusing a `new`-target type name warns", () => {
    const src = `define Bird {
  store wings = 2
}
store Bird = 1
& fly()
done
function fly()
  local b = new Bird()
end
`;
    expect(shadowed(diagnosticsFor(src))).toBe(true);
  });

  test("shadowing a LEAF instance does NOT warn (it's scoped, no clash)", () => {
    expect(shadowed(diagnosticsFor(COMPANION + `store O = 5\n`))).toBe(false);
  });

  test("a non-colliding global name is clean", () => {
    expect(shadowed(diagnosticsFor(COMPANION + `store happiness = 5\n`))).toBe(
      false,
    );
  });

  test("`store` reusing a builtin type that is no global warns", () => {
    const diags = diagnosticsFor(`store script = 1\n`);
    expect(shadowed(diags)).toBe(true);
    expect(diags.some((m) => m.includes("reserved builtin"))).toBe(true);
  });

  test.each(["color", "character"])("`store` reusing the builtin `%s` root is refused, with no warning beside it", (name) => {
    const diags = diagnosticsFor(`store ${name} = 1\n`);
    expect(shadowed(diags)).toBe(false);
    expect(diags).toContain(`Duplicate identifier \`${name}\`. A builtin define named \`${name}\` already exists`);
  });

  test("a plain word that is NOT a builtin type is clean", () => {
    expect(shadowed(diagnosticsFor(`store score = 1\n`))).toBe(false);
  });

  test("`local` shadowing inside a function is exempt (ordinary Luau)", () => {
    const src =
      COMPANION +
      `& run()
done
function run()
  local companion = 5
  host_record(companion)
end
external host_record(v)
`;
    expect(shadowed(diagnosticsFor(src))).toBe(false);
  });
});
