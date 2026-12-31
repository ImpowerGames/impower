import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureDefinitionPreview, EditDefinitionInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { AddCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { ConfigureCompilerMessage } from "@impower/sparkdown/src/compiler/messages";
import { InspectDefinitionMessage } from "@impower/sparkdown/src/compiler/messages";
import { definitionLookupResult } from "@impower/sparkdown/src/compiler/types";
import type { InspectSynthResponse } from "@impower/sparkdown/src/compiler/types";
import { UpdateCompilerDocumentMessage } from "@impower/sparkdown/src/compiler/messages";
import { expect, it, vi } from "vitest";
import type AudioManager from "../../src/app/managers/AudioManager";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

type Player = Awaited<ReturnType<typeof createPlayerHarness>>;
type Point = { uri: string; line: number };

const readSelection = async (player: Player, point: Point) => {
  return definitionLookupResult(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point }));
};

const childUri = "file:///local/palette.sd";
const main = `scene start
  The song fades.
end
define synth.washed {
  shape = "triangle"
  pitch = { frequency = 330 }
  envelope = { attack = 0.010, release = 0.080 }
  delay = { on = true, length = 0.19, strength = 0.32, feedback = 0.17 }
}
define synth.middle as washed {
  volume = 0.8
}
`;
const childText = `define synth.echo_child as middle {
  volume = 0.7
}
define character.echo_child {
  name = "Echo"
}
define synth.calculated {
  pitch = { frequency = 440 * 2 }
}
override synth {
  volume = 0.42
}
`;

it("auditions the selected declaration of two synths with different parents", async () => {
  const script = `define synth.wood {
  shape = "sine"
  pitch = { frequency = 330 }
}
define synth.metal {
  shape = "sine"
  pitch = { frequency = 880 }
}
define synth.wood_bell as wood {
  volume = 0.3
}
define synth.metal_bell as metal {
  volume = 0.8
}
scene start
  Wood {synth.wood_bell.volume} at {synth.wood_bell.pitch.frequency} Hz. Metal {synth.metal_bell.volume} at {synth.metal_bell.pitch.frequency} Hz.
end
`;
  const held = { file: MAIN_URI, line: 15 };
  const wood = { uri: MAIN_URI, line: 9 };
  const metal = { uri: MAIN_URI, line: 12 };
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: script }],
    startFrom: held,
  });
  try {
    await player.compile();
    expect.soft(await readSelection(player, wood)).toMatchObject({
      name: "wood_bell", parent: "wood", synth: { pitch: { frequency: 330 }, volume: 0.3 },
    });
    expect.soft(await readSelection(player, metal)).toMatchObject({
      name: "metal_bell", parent: "metal", synth: { pitch: { frequency: 880 }, volume: 0.8 },
    });
    await player.select(held.line);
    expect(player.controller.getGameState().shownBeatDescription?.words)
      .toBe("Wood 0.3 at 330 Hz. Metal 0.8 at 880 Hz.");
    const { compile } = wireSelection(player, held);
    configureSelection(false);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...wood }));
    const inspector = player.controller._inspectors.get("synth");
    await vi.waitFor(() => expect(inspector.state?.audio?.pitch[0]).toBe(330));

    const contentChanges = [{
      range: { start: { line: wood.line, character: 14 }, end: { line: wood.line, character: 14 } },
      text: "5",
    }];
    const version = await player.edit(contentChanges);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({
      textDocument: { uri: MAIN_URI, version }, contentChanges,
    }));
    await compile(MAIN_URI);
    await vi.waitFor(() => expect(inspector.state?.target.synth).toMatchObject({
      pitch: { frequency: 330 }, volume: 0.35,
    }));
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...metal }));
    await vi.waitFor(() => expect(inspector.state?.audio?.pitch[0]).toBe(880));
    expect(inspector.state?.target.synth).toMatchObject({ volume: 0.8 });
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps a nested synth in the program that owns the held dialogue", async () => {
  const story = "file:///library/harbor.sd";
  const nested = "file:///library/instruments/bells.sd";
  const held = { file: story, line: 1 };
  const player = await createPlayerHarness({
    files: [
      { uri: story, text: "scene harbor\n  The harbor is quiet.\nend\noverride synth {\n  pitch = { frequency = 777 }\n}\n" },
      { uri: nested, text: "define synth.bell {\n  volume = 0.7\n}\nscene start\n  The bell rings.\nend\n" },
    ],
    startFrom: held,
  });
  const compile = async (uri: string) => {
    const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom: held });
    await player.controller.handleCompiledProgram({ params });
    return params.program;
  };
  try {
    expect((await compile(story)).scripts).toHaveProperty([nested]);
    await player.select(held.line, story);
    player.controller.registerProtocolHandlers();
    Object.assign(player.workspace, { inspectDefinition: (_type: string, point: Point) => readSelection(player, point) });
    configureSelection(false);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: nested, line: 1 }));
    const inspector = player.controller._inspectors.get("synth");
    await vi.waitFor(() => expect(inspector.state?.audio?.pitch[0]).toBe(777));

    expect((await compile(nested)).scripts).not.toHaveProperty([story]);
    expect(player.workerState.gameState.game?.context["synth"]?.["bell"]?.pitch?.frequency).toBe(777);
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    expect(inspector.state?.target.synth).toMatchObject({ pitch: { frequency: 777 } });
    await vi.waitFor(() => expect(inspector.state?.audio?.pitch[0]).toBe(777));
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps a nested synth requested while an edit to its held program's parent compiles", async () => {
  const story = "file:///library/harbor.sd";
  const nested = "file:///library/instruments/flute.sd";
  const held = { file: story, line: 1 };
  const source = "scene harbor\n  The tune begins.\nend\ndefine synth.reed {\n  pitch = { frequency = 330 }\n}\n";
  const player = await createPlayerHarness({
    files: [
      { uri: story, text: source },
      { uri: nested, text: "define synth.flute as reed {\n  volume = 0.4\n}\nscene start\n  Music.\nend\n" },
    ],
    startFrom: held,
  });
  const { controller } = player;
  const compile = async (uri: string) => {
    const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri }, startFrom: held });
    await controller.handleCompiledProgram({ params });
    return params.program;
  };
  const compileTextDocument = vi.fn(async ({ textDocument }: { textDocument: { uri: string } }) => {
    await compile(textDocument.uri);
  });
  try {
    expect((await compile(story)).scripts).toHaveProperty([nested], 1);
    await player.select(held.line, story);
    expect((await compile(nested)).scripts).not.toHaveProperty([story]);
    controller.registerProtocolHandlers();
    Object.assign(player.workspace, {
      inspectDefinition: (_type: string, point: Point) => readSelection(player, point),
      sourceVersion: (uri: string) => uri === nested ? 1 : 2,
      compileTextDocument,
    });
    configureSelection(false);
    const select = vi.spyOn(controller, "editDefinitionInPreview");
    const flute = { uri: nested, line: 1, sourceVersion: 1 };
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await select.mock.results[0]?.value;
    await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330));
    controller.backFromInspector();

    const edited = {
      textDocument: { uri: story, version: 2 },
      contentChanges: [{ text: source.replace("330", "660") }],
    };
    await player.page.sendRequest(UpdateCompilerDocumentMessage.type, edited);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification(edited));
    expect(await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...flute })).toEqual({
      target: null, compileUri: story,
    });
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...flute }));
    await select.mock.results[1]?.value;
    expect.soft(compileTextDocument).toHaveBeenCalledWith({ textDocument: { uri: story } });
    await vi.waitFor(() => expect(controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(660));
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The tune begins.");
  } finally {
    player.dispose();
  }
}, 120_000);

it("inspects the selected derived definition from the current program and unsaved buffer", async () => {
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: main }, { uri: childUri, text: childText }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  const inspect = async (line: number) =>
    (await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", uri: childUri, line })).target;
  try {
    const { program } = await player.compile();
    expect(program.scripts).toHaveProperty([childUri]);
    const child = await inspect(0);
    expect.soft(child?.diagnostic).toBeUndefined();
    expect.soft(child).toMatchObject({
      uri: childUri,
      name: "echo_child",
      synth: { pitch: { frequency: 330 }, delay: { on: true, length: 0.19 }, volume: 0.7 },
    });
    expect.soft(await inspect(1)).toMatchObject({ name: "echo_child", property: "volume" });
    expect(await inspect(3)).toBeNull();
    expect(await inspect(7)).toMatchObject({ name: "calculated", synth: { pitch: { frequency: 880 } } });
    expect(await inspect(10)).toMatchObject({ name: "synth", defaultSynth: true, synth: { volume: 0.42 } });

    const version = await player.edit([{ text: main.replaceAll("washed", "renamed").replace("330", "440") }]);
    expect(await inspect(1)).toBeNull();
    await player.compile();
    const edited = await inspect(1);
    expect.soft(edited?.diagnostic).toBeUndefined();
    expect.soft(edited).toMatchObject({
      name: "echo_child",
      scripts: { [MAIN_URI]: version },
      synth: { pitch: { frequency: 440 }, delay: { on: true }, volume: 0.7 },
    });
  } finally {
    player.dispose();
  }
}, 120_000);

it("withholds a child's audition while its cross-file ancestor has a pitch syntax error", async () => {
  const invalid = main.replace("frequency = 330", "frequency : 330");
  const held = { file: MAIN_URI, line: 1 };
  const child = { uri: childUri, line: 1 };
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: invalid }, { uri: childUri, text: childText }],
    startFrom: held,
  });
  try {
    await player.compile();
    await player.select(held.line);
    const { compile } = wireSelection(player, held);
    configureSelection(false);
    const edit = vi.spyOn(player.controller, "editDefinitionInPreview");
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...child }));
    await edit.mock.results[0]?.value;
    const blocked = player.controller._inspectors.get("synth").state;
    expect.soft(blocked?.target).toMatchObject({
      name: "echo_child",
      diagnostic: expect.stringContaining("Inherited synth washed has an error in main.sd on line 6."),
    });
    expect.soft(blocked?.target.synth).toBeUndefined();
    expect.soft(blocked?.audio).toBeUndefined();
    expect(await readSelection(player, { uri: childUri, line: 7 })).toMatchObject({
      name: "calculated", synth: { pitch: { frequency: 880 } },
    });

    const contentChanges = [{ text: main }];
    const version = await player.edit(contentChanges);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({
      textDocument: { uri: MAIN_URI, version }, contentChanges,
    }));
    await compile(MAIN_URI);
    await vi.waitFor(() => {
      expect(player.controller._inspectors.get("synth").state?.target.diagnostic).toBeUndefined();
      expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330);
    });
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("The song fades.");
  } finally {
    player.dispose();
  }
}, 120_000);

it("names the block that set a wrong value when another block of the synth is inspected", async () => {
  const script = `scene start
  The bell sounds.
end
define synth.a {
  shape = "sine"
}
override synth.a {
  envelope = { attack = "slow" }
}
define synth.b as a {
  volume = 0.2
}
`;
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: script }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  const inspect = async (line: number) =>
    ((await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", uri: MAIN_URI, line })) as InspectSynthResponse).target?.diagnostic;
  const wrong = "envelope.attack expects a finite number.";
  try {
    await player.compile();
    expect(await inspect(3)).toBe(`Synth a has an error in main.sd on line 7. ${wrong}`);
    expect(await inspect(6)).toBe(wrong);
    expect(await inspect(9)).toBe(`Inherited synth a has an error in main.sd on line 7. ${wrong}`);
  } finally {
    player.dispose();
  }
}, 120_000);

it("withholds the fallback of a direct synth whose authored default is malformed", async () => {
  const script = `scene start
  The bell sounds.
end
override synth {
  pitch = { frequency : 660 }
}
define synth.bell {
  volume = 0.7
}
`;
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: script }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  const inspect = () => player.page.sendRequest(InspectDefinitionMessage, { type: "synth", uri: MAIN_URI, line: 7 }) as Promise<InspectSynthResponse>;
  try {
    await player.compile();
    const invalid = (await inspect()).target;
    expect.soft(invalid?.diagnostic).toContain("The default synth has an error in main.sd on line 5.");
    expect.soft(invalid?.synth).toBeUndefined();
    await player.edit([{ text: script.replace("frequency :", "frequency =") }]);
    await player.compile();
    expect((await inspect()).target).toMatchObject({ name: "bell", synth: { pitch: { frequency: 660 } } });
  } finally {
    player.dispose();
  }
}, 120_000);

it("opens a derived synth explicitly after its standalone program is evicted", async () => {
  const palette = "file:///palette/palette.sd";
  const other = ["file:///two/foghorn.sd", "file:///three/ship.sd"];
  const dialogue = "scene start\n  The harbor is quiet.\nend\n";
  const paletteText = `define synth.harbor {
  volume = 0.35
}
define synth.bell as harbor {
  phase = 0.25
}
scene start
  A bell rings.
end
`;
  const held = { file: MAIN_URI, line: 1 };
  const child = { uri: palette, line: 4 };
  const player = await createPlayerHarness({
    files: [
      { uri: MAIN_URI, text: dialogue },
      { uri: palette, text: paletteText },
      ...other.map((uri) => ({ uri, text: dialogue })),
    ],
    startFrom: held,
  });
  const controller = player.controller;
  const compile = (uri: string) => player.page.sendRequest(CompileProgramMessage.type, {
    textDocument: { uri }, startFrom: held,
  });
  const inspect = async (point: typeof child) =>
    (await player.page.sendRequest(InspectDefinitionMessage, { type: "synth", ...point })).target;
  const compileTextDocument = vi.fn(async ({ textDocument }: { textDocument: { uri: string } }) => {
    await controller.handleCompiledProgram({ params: await compile(textDocument.uri) });
  });
  try {
    const { program } = await player.compile();
    expect(program.scripts).not.toHaveProperty([palette]);
    await player.select(held.line);
    Object.assign(player.workspace, {
      inspectDefinition: (_type: string, point: Point) => readSelection(player, point),
      compileTextDocument,
    });
    controller.registerProtocolHandlers();
    sendProtocolMessage(ConfigureDefinitionPreview.notification({
      visible: true, followsCursor: false, playInspectorAudio: true,
    }));

    const expected = { name: "bell", synth: { volume: 0.35, phase: 0.25 } };
    await compile(palette);
    expect(await inspect(child)).toMatchObject(expected);
    for (const uri of other) await compile(uri);
    expect(await inspect(child)).toBeNull();

    const edit = vi.spyOn(controller, "editDefinitionInPreview");
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...child }));
    expect(edit).toHaveBeenCalledOnce();
    await edit.mock.results[0]?.value;
    expect.soft(compileTextDocument.mock.calls).toEqual([[{ textDocument: { uri: palette } }]]);
    expect.soft(controller._inspectors.get("synth").state).toMatchObject({ explicit: true, target: expected });
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    controller.backFromInspector();
    await settle();
    expect(controller._inspectors.get("synth").state).toBeNull();
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
  } finally {
    player.dispose();
  }
}, 120_000);

const voiceParent = (frequency: number) => `define synth.river {
  pitch = { frequency = ${frequency} }
}
`;
const voiceChild = `define synth.ripple as river {
  volume = 0.73
}
`;
const voice = (frequency: number) => voiceParent(frequency) + voiceChild;
const dialogue = "scene start\n  Held dialogue.\nend\n";
const character = 'define character.river {\n  name = "River"\n}\n';
const palette = "file:///palette/palette.sd";
const outside = { uri: palette, line: 4 };

const wireSelection = (player: Player, held: { file: string; line: number }) => {
  const compile = async (uri: string) => {
    const result = await player.page.sendRequest(CompileProgramMessage.type, {
      textDocument: { uri }, startFrom: held,
    });
    await player.controller.handleCompiledProgram({ params: result });
  };
  const compileTextDocument = vi.fn(({ textDocument }: { textDocument: { uri: string } }) =>
    compile(textDocument.uri));
  Object.assign(player.workspace, {
    inspectDefinition: (_type: string, point: Point) => readSelection(player, point),
    compileTextDocument,
  });
  player.controller.registerProtocolHandlers();
  return { compile, compileTextDocument };
};

const configureSelection = (followsCursor: boolean, line = 1) =>
  sendProtocolMessage(ConfigureDefinitionPreview.notification({
    visible: true, followsCursor, playInspectorAudio: true, caret: { uri: MAIN_URI, line },
  }));

it.each([true, false])("inspects the synth child of its synth parent whichever define comes first (synth first: %s)", async (synthFirst) => {
  const parent = voiceParent(330);
  const definitions = synthFirst ? parent + character : character + parent;
  const text = dialogue + definitions + voiceChild;
  const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line: 1 } });
  try {
    await player.page.sendRequest(ConfigureCompilerMessage.type, { skipValidation: false });
    await player.compile();
    await player.select(1);
    const game = player.workerState.gameState.game!;
    expect(Object.values(game.program.diagnostics ?? {}).flat().filter(d => d.severity === 1)).toEqual([]);
    const { target } = await player.page.sendRequest(InspectDefinitionMessage, {
      type: "synth", uri: MAIN_URI, line: (dialogue + definitions).split("\n").length - 1,
    }) as InspectSynthResponse;
    const actual = game.context["synth"]?.["ripple"];
    expect(actual?.pitch?.frequency).toBe(330);
    expect(target).toMatchObject({ name: "ripple", synth: actual });
    expect(game.context["character"]?.["ripple"]).toBeUndefined();
  } finally {
    player.dispose();
  }
}, 120_000);

it("keeps held music silent during an explicit switch that needs a compile", async () => {
  const music = `define audio.theme {
  src = "https://example.com/theme.mp3"
}
scene start
  ((play music theme))
  Held music.
end
`;
  const held = { file: MAIN_URI, line: 5 };
  const audio = createStandInAudio({ fadeTails: true, timed: true });
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: music + voice(220) }, { uri: palette, text: voice(660) + dialogue }],
    startFrom: held,
    audio,
    manualClock: true,
  });
  try {
    await player.compile();
    await player.select(held.line);
    const { compileTextDocument } = wireSelection(player, held);
    configureSelection(false, held.line);
    await player.controller.handleSetPlayAudio({ id: 1, params: { enabled: true } });
    await player.tick(50, 2);
    await vi.waitFor(() => expect(audio.sounding()).toEqual(["audio.theme"]));
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: MAIN_URI, line: 11 }));
    await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(220));

    const mixer: AudioManager = player.controller._app.audio;
    const savedSetOutput = mixer.setOutputOpen.bind(mixer);
    const heard: string[] = [];
    vi.spyOn(mixer, "setOutputOpen").mockImplementation((open: boolean) => {
      savedSetOutput(open);
      heard.push(...audio.sounding());
    });
    const loop = audio.sourcesOf("audio.theme").at(-1);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...outside }));
    await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(660));
    expect(compileTextDocument.mock.calls).toEqual([[{ textDocument: { uri: palette } }]]);
    expect(heard).toEqual([]);

    player.controller.backFromInspector();
    expect(loop?.sounding).toBe(true);
    expect(player.controller.getGameState().shownBeatDescription?.words).toBe("Held music.");
  } finally {
    player.dispose();
  }
}, 120_000);

it.each([true, false])("retains a pending lookup across an unrelated edit (follows: %s)", async (follows) => {
  const held = { file: MAIN_URI, line: 1 };
  const local = dialogue + voice(220);
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: local }, { uri: palette, text: voice(660) + dialogue }],
    startFrom: held,
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let received = false;
  try {
    await player.compile();
    await player.select(held.line);
    const { compile } = wireSelection(player, held);
    await compile(palette);
    Object.assign(player.workspace, {
      inspectDefinition: async (_type: string, point: Point) => {
        const result = await readSelection(player, point);
        if (point.uri === palette && !received) {
          received = true;
          await gate;
        }
        return result;
      },
    });
    configureSelection(follows);
    if (follows) void player.select(outside.line, outside.uri);
    else sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", ...outside }));
    await vi.waitFor(() => expect(received).toBe(true));
    const contentChanges = [{ text: local.replace("220", "440") }];
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({
      textDocument: { uri: MAIN_URI, version: 2 }, contentChanges,
    }));
    await player.edit(contentChanges);
    await compile(MAIN_URI);
    release();
    await vi.waitFor(() => {
      expect(player.controller._inspectors.get("synth").state?.target).toMatchObject({ uri: palette, name: "ripple" });
      expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(660);
    });
  } finally {
    release();
    player.dispose();
  }
}, 120_000);

it("recompiles a held program when a watched add expires its derived selection", async () => {
  const held = { file: MAIN_URI, line: 1 };
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: dialogue + voice(330) }, { uri: palette, text: dialogue + voice(660) }],
    startFrom: held,
  });
  try {
    await player.compile();
    await player.select(held.line);
    const { compile, compileTextDocument } = wireSelection(player, held);
    const { installWorkspaceWorker } = await import("../../src/main/workers/installWorkspaceWorker");
    vi.stubGlobal("Worker", class { postMessage() {} addEventListener() {} removeEventListener() {} });
    vi.stubGlobal("URL", class extends URL { static override createObjectURL() { return "blob:test"; } });
    try {
      const { workspace } = installWorkspaceWorker(player.page, Promise.resolve());
      Object.assign(workspace, { compilerReady: async () => {}, gameLink: player.workspace.gameLink });
      Object.assign(player.workspace, { inspectDefinition: workspace.inspectDefinition.bind(workspace) });
    } finally {
      vi.unstubAllGlobals();
    }
    configureSelection(false);
    await compile(palette);
    sendProtocolMessage(EditDefinitionInPreview.notification({ type: "synth", uri: palette, line: 7 }));
    await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(660));
    player.controller.backFromInspector();
    configureSelection(true);
    await settle();
    await player.page.sendRequest(AddCompilerFileMessage.type, { file: {
      type: "script", uri: "file:///unrelated/new.sd", name: "new", ext: "sd",
      languageId: "sparkdown", version: 1, text: dialogue,
    } });
    await compile(palette);
    compileTextDocument.mockClear();

    await player.select(7);
    expect(compileTextDocument.mock.calls).toEqual([[{ textDocument: { uri: MAIN_URI } }]]);
    await vi.waitFor(() => expect(player.controller._inspectors.get("synth").state?.audio?.pitch[0]).toBe(330));
  } finally {
    player.dispose();
  }
}, 120_000);
