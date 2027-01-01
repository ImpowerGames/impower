import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { programIdentity } from "../../src/utils/programIdentity";
import { DisplayPreviewMessage } from "../../src/main/workers/messages/DisplayPreviewMessage";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `define item {
  sharpness = 1
}

define item.sword {
  sharpness = 2
}

define image.SPRITE_A {
  src = "https://example.com/a.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakername #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  local edge = sword.sharpness + 1

  [[SPRITE_A]] The blade {sword.sharpness * 2} is sharp.
  if edge then
    & print(edge)
  end
  -> start
end
scene calm
  Clean.
end
`;

const lineOf = (text: string) => SOURCE.split("\n").findIndex((l) => l.includes(text));
const EARLIER = lineOf("local edge");
const BROKEN = lineOf("The blade");
const CLOSING = lineOf("print(edge)") + 1;
const CLEAN = lineOf("Clean.");

const MESSAGE = "attempt to index nil with 'sharpness'";

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
  vi.restoreAllMocks();
});

async function opened(holdImage?: (src: string) => Promise<void> | undefined): Promise<Harness> {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: SOURCE }],
    startFrom: { file: MAIN_URI, line: CLEAN },
    holdImage,
  });
  harnesses.push(h);
  await h.compile();
  return h;
}

const display = (h: Harness, line: number) => {
  const program = programIdentity(h.controller._program)!;
  return h.link.request(DisplayPreviewMessage.type, {
    program,
    real: program,
    file: MAIN_URI,
    line,
    speculative: false,
  } as any);
};

const errorsIn = (reply: { errors?: any[] }) =>
  (reply.errors ?? []).map((e) => [e.location.range.start.line, e.message]);

const reported = (h: Harness) => {
  const last = h.toEditor.filter((m) => m.method === "sparkdown/runtimeDiagnostics").at(-1);
  return (last?.params.diagnostics[MAIN_URI] ?? []).map((d: any) => [d.range.start.line, d.message]);
};

describe("a line's errors when the stopped preview is asked for it again (#4907)", () => {
  it("are in the reply that finds the line already shown", async () => {
    const h = await opened();

    const full = await display(h, BROKEN);
    const repeat = await display(h, BROKEN);

    expect(full).toMatchObject({ displayed: true, path: expect.not.stringMatching("repeat") });
    expect(repeat).toMatchObject({ displayed: true, path: "repeat" });
    expect(errorsIn(full)).toEqual([[EARLIER, MESSAGE], [BROKEN, MESSAGE]]);
    expect(errorsIn(repeat)).toEqual(errorsIn(full));
  }, 120_000);

  it("stay marked in the editor when the author moves to a line below that shows the same beat", async () => {
    const h = await opened();

    await h.select(CLOSING);
    const onLine = reported(h);
    await h.select(CLOSING + 1);

    expect(onLine).toEqual([
      [EARLIER, MESSAGE],
      [BROKEN, MESSAGE],
    ]);
    expect(reported(h)).toEqual(onLine);
  }, 120_000);

  it("are not in the replies for another line", async () => {
    const h = await opened();

    await display(h, BROKEN);
    const other = await display(h, CLEAN);
    const again = await display(h, CLEAN);

    expect(again).toMatchObject({ displayed: true, path: "repeat" });
    expect(errorsIn(other)).toEqual([]);
    expect(errorsIn(again)).toEqual([]);
    expect(errorsIn(await display(h, BROKEN))).toEqual([[EARLIER, MESSAGE], [BROKEN, MESSAGE]]);
  }, 120_000);

  it("are marked in the editor when the second request overtakes the first", async () => {
    let showPicture!: () => void;
    const loaded = new Promise<void>((resolve) => (showPicture = resolve));
    const h = await opened((src) => (src.includes("a.png") ? loaded : undefined));

    const first = await h.selectWithoutWaiting(BROKEN);
    await settle(40);
    const second = await h.selectWithoutWaiting(BROKEN);
    await settle(40);
    showPicture();
    await first.previewed;
    await second.previewed;
    await settle(40);

    expect(h.overlay.textContent).toContain("The blade");
    expect(reported(h)).toEqual([
      [EARLIER, MESSAGE],
      [BROKEN, MESSAGE],
    ]);
  }, 120_000);
});
