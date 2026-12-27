import { describe, expect, test } from "vitest";
import { DEFAULT_SCHEMA_DEFINITIONS } from "../../../src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { DELAY_LENGTH_MAX, MODULATION_RATES } from "../../../src/game/modules/audio/utils/synthesizeSound";

type Schema = Record<string, unknown>;

const schemas = Object.entries(DEFAULT_SCHEMA_DEFINITIONS as Record<string, { $schema: Schema }>).map(([type, { $schema }]) => [type, $schema] as const);
const schemaOf = (type: string) => schemas.find(([name]) => name === type)![1];

const isRange = (options: unknown): boolean => Array.isArray(options) && options.slice(0, 3).filter((option) => typeof option === "number").length === 3;

const at = (schema: unknown, path: string): any =>
  path.split(".").reduce<any>((value, key) => (Array.isArray(value) ? value[0] : value)?.[key], schema);

function rangesIn(value: unknown, path: readonly string[] = []): string[] {
  if (isRange(value)) return [path.join(".")];
  if (Array.isArray(value)) return value.flatMap((item) => (item !== null && typeof item === "object" ? rangesIn(item, path) : []));
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => (key.startsWith("$") ? [] : rangesIn(inner, [...path, key])));
}

describe("the ranges of the schemas that are limits (I-4229)", () => {
  test("are those of these kinds", () => {
    expect(Object.fromEntries(schemas.flatMap(([type, { $limits }]) => ($limits === undefined ? [] : [[type, $limits]])))).toEqual({
      font: ["font_weight"],
      gradient: ["stops.opacity"],
      graphic: ["shapes.fill_opacity", "shapes.stroke_opacity"],
      shadow: ["layers.opacity"],
      synth: "all",
      typewriter: "all",
    });
  });

  test("each name a range that its schema has", () => {
    for (const [type, schema] of schemas) {
      const { $limits: limits } = schema;
      if (limits === undefined) continue;
      const ranges = rangesIn(schema);
      expect(ranges, type).not.toEqual([]);
      if (Array.isArray(limits)) expect(limits.filter((path) => !ranges.includes(path)), type).toEqual([]);
      for (const path of ranges) {
        const [, min, max] = at(schema, path);
        expect(min, `${type}.${path}`).toBeLessThan(max);
      }
    }
  });

  test("the rates of a synth's modulators and the length of its delay end where the engine caps them", () => {
    const synth = schemaOf("synth");
    for (const [group, { floor, maxRoot }] of Object.entries(MODULATION_RATES)) {
      const [, min, max] = at(synth, `${group}.rate`);
      expect({ group, min, max }).toEqual({ group, min: Math.floor(floor), max: Math.floor(maxRoot ** 2 + floor) });
    }
    expect(at(synth, "delay.length")[2]).toBe(DELAY_LENGTH_MAX);
  });
});
