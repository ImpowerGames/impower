import type { Binding, PropValue } from "@impower/sparkdown/src/compiler/types";
import type { Game } from "../../../core/classes/Game";
import type { ScriptLocation } from "../../../core/types/ScriptLocation";
import { flowStart } from "./diagnosticsAtBinding";

const bindingOf = (prop: PropValue | undefined): Binding | undefined =>
  prop?.kind === "binding"
    ? prop.binding
    : prop?.kind === "content"
      ? prop.content.flatMap((part) => (part.kind === "binding" ? [part.binding] : []))[0]
      : undefined;

export class RefusedProps {
  protected _reported = new Set<string>();

  constructor(protected _game: () => Game) {}

  report(owner: string, message: string, prop: PropValue | undefined): void {
    const binding = bindingOf(prop);
    const key = JSON.stringify([owner, binding?.exprId, message]);
    if (this._reported.has(key)) {
      return;
    }
    this._reported.add(key);
    const game = this._game();
    this.warn(message, binding && game.scriptLocationOf(flowStart(game.program.chunks, binding.exprId)));
  }

  forget(): void {
    this._reported.clear();
  }

  protected warn(message: string, location: ScriptLocation | undefined): void {
    const game = this._game();
    const at = JSON.stringify(game.getDocumentLocation(location));
    const kept =
      game.replaying &&
      game.routeErrors.some((error) => error.message === message && JSON.stringify(error.location) === at);
    if (!kept) {
      game.warn(message, location);
    }
  }
}
