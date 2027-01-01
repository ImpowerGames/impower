import type { INamedContent } from "../../../../compiler/types/INamedContent";
import { ContentList } from "./ContentList";
import type { IWeavePoint } from "./IWeavePoint";
import { ParsedObject } from "./Object";
import { Story } from "./Story";
import { SymbolType } from "./SymbolType";
import {
  weavePointResolutionKey,
  weavePointSymbolName,
} from "./weavePointSymbol";
import type { ProgramEmitter } from "../../../../program/ProgramEmitter";

export class Choice extends ParsedObject implements IWeavePoint, INamedContent {
  public uuid?: string;
  public startContent: ContentList;
  public choiceOnlyContent: ContentList;
  public innerContent: ContentList;
  get name() {
    return this.identifier?.name || null;
  }
  public onceOnly: boolean;
  public isInvisibleDefault: boolean = false;
  public indentationDepth: number;
  public hasWeaveStyleInlineBrackets: boolean = false;

  constructor(
    startContent: ContentList,
    choiceOnlyContent: ContentList,
    innerContent: ContentList,
  ) {
    super();

    this.startContent = startContent;
    this.choiceOnlyContent = choiceOnlyContent;
    this.innerContent = innerContent;
    this.indentationDepth = 1;

    if (startContent) {
      this.AddContent(this.startContent);
    }

    if (choiceOnlyContent) {
      this.AddContent(this.choiceOnlyContent);
    }

    if (innerContent) {
      this.AddContent(this.innerContent);
    }

    this.onceOnly = true; // default
  }

  override get typeName(): string {
    return "Choice";
  }

  override get hidesLibraryFunction(): boolean {
    return true;
  }

  /** A named choice's symbol, as a label's: its flow's name and its own,
   *  joined by a dot, or its own alone at the story's top level. A choice
   *  with no name counts under an anonymous symbol of its statement. */
  public override get programSymbolName(): string | null {
    return weavePointSymbolName(this, this.name);
  }

  /** What a named choice's chunk records of how its name resolved: the
   *  qualified name of the symbol it exports. */
  get programResolutionKey(): string {
    return weavePointResolutionKey(this);
  }

  // A choice is emitted by the `choose` block that offers it (the writer's
  // `emitObjects`), which this is never reached from.
  public override EmitProgram(emitter: ProgramEmitter): void {
    emitter.unsupported(this.typeName);
  }

  /** The start content, the choice-only content and the inner content
   *  prepared in its order. */
  protected override Prepare(): boolean {
    if (this.startContent) {
      this.startContent.PrepareUncached();
    }
    if (this.choiceOnlyContent) {
      this.choiceOnlyContent.PrepareUncached();
    }
    if (this.innerContent) {
      this.innerContent.PrepareUncached();
    }
    return true;
  }

  public override ResolveWith(context: Story): void {
    super.ResolveWith(context);

    if (this.identifier && (this.identifier?.name || "").length > 0) {
      context.CheckForNamingCollisions(
        this as ParsedObject,
        this.identifier,
        SymbolType.SubFlowAndWeave,
      );
    }
  }

  public override readonly toString = () => {
    if (this.choiceOnlyContent !== null) {
      return `* ${this.startContent}[${this.choiceOnlyContent}]...`;
    }

    return `* ${this.startContent}...`;
  };
}
