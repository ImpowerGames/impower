import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const CONTROL_BOX = "&:where(:not(label)), > :where(.control)";
const TINT_ALPHA = 0.1;
const TINT = "&:where(:not(@busy)) @before";
const TINT_ON = "@hovered @before, @pressed @before, @focused @before";

const CUTSCENE = "layouts :has(> * > &) > cutscene";

const TEXTLESS: { name: string; holds: (path: string, alpha: number) => boolean }[] = [
  ...["loading >> background", "loading >> bar", "loading >> level", CUTSCENE, "progress"].map((style) => ({
    name: style,
    holds: (path: string) => path === style || path.startsWith(`${style} `),
  })),
  ...["checkbox", "radio", "switch", "slider"].map((style) => ({
    name: `${style} control box`,
    holds: (path: string) => path.startsWith(`${style} ${CONTROL_BOX}`),
  })),
  { name: "hover and pressed tint", holds: (path) => path.endsWith(` ${TINT}`) },
  { name: `tint under ${TINT_ALPHA * 100}% opacity`, holds: (_path: string, alpha: number) => alpha < TINT_ALPHA },
];

type Rgba = [number, number, number, number];

const WHITE: Rgba = [255, 255, 255, 1];
const BLACK: Rgba = [0, 0, 0, 1];

const compileBuiltins = (prefix = "") => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${prefix}scene A\n  Hi.\nend\n`, version: 1, languageId: "sparkdown" },
    ],
  });
  const program: any = compiler.compile({ textDocument: { uri: URI } }).program;
  return { styles: program.styles ?? {}, palette: program.context?.color ?? {} };
};

const { styles: authored, palette } = compileBuiltins();

type Scheme = "light" | "dark";

const SCHEMES: Scheme[] = ["light", "dark"];

const VARIANT = /^@theme\((light|dark)\)$/;

const resolveScheme = (block: any, scheme: Scheme): any => {
  if (!block || typeof block !== "object" || Array.isArray(block)) return block;
  const resolved: Record<string, any> = {};
  for (const [key, value] of Object.entries(block)) {
    if (!VARIANT.test(key)) resolved[key] = resolveScheme(value, scheme);
  }
  Object.assign(resolved, resolveScheme(block[`@theme(${scheme})`], scheme) ?? {});
  return resolved;
};

const stylesIn = (scheme: Scheme): any =>
  Object.fromEntries(Object.entries(authored).map(([name, style]) => [name, resolveScheme(style, scheme)]));

const parseColor = (value: unknown, ink?: unknown, depth = 0): Rgba | undefined => {
  if (typeof value !== "string" || depth > 4) return undefined;
  const v = value.trim().replace(/^"|"$/g, "");
  if (v === "transparent" || v === "none") return [0, 0, 0, 0];
  if (v === "currentColor") return parseColor(ink, undefined, depth + 1) ?? BLACK;
  const mix = v.match(/^color-mix\(\s*in srgb\s*,\s*currentColor\s+([\d.]+)%\s*,\s*transparent\s*\)$/i);
  if (mix) {
    const current = parseColor(ink, undefined, depth + 1) ?? BLACK;
    return [current[0], current[1], current[2], Number(mix[1]) / 100];
  }
  const m = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[/,]\s*([\d.]+)(%?))?\s*\)$/);
  if (m) {
    const a = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1);
    return [Number(m[1]), Number(m[2]), Number(m[3]), a];
  }
  const named = palette[v];
  return named ? parseColor(named.value, ink, depth + 1) : undefined;
};

const over = (top: Rgba, base: Rgba): Rgba => [
  top[0] * top[3] + base[0] * (1 - top[3]),
  top[1] * top[3] + base[1] * (1 - top[3]),
  top[2] * top[3] + base[2] * (1 - top[3]),
  1,
];

const luminance = ([r, g, b]: Rgba) => {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

const contrast = (a: Rgba, b: Rgba) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const worstContrast = (ink: Rgba, background: Rgba) =>
  Math.min(
    ...[WHITE, BLACK].map((page) => {
      const surface = over(background, page);
      return contrast(over(ink, surface), surface);
    }),
  );

const prop = (block: any, name: string) => block[name] ?? block[name.replace(/_/g, "-")];
const inkOf = (block: any) => prop(block, "text_color") ?? block.color;

type Pair = { style: string; path: string; block: any; background: unknown; ink: unknown };

const backgroundPairs = (styles: Record<string, any>): Pair[] => {
  const pairs: Pair[] = [];
  const walk = (style: string, block: any, path: string, inheritedInk: unknown) => {
    const ink = inkOf(block) ?? inheritedInk;
    const background = prop(block, "background_color") ?? block.background;
    if (background !== undefined) pairs.push({ style, path, block, background, ink });
    for (const [key, child] of Object.entries(block)) {
      if (child && typeof child === "object" && !key.startsWith("$")) {
        walk(style, child, `${path} ${key}`, ink);
      }
    }
  };
  for (const [name, style] of Object.entries(styles)) {
    if (style && typeof style === "object") walk(name, style, name, undefined);
  }
  return pairs;
};

const shownTint = (block: any): unknown =>
  block?.[TINT_ON]?.opacity ??
  Object.values(block ?? {})
    .filter((child) => child && typeof child === "object")
    .map(shownTint)
    .find((opacity) => opacity !== undefined);

const tintsShown = (block: any): unknown[] =>
  Object.entries(block ?? {}).flatMap(([key, child]) =>
    !child || typeof child !== "object" ? [] : key === TINT_ON ? [child] : tintsShown(child),
  );

describe.each(SCHEMES)("builtin styles that set a background, in the %s scheme", (scheme) => {
  const styles = stylesIn(scheme);
  const all = backgroundPairs(styles);
  const pairs = all.filter((p) => {
    const background = parseColor(p.background, p.ink);
    return background !== undefined && !TEXTLESS.some((t) => t.holds(p.path, background[3]));
  });

  test("every builtin background is a colour the test can measure", () => {
    expect(all.filter((p) => parseColor(p.background, p.ink) === undefined).map((p) => `${p.path}: ${p.background}`)).toEqual([]);
  });

  test("the walk reads both property spellings and the builtin palette", () => {
    expect(pairs.some((p) => p.path === "choices >> choice")).toBe(true);
    expect(pairs.some((p) => p.style === "code" && p.background === "slate30")).toBe(true);
    expect(pairs.some((p) => p.path.startsWith("button") && p.background === "sky40")).toBe(true);
    expect(parseColor("slate30")).toEqual([30, 41, 59, 1]);
    expect(parseColor("color-mix(in srgb, currentColor 6%, transparent)", "white")).toEqual([255, 255, 255, 0.06]);
    expect(parseColor("transparent")).toEqual([0, 0, 0, 0]);
  });

  const measured = pairs.map((p) => {
    const ink = parseColor(p.ink);
    const ratio = ink ? worstContrast(ink, parseColor(p.background, p.ink)!) : 0;
    return { at: p.path, background: p.background, ink: p.ink ?? null, ratio: Number(ratio.toFixed(2)) };
  });

  test("every one sets a text colour that reads against it at 4.5:1 or better", () => {
    expect(measured.filter((r) => r.ratio < 4.5)).toEqual([]);
  });

  test("text under the hover and pressed tint reads at 4.5:1 or better", () => {
    const tinted = all.filter((p) => p.path.endsWith(` ${TINT}`));
    expect(tinted.length).toBeGreaterThan(4);
    const under = tinted.flatMap(({ style, path }) => {
      const owner = path.slice(0, -TINT.length - 1);
      const opacity = Number(shownTint(styles[style]));
      return pairs
        .filter((p) => p.path === owner || p.path.startsWith(`${owner} &.`))
        .map((p) => {
          const ink = parseColor(p.ink)!;
          const surface = parseColor(p.background, p.ink)!;
          const tint: Rgba = [ink[0], ink[1], ink[2], opacity];
          const ratio = Math.min(...[WHITE, BLACK].map((page) => {
            const face = over(tint, over(surface, page));
            return contrast(over(ink, face), face);
          }));
          return { at: p.path, ratio: Number(ratio.toFixed(2)) };
        });
    });
    expect(under.filter((r) => r.ratio < 4.5)).toEqual([]);
  });

  test("every hover and pressed tint is written the same", () => {
    const tints = all.filter((p) => p.path.endsWith(` ${TINT}`)).map(({ block }) => block);
    const shown = Object.values(styles).flatMap(tintsShown);
    expect(tints).toHaveLength(7);
    for (const tint of tints) expect(tint).toEqual(tints[0]);
    expect(shown).toHaveLength(7);
    for (const tint of shown) expect(tint).toEqual(shown[0]);
  });

  test("each exclusion still matches a builtin background", () => {
    const unused = TEXTLESS.filter((t) => !all.some((p) => {
      const background = parseColor(p.background, p.ink);
      return background !== undefined && t.holds(p.path, background[3]);
    })).map((t) => t.name);
    expect(unused).toEqual([]);
  });

  test("loading text reads against the loading backdrop", () => {
    const ink = parseColor(inkOf(styles.loading[">> body"] ?? {}));
    const backdrop = parseColor(prop(styles.loading[">> background"] ?? {}, "background_color"));
    expect(ink && backdrop ? worstContrast(ink, backdrop) : 0).toBeGreaterThanOrEqual(4.5);
  });
});

const ROLE_BARS = { "text colour": 7, ">> accent": 7, ">> muted": 4.5, ">> alert": 4.5 } as const;

describe.each(SCHEMES)("the page's colour roles on its ground, in the %s scheme (#2062)", (scheme) => {
  const styles = stylesIn(scheme);
  const ground = parseColor(prop(styles.textstream, "background_color"));

  test("the ground is a colour the test can measure, and each scheme has its own", () => {
    const other = stylesIn(scheme === "light" ? "dark" : "light");
    expect(ground).toBeDefined();
    expect(ground).not.toEqual(parseColor(prop(other.textstream, "background_color")));
  });

  for (const [role, bar] of Object.entries(ROLE_BARS)) {
    test(`${role} reads at ${bar}:1 or better`, () => {
      const ink = parseColor(inkOf(styles.textstream[role] ?? styles.textstream));
      expect(ink && ground ? contrast(ink, ground) : 0).toBeGreaterThanOrEqual(bar);
    });
  }
});
