import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import * as beat from "../../src/game/modules/ui/wiring/beatWiring";
import * as channel from "../../src/game/modules/ui/wiring/channelWiring";
import { createUICollaborators } from "../../src/game/modules/ui/wiring/createUICollaborators";
import * as redraw from "../../src/game/modules/ui/wiring/redrawWiring";
import * as screen from "../../src/game/modules/ui/wiring/screenWiring";
import * as story from "../../src/game/modules/ui/wiring/storyWiring";
import type { UICollaborators, UIHost } from "../../src/game/modules/ui/wiring/UICollaborators";

type Builder = (host: UIHost, ui: UICollaborators) => void;

const WIRING = join(dirname(fileURLToPath(import.meta.url)), "../../src/game/modules/ui/wiring");

const BUILDERS: Record<string, Builder> = { ...story, ...beat, ...screen, ...channel, ...redraw };

const buildersInOrder = (): Builder[] =>
  [...readFileSync(join(WIRING, "createUICollaborators.ts"), "utf8").matchAll(/^ {2}(\w+)\(host, ui\);$/gm)].map(
    (match) => BUILDERS[match[1]!]!,
  );

const refusingHost = (called: string[]): UIHost =>
  new Proxy({} as UIHost, {
    get: (_target, name) => () => {
      called.push(String(name));
      throw new Error(`${String(name)} was called while the module was being built`);
    },
  });

const readTooEarly = (builders: readonly Builder[]): string[] => {
  const early: string[] = [];
  const ui = new Proxy({} as UICollaborators, {
    get: (built, name) => {
      if (!(name in built)) {
        early.push(String(name));
      }
      return Reflect.get(built, name);
    },
  });
  const host = refusingHost([]);
  builders.forEach((build) => build(host, ui));
  return early;
};

describe("createUICollaborators", () => {
  test("builds every collaborator without calling the module or the game", () => {
    const called: string[] = [];
    const ui = createUICollaborators(refusingHost(called));
    expect(called).toEqual([]);
    expect(Object.values(ui)).not.toContain(undefined);
  });

  test("hands a collaborator only the ones that are built", () => {
    const builders = buildersInOrder();
    expect(new Set(builders)).toEqual(new Set(Object.values(BUILDERS)));
    expect(readTooEarly(builders)).toEqual([]);
  });

  test("a builder that runs before the ones it takes from is noticed", () => {
    const [first, second, ...rest] = [story.wireVmReads, story.wireLayoutRecords, story.wireDeclarations];
    expect(readTooEarly([first, second, ...rest])).toContain("catalog");
  });
});
