import { expect } from "vitest";
import { connected, type Harness, next, scene, start, ui } from "./showings";
import { flushMicrotasks, MAIN_URI } from "./uiTestHarness";

const PICTURES = ["DAY", "NIGHT", "DUSK"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

export type Styled = (path: string, holds: (condition: string) => boolean) => string | undefined;

export const hud = (...inner: string[]) => `layout hud {\n${inner.map((each) => `  ${each}`).join("\n")}\n}\n`;

export const style = (...blocks: string[]) => `define style.hud {\n${blocks.map((each) => `  ${each}`).join("\n")}\n}\n`;

const truthOf = (h: Harness): Record<string, boolean> => ui(h).styleImages.styleConditionTruth();

const pathOf = (element: any): string => (element ? `${pathOf(element.parent)}/${element.name.split(" ")[0]}` : "");

const conditionsOf = (h: Harness, element: any): string =>
  JSON.stringify(
    ui(h)
      .styleImages.styleImagesOf(element)
      .flatMap((images: any) => [
        ...(images.showing ?? []).map((name: string) => `showing:${name}`),
        ...(images.speaker ?? []).map((name: string) => `speaker:${name}`),
      ])
      .filter((condition: string) => truthOf(h)[condition]),
  );

export const reportPictures = async (h: Harness, styled: Styled, told: Map<string, string>): Promise<void> => {
  for (let settled = false; !settled; ) {
    settled = true;
    for (const element of ui(h).styleImages.styleImageElements()) {
      const truth = truthOf(h);
      const image = styled(pathOf(element), (condition) => Boolean(truth[condition]));
      const report = `${image} ${conditionsOf(h, element)}`;
      if (image !== undefined && told.get(element.id) !== report) {
        told.set(element.id, report);
        settled = false;
        h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: element.id, image } } as never);
      }
    }
    await flushMicrotasks(20);
  }
};

export const playAndSearch = (names: readonly string[]) => {
  const story = (declared: string, lines: readonly string[]) => `${PICTURES}define character.KIM {
  name = "Kim"
}
${declared}
override style.stage {
${names.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene(...lines)}`;

  const showing = (truth: Record<string, boolean>): string[] => names.filter((name) => truth[`showing:${name}`]);

  const played = async (source: string, lines: readonly string[], styled: Styled): Promise<string[][]> => {
    const h = await start(source);
    const told = new Map<string, string>();
    const seen: string[][] = [];
    for (let beat = 0; beat < lines.length; beat += 1) {
      if (beat > 0) {
        await next(h);
      }
      await reportPictures(h, styled, told);
      seen.push(showing(truthOf(h)));
    }
    return seen;
  };

  const searched = async (source: string, lines: readonly string[]): Promise<string[][]> => {
    const h = await connected(source);
    const first = source.split("\n").indexOf(`  ${lines[0]}`);
    return lines.map((_, beat) => {
      h.game.setStartFrom({ file: MAIN_URI, line: first + beat + 1 });
      h.game.simulate();
      expect(h.game.simulation).toBe("success");
      return showing(ui(h).parts.stateStore.state.styleConditions);
    });
  };

  const read = async (declared: string, lines: readonly string[], styled: Styled) => {
    const source = story(declared, [...lines, "Last."]);
    return { play: await played(source, lines, styled), search: await searched(source, lines) };
  };

  return { story, read };
};
