import type { InspectSynthResult, SynthLookupResult } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { describe, expect, it, vi } from "vitest";
import { resolveSynthAudition, type SynthAuditionSource } from "../src/synth/resolveSynthAudition";
import { coin, gateRenders, setup, story, uri } from "./synthFieldHarness";

const audio = { samples: Float32Array.of(0.04), sampleRate: 48_000, envelope: [0, 1], pitch: [440, 440] };

const compiled = (version: number, extra: Partial<NonNullable<InspectSynthResult>> = {}) => ({
  uri,
  version,
  name: "coin",
  parent: "synth",
  range: { start: { line: 3, character: 0 }, end: { line: 6, character: 3 } },
  synth: { envelope: { attack: 0.04 } },
  scripts: { [uri]: version },
  ...extra,
}) as NonNullable<InspectSynthResult>;

function scripted(overrides: Partial<SynthAuditionSource> = {}) {
  const doc = { version: 2, generation: 1, dependencies: true };
  const calls: string[] = [];
  const source: SynthAuditionSource = {
    version: () => doc.version,
    generation: () => doc.generation,
    scriptsCurrent: (scripts) => doc.dependencies && scripts[uri] === doc.version,
    settled: async () => {},
    changed: async () => {
      calls.push("changed");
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
  return { doc, calls, source };
}

const edit = { uri, line: 4, version: 2, generation: 1, sampleRate: 48_000 };

describe("resolving a synth audition at an exact script version", () => {
  it("renders an edit whose version has compiled", async () => {
    const { source, calls } = scripted();
    expect(await resolveSynthAudition(source, edit)).toMatchObject({ outcome: "ready", audio });
    expect(calls).toEqual(["inspect", "render"]);
  });

  it("compiles an edit that has not compiled yet, then renders it", async () => {
    let compiledYet = false;
    const { source, calls } = scripted({
      inspect: async () => {
        calls.push("inspect");
        return compiledYet ? compiled(2) : { target: { ...compiled(2), synth: undefined }, compileUri: uri };
      },
      compile: async () => {
        calls.push("compile");
        compiledYet = true;
      },
    });
    expect(await resolveSynthAudition(source, edit)).toMatchObject({ outcome: "ready" });
    expect(calls).toEqual(["inspect", "compile", "inspect", "render"]);
  });

  it("waits for an edit the workspace has not received yet", async () => {
    const { source, doc, calls } = scripted({
      changed: async () => {
        calls.push("changed");
        doc.version = 2;
      },
    });
    doc.version = 1;
    expect(await resolveSynthAudition(source, edit)).toMatchObject({ outcome: "ready" });
    expect(calls).toEqual(["changed", "inspect", "render"]);
  });

  it("supersedes an edit undone while its sound renders", async () => {
    const { source, doc } = scripted({
      render: async () => {
        doc.version = 3;
        return audio;
      },
    });
    expect(await resolveSynthAudition(source, edit)).toEqual({ outcome: "superseded" });
  });

  it("supersedes an edit whose script is reopened while it is inspected", async () => {
    const { source, doc } = scripted({
      inspect: async () => {
        doc.generation = 2;
        return compiled(2);
      },
    });
    expect(await resolveSynthAudition(source, edit)).toEqual({ outcome: "superseded" });
  });

  it("supersedes an edit that a newer version replaced before it was inspected", async () => {
    const { source, doc, calls } = scripted();
    doc.version = 3;
    expect(await resolveSynthAudition(source, edit)).toEqual({ outcome: "superseded" });
    expect(calls).toEqual([]);
  });

  it("supersedes an edit whose parent changed while its sound rendered", async () => {
    const { source, doc } = scripted({
      render: async () => {
        doc.dependencies = false;
        return audio;
      },
    });
    expect(await resolveSynthAudition(source, edit)).toEqual({ outcome: "superseded" });
  });

  it("rejects a line with no synth, a synth with a diagnostic and an edit that never arrives", async () => {
    expect(await resolveSynthAudition(scripted({ inspect: async () => null }).source, edit)).toEqual({ outcome: "rejected" });
    const broken = scripted({ inspect: async () => compiled(2, { diagnostic: "The synth definition is incomplete.", synth: undefined }) });
    expect(await resolveSynthAudition(broken.source, edit)).toEqual({ outcome: "rejected" });
    const late = scripted();
    late.doc.version = 1;
    expect(await resolveSynthAudition(late.source, edit)).toEqual({ outcome: "rejected" });
    expect(late.calls.filter((call) => call === "changed")).toHaveLength(4);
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
    await vi.waitFor(() => expect(hidden.render).toHaveBeenCalled());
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
    await vi.waitFor(() => expect(run.render).toHaveBeenCalled());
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
