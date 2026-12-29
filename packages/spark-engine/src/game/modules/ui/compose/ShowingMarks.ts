import type { IMessage } from "@impower/jsonrpc/src/common/types/IMessage";
import { setOwnEntry } from "../../../core/utils/ownEntry";
import { ShowingMessage } from "../classes/messages/ShowingMessage";
import type { LayoutCatalog } from "../inspect/LayoutCatalog";
import type { LineLabels, UIStateStore } from "../state/UIStateStore";
import type { ComposePort } from "./ComposePort";

export class ShowingMarks {
  protected _showingSent?: Map<string, number>;

  protected _lineSent?: string;

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _catalog: Pick<LayoutCatalog, "showingWatched" | "lineWatched">,
    protected readonly _port: Pick<ComposePort, "showingClaims">,
  ) {}

  forget(): void {
    this._showingSent = undefined;
    this._lineSent = undefined;
  }

  line(): IMessage | undefined {
    const watched = this._catalog.lineWatched();
    if (watched.size === 0 && this._lineSent === undefined) {
      return undefined;
    }
    const line = this._store.state.line;
    const marks: LineLabels = {};
    if (watched.has("variant") && line?.variant) marks.variant = line.variant;
    if (watched.has("speaker") && line?.speaker) marks.speaker = line.speaker;
    const key = JSON.stringify(marks);
    if (key === this._lineSent) {
      return undefined;
    }
    this._lineSent = key;
    return ShowingMessage.type.notification({ changes: {}, line: marks });
  }

  showing(retired: boolean): IMessage | undefined {
    const sent = this._showingSent;
    if (this._catalog.showingWatched().size === 0 && !sent?.size) {
      return undefined;
    }
    const claims = this._port.showingClaims();
    const changes: Record<string, number> = {};
    for (const name of [...new Set([...claims.keys(), ...(sent?.keys() ?? [])])].sort()) {
      const change = (claims.get(name) ?? 0) - (sent?.get(name) ?? 0);
      if (change !== 0) {
        setOwnEntry(changes, name, change);
      }
    }
    if (sent && Object.keys(changes).length === 0) {
      return undefined;
    }
    this._showingSent = claims;
    return ShowingMessage.type.notification({
      changes,
      ...(sent ? {} : { reset: true }),
      ...(retired ? { retired } : {}),
    });
  }

  matches(claims: ReadonlyMap<string, number>): boolean {
    const sent = this._showingSent ?? new Map<string, number>();
    return claims.size === sent.size && [...claims].every(([name, count]) => sent.get(name) === count);
  }
}
