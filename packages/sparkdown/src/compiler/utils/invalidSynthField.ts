const listItems: Readonly<Record<string, unknown>> = {
  "arpeggio.tones": 0,
  "arpeggio.levels": 0,
  "arpeggio.phases": 0,
  "arpeggio.shapes": "",
  "envelope.points": { time: 0, level: 0 },
};

export function invalidSynthField(value: unknown, expected: unknown, field = ""): string | undefined {
  const example = listItems[field];
  if (example !== undefined) {
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        const error = invalidSynthField(item, example, field + "[" + (index + 1) + "]");
        if (error) return error;
      }
      return undefined;
    }
    if (value == null || (typeof value === "object" && Object.keys(value).length === 0)) return undefined;
    if (field.startsWith("arpeggio.")) return "Arpeggio " + field.slice("arpeggio.".length) + " expects a list.";
    return field + " expects a list.";
  }
  if (expected != null && typeof expected === "object") {
    if (value == null || typeof value !== "object" || Array.isArray(value)) {
      return field + " expects a table.";
    }
    const table = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(expected)) {
      if (key.startsWith("$") || (field === "" && key === "bandpass" && table[key] == null)) continue;
      const error = invalidSynthField(table[key], item, field ? field + "." + key : key);
      if (error) return error;
    }
    return undefined;
  }
  if (typeof expected === "number" && !Number.isFinite(value)) return field + " expects a finite number.";
  if (typeof value !== typeof expected) return field + " expects a " + typeof expected + ".";
  return undefined;
}
