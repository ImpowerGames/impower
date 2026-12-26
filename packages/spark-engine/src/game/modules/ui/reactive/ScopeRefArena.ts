import { setOwnEntry } from "../../../core/utils/ownEntry";
import { isStoryRef, refKey, type StoryRef } from "./storyValues";

export interface ScopeRefsPort {
  hold(ref: StoryRef): boolean;
  release(ref: StoryRef): void;
}

type ScopeRefs = Map<string, StoryRef>;

export class ScopeRefArena<Scope extends Record<string, unknown> = Record<string, unknown>> {
  protected readonly _refsOf = new WeakMap<Scope, ScopeRefs>();

  protected readonly _live = new Set<ScopeRefs>();

  protected _undisposed?: FinalizationRegistry<ScopeRefs>;

  constructor(protected readonly _port: ScopeRefsPort) {}

  get held(): number {
    let held = 0;
    for (const refs of this._live) {
      held += refs.size;
    }
    return held;
  }

  bind(scope: Scope, name: string, value: unknown): void {
    const refs = this._refsOf.get(scope);
    const before = refs?.get(name);
    if (!before || !isStoryRef(value) || refKey(before) !== refKey(value)) {
      if (before) {
        refs!.delete(name);
        this._port.release(before);
      }
      if (isStoryRef(value) && this._port.hold(value)) {
        const into = refs ?? this.open(scope);
        into.set(name, value);
        this._live.add(into);
      }
    }
    setOwnEntry<unknown>(scope, name, value);
  }

  hold(values: readonly unknown[]): () => void {
    const held = values.filter(isStoryRef).filter((ref) => this._port.hold(ref));
    return () => held.splice(0).forEach((ref) => this._port.release(ref));
  }

  whileHolding(values: readonly unknown[], work: () => void): void {
    const release = this.hold(values);
    try {
      work();
    } finally {
      release();
    }
  }

  releaseScope(scope: Scope): void {
    const refs = this._refsOf.get(scope);
    if (refs) {
      this._refsOf.delete(scope);
      this._undisposed?.unregister(scope);
      this.release(refs);
    }
  }

  releaseAll(): void {
    for (const refs of [...this._live]) {
      this.release(refs);
    }
  }

  reportUndisposed(report: (names: readonly string[]) => void): void {
    this._undisposed = new FinalizationRegistry((refs) => {
      if (refs.size > 0) {
        report([...refs.keys()]);
      }
    });
  }

  protected open(scope: Scope): ScopeRefs {
    const refs: ScopeRefs = new Map();
    this._refsOf.set(scope, refs);
    this._undisposed?.register(scope, refs, scope);
    return refs;
  }

  protected release(refs: ScopeRefs): void {
    this._live.delete(refs);
    for (const ref of refs.values()) {
      this._port.release(ref);
    }
    refs.clear();
  }
}
