import { readdirSync } from "node:fs";

const SOURCE = new URL("../../src/", import.meta.url);

const files = readdirSync(SOURCE, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".diagnostics.ts"));

const tables: { default: object }[] = await Promise.all(files.map((file) => import(new URL(file.split("\\").join("/"), SOURCE).href)));

const TABLE_CODES: ReadonlySet<string> = new Set(tables.flatMap((table) => Object.keys(table.default)));

export const isTableCode = (code: unknown): boolean => typeof code === "string" && TABLE_CODES.has(code);
