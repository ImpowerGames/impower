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
import { ownEntry, setOwnEntry } from "../../../core/utils/ownEntry";
import type { Element } from "../classes/helpers/Element";
import type { StyleBendReport, StyleImageParams } from "../classes/messages/StyleImageMessage";
import type { StyleImageRecord, StyleImageRecords, UIStateStore } from "../state/UIStateStore";
import type { ElementTree } from "../tree/ElementTree";
import type { ImageState } from "../types/ImageState";
import type { LiveClears } from "../utils/liveClears";
import { pictureShown } from "../utils/pictureSequence";
import { drawnPicture, showOf, styleImageRecordsByPlace, styleImageRecordsReported } from "../utils/styleImageRecords";
import { grouped } from "../utils/togetherMotions";
import {
  matchesElement,
  savedShowingNames,
  styleConditionKeys,
  styleConditionTruth,
  styleImageTarget,
  targetIndex,
  type StyleImageSubject,
} from "../utils/styleSubjects";
import { StyleBends } from "./StyleBends";
import type { LineBeat, PresenceBlock, StyleImagePort } from "./StyleImagePort";
import { stylePictureChanges, type StylePictureChange } from "./pictureChanges";

export class StyleImageController<B extends LineBeat> {
  protected _styleImageSeen = new WeakSet<Element>();

  protected _styleImageRestored = new WeakSet<Element>();

  protected _reportedStylePictures = new Map<string, string>();

  protected _reportedStyleConditions?: Record<string, boolean>;

  protected _carriedStylePictures?: Map<string, string>;

  protected _carriedStyleConditions?: Record<string, boolean>;

  readonly bends: StyleBends<B>;

  protected _styleReports?: Map<string, StyleImageRecord | undefined>;

  constructor(
    protected readonly _store: UIStateStore,
    protected readonly _tree: ElementTree,
    protected readonly _clears: Pick<LiveClears, "contentSlots" | "drawnTree" | "placeKeys" | "waits" | "refilledElement">,
    protected readonly _port: StyleImagePort<B>,
  ) {
    this.bends = new StyleBends(this, _port);
  }

  connected(): void {
    this._styleImageSeen = new WeakSet();
    this._styleImageRestored = new WeakSet();
    this.bends.forget();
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

  styleImageElementsIn(roots: readonly Element[]): Element[] {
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

  protected _stylePictureSubjects = new Map<PresenceBlock | undefined, { styles: unknown; subjects: { subject: StyleSubject; pictures: string[] }[] }>();

  protected stylePictureSubjects(presence?: PresenceBlock): { subject: StyleSubject; pictures: string[] }[] {
    const styles = this._port.context()?.style as Record<string, unknown> | undefined;
    const cached = this._stylePictureSubjects.get(presence);
    if (cached && cached.styles === styles) {
      return cached.subjects;
    }
    const subjects = Object.entries(collectStylePictures(styles, presence)).map(([key, pictures]) => ({
      subject: parseStyleSubject(key),
      pictures,
    }));
    this._stylePictureSubjects.set(presence, { styles, subjects });
    return subjects;
  }

  stylePictures(): StylePictureChange[] {
    const subjects = this.stylePictureSubjects();
    const elements = subjects.length > 0 ? this.styleImageElements() : [];
    return stylePictureChanges(
      elements.map((element) => ({
        target: styleImageTarget(element),
        shown: this._port.image().shownIn(this._store.state.styleImage?.[element.id]?.shows ?? []),
        pictures: subjects.flatMap(({ subject, pictures }) => (matchesElement(subject, element) ? pictures : [])),
      })),
    );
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
    const record = (records[element.id] ??= this.firstRecord(element));
    this.placeStyleImageRecord(element, record);
    return record;
  }

  protected firstRecord(element: Element): StyleImageRecord {
    const name = styleImageTarget(element);
    const named = ownEntry(this._store.state.styleImageNames, name);
    const reaching = Object.entries(named?.holds ?? {}).filter(([key]) =>
      this._tree.textElements(key === "*" ? name : `${name}#${key}`, "all", "keep").includes(element),
    );
    if (reaching.length === 0) {
      return {};
    }
    const tested = new Set(this.styleImagesOf(element).flatMap((conditions) => styleConditionKeys(conditions)));
    const kept = reaching.some(
      ([, ended]) => !ended.some((condition) => tested.has(condition)) && !this._port.pictureEmptied(element, ended),
    );
    return kept && !this._port.pictureEmptied(element) ? { held: true } : { due: true };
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
        !ownEntry(this._store.state.styleImageNames, styleImageTarget(element)) ||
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
    return this.simulating()
      ? savedShowingNames(this._store.state, this.styleSubjects(), this._clears)
      : new Set(this._port.showingClaims(settled).keys());
  }

  protected simulating(): boolean {
    return Boolean(this._port.context()?.system?.simulating);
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
      this.bends.forgetNamed(element);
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
    return this.simulating() ? [...new Set([...affected, ...this.noteStyleConditions()])] : affected;
  }

  styleImageReach(target: string): Element[] {
    return this._tree.textElements(target, "all", "keep").filter((element) => this.holdsStyleImage(element));
  }

  holdStyleImages(target: string): void {
    const name = target.split("#")[0] ?? target;
    const reached = this.styleImageReach(target);
    if (reached.length === 0 && this.nameStyleImages(name).length === 0) {
      return;
    }
    this.holdStyleImageElements(reached, ownEntry(this._store.state.image, target) ?? []);
    const names = (this._store.state.styleImageNames ??= {});
    const named = ownEntry(names, name) ?? setOwnEntry(names, name, { holds: {} });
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
        if (this.bends.unsure(element)) {
          record.wrote = this.bends.named(element);
        }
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
      if (kept && !this._tree.insideLeaving(element)) {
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

  forgetStyleImageShows(target: string, stays: (element: Element) => boolean = () => false): void {
    for (const element of this.styleImageReach(target)) {
      if (!stays(element)) {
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
    const { holds } = ownEntry(this._store.state.styleImageNames, target.split(" ")[0]!) ?? { holds: {} };
    for (const [key, ended] of Object.entries(holds)) {
      holds[key] = [...new Set([...ended, ...paths])].sort();
    }
    for (const element of this.styleImageHolders(target)) {
      const record = this._store.state.styleImage?.[element.id];
      if (record?.shows && this._port.pictureEmptied(element, paths)) {
        record.shows = [];
      }
    }
  }

  protected pruneStyleImageRecords(): void {
    const records = this._store.state.styleImage;
    if ((!records && !this._store.passing) || !this._tree.root || this._port.replaying() || this.simulating()) {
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

  stylePicturesOf(element: Element, presence?: PresenceBlock): Set<string> {
    return new Set(
      this.stylePictureSubjects(presence).flatMap(({ subject, pictures }) => (matchesElement(subject, element) ? pictures : [])),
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

  unreportedStyleElements(): Element[] {
    return this.styleImageElements().filter((element) => {
      if (this._styleImageSeen.has(element) || this._port.leaving(element) || this.bends.awaits(element)) {
        return false;
      }
      const record = this.recordOf(element) ?? this.firstRecord(element);
      return record.wrote === undefined && !record.held;
    });
  }

  styleImageSeen(element: Element): boolean {
    return this._styleImageSeen.has(element);
  }

  stylePinned(element: Element): boolean {
    return Boolean(this._store.state.styleImage?.[element.id]?.shows);
  }

  nameShownOn(element: Element): ImageState[] {
    const target = styleImageTarget(element);
    const index = this._tree.textElements(target, "all", "keep").indexOf(element);
    if (index < 0) {
      return [];
    }
    return ownEntry(this._store.state.image, `${target}#${index}`) ?? ownEntry(this._store.state.image, target) ?? [];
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

  protected dropHoldsWithoutPictures(targets: readonly string[]): void {
    const { image, styleImageNames } = this._store.state;
    const pictured = new Set(Object.keys(image ?? {}).map((target) => target.split("#")[0]!));
    for (const target of targets) {
      const name = target.split("#")[0]!;
      if (!pictured.has(name) && ownEntry(styleImageNames, name)) {
        delete styleImageNames![name];
      }
    }
  }

  redrawStylePictures(targets: readonly string[]): void {
    this.dropHoldsWithoutPictures(targets);
    if (!this._store.state.styleImage) {
      return;
    }
    for (const element of new Set(targets.flatMap((target) => this._tree.clearReach(target, "marked", this._store.state.line, "keep")))) {
      const record = this._store.state.styleImage?.[element.id];
      if (record?.held && record.wrote === undefined) {
        delete record.held;
        record.due = true;
      }
      if (
        !this.holdsStyleImage(element) ||
        this.showsOwnStylePicture(element) ||
        this.bends.awaits(element)
      ) {
        continue;
      }
      const picture = drawnPicture(record?.wrote);
      if (!record || !picture) {
        continue;
      }
      delete record.held;
      delete record.due;
      this.refillClearedPicture(element);
      record.shows = this._port.image().recorded([], [showOf(picture)]);
      if (this._tree.insideLeaving(element)) {
        continue;
      }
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

  receiveStyleImage(params: StyleImageParams | StyleBendReport): void {
    const element = this._tree.findElementById(params.element);
    const reports = this._styleReports;
    const durable = () => (element ? this._store.saved().styleImage?.[element.id] : undefined);
    const before = reports ? JSON.stringify(durable()) : undefined;
    if ("bend" in params) {
      this.bends.receive(params);
    } else if (element && this.holdsStyleImage(element) && !this._port.leaving(element)) {
      if (!this.bends.waits(element)) {
        if (params.presence !== "show") {
          this.noteReported(element, params.image);
        }
        void this.applyStyleImage(element, params.image, false, false, this._port.beat()?.number);
      }
    }
    if (reports && element) {
      const after = durable();
      if (JSON.stringify(after) !== before) {
        reports.set(element.id, structuredClone(after));
      }
    }
  }

  protected heldPictureGone(element: Element, record: StyleImageRecord): boolean {
    if (record.shows) {
      return false;
    }
    const target = styleImageTarget(element);
    const index = this._tree.textElements(target, "all", "keep").indexOf(element);
    return !ownEntry(this._store.state.image, target) && !(index >= 0 && ownEntry(this._store.state.image, `${target}#${index}`));
  }

  applyStyleImage(
    element: Element,
    picture: string,
    settled = false,
    transient = false,
    beat?: number,
  ): Promise<void> | undefined {
    const first = !this._styleImageSeen.has(element);
    const record = this.openedRecord(element, transient);
    if (!transient && record.passing) {
      delete record.passing;
      if (record.held) {
        record.wrote = picture;
        return undefined;
      }
    }
    const before = this.shownOn(element);
    const writes = this.changesStyleImage(element, picture, first);
    if (!writes) {
      if (!transient) {
        record.wrote ??= picture;
      }
      record.shows ??= structuredClone(before);
      return undefined;
    }
    const drawn = this.recordStyleImage(element, record, picture, transient);
    const instant = first || settled || !this._port.moving();
    const written = this._port.image().writeStyle(styleImageTarget(element), element, drawn, before, instant, !instant, false, beat);
    this.bends.wrote(element, picture);
    return written;
  }

  noteReported(element: Element, picture: string): void {
    this._reportedStylePictures.set(element.id, picture);
    this._reportedStyleConditions = this.styleConditionTruth();
    this.bends.noteNamed(element, picture);
  }

  notePlayed(element: Element, picture: string, transient: boolean): void {
    const record = this.openedRecord(element, transient);
    const emptied = !picture && this.pictureIn(this.shownOn(element)) !== "";
    delete record.passing;
    this.recordStyleImage(element, record, picture, transient);
    if (picture) {
      this._port.notePictured(element);
    } else if (emptied) {
      this.redrawStyleImageHolder(element, []);
    }
  }

  noteStands(element: Element, picture: string, leaves = false): void {
    if (!picture && this._port.empty(element)) {
      const record = this.recordOf(element);
      if (record && !record.held && !leaves) {
        record.due = true;
      }
      return;
    }
    const known = Boolean(this.heldRecord(element)) || this._styleImageSeen.has(element);
    if ((known || !picture) && this.pictureIn(this.shownOn(element)) === picture) {
      return;
    }
    const record = this.openedRecord(element, true);
    delete record.held;
    record.shows = picture ? [showOf(picture)] : [];
    record.due = true;
    if (picture && !leaves) {
      this._port.notePictured(element);
    }
  }

  scriptKeeps(element: Element, picture: string): boolean {
    const held = this.heldRecord(element);
    return held !== undefined && (Boolean(held.passing) || held.wrote === undefined || held.wrote === picture);
  }

  keepScript(element: Element, picture: string, stands?: string): void {
    const record = this.openedRecord(element, false);
    delete record.passing;
    record.wrote = picture;
    const shows = this.pictureIn(record.shows);
    if (stands === undefined || !record.shows || shows === stands || this._port.scriptWaits(element)) {
      return;
    }
    if (stands) {
      this._port.notePictured(element);
    }
    this.redrawStyleImageHolder(element, record.shows);
  }

  heldRecord(element: Element): StyleImageRecord | undefined {
    const record = this.recordOf(element);
    return record?.held && !this.heldPictureGone(element, record) ? record : undefined;
  }

  recordOf(element: Element): StyleImageRecord | undefined {
    return this._store.state.styleImage?.[element.id];
  }

  shownOn(element: Element): ImageState[] {
    return this.recordOf(element)?.shows ?? this.nameShownOn(element);
  }

  protected openedRecord(element: Element, transient: boolean): StyleImageRecord {
    if (transient) {
      this._store.markPassing(element.id);
    } else {
      this._store.keepPassing(element.id);
    }
    this.noteStyleConditions();
    this._styleImageSeen.add(element);
    const record = this.styleImageRecord(element);
    if (record.held && this.heldPictureGone(element, record)) {
      delete record.held;
      record.due = true;
    }
    return record;
  }

  protected recordStyleImage(element: Element, record: StyleImageRecord, picture: string, transient: boolean): string | undefined {
    const drawn = drawnPicture(picture);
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
    return drawn;
  }

  changesStyleImage(element: Element, picture: string, first = !this._styleImageSeen.has(element)): boolean {
    const record = this.recordOf(element) ?? this.firstRecord(element);
    const gone = Boolean(record.held) && this.heldPictureGone(element, record);
    const held = Boolean(record.held) && !gone;
    if (held) {
      return record.wrote !== undefined && picture !== record.wrote;
    }
    const due = gone || Boolean(record.due);
    return first
      ? due || !this._styleImageRestored.has(element) || (drawnPicture(picture) ?? "") !== this.pictureIn(this.shownOn(element))
      : due || picture !== record.wrote;
  }

  protected _keptLooks: Element[] = [];

  registerStyleBends(
    beat: B | undefined,
    c: { bending?: Element[] } | undefined,
  ): void {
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
      return;
    }
    const fresh = bending.filter((element) => !this.bends.awaits(element, beat));
    for (const group of grouped(fresh, (element) => this._port.waitsWith(element))) {
      this.bends.own(beat, group, this._port.waitsWith(group[0]!) !== undefined);
    }
  }

  presenceImages(element: Element): Set<PresenceBlock> {
    return new Set(this.styleImagesOf(element).flatMap((conditions) => conditions.presence ?? []));
  }

  writeStyleImageNow(element: Element, picture: string): void {
    const record = this._store.state.styleImage?.[element.id];
    if (!drawnPicture(picture) || !record?.shows || record.held || record.wrote !== picture) {
      return;
    }
    void this._port.image().restoreOn(styleImageTarget(element), element, record.shows);
  }

  departsFrom(element: Element): ImageState[] {
    const record = this.recordOf(element);
    const last = (record?.shows ?? this.nameShownOn(element)).findLast((e) => e.control === "show" && e.assets?.length);
    const wrote = drawnPicture(record?.wrote);
    return last ? [last] : wrote ? [showOf(wrote)] : [];
  }

  departStyleImage(element: Element, picture: string, stands: string, beat?: number): Promise<void> | undefined {
    const drawn = drawnPicture(picture);
    if (!drawn || !this._port.moving() || stands === drawn) {
      return undefined;
    }
    return this._port.image().writeStyle(styleImageTarget(element), element, drawn, stands ? [showOf(stands)] : [], false, true, true, beat);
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
