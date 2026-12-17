/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export interface RuleDefinition {
  id?: string;
  node?: string;

  name?: string;
  contentName?: string;

  tag?: string;
  contentTag?: string;
  brackets?: boolean;
  openedBy?: string | string[];
  closedBy?: string | string[];
  group?: string | string[];
  autocomplete?: string;
  fold?:
    | boolean
    | "inside"
    | "past_first_line"
    | `offset(${number}, ${number})`
    | string;
  indent?:
    | "flat"
    | `delimited(${string})`
    | "continued"
    | `add(${number})`
    | `set(${number})`
    | string;
}

export interface MatchRuleDefinition extends RuleDefinition {
  match: string;
  flags?: string;
  captures?: Record<string, RuleDefinition | SwitchRuleDefinition>;
}

export interface SwitchRuleDefinition extends RuleDefinition {
  emit?: boolean;
  patterns: IncludeDefinition[];
  repository?: Record<string, RepositoryDefinition>;
}

export interface ScopedRuleDefinition extends RuleDefinition {
  begin: string;
  end: string;
  beginCaptures?: Record<string, RuleDefinition | SwitchRuleDefinition>;
  endCaptures?: Record<string, RuleDefinition | SwitchRuleDefinition>;
  captures?: Record<string, RuleDefinition | SwitchRuleDefinition>;
  patterns?: IncludeDefinition[];
  applyEndPatternLast?: boolean;
}

export type IncludeDefinition = {
  include: string;
  repository?: Record<string, RepositoryDefinition>;
};

export interface CapturesOnlyRuleDefinition extends RuleDefinition {
  captures: Record<string, RuleDefinition | SwitchRuleDefinition>;
}

export type RepositoryDefinition =
  | MatchRuleDefinition
  | SwitchRuleDefinition
  | ScopedRuleDefinition
  | CapturesOnlyRuleDefinition;

export interface GrammarDefinition {
  fileTypes?: string[];
  name?: string;
  scopeName?: string;
  patterns?: IncludeDefinition[];
  repository?: Record<string, RepositoryDefinition>;
}
