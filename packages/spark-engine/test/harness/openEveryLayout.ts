import { CUTSCENE_LAYOUT } from "@impower/sparkdown/src/compiler/syntax";
import type { Game } from "../../src/game/core/classes/Game";
import {
  holdsPresentedText,
  MENU_LAYOUT,
} from "../../src/game/core/classes/presenters/textLayouts";
import { TEXTBOX_LAYOUT } from "../../src/game/modules/ui/navigation/openLayouts";

const CHAT_LAYOUT = "chat";

const LINE_LAYOUTS = ["dialogue", "action", "title", "heading", "transitional", "exchange"];

export function openEveryLayout(game: Game): void {
  const ui = game.module.ui as any;
  const construct = ui.constructLayoutsFromAst.bind(ui);
  ui.constructLayoutsFromAst = (...names: string[]) => {
    if (names.length > 0) {
      return construct(...names);
    }
    const layouts = game.program?.sparkle?.layouts ?? {};
    const textInMain = holdsPresentedText(game, "main");
    const ownText = textInMain || ui.catalog.tree.listOf(TEXTBOX_LAYOUT).length === 0;
    const ownMenu = game.module.ui.layoutHolds("main", ["choice"]);
    return construct(
      ...Object.keys(layouts).filter(
        (name) =>
          !(textInMain && name === TEXTBOX_LAYOUT) &&
          !(ownText && LINE_LAYOUTS.includes(name)) &&
          !(ownMenu && name === MENU_LAYOUT) &&
          name !== CHAT_LAYOUT &&
          name !== CUTSCENE_LAYOUT,
      ),
    );
  };
}
