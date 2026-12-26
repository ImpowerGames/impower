import { BUILTINS_PRELUDE_SOURCE } from "@impower/sparkdown/src/compiler/builtins";
import { type ConfigField, readDefine } from "@impower/sparkdown/src/compiler/lower";
import { sharedSparkdownParser, topLevelNodes } from "@impower/sparkdown/src/compiler/syntax";

export interface BuiltinSetting {
  text: string;
  settings?: BuiltinSettings;
}

export type BuiltinSettings = ReadonlyMap<string, BuiltinSetting>;

const CONFIG_DEFINES = /^define config\.(\w+) \{\r?\n(?:[ \t].*\r?\n)*\}/gm;

const settingsOf = (
  fields: readonly ConfigField[],
  read: (from: number, to: number) => string,
): { text: string; settings: BuiltinSettings } => {
  const settings = new Map<string, BuiltinSetting>();
  const entries: string[] = [];
  for (const field of fields) {
    if (field.kind === "pending") continue;
    const { value } = field;
    const setting: BuiltinSetting =
      value.kind === "table" ? settingsOf(value.fields, read) : { text: read(value.span.from, value.span.to).trim() };
    if (field.kind === "item") {
      entries.push(setting.text);
    } else {
      settings.set(field.key, setting);
      entries.push(`${field.key} = ${setting.text}`);
    }
  }
  return { text: entries.length ? `{ ${entries.join(", ")} }` : "{}", settings };
};

const readSettings = (define: string): BuiltinSettings => {
  const source = `${define}\n`;
  const read = (from: number, to: number) => source.slice(from, to);
  const node = topLevelNodes(sharedSparkdownParser().parse(source)).find(({ name }) => name === "LuauDefine");
  return node ? settingsOf(readDefine(node, read).fields, read).settings : new Map();
};

let defines: ReadonlyMap<string, string> | undefined;

const settingsByName = new Map<string, BuiltinSettings>();

export const isBuiltinConfig = (name: string): boolean => {
  defines ??= new Map([...BUILTINS_PRELUDE_SOURCE.matchAll(CONFIG_DEFINES)].map(([define, key]) => [key!, define]));
  return defines.has(name);
};

export const builtinConfigSettings = (name: string, path: readonly string[] = []): BuiltinSettings | undefined => {
  if (!isBuiltinConfig(name)) return undefined;
  let settings = settingsByName.get(name);
  if (!settings) settingsByName.set(name, (settings = readSettings(defines!.get(name)!)));
  for (const key of path) settings = settings?.get(key)?.settings;
  return settings;
};
