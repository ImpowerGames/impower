import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DURATIONS_FILE = path.join(ROOT, "scripts", "test-durations.json");

const toPosix = (p) => p.split(path.sep).join("/");
const byPath = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function readDurations(file = DURATIONS_FILE) {
  return JSON.parse(readFileSync(file, "utf8"));
}

export function fallbackWeight(known) {
  const values = Object.values(known).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (!values.length) return 1;
  return values[Math.floor(values.length / 2)];
}

export function weigh(files, known) {
  const fallback = fallbackWeight(known);
  return [...new Set(files)]
    .map((file) => ({ file, weight: Number.isFinite(known[file]) ? known[file] : fallback }))
    .sort((a, b) => b.weight - a.weight || byPath(a.file, b.file));
}

export function partition(files, known, count) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error(`Shard count must be a positive integer, not ${count}`);
  const shards = Array.from({ length: count }, () => ({ files: [], load: 0 }));
  for (const { file, weight } of weigh(files, known)) {
    let target = shards[0];
    for (const shard of shards) if (shard.load < target.load) target = shard;
    target.files.push(file);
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
    const specs = new Map(files.map((spec) => [toPosix(path.relative(root, spec.moduleId)), spec]));
    return { known, specs };
  }

  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const { known, specs } = this.specs(files);
    return partition([...specs.keys()], known, count)[index - 1].files.map((file) => specs.get(file));
  }

  async sort(files) {
    const { known, specs } = this.specs(files);
    const failed = (file) => Boolean(this.ctx.cache.getFileTestResults(`${specs.get(file).project.name}:${file}`)?.failed);
    const order = weigh([...specs.keys()], known).map(({ file }) => file);
    return [...order.filter(failed), ...order.filter((file) => !failed(file))].map((file) => specs.get(file));
  }
}
