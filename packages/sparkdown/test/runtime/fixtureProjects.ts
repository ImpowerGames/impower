import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const MAIN_FILE = "main.sd";

export interface FixtureProject {
  readonly name: string;
  readonly files: readonly (readonly [path: string, file: string])[];
}

const slashed = (path: string): string => path.split(sep).join("/");

const scriptsUnder = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        return scriptsUnder(full);
      }
      return name.endsWith(".sd") ? [full] : [];
    });

export const fixtureProjects = (dir: string = FIXTURE_ROOT, root: string = dir): FixtureProject[] => {
  const name = slashed(relative(root, dir));
  if (existsSync(join(dir, MAIN_FILE))) {
    return [{ name, files: scriptsUnder(dir).map((file) => [slashed(relative(dir, file)), file]) }];
  }
  return readdirSync(dir)
    .sort()
    .flatMap((entry): FixtureProject[] => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        return fixtureProjects(full, root);
      }
      return entry.endsWith(".sd") ? [{ name: `${name}/${entry.slice(0, -3)}`, files: [[MAIN_FILE, full]] }] : [];
    });
};
