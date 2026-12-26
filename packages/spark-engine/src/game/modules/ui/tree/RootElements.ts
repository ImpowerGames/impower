import type { StyleTable } from "@impower/sparkdown/src/compiler/types";
import type { Element } from "../classes/helpers/Element";
import type { UIContext } from "../media/PictureResolver";
import type { ElementContent } from "../types/ElementContent";
import { withLayoutRoots } from "../utils/layoutRoots";
import type { ElementTree } from "./ElementTree";
import type { ScreenElements } from "./ScreenElements";

export interface RootElementPort {
  context(): UIContext;
  styleOrigins(): { builtin: StyleTable; authored: StyleTable };
}

export class RootElements {
  constructor(
    protected readonly _tree: Pick<ElementTree, "root">,
    protected readonly _elements: Pick<ScreenElements, "createElement" | "updateElementUncounted">,
    protected readonly _port: RootElementPort,
  ) {}

  createRootStyle(): Record<string, string> {
    const style: Record<string, string> = {
      position: "absolute",
      inset: "0",
    };
    return style;
  }

  getOrCreateRootElement(): Element {
    if (this._tree.root) {
      return this._tree.root;
    }
    const style = this.createRootStyle();
    return this._elements.createElement(null, { style });
  }

  protected getOrCreateRootStyleElement(): Element {
    const root = this.getOrCreateRootElement();
    const target = this._port.context().config?.ui.styles_element_name;
    const existingElement = target ? root.findChild(target) : undefined;
    return (
      existingElement ||
      this._elements.createElement(root, {
        name: target,
      })
    );
  }

  getOrCreateRootLayoutElement(): Element {
    const style = {
      position: "absolute",
      inset: "0",
      opacity: "0",
    };
    const root = this.getOrCreateRootElement();
    const target = this._port.context().config?.ui.layouts_element_name;
    const existingElement = target ? root.findChild(target) : undefined;
    return (
      existingElement ||
      this._elements.createElement(root, {
        name: target,
        style,
      })
    );
  }

  constructStyles(variablesStyle: Record<string, string>): void {
    this.constructStyle("variables", {
      styles: {
        "": variablesStyle,
      },
    });
    const animations = this._port.context()?.animation;
    if (animations) {
      const authored = Object.fromEntries(
        Object.entries(animations).filter(([name]) => !name.startsWith("$")),
      );
      this.constructStyle("animations", { animations: authored });
    }
    const { builtin, authored } = this._port.styleOrigins();
    this.constructStyle("builtins", { styles: withLayoutRoots(builtin) });
    this.constructStyle("styles", { styles: authored, authored: true });
  }

  protected constructStyle(structName: string, content: ElementContent): Element {
    const style = {
      display: "none",
    };
    const parent = this.getOrCreateRootStyleElement();
    return this._elements.createElement(parent, {
      type: "style",
      name: "style-" + structName,
      content,
      style,
    });
  }

  reveal(): void {
    const target = this._port.context().config?.ui.layouts_element_name;
    if (target) {
      const uiRoot = this._tree.root?.findChild(target);
      if (uiRoot) {
        this._elements.updateElementUncounted(uiRoot, { style: { opacity: "1" } });
      }
    }
  }
}
