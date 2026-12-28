import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SOURCE = join(import.meta.dirname, "../../src");

const files = readdirSync(SOURCE, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".diagnostics.ts"));

const tables: { default: object }[] = await Promise.all(files.map((file) => import(pathToFileURL(join(SOURCE, file)).href)));

const TABLE_CODES: ReadonlySet<string> = new Set(tables.flatMap((table) => Object.keys(table.default)));

export const isTableCode = (code: unknown): boolean => typeof code === "string" && TABLE_CODES.has(code);
