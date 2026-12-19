import {
  tableKeyId,
  type FactPlace,
  type ProjectReadView,
  type Table,
} from "./contracts";
import {
  READ_ENTRY,
  READ_GET,
  READ_HAS,
  READ_NAMES,
  READ_TYPES,
  sameStructure,
  type Evaluation,
} from "./validationSession";

const readId = (op: number, ...args: unknown[]) =>
  [op, ...args.map((arg) => tableKeyId(arg))].join("\u0000");

export interface Replayed {
  matches: boolean;
  replayed: unknown;
  recorded: unknown;
}

export const evaluationName = (evaluation: Evaluation): string =>
  evaluation.kind === "table"
    ? evaluation.table.name
    : evaluation.kind === "group"
      ? evaluation.group.name
      : evaluation.kind === "project"
        ? evaluation.check.name
        : evaluation.validator.name;

function buildReplayView(evaluation: Evaluation): ProjectReadView {
  const answers = new Map<string, unknown>();
  const tables = new Map<Table<any, any>, string>();
  const tableId = (table: Table<any, any>) => {
    let id = tables.get(table);
    if (id === undefined) {
      id = `${tables.size}`;
      tables.set(table, id);
    }
    return id;
  };
  for (const read of evaluation.reads) {
    const id =
      read.op === READ_GET
        ? readId(read.op, tableId(read.table!), read.key)
        : readId(read.op, read.type ?? "", read.name ?? "");
    answers.set(id, read.value);
  }
  const replayedName = evaluationName(evaluation);
  const answer = (id: string, call: string) => {
    if (!answers.has(id)) {
      throw new Error(
        `Replay of ${replayedName} called ${call}, which the run it replays did not`,
      );
    }
    return answers.get(id);
  };
  return {
    has: (type, name) =>
      answer(readId(READ_HAS, type, name), `has(${type}, ${name})`) as boolean,
    entry: (type, name) =>
      answer(readId(READ_ENTRY, type, name), `entry(${type}, ${name})`),
    names: (type) =>
      answer(
        readId(READ_NAMES, type, ""),
        `names(${type})`,
      ) as readonly string[],
    types: () =>
      answer(readId(READ_TYPES, "", ""), "types()") as readonly string[],
    get: <Key, Value>(table: Table<Key, Value>, key: Key) =>
      answer(
        readId(READ_GET, tableId(table), key),
        `get(${table.name}, ${tableKeyId(key)})`,
      ) as Value,
  };
}

export const replayEvaluation = (evaluation: Evaluation): Replayed => {
  const view = buildReplayView(evaluation);
  const replayedName = evaluationName(evaluation);
  if (evaluation.kind === "table") {
    const replayed = evaluation.table.compute(evaluation.key, view);
    const matches =
      Object.is(replayed, evaluation.value) ||
      (evaluation.table.equal
        ? evaluation.table.equal(evaluation.value, replayed)
        : sameStructure(replayed, evaluation.value));
    return { matches, replayed, recorded: evaluation.value };
  }
  if (evaluation.kind === "project") {
    const outcomes = evaluation.check.check(evaluation.key, view);
    return {
      matches: sameStructure(outcomes, evaluation.outcomes),
      replayed: outcomes,
      recorded: evaluation.outcomes,
    };
  }
  if (evaluation.kind === "group") {
    const places = new Map(
      evaluation.places.map((read) => [
        `${read.fact}\u0000${read.offset}`,
        read.value,
      ]),
    );
    const place = (fact: number, offset = 0): FactPlace => {
      const id = `${fact}\u0000${offset}`;
      if (!places.has(id)) {
        throw new Error(
          `Replay of ${replayedName} asked for the place of fact ${fact} at ${offset}, which the run it replays did not`,
        );
      }
      return places.get(id)!;
    };
    const outcomes = evaluation.group.check(
      evaluation.key,
      evaluation.facts,
      view,
      place,
    );
    return {
      matches: sameStructure(outcomes, evaluation.outcomes),
      replayed: outcomes,
      recorded: evaluation.outcomes,
    };
  }
  const facts: [string, unknown][] = [];
  const outcomes = evaluation.validator.check(
    evaluation.item,
    view,
    (key: string, fact: unknown) => {
      facts.push([key, fact]);
    },
  );
  const replayed = { outcomes, facts };
  const recorded = { outcomes: evaluation.outcomes, facts: evaluation.facts };
  return { matches: sameStructure(replayed, recorded), replayed, recorded };
};
