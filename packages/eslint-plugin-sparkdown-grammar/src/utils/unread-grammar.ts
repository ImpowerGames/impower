import type { Rule } from "eslint";
import { UnreadGrammarError } from "./grammar-index.ts";

export function unreadReason(run: () => void): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    if (error instanceof UnreadGrammarError) return error.message;
    throw error;
  }
}

const skippingUnread = (rule: Rule.RuleModule): Rule.RuleModule => ({
  ...rule,
  create(context) {
    let listener: Rule.RuleListener = {};
    unreadReason(() => {
      listener = rule.create(context);
    });
    const handlers = Object.entries(listener) as [string, (...args: unknown[]) => void][];
    return Object.fromEntries(
      handlers.map(([selector, handle]) => [selector, (...args: unknown[]) => void unreadReason(() => handle(...args))]),
    );
  },
});

export const whereGrammarIsRead = <Rules extends Record<string, Rule.RuleModule>>(rules: Rules): Rules =>
  Object.fromEntries(Object.entries(rules).map(([name, rule]) => [name, skippingUnread(rule)])) as Rules;
