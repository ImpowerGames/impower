import { FixtureFailure, OfficialFixture } from "./officialFixture";
import {
  compileSource,
  parseDefinitions,
  type CheckedType,
  type CheckLuauOptions,
  type LocationTuple,
  type LuauCheckResult,
  type LuauDiagnostic,
  type LuauToStringOptions,
  type TypePathStep,
  type TypeSelector,
} from "./typecheckTestHarness";

export type OfficialPathStep =
  | TypePathStep
  | { writeProperty: string }
  | { option: number }
  | { typePackParameter: number }
  | { arguments: true }
  | { results: true }
  | { tail: true }
  | { negated: true }
  | { follow: true };

type WithOfficialPath<T> = T extends unknown
  ? Omit<T, "path"> & { path?: OfficialPathStep[] }
  : never;

export type OfficialSelector = WithOfficialPath<TypeSelector>;

export interface OfficialTypeFacts {
  arena: string;
  rawKind: string;
  pack: boolean;
  persistent: boolean;
  documentation?: string;
  bindingDocumentation?: string;
  optionCount?: number;
  tableState?: "Sealed" | "Unsealed" | "Free" | "Generic";
  level?: [level: number, subLevel: number];
  isChecked?: boolean;
  indexerIsReadOnly?: boolean;
  syntheticName?: string;
  definitionModule?: string;
  typePackParameterCount?: number;
  definition?: {
    module?: string;
    location: LocationTuple;
    nameLocation: LocationTuple;
    varargLocation?: LocationTuple;
  };
  propertyDirections?: Record<string, "shared" | "separate" | "read" | "write">;
  propertyDocumentation?: Record<string, string>;
}

export interface OfficialType extends CheckedType {
  official: OfficialTypeFacts;
  results?: OfficialType[];
  sameObject(other: CheckedType): boolean;
  refresh(): OfficialType;
}

export interface OfficialDefinitionLoad {
  success: boolean;
  parseErrors: { message: string; location: LocationTuple }[];
  checked: boolean;
  errors: LuauDiagnostic[];
  sourceModuleName: string;
  sourceHumanReadableName: string;
  moduleName: string | null;
}

export interface OfficialModule {
  name: string;
  humanReadableName: string;
  internalTypes: number;
  interfaceTypes: number;
  checkedInNewSolver: boolean;
  timeout: boolean;
  errors: LuauDiagnostic[];
}

export interface OfficialCheckResult extends LuauCheckResult {
  find(selector: OfficialSelector): OfficialType;
  findOptional(selector: OfficialSelector): OfficialType | undefined;
  moduleFacts(name?: string): OfficialModule;
  mismatchEquals(
    index: number,
    wanted: CheckedType,
    given: CheckedType,
  ): boolean;
}

type NativeDiagnostic = Omit<LuauDiagnostic, "fields"> & {
  data: Record<string, unknown>;
  types: Record<string, number>;
};
type NativeType = OfficialTypeFacts &
  Partial<Omit<CheckedType, "print" | "is" | "subtypeOf" | "results">> & {
    handle: number;
    kind: string;
  };

const NATIVE_FACTS = [
  "arena",
  "rawKind",
  "pack",
  "persistent",
  "documentation",
  "bindingDocumentation",
  "optionCount",
  "tableState",
  "level",
  "isChecked",
  "indexerIsReadOnly",
  "syntheticName",
  "definitionModule",
  "typePackParameterCount",
  "definition",
  "propertyDirections",
  "propertyDocumentation",
] as const satisfies readonly (keyof OfficialTypeFacts)[];

const MAIN_MODULE = "MainModule";

let open: OfficialSession | undefined;

export interface OfficialSessionOptions {
  fixture?: string;
  frontendFirst?: true;
  flags?: Record<string, boolean>;
  limits?: Record<string, number>;
}

const settingText = (setting: unknown): string =>
  JSON.stringify(
    typeof setting === "object" && setting
      ? Object.entries(setting).sort(([a], [b]) => (a < b ? -1 : 1))
      : (setting ?? null),
  );

export function closeOfficialSession(): void {
  open?.dispose();
}

export class OfficialSession {
  private readonly settings: OfficialSessionOptions;
  private readonly native: OfficialFixture;
  private readonly handles = new WeakMap<CheckedType, number>();
  private hiddenTypes = false;

  constructor(options: OfficialSessionOptions = {}) {
    open?.dispose();
    const { fixture = "Fixture", frontendFirst, flags, limits } = options;
    this.settings = { fixture, frontendFirst, flags, limits };
    this.native = OfficialFixture.open();
    this.native.call(
      "create",
      fixture,
      options.frontendFirst ? "frontendFirst" : "",
      ...Object.entries({ ...options.flags, ...options.limits }).flatMap(
        ([name, value]) => [name, String(value)],
      ),
    );
    open = this;
  }

  get isOpen(): boolean {
    return open === this;
  }

  requireSettings(options: OfficialSessionOptions): void {
    for (const key of ["fixture", "frontendFirst", "flags", "limits"] as const)
      if (
        options[key] !== undefined &&
        settingText(options[key]) !== settingText(this.settings[key])
      )
        throw new Error(`shared fixture session cannot change ${key}`);
  }

  dispose(): void {
    if (open !== this) return;
    open = undefined;
    if (!this.native.discarded) this.native.call("dispose");
  }

  call<T = null>(...parts: string[]): T {
    if (open !== this)
      throw new FixtureFailure("request", "this session has been disposed");
    try {
      return this.native.call<T>(...parts);
    } finally {
      if (this.native.discarded) open = undefined;
    }
  }

  setup(name: string): void {
    this.call("setup", name);
  }

  registerHiddenTypes(): void {
    if (!this.hiddenTypes) this.setup("hiddenTypes");
    this.hiddenTypes = true;
  }

  define(source: string): OfficialDefinitionLoad {
    const load = this.call<
      Omit<OfficialDefinitionLoad, "errors"> & { errors: NativeDiagnostic[] }
    >("define", source);
    return { ...load, errors: load.errors.map((e) => this.diagnostic(e)) };
  }

  source(module: string, text: string, type = ""): void {
    this.call("source", module, text, type);
  }

  check(module: string, mode = ""): LuauDiagnostic[] {
    const result = this.call<{ errors: NativeDiagnostic[] }>(
      "check",
      module,
      mode,
    );
    return result.errors.map((e) => this.diagnostic(e));
  }

  select(selector: OfficialSelector): OfficialType | undefined {
    const { path, normalized, module, ...subject } =
      selector as WithOfficialPath<TypeSelector>;
    const [[kind, value]] = Object.entries(subject) as [[string, unknown]];
    const args = value === true ? [] : [value].flat().map(String);
    const found = this.call<NativeType | null>(
      "select",
      module ?? "",
      normalized ? "normalized" : "",
      kind,
      String(args.length),
      ...args,
      ...(path ?? []).flatMap((step) => {
        const [[name, argument]] = Object.entries(step) as [
          [string, string | number | boolean],
        ];
        return [name, argument === true ? "" : String(argument)];
      }),
    );
    return found ? this.type(found) : undefined;
  }

  module(name = ""): OfficialModule {
    const facts = this.call<
      Omit<OfficialModule, "errors"> & { errors: NativeDiagnostic[] }
    >("module", name);
    return { ...facts, errors: facts.errors.map((e) => this.diagnostic(e)) };
  }

  mismatchEquals(
    index: number,
    wanted: CheckedType,
    given: CheckedType,
  ): boolean {
    return this.call<boolean>(
      "mismatchEquals",
      String(index),
      this.handleOf(wanted),
      this.handleOf(given),
    );
  }

  private handleOf(type: CheckedType): string {
    const handle = this.handles.get(type);
    if (handle === undefined)
      throw new FixtureFailure("request", "the type is from another session");
    return String(handle);
  }

  private print(handle: number, options: LuauToStringOptions = {}): string {
    return this.call<string>(
      "print",
      String(handle),
      ...Object.entries(options).flatMap(([name, value]) => [
        name,
        String(value),
      ]),
    );
  }

  private type(native: NativeType): OfficialType {
    const { handle } = native;
    const facts = Object.fromEntries(
      NATIVE_FACTS.flatMap((key) =>
        native[key] === undefined ? [] : [[key, native[key]]],
      ),
    ) as unknown as OfficialTypeFacts;
    const answers = this;
    const type: OfficialType = {
      kind: native.kind,
      typeParameterCount: native.typeParameterCount,
      propertyCount: native.propertyCount,
      arguments: native.arguments,
      returns: native.returns,
      flattenedArguments: native.flattenedArguments,
      flattenedReturns: native.flattenedReturns,
      hasSelf: native.hasSelf,
      polarity: native.polarity,
      instantiatedTypeParameterCount: native.instantiatedTypeParameterCount,
      instantiatedTypePackParameterCount:
        native.instantiatedTypePackParameterCount,
      genericCount: native.genericCount,
      genericPackCount: native.genericPackCount,
      name: native.name,
      definitionLocation: native.definitionLocation,
      propertyNames: native.propertyNames,
      propertyLocations: native.propertyLocations,
      official: facts,
      print: (options) => this.print(handle, options),
      is: (other) =>
        this.call<boolean>("sameFollowed", String(handle), this.handleOf(other)),
      sameObject: (other) =>
        this.call<boolean>("same", String(handle), this.handleOf(other)),
      subtypeOf: (other) =>
        this.call<boolean>("subtype", String(handle), this.handleOf(other)),
      refresh: () =>
        this.type(this.call<NativeType>("describe", String(handle))),
      get results() {
        return answers
          .call<NativeType[] | null>("results", String(handle))
          ?.map((result) => answers.type(result));
      },
    };
    this.handles.set(type, handle);
    return type;
  }

  private diagnostic({ types, ...native }: NativeDiagnostic): LuauDiagnostic {
    return {
      ...native,
      fields: (options) => {
        const fields = { ...native.data };
        for (const [name, printing] of Object.entries(options)) {
          const handle = types[name];
          if (handle === undefined || !Object.hasOwn(types, name))
            throw new Error(
              `diagnostic field ${name} is not a type or type pack`,
            );
          fields[name] = this.print(handle, printing);
        }
        return fields;
      },
    };
  }
}

export function checkWithOfficialLuau(
  source: string,
  options: CheckLuauOptions = {},
): OfficialCheckResult {
  const modules = modulesOf(options);
  return inSession(options, (session) =>
    runCheck(session, source, options, modules),
  );
}

export function loadOfficialDefinitions(
  source: string,
  options: Pick<
    CheckLuauOptions,
    "fixture" | "flags" | "limits" | "frontendFirst" | "session"
  > = {},
): LuauCheckResult & Pick<OfficialCheckResult, "findOptional"> {
  return inSession(options, (session) => {
    const load = session.define(source);
    return {
      syntaxDiagnostics: [],
      checked: load.checked,
      diagnostics: load.errors,
      load,
      typeOf: (name, printing) =>
        findIn(session, { global: name }).print(printing),
      find: (selector) => findIn(session, selector),
      findOptional: (selector) => session.select(selector),
      decoratedSource: () => {
        throw new Error("a definition load has no source to decorate");
      },
      compilerMessages: [],
      dispose: () => session.dispose(),
    };
  });
}

function findIn(
  session: OfficialSession,
  selector: OfficialSelector,
): OfficialType {
  const found = session.select(selector);
  if (!found) throw new Error(`no type for ${JSON.stringify(selector)}`);
  return found;
}

function inSession<T>(
  options: CheckLuauOptions,
  run: (session: OfficialSession) => T,
): T {
  const shared = options.session;
  shared?.official?.requireSettings(options);
  const session =
    shared?.official ??
    new OfficialSession({
      fixture: options.fixture,
      frontendFirst: options.frontendFirst,
      flags: options.flags,
      limits: options.limits,
    });
  if (shared) shared.official = session;
  try {
    return run(session);
  } catch (error) {
    if (!shared) session.dispose();
    throw error;
  }
}

function modulesOf(options: CheckLuauOptions) {
  const entry = options.module ?? MAIN_MODULE;
  const sources = new Map(Object.entries(options.moduleSources ?? {}));
  const types = new Map(Object.entries(options.sourceTypes ?? {}));
  if (sources.has(entry))
    throw new Error(`entry module ${entry} is duplicated in moduleSources`);
  const withoutSource = [...types.keys()].filter(
    (name) => name !== entry && !sources.has(name),
  );
  if (withoutSource.length)
    throw new Error(
      `sourceTypes names modules this check gives no source for: ${withoutSource.join(", ")}`,
    );
  return { entry, sources, types };
}

function runCheck(
  session: OfficialSession,
  source: string,
  options: CheckLuauOptions,
  { entry, sources, types }: ReturnType<typeof modulesOf>,
): OfficialCheckResult {
  if (options.clearModules) session.call("clear");
  if (options.hiddenTypes) session.registerHiddenTypes();
  for (const setup of options.setup ?? []) session.setup(setup);
  const setupSyntaxDiagnostics: LuauDiagnostic[] = [];
  definitionsOf(options).forEach((definition, index) => {
    const load = session.define(definition);
    for (const { message, location } of load.parseErrors)
      setupSyntaxDiagnostics.push(
        definitionSyntaxError(index, message, location),
      );
    if (!load.success && !load.parseErrors.length)
      throw new Error(
        `definition @definitions/${index} failed: ${load.errors.map((e) => e.message).join("; ")}`,
      );
  });
  session.call("retainGraphs", String(options.retainFullTypeGraphs !== false));
  for (const [name, text] of sources)
    session.source(name, text, types.get(name));
  session.source(entry, source, types.get(entry));
  const find = (selector: OfficialSelector) => findIn(session, selector);
  const selectedBefore = options.selectBefore?.map(find);
  const diagnostics = session.check(entry, options.mode);

  return {
    syntaxDiagnostics: [],
    checked: true,
    diagnostics,
    typeOf: (name, printing) => find({ type: name }).print(printing),
    find,
    findOptional: (selector) => session.select(selector),
    ...(selectedBefore ? { selectedBefore } : {}),
    decoratedSource: () => session.call<string>("decorated", ""),
    compilerMessages: [],
    moduleName: entry,
    setupSyntaxDiagnostics,
    scopes: session.call<NonNullable<LuauCheckResult["scopes"]>>("scopes", ""),
    moduleFacts: (name) => session.module(name),
    mismatchEquals: (index, wanted, given) =>
      session.mismatchEquals(index, wanted, given),
    dispose: () => session.dispose(),
  };
}

function definitionsOf(options: CheckLuauOptions): string[] {
  return [
    ...(options.definitions ?? []),
    ...Object.entries(options.globals ?? {}).map(
      ([name, annotation]) => `declare ${name}: ${annotation}`,
    ),
  ];
}

function definitionSyntaxError(
  index: number,
  message: string,
  [line, column, endLine, endColumn]: LocationTuple,
): LuauDiagnostic {
  return {
    module: `@definitions/${index}`,
    code: "SyntaxError",
    message,
    line,
    column,
    endLine,
    endColumn,
  };
}

export function checkOfficialLuau(
  source: string,
  options: CheckLuauOptions = {},
): LuauCheckResult {
  const main = compileSource(source);
  const modules = Object.entries(options.moduleSources ?? {}).map(
    ([name, text]) => ({ name, ...compileSource(text) }),
  );
  const reading = {
    syntaxDiagnostics: main.syntaxDiagnostics,
    compilerMessages: [main, ...modules].flatMap((m) => m.compilerMessages),
  };
  const moduleSyntaxDiagnostics = modules.flatMap(
    ({ name, syntaxDiagnostics }) =>
      syntaxDiagnostics.map((d) => ({ ...d, module: name })),
  );
  if (options.parseOnly) {
    const unchecked = (): never => {
      throw new Error("the source was only parsed");
    };
    return {
      ...reading,
      checked: false,
      diagnostics: main.syntaxDiagnostics,
      typeOf: unchecked,
      find: unchecked,
      decoratedSource: unchecked,
      setupSyntaxDiagnostics: [
        ...definitionsOf(options).flatMap((definition, index) =>
          parseDefinitions(definition).diagnostics.map(
            ({ message, location: { begin, end } }) =>
              definitionSyntaxError(index, message, [
                begin.line,
                begin.column,
                end.line,
                end.column,
              ]),
          ),
        ),
        ...moduleSyntaxDiagnostics,
      ],
    };
  }
  const result = checkWithOfficialLuau(source, options);
  return {
    ...result,
    ...reading,
    setupSyntaxDiagnostics: [
      ...result.setupSyntaxDiagnostics!,
      ...moduleSyntaxDiagnostics,
    ],
  };
}
