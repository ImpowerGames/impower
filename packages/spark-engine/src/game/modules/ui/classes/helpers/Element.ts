import { matchesSelector } from "@impower/sparkdown/src/compiler/utils/elementMatch";

export class Element {
  protected static _revision = 0;
  static get revision() {
    return Element._revision;
  }

  protected _parent: Element | null;
  get parent() {
    return this._parent;
  }

  protected _children: Element[] = [];
  get children() {
    return this._children as Readonly<Element[]>;
  }

  protected _id: string;
  get id() {
    return this._id;
  }

  protected _type: string;
  get type() {
    return this._type;
  }

  protected _name: string;
  get name() {
    return this._name;
  }

  protected _childSeqByBase: Map<string, number> = new Map();
  nextChildIndex(base: string): number {
    const n = this._childSeqByBase.get(base) ?? 0;
    this._childSeqByBase.set(base, n + 1);
    return n;
  }

  constructor(
    parent: Element | null,
    id: string,
    type: string,
    name: string,
    before?: Element | null,
  ) {
    this._parent = parent;
    this._id = id;
    this._type = type;
    this._name = name;
    if (before) {
      parent?.insertChildBefore(this, before);
    } else {
      parent?.appendChild(this);
    }
  }

  remove() {
    this._parent?.removeChild(this);
  }

  getChild(id: string): Element | undefined {
    return this._children.find((child) => child.id === id);
  }

  isMatch(selector: string): boolean {
    return matchesSelector(this.name, selector);
  }

  findChild(selector: string): Element | undefined {
    const exactMatch = this._children.find((child) => child.name === selector);
    if (exactMatch) {
      return exactMatch;
    }
    const classes = selector.split(" ");
    return this._children.find((child) =>
      classes.every((c) => child.name.split(" ").includes(c)),
    );
  }

  findChildren(selector: string): Element[] {
    const classes = selector.split(" ");
    return this._children.filter((child) =>
      classes.every((c) => child.name.split(" ").includes(c)),
    );
  }

  appendChild(child: Element): Element {
    Element._revision += 1;
    this._children.push(child);
    return child;
  }

  insertChildBefore(child: Element, before: Element | null): Element {
    Element._revision += 1;
    const at = before ? this._children.indexOf(before) : -1;
    if (at < 0) {
      this._children.push(child);
    } else {
      this._children.splice(at, 0, child);
    }
    return child;
  }

  removeChild(child: Element): boolean {
    const childIndex = this._children.indexOf(child);
    if (childIndex < 0) {
      return false;
    }
    Element._revision += 1;
    this._children.splice(childIndex, 1);
    return true;
  }

  moveChildBefore(child: Element, before: Element | null): boolean {
    const from = this._children.indexOf(child);
    if (from < 0) {
      return false;
    }
    Element._revision += 1;
    this._children.splice(from, 1);
    const insertAt = before ? this._children.indexOf(before) : -1;
    if (insertAt < 0) {
      this._children.push(child);
    } else {
      this._children.splice(insertAt, 0, child);
    }
    return true;
  }
}
