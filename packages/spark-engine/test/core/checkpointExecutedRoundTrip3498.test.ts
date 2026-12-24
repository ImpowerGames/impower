import { describe, expect, it } from "vitest";
import { programSession } from "@impower/sparkdown/test/program/programHarness";
import type { ProgramRoot, SequenceRow } from "@impower/sparkdown/src/program/ProgramRoot";
import { addressOf, blockCount, chunkId, codeWords } from "@impower/sparkdown/src/program/ProgramChunk";
import type { Game } from "../../src/game/core/classes/Game";
import { gameUnderTest } from "../harness/gameUnderTest";

const SOURCE = `-> start
scene start
  First.
  if true then
    Calm.
  end
  choose
    * [Stay]
      Stayed.
    * [Go]
      Went.
  end
  Last.
end
`;

const newGame = (program: unknown) =>
  gameUnderTest({
    program,
    now: () => 0,
    setTimeout: (fn: () => void) => {
      fn();
      return 0;
    },
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
  } as never);

const instructionAddresses = (root: ProgramRoot): number[] => {
  const out: number[] = [];
  const visit = (row: SequenceRow) => {
    for (const chunk of row.arrays.chunks) {
      for (let offset = 0; offset < codeWords(chunk); offset += 2) {
        out.push(addressOf(chunkId(chunk), offset));
      }
      for (let k = 0; k < blockCount(chunk); k += 1) {
        const body = root.body(chunk, k);
        if (body) visit(body);
      }
    }
  };
  for (const row of root.flowSequences()) visit(row);
  return out;
};

const answers = (game: Game, addresses: readonly number[]) => {
  const executed = (game as any)._runner._runtimeState.pathsExecutedThisFrame;
  return addresses.map((address) => executed.has(address));
};

const roundTrip = (game: Game, addresses: number[]) => {
  const saves = (game as any)._saves;
  const placed = new Set(saves.placedExecuted(saves.durableExecuted(addresses)));
  return addresses.map((address) => placed.has(address));
};

describe("a checkpoint load keeps the executed-address answers (I-3498)", () => {
  it("answers pathsExecutedThisFrame.has as when the checkpoint was taken, for every instruction address", () => {
    const session = programSession(SOURCE, (compiler) => compiler.configure({ seedBuiltinsIntoStory: true }));
    const addresses = instructionAddresses(session.root);
    const game = newGame(session.program);
    game.vm.run();
    game.checkpoint();
    const taken = game.newestCheckpoint()!;
    const checkpoint = { ...taken, runtime: { ...taken.runtime, pe: [...addresses, 1e9] } };
    expect(game.loadCheckpoint(checkpoint)).toBe(true);
    expect(answers(game, addresses)).toEqual(addresses.map(() => true));
    expect(answers(game, [1e9])).toEqual([false]);
  });

  it("drops the same addresses the saved-form round trip drops, after an edit", () => {
    const session = programSession(SOURCE, (compiler) => compiler.configure({ seedBuiltinsIntoStory: true }));
    const before = instructionAddresses(session.root);
    const game = newGame(session.program);
    game.vm.run();
    game.checkpoint();
    const taken = game.newestCheckpoint()!;
    session.edit("    Calm.", "    Calm and still.");
    game.updateProgram(session.program);
    const expected = roundTrip(game, before);
    expect(expected.some((kept) => !kept)).toBe(true);
    expect(expected.some((kept) => kept)).toBe(true);
    const checkpoint = { ...taken, runtime: { ...taken.runtime, pe: before } };
    expect(game.loadCheckpoint(checkpoint)).toBe(true);
    expect(answers(game, before)).toEqual(expected);
  });
});
