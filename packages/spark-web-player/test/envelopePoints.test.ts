import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Synth } from "@impower/spark-engine/src/game/modules/audio/types/Synth";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import {
  addEnvelopePoint,
  envelopePoints,
  nextEnvelopePoint,
  removeEnvelopePoint,
  setEnvelopePoint,
} from "../src/synth/envelopePointOperations";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureSynthPreview } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { InspectSynthMessage, synthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { recordAt } from "../src/synth/fieldSources";
import { restorableValues, switchModulator } from "../src/synth/synthFieldOperations";
import { SynthInspector, type SynthEditor } from "../src/synth/SynthInspector";
import { positionAfter, type SynthPreviewState } from "../src/synth/SynthPreviewController";
import { setup, story, uri } from "./synthFieldHarness";
import { createPlayerHarness, MAIN_URI } from "./worker/playerHarness";

const typewriter = readFileSync(
  resolve(__dirname, "../../spark-engine/test/game/modules/audio/fixtures/story_key.sd"),
  "utf8",
).replace(/\r\n/g, "\n");

const SAMPLE_RATE = 48_000;
const LINE = 3;

async function seededRender(synth: Record<string, unknown>) {
  vi.resetModules();
  const { renderSynthOneShot } = await import("@impower/spark-engine/src/game/modules/audio/utils/renderSynthOneShot");
  const buffer = renderSynthOneShot(structuredClone(synth) as unknown as Synth, SAMPLE_RATE);
  return { sound: buffer.soundBuffer, volume: buffer.volumeBuffer };
}

const largestDifference = (a: Float32Array, b: Float32Array) => {
  expect(a.length).toBe(b.length);
  let largest = 0;
  for (let i = 0; i < a.length; i++) largest = Math.max(largest, Math.abs(a[i]! - b[i]!));
  return largest;
};

const local = (state: ReturnType<ReturnType<typeof setup>["state"]>) => state?.target.fields?.["envelope.points"] != null;

describe("envelope points in the synth inspector", () => {
  it("writes Typewriter's point 7 as 48.125 ms and 52.5% and compiles to the sound the inspector shows", async () => {
    const { controller, applied, start, state, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    let points = envelopePoints(state()!.target.synth);
    expect(points).toHaveLength(10);
    expect(points[6]).toEqual({ time: 0.046, level: 0.91 });

    expect(await controller.commit(setEnvelopePoint(points, local(state()), 6, "time", 0.048125))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await controller.select({ uri, line: LINE });
    points = envelopePoints(state()!.target.synth);
    expect(await controller.commit(setEnvelopePoint(points, local(state()), 6, "level", 0.525))).toBe(true);
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
    expect(applied.map(({ edits }) => edits.length)).toEqual([1, 1]);
    expect(text()).toBe(story + typewriter.replace("{ time = 0.046, level = 0.91 }", "{ time = 0.048125, level = 0.525 }"));

    const shown = state()!.draft!.synth;
    await controller.select({ uri, line: LINE });
    const compiled = state()!.target.synth!;
    expect(envelopePoints(compiled)[6]).toEqual({ time: 0.048125, level: 0.525 });
    const inspector = await seededRender(shown);
    const script = await seededRender(compiled);
    expect(largestDifference(inspector.sound, script.sound)).toBe(0);
    expect(largestDifference(inspector.volume, script.volume)).toBe(0);
  });

  it("adds a point between two existing points without changing the curve", async () => {
    const { controller, state, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    const before = state()!.target.synth!;
    const points = envelopePoints(before);
    expect(nextEnvelopePoint(before["envelope"], points, 5)).toEqual({ index: 4, point: { time: 0.029, level: 0.07 } });

    expect(await controller.commit(addEnvelopePoint(before["envelope"], points, true, 5))).toBe(true);
    expect(text()).toContain("      { time = 0.023, level = 0.105 },\n      { time = 0.029, level = 0.07 },\n      { time = 0.035, level = 0.035 },");
    await controller.select({ uri, line: LINE });
    const after = state()!.target.synth!;
    expect(envelopePoints(after)).toHaveLength(11);
    const was = await seededRender(before);
    const now = await seededRender(after);
    expect(largestDifference(was.volume, now.volume)).toBeLessThan(1e-6);
    expect(largestDifference(was.sound, now.sound)).toBeLessThan(1e-6);
  });

  it("removes a point, then the last local override, and adds a first point again", async () => {
    const source = story + `define tap as synth with
  envelope = {
    attack = 0.002,
    points = { { time = 0, level = 1 }, { time = 0.02, level = 0.5 } }
  }
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: LINE });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0))).toBe(true);
    expect(text()).toContain("points = { { time = 0.02, level = 0.5 } }");
    await controller.select({ uri, line: LINE });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), local(state()), 0))).toBe(true);
    expect(text()).toBe(story + "define tap as synth with\n  envelope = {\n    attack = 0.002,\n  }\nend\n");
    await controller.select({ uri, line: LINE });
    expect(local(state())).toBe(false);
    expect(envelopePoints(state()!.target.synth)).toEqual([]);

    const synth = state()!.target.synth!;
    expect(await controller.commit(addEnvelopePoint(synth["envelope"], [], false, 5))).toBe(true);
    expect(text()).toBe(story + "define tap as synth with\n  envelope = {\n    attack = 0.002,\n    points = { { time = 0, level = 1 } },\n  }\nend\n");
  });

  it("copies inherited points into a local override and removing it exposes them again", async () => {
    const source = story + `define base as synth with
  envelope = { points = { { time = 0, level = 1 }, { time = 0.01, level = 0.5 } } }
end
define child as base with
  volume = 0.4
end
`;
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: 6 });
    expect(local(state())).toBe(false);
    const inherited = envelopePoints(state()!.target.synth);
    expect(inherited).toHaveLength(2);
    expect(await controller.commit(setEnvelopePoint(inherited, false, 1, "level", 0.25))).toBe(true);
    expect(text()).toContain("define child as base with\n  volume = 0.4\n  envelope = { points = { { time = 0, level = 1 }, { time = 0.01, level = 0.25 } } }\nend");
    await controller.select({ uri, line: 6 });
    expect(local(state())).toBe(true);
    const change = removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0);
    expect(await controller.commit(change)).toBe(true);
    await controller.select({ uri, line: 6 });
    expect(await controller.commit(removeEnvelopePoint(envelopePoints(state()!.target.synth), true, 0))).toBe(true);
    await controller.select({ uri, line: 6 });
    expect(text()).toBe(source);
    expect(envelopePoints(state()!.target.synth)).toEqual(inherited);
  });

  it("moves the caret's line with an edit above it so the same record stays highlighted", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    expect(state()?.line).toBe(LINE + 16);
    const above = { line: LINE + 14, character: 0 };
    controller.invalidate(uri, [{ range: { start: above, end: above }, text: "      { time = 0.029, level = 0.07 },\n" }], 2);
    expect(state()?.line).toBe(LINE + 17);
    expect(controller.selection).toEqual({ uri, line: LINE + 17 });
    const removed = { start: { line: LINE + 13, character: 0 }, end: { line: LINE + 15, character: 0 } };
    controller.invalidate(uri, [{ range: removed, text: "" }], 3);
    expect(state()?.line).toBe(LINE + 15);
  });

  it("leaves the script and audio alone for a cancelled source drag and a stale document", async () => {
    const { controller, applied, start, state, type, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE });
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: 0.5 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(envelopePoints(state()!.draft!.synth)[6]).toEqual({ time: 0.046, level: 0.5 });
    controller.draftField({ uri, line: LINE + 16, path: "envelope.points.6.level", value: null });
    expect(state()?.draft).toBeUndefined();

    const points = envelopePoints(state()!.target.synth);
    type(text().replace("A coin.", "A key."));
    expect(await controller.commit(setEnvelopePoint(points, true, 6, "level", 0.5))).toBe(false);
    expect(state()?.message).toBe("The script changed before the edit could be applied.");
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("lists every point as a numbered row, follows the caret and refuses invalid input at its field", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const commit = vi.fn<SynthEditor["commit"]>(async () => true);
    const editor: SynthEditor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit, restorable: () => undefined };
    const container = document.createElement("div");
    document.body.append(container);
    act(() => render(h(SynthInspector, { state: state()!, editor, onPlay() {}, onBack() {} }), container));
    const list = container.querySelector('[data-records="synth-envelope-points"]')!;
    expect(list.querySelector(".synth-records-toggle")?.textContent).toBe("Envelope points(10)");
    const rows = [...list.querySelectorAll<HTMLElement>("[data-record-row]")];
    expect(rows.map((row) => [...row.querySelectorAll("input")].map((input) => input.value))).toEqual([
      ["0", "100"], ["11", "100"], ["12", "36"], ["23", "10.5"], ["35", "3.5"],
      ["45", "3.5"], ["46", "91"], ["55", "91"], ["58", "17"], ["69", "0"],
    ]);
    expect(rows.map((row) => row.hasAttribute("data-active"))).toEqual(rows.map((_, index) => index === 6));
    const level = rows[6]!.querySelector<HTMLInputElement>('[data-record-field="level"]')!;
    expect(level.getAttribute("aria-label")).toBe("Point 7 level (%)");
    expect(rows[6]!.querySelector(".synth-record-remove")?.getAttribute("aria-label")).toBe("Remove envelope point 7");

    for (const typed of ["abc", "150", "-1"]) {
      act(() => {
        level.value = typed;
        level.dispatchEvent(new Event("change"));
      });
      expect(level.value).toBe("91");
    }
    expect(commit).not.toHaveBeenCalled();
    expect(level.value).toBe("91");
    expect(rows[6]!.querySelector(".synth-record-note")?.textContent).toBe("Enter a level between 0 and 100 %.");

    level.value = "52.5";
    level.dispatchEvent(new Event("change"));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0]![0]).toMatchObject({
      operations: [{ kind: "set", path: ["envelope", "points", "6", "level"], value: 0.525 }],
    });
    act(() => render(null, container));
    container.remove();
  });

  it("highlights the record under the caret's column when records share a line", async () => {
    const inline = story + `define tap as synth with
  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } } }
end
`;
    const { controller, state } = setup(inline);
    const line = LINE + 1;
    const second = inline.split("\n")[line]!.indexOf("0.046");
    await controller.select({ uri, line, character: second });
    const fields = state()!.target.fields;
    expect(recordAt(fields, "envelope.points", line, second)).toBe(1);
    expect(recordAt(fields, "envelope.points", line, inline.split("\n")[line]!.indexOf("0.045"))).toBe(0);
    expect(recordAt(fields, "envelope.points", line, 2)).toBe(0);
    expect(recordAt(fields, "envelope.points", line)).toBe(0);
    expect(state()).toMatchObject({ line, character: second });

    const at = { line, character: inline.split("\n")[line]!.indexOf("{ time = 0.045") };
    controller.invalidate(uri, [{ range: { start: at, end: at }, text: "{ time = 0.02, level = 0.1 }, " }], 2);
    expect(state()).toMatchObject({ line, character: second + "{ time = 0.02, level = 0.1 }, ".length });
    expect(positionAfter({ line: 4, character: 9 }, [{ range: { start: { line: 4, character: 2 }, end: { line: 4, character: 2 } }, text: "a\nbc" }]))
      .toEqual({ line: 5, character: 9 });
  });

  it("renders the highlight on the record under the caret's column", async () => {
    const inline = story + `define tap as synth with
  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } } }
end
`;
    const { controller, state } = setup(inline);
    const line = LINE + 1;
    const container = document.createElement("div");
    document.body.append(container);
    const active = () => container.querySelector("[data-record-row][data-active]")?.getAttribute("data-record-row");
    for (const [needle, row] of [["0.046", "1"], ["0.045", "0"]] as const) {
      await controller.select({ uri, line, character: inline.split("\n")[line]!.indexOf(needle) });
      act(() => render(h(SynthInspector, { state: state()!, onPlay() {}, onBack() {} }), container));
      expect(active()).toBe(row);
    }
    act(() => render(null, container));
    container.remove();
  });

  it("highlights the record under a caret column the host sends when the preview opens", async () => {
    const line = 4;
    const text = story + `define tap as synth with
  envelope = { points = { { time = 0.045, level = 0.035 }, { time = 0.046, level = 0.91 } } }
end
`;
    const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line: 1 } });
    try {
      await player.compile();
      player.controller.registerProtocolHandlers();
      Object.assign(player.workspace, {
        inspectSynth: async (point: { uri: string; line: number }) =>
          synthLookupResult(await player.page.sendRequest(InspectSynthMessage, point)),
      });
      const character = text.split("\n")[line]!.indexOf("0.046");
      sendProtocolMessage(ConfigureSynthPreview.notification({
        visible: true, followsCursor: true, playInspectorAudio: false, caret: { uri: MAIN_URI, line, character },
      }));
      const synth = (player.controller as unknown as { _synth: { state: SynthPreviewState | null } })._synth;
      await vi.waitFor(() => expect(synth.state?.target.synth).toBeDefined());
      expect(synth.state).toMatchObject({ line, character });
      expect(recordAt(synth.state!.target.fields, "envelope.points", line, synth.state!.character)).toBe(1);
    } finally {
      player.dispose();
    }
  }, 120_000);

  it("switches an arpeggio with tones off and on again and writes its tones back as a list", async () => {
    const source = story + "define tap as synth with\n  arpeggio = { on = true, rate = 8, tones = { 1, 2 } }\nend\n";
    const { controller, state, text } = setup(source);
    await controller.select({ uri, line: LINE });
    expect(await controller.commit(switchModulator("arpeggio", false, state()!.target.inherited, state()!.target.fields))).toBe(true);
    expect(text()).not.toContain("arpeggio");
    await controller.select({ uri, line: LINE });
    const restore = controller.restorable("arpeggio");
    expect(restore).toEqual({ "arpeggio.rate": 8, "arpeggio.tones": [1, 2] });
    expect(await controller.commit(switchModulator("arpeggio", true, state()!.target.inherited, state()!.target.fields, restore))).toBe(true);
    expect(text()).toContain("arpeggio = { on = true, rate = 8, tones = { 1, 2 } }");
    expect(restorableValues("arpeggio", {
      "arpeggio.tones": { kind: "list", range: state()!.target.range },
      "arpeggio.tones.0": { kind: "literal", value: 1, range: state()!.target.range },
      "arpeggio.tones.1": { kind: "expression", range: state()!.target.range },
    })).toEqual({});
  });

  it("adds a point at the level the engine plays, clamping authored levels outside 0 to 1", () => {
    const envelope = { offset: 0, attack: 0.01, decay: 0, sustain: 0.09, release: 0 };
    expect(nextEnvelopePoint(envelope, [{ time: 0, level: 2 }, { time: 0.1, level: 0 }], 5))
      .toEqual({ index: 1, point: { time: 0.05, level: 0.5 } });
    expect(nextEnvelopePoint(envelope, [{ time: -0.02, level: -1 }, { time: 0.1, level: 1 }], 5))
      .toEqual({ index: 1, point: { time: 0.05, level: 0.5 } });
  });

  it("keeps the list collapsed while the caret stays on a record and opens it for the next record", async () => {
    const { controller, state } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const container = document.createElement("div");
    document.body.append(container);
    const show = () => act(() => render(h(SynthInspector, { state: state()!, onPlay() {}, onBack() {} }), container));
    show();
    const toggle = () => container.querySelector<HTMLButtonElement>(".synth-records-toggle")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    act(() => toggle().click());
    show();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".synth-records-table")?.hasAttribute("hidden")).toBe(true);

    await controller.select({ uri, line: LINE + 17 });
    show();
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[data-record-row][data-active]")?.getAttribute("data-record-row")).toBe("7");
    act(() => render(null, container));
    container.remove();
  });

  it("names a misspelled point property and lists the points again once it is fixed", async () => {
    const { controller, state, type, text } = setup(story + typewriter);
    await controller.select({ uri, line: LINE + 16 });
    const valid = text();
    for (const wrong of ["volume = 0.91", "lelevel = 0.91"]) {
      type(valid.replace("{ time = 0.046, level = 0.91 }", `{ time = 0.046, ${wrong} }`));
      await controller.select({ uri, line: LINE + 16 });
      expect(state()?.target.synth).toBeUndefined();
      expect(state()?.target.diagnostic).toBe("envelope.points[7].level expects a finite number.");
      expect(state()?.message).toBe("envelope.points[7].level expects a finite number.");
    }
    type(valid);
    await controller.select({ uri, line: LINE + 16 });
    expect(state()?.target.diagnostic).toBeUndefined();
    expect(envelopePoints(state()!.target.synth)).toHaveLength(10);
  });
});
