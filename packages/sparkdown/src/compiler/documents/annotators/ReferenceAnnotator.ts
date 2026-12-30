import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { isBuiltInTagName, parseStoryTag } from "../../../display/storyTags";
import { DIRECTIVE_NODE_BRACKETS, readSourceDirective, type OtherClauseKind } from "../../syntax/directives";
import { isExplicitRuleName } from "../../syntax/ruleNames";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import type { SparkDeclaration, SparkSelector } from "../../types/programTypes";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { SparkdownAnnotator } from "../SparkdownAnnotator";
import type { ContinuationOwners } from "../stylePictureProp";
import { collectCueReference } from "./references/cueReferences";
import {
  collectDefineHeaderNameReference,
  collectDefinePropertyReferences,
  collectStyleValueReferences,
  createDefineTraversalState,
  enterDefineBlockHeader,
  leaveDefineBlock,
  STRUCTURAL_TYPE_BY_NODE,
} from "./references/defineReferences";
import { collectDirectiveReferences } from "./references/directiveReferences";
import { collectLuauExpressionReferences, collectLuauHeaderReference } from "./references/luauReferences";
import {
  collectEventHandlerReference,
  collectSparkleStructureReferences,
  pushStylePictureReferences,
} from "./references/sparkleReferences";

export interface Reference {
  usage?: "divert" | "handler";
  called?: true;
  declaration?:
    | "function"
    | "scene"
    | "branch"
    | "label"
    | "const"
    | "var"
    | "define"
    | "define_type_name"
    | "define_variable_name"
    | "param"
    | "property"
    | "speakername"
    | "character_alias";
  kind?: "write" | "read";
  symbolIds?: string[];
  interdependentIds?: string[];
  firstMatchOnly?: boolean;
  selectors?: SparkSelector[];
  assigned?: SparkDeclaration;
  prop?: boolean;
  amends?: true;
  linkable?: boolean;
  castTarget?: boolean;
  colorKeyword?: boolean;
  asset?: { types: string[]; name: string };
  member?: { kind: string; name: string };
  otherKind?: OtherClauseKind;
  root?: number;
  look?: string;
}

export class ReferenceAnnotator extends SparkdownAnnotator<SparkdownAnnotation<Reference>> {
  private defineState = createDefineTraversalState();

  private divertPathParts: string[] = [];

  private continuationOwners: ContinuationOwners = new Map();

  private readonly readText = (from: number, to: number): string => this.read(from, to);

  override begin(): void {
    this.continuationOwners = new Map();
    this.defineState = createDefineTraversalState();
    this.divertPathParts = [];
  }

  override enter(
    annotations: Range<SparkdownAnnotation<Reference>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<Reference>>[] {
    const read = this.readText;
    pushStylePictureReferences(annotations, nodeRef, read, this.continuationOwners);
    const eventRef = collectEventHandlerReference(nodeRef, read);
    if (eventRef !== undefined) {
      if (eventRef) annotations.push(eventRef);
      return annotations;
    }
    const headerRef = collectLuauHeaderReference(nodeRef, this.divertPathParts, read);
    if (headerRef !== undefined) {
      if (headerRef) annotations.push(headerRef);
      return annotations;
    }
    if (enterDefineBlockHeader(nodeRef, this.defineState, read)) {
      if (nodeRef.name === "LuauDefine") annotations.push(...collectStyleValueReferences(nodeRef.node, this.defineState, read));
      return annotations;
    }
    const defineNameRef = collectDefineHeaderNameReference(nodeRef, this.defineState, read);
    if (defineNameRef !== undefined) {
      if (defineNameRef) annotations.push(defineNameRef);
      return annotations;
    }
    if (nodeRef.name === "LuauPropertyDefinition") {
      annotations.push(...collectDefinePropertyReferences(nodeRef, this.defineState, read));
      return annotations;
    }
    const sparkleRefs = collectSparkleStructureReferences(nodeRef, this.defineState, read);
    if (sparkleRefs !== undefined) {
      annotations.push(...sparkleRefs);
      return annotations;
    }
    const luauRefs = collectLuauExpressionReferences(nodeRef, read);
    if (luauRefs !== undefined) {
      annotations.push(...luauRefs);
      return annotations;
    }
    if (Object.hasOwn(DIRECTIVE_NODE_BRACKETS, nodeRef.name)) {
      const directive = readSourceDirective(nodeRef, read);
      if (directive) annotations.push(...collectDirectiveReferences(directive));
      return annotations;
    }
    if (nodeRef.name === "TextCommand") {
      if (!inPlainDefineKey(nodeRef.node, read)) {
        const content = read(nodeRef.from + 1, nodeRef.to - 1);
        const tag = parseStoryTag(content);
        if (tag && !isBuiltInTagName(tag.name)) {
          const control = getDescendent("TextCommandControl", nodeRef.node);
          if (control) {
            const from = tag.closes ? control.from + 1 : control.from;
            const to = control.to;
            if (from < to && read(from, to) === tag.name) {
              annotations.push(
                SparkdownAnnotation.mark<Reference>({
                  symbolIds: [`texteffect.${tag.name}`],
                  kind: "read",
                  linkable: true,
                }).range(from, to),
              );
            }
          }
        }
      }
      return annotations;
    }
    const cueRef = collectCueReference(nodeRef, read);
    if (cueRef) annotations.push(cueRef);
    return annotations;
  }

  override leave(
    annotations: Range<SparkdownAnnotation<Reference>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<Reference>>[] {
    if (nodeRef.name === "LuauDefine" || STRUCTURAL_TYPE_BY_NODE[nodeRef.name]) {
      leaveDefineBlock(this.defineState);
      return annotations;
    }
    if (isExplicitRuleName(nodeRef.name, "DivertPath")) {
      this.divertPathParts = [];
      return annotations;
    }
    return annotations;
  }
}
