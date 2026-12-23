import { afterEach, describe, expect, it } from "vitest";
import { DrawAhead } from "../../src/app/managers/DrawAhead";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const LOOKS = ["stage", "a", "b"];

const SOURCE = `${LOOKS.map(
  (name) => `define image.${name} {
  src = "https://example.com/${name}.svg"
}
`,
).join("\n")}
scene start
  [[show backdrop stage]]
${Array.from({ length: 12 }, (_, i) => `  [[show portrait ${i % 2 ? "b" : "a"}]]\n  Line ${i}.\n`).join("")}  done
end
`;

const lineOf = (text: string) => SOURCE.split("\n").indexOf(`  ${text}`);

const until = async (done: () => boolean) => {
  for (let turn = 0; turn < 20_000 && !done(); turn++) await settle(1);
};

let h: Awaited<ReturnType<typeof createPlayerHarness>> | undefined;
const restores: (() => void)[] = [];

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  h?.dispose();
  h = undefined;
});

const patch = <T extends object, K extends keyof T>(proto: T, key: K, wrap: (original: T[K]) => T[K]) => {
  const original = proto[key];
  proto[key] = wrap(original);
  restores.push(() => {
    proto[key] = original;
  });
};

describe("the stopped preview keeps drawn the pictures its screen shows (#3528)", () => {
  it("lists a picture an earlier beat put on screen, with its reach, through a click", async () => {
    const lists: { target: string; names: string; distance: number }[][] = [];
    patch(DrawAhead.prototype as any, "receive", (receive: any) =>
      function (this: DrawAhead, pictures: any[]) {
        lists.push(pictures.map((p) => ({ target: p.target, names: String(p.content.imageNames), distance: p.distance })));
        return receive.call(this, pictures);
      });
    h = await createPlayerHarness({
      files: [{ uri: MAIN_URI, text: SOURCE }],
      startFrom: { file: MAIN_URI, line: lineOf("Line 5.") },
    });
    const win = h.overlay.ownerDocument.defaultView as any;
    win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
    await h.compile();
    await until(() => lists.length > 0);
    const before = lists.length;
    await h.select(lineOf("Line 6."));
    const reached = () =>
      !!(h!.controller as any)._previewOutputApp?.ui?._drawAhead.reachOf("backdrop", `url("https://example.com/stage.svg")`);
    await until(() => lists.length > before && reached());
    const listed = lists.at(-1) ?? [];
    const stage = listed.find((p) => p.target === "backdrop");
    expect({ stage, reach: reached() }).toEqual({
      stage: { target: "backdrop", names: "stage", distance: 1 },
      reach: true,
    });
  }, 120_000);
});
