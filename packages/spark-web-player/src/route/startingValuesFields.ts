import {
  forgetPlayedScene,
  forgetPlayedValues,
  recordPlayedValues,
  type PlayedValues,
  type PlayedValueSet,
} from "@impower/sparkdown/src/program/playedValues";
import {
  changeStartingValues,
  ownEntry,
  type StartingValues,
} from "@impower/sparkdown/src/program/startingValueLiterals";

export interface PendingChange {
  edit: number;
  value: string | null;
}

export interface PlayedForget {
  keys: readonly string[];
  all?: true;
}

export interface SentChange {
  edit: number;
  changes: Record<string, string | null>;
  forget?: PlayedForget;
}

type PlayedChange = { start: string; forget: PlayedForget } | { run: PlayedValues };

export interface PendingPlayed {
  edit: number;
  change: PlayedChange;
  settled: boolean;
}

export interface FieldState {
  draft?: string;
  pending?: PendingChange;
  refused?: true;
}

export interface StartingValuesFields {
  kept?: StartingValues;
  played?: PlayedValues;
  followsPlayed: boolean;
  pendingPlayed: readonly PendingPlayed[];
  fields: ReadonlyMap<string, FieldState>;
  settled: ReadonlyMap<string, number>;
  edits: number;
}

export interface FieldsView {
  values: Record<string, string>;
  drafts: Record<string, string>;
  unsaved: Record<string, string>;
  played?: PlayedValueSet;
}

const fieldId = (start: string, key: string) => `${start}\n${key}`;

const splitId = (id: string): [start: string, key: string] => {
  const at = id.indexOf("\n");
  return [id.slice(0, at), id.slice(at + 1)];
};

const isEmpty = (field: FieldState) =>
  field.draft === undefined &&
  field.pending === undefined &&
  field.refused === undefined;

const withFields = (
  state: StartingValuesFields,
  change: (fields: Map<string, FieldState>) => void,
): StartingValuesFields => {
  const fields = new Map(state.fields);
  change(fields);
  const shown = shownValues({ ...state, fields });
  const played = shownPlayed(state);
  for (const [id, field] of fields) {
    const [start, key] = splitId(id);
    const value = ownEntry(shown, start)?.[key];
    const playedValue = ownEntry(played, start)?.values[key];
    const kept =
      field.draft === (value ?? (playedValue === undefined ? "" : null))
        ? { ...field, draft: undefined }
        : field;
    if (isEmpty(kept)) {
      fields.delete(id);
    } else {
      fields.set(id, kept);
    }
  }
  return { ...state, fields };
};

const fieldsOf = (state: StartingValuesFields, start: string) =>
  [...state.fields].flatMap(([id, field]) => {
    const [fieldStart, key] = splitId(id);
    return fieldStart === start ? [[key, field] as const] : [];
  });

const withPlayed = (played: PlayedValues, change: PlayedChange): PlayedValues => {
  if ("run" in change) {
    return recordPlayedValues(played, change.run);
  }
  const { start, forget } = change;
  return forget.all
    ? forgetPlayedScene(played, start)
    : forgetPlayedValues(played, start, forget.keys);
};

const samePlayed = (a: PlayedValues, b: PlayedValues): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const waitingPlayed = (
  state: StartingValuesFields,
  applies: (change: PlayedChange) => boolean,
): PlayedValues | undefined =>
  state.played &&
  state.pendingPlayed
    .filter(({ change, settled }) => !settled && applies(change))
    .reduce((played, { change }) => withPlayed(played, change), state.played);

export const shownPlayed = (
  state: StartingValuesFields,
): PlayedValues | undefined =>
  state.followsPlayed ? waitingPlayed(state, () => true) : undefined;

export const heldPlayed = (
  state: StartingValuesFields,
): PlayedValues | undefined => waitingPlayed(state, (change) => "run" in change);

export const emptyFields = (): StartingValuesFields => ({
  followsPlayed: true,
  pendingPlayed: [],
  fields: new Map(),
  settled: new Map(),
  edits: 0,
});

export const shownValues = (
  state: StartingValuesFields,
): StartingValues | undefined => {
  if (!state.kept) {
    return undefined;
  }
  let values = state.kept;
  for (const [id, field] of state.fields) {
    if (field.pending) {
      const [start, key] = splitId(id);
      values = changeStartingValues(values, start, {
        [key]: field.pending.value,
      });
    }
  }
  return values;
};

export const fieldsView = (
  state: StartingValuesFields,
  start: string,
  firstOf: (key: string) => string | undefined,
): FieldsView => {
  const values = { ...ownEntry(shownValues(state), start) };
  const played = ownEntry(shownPlayed(state), start);
  const drafts: Record<string, string> = {};
  const unsaved: Record<string, string> = {};
  for (const [key, field] of fieldsOf(state, start)) {
    if (field.draft !== undefined) {
      drafts[key] = field.draft;
    }
    if (field.refused && field.draft === undefined) {
      unsaved[key] =
        values[key] ?? played?.values[key] ?? firstOf(key) ?? "nil";
    }
  }
  return { values, drafts, unsaved, ...(played ? { played } : {}) };
};

export const drafted = (
  state: StartingValuesFields,
  start: string,
  key: string,
  text: string | null,
): StartingValuesFields =>
  withFields(state, (fields) => {
    const field = fields.get(fieldId(start, key)) ?? {};
    fields.set(fieldId(start, key), {
      ...field,
      draft: text ?? undefined,
    });
  });

export const changed = (
  state: StartingValuesFields,
  start: string,
  changes: Record<string, string | null>,
  forget?: PlayedForget,
): { state: StartingValuesFields } & SentChange => {
  const edit = state.edits + 1;
  const pendingPlayed = forget
    ? [...state.pendingPlayed, { edit, change: { start, forget }, settled: false }]
    : state.pendingPlayed;
  const next = withFields({ ...state, edits: edit, pendingPlayed }, (fields) => {
    for (const key of forget?.keys ?? []) {
      fields.set(fieldId(start, key), {
        pending: fields.get(fieldId(start, key))?.pending,
      });
    }
    for (const [key, value] of Object.entries(changes)) {
      fields.set(fieldId(start, key), { pending: { edit, value } });
    }
  });
  return { state: next, edit, changes, ...(forget ? { forget } : {}) };
};

const playedAnswered = (
  state: StartingValuesFields,
  edit: number,
  kept: boolean,
): StartingValuesFields => {
  const waiting = state.pendingPlayed.find((pending) => pending.edit === edit);
  if (!waiting) {
    return state;
  }
  return {
    ...state,
    pendingPlayed: state.pendingPlayed.filter((pending) => pending !== waiting),
    ...(state.played && kept && !waiting.settled
      ? { played: withPlayed(state.played, waiting.change) }
      : {}),
  };
};

export const runRecorded = (
  state: StartingValuesFields,
  run: PlayedValues,
): { state: StartingValuesFields; edit: number } => {
  const edit = state.edits + 1;
  return {
    state: {
      ...state,
      edits: edit,
      pendingPlayed: [...state.pendingPlayed, { edit, change: { run }, settled: false }],
    },
    edit,
  };
};

export const runAnswered = playedAnswered;

export const answered = (
  state: StartingValuesFields,
  start: string,
  sent: SentChange,
  kept: boolean,
): StartingValuesFields => {
  const settled = new Map(state.settled);
  const newer: Record<string, string | null> = {};
  if (kept) {
    for (const [key, value] of Object.entries(sent.changes)) {
      if ((settled.get(fieldId(start, key)) ?? 0) < sent.edit) {
        settled.set(fieldId(start, key), sent.edit);
        newer[key] = value;
      }
    }
  }
  const forgotten = !!state.pendingPlayed.find(({ edit }) => edit === sent.edit)?.settled;
  const playedNext = playedAnswered(state, sent.edit, kept);
  const next = kept
    ? {
        ...playedNext,
        settled,
        kept: changeStartingValues(state.kept ?? {}, start, newer),
      }
    : playedNext;
  return withFields(next, (fields) => {
    for (const key of sent.forget?.keys ?? []) {
      const field = fields.get(fieldId(start, key));
      if (!field?.pending) {
        fields.set(fieldId(start, key), {
          ...field,
          refused: kept || forgotten ? undefined : true,
        });
      }
    }
    for (const [key, field] of fieldsOf(state, start)) {
      if (field.pending?.edit !== sent.edit) {
        continue;
      }
      fields.set(
        fieldId(start, key),
        kept ? { draft: field.draft } : { draft: field.draft, refused: true },
      );
    }
  });
};

export const hostSent = (
  state: StartingValuesFields,
  values: StartingValues,
  played?: PlayedValues,
): StartingValuesFields => {
  const settled = new Map(state.settled);
  let settling = played !== undefined;
  const pendingPlayed = state.pendingPlayed.map((pending) => {
    settling &&=
      pending.settled ||
      samePlayed(withPlayed(played!, pending.change), played!);
    return { ...pending, settled: pending.settled || settling };
  });
  const sent = { ...state, kept: values, played, settled, pendingPlayed };
  return withFields(sent, (fields) => {
    for (const [id, field] of state.fields) {
      const [start, key] = splitId(id);
      const now = ownEntry(values, start)?.[key];
      const playedAgain =
        ownEntry(played, start)?.values[key] ===
        ownEntry(state.played, start)?.values[key];
      const pending =
        field.pending && now !== (field.pending.value ?? undefined)
          ? field.pending
          : undefined;
      if (field.pending && !pending) {
        settled.set(id, Math.max(settled.get(id) ?? 0, field.pending.edit));
      }
      fields.set(id, {
        draft: field.draft,
        pending,
        refused: now === undefined && playedAgain ? field.refused : undefined,
      });
    }
  });
};

export const startChanged = (
  state: StartingValuesFields,
  start: string | undefined,
): StartingValuesFields =>
  withFields(state, (fields) => {
    for (const [id, field] of state.fields) {
      if (splitId(id)[0] !== start) {
        fields.set(id, { pending: field.pending });
      }
    }
  });

export const resetAll = (
  state: StartingValuesFields,
  start: string,
): {
  state: StartingValuesFields;
  changes: Record<string, string | null>;
  forget?: PlayedForget;
} => {
  const played = ownEntry(shownPlayed(state), start);
  const changes = Object.fromEntries(
    Object.keys(ownEntry(shownValues(state), start) ?? {}).map((key) => [
      key,
      null,
    ]),
  );
  const next = withFields(state, (fields) => {
    for (const [key, field] of fieldsOf(state, start)) {
      fields.set(fieldId(start, key), { ...field, draft: undefined });
    }
  });
  return {
    state: next,
    changes,
    ...(played ? { forget: { keys: Object.keys(played.values), all: true } } : {}),
  };
};
