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

const lintCounts = async (root, files, configs) => {
  const eslint = new ESLint({
    cwd: root,
    allowInlineConfig: false,
    overrideConfigFile: true,
    overrideConfig: [{ files, languageOptions: { parser: tsParser } }, ...configs],
  });
  const measured = {};
  for (const { filePath, messages } of await eslint.lintFiles(files)) {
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

export const measureOverLimit = (root) =>
  lintCounts(root, SIZE_LIMITS_FILES, sizeLimitConfigs({}));

export const measureBaselineFiles = async (baseline, root) => {
  const files = Object.keys(baseline).filter((file) => existsSync(path.join(root, file)));
  const zeroLimits = Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((rule) => [rule, 0]));
  return files.length === 0
    ? {}
    : lintCounts(root, files, [{ files, rules: sizeRules(zeroLimits) }]);
};

const isSizeLimit = (rule) => Object.hasOwn(DEFAULT_LIMITS, rule);

export const baselineErrors = (baseline) =>
  Object.entries(baseline).flatMap(([file, limits]) =>
    Object.keys(limits)
      .filter((rule) => !isSizeLimit(rule))
      .map((rule) => `${file} names ${rule}, which is not a size limit`),
  );

const staleReason = (rule, ceiling, overLimit, count) => {
  if (overLimit === undefined) {
    return count > DEFAULT_LIMITS[rule]
      ? "the file is exempt from the size limits"
      : `within the default limit of ${DEFAULT_LIMITS[rule]}`;
  }
  return rule === "max-lines" && ceiling > overLimit + MAX_LINES_SLACK
    ? `more than ${MAX_LINES_SLACK} lines below the ceiling`
    : undefined;
};

export const baselineWarnings = (baseline, overLimit, counts, root) =>
  Object.entries(baseline).flatMap(([file, limits]) => {
    const ceilings = Object.entries(limits).filter(([rule]) => isSizeLimit(rule));
    const fix = `Run "${SIZE_LIMITS_COMMAND}" and commit the result.`;
    if (!existsSync(path.join(root, file))) {
      const listed = ceilings.map(([rule, ceiling]) => `${rule} ${ceiling}`).join(", ");
      return [`${file} does not exist, but has ceilings in the size limits baseline (${listed}). ${fix}`];
    }
    return ceilings.flatMap(([rule, ceiling]) => {
      const count = counts[file]?.[rule] ?? 0;
      const reason = staleReason(rule, ceiling, overLimit[file]?.[rule], count);
      const measured = LINE_RULES.has(rule) ? `${count} lines` : `a count of ${count}`;
      return reason === undefined
        ? []
        : [`${file} has a ${rule} ceiling of ${ceiling} and ${measured}: ${reason}. ${fix}`];
    });
  });

export const warningLine = (warning, inGitHubActions) =>
  inGitHubActions
    ? `::warning file=scripts/size-limits-baseline.json::${warning}`
    : `warning: ${warning}`;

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
