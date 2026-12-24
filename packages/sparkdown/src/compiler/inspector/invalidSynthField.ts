const listItems: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "arpeggio.steps": { tone: 0, level: 0, phase: 0, shape: "" },
  "envelope.points": { time: 0, level: 0 },
};

const optionalItemFields = new Set(["arpeggio.steps"]);

const closedTables = new Set(["arpeggio"]);

interface SynthFieldChoices {
  shapes?: readonly string[];
  directions?: readonly string[];
}

function unknownField(
  table: Readonly<Record<string, unknown>>,
  known: object,
  field: string,
  noun: string,
): string | undefined {
  const names = Object.keys(known).filter((key) => !key.startsWith("$"));
  const unknown = Object.keys(table).find((key) => !key.startsWith("$") && !names.includes(key));
  return unknown === undefined
    ? undefined
    : field + "." + unknown + " is not a field of this " + noun + "; use " + names.join(", ") + ".";
}

function invalidListField(
  value: unknown,
  example: Readonly<Record<string, unknown>>,
  choices: SynthFieldChoices,
  field: string,
): string | undefined {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const itemField = field + "[" + (index + 1) + "]";
      const error = optionalItemFields.has(field)
        ? invalidOptionalRecord(item, example, choices, itemField)
        : invalidSynthField(item, example, choices, itemField);
      if (error) return error;
    }
    return undefined;
  }
  if (value == null || (typeof value === "object" && Object.keys(value).length === 0)) return undefined;
  if (field.startsWith("arpeggio.")) return "Arpeggio " + field.slice("arpeggio.".length) + " expects a list.";
  return field + " expects a list.";
}

function invalidTableField(
  value: unknown,
  expected: object,
  choices: SynthFieldChoices,
  field: string,
): string | undefined {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return field + " expects a table.";
  }
  const table = value as Record<string, unknown>;
  for (const [key, item] of Object.entries(expected)) {
    if (key.startsWith("$") || (field === "" && key === "bandpass" && table[key] == null)) continue;
    const error = invalidSynthField(table[key], item, choices, field ? field + "." + key : key);
    if (error) return error;
  }
  return closedTables.has(field) ? unknownField(table, expected, field, "table") : undefined;
}

function invalidScalarField(
  value: unknown,
  expected: unknown,
  choices: SynthFieldChoices,
  field: string,
): string | undefined {
  if (typeof expected === "number" && !Number.isFinite(value)) return field + " expects a finite number.";
  if (typeof value !== typeof expected) return field + " expects a " + typeof expected + ".";
  if (typeof value !== "string") return undefined;
  if (choices.shapes && (field === "shape" || field.endsWith(".shape")) && !choices.shapes.includes(value)) {
    return field + " has an unsupported oscillator shape '" + value + "'.";
  }
  if (field === "arpeggio.direction" && choices.directions && !choices.directions.includes(value)) {
    return "Arpeggio direction must be " + choices.directions.join(", ") + ".";
  }
  return undefined;
}

export function invalidSynthField(
  value: unknown,
  expected: unknown,
  choices: SynthFieldChoices,
  field = "",
): string | undefined {
  const example = listItems[field];
  if (example !== undefined) return invalidListField(value, example, choices, field);
  if (expected != null && typeof expected === "object") return invalidTableField(value, expected, choices, field);
  return invalidScalarField(value, expected, choices, field);
}

function invalidOptionalRecord(
  value: unknown,
  example: Readonly<Record<string, unknown>>,
  choices: SynthFieldChoices,
  field: string,
): string | undefined {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return field + " expects a table.";
  const record = value as Record<string, unknown>;
  const unknown = unknownField(record, example, field, "record");
  if (unknown) return unknown;
  for (const [key, item] of Object.entries(record)) {
    if (key.startsWith("$")) continue;
    const error = invalidSynthField(item, example[key], choices, field + "." + key);
    if (error) return error;
  }
  return undefined;
}
