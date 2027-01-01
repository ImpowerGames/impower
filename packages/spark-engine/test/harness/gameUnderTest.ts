import { vmBackendUnderTest } from "@impower/sparkdown/test/vmUnderTest";
import type { Value } from "@impower/sparkdown/src/vm";
import { Game } from "../../src/game/core/classes/Game";
import { freezingHeldItems } from "./frozenCheckpoints";

export const gameUnderTest = (options: ConstructorParameters<typeof Game>[0]): Game =>
  freezingHeldItems(new Game({ vmBackend: vmBackendUnderTest, ...options }));

export const callInStory = (game: Game, name: string, args: readonly Value[] = []): Value | undefined => {
  const called = game.vm.call(name, args);
  if (called.ok) {
    game.noteCall(called);
    return called.values[0];
  }
  const { failure } = called;
  if (failure.kind !== "raised") {
    throw new Error(`The story cannot call "${name}": ${failure.kind}.`);
  }
  game.noteCall(failure);
  return undefined;
};
