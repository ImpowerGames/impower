import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tsParser from "@typescript-eslint/parser";
import { ESLint } from "eslint";

export const SIZE_LIMITS_COMMAND = "npm run lint:size-baseline";

export const SIZE_LIMITS_BASELINE_FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "size-limits-baseline.json",
);

export const SIZE_LIMITS_FILES = [
  "packages/{sparkdown,spark-engine,spark-web-player}/src/**/*.{ts,tsx}",
];

export const SIZE_LIMITS_IGNORES = [
  "packages/sparkdown/src/ts-vm/**",
  "packages/sparkdown/src/inkjs/**",
  "packages/sparkdown/src/compiler/typecheck/**",
  "**/vendor/**",
  "packages/spark-engine/src/game/modules/audio/constants/MIDI_POLYPHONIC_OSCILLATORS.ts",
];

export const DEFAULT_LIMITS = {
  "max-lines": 900,
  "max-lines-per-function": 100,
  complexity: 25,
  "max-params": 7,
};

export const MAX_LINES_SLACK = 30;

const RECORDED_LINES_HEADROOM = MAX_LINES_SLACK / 2;

const LINE_RULES = new Set(["max-lines", "max-lines-per-function"]);

const COUNT_PATTERNS = {
  "max-lines": /too many lines \((\d+)\)/,
  "max-lines-per-function": /too many lines \((\d+)\)/,
  complexity: /complexity of (\d+)/,
  "max-params": /too many parameters \((\d+)\)/,
};

export const sizeRules = (limits) =>
  Object.fromEntries(
    Object.entries(limits).map(([rule, max]) => [
      rule,
      [
        "error",
        LINE_RULES.has(rule)
          ? { max, skipBlankLines: true, skipComments: true }
          : max,
      ],
    ]),
  );

export const readBaseline = () =>
  JSON.parse(readFileSync(SIZE_LIMITS_BASELINE_FILE, "utf8"));

export const sizeLimitConfigs = (baseline) => [
  {
    files: SIZE_LIMITS_FILES,
    ignores: SIZE_LIMITS_IGNORES,
    rules: sizeRules(DEFAULT_LIMITS),
  },
  ...Object.entries(baseline).map(([file, limits]) => ({
    files: [file],
    rules: sizeRules(limits),
  })),
];

export const measureOverLimit = async (root) => {
  const eslint = new ESLint({
    cwd: root,
    allowInlineConfig: false,
    overrideConfigFile: true,
    overrideConfig: [
      { files: SIZE_LIMITS_FILES, languageOptions: { parser: tsParser } },
      ...sizeLimitConfigs({}),
    ],
  });
  const measured = {};
  for (const { filePath, messages } of await eslint.lintFiles(SIZE_LIMITS_FILES)) {
    const file = path.relative(root, filePath).replaceAll(path.sep, "/");
    for (const { ruleId, message } of messages) {
      const count = Number(COUNT_PATTERNS[ruleId]?.exec(message)?.[1]);
      if (!Number.isInteger(count)) {
        throw new Error(`${file}: cannot read a count from ${ruleId}: ${message}`);
      }
      measured[file] ??= {};
      measured[file][ruleId] = Math.max(measured[file][ruleId] ?? 0, count);
    }
  }
  return measured;
};

export const baselineProblems = (baseline, measured, root) =>
  Object.entries(baseline).flatMap(([file, limits]) => {
    if (!existsSync(path.join(root, file))) {
      return [`${file} does not exist`];
    }
    return Object.entries(limits).flatMap(([rule, ceiling]) => {
      if (!Object.hasOwn(DEFAULT_LIMITS, rule)) {
        return [`${file} names ${rule}, which is not a size limit`];
      }
      const actual = measured[file]?.[rule];
      if (actual === undefined) {
        return [`${file} is within the default ${rule} limit of ${DEFAULT_LIMITS[rule]}, or exempt`];
      }
      return rule === "max-lines" && ceiling > actual + MAX_LINES_SLACK
        ? [`${file} has a ${rule} ceiling of ${ceiling}, more than ${MAX_LINES_SLACK} above its ${actual} lines`]
        : [];
    });
  });

const mapLimits = (measured, ceilingFor) =>
  Object.fromEntries(
    Object.keys(measured)
      .sort()
      .map((file) => [
        file,
        Object.fromEntries(
          Object.keys(DEFAULT_LIMITS)
            .filter((rule) => measured[file][rule] !== undefined)
            .map((rule) => [rule, ceilingFor(file, rule)])
            .filter(([, ceiling]) => ceiling !== undefined),
        ),
      ])
      .filter(([, limits]) => Object.keys(limits).length > 0),
  );

export const recordBaseline = (measured) =>
  mapLimits(measured, (file, rule) =>
    rule === "max-lines"
      ? measured[file][rule] + RECORDED_LINES_HEADROOM
      : measured[file][rule],
  );

export const tightenBaseline = (baseline, measured) => {
  const recorded = recordBaseline(measured);
  return mapLimits(measured, (file, rule) => {
    const ceiling = baseline[file]?.[rule];
    return ceiling === undefined
      ? undefined
      : Math.min(ceiling, recorded[file][rule]);
  });
};

export const uncoveredCounts = (baseline, measured) =>
  Object.entries(measured).flatMap(([file, counts]) =>
    Object.entries(counts).flatMap(([rule, count]) => {
      const limit = baseline[file]?.[rule] ?? DEFAULT_LIMITS[rule];
      return count > limit ? [`${file}: ${rule} is ${count}, limit ${limit}`] : [];
    }),
  );
