export type ScriptChange = "code" | "text" | "file";

interface PendingChange {
  code?: number;
  text?: number;
  file?: number;
}

export interface ReadPoint {
  change: number;
  hasEveryFile: boolean;
}

export class LuauRereads {
  protected _changes = 0;

  protected _pending = new Map<string, Map<string, PendingChange>>();

  get size() {
    return this._pending.size;
  }

  files() {
    return [...this._pending.keys()];
  }

  mark(file: string, script: string, change: ScriptChange) {
    let scripts = this._pending.get(file);
    if (!scripts) {
      this._pending.set(file, (scripts = new Map()));
    }
    let pending = scripts.get(script);
    if (!pending) {
      scripts.set(script, (pending = {}));
    }
    pending[change] = ++this._changes;
  }

  readPoint(hasEveryFile: boolean): ReadPoint {
    return { change: this._changes, hasEveryFile };
  }

  read(file: string, { change, hasEveryFile }: ReadPoint) {
    this.keep(file, (_script, kind, at) => at > change || (kind === "file" && !hasEveryFile));
  }

  isDue(file: string, textMatters: (script: string) => boolean): boolean {
    this.keep(file, (script, kind) => kind !== "text" || textMatters(script));
    return this._pending.has(file);
  }

  forget(file: string) {
    this._pending.delete(file);
  }

  clear() {
    this._pending.clear();
  }

  protected keep(file: string, isKept: (script: string, kind: ScriptChange, at: number) => boolean) {
    const scripts = this._pending.get(file);
    if (!scripts) {
      return;
    }
    for (const [script, pending] of scripts) {
      for (const kind of Object.keys(pending) as ScriptChange[]) {
        if (!isKept(script, kind, pending[kind]!)) {
          delete pending[kind];
        }
      }
      if (Object.keys(pending).length === 0) {
        scripts.delete(script);
      }
    }
    if (scripts.size === 0) {
      this._pending.delete(file);
    }
  }
}
