import { describe, expect, test } from "vitest";
import { createHarness, flattenMessages, flushMicrotasks } from "./harness/uiTestHarness";
import { tick } from "./harness/reactiveDrivers";

const png = (name: string) => ({ uri: `inmemory:///assets/${name}.png`, type: "image", name, ext: "png", src: `/src/${name}.png` }) as any;

const FILES = [png("mia"), png("mia face.happy default"), png("mia face.sad")];

const story = (avatar: string) => `define character.MIA {
  name = "Mia"
  avatar = ${avatar}
}

scene start
  [[open chat]]
  MIA: Hello there.
end
`;

async function avatarWrites(avatar: string) {
  const h = createHarness(story(avatar), 0, { assets: FILES, autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let elapsed = 0; elapsed < 400; elapsed += 20) await tick(h, 20);
  return flattenMessages(h.messages)
    .filter((message: any) => message?.method === "ui/write-image" && message.params.target === "avatar")
    .map((message: any) => message.params.instructions.at(-1).content);
}

describe("a character's avatar is a picture with options (I-4766)", () => {
  test("the line's avatar is drawn with the look's layers", async () => {
    const writes = await avatarWrites("image.mia:face.sad");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ imageNames: "mia:face.sad", srcs: ["/src/mia.png", "/src/mia face.sad.png"] });
  });

  test("a picture without options is drawn with its resting layers", async () => {
    const writes = await avatarWrites("image.mia");
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ imageNames: "mia", srcs: ["/src/mia.png", "/src/mia face.happy default.png"] });
  });
});
