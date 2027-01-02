import { describe, expect, it } from "vitest";
import type { Game } from "../../../../../src/game/core/classes/Game";
import type { PresentOptions } from "../../../../../src/game/core/classes/presenters/Presenter";
import { VisualNovelPresenter } from "../../../../../src/game/core/classes/presenters/VisualNovelPresenter";
import type { Instructions } from "../../../../../src/game/core/types/Instructions";

type IndicatorMode = "initial" | "show" | "settled" | "hidden";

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
  const modes: IndicatorMode[] = [];
  const game = {
    shownEnding,
    module: {
      ui: {
        getTransientTargets: () => [],
        restoreClearedText: () => {},
        setWaitingIndicator: (target: string, mode: IndicatorMode) => {
          if (target === "continuemark") {
            modes.push(mode);
          }
        },
      },
    },
  } as unknown as Game;
  const presenter = new IndicatorPresenter(
    game,
    instructions as Instructions,
    { choose: () => {}, ...options } as PresentOptions,
  );
  return { presenter, modes };
};

describe("continue indicator presence lifecycle", () => {
  it("settles on a settled preview beat", () => {
    const { presenter, modes } = presenterFor({ instant: true, preview: true });
    presenter.indicate(true);
    expect(modes).toEqual(["settled"]);
  });

  it("starts in initial and plays show once a typed preview beat finishes", () => {
    const { presenter, modes } = presenterFor({ preview: true });
    presenter.indicate(false);
    expect(modes).toEqual(["initial"]);
    presenter.finish();
    expect(modes).toEqual(["initial", "show"]);
  });

  it("starts in initial and plays show after finish in play", () => {
    const { presenter, modes } = presenterFor({});
    presenter.indicate(false);
    expect(modes).toEqual(["initial"]);
    presenter.finish();
    expect(modes).toEqual(["initial", "show"]);
  });

  it("hides on auto-advance beats and does not show on finish", () => {
    const { presenter, modes } = presenterFor(
      { instant: true, preview: true },
      { auto: true } as Partial<Instructions>,
    );
    presenter.indicate(true);
    presenter.finish();
    expect(modes).toEqual(["hidden"]);
  });

  it("hides on ending beats and does not show on finish", () => {
    const { presenter, modes } = presenterFor({ instant: true, preview: true }, {}, true);
    presenter.indicate(true);
    presenter.finish();
    expect(modes).toEqual(["hidden"]);
  });
});
