import { randomizer } from "@impower/spark-engine/src/game/core/utils/randomizer";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import {
  addArpeggioStep,
  arpeggioSteps,
  clearArpeggioStep,
  moveArpeggioStep,
  removeArpeggioStep,
  setArpeggioStep,
} from "../src/synth/arpeggioStepOperations";
import { rollChange, rollSynth } from "../src/synth/rollSynth";
import { switchModulator } from "../src/synth/synthFieldOperations";
import { SynthInspector, type SynthEditor } from "../src/synth/SynthInspector";
import type { SynthCommit } from "../src/synth/SynthPreviewController";
import { setup, story, uri } from "./synthFieldHarness";
import { expectSameSound, family } from "./synthRollHarness";

const LINE = 3;

const chime = `define chime as synth with
  shape = "sine"
  arpeggio = {
    on = true,
    rate = 12,
    steps = {
      { tone = 0 },
      -- the quiet triangle note
      { tone = 4, level = 0.65, shape = "triangle" }, -- soft
      { tone = 7 }
    }
  }
end
`;

type Harness = ReturnType<typeof setup>;

const steps = (harness: Harness) => arpeggioSteps(harness.state()!.target.synth);

const local = (harness: Harness) => harness.state()?.target.fields?.["arpeggio.steps"] != null;

async function commitAndRecompile(harness: Harness, change: SynthCommit, plays: number) {
  expect(await harness.controller.commit(change)).toBe(true);
  await vi.waitFor(() => expect(harness.start).toHaveBeenCalledTimes(plays));
  const shown = harness.state()!.draft!.synth;
  await harness.controller.select({ uri, line: LINE });
  await expectSameSound(shown, harness.state()!.target.synth!);
}

function mount(harness: Harness, editor?: SynthEditor) {
  const container = document.createElement("div");
  document.body.append(container);
  const show = () => act(() => render(h(SynthInspector, { state: harness.state()!, editor, onPlay() {}, onBack() {} }), container));
  show();
  const list = () => container.querySelector('[data-records="synth-arpeggio-steps"]')!;
  const rows = () => [...list().querySelectorAll<HTMLElement>("[data-record-row]")];
  const unmount = () => {
    act(() => render(null, container));
    container.remove();
  };
  return { container, show, list, rows, unmount };
}

describe("arpeggio steps in the synth inspector", { timeout: 120_000 }, () => {
  it("changes, moves, clears and removes the quiet triangle note as single edits that compile to the sound the inspector plays", async () => {
    const harness = setup(story + chime);
    const { controller, applied, text } = harness;
    await controller.select({ uri, line: LINE });
    expect(steps(harness)).toEqual([{ tone: 0 }, { tone: 4, level: 0.65, shape: "triangle" }, { tone: 7 }]);

    await commitAndRecompile(harness, setArpeggioStep(steps(harness), true, 1, "level", 0.3), 1);
    expect(text()).toBe(story + chime.replace("level = 0.65", "level = 0.30"));

    await commitAndRecompile(harness, moveArpeggioStep(steps(harness), true, 1, 2), 2);
    expect(text()).toBe(story + chime.replace("level = 0.65", "level = 0.30").replace(
      '      { tone = 4, level = 0.30, shape = "triangle" }, -- soft\n      { tone = 7 }\n',
      '      { tone = 7 },\n      { tone = 4, level = 0.30, shape = "triangle" } -- soft\n',
    ));
    expect(steps(harness)).toEqual([{ tone: 0 }, { tone: 7 }, { tone: 4, level: 0.3, shape: "triangle" }]);

    await commitAndRecompile(harness, clearArpeggioStep(steps(harness), true, 2, "shape"), 3);
    expect(text()).toContain("      { tone = 4, level = 0.30 } -- soft\n");
    expect(steps(harness)[2]).toEqual({ tone: 4, level: 0.3 });

    await commitAndRecompile(harness, removeArpeggioStep(steps(harness), true, 2), 4);
    expect(steps(harness)).toEqual([{ tone: 0 }, { tone: 7 }]);
    expect(text()).toContain("-- the quiet triangle note");
    expect(text()).not.toContain("tone = 4");

    expect(applied.map(({ label }) => label)).toEqual([
      "Change arpeggio step 2 level",
      "Move arpeggio step 2 down",
      "Clear arpeggio step 3 shape",
      "Remove arpeggio step 3",
    ]);
    expect(applied.every(({ edits }) => edits.length > 0)).toBe(true);
  });

  it("keeps a silent step and a cleared step in their places, and writes an empty list when the last step goes", async () => {
    const source = story + `define tick as synth with
  arpeggio = { on = true, steps = { { tone = 0 }, { tone = 5 } } }
end
`;
    const harness = setup(source);
    await harness.controller.select({ uri, line: LINE });
    await commitAndRecompile(harness, setArpeggioStep(steps(harness), true, 1, "level", 0), 1);
    expect(harness.text()).toContain("steps = { { tone = 0 }, { tone = 5, level = 0 } }");
    await commitAndRecompile(harness, clearArpeggioStep(steps(harness), true, 0, "tone"), 2);
    expect(harness.text()).toContain("steps = { {}, { tone = 5, level = 0 } }");
    expect(steps(harness)).toEqual([{}, { tone: 5, level: 0 }]);
    await commitAndRecompile(harness, removeArpeggioStep(steps(harness), true, 1), 3);
    await commitAndRecompile(harness, removeArpeggioStep(steps(harness), true, 0), 4);
    expect(harness.text()).toContain("steps = {} }");
    expect(steps(harness)).toEqual([]);
    await commitAndRecompile(harness, addArpeggioStep(steps(harness), true), 5);
    expect(harness.text()).toContain("steps = { {} } }");
    expect(steps(harness)).toEqual([{}]);
  });

  it("removes the only step when its tone is calculated", async () => {
    const source = story + `define tick as synth with
  arpeggio = { on = true, steps = { { tone = 2 + 2 } } }
end
`;
    const harness = setup(source);
    await harness.controller.select({ uri, line: LINE });
    expect(await harness.controller.commit(removeArpeggioStep(steps(harness), true, 0))).toBe(true);
    expect(harness.text()).toBe(source.replace("steps = { { tone = 2 + 2 } }", "steps = {}"));
    expect(harness.state()?.message).toBeUndefined();
  });

  it("brings back neutral steps and an empty step list when the arpeggio is switched off and on again", async () => {
    for (const written of ["steps = { {}, { tone = 4 } }", "steps = {}"]) {
      const arp = `define arp as synth with\n  arpeggio = { on = true, rate = 8, ${written} }\nend\n`;
      const harness = setup(story + arp);
      const target = () => harness.state()!.target;
      await harness.controller.select({ uri, line: LINE });
      expect(await harness.controller.commit(switchModulator("arpeggio", false, target().inherited, target().fields))).toBe(true);
      expect(harness.text()).not.toContain("arpeggio");
      await harness.controller.select({ uri, line: LINE });
      const restore = harness.controller.restorable("arpeggio");
      expect(await harness.controller.commit(switchModulator("arpeggio", true, target().inherited, target().fields, restore))).toBe(true);
      expect(harness.text()).toMatch(/steps = \{/);
      await harness.controller.select({ uri, line: LINE });
      expect(steps(harness)).toEqual(written === "steps = {}" ? [] : [{}, { tone: 4 }]);
    }
  });

  it("copies inherited steps into the child with only their authored values", async () => {
    const source = story + `define base as synth with
  arpeggio = { on = true, steps = { { tone = 0 }, { tone = 4, shape = "triangle" } } }
end
define child as base with
  arpeggio = { rate = 20 }
end
`;
    const harness = setup(source);
    await harness.controller.select({ uri, line: 6 });
    expect(local(harness)).toBe(false);
    expect(steps(harness)).toEqual([{ tone: 0 }, { tone: 4, shape: "triangle" }]);
    expect(await harness.controller.commit(moveArpeggioStep(steps(harness), false, 1, 0))).toBe(true);
    expect(harness.text()).toContain('  arpeggio = { rate = 20, steps = { { tone = 4, shape = "triangle" }, { tone = 0 } } }\nend\n');
    await harness.controller.select({ uri, line: 6 });
    expect(local(harness)).toBe(true);
    expect(steps(harness)).toEqual([{ tone: 4, shape: "triangle" }, { tone: 0 }]);
  });

  it("moves a calculated tone with its expression and keeps it read-only at its row", async () => {
    const source = story + `define tick as synth with
  arpeggio = { on = true, steps = { { tone = 0 }, { tone = 2 + 2, level = 0.5 } } }
end
`;
    const harness = setup(source);
    await harness.controller.select({ uri, line: LINE });
    const view = mount(harness, harness.controller);
    const tone = view.rows()[1]!.querySelector<HTMLInputElement>('[data-record-field="tone"]')!;
    expect(tone.disabled).toBe(true);
    expect(tone.value).toBe("4");
    expect(view.rows()[1]!.querySelector(".synth-record-note")?.textContent).toBe("Tone: Calculated on line 5. Edit it in the script.");
    expect(view.rows()[1]!.querySelector<HTMLInputElement>('[data-record-field="level"]')!.disabled).toBe(false);
    view.unmount();
    expect(await harness.controller.commit(moveArpeggioStep(steps(harness), true, 1, 0))).toBe(true);
    expect(harness.text()).toContain("steps = { { tone = 2 + 2, level = 0.5 }, { tone = 0 } }");
  });

  it("leaves the script and audio alone for a cancelled source drag and a stale document", async () => {
    const harness = setup(story + chime);
    const { controller, applied, start, state, type, text } = harness;
    await controller.select({ uri, line: LINE });
    controller.draftField({ uri, line: LINE + 8, path: "arpeggio.steps.1.tone", value: 5 });
    await vi.waitFor(() => expect(state()?.draft?.audio).toBeDefined());
    expect(arpeggioSteps(state()!.draft!.synth)[1]).toEqual({ tone: 5, level: 0.65, shape: "triangle" });
    controller.draftField({ uri, line: LINE + 8, path: "arpeggio.steps.1.tone", value: null });
    expect(state()?.draft).toBeUndefined();

    const before = steps(harness);
    type(text().replace("A coin.", "A chime."));
    expect(await controller.commit(moveArpeggioStep(before, true, 1, 2))).toBe(false);
    expect(state()?.message).toBe("The script changed before the edit could be applied.");
    expect(applied).toHaveLength(0);
    expect(start).not.toHaveBeenCalled();
  });

  it("lists each step as a numbered row with authored values, effective defaults as placeholders and labelled controls", async () => {
    const harness = setup(story + chime);
    await harness.controller.select({ uri, line: LINE + 8 });
    const commit = vi.fn<SynthEditor["commit"]>(async () => true);
    const editor: SynthEditor = { beginGesture() {}, draftValues() {}, cancelDraft() {}, commit, restorable: () => undefined };
    const view = mount(harness, editor);
    expect(view.list().querySelector(".synth-records-toggle")?.textContent).toBe("Arpeggio steps(3)");
    expect([...view.list().querySelectorAll('.synth-record-head [role="columnheader"]')].map((cell) => cell.textContent))
      .toEqual(["#", "Tone", "Level (%)", "Phase", "Shape", ""]);
    const fields = (row: HTMLElement) => [...row.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-record-field]")];
    expect(view.rows().map((row) => fields(row).map((field) => field.value))).toEqual([
      ["0", "", "", ""],
      ["4", "65", "", "triangle"],
      ["7", "", "", ""],
    ]);
    expect(fields(view.rows()[0]!).slice(0, 3).map((field) => (field as HTMLInputElement).placeholder)).toEqual(["0", "100", "0"]);
    expect(view.rows()[0]!.querySelector('[data-record-field="shape"] option[value=""]')?.textContent).toBe("Sine (synth)");
    expect(view.rows().map((row) => row.hasAttribute("data-active"))).toEqual([false, true, false]);
    expect(fields(view.rows()[1]!).map((field) => field.getAttribute("aria-label"))).toEqual([
      "Step 2 tone (semitones)", "Step 2 level (%)", "Step 2 phase", "Step 2 shape",
    ]);
    const buttons = (row: HTMLElement) => [...row.querySelectorAll<HTMLButtonElement>(".synth-record-actions button")]
      .map((button) => [button.getAttribute("aria-label"), button.disabled]);
    expect(buttons(view.rows()[0]!)).toEqual([
      ["Move arpeggio step 1 up", true], ["Move arpeggio step 1 down", false], ["Remove arpeggio step 1", false],
    ]);
    expect(buttons(view.rows()[2]!)[1]).toEqual(["Move arpeggio step 3 down", true]);

    const target = harness.state()!.target;
    const made = () => {
      const last = commit.mock.calls.at(-1)![0];
      return typeof last === "function" ? last({ synth: target.synth!, target }) : last;
    };
    const level = view.rows()[1]!.querySelector<HTMLInputElement>('[data-record-field="level"]')!;
    for (const typed of ["abc", "150", "-1"]) {
      act(() => {
        level.value = typed;
        level.dispatchEvent(new Event("change"));
      });
      expect(level.value).toBe("65");
    }
    expect(commit).not.toHaveBeenCalled();
    expect(view.rows()[1]!.querySelector(".synth-record-note")?.textContent).toBe("Enter a level between 0 and 100 %, or clear it.");

    level.value = "";
    level.dispatchEvent(new Event("change"));
    expect(made()).toMatchObject({ operations: [{ kind: "reset", path: ["arpeggio", "steps", "1", "level"] }] });
    const shape = view.rows()[1]!.querySelector<HTMLSelectElement>('[data-record-field="shape"]')!;
    shape.value = "";
    shape.dispatchEvent(new Event("change"));
    expect(made()).toMatchObject({ operations: [{ kind: "reset", path: ["arpeggio", "steps", "1", "shape"] }] });
    const phase = view.rows()[2]!.querySelector<HTMLInputElement>('[data-record-field="phase"]')!;
    phase.value = "0";
    phase.dispatchEvent(new Event("change"));
    expect(made()).toMatchObject({ operations: [{ kind: "set", path: ["arpeggio", "steps", "2", "phase"], value: 0 }] });
    act(() => view.rows()[1]!.querySelector<HTMLButtonElement>('[data-record-move="down"]')!.click());
    expect(made()).toMatchObject({ operations: [{ kind: "move", path: ["arpeggio", "steps"], from: 1, to: 2 }] });
    view.unmount();
  });

  it("names sine as the synth's shape when the synth's shape is empty or unknown, as the engine plays it", async () => {
    for (const written of ['shape = ""', 'shape = "chirp"']) {
      const harness = setup(story + `define odd as synth with\n  ${written}\n  arpeggio = { on = true, steps = { { tone = 0 } } }\nend\n`);
      await harness.controller.select({ uri, line: LINE });
      const view = mount(harness);
      expect(view.rows()[0]!.querySelector('[data-record-field="shape"] option[value=""]')?.textContent).toBe("Sine (synth)");
      view.unmount();
    }
  });

  it("keeps keyboard focus on the moved step's control", async () => {
    const harness = setup(story + chime);
    await harness.controller.select({ uri, line: LINE });
    const view = mount(harness, harness.controller);
    const down = view.rows()[0]!.querySelector<HTMLButtonElement>('[data-record-move="down"]')!;
    down.focus();
    await act(async () => {
      down.click();
      await vi.waitFor(() => expect(harness.state()?.draft).toBeDefined(), { timeout: 15_000 });
    });
    await vi.waitFor(() => {
      view.show();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Move arpeggio step 2 down");
    }, { timeout: 15_000 });
    expect(harness.text()).toContain("      { tone = 4, level = 0.65, shape = \"triangle\" }, -- soft\n      -- the quiet triangle note\n      { tone = 0 },\n");
    view.unmount();
  }, 60_000);

  it("rolls a pitch family over authored steps into exactly the rolled records, and Undo and Redo bring them back without a new draw", async () => {
    const source = story + `define coin as synth with
  arpeggio = { on = true, steps = { { level = 0.5, shape = "triangle" }, { tone = 3 }, { phase = 0.25 } } }
end
`;
    const harness = setup(source);
    const { controller, text, type, notice, start } = harness;
    await controller.select({ uri, line: LINE });
    const defaults = harness.state()!.target.defaults!;
    const draws = vi.fn(randomizer(11));
    expect(await controller.commit((view) => rollChange(family("coin"), view, draws))).toBe(true);
    const expected = rollSynth("coin", defaults, randomizer(11)) as { arpeggio: { steps: Record<string, unknown>[] } };
    const rolled = expected.arpeggio.steps;
    expect(rolled).toHaveLength(2);
    expect(text()).toContain(`steps = { ${rolled.map((step) => `{ tone = ${step["tone"]} }`).join(", ")} }`);
    for (const retired of ["tones", "levels", "phases", "shapes"]) expect(text()).not.toMatch(new RegExp(`\\b${retired}\\b`));
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await controller.select({ uri, line: LINE });
    expect(steps(harness)).toEqual(rolled);
    await expectSameSound(harness.state()!.target.synth!, expected);
    const after = text();
    const calls = draws.mock.calls.length;
    type(source);
    notice();
    type(after);
    notice();
    await controller.select({ uri, line: LINE });
    expect(steps(harness)).toEqual(rolled);
    expect(draws.mock.calls.length).toBe(calls);
    expect(start).toHaveBeenCalledTimes(1);
  });
});
