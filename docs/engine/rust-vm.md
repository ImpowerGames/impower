# Rust VM design

## Summary

This is the design of record for I-3032, the story VM built from the ground up in Rust as the single implementation. The editor uses it through wasm and native hosts use it through a C ABI. The Rust workspace is under `crates/`, and I-3032 lists the slices that fill it.

The surface contract is `docs/engine/vm-surface.md` (I-3012). The packed program format (I-3015, I-3220) and the story layer's behaviour are fixed by the corpus. The Luau layer follows Luau, and Rust where Luau is silent. The TypeScript VM is the reference for the story layer until it is deleted.

## Decisions

| Decision | Reason |
| --- | --- |
| The packed program is the contract | It is what the compiler emits (I-3220): a numeric table key is a number, a string constant is raw bytes and a closure has its own instruction, `MakeClosure`, so the Rust reader meets no artefact of the TypeScript VM's values. |
| The VM and value layer are written new, not ported | The TypeScript value layer is a class hierarchy over a shared mutable graph inherited from inkjs. It has no direct Rust form. |
| One VM | The architecture only stays clean if the editor's route planner and compiler initializers use the Rust VM through wasm and the TypeScript VM is deleted. |
| The story layer matches the TypeScript VM, and the Luau layer matches Luau | A story has to play the same after the switch, and the language is meant to be Luau. Each known difference from the TypeScript VM is a listed corpus case, so an unlisted difference always means a bug. |
| Where Luau is silent, Rust decides | The VM is not tied to JavaScript's behaviour. |
| One kind of number, with canonical Luau number text in `spark-vm` | Luau has one number type. Keeping Luau number-to-text and text-to-number in `spark-vm` lets `Op::Out`, `..` and arithmetic coercions share it with `spark-stdlib` without reversing crate dependencies. |
| A string is interned bytes (`StringId`) | Luau's strings are bytes; story text is UTF-8. Pre-hashing and interning strings gives `O(1)` table key comparisons and keeps `Value` `Copy`. |
| Deterministic insertion-ordered open-addressed tables | Luau tables have an array part and a hash part, distinct numeric and string keys, and `O(1)` lookup; tombstones preserve `next(t, k)` when `k` is deleted mid-iteration, without `HashMap` randomness or `BTreeMap` `O(log N)` overhead. |
| Generational arenas + Copy-On-Write `TableVersionId` pool + allocation-debt mark-and-sweep | External `TableId` and `FunctionId` identity survives in-place restores, capturing a snapshot bumps `u32` version refcounts without deep-cloning untouched tables or leaking `WeakRef`s (I-3186, I-3193), cycles are collected, and reactive `callTracked` loops waiting on a single beat still reclaim garbage. |
| Rooted stack-slot `NativeContext` with bounded re-entrancy | Library callbacks (`table.sort`, `string.gsub`, `pcall`, metamethods) never borrow `&[Value]` across VM calls, cannot blow the 1 MB wasm stack, and cannot catch `callback_steps` aborts inside `pcall`. |
| Unconditional `spark-vm` with `step_loop<const INSTRUMENTED: bool>` | Avoids `2^3` `#[cfg(feature = ...)]` permutations while giving zero instrumentation cost on normal runs in both wasm and native builds. |
| Keep the stack ISA; specialize at load and link time | Preserves 1-chunk incremental recompilation, intra-flow `-> label` jumps and durable save `layoutHash`es while decoding operators to `IntrinsicOp`, linking builtins to `BuiltinId(u16)`, mutating the `Vec<Value>` stack top in place, and storing locals/globals in flat `Vec<LocalSlot>` and `GlobalSlot` arrays with zero runtime string lookups. |
| Pure core crates + compact binary boundary encoding | Keeping `serde` out of `spark-vm` keeps core types clean and avoids JSON serialization overhead across thousands of `planRoute` and `callTracked` boundary crossings. |
| No process-wide state, and `Vm<H>: Send` | Two VMs in one process never affect each other, a recorded run replays, and native hosts (such as Unity's .NET finalizer thread) can safely move or drop a `SparkVm` across threads. |
| Saves are interchangeable, not identical | A save from either VM loads in the other and the story continues identically; legacy inkjs/TS JSON quirks are confined strictly to `spark_vm::save`. |
| Three core crates | The compiler enforces that the standard library cannot reach into the step loop, and that the format reader knows nothing of execution. |
| The engine modules move after the VM | They have more behaviour and less specification, and the UI protocol is still changing under them. |
| No Lua VM | Beat snapshots, saves placed mid-function, thread forks and statement-level chunk swapping need an instruction loop the project owns. |
| Rustdoc comments are allowed | `rustdoc`, `cargo test` and clippy read them. Any other `//` comment is refused. |
| No hard line-count limit on files | Files are split by concept. Function size is held by clippy thresholds. |
| `global` sits beside `set_global` | Rust getters drop the `get_` prefix (API guideline C-GETTER). |
| Outside crates come from a short named list | Each core dependency is `no_std`, and each is recorded here with its reason. `cargo deny` refuses any other. |
| The wasm build is checked in and compiled asynchronously at host startup | TypeScript tests and contributors need no Rust toolchain, CI proves reproducible bytes, and async startup compilation avoids browsers' 4 KB main-thread synchronous compile limit. |

## Crates and module layout

| Crate | Holds | Built as |
| --- | --- | --- |
| `spark-program` | The packed program: `Address`, the decoded `Instruction` and `IntrinsicOp` enums (`MakeClosure` and `MakeTable` flags included), raw byte strings, the reader, updates and validation. `no_std` with `alloc`, no `unsafe` | Rust library |
| `spark-vm` | Values, `Literal`, Luau number text, string interning, link tables (`StringId`, `BuiltinId`, `GlobalSlot`), COW tables, the heap, external `ValueRef` holds, contiguous `Vec<LocalSlot>` frames, the step loop (`step_loop<const INSTRUMENTED: bool>`), flow, choices, snapshots, saves, debug/search/write-tracking/reactive operations and `NativeContext`. `no_std` with `alloc`, no `unsafe`, no `serde` | Rust library |
| `spark-stdlib` | The Luau libraries and the Sparkdown builtins, written against `spark_vm::native`. `no_std` with `alloc`, no `unsafe` | Rust library |
| `spark-wire` | Compact binary cursor reader/writer for boundary results and options, used by `spark-vm-wasm` and `spark-vm-ffi` | Rust library |
| `spark-vm-ffi` | The C ABI for Unity, Godot or native bindings | `staticlib` and `cdylib` |
| `spark-vm-wasm` | The `wasm-bindgen` layer implementing `docs/engine/vm-surface.md` for the browser, editor, extension, language server and Node | `cdylib` |
| `spark-corpus` | Test support: reads corpus cases, runs their steps, compares records, hosts `proptest` / fuzz harnesses. Not published | Rust library |

Dependencies point one way: `spark-program`, then `spark-vm`, then `spark-stdlib`, then the boundary crates (`spark-wire`, `spark-vm-wasm`, `spark-vm-ffi`). Each crate's `Cargo.toml` declares the crates before it that it builds on, so Cargo refuses a dependency in the other direction as a cycle.

Modules hold one concept each:

- `spark-program`: `address`, `instruction`, `chunk`, `table`, `reader`, `validate`, `update`, `error`
- `spark-vm`: `value`, `literal`, `num`, `heap` (strings, COW tables, arenas, mark-and-sweep), `refs` (`ValueRef`, `hold_ref`, transient return roots), `host`, `error`, `native`, `snapshot`, `save`, `debug`, `search`, `reactive`, and `vm` with `step`, `call`, `flow`, `output` and `choice`
- `spark-stdlib`: one file per library: `base`, `math`, `string`, `table`, `utf8`, `os`, `bit32`, `story`

`lib.rs` holds only `mod` declarations and `pub use` re-exports. A module with children is `foo.rs` beside a `foo/` directory, never `mod.rs`.

## Conventions

Every convention is enforced by a tool, set once in the workspace so each crate inherits it: the lints in the root `Cargo.toml`, their thresholds and the disallowed types in `clippy.toml`, the dependencies in `deny.toml` and the toolchain in `rust-toolchain.toml`.

| Area | Convention | Enforced by |
| --- | --- | --- |
| Formatting | `rustfmt` defaults | `cargo fmt --check` |
| Naming | Rust API guidelines: `snake_case` functions, `UpperCamelCase` types, getters without `get_`, setters with `set_` | Review and clippy |
| Function size | 100 lines, cognitive complexity 25, 7 arguments | `clippy.toml` thresholds with `too_many_lines`, `cognitive_complexity`, `too_many_arguments` |
| Exceptions | `#[expect(lint, reason = "...")]`, never `#[allow]` | `allow_attributes`, `allow_attributes_without_reason`, and a search in the Rust workflow for the inner form `#![allow]`, which Clippy does not check; `unfulfilled_lint_expectations` fails the build once the exception is unused |
| Public items | Documented with rustdoc, with an example that runs where a call has an order or a precondition | `missing_docs`, `missing_errors_doc`, `missing_panics_doc`, `cargo doc` with warnings denied, doc tests |
| Panics & indexing | None in the core crates outside tests; no unchecked `slice[i]` indexing | `unwrap_used`, `expect_used`, `panic`, `todo`, `unimplemented`, `unreachable`, `dbg_macro`, `indexing_slicing`, `string_slice`, plus checked/wrapping reader arithmetic |
| Matches | A `match` over one of the project's enums lists every variant | `wildcard_enum_match_arm`, and `match_wildcard_for_single_variants` where one variant is left |
| `unsafe` | None in the core crates; each block in the boundary crates carries a `// SAFETY:` note and FFI tests run under Miri | `#![forbid(unsafe_code)]`, `undocumented_unsafe_blocks`, `missing_safety_doc`, `cargo miri test -p spark-vm-ffi` |
| `no_std` | The core crates import from `core` and `alloc` | `std_instead_of_core`, `std_instead_of_alloc`, `alloc_instead_of_core` |
| Shared state & `Send` | No interior atomics, locks or `Rc` in the core crates; `Arc<Program>` is permitted for immutable program sharing and `Vm<H>: Send` is statically asserted | `disallowed-types` in `clippy.toml` for `Atomic*`, locks, `Rc` and `RefCell`, plus `assert_send` |
| Ordered output | Maps iterate in a defined deterministic order | `disallowed-types` in `clippy.toml` for `HashMap` and `HashSet` in the core crates |
| Comments | Doc comments, `// SAFETY:`, licence notices and `workaround(<name>)` notes only | `.agents/hooks/comment-policy.mjs`, at each edit and in the Comment Check workflow |
| Module files | `foo.rs` beside `foo/` | `mod_module_files` |
| Dependencies | Only crates and licences on the allow-list | `cargo deny check` |

A crate inherits the whole set, so the lints that hold the core crates to a rule read the boundary crates and `spark-corpus` too. Where one of those needs a lock or an unordered map, it takes the exception with its reason.

Tests may unwrap, panic and index. Clippy knows a test by `#[test]` or `#[cfg(test)]`, so a helper that several functions of a file under `tests/` share goes in a `#[cfg(test)]` module.

The Rust workflow (`.github/workflows/rust.yml`) runs these on each pull request that touches the workspace or the corpus, and they run the same from the repository root. The Miri run and the `Send` assertion come with the first code they read, in I-3034.

```sh
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps
cargo build -p spark-vm-wasm --target wasm32-unknown-unknown
cargo deny check
```

`rustup` installs the pinned toolchain and the wasm target by itself. `cargo deny` is installed once, with `cargo install cargo-deny --locked`.

### API shape

Rules for the core:

- Ids (`SnapshotId`, `TableId`, `FunctionId`) are generational newtypes (encoded into exact 53-bit-safe integers at the JS/C boundary), so a stale id is declined and never a misread.
- A result that can take several forms is one enum whose variants carry their own data.
- Function arguments are enums or option structs, not bare booleans.
- A fallible call returns `Result` with its own domain failure enum (mapped to `{ ok: false, failure }` on the JS surface and `SparkStatus` + payload in C, never panicking or throwing).
- `step_loop<const INSTRUMENTED: bool>` is the stated exception to the function-size limit. Each arm of its `match` calls a small function.
- A library function reads its arguments, allocates temporaries in rooted `NativeContext` stack slots, returns its values, raises `ScriptError`s, calls back into Luau and reaches story services only through `spark_vm::native`.

### Outside crates

None. A slice that needs one adds the crate, each crate it brings and their licences to `deny.toml`, and records each one here with its reason.

## Core API

Every block is a signature sketch aligned with `docs/engine/vm-surface.md` (I-3012).

### Program, ids and host

```rust
/// A position in a program: a chunk id times 2^21 plus an offset in the chunk, or TOP_LEVEL_START (-1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Address(i64);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SnapshotId { slot: u32, generation: u20_or_packed }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TableId { slot: u32, generation: u20_or_packed }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct FunctionId { slot: u32, generation: u20_or_packed }

/// A validated, immutable program. Cheap to share across VMs and threads via `Arc<Program>`.
pub struct Program { /* private */ }

impl Program {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, ProgramError>;
    /// Builds the next version, sharing every chunk and table section the update leaves alone.
    pub fn with_update(&self, update: &[u8]) -> Result<Self, UpdateError>;
    pub fn generation(&self) -> u32;
    pub fn location_of(&self, address: Address) -> Option<SourceLocation>;
}

pub trait Host {
    fn log(&mut self, level: LogLevel, text: &str);
    /// Seconds since the Unix epoch, for `os.time`, `os.date` and an omitted reset seed.
    fn unix_time(&mut self) -> f64;
    /// Monotonic seconds, for `os.clock`.
    fn clock(&mut self) -> f64;
    /// Seconds east of UTC in effect at `unix_time`, for `os.date` in local time.
    fn local_offset(&mut self, unix_time: f64) -> i32;
    /// Called once in every 1,024 executed instructions across `run`, `call`, `call_tracked` and declarations.
    fn progress(&mut self, at: Option<Address>);
}
```

### Construction, running and standing

```rust
#[derive(Clone, Debug)]
#[non_exhaustive]
pub struct VmOptions {
    pub rewind_beats: u32,
    pub save_history: u32,
    pub process_escapes: bool,
    pub collapse_whitespace: bool,
}

pub struct Declared {
    pub diagnostics: Vec<DeclarationDiagnostic>,
    pub conditions: Vec<ConditionTaken>,
}

pub struct Vm<H> { /* private; statically asserted Send when H: Send */ }

impl<H: Host> Vm<H> {
    /// Links every native function against `library`, runs declarations (unless `luau_entry`),
    /// and leaves the story `Ready` at `beginning` with `untouched = true` and no turn begun.
    pub fn new(program: Arc<Program>, library: Arc<Library>, host: H, options: VmOptions) -> Result<(Self, Declared), LinkError>;
    /// Constructs an independent sibling VM sharing `Arc<Program>` and `Arc<Library>`.
    pub fn sibling(&self, host: H, options: VmOptions) -> (Self, Declared);
    pub fn program(&self) -> &Arc<Program>;
    /// Applies a packed update, keeping snapshots, history and declared globals where it can.
    pub fn set_program(&mut self, update: &[u8]) -> Result<(Declarations, Declared), SetProgramError>;

    pub fn reset(&mut self, seed: Option<i64>) -> Declared;
    pub fn start(&mut self, target: StartTarget<'_>, preset: Option<&StartPreset>) -> Result<Started, StartError>;
    pub fn run(&mut self, options: &RunOptions<'_>) -> RunResult;
    pub fn choose(&mut self, index: usize) -> Result<(), ChooseError>;
    pub fn end(&mut self);

    pub fn standing(&self) -> Standing;
    pub fn stack(&self) -> Vec<Address>;

    pub fn has_function(&self, name: &str) -> bool;
    pub fn call(&mut self, name: &str, args: &[Value]) -> Result<Called, CallError>;
}
```

`RunOptions` carries `steps`, `callback_steps`, `call_depth`, `history` (`Record | Skip`), `tunnel_at_base` (`Error | End`), `record_executed`, `record_beat_addresses`, `breakpoints`, `watches` (`Ignore | Check`), `decisions` (`Take | Pause`) and `within: Option<&str>`. `Stop` covers `Beat`, `Choices`, `Chose`, `Ended`, `StepLimit`, `DepthLimit`, `Breakpoint`, `Decision` and `Left`.

### Values, references, snapshots, saves and surface groups

- **Internal `Value` (`Copy`, 16 bytes):** `Nil`, `Void`, `Bool(bool)`, `Number(f64)`, `String(StringId)`, `Table(TableId)`, `Closure(ClosureId)`, `Tuple(TupleId)`, `Symbol(SymbolRef)`, `Builtin(BuiltinId)`, `Iterator(IteratorId)`, `Userdata(UserdataId)`, `VarPtr(CellId)`.
- **External plain data (`SurfaceValue` vs `Literal`, `ValueRef` and `Argument`):**
  - `SurfaceValue` implements the exact table copy-out and copy-in rules of `docs/engine/vm-surface.md` (`1..=n` array detection, string-key precedence on key-text collision, own entries only, cycle/callable omission).
  - `Literal` preserves ordered `LiteralEntry` pairs, distinct numeric/boolean/table/string keys and `partial` truncation marks for `start` arguments, `save_values`, `apply_save_values`, `set_variable` and `set_entry`.
  - `ValueRef` (`Scalar | Table(TableId) | Function(FunctionId)`) and `Argument` (`Value(SurfaceValue) | Table(TableId) | Function(FunctionId)`) back `call_tracked`, `entries`, `variables`, `hold_ref` and `release_ref`.
- **Values group:** `global`, `set_global`, `set_host_field` (bypasses snapshot barriers, write tracking, `untouched` and frozen checks while recording reactive changes), `defines`, `define_of`, `entries`, `hold_ref`, `release_ref`.
- **Snapshots & saves:** `capture`, `capture_beat`, `can_restore`, `restore` (`Translated | Exact`), `load_snapshot`, `release_snapshot`, `snapshot_needs`, `snapshots_size(&[SnapshotId])`, `history`, `to_save`, `to_save_at`, `can_save_at`, `Save::parse` (`parse_save`), `check_save`, `load_save`, `save_values`, `apply_save_values`, `load_save_values`, `saved_key`, `place_saved_key`, `saved_instruction`, `place_saved_instruction`, `saved_statement`, `place_saved_statement`.
- **Debug, search, write-tracking & reactive groups:** `set_watches` (with captured-variable `watched` lineage across `to_save`/`load_save`), `threads`, `frames`, `variables`, `set_variable`, `set_entry`, `set_decisions`, `extend_decisions`, `decision_cursors`, `snapshot_digest` (distinguishing `-0.0` and `0.0`), `track_writes`, `take_write_summary`, `track_changes`, `call_tracked` (carrying `reads` on both `Ok` and `TrackedCallRaised`), `take_changes`, `restore_changes`.

## Boundary layer

The boundary is two thin crates over the core: flat functions, 53-bit-safe generational integer ids and compact binary buffers.

### Rules

- The core does not know the boundary exists and has no `serde` dependency.
- Structured options and results (`RunOptions`, `RunResult`, `Called`, `TrackedCall`, `Define`s, `SaveValues`, failures) cross as one compact binary buffer per call (in the style of `packedProgramCodec.ts`), while scalar-only hot calls (`choose`, `capture`, `capture_beat`, `can_restore`, `release_snapshot`, `snapshot_digest`, `hold_ref`, `release_ref`, `end`) cross directly as scalars with zero buffer encoding.
- In wasm, every fallible operation returns `{ ok: true, ... }` or `{ ok: false, failure }` matching `packages/sparkdown/src/vm`, never throwing a JS exception except when a `Host` callback re-entrantly calls the same `Vm` while a script is running.
- In C (`spark-vm-ffi`), every call returns `SparkStatus`. A returned byte slice belongs to the `SparkVm` (or to a caller-provided `SparkErrorBuffer` for `spark_vm_new`, where no `SparkVm` exists yet on failure, and an initial `out_declared: *mut SparkBytes` on success) and is valid until the next call on that handle.
- Strings are UTF-8 (or length-prefixed bytes where noted) with an explicit length, never NUL-terminated.
- No panic crosses. Each entry point guards against re-entrancy, catches unwinding where `std` unwinding is enabled and returns `SparkStatus::Panic` / an internal error; console builds use `panic = "abort"`, backed by the core's static ban on panics and unchecked indexing.
- The C ABI exposes every operation a shipped Unity or Godot player and reactive Sparkle UI use: construction (`spark_vm_new`, `spark_vm_sibling`, `spark_vm_free`, `spark_vm_last_error`, `spark_vm_set_program`), running (`reset`, `start`, `run`, `choose`, `end`, `standing`, `stack`, `has_function`, `call`), values (`global`, `set_global`, `set_host_field`, `defines`, `define_of`, `entries`, `set_entry`, `hold_ref`, `release_ref`), snapshots (`capture`, `capture_beat`, `can_restore`, `restore`, `load_snapshot`, `release_snapshot`, `snapshot_needs`, `snapshots_size`, `history`), saves (`to_save`, `to_save_at`, `can_save_at`, `parse_save`, `check_save`, `load_save`) and reactive (`track_changes`, `call_tracked`, `take_changes`, `restore_changes`), with `SparkHost` carrying all 5 callbacks (`log`, `unix_time`, `clock`, `local_offset`, `progress`).

## Behaviour

| Behaviour | Rule |
| --- | --- |
| Flow, beats, choices, tags, display tables, snapshots, saves, program updates | As the corpus records the TypeScript VM, through `docs/engine/vm-surface.md` |
| String length, indexing, comparison and patterns | Luau: bytes |
| `string.upper` and `string.lower` | Luau: ASCII letters only |
| Number to text and text to number, in `tostring`, `..`, `tonumber`, `string.format` and story text | Luau, implemented once in `spark_vm::num` |
| `table.sort` | Luau's algorithm and its errors |
| Table keys | Luau: a number key and a string key are different keys (I-3220) |
| Runtime error wording | Luau |
| `os.date` in local time | Luau's rules over the host's local offset |
| `tostring(table)` and `tostring(function)` | Per-VM deterministic counters, counted in `ambient_reads` |
| `math.sin`, `math.exp`, `math.pow` and similar | One portable library (`libm`) on every host; the corpus compares `one-ulp` where marked |
| Random draws | The story's own generator, in whole-number arithmetic |

## Open points

Each is settled in the slice named and recorded in this document.

- A table key in a save has to tell the number `1` from the string `"1"`, and a save from the TypeScript VM (including legacy `"__closure_*"` tables and `"3.0f"` floats) has to load. Settled in I-3036 and I-3046, confined strictly to `spark_vm::save`.
- A Luau byte string that is not valid UTF-8 has to survive a JSON save and have a defined representation when copied out to a JavaScript `string` on the surface (`Value` / `Literal`). Settled in I-3036 and I-3046.
- The `wasm-bindgen` attributes and the edition 2024 `#[unsafe(no_mangle)]` form are checked against the installed toolchain. Settled in I-3034.
- Whether a build on Windows and a build in CI produce the same wasm bytes. Settled in I-3055; if they differ, CI is the only producer.
- The outside crates on the allow-list. Candidates for core/stdlib are `libm` (`no_std` math); for boundary/test crates, `wasm-bindgen` and its companions in `spark-vm-wasm`, a JSON crate in `spark-vm` (or minimal `no_std` JSON reader/writer in `spark_vm::save` for save files) and `spark-corpus`, and `proptest` as a `dev-dependency` in `spark-corpus`. Each is checked and recorded when a slice first needs it.

## Review checklist

A reviewer checks these, which no lint sees:

1. The module's doc comment states its one concept and the invariants it keeps, and the module holds nothing else.
2. The structure follows this document and not the TypeScript file with the same behaviour: no class per kind of value, no magic `"__closure_*"` or `"__builtin_iter"` table keys, no shared mutable object graph, no names from inkjs.
3. Every public item says what it does and how it fails, and a call with an order or a precondition has an example that runs.
4. A function takes enums or option structs, never a bare boolean, and returns one enum when its result has several forms.
5. Every fallible operation has its own error enum, and nothing a program, an update, a save or a host call can reach panics or indexes a slice unchecked.
6. State lives in the `Vm`, and `Vm<H>` remains `Send` when `H: Send`.
7. A library function goes through `spark_vm::native::NativeContext` using rooted stack slots, bounds recursive callbacks, and touches nothing else in the VM.
8. Each behaviour the slice adds is shown by named corpus cases on the ratchet list, and each difference from the TypeScript VM is on the exemption list with its reason.
9. An exception to a lint is an `#[expect]` whose reason a reader can check.
10. A new dependency is on the allow-list with its reason in this document.
11. The code reads like the exemplar slices: the same shape for an instruction's handler, a library function, an error enum and a test.
