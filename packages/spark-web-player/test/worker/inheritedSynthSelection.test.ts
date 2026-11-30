import { InspectSynthMessage } from "@impower/sparkdown/src/compiler/classes/messages/InspectSynthMessage";
import { expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI } from "./playerHarness";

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
