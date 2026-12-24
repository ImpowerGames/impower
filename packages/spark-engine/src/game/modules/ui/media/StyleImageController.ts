import {
  IMAGE_HOLDER_TREE,
  collectStylePictures,
  imageHolders,
  matchesStyleSubject,
  parseStyleSubject,
  type ImageHolderEntry,
  type StyleImageConditions,
  type StyleSubject,
} from "@impower/sparkdown/src/compiler/syntax";
import type { ImageInstruction } from "../../../core/types/Instruction";
import type { Element } from "../classes/helpers/Element";
import type { PresenceMotion } from "../classes/messages/PresenceElementsMessage";
import type { StyleImageParams } from "../classes/messages/StyleImageMessage";
import type { StyleImageRecord, StyleImageRecords, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ImageState } from "../types/ImageState";
import type { MotionPhase } from "../types/OwnedMotion";
import type { LiveClears } from "../utils/liveClears";
import { pictureShown } from "../utils/pictureSequence";
import { drawnPicture, showOf, styleImageRecordsByPlace, styleImageRecordsReported } from "../utils/styleImageRecords";
import {
  matchesElement,
  savedShowingNames,
  styleConditionKeys,
  styleConditionTruth,
  styleImageTarget,
  targetIndex,
  type StyleImageSubject,
} from "../utils/styleSubjects";
import type { LineBeat, PresenceBlock, StyleBend, StyleImagePort } from "./StyleImagePort";

export class StyleImageController<B extends LineBeat> {
  protected _styleImageSeen = new WeakSet<Element>();

  protected _styleImageRestored = new WeakSet<Element>();

  protected _reportedStylePictures = new Map<string, string>();

  protected _reportedStyleConditions?: Record<string, boolean>;

  protected _carriedStylePictures?: Map<string, string>;

  protected _carriedStyleConditions?: Record<string, boolean>;

  protected _bends = new Set<StyleBend<B>>();

  protected _styleReports?: Map<string, StyleImageRecord | undefined>;

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: ElementTree,
    protected readonly _clears: Pick<LiveClears, "refilledElement">,
    protected readonly _port: StyleImagePort<B>,
  ) {}

  connected(): void {
    this._styleImageSeen = new WeakSet();
    this._styleImageRestored = new WeakSet();
    this._bends.clear();
  }

  trackStyleReports(): void {
    this._styleReports = new Map();
  }

  untrackStyleReports(): void {
    this._styleReports = undefined;
  }

  withStyleReports(records: StyleImageRecords): StyleImageRecords {
    if (!this._styleReports?.size) {
      return records;
    }
    const styleImage = styleImageRecordsReported(records.styleImage, this._styleReports, (record) => this.pictureIn(record?.shows));
    return { ...records, styleImage };
  }

  protected pictureIn(shows: readonly ImageState[] | undefined): string {
    return this._port.image().shownIn(shows ?? [])?.assets.join(" ") ?? "";
  }

  carryReportedStyleImages(): void {
    this._carriedStylePictures = new Map(this._reportedStylePictures);
    this._carriedStyleConditions = this._reportedStyleConditions ? { ...this._reportedStyleConditions } : undefined;
  }

  forgetCarriedStyleImages(): void {
    this._carriedStylePictures = undefined;
    this._carriedStyleConditions = undefined;
  }

  replayCarriedStylePictures(
    clearedShows: Record<string, Record<string, ImageState[]>> = {},
    changed: (element: Element) => void,
  ): Promise<void>[] {
    const carried = this._carriedStylePictures;
    const carriedConditions = this._carriedStyleConditions;
    this.forgetCarriedStyleImages();
    if (!carried) {
      return [];
    }
    const truth = this.styleConditionTruth();
    const parked = new Map<string, Record<string, ImageState[]>>();
    for (const shows of Object.values(clearedShows)) {
      for (const id of Object.keys(shows)) {
        parked.set(id, shows);
      }
    }
    const tasks: Promise<void>[] = [];
    for (const element of this.styleImageElements()) {
      const picture = carried.get(element.id);
      const record = this._store.state.styleImage?.[element.id];
      if (picture === undefined || record?.wrote !== undefined) {
        continue;
      }
      const conditionKeys = this.styleImagesOf(element).flatMap((conditions) => styleConditionKeys(conditions));
      const conditionsChanged =
        conditionKeys.length > 0 &&
        (!carriedConditions || conditionKeys.some((key) => Boolean(truth[key]) !== Boolean(carriedConditions[key])));
      if (conditionsChanged) {
        changed(element);
        continue;
      }
      const slot = parked.get(element.id);
      if (record?.held && slot) {
        record.wrote = picture;
        continue;
      }
      const written = this.applyStyleImage(element, picture);
      const shows = this._store.state.styleImage?.[element.id]?.shows;
      if (slot && shows) {
        slot[element.id] = structuredClone(shows);
      }
      if (written) {
        tasks.push(written);
      }
    }
    return tasks;
  }

  protected _styleSubjects?: { program: unknown; subjects: StyleImageSubject[] };

  protected styleSubjects(): StyleImageSubject[] {
    const program = this._port.program();
    const styles = program?.styleImages;
    if (!styles) {
      return [];
    }
    if (this._styleSubjects?.program !== program) {
      const subjects = Object.entries(styles).map(([key, conditions]) => ({ subject: parseStyleSubject(key), conditions }));
      this._styleSubjects = { program, subjects };
    }
    return this._styleSubjects.subjects;
  }

  protected _styleHolderEntries?: { program: unknown; entries: ImageHolderEntry[] };

  protected styleHolderEntries(): ImageHolderEntry[] {
    const program = this._port.program();
    if (!this._styleHolderEntries || this._styleHolderEntries.program !== program) {
      this._styleHolderEntries = { program, entries: imageHolders(program) };
    }
    return this._styleHolderEntries.entries;
  }

  protected styleImagesOf(element: Element): StyleImageConditions[] {
    return this.styleSubjects().flatMap(({ subject, conditions }) =>
      matchesElement(subject, element) ? [conditions] : [],
    );
  }

  protected nameStyleImages(name: string): StyleImageConditions[] {
    const entries = this.styleHolderEntries().filter((entry) => entry.holds && entry.words[0] === name);
    return this.styleSubjects().flatMap(({ subject, conditions }) =>
      entries.some((entry) => matchesStyleSubject(subject, entry, IMAGE_HOLDER_TREE)) ? [conditions] : [],
    );
  }

  protected holdsStyleImage(element: Element): boolean {
    return element.findChildren("image").length > 0 && this.styleImagesOf(element).length > 0;
  }

  styleImageElements(): Element[] {
    return this._tree.root ? this.styleImageElementsIn([this._tree.root]) : [];
  }

  protected styleImageElementsIn(roots: readonly Element[]): Element[] {
    const found: Element[] = [];
    if (!this._port.program()?.styleImages) {
      return found;
    }
    const visit = (element: Element) => {
      if (this.holdsStyleImage(element)) {
        found.push(element);
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    for (const root of roots) {
      visit(root);
    }
    return found;
  }

  protected _stylePictureSubjects?: { styles: unknown; subjects: { subject: StyleSubject; pictures: string[] }[] };

  protected stylePictureSubjects(): { subject: StyleSubject; pictures: string[] }[] {
    const styles = this._port.context()?.style as Record<string, unknown> | undefined;
    const cached = this._stylePictureSubjects;
    if (cached && cached.styles === styles) {
      return cached.subjects;
    }
    const subjects = Object.entries(collectStylePictures(styles)).map(([key, pictures]) => ({
      subject: parseStyleSubject(key),
      pictures,
    }));
    this._stylePictureSubjects = { styles, subjects };
    return subjects;
  }

  stylePictures(): { target: string; picture: string }[] {
    const subjects = this.stylePictureSubjects();
    if (subjects.length === 0) {
      return [];
    }
    const found: { target: string; picture: string }[] = [];
    const seen = new Set<string>();
    for (const element of this.styleImageElements()) {
      const target = styleImageTarget(element);
      const shows = this._store.state.styleImage?.[element.id]?.shows;
      const showing = shows ? this.pictureIn(shows) : undefined;
      for (const { subject, pictures } of subjects) {
        if (!matchesElement(subject, element)) {
          continue;
        }
        for (const picture of pictures) {
          const key = `${target}\n${picture}`;
          if (picture !== showing && !seen.has(key)) {
            seen.add(key);
            found.push({ target, picture });
          }
        }
      }
    }
    return found;
  }

  protected styleImageHolders(target: string): Element[] {
    return this.styleImageElements().filter((element) => styleImageTarget(element) === target);
  }

  forgetStyleImagePlaces(): void {
    this._styleImagePlaces = undefined;
  }

  protected _styleImagePlaces?: { edits: number; program: unknown; places: Map<Element, string> };

  protected styleImagePlaces(): Map<Element, string> {
    const program = this._port.program();
    if (this._styleImagePlaces?.edits !== this._tree.screenEdits || this._styleImagePlaces.program !== program) {
      const places = new Map<Element, string>();
      const counts = new Map<string, number>();
      for (const element of this.styleImageElements()) {
        const path = this._tree.elementPath(element);
        if (path !== undefined && !this._port.leaving(element)) {
          const count = counts.get(path) ?? 0;
          counts.set(path, count + 1);
          places.set(element, `${path}@${count}`);
        }
      }
      this._styleImagePlaces = { edits: this._tree.screenEdits, program, places };
    }
    return this._styleImagePlaces.places;
  }

  protected placeStyleImageRecord(element: Element, record: StyleImageRecord): void {
    const at = this.styleImagePlaces().get(element);
    if (at !== undefined) {
      record.at = at;
    } else {
      delete record.at;
    }
  }

  protected styleImageRecord(element: Element): StyleImageRecord {
    const records = (this._store.state.styleImage ??= {});
    let record = records[element.id];
    if (!record) {
      record = records[element.id] = {};
      const name = styleImageTarget(element);
      const named = this._store.state.styleImageNames?.[name];
      const reaching = Object.entries(named?.holds ?? {}).filter(([key]) =>
        this._tree.textElements(key === "*" ? name : `${name}#${key}`).includes(element),
      );
      if (reaching.length > 0) {
        const tested = new Set(this.styleImagesOf(element).flatMap((conditions) => styleConditionKeys(conditions)));
        const kept = reaching.some(([, changed]) => !changed.some((condition) => tested.has(condition)));
        if (kept && !this._port.pictureEmptied(element)) {
          record.held = true;
        } else {
          record.due = true;
        }
      }
    }
    this.placeStyleImageRecord(element, record);
    return record;
  }

  adoptStyleImageRecords(): void {
    const records = this._store.state.styleImage;
    if (records) {
      this._store.state.styleImage = styleImageRecordsByPlace(records, this.styleImagePlaces());
    }
  }

  recordNamedStyleImages(): void {
    if (!this._store.state.styleImageNames) {
      return;
    }
    this.adoptStyleImageRecords();
    for (const element of this.styleImageElements()) {
      if (
        this._store.state.styleImage?.[element.id] ||
        !this._store.state.styleImageNames[styleImageTarget(element)] ||
        this._port.leaving(element)
      ) {
        continue;
      }
      const record = this.styleImageRecord(element);
      if (record.held || record.due) {
        record.shows = structuredClone(this.nameShownOn(element));
      }
    }
  }

  protected styleConditionTruth(settled = false): Record<string, boolean> {
    const keys = new Set(this.styleSubjects().flatMap((subject) => styleConditionKeys(subject.conditions)));
    return styleConditionTruth(keys, this._store.state.line, () => this.styleShowingNames(settled));
  }

  protected styleShowingNames(settled = false): Set<string> {
    return this._port.context()?.system?.simulating
      ? savedShowingNames(this._store.state, this.styleSubjects(), this.styleHolderEntries())
      : new Set(this._port.showingClaims(settled).keys());
  }

  noteStyleConditions(): Element[] {
    if (!this._port.program()?.styleImages) {
      return [];
    }
    const now = this.styleConditionTruth();
    const before = this._store.state.styleConditions;
    this._store.state.styleConditions = now;
    if (!before) {
      return [];
    }
    const changed = new Set(Object.keys(now).filter((key) => now[key] !== (before[key] ?? false)));
    if (changed.size === 0) {
      return [];
    }
    const tests = (list: StyleImageConditions[]) =>
      list.some((conditions) => styleConditionKeys(conditions).some((key) => changed.has(key)));
    const affected = this.styleImageElements().filter((element) => tests(this.styleImagesOf(element)));
    for (const element of affected) {
      const record = this._store.state.styleImage?.[element.id];
      if (record?.held) {
        delete record.held;
        record.due = true;
      }
    }
    for (const named of Object.values(this._store.state.styleImageNames ?? {})) {
      for (const [key, before] of Object.entries(named.holds)) {
        named.holds[key] = [...new Set([...before, ...changed])].sort();
      }
    }
    if (affected.length > 0) {
      this._port.noteBending(affected);
    }
    return affected;
  }

  styleImageReach(target: string): Element[] {
    return this._tree.textElements(target).filter((element) => this.holdsStyleImage(element));
  }

  holdStyleImages(target: string): void {
    const name = target.split("#")[0] ?? target;
    const reached = this.styleImageReach(target);
    if (reached.length === 0 && this.nameStyleImages(name).length === 0) {
      return;
    }
    this.holdStyleImageElements(reached, this._store.state.image?.[target] ?? []);
    const named = ((this._store.state.styleImageNames ??= {})[name] ??= { holds: {} });
    const index = targetIndex(target);
    if (index === undefined) {
      named.holds = { "*": [] };
    } else {
      named.holds[String(index)] = [];
    }
  }

  holdStyleImageElements(elements: readonly Element[], state: ImageState[] | null): void {
    for (const element of elements) {
      if (this.holdsStyleImage(element)) {
        const record = this.styleImageRecord(element);
        this._store.keepPassing(element.id);
        record.held = true;
        delete record.due;
        record.shows = structuredClone(state ?? []);
      }
    }
  }

  restoreStyleImageShows(target: string, shows: Record<string, ImageState[]>): void {
    for (const element of this.styleImageReach(target)) {
      const record = this._store.state.styleImage?.[element.id];
      if (!record) {
        continue;
      }
      const kept = shows[element.id];
      if (kept) {
        record.shows = structuredClone(kept);
      } else {
        delete record.shows;
      }
    }
  }

  redrawStyleImageHolders(target: string, shows: Record<string, ImageState[]>): void {
    for (const element of this.styleImageReach(target)) {
      const kept = shows[element.id];
      if (kept) {
        this.redrawStyleImageHolder(element, kept);
      }
    }
  }

  keepStyleImageRecords(kept: StyleImageRecords): void {
    const { styleImage, styleImageNames, styleConditions } = structuredClone(kept);
    this._store.restoreStyleImageNames({ styleImageNames, styleConditions });
    for (const [id, record] of Object.entries(styleImage ?? {})) {
      const element = this._tree.findElementById(id);
      if (!element) {
        continue;
      }
      const records = (this._store.state.styleImage ??= {});
      if (JSON.stringify(records[id]) === JSON.stringify(record)) {
        continue;
      }
      records[id] = record;
      this.redrawStyleImageHolder(element, record.shows ?? []);
    }
  }

  protected redrawStyleImageHolder(element: Element, shows: ImageState[]): void {
    void this._port.image().restoreOn(styleImageTarget(element), element, pictureShown(shows) ? shows : null);
  }

  forgetStyleImageShows(target: string, kept: ReadonlySet<Element> = new Set()): void {
    for (const element of this.styleImageReach(target)) {
      if (!kept.has(element)) {
        delete this._store.state.styleImage?.[element.id]?.shows;
      }
    }
  }

  showsOwnStylePicture(element: Element): boolean {
    const record = this._store.state.styleImage?.[element.id];
    return this.holdsStyleImage(element) && !!record && !record.held && pictureShown(record.shows);
  }

  followStyleImageShows(target: string, sequence: ImageInstruction[]): void {
    this.followStyleImageElements(this.styleImageReach(target), sequence);
  }

  followStyleImageElements(elements: readonly Element[], sequence: ImageInstruction[]): void {
    for (const element of elements) {
      const record = this._store.state.styleImage?.[element.id];
      if (record?.shows) {
        record.shows = this._port.image().recorded(structuredClone(record.shows), sequence);
      }
    }
  }

  emptyStyleImageShows(target: string, paths: readonly string[]): void {
    for (const element of this.styleImageHolders(target)) {
      const record = this._store.state.styleImage?.[element.id];
      if (record?.shows && this._port.pictureEmptied(element, paths)) {
        record.shows = [];
      }
    }
  }

  protected pruneStyleImageRecords(): void {
    const records = this._store.state.styleImage;
    if ((!records && !this._store.passing) || !this._tree.root || this._port.replaying() || this._port.context()?.system?.simulating) {
      return;
    }
    const live = new Map(
      this.styleImageElements()
        .filter((element) => !this._port.leaving(element))
        .map((element) => [element.id, element]),
    );
    this._store.keepPassingIn(live);
    if (!records) {
      return;
    }
    for (const [key, record] of Object.entries(records)) {
      const element = live.get(key);
      if (element) {
        this.placeStyleImageRecord(element, record);
      } else {
        delete records[key];
      }
    }
  }

  stylePicturesOf(element: Element): Set<string> {
    return new Set(
      this.stylePictureSubjects().flatMap(({ subject, pictures }) => (matchesElement(subject, element) ? pictures : [])),
    );
  }

  changedOnceSettled(bending: readonly Element[]): Element[] {
    const now = this._store.state.styleConditions ?? this.styleConditionTruth();
    const settled = this.styleConditionTruth(true);
    const changed = new Set(Object.keys(settled).filter((key) => settled[key] !== (now[key] ?? false)));
    const bent = new Set(bending);
    if (changed.size === 0 && bent.size === 0) {
      return [];
    }
    return this.styleImageElements().filter(
      (element) =>
        bent.has(element) ||
        this.styleImagesOf(element).some((conditions) => styleConditionKeys(conditions).some((key) => changed.has(key))),
    );
  }

  styleImageSeen(element: Element): boolean {
    return this._styleImageSeen.has(element);
  }

  stylePinned(element: Element): boolean {
    return Boolean(this._store.state.styleImage?.[element.id]?.shows);
  }

  nameShownOn(element: Element): ImageState[] {
    const target = styleImageTarget(element);
    const index = this._tree.textElements(target).indexOf(element);
    if (index < 0) {
      return [];
    }
    return this._store.state.image?.[`${target}#${index}`] ?? this._store.state.image?.[target] ?? [];
  }

  restoreStyleImages(within?: (element: Element) => boolean): Promise<void>[] {
    this.adoptStyleImageRecords();
    const tasks: Promise<void>[] = [];
    for (const element of this.styleImageElements()) {
      const shows = this._store.state.styleImage?.[element.id]?.shows;
      if (shows && (!within || within(element))) {
        const cleared = this._port.pictureEmptied(element);
        tasks.push(
          this._port.image().restoreOn(styleImageTarget(element), element, !cleared && pictureShown(shows) ? shows : null),
        );
      }
    }
    return tasks;
  }

  redrawStylePictures(targets: readonly string[]): void {
    if (!this._store.state.styleImage) {
      return;
    }
    for (const element of new Set(targets.flatMap((target) => this._tree.clearReach(target, "marked", this._store.state.line)))) {
      if (
        !this.holdsStyleImage(element) ||
        this.showsOwnStylePicture(element) ||
        [...this._bends].some((bend) => bend.elements.has(element))
      ) {
        continue;
      }
      const record = this._store.state.styleImage?.[element.id];
      const picture = drawnPicture(record?.wrote);
      if (!record || !picture) {
        continue;
      }
      delete record.held;
      delete record.due;
      this.refillClearedPicture(element);
      record.shows = this._port.image().recorded([], [showOf(picture)]);
      void this._port.image().writeStyle(styleImageTarget(element), element, picture, [], true, false);
    }
  }

  protected refillClearedPicture(element: Element): void {
    const cleared = this._store.state.pictureCleared;
    if (!cleared || !this._port.pictureEmptied(element) || this._port.leaving(element)) {
      return;
    }
    const kept = this._clears.refilledElement(cleared, element);
    if (kept.length > 0) {
      this._store.state.pictureCleared = kept;
    } else {
      delete this._store.state.pictureCleared;
    }
  }

  receiveStyleImage(params: StyleImageParams): void {
    const element = this._tree.findElementById(params.element);
    if (!element || !this.holdsStyleImage(element) || this._port.leaving(element)) {
      return;
    }
    const reports = this._styleReports;
    const durable = () => this._store.saved().styleImage?.[element.id];
    const before = reports ? JSON.stringify(durable()) : undefined;
    this.applyReceivedStyleImage(element, params);
    if (params.presence !== "show") {
      this._reportedStylePictures.set(element.id, params.image);
      this._reportedStyleConditions = this.styleConditionTruth();
    }
    if (reports) {
      const after = durable();
      if (JSON.stringify(after) !== before) {
        reports.set(element.id, structuredClone(after));
      }
    }
  }

  protected applyReceivedStyleImage(element: Element, params: StyleImageParams): void {
    if (params.presence === "show" && this.receiveShowingImage(element, params.image)) {
      return;
    }
    for (const bend of this._bends) {
      if (bend.elements.has(element)) {
        bend.queued.set(element, params.image);
        return;
      }
    }
    void this.applyStyleImage(element, params.image, false, false, this._port.beat()?.number);
  }

  protected receiveShowingImage(element: Element, picture: string): boolean {
    for (const bend of this._bends) {
      const showing = bend.showing;
      if (!showing?.elements.delete(element)) {
        continue;
      }
      if (bend.settled || !this._port.ownsPresence(bend, element)) {
        return true;
      }
      const settled = !this.presenceImages(element).has("initial") || this.bendOver(bend);
      const written = this.applyStyleImage(element, picture, settled, true, bend.number ?? bend.beat?.number);
      if (written) {
        showing.writes.push(written);
      }
      return true;
    }
    return false;
  }

  protected heldPictureGone(element: Element, record: StyleImageRecord): boolean {
    if (record.shows) {
      return false;
    }
    const target = styleImageTarget(element);
    const index = this._tree.textElements(target).indexOf(element);
    return !this._store.state.image?.[target] && !(index >= 0 && this._store.state.image?.[`${target}#${index}`]);
  }

  protected applyStyleImage(
    element: Element,
    picture: string,
    settled = false,
    transient = false,
    beat?: number,
  ): Promise<void> | undefined {
    if (!transient) {
      this._store.keepPassing(element.id);
    } else {
      this._store.markPassing(element.id);
    }
    this.noteStyleConditions();
    const first = !this._styleImageSeen.has(element);
    this._styleImageSeen.add(element);
    const appeared = first && !this._styleImageRestored.has(element);
    const target = styleImageTarget(element);
    const record = this.styleImageRecord(element);
    if (record.held && this.heldPictureGone(element, record)) {
      delete record.held;
      record.due = true;
    }
    if (!transient && record.passing) {
      delete record.passing;
      if (record.held) {
        record.wrote = picture;
        return undefined;
      }
    }
    const drawn = drawnPicture(picture);
    const before = record.shows ?? this.nameShownOn(element);
    const writes =
      first && !record.held
        ? Boolean(record.due) || appeared || (drawn ?? "") !== this.pictureIn(before)
        : this.changesStyleImage(record, picture);
    if (!writes) {
      record.wrote ??= picture;
      record.shows ??= structuredClone(before);
      return undefined;
    }
    delete record.held;
    delete record.due;
    record.wrote = picture;
    if (drawn) {
      this.refillClearedPicture(element);
    }
    this.pruneStyleImageRecords();
    record.shows = drawn ? this._port.image().recorded([], [showOf(drawn)]) : [];
    if (transient) {
      record.passing = true;
    }
    const instant = first || settled || !this._port.moving();
    return this._port.image().writeStyle(target, element, drawn, before, instant, !instant, false, beat);
  }

  protected changesStyleImage(record: StyleImageRecord, picture: string): boolean {
    return record.held ? record.wrote !== undefined && picture !== record.wrote : Boolean(record.due) || picture !== record.wrote;
  }

  protected _keptLooks: Element[] = [];

  registerStyleBends(
    beat: B | undefined,
    c: { bending?: Element[] } | undefined,
    phase: MotionPhase,
  ): boolean {
    this.pruneStyleImageRecords();
    const changed = [...new Set([...(c?.bending ?? []), ...this._keptLooks, ...this.noteStyleConditions()])].filter((element) =>
      this._port.attached(element),
    );
    this._keptLooks = beat ? changed.filter((element) => this._port.keepsLook(element)) : [];
    const bending = changed.filter((element) => !this._keptLooks.includes(element));
    if (c) {
      c.bending = bending;
    }
    if (!beat || bending.length === 0 || !this._port.moving()) {
      return false;
    }
    const fresh = bending.filter(
      (element) => ![...this._bends].some((b) => b.beat === beat && b.elements.has(element)),
    );
    if (fresh.length === 0) {
      return false;
    }
    this.ownStyleBend(beat, fresh, phase);
    return true;
  }

  protected ownStyleBend(beat: B, elements: Element[], phase: MotionPhase): void {
    const bend: StyleBend<B> = { beat, elements: new Set(elements), queued: new Map(), pending: new Map(), settled: false };
    this._bends.add(bend);
    this._port.own(beat, {
      phase,
      start: () => this.sampleStyleBend(bend),
      finish: () => {
        this._bends.delete(bend);
      },
      settle: () => this.settleStyleBend(bend),
    });
  }

  sampleStyleBend(
    bend: StyleBend<B>,
    release = true,
    instant: (element: Element) => boolean = () => false,
    elements: readonly Element[] = [...bend.elements],
  ): Promise<string[]> {
    if (release) {
      bend.sampled = true;
    }
    const askedSettled = bend.settled;
    return this._port
      .sample(elements.map((element) => element.id))
      .then((values) => this.endStyleBend(bend, values ?? {}, release, instant, elements, askedSettled));
  }

  protected settleStyleBend(bend: StyleBend<B>): void {
    bend.settled = true;
    this._bends.delete(bend);
    for (const [element, picture] of bend.pending) {
      this.writeStyleImageNow(element, picture);
    }
    bend.pending.clear();
  }

  presenceImages(element: Element): Set<PresenceBlock> {
    return new Set(this.styleImagesOf(element).flatMap((conditions) => conditions.presence ?? []));
  }

  presenceBend(elements: readonly Element[], presence: PresenceMotion): StyleBend<B> | undefined {
    const blocks: PresenceBlock[] = presence === "show" ? ["initial", "show"] : ["hide"];
    const holders = new Set(
      this.styleImageElementsIn(elements).filter((element) => {
        const images = this.presenceImages(element);
        return blocks.some((block) => images.has(block));
      }),
    );
    if (holders.size === 0) {
      return undefined;
    }
    const bend: StyleBend<B> = {
      elements: holders,
      queued: new Map(),
      pending: new Map(),
      settled: false,
      presence: true,
      ...(presence === "hide"
        ? {
            leaving: new Map(
              [...holders].flatMap((holder) => {
                const record = this._store.state.styleImage?.[holder.id];
                return record ? [[holder, record] as const] : [];
              }),
            ),
          }
        : {}),
    };
    this._bends.add(bend);
    return bend;
  }

  settlePresenceBend(bend: StyleBend<B>): void {
    if (bend.settled) {
      return;
    }
    this.settleStyleBend(bend);
    if (!bend.leaving) {
      this._bends.add(bend);
      void this.sampleStyleBend(bend);
    }
  }

  protected writeStyleImageNow(element: Element, picture: string): void {
    const record = this._store.state.styleImage?.[element.id];
    if (!drawnPicture(picture) || !record?.shows || record.held || record.wrote !== picture) {
      return;
    }
    void this._port.image().restoreOn(styleImageTarget(element), element, record.shows);
  }

  protected bendOver(bend: StyleBend<B>): boolean {
    return bend.settled || (bend.beat !== undefined && this._port.beat() !== bend.beat);
  }

  protected bendReaches(bend: StyleBend<B>, element: Element, asked: boolean): boolean {
    if (!bend.leaving && !this._port.attached(element)) {
      return false;
    }
    return !bend.presence || (bend.settled ? asked : this._port.ownsPresence(bend, element));
  }

  protected async endStyleBend(
    bend: StyleBend<B>,
    values: Record<string, string>,
    release = true,
    instant: (element: Element) => boolean = () => false,
    elements: Iterable<Element> = bend.elements,
    askedSettled = bend.settled,
  ): Promise<string[]> {
    if (release) {
      this._bends.delete(bend);
    }
    const beat = bend.number ?? bend.beat?.number;
    const writes: Promise<string>[] = [];
    for (const element of elements) {
      const answered = Object.hasOwn(values, element.id);
      const picture = answered ? values[element.id] : bend.queued.get(element);
      if (answered) {
        bend.queued.delete(element);
        if (!bend.presence) {
          this._reportedStylePictures.set(element.id, values[element.id]!);
          this._reportedStyleConditions = this.styleConditionTruth();
        }
      }
      if (picture === undefined || !this.bendReaches(bend, element, release && askedSettled)) {
        continue;
      }
      const settled = instant(element) || this.bendOver(bend);
      if (bend.leaving) {
        const departed = bend.settled ? undefined : this.bendDeparture(element, picture, bend.leaving.get(element), beat);
        if (departed) {
          writes.push(departed.then(() => element.id));
        }
        continue;
      }
      const written = this.applyStyleImage(element, picture, settled, instant(element), beat);
      if (written) {
        if (!settled) {
          bend.pending.set(element, picture);
        }
        writes.push(written.then(() => element.id));
      }
    }
    const done = await Promise.all(writes);
    bend.pending.clear();
    return done;
  }

  protected bendDeparture(element: Element, picture: string, record: StyleImageRecord | undefined, beat?: number): Promise<void> | undefined {
    const drawn = drawnPicture(picture);
    const last = (record?.shows ?? this.nameShownOn(element)).findLast((e) => e.control === "show" && e.assets?.length);
    const wrote = drawnPicture(record?.wrote);
    const before: ImageState[] = last ? [last] : wrote ? [showOf(wrote)] : [];
    if (!drawn || !this._port.moving() || this.pictureIn(before) === drawn) {
      return undefined;
    }
    return this._port.image().writeStyle(styleImageTarget(element), element, drawn, before, false, true, true, beat);
  }

  noteRestoredStyleImages(): void {
    for (const element of this.styleImageElements()) {
      this._styleImageRestored.add(element);
    }
  }

  protected _styleMarked = new WeakSet<Element>();

  markStyleImage(element: Element): boolean {
    const marks = this.styleImagesOf(element).length > 0;
    if (marks) {
      this._styleMarked.add(element);
    }
    return marks;
  }

  styleMatchesSiblings(): boolean {
    return this.styleSubjects().some(({ subject }) => subject.combinators.some((c) => c === "+" || c === "~"));
  }

  remarkStyleImages(elements: readonly Element[]): void {
    const visit = (element: Element) => {
      const marks = this.styleImagesOf(element).length > 0;
      if (marks !== this._styleMarked.has(element)) {
        if (marks) {
          this._styleMarked.add(element);
        } else {
          this._styleMarked.delete(element);
          this.releaseStyleImage(element);
        }
        this._port.markHolder(element, marks);
      }
      for (const child of element.children) {
        visit(child);
      }
    };
    for (const element of elements) {
      visit(element);
    }
  }

  protected releaseStyleImage(element: Element): void {
    const record = this._store.state.styleImage?.[element.id];
    if (!record) {
      return;
    }
    delete this._store.state.styleImage![element.id];
    if (!record.held && pictureShown(record.shows)) {
      void this._port.image().writeStyle(styleImageTarget(element), element, undefined, record.shows!, true, false);
    }
  }
}
