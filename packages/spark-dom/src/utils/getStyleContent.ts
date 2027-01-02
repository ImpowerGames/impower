import {
  DATA_ATTRIBUTE_PROPS,
  ARIA_ATTRIBUTE_ALIASES,
} from "@impower/sparkdown/src/compiler/syntax";
import { getCssEquivalent } from "../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import type { ThemeVariables } from "../../../sparkle-style-transformer/src/types/themeVariables";
import { getCssPropertyName } from "../../../sparkle-style-transformer/src/utils/getCssPropertyName";
import {
  anchorSelfTargeted,
  COLOR_SCHEME_ATTRIBUTE,
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
  sparkleBlockPreludes,
  writeSparkleSelector,
  writeSparkleSelectorChecked,
  type ConditionedItem,
} from "../../../sparkle-style-transformer/src/utils/sparkleSelector";
import { pseudoElementAt, underCondition } from "../../../sparkle-style-transformer/src/utils/leavingCondition";
import { namePresenceSubjects } from "../../../sparkle-style-transformer/src/utils/presenceSubject";
import { escapeCssIdentifier } from "../../../sparkle-style-transformer/src/utils/themeVariableName";
import { getCssTokenValue } from "./getCssTokenValue";

export {
  anchorSelfTargeted,
  COLOR_SCHEME_ATTRIBUTE,
  LINE_SPEAKER_ATTRIBUTE,
  LINE_VARIANT_ATTRIBUTE,
  SHOWING_ATTRIBUTE,
};

const attributeName = (name: string): string =>
  ARIA_ATTRIBUTE_ALIASES.get(name) ?? (DATA_ATTRIBUTE_PROPS.has(name) ? `data-${name}` : name);

export function getCSSSelector(
  selector: string,
  breakpoints: Record<string, number>,
): string {
  return writeSparkleSelector(selector, { breakpoints, colorScheme: "attribute", attributeName });
}

type StyleEntry = [string, unknown];

interface ConditionedTargets {
  targets: string[];
  root: string;
  pseudo: boolean;
}

const isBlock = (v: unknown): v is object => v != null && typeof v === "object" && !("$name" in v);

const conditionedTargets = (items: readonly ConditionedItem[]): ConditionedTargets[] => {
  const groups: ConditionedTargets[] = [];
  for (const { target, root } of items) {
    const pseudo = pseudoElementAt(target) >= 0;
    const last = groups.at(-1);
    if (last && last.root === root && last.pseudo === pseudo) {
      last.targets.push(target);
    } else {
      groups.push({ targets: [target], root, pseudo });
    }
  }
  return groups;
};

export const getStyleContent = (
  styles: Record<string, any>,
  options: {
    breakpoints: Record<string, number>;
    scope?: string;
    theme: ThemeVariables;
  },
): string => {
  const scope = options.scope;
  const scopeSelector = scope ? scope + " " : "";
  let textContent = "";
  Object.entries(styles).forEach(([name, style]) => {
    let styleContent = "";
    let level = 1;
    const line = (text: string) => {
      styleContent += `\n${"  ".repeat(level)}${text}`;
    };
    const within = (preludes: string[], write: () => void) => {
      for (const prelude of preludes) {
        line(`${prelude.startsWith("@") ? prelude : namePresenceSubjects(prelude)} {`);
        level++;
      }
      write();
      for (const _ of preludes) {
        level--;
        line("}");
      }
    };
    const declarations = (k: string, v: unknown): string[] => {
      const value = getCssTokenValue(v, k);
      return (value != null && String(value) !== "") || getCssPropertyName(k) === "content"
        ? getCssEquivalent(k, value, options.theme).map(([name, css]) => `${escapeCssIdentifier(name)}: ${css};`)
        : [];
    };
    const processUnder = ({ targets, root, pseudo }: ConditionedTargets, entries: StyleEntry[], afterCombinator: boolean) => {
      const condition = targets.map((target) => underCondition(target, root)).join(", ");
      if (pseudo) {
        within([condition], () => entries.forEach(([k, v]) => process(k, v, afterCombinator)));
        return;
      }
      const wrapper = targets.every((target) => target === "&") ? [] : [targets.join(", ")];
      for (let i = 0; i < entries.length; ) {
        const start = i;
        const nested = isBlock(entries[i]![1]);
        while (i < entries.length && isBlock(entries[i]![1]) === nested) {
          i++;
        }
        const run = entries.slice(start, i);
        const lines = nested ? [] : run.flatMap(([k, v]) => declarations(k, v));
        if (nested) {
          within(wrapper, () => run.forEach(([k, v]) => process(k, v, afterCombinator, root)));
        } else if (lines.length > 0) {
          within([condition], () => lines.forEach(line));
        }
      }
    };
    const process = (k: string, v: unknown, afterCombinator = false, root = "") => {
      if (k.startsWith("$")) {
        return;
      }
      if (!isBlock(v)) {
        declarations(k, v).forEach(line);
        return;
      }
      const written = writeSparkleSelectorChecked(k, {
        breakpoints: options.breakpoints,
        colorScheme: "attribute",
        root,
        attributeName,
        afterCombinator,
      });
      if (written.refusals.length > 0) {
        return;
      }
      const entries = Object.entries(v).filter(([name]) => !name.startsWith("$"));
      const processAll = () => entries.forEach(([nk, nv]) => process(nk, nv, written.afterCombinator));
      if (!written.items.some((item) => item.root)) {
        within(sparkleBlockPreludes(written), processAll);
        return;
      }
      within(written.atRules, () => {
        for (const group of conditionedTargets(written.items)) {
          if (group.root) {
            processUnder(group, entries, written.afterCombinator);
          } else {
            within([anchorSelfTargeted(group.targets.join(", "))], processAll);
          }
        }
      });
    };
    Object.entries(style).forEach(([k, v]) => {
      process(k, v);
    });
    styleContent = styleContent.trim();
    if (styleContent) {
      const elementSelector = getCSSSelector(name, options.breakpoints);
      textContent += `${scopeSelector}${elementSelector} {\n  ${styleContent}\n}\n`;
    }
  });
  textContent = textContent.trim();
  return textContent;
};
