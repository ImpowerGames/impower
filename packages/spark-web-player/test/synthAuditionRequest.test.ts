import type { InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/utils/synthInspection";
import { describe, expect, it, vi } from "vitest";
import { waitForVersion } from "../src/inspector/resolveDefinitionAt";
import { resolveSynthAudition, type SynthAuditionSource } from "../src/synth/resolveSynthAudition";
import { sharedRenders } from "../src/synth/sharedRenders";
import { coin, gateRenders, setup, story, uri } from "./synthFieldHarness";

const audio = { samples: Float32Array.of(0.04), sampleRate: 48_000, envelope: [0, 1], pitch: [440, 440] };
const parentUri = "file:///palette.sd";

function scripted(overrides: Partial<SynthAuditionSource> = {}) {
  const doc: { version: number; generation: number; parent: number | undefined } = { version: 2, generation: 1, parent: 1 };
  const compiled = (version: number, extra: Partial<NonNullable<InspectSynthResult>> = {}) => ({
    uri,
    version,
    name: "coin",
    parent: "synth",
    range: { start: { line: 3, character: 0 }, end: { line: 6, character: 3 } },
    synth: { envelope: { attack: 0.04 } },
    scripts: { [uri]: version, [parentUri]: 1 },
    ...extra,
  }) as NonNullable<InspectSynthResult>;
  const calls: string[] = [];
  const source: SynthAuditionSource = {
    version: (script) => (script === uri ? doc.version : script === parentUri ? doc.parent : undefined),
    generation: () => doc.generation,
    settled: async () => {},
    reached: async () => {
      calls.push("reached");
    },
    inspect: async (): Promise<SynthLookupResult> => {
      calls.push("inspect");
      return compiled(doc.version);
    },
    compile: async () => {
      calls.push("compile");
    },
    render: async () => {
      calls.push("render");
      return audio;
    },
    ...overrides,
  };
  return { doc, calls, source, compiled };
}

const edit = { uri, line: 4, version: 2, generation: 1, sampleRate: 48_000 };

describe("resolving a synth audition at an exact script version", () => {
  it("renders an edit whose version has compiled and reports the scripts it depends on", async () => {
    const { source, calls } = scripted();
    expect(await resolveSynthAudition(source, edit)).toMatchObject({ outcome: "ready", audio, scripts: { [uri]: 2, [parentUri]: 1 } });
    expect(calls).toEqual(["inspect", "render"]);
  });

  it("compiles an edit that has not compiled yet, then renders it", async () => {
    let compiledYet = false;
    const fake = scripted({
      inspect: async () => {
        fake.calls.push("inspect");
        return compiledYet ? fake.compiled(2) : { target: { ...fake.compiled(2), synth: undefined }, compileUri: uri };
      },
      compile: async () => {
        fake.calls.push("compile");
        compiledYet = true;
      },
    });
    expect(await resolveSynthAudition(fake.source, edit)).toMatchObject({ outcome: "ready" });
    expect(fake.calls).toEqual(["inspect", "compile", "inspect", "render"]);
  });

  it("waits once for an edit the workspace has not received yet", async () => {
    const fake = scripted({
      reached: async () => {
        fake.calls.push("reached");
        fake.doc.version = 2;
      },
    });
    fake.doc.version = 1;
    expect(await resolveSynthAudition(fake.source, edit)).toMatchObject({ outcome: "ready" });
    expect(fake.calls).toEqual(["reached", "inspect", "render"]);
  });

  it("supersedes an edit undone while its sound renders", async () => {
    const fake = scripted({
      render: async () => {
        fake.doc.version = 3;
        return audio;
      },
    });
    expect(await resolveSynthAudition(fake.source, edit)).toEqual({ outcome: "superseded" });
  });

  it("supersedes an edit whose script is reopened while it is inspected", async () => {
    const fake = scripted({
      inspect: async () => {
        fake.doc.generation = 2;
        return fake.compiled(2);
      },
    });
    expect(await resolveSynthAudition(fake.source, edit)).toEqual({ outcome: "superseded" });
  });

  it("supersedes an edit that a newer version replaced before it was inspected", async () => {
    const { source, doc, calls } = scripted();
    doc.version = 3;
    expect(await resolveSynthAudition(source, edit)).toEqual({ outcome: "superseded" });
    expect(calls).toEqual([]);
  });

  it("supersedes an edit whose parent changes or is deleted while its sound renders", async () => {
    const changed = scripted({
      render: async () => {
        changed.doc.parent = 2;
        return audio;
      },
    });
    expect(await resolveSynthAudition(changed.source, edit)).toEqual({ outcome: "superseded" });
    const deleted = scripted({
      render: async () => {
        deleted.doc.parent = undefined;
        return audio;
      },
    });
    expect(await resolveSynthAudition(deleted.source, edit)).toEqual({ outcome: "superseded" });
  });

  it("rejects a line with no synth, a synth with a diagnostic and an edit that never arrives", async () => {
    expect(await resolveSynthAudition(scripted({ inspect: async () => null }).source, edit)).toEqual({ outcome: "rejected" });
    const broken = scripted();
    broken.source.inspect = async () => broken.compiled(2, { diagnostic: "The synth definition is incomplete.", synth: undefined });
    expect(await resolveSynthAudition(broken.source, edit)).toEqual({ outcome: "rejected" });
    const late = scripted();
    late.doc.version = 1;
    expect(await resolveSynthAudition(late.source, edit)).toEqual({ outcome: "rejected" });
    expect(late.calls).toEqual(["reached"]);
  });
});

describe("waiting for an edit's version", () => {
  it("gives up after its bound and stops listening when the version never arrives", async () => {
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const startedAt = Date.now();
    await waitForVersion({ version: () => 1, generation: () => 1 }, subscribe, { uri, version: 2, generation: 1 }, 60);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(50);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("returns as soon as the version arrives and stops listening", async () => {
    const doc = { version: 1 };
    let wake!: () => void;
    const unsubscribe = vi.fn();
    const waiting = waitForVersion({ version: () => doc.version, generation: () => 1 }, (listener) => {
      wake = listener;
      return unsubscribe;
    }, { uri, version: 2, generation: 1 }, 5000);
    wake();
    doc.version = 2;
    wake();
    await waiting;
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe("sharing synth renders", () => {
  it("renders the same synth at the same rate once while it is in flight", async () => {
    let finish!: () => void;
    const render = vi.fn(async (_synth: unknown, sampleRate: number) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return sampleRate;
    });
    const shared = sharedRenders(render);
    const synth = { envelope: { attack: 0.04 } } as never;
    const first = shared(synth, 48_000);
    const second = shared({ envelope: { attack: 0.04 } } as never, 48_000);
    expect(render).toHaveBeenCalledTimes(1);
    finish();
    expect(await Promise.all([first, second])).toEqual([48_000, 48_000]);
    const later = shared(synth, 48_000);
    finish();
    await later;
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("synth audition requests in the preview", () => {
  it("plays an edit after its script compiled", async () => {
    const { controller, render, played, compiles, type, text } = setup();
    gateRenders(render);
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("played");
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    expect(compiles).not.toHaveBeenCalled();
  });

  it("compiles and plays an edit before the script compiled, with no synth shown", async () => {
    const { controller, render, played, compiles, state, type, text } = setup(undefined, { autoCompile: false });
    gateRenders(render);
    await controller.select({ uri, line: 1 });
    expect(state()).toBeNull();
    type(text().replace("attack = 0.010", "attack = 0.040"));
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("played");
    expect(compiles).toHaveBeenCalledTimes(1);
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
  });

  it("does not play an edit undone while its sound renders", async () => {
    const { controller, render, start, type, text } = setup();
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    const original = text();
    type(original.replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    type(original);
    controller.invalidate(uri, [{ text: original }], 3);
    gates.release(0.04);
    expect(await outcome).toBe("superseded");
    expect(start).not.toHaveBeenCalled();
  });

  it("plays only the newer of two auditions", async () => {
    const { controller, render, start, played, type, text } = setup();
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const first = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    type(text().replace("attack = 0.040", "attack = 0.050"));
    const second = controller.auditionField({ uri, line: 4, version: 3 });
    expect(await second).toBe("played");
    gates.release(0.04);
    expect(await first).toBe("superseded");
    expect(start).toHaveBeenCalledTimes(1);
    expect(played[0]![0]).toBeCloseTo(0.05, 5);
  });

  it("does not play an edit once a new drag begins while its sound renders", async () => {
    const { controller, render, start, type, text } = setup();
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    await controller.select({ uri, line: 4 });
    controller.draftValues({ "envelope.attack": 0.06 }, true);
    gates.release(0.04);
    expect(await outcome).toBe("superseded");
    expect(start).not.toHaveBeenCalled();
  });

  it("does not play an edit whose script is reopened while its sound renders", async () => {
    let generation = 1;
    const { controller, render, start, type, text } = setup(undefined, { generation: () => generation });
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    generation = 2;
    gates.release(0.04);
    expect(await outcome).toBe("superseded");
    expect(start).not.toHaveBeenCalled();
  });

  it("does not play an edit when the preview is hidden or Run starts while it renders", async () => {
    let eligible = true;
    const hidden = setup(undefined, { eligible: () => eligible });
    const gates = gateRenders(hidden.render);
    await hidden.controller.select({ uri, line: 4 });
    hidden.type(hidden.text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = hidden.controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(hidden.render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    eligible = false;
    gates.release(0.04);
    expect(await outcome).toBe("superseded");
    expect(hidden.start).not.toHaveBeenCalled();

    const run = setup();
    const runGates = gateRenders(run.render);
    await run.controller.select({ uri, line: 4 });
    run.type(run.text().replace("attack = 0.010", "attack = 0.040"));
    runGates.hold(0.04);
    const running = run.controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(run.render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    run.controller.clear();
    runGates.release(0.04);
    expect(await running).toBe("superseded");
    expect(run.start).not.toHaveBeenCalled();
  });

  it("does not play an edit when another script of its program changes while its sound renders", async () => {
    const palette = "file:///palette.sd";
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, render, start, state, type, text, retype } = setup(story + "define coin as plink with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
    });
    await controller.select({ uri, line: 3 });
    expect(state()?.target.scripts).toHaveProperty([palette]);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const renderNow = render.getMockImplementation()!;
    render.mockImplementation(async (synth, sampleRate) => {
      if (synth.volume === 0.4) await held;
      return renderNow(synth, sampleRate);
    });
    type(text().replace("volume = 0.3", "volume = 0.4"));
    const outcome = controller.auditionField({ uri, line: 3, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.volume === 0.4)).toBe(true));
    retype(palette, parent.replace("0.010", "0.030"));
    release();
    expect(await outcome).toBe("superseded");
    expect(start).not.toHaveBeenCalled();
  });

  it("plays a nudge on another synth while the preview stays on the one it shows", async () => {
    const bell = "define bell as synth with\n  envelope = { attack = 0.020 }\nend\n";
    const { controller, render, start, played, state, type, text } = setup(story + coin + bell);
    gateRenders(render);
    await controller.select({ uri, line: 8 });
    expect(state()?.target.name).toBe("bell");
    type(text().replace("attack = 0.010", "attack = 0.040"));
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("played");
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
    await controller.select({ uri, line: 8 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(state()?.target.name).toBe("bell");
  });

  it("does not play an edit whose parent changes while audio activates", async () => {
    const palette = "file:///palette.sd";
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    let activate!: () => void;
    const activation = new Promise<void>((resolve) => { activate = resolve; });
    const { controller, start, resume, type, text, retype } = setup(story + "define coin as plink with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
      activation,
    });
    await controller.select({ uri, line: 3 });
    type(text().replace("volume = 0.3", "volume = 0.4"));
    const outcome = controller.auditionField({ uri, line: 3, version: 2 });
    await vi.waitFor(() => expect(resume).toHaveBeenCalled());
    retype(palette, parent.replace("0.010", "0.030"));
    activate();
    expect(await outcome).toBe("superseded");
    expect(start).not.toHaveBeenCalled();
  });

  it("settles an edit as superseded when a new drag begins or audio is muted while audio activates", async () => {
    let activate!: () => void;
    const activation = new Promise<void>((resolve) => { activate = resolve; });
    const { controller, start, resume, type, text } = setup(undefined, { activation });
    await controller.select({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    const dragged = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
    controller.draftValues({ "envelope.attack": 0.05 }, true);
    expect(await Promise.race([dragged, new Promise((resolve) => setTimeout(() => resolve("pending"), 300))])).toBe("superseded");
    controller.cancelDraft();
    type(text().replace("attack = 0.040", "attack = 0.050"));
    const muted = controller.auditionField({ uri, line: 4, version: 3 });
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(2));
    controller.setAudio(false);
    expect(await Promise.race([muted, new Promise((resolve) => setTimeout(() => resolve("pending"), 300))])).toBe("superseded");
    activate();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(start).not.toHaveBeenCalled();
  });

  it("keeps an audition when a script it does not depend on is announced while it renders", async () => {
    const other = "file:///other.sd";
    const bell = "define bell as synth with\n  envelope = { attack = 0.020 }\nend\n";
    const { controller, render, start, type, text } = setup(undefined, { extra: [{ uri: other, text: bell }] });
    const gates = gateRenders(render);
    await controller.select({ uri: other, line: 1 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    controller.invalidate(other, [{ text: bell }], 2);
    gates.release(0.04);
    expect(await outcome).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("keeps an audition when the preview's pinned script is removed while it renders", async () => {
    const other = "file:///other.sd";
    const bell = "define bell as synth with\n  envelope = { attack = 0.020 }\nend\n";
    const { controller, render, start, type, text } = setup(undefined, { extra: [{ uri: other, text: bell }] });
    const gates = gateRenders(render);
    await controller.select({ uri: other, line: 1 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    gates.hold(0.04);
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.04)).toBe(true));
    controller.remove(other);
    gates.release(0.04);
    expect(await outcome).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("stops a playing audition when a script it depends on is removed", async () => {
    const palette = "file:///palette.sd";
    const parent = "define plink as synth with\n  envelope = { attack = 0.010 }\nend\n";
    const { controller, start, stop, type, text, drop } = setup(story + "define coin as plink with\n  volume = 0.3\nend\n", {
      extra: [{ uri: palette, text: parent }],
    });
    await controller.select({ uri, line: 1 });
    type(text().replace("volume = 0.3", "volume = 0.4"));
    expect(await controller.auditionField({ uri, line: 3, version: 2 })).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
    drop(palette);
    controller.remove(palette);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("rejects an edit that never arrives once the wait's bound has passed", async () => {
    const { controller, start } = setup();
    await controller.select({ uri, line: 4 });
    const startedAt = Date.now();
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("rejected");
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(450);
    expect(start).not.toHaveBeenCalled();
  });

  it("stops a playing audition as soon as the next audition is requested", async () => {
    const other = "file:///other.sd";
    const bell = "define bell as synth with\n  envelope = { attack = 0.030 }\nend\n";
    const { controller, render, start, stop, type, text, retype } = setup(undefined, { extra: [{ uri: other, text: bell }] });
    const gates = gateRenders(render);
    await controller.select({ uri, line: 4 });
    const original = text();
    type(original.replace("attack = 0.010", "attack = 0.040"));
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
    retype(other, bell.replace("0.030", "0.035"));
    gates.hold(0.035);
    const next = controller.auditionField({ uri: other, line: 1, version: 2 });
    expect(stop).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(render.mock.calls.some(([synth]) => synth.envelope.attack === 0.035)).toBe(true));
    expect(stop).toHaveBeenCalledTimes(1);
    gates.release(0.035);
    expect(await next).toBe("played");
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("plays an edit that arrives after unrelated changes to other scripts", async () => {
    const other = "file:///other.sd";
    const { controller, start, played, render, type, text, retype } = setup(undefined, { extra: [{ uri: other, text: story }] });
    gateRenders(render);
    await controller.select({ uri, line: 4 });
    const outcome = controller.auditionField({ uri, line: 4, version: 2 });
    for (let change = 0; change < 3; change++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      retype(other, `${story}-- ${change}\n`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    type(text().replace("attack = 0.010", "attack = 0.040"));
    expect(await outcome).toBe("played");
    expect(start).toHaveBeenCalledTimes(1);
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
  });

  it("keeps a quick scrub's audition playing when the inspector then shows its synth", async () => {
    const { controller, render, start, stop, played, type, text } = setup();
    gateRenders(render);
    await controller.select({ uri, line: 1 });
    controller.move({ uri, line: 4 });
    type(text().replace("attack = 0.010", "attack = 0.040"));
    expect(await controller.auditionField({ uri, line: 4, version: 2 })).toBe("played");
    await controller.select({ uri, line: 4 });
    expect(start).toHaveBeenCalledTimes(1);
    expect(stop).not.toHaveBeenCalled();
    expect(played[0]![0]).toBeCloseTo(0.04, 5);
  });
});
