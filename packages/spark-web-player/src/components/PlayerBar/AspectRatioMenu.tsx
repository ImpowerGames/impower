import type { GameResizedParams } from "@impower/spark-engine/src/game/core/classes/messages/GameResizedMessage";
import type { GameAspectRatio } from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";
import {
  ASPECT_RATIO_ROWS,
  aspectRatioButtonName,
  PAGE_FILLS_PANE,
  type AspectRatioChoice,
} from "./aspectRatioChoices";
import BarMenu, { BarMenuDot, BarMenuRow } from "./BarMenu";

const GAME_ASPECT_RATIO = "Game aspect ratio";

const ratioText = (
  choice: AspectRatioChoice | null,
  size: GameResizedParams | null,
) => {
  if (choice === null) {
    return size?.aspectRatio ? `(${size.aspectRatio})` : null;
  }
  return choice === "auto" ? null : choice;
};

export default function AspectRatioMenu({
  size,
  lock,
  pageFillsPane,
  onOpenMenu,
  onChoose,
}: {
  size: GameResizedParams | null;
  lock: GameAspectRatio | null;
  pageFillsPane: boolean;
  onOpenMenu?: () => void;
  onChoose?: (choice: AspectRatioChoice) => void;
}) {
  const choice = lock ?? (size?.fit === "height" ? null : "auto");
  const ratio = ratioText(choice, size);
  return (
    <BarMenu
      id="aspect-ratio-button"
      label={GAME_ASPECT_RATIO}
      buttonLabel={aspectRatioButtonName(choice, size)}
      refusal={pageFillsPane ? PAGE_FILLS_PANE : undefined}
      gameHeight={size?.height}
      onOpen={onOpenMenu}
      button={
        <>
          {ratio ? <span id="aspect-ratio-label">{ratio}</span> : null}
          <span id="size-label">
            {size
              ? `${Math.round(size.width)} × ${Math.round(size.height)}`
              : ""}
          </span>
        </>
      }
    >
      {(close) => (
        <div role="group" aria-label={GAME_ASPECT_RATIO}>
          {ASPECT_RATIO_ROWS.map(({ value, name, hint }) => (
            <BarMenuRow
              key={value}
              role="menuitemradio"
              checked={value === choice}
              mark={<BarMenuDot />}
              onPress={() => {
                onChoose?.(value);
                close();
              }}
            >
              <span class="aspect-ratio-name">{name}</span>
              <span class="aspect-ratio-hint">{hint}</span>
            </BarMenuRow>
          ))}
        </div>
      )}
    </BarMenu>
  );
}
