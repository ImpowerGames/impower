import { describe, expect, it, vi } from "vitest";
import type { SynthPreviewPoint } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import type { RenderSynthResult } from "../src/main/workers/messages/RenderSynthMessage";
import { SynthPreviewController, type SynthCommand, type SynthSelectionResult } from "../src/synth/SynthPreviewController";

const MAIN = "file:///main.sd";
const PALETTE = "file:///palette.sd";
const audio: RenderSynthResult = { samples: Float32Array.of(0, 0.25, 0), sampleRate: 48_000, envelope: [0, 1, 0], pitch: [440, 440] };
const target = (point: SynthPreviewPoint, name: string) => ({
  uri: point.uri,
  line: point.line,
  name,
  version: point.sourceVersion ?? 1,
  range: { start: { line: point.line, character: 0 }, end: { line: point.line + 2, character: 3 } },
  synth: { volume: 0.5 },
}) as unknown as SynthLookupResult;
const at = (line: number, text = "x") => ({ range: { start: { line, character: 0 }, end: { line, character: 0 } }, text });
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const open = () => {
  const lookups: { point: SynthPreviewPoint; resolve: (result: SynthLookupResult) => void }[] = [];
  const versions = new Map([[MAIN, 1], [PALETTE, 1]]);
  const resume = vi.fn();
  const controller = new SynthPreviewController({
    lookup: (point) => new Promise((resolve) => lookups.push({ point: { ...point }, resolve })),
    sourceVersion: (uri) => versions.get(uri),
    render: async () => audio,
    context: () => undefined,
    eligible: () => true,
    resume,
    change: vi.fn(),
  });
  const command = (line: number, uri = MAIN) => {
    let outcome: SynthSelectionResult | "unsettled" = "unsettled";
    const settled = controller.select({ uri, line, sourceVersion: versions.get(uri) }, true).then((result) => {
      outcome = result;
    });
    const record = controller.commands.at(-1)!;
    return { record, settled, outcome: () => outcome };
  };
  const answer = async (index: number, name = "bell") => {
    const lookup = lookups[index]!;
    lookup.resolve(target(lookup.point, name));
    await flush();
  };
  const answerUndefined = async (index: number) => {
    lookups[index]!.resolve(undefined);
    await flush();
  };
  const edit = (uri: string, ...changes: ReturnType<typeof at>[]) => {
    const version = versions.get(uri)! + 1;
    versions.set(uri, version);
    controller.invalidate(uri, changes, version);
  };
  const advanceHostOnly = (uri: string) => versions.set(uri, versions.get(uri)! + 1);
  return { controller, lookups, command, answer, answerUndefined, edit, advanceHostOnly, resume, versions };
};

type Fixture = ReturnType<typeof open>;
type Pending = { name: string; enter(f: Fixture, record: SynthCommand): Promise<void> };

const states: Pending[] = [
  { name: "awaiting its lookup", async enter() {} },
  {
    name: "parked while the window is blurred",
    async enter(f) {
      f.controller.blur();
      await f.answer(f.lookups.length - 1);
    },
  },
  {
    name: "parked behind its own source edit",
    async enter(f) {
      f.advanceHostOnly(MAIN);
      await f.answerUndefined(f.lookups.length - 1);
    },
  },
];

describe("an author synth command record", () => {
  for (const state of states) {
    describe(`while ${state.name}`, () => {
      const begin = async (f = open()) => {
        const first = f.command(2);
        await state.enter(f, first.record);
        expect(first.record.state).toBe("pending");
        if (state.name !== "awaiting its lookup") expect(first.record.parked).toBeTruthy();
        return { f, first };
      };
      const restoreFocus = (f: Fixture) => {
        if (state.name === "parked while the window is blurred") f.controller.focus();
      };

      it("advances in place through an edit below its declaration and is admitted at the new revision", async () => {
        const { f, first } = await begin();
        const before = f.lookups.length;
        if (state.name === "parked behind its own source edit") {
          f.controller.invalidate(MAIN, [at(9)], f.versions.get(MAIN));
        } else {
          f.edit(MAIN, at(9));
        }
        restoreFocus(f);
        expect(f.controller.commands).toEqual([first.record]);
        expect(first.record).toMatchObject({ state: "pending", parked: "source", point: { line: 2, sourceVersion: 2 } });
        expect(f.lookups.length).toBe(before);
        await f.answer(0);
        expect(first.record.state).toBe("pending");
        const compiling = f.controller.compiled({ [MAIN]: 1 });
        expect(f.lookups.length).toBe(before);
        await compiling;
        const loading = f.controller.compiled({ [MAIN]: 2 });
        expect(f.lookups.length).toBe(before + 1);
        let loaded = false;
        void loading.then(() => { loaded = true; });
        await flush();
        expect(loaded).toBe(false);
        await f.answer(f.lookups.length - 1);
        await loading;
        await first.settled;
        expect(first.record.state).toBe("admitted");
        expect(f.controller.selection).toBe(first.record.point);
        expect(first.outcome()).toBe(true);
      });

      it("retires through an edit that overlaps its declaration and ignores any late reply", async () => {
        const { f, first } = await begin();
        f.edit(MAIN, at(2));
        await first.settled;
        expect(first.record.state).toBe("retired");
        expect(first.outcome()).toBeUndefined();
        await f.answer(0);
        expect(f.controller.selection).toBeUndefined();
        expect(f.controller.commands).toEqual([]);
      });

      it("keeps its record and point through an edit to another script", async () => {
        const { f, first } = await begin();
        const point = first.record.point;
        f.edit(PALETTE, at(0));
        restoreFocus(f);
        expect(f.controller.commands).toEqual([first.record]);
        expect(first.record.point).toBe(point);
        if (state.name === "parked behind its own source edit") {
          expect(first.record).toMatchObject({ state: "pending", parked: "source" });
          return;
        }
        await f.answer(f.lookups.length - 1);
        await first.settled;
        expect(first.record.state).toBe("admitted");
      });

      it("is untouched by a refresh of the shown synth, as a compile performs", async () => {
        const f = open();
        const shown = f.command(0, PALETTE);
        await f.answer(0, "shown");
        await shown.settled;
        const { first } = await begin(f);
        const point = first.record.point;
        const before = f.lookups.length;
        const refresh = f.controller.select(f.controller.selection, true);
        expect(f.lookups.length).toBe(before + 1);
        await f.answer(f.lookups.length - 1, "shown");
        await refresh;
        expect(f.controller.commands).toEqual([first.record]);
        expect(first.record).toMatchObject({ state: "pending", point });
        expect(f.controller.selection).toBe(shown.record.point);
      });

      it("resumes after blur and focus without a new record", async () => {
        const { f, first } = await begin();
        f.controller.blur();
        const before = f.lookups.length;
        f.controller.focus();
        expect(f.controller.commands).toEqual([first.record]);
        if (state.name === "parked behind its own source edit") {
          expect(f.lookups.length).toBe(before);
          expect(first.record.parked).toBe("source");
          return;
        }
        if (state.name === "parked while the window is blurred") expect(f.lookups.length).toBe(before + 1);
        await f.answer(f.lookups.length - 1);
        await first.settled;
        expect(first.record.state).toBe("admitted");
      });

      it("retires when its script is deleted and survives the deletion of another script", async () => {
        const { f, first } = await begin();
        const other = f.command(0, PALETTE);
        f.controller.remove(PALETTE);
        await other.settled;
        expect(other.record.state).toBe("retired");
        expect(f.controller.commands).toEqual([first.record]);
        f.controller.remove(MAIN);
        await first.settled;
        expect(first.record.state).toBe("retired");
        expect(f.controller.commands).toEqual([]);
      });

      it.each(["Back", "caret move"])("retires on %s", async (action) => {
        const { f, first } = await begin();
        if (action === "Back") f.controller.clear();
        else f.controller.move({ uri: MAIN, line: 7 });
        await first.settled;
        expect(first.record.state).toBe("retired");
        expect(first.outcome()).toBeUndefined();
      });

      it("is retired when a newer command is admitted first", async () => {
        const { f, first } = await begin();
        restoreFocus(f);
        const newer = f.command(5);
        await f.answer(f.lookups.length - 1, "newer");
        await newer.settled;
        await first.settled;
        expect(first.record.state).toBe("retired");
        expect(newer.record.state).toBe("admitted");
        await f.answer(0);
        expect(f.controller.selection).toBe(newer.record.point);
      });
    });
  }

  it("admits a command made after the window blurred without waiting for focus", async () => {
    const f = open();
    f.controller.blur();
    const later = f.command(2);
    await f.answer(0);
    await later.settled;
    expect(later.record.state).toBe("admitted");
    expect(f.controller.selection).toBe(later.record.point);
  });

  it("is rejected when the compiler declines its current revision", async () => {
    const f = open();
    const first = f.command(2);
    await f.answerUndefined(0);
    await first.settled;
    expect(first.record.state).toBe("rejected");
    expect(f.controller.commands).toEqual([]);
  });

  it("rejects a command made against an older revision and retires it on the next edit", async () => {
    const f = open();
    f.advanceHostOnly(MAIN);
    const stale = f.controller.select({ uri: MAIN, line: 2, sourceVersion: 1 }, true);
    const record = f.controller.commands[0]!;
    expect(record.verified).toBe(false);
    await f.answerUndefined(0);
    await stale;
    expect(record.state).toBe("rejected");
    const second = f.controller.select({ uri: MAIN, line: 2, sourceVersion: 1 }, true);
    const unverified = f.controller.commands[0]!;
    f.edit(MAIN, at(9));
    await second;
    expect(unverified.state).toBe("retired");
  });

  it("settles each record once and in author order across interleaved replies", async () => {
    const f = open();
    const a = f.command(2);
    const b = f.command(5);
    const c = f.command(8);
    await f.answer(1, "b");
    await b.settled;
    await a.settled;
    expect([a.record.state, b.record.state, c.record.state]).toEqual(["retired", "admitted", "pending"]);
    await f.answer(0, "a");
    expect(f.controller.selection).toBe(b.record.point);
    await f.answer(2, "c");
    await c.settled;
    expect(c.record.state).toBe("admitted");
    expect(f.controller.selection).toBe(c.record.point);
  });

  it("waits for the answers of pending commands in a compiled program, and only those", async () => {
    const f = open();
    const main = f.command(2);
    f.command(0, PALETTE);
    let waited = false;
    const waiting = f.controller.compiled({ [MAIN]: 1 }).then(() => { waited = true; });
    await flush();
    expect(waited).toBe(false);
    await f.answer(0);
    await waiting;
    expect(main.record.state).toBe("admitted");
    expect(f.controller.commands.map(({ point }) => point.uri)).toEqual([PALETTE]);
  });
});
