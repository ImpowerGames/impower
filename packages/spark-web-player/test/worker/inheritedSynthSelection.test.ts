import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { ConfigureSynthPreview, EditSynthInPreview } from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { InspectSynthMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { expect, it, vi } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const childUri = "file:///local/palette.sd";
const main = `scene start
  The song fades.
end
define washed as synth with
  shape = "triangle"
  pitch = { frequency = 330 }
  envelope = { attack = 0.010, release = 0.080 }
  delay = { on = true, length = 0.19, strength = 0.32, feedback = 0.17 }
end
define middle as washed with
  volume = 0.8
end
`;
const childText = `define echo_child as middle with
  volume = 0.7
end
define echo_child as character with
  name = "Echo"
end
define calculated as synth with
  pitch = { frequency = 440 * 2 }
end
define synth with
  volume = 0.42
end
`;

it("inspects the selected derived definition from the current program and unsaved buffer", async () => {
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: main }, { uri: childUri, text: childText }],
    startFrom: { file: MAIN_URI, line: 1 },
  });
  const inspect = async (line: number) =>
    (await player.page.sendRequest(InspectSynthMessage, { uri: childUri, line })).target;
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

it("opens a derived synth explicitly after its standalone program is evicted", async () => {
  const palette = "file:///palette/palette.sd";
  const other = ["file:///two/foghorn.sd", "file:///three/ship.sd"];
  const dialogue = "scene start\n  The harbor is quiet.\nend\n";
  const paletteText = `define harbor as synth with
  volume = 0.35
end
define bell as harbor with
  phase = 0.25
end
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
    (await player.page.sendRequest(InspectSynthMessage, point)).target;
  const compileTextDocument = vi.fn(async ({ textDocument }: { textDocument: { uri: string } }) => {
    await controller.handleCompiledProgram({ params: await compile(textDocument.uri) });
  });
  try {
    const { program } = await player.compile();
    expect(program.scripts).not.toHaveProperty([palette]);
    await player.select(held.line);
    Object.assign(player.workspace, { inspectSynth: inspect, compileTextDocument });
    controller.registerProtocolHandlers();
    sendProtocolMessage(ConfigureSynthPreview.notification({
      visible: true, followsCursor: false, playInspectorAudio: true,
    }));

    const expected = { name: "bell", synth: { volume: 0.35, phase: 0.25 } };
    await compile(palette);
    expect(await inspect(child)).toMatchObject(expected);
    for (const uri of other) await compile(uri);
    expect(await inspect(child)).toBeNull();

    const edit = vi.spyOn(controller, "editSynthInPreview");
    sendProtocolMessage(EditSynthInPreview.notification(child));
    expect(edit).toHaveBeenCalledOnce();
    await edit.mock.results[0]?.value;
    expect.soft(compileTextDocument.mock.calls).toEqual([[{ textDocument: { uri: palette } }]]);
    expect.soft(controller._synth.state).toMatchObject({ explicit: true, target: expected });
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
    controller.backFromSynth();
    await settle();
    expect(controller._synth.state).toBeNull();
    expect(controller.getGameState().shownBeatDescription?.words).toBe("The harbor is quiet.");
  } finally {
    player.dispose();
  }
}, 120_000);
