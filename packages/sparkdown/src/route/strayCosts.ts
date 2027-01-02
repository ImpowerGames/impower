import type { StoryEdge, StoryNode } from "./storyGraph";

export type EdgesOf = (node: StoryNode) => readonly StoryEdge[];

export type StraysOn = (node: StoryNode, edge: StoryEdge) => number;

interface Arrival {
  readonly node: StoryNode;
  readonly strays: number;
}

interface Departure {
  readonly node: StoryNode;
  readonly edge: StoryEdge;
}

interface Reached {
  readonly cost: number;
  readonly from: Arrival[];
}

class CostQueue<T> {
  protected readonly _waiting: T[][] = [];

  add(item: T, cost: number): void {
    (this._waiting[cost] ??= []).push(item);
  }

  *upTo(most: () => number): Generator<[T, number]> {
    for (
      let cost = 0;
      cost < this._waiting.length && cost <= most();
      cost += 1
    ) {
      const items = (this._waiting[cost] ??= []);
      for (let at = 0; at < items.length; at += 1) {
        yield [items[at]!, cost];
      }
    }
  }
}

export class StrayCosts {
  protected readonly _known = new Map<StoryNode, number>();

  protected readonly _ends = new Map<StoryEdge, StoryNode>();

  constructor(
    protected readonly _edgesOf: EdgesOf,
    protected readonly _straysOn: StraysOn = (_, { strays }) => strays,
  ) {}

  reaches(node: StoryNode): boolean {
    return this.costFrom(node) < Infinity;
  }

  isCheapest(node: StoryNode, edge: StoryEdge): boolean {
    const end = this._ends.get(edge);
    const cost = end && this._known.get(end);
    return (
      cost !== undefined && cost + this._straysOn(node, edge) === this._known.get(node)
    );
  }

  protected costFrom(start: StoryNode): number {
    const known = this._known.get(start);
    if (known !== undefined) {
      return known;
    }
    const { reached, ends, cheapest } = this.explore(start);
    if (cheapest === Infinity) {
      for (const node of reached.keys()) {
        this._known.set(node, Infinity);
      }
    } else {
      this.settle(reached, ends, cheapest);
    }
    return cheapest;
  }

  protected explore(start: StoryNode): {
    reached: ReadonlyMap<StoryNode, Reached>;
    ends: CostQueue<StoryNode>;
    cheapest: number;
  } {
    const reached = new Map<StoryNode, Reached>();
    const ends = new CostQueue<StoryNode>();
    const ahead = new CostQueue<Departure>();
    let cheapest = Infinity;
    const arrive = (node: StoryNode, cost: number, from: Arrival[]): void => {
      reached.set(node, { cost, from });
      const left = node.arrival ? node.owed : this._known.get(node);
      if (left === undefined) {
        for (const edge of this._edgesOf(node)) {
          ahead.add({ node, edge }, cost + this._straysOn(node, edge));
        }
      } else if (left < Infinity) {
        cheapest = Math.min(cheapest, cost + left);
        ends.add(node, left);
      }
    };
    arrive(start, 0, []);
    for (const [{ node, edge }, cost] of ahead.upTo(() => cheapest)) {
      const end = edge.land()?.node;
      if (!end) {
        continue;
      }
      this._ends.set(edge, end);
      const from = { node, strays: this._straysOn(node, edge) };
      const earlier = reached.get(end);
      if (earlier) {
        earlier.from.push(from);
      } else {
        arrive(end, cost, [from]);
      }
    }
    return { reached, ends, cheapest };
  }

  protected settle(
    reached: ReadonlyMap<StoryNode, Reached>,
    ends: CostQueue<StoryNode>,
    cheapest: number,
  ): void {
    const settled = new Set<StoryNode>();
    for (const [node, left] of ends.upTo(() => cheapest)) {
      if (settled.has(node)) {
        continue;
      }
      settled.add(node);
      const { cost, from } = reached.get(node)!;
      if (cost + left === cheapest) {
        this._known.set(node, left);
      }
      for (const before of from) {
        ends.add(before.node, left + before.strays);
      }
    }
  }
}
