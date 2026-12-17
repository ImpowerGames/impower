import type { RewrittenChunk } from "@impower/sparkdown/src/compiler/types/ProgramChangeSummary";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types/SparkProgram";
import type { ProgramRoot } from "@impower/sparkdown/src/program/ProgramRoot";

export interface ChangeStep {
  readonly scenes: readonly string[];
  readonly rewritten: RewrittenChunk[];
}

interface ChangeLink extends ChangeStep {
  readonly since: number;
}

const sceneIn = (root: ProgramRoot, id: number) => {
  const at = root.position(id);
  return at ? (root.sceneOf(at.sequence) ?? "") : "";
};

export class ChangeChain {
  protected _links = new Map<number, ChangeLink>();

  protected _newest?: SparkProgram;

  hold(program: SparkProgram): void {
    const id = program.changes?.id;
    if (id === undefined) {
      this._links.clear();
      this._newest = undefined;
      return;
    }
    const newest = this._newest?.changes?.id;
    if (newest !== undefined && this.linksBetween(newest, id)) {
      return;
    }
    const link = this.linkFrom(this._newest, program);
    if (link) {
      this._links.set(id, link);
    } else {
      this._links.clear();
    }
    this._newest = program;
  }

  stepsBetween(
    from: SparkProgram | undefined,
    to: SparkProgram,
  ): ChangeStep[] | undefined {
    const older = from?.changes?.id;
    const newer = to.changes?.id;
    if (older === undefined || newer === undefined) {
      return undefined;
    }
    const forward = this.linksBetween(newer, older);
    if (forward) {
      return forward.reverse();
    }
    return this.linksBetween(older, newer)?.map((link) => ({
      scenes: link.scenes,
      rewritten: link.rewritten.map(({ from, to, sharedWords }) => ({
        from: to,
        to: from,
        sharedWords,
      })),
    }));
  }

  forgetThrough(program: SparkProgram): void {
    const id = program.changes?.id;
    for (const linked of this._links.keys()) {
      if (id === undefined || linked <= id) {
        this._links.delete(linked);
      }
    }
  }

  protected linksBetween(newer: number, older: number): ChangeLink[] | undefined {
    const links: ChangeLink[] = [];
    let at = newer;
    while (at > older) {
      const link = this._links.get(at);
      if (!link) {
        return undefined;
      }
      links.push(link);
      at = link.since;
    }
    return at === older ? links : undefined;
  }

  protected linkFrom(
    newest: SparkProgram | undefined,
    program: SparkProgram,
  ): ChangeLink | undefined {
    const changes = program.changes;
    const chunks = changes?.chunks;
    if (
      !newest?.chunks ||
      !program.chunks ||
      !chunks ||
      changes.since === undefined ||
      changes.since !== newest.changes?.id
    ) {
      return undefined;
    }
    const scenes = new Set<string>();
    for (const id of chunks.emitted) {
      scenes.add(sceneIn(program.chunks, id));
    }
    for (const id of chunks.dropped) {
      scenes.add(sceneIn(newest.chunks, id));
    }
    return {
      since: changes.since,
      scenes: [...scenes],
      rewritten: chunks.rewritten,
    };
  }
}
