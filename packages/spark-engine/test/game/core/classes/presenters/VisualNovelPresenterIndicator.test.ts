import { describe, expect, it } from "vitest";
import type { Game } from "../../../../../src/game/core/classes/Game";
import type { PresentOptions } from "../../../../../src/game/core/classes/presenters/Presenter";
import { VisualNovelPresenter } from "../../../../../src/game/core/classes/presenters/VisualNovelPresenter";
import type { Instructions } from "../../../../../src/game/core/types/Instructions";

type IndicatorStyle = Record<string, string | null>;

class IndicatorPresenter extends VisualNovelPresenter {
  indicate(instant?: boolean): void {
    this.writeIndicator(instant);
  }
}

const presenterFor = (
  options: Partial<PresentOptions>,
  instructions: Partial<Instructions> = {},
  shownEnding = false,
) => {
  const updates: IndicatorStyle[] = [];
  const game = {
    shownEnding,
    module: {
      ui: {
        getTransientTargets: () => [],
        style: {
          updateWaiting: (target: string, style: IndicatorStyle) => {
            if (target === "continue_indicator") {
              updates.push(style);
            }
          },
        },
      },
    },
  } as unknown as Game;
  const presenter = new IndicatorPresenter(
    game,
    instructions as Instructions,
    { choose: () => {}, ...options } as PresentOptions,
  );
  return { presenter, updates };
};

const playState = (updates: IndicatorStyle[]) =>
  updates.reduce<string | null | undefined>(
    (state, style) =>
      "animation-play-state" in style ? style["animation-play-state"] : state,
    undefined,
  );

describe("continue indicator idle animation", () => {
  it("runs on a settled preview beat", () => {
    const { presenter, updates } = presenterFor({ instant: true, preview: true });
    presenter.indicate(true);
    expect(updates.at(-1)?.["opacity"]).toBe("1");
    expect(playState(updates)).toBe("running");
  });

  it("runs once a typed preview beat finishes", () => {
    const { presenter, updates } = presenterFor({ preview: true });
    presenter.indicate(false);
    expect(playState(updates)).toBe("paused");
    presenter.finish();
    expect(playState(updates)).toBe("running");
  });

  it("starts paused and runs after finish in play", () => {
    const { presenter, updates } = presenterFor({});
    presenter.indicate(false);
    expect(updates.at(-1)?.["opacity"]).toBe("0");
    expect(playState(updates)).toBe("paused");
    presenter.finish();
    expect(updates.at(-1)?.["opacity"]).toBe("1");
    expect(playState(updates)).toBe("running");
  });

  it("hides on auto-advance beats", () => {
    const { presenter, updates } = presenterFor(
      { instant: true, preview: true },
      { auto: true } as Partial<Instructions>,
    );
    presenter.indicate(true);
    expect(updates.at(-1)?.["display"]).toBe("none");
  });

  it("hides on ending beats", () => {
    const { presenter, updates } = presenterFor({ instant: true, preview: true }, {}, true);
    presenter.indicate(true);
    expect(updates.at(-1)?.["display"]).toBe("none");
  });
});
