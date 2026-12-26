type Repository = Record<string, any>;

const replaceIncludes = (value: any, replace: Record<string, string>, used: Set<string>): any => {
  if (Array.isArray(value)) return value.map((item) => replaceIncludes(item, replace, used));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, any> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "include" && typeof item === "string" && item.startsWith("#") && Object.hasOwn(replace, item.slice(1))) {
      used.add(item.slice(1));
      out[key] = `#${replace[item.slice(1)]}`;
    } else {
      out[key] = replaceIncludes(item, replace, used);
    }
  }
  return out;
};

export const expandGrammarVariants = (repository: Repository | undefined): void => {
  if (!repository) return;
  const fail = (name: string, message: string): never => {
    throw new Error(`Grammar build: variant \`${name}\` ${message}`);
  };
  const variants = Object.keys(repository).filter((name) => repository[name] && "variantOf" in repository[name]);
  const expanded: Repository = {};
  for (const name of variants) {
    const { variantOf, replace = {}, ...overrides } = repository[name];
    if ("node" in overrides) fail(name, "takes its node name from the rule it is a variant of");
    if (typeof variantOf !== "string" || !Object.hasOwn(repository, variantOf)) {
      fail(name, `names no rule of the repository in variantOf (got ${JSON.stringify(variantOf)})`);
    }
    if ("variantOf" in repository[variantOf]) fail(name, `is a variant of \`${variantOf}\`, which is a variant itself`);
    if (!replace || typeof replace !== "object" || Array.isArray(replace) || Object.keys({ ...replace, ...overrides }).length === 0) {
      fail(name, "needs a replace map of the includes it changes, or a key of its own");
    }
    for (const [from, to] of Object.entries<any>(replace)) {
      if (typeof to !== "string" || !Object.hasOwn(repository, to)) {
        fail(name, `replaces \`${from}\` with \`${to}\`, which is no rule of the repository`);
      }
    }
    const used = new Set<string>();
    const original = repository[variantOf];
    const copy = replaceIncludes(structuredClone(original), replace, used);
    const unused = Object.keys(replace).filter((from) => !used.has(from));
    if (unused.length > 0) fail(name, `replaces ${unused.join(", ")}, which \`${variantOf}\` does not include`);
    for (const key of Object.keys(overrides)) {
      if (!(key in original)) fail(name, `overrides \`${key}\`, which \`${variantOf}\` does not have`);
    }
    expanded[name] = { ...copy, ...overrides, node: original.node ?? variantOf };
  }
  Object.assign(repository, expanded);
};
