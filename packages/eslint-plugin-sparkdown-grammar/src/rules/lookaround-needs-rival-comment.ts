import { defineFindingRule, type Finding } from "../utils/finding.ts";
import {
  getGrammarIndex,
  markedComment,
  type GrammarIndex,
  type PatternSite,
} from "../utils/grammar-index.ts";
import { rangeInScalar } from "../utils/yaml-ast.ts";
import { regexGroups, type GroupKind } from "../utils/regex-scan.ts";

export const MARKER = "lookaround:";

const BAIL_OUT =
  /^(?:\{\{WS\}\}\*)?(?:\$|\{\{BEAT\}\}|\{\{NL\}\}|\{\{EOL\}\}|\\r\\n|\\r|\\n)$/;

const KIND_LABEL: Partial<Record<GroupKind, string>> = {
  lookahead: "Lookahead",
  "negative-lookahead": "Negative lookahead",
  lookbehind: "Lookbehind",
  "negative-lookbehind": "Negative lookbehind",
};

export function unjustifiedCandidates(site: PatternSite) {
  return regexGroups(site.source).filter((group) => {
    if (group.kind === "lookahead") {
      return site.key !== "end" && !BAIL_OUT.test(group.body);
    }
    return KIND_LABEL[group.kind] !== undefined;
  });
}

function namesExisting(
  index: GrammarIndex,
  comment: string[],
  ownerName: string,
): boolean {
  for (const line of comment) {
    for (const word of line.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
      if (word === ownerName) continue;
      if (index.grammar.rules.has(word) || index.grammar.variables.has(word)) return true;
    }
  }
  return false;
}

export function siteLabel(site: PatternSite): string {
  if (site.owner.kind === "variable") {
    const entry = site.key === "entry" ? ` (array entry \`${site.source}\`)` : "";
    return `variable ${site.owner.name}${entry}`;
  }
  if (site.owner.kind === "set") return `set ${site.owner.name} (\`${site.source}\`)`;
  return `${site.owner.name}.${site.key}`;
}

function shorten(text: string): string {
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

export default defineFindingRule(
  {
    type: "suggestion",
    docs: {
      description:
        "Require a `# lookaround:` comment naming the rival rule for each lookaround that is not a line-end or `{{BEAT}}` bail-out.",
    },
    messages: {
      missing: `{{kind}} \`{{text}}\` in {{site}} has no \`# lookaround:\` comment above it naming the rival rule it steps aside for. Reorder, split the Switch, let the parent's \`end:\` carry it, or tighten a variable (§10.1); if none works, name the rival and say why. See GRAMMAR.md §10, §10.2.`,
      noRival: `{{kind}} \`{{text}}\` in {{site}}: the \`# lookaround:\` comment above it names no existing rule or variable. Name the rival rule it steps aside for. See GRAMMAR.md §10.2.`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const findings: Finding[] = [];
    for (const site of index.patternSites) {
      const candidates = unjustifiedCandidates(site);
      if (candidates.length === 0) continue;
      const comment = markedComment(index, site.anchorLines, MARKER);
      if (comment && namesExisting(index, comment, site.owner.name)) continue;
      for (const group of candidates) {
        findings.push({
          loc: rangeInScalar(context, site.scalar, group.start, group.text.length),
          messageId: comment ? "noRival" : "missing",
          data: {
            kind: KIND_LABEL[group.kind] ?? "Lookaround",
            text: shorten(group.text),
            site: siteLabel(site),
          },
        });
      }
    }
    return findings;
  },
);
