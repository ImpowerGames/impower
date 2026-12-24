import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DURATIONS_FILE = path.join(ROOT, "scripts", "test-durations.json");
export const DURATION_SHARDS_ENV = "IMPOWER_DURATION_SHARDS";

const toPosix = (p) => p.split(path.sep).join("/");
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function readDurations(file = DURATIONS_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function fallbackWeight(known) {
  const values = Object.values(known).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!values.length) return 1;
  return values[Math.floor(values.length / 2)];
}

export function weigh(items, known, fileOf = (item) => item) {
  const fallback = fallbackWeight(known);
  return [...new Set(items)]
    .map((item) => {
      const file = fileOf(item);
      return { item, file, weight: Number.isFinite(known[file]) ? known[file] : fallback };
    })
    .sort((a, b) => b.weight - a.weight || byText(a.file, b.file) || byText(a.item, b.item));
}

export function partition(items, known, count, fileOf) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`Shard count must be a positive integer, not ${count}`);
  const shards = Array.from({ length: count }, () => ({ files: [], load: 0 }));
  for (const { item, weight } of weigh(items, known, fileOf)) {
    let target = shards[0];
    for (const shard of shards) if (shard.load < target.load) target = shard;
    target.files.push(item);
    target.load += weight;
  }
  return shards;
}

export class DurationSequencer {
  constructor(ctx) {
    this.ctx = ctx;
  }

  specs(files) {
    const { root } = this.ctx.config;
    const known = readDurations()[toPosix(path.relative(ROOT, root))] ?? {};
    const specs = new Map();
    for (const spec of files) {
      const file = toPosix(path.relative(root, spec.moduleId));
      specs.set(`${spec.project.name}:${file}`, { spec, file });
    }
    return { known, specs, fileOf: (key) => specs.get(key).file };
  }

  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const { known, specs, fileOf } = this.specs(files);
    return partition([...specs.keys()], known, count, fileOf)[index - 1].files.map((key) => specs.get(key).spec);
  }

  async sort(files) {
    const { known, specs, fileOf } = this.specs(files);
    const failed = (key) => Boolean(this.ctx.cache.getFileTestResults(key)?.failed);
    const order = weigh([...specs.keys()], known, fileOf).map(({ item }) => item);
    return [...order.filter(failed), ...order.filter((key) => !failed(key))].map((key) => specs.get(key).spec);
  }
}

export function durationShards(env = process.env) {
  return env[DURATION_SHARDS_ENV] === "1" ? { sequencer: DurationSequencer } : {};
}
