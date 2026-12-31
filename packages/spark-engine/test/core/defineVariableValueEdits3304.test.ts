import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Game } from "../../src/game/core/classes/Game";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "file:///main.sd";

const SCENE = `

scene start
  Action line.
  Another line.
end
`;

function quiet<T>(fn: () => T): T {
  const realWarn = console.warn;
  const realError = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = realWarn;
    console.error = realError;
  }
}

const posAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

class Session {
  readonly compiler = new SparkdownCompiler();
  text: string;
  version = 1;
  game: Game;

  constructor(declarations: string, seedBuiltinsIntoStory = true) {
    this.text = `${declarations}${SCENE}`;
    this.compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory,
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: this.text, version: 1, languageId: "sparkdown" }],
    } as never);
    const program = this.compile();
    this.game = quiet(
      () =>
        gameUnderTest({
          program,
          previewFrom: { file: URI, line: 0 },
          now: () => 0,
          setTimeout: ((fn: Function, ms?: number, ...args: any[]) => {
            if (ms == null || ms <= 0) fn(...args);
            return 0;
          }) as never,
        } as never),
    );
  }

  compile(): SparkProgram {
    return quiet(() => this.compiler.compile({ textDocument: { uri: URI } })).program as SparkProgram;
  }

  edit(find: string, replace: string): void {
    const offset = this.text.indexOf(find);
    expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
    this.version += 1;
    this.compiler.updateDocument({
      textDocument: { uri: URI, version: this.version },
      contentChanges: [{ range: { start: posAt(this.text, offset), end: posAt(this.text, offset + find.length) }, text: replace }],
    } as never);
    this.text = this.text.slice(0, offset) + replace + this.text.slice(offset + find.length);
    const program = this.compile();
    quiet(() => this.game.updateProgram(program));
  }

  style(name: string): Record<string, unknown> | undefined {
    return (this.game.context as Record<string, Record<string, Record<string, unknown>>>)["style"]?.[name];
  }

  of(kind: string, name: string): Record<string, unknown> | undefined {
    return (this.game.context as Record<string, Record<string, Record<string, unknown>>>)[kind]?.[name];
  }
}

describe("a variable in a define of the six kinds follows edits to the script (I-3304)", () => {
  it("editing the constant a style names gives the style the new value", () => {
    const session = new Session('const radius = "8px"\ndefine style.ledger { corner = radius }');
    expect(session.style("ledger")?.["corner"]).toBe("8px");
    session.edit('"8px"', '"12px"');
    expect(session.style("ledger")?.["corner"]).toBe("12px");
  });

  it("editing the constant an animation names gives the animation the new value", () => {
    const session = new Session("const pace = 0.8\noverride animation.pulse { timing { duration = pace } }");
    expect((session.of("animation", "pulse")?.["timing"] as Record<string, unknown>)?.["duration"]).toBe(0.8);
    session.edit("0.8", "1.5");
    expect((session.of("animation", "pulse")?.["timing"] as Record<string, unknown>)?.["duration"]).toBe(1.5);
  });

  it("a style that stops naming a variable takes its written value", () => {
    const session = new Session('const radius = "8px"\ndefine style.ledger { corner = radius }');
    session.edit("corner = radius", 'corner = "4px"');
    expect(session.style("ledger")?.["corner"]).toBe("4px");
  });

  it("a style that stops naming a variable takes its written value when the story then holds no defines", () => {
    const session = new Session('const radius = "8px"\ndefine style.ledger { corner = radius }', false);
    expect(session.style("ledger")?.["corner"]).toBe("8px");
    session.edit("corner = radius", 'corner = "4px"');
    expect(session.style("ledger")?.["corner"]).toBe("4px");
  });

  it("a style that starts naming a variable takes the variable's value", () => {
    const session = new Session('const radius = "8px"\ndefine style.ledger { corner = "4px" }');
    session.edit('corner = "4px"', "corner = radius");
    expect(session.style("ledger")?.["corner"]).toBe("8px");
  });

  it("editing a written field of a style that names a variable keeps both fields current", () => {
    const session = new Session('const radius = "8px"\ndefine style.ledger { corner = radius, opacity = "0.5" }');
    session.edit('"0.5"', '"0.7"');
    expect(session.style("ledger")).toMatchObject({ corner: "8px", opacity: "0.7" });
  });

  it("editing another style keeps the variable's value in the style that names it", () => {
    const session = new Session(
      'const radius = "8px"\ndefine style.ledger { corner = radius }\ndefine style.tally { opacity = "0.5" }',
    );
    session.edit('"0.5"', '"0.6"');
    expect(session.style("ledger")?.["corner"]).toBe("8px");
    expect(session.style("tally")?.["opacity"]).toBe("0.6");
  });
});
