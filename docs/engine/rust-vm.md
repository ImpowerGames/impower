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
| Generational arenas + Copy-On-Write `TableVersionId` pool + allocation-debt mark-and-sweep | A table and a function keep their identity through an in-place restore, so the `TableRefId` or `FunctionId` given for one before a restore still names it after, capturing a snapshot bumps `u32` version refcounts without deep-cloning untouched tables or leaking `WeakRef`s (I-3186, I-3193), cycles are collected, and reactive `callTracked` loops waiting on a single beat still reclaim garbage. |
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

Dependencies point one way: `spark-program`, then `spark-vm`, then `spark-stdlib`, then the boundary crates (`spark-wire`, `spark-vm-wasm`, `spark-vm-ffi`). Each crate's `Cargo.toml` declares the crates before it that it builds on, so Cargo refuses a dependency in the other direction as a cycle. A crate's tests and doc examples may use a later crate as a `dev-dependency`, as those of `spark-vm` use `spark-stdlib` and `spark-corpus`: Cargo builds the crate itself without them.

Modules hold one concept each:

- `spark-program`: `address`, `instruction`, `intrinsic`, `decode`, `chunk`, `chunk_part`, `sequence`, `symbol`, `table`, `keyed`, `data`, `json`, `story_part`, `struct_definition`, `file`, `contents`, `program`, `location`, `reader`, `validate`, `update`, `error`
- `spark-vm`: `value`, `literal`, `num`, `entries` (values by key, as a snapshot keeps them, and such lists laid over each other), `story_part` (the parts of what a line shows, and how each reads as text and as plain data), `heap` with `arena` (generational slots), `index` (open addressing), `strings` (interning), `buffer` (a string put together piece by piece), `table` (a Luau table), `versions` (table identity, the version pool, the one way the story writes a table and the host's fields), `changes` (what was written, for the next snapshot, the write summary and the changed set), `kept` (what a snapshot keeps of the tables and the captured variables, and going back to it), `measure` (how much of the heap snapshots hold), `digest` (what a heap held as a number, by what its roots reach), `objects` (closures, iterators, userdata), `form` (what a table is to the story's definitions, and how its fields read through the tables it inherits from), `collect` (roots, marking and the sweep) and `copy` (`SurfaceValue` out and in), `refs` (`ValueRef`, `Argument`, the ids the surface names tables and functions by, holds and what was handed out until the script next runs), `host`, `error`, `native`, `snapshot` with `store` (which snapshots there are, what each needs and when it is let go) and `history` (the beat history and the beat the story is in), `save` with `json` (the text of a save), `form` (a place of the program as the text says it), `placing` (finding it again), `anchors` (what the program's declarations made, and where it stands), `definitions` (what a save says of a table that a definition has a part in) and `linking` (making it that again), `write` and `read`, `debug` (a variable, and whose variables are asked for), `search` (verdicts and the script that holds them, and what a write summary says), `reactive` (what a tracked call read, and the changed set), and `vm` with `link` (what a program's instructions name, resolved once), `step` (the loop and the one `match` over the instructions), `operate` (the operators), `access` (variables and the entries of tables), `call`, `frame` (call frames, locals, scopes and blocks), `place` (the mark a name carries of the declaration it means), `globals`, `library` (the library and the globals as the tables a script reads), `level` (the calls that are running, as Luau counts them), `random` (the story's random generator), `work` (the count of a library function's own work), `meta` (metatables), `declare` (declarations), `define` (the story's definitions) with `inherit` (blocks, changed definitions and copies of stored fields), `merge` (what a second `define` and an `override` join), `style` (the fields of a style), `aliases` (the names of a style's properties) and `publish` (the definitions as plain data), `flow` (where a story stands and how it ends), `land` (the blocks and the scopes a position has), `divert` (jumps and tunnels), `thread`, `track` (tracked calls, what they read, and the changed set), `values` (globals, entries and the host's fields as a caller writes them), `count` (visits and turns), `start`, `output` (the line, its beats and the addresses of a beat), `piece` (what one instruction adds to a line, and what a run of pieces shows), `text` (what a value reads as), `choice` (the choices a story raised, the menu that shows them, and taking one), `capture` (what a snapshot holds of a story, going back to one, and the beats a run records), `saving` (writing a story and loading one, as the story's part of it), `placement` (where a position stands in the source, and finding that place in another version of the program) with `form` (writing a position down so), `align` (which entries of two lists are the same) `symbol` (what names a symbol, and the parameters around a place) and `find` (the search), `translate` (where the frames of a story go on in another version), `update` (giving a VM the next version of its program), `alternator` (which arm an alternator is at), `decision` (deciding in the story's place, pausing before a decision and staying within a scene), `writes` (what a story writes while it is tracked), `digest` (the digest of a snapshot) and `inspect` (reading a story's variables)
- `spark-stdlib`: one file per library: `base`, `math` with `exp` (the exponential function), `string` with `pattern` (Luau's patterns and the search for one string in another), `replace` (`string.gsub`), `format` (`string.format`) and `pack` (`string.pack`, `string.unpack` and `string.packsize`), `table`, `utf8`, `os` with `date` (a date of the calendar and how it is written), `bit32`, `debug`, `plural`, `define` (what the compiler writes for `define`, `override` and `new`, and the walks through definitions), `story` (`display` and the counts), `methods` (the methods Sparkdown gives a table, and those it gives a string beside Luau's) and `absent` (the names of libraries a story does not have), with `arguments` (how each of them reads its arguments and words what is wrong with one) and `library`, which gathers their functions under the names a program calls them by
- `spark-wire`: `writer`, `result`, `failure`, `input` (the options and the arguments a call is given)
- `spark-vm-ffi`: `status`, `bytes`, `host`, `vm`
- `spark-vm-wasm`: `host`, `vm`
- `spark-corpus`: `case`, `play`, `names` (what a case calls a VM's snapshots and the saves it wrote), `record`, `track` (the steps of a caller that shows values), `compare`, `ratchet`, `faulting`, `pack` (a program packed from instructions a test writes out), `host`, `error`

`lib.rs` holds only `mod` declarations and `pub use` re-exports. A module with children is `foo.rs` beside a `foo/` directory, never `mod.rs`. Bytes, a host, library functions or programs that several test modules of one crate share are in that crate's `fixture` module, which is compiled for tests only.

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

The Rust workflow (`.github/workflows/rust.yml`) runs these on each pull request and each push to main that touches the workspace, the corpus, anything the corpus programs are packed from, or the TypeScript side of the wasm layer and its test, and they run the same from the repository root. The programs are packed by a bundle of the pack step, the compiler, the language definitions in `packages/sparkdown/language`, the TypeScript VM, and the source folders and workspace packages those import, with the npm packages at the versions `package-lock.json` sets. A change to any of them can alter a packed program, so it is held to the ratchet lists on its own pull request. The workflow's `paths` name all of them, and `test/scripts/pack-corpus-paths.test.mjs`, which the workflow runs before the pack step, reads the inputs of the pack step's bundle and fails when one of them matches no path.

```sh
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p spark-vm-wasm --target wasm32-unknown-unknown -- -D warnings
RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps
cargo deny check
node packages/sparkdown/scripts/packCorpus.mjs
cargo test --workspace
cargo build -p spark-vm-wasm --target wasm32-unknown-unknown
MIRIFLAGS=-Zmiri-disable-isolation cargo +nightly-2026-12-20 miri test -p spark-vm-ffi
```

`rustup` installs the pinned toolchain and the wasm target by itself. `cargo deny` is installed once, with `cargo install cargo-deny --locked`, and Miri with `rustup toolchain install nightly-2026-12-20 --profile minimal --component miri --component rust-src`, the nightly the workflow names. The tests and the doc examples read the packed programs of the corpus, so the pack step runs before them, after `npm ci`; without it they fail and name the command. Miri reads those programs too, which is why its file isolation is off.

`Vm<H>` is `Send` whenever `H` is: `moves_with_its_host` in `crates/spark-vm/src/vm.rs` is a function nothing calls, which compiles only while that holds for every host.

The workflow goes on to play cases through each boundary, as [Boundary layer](#boundary-layer) describes: a vitest file plays every listed case through the wasm build, and a C program one through the static library.

### Idioms

Each shape below is set by the file named beside it, and new code follows that file.

| Idiom | Shape | Shown by |
| --- | --- | --- |
| An instruction's handler | A method of `Story` named for what the instruction does. It takes the instruction's operands and returns `Result<(), Fault>`, and its doc comment begins with the instruction's name. `Story::execute` is the one `match` that picks a handler, and it lists every instruction | `make_table` and `execute` in `crates/spark-vm/src/vm/step.rs`, `call_library` in `crates/spark-vm/src/vm/call.rs` |
| An error enum | One enum for each operation that can decline, with one variant for each rule that can be broken. A variant carries what the message needs as named fields, each documented, and no text. `Display` writes the sentence a caller is shown, and the enum implements `core::error::Error`. The module of the operation lists each rule it checks beside the variant it raises | `ProgramError` in `crates/spark-program/src/error.rs`, and the table of rules in `crates/spark-program/src/program.rs` |
| A module's doc comment | The first line says the module's one concept. The paragraph after it names the type that holds the concept and states the invariants the module keeps, as what a caller may rely on | `crates/spark-vm/src/heap.rs`, `crates/spark-program/src/reader.rs` |
| A unit test | In a `tests` module at the end of the file it tests. Its name is a sentence that says what holds. It builds the least input that shows the rule, acts once, and asserts on what a caller sees, with expected values written out | `crates/spark-program/src/chunk.rs`, `crates/spark-wire/src/result.rs` |
| A test of an instruction | It packs the least program that holds the instruction with `spark_corpus::Packed`, which writes what it is given and checks nothing, makes a VM of it through the crate's `fixture`, and asserts on what a call returns or a run says | `crates/spark-vm/src/vm/operate.rs`, `crates/spark-vm/src/vm/step.rs` |
| A library function | As [Writing a library](#writing-a-library) gives it | `crates/spark-stdlib/src/math.rs` for a function that computes, `crates/spark-stdlib/src/base.rs` for one that reads tables or calls back into the script |
| A doc example | On the item whose calls have an order or a precondition. It runs and ends in assertions. Where it needs a program, it takes one from a corpus case by name, through `spark-corpus` | `Vm` in `crates/spark-vm/src/vm.rs`, `Program::from_bytes` in `crates/spark-program/src/program.rs` |
| A rule of Luau's that the Rust code implements for itself | A case under `packages/sparkdown/test/rust-vm/luau/`, recorded from the official Luau VM. A vitest file holds the cases to that VM, and a test under the crate's `tests/` holds the Rust code to the cases, so neither side needs the other's toolchain | `crates/spark-vm/tests/luau.rs`, `crates/spark-stdlib/tests/luau.rs`, `packages/sparkdown/test/rust-vm/luauOracle.test.ts` |
| Code that follows a file of Luau's | The file begins with Luau's copyright lines and one line that names the file it follows and the licence, `crates/spark-vm/LICENSE-LUAU.txt` | `crates/spark-vm/src/heap/table.rs`, `crates/spark-vm/src/num.rs`, `crates/spark-stdlib/src/math.rs` |

### Writing a library

A library is one file of `crates/spark-stdlib/src`, named after the namespace it holds. `math.rs` and `base.rs` are the two that the others follow, and `base.rs` holds the functions that have no namespace. Everything a function does to the story it does through `spark_vm::native::NativeContext`, and the crate reaches nothing else of the VM.

A script decides how long a string or a story text is, so whatever builds one asks the machine for the memory and passes on the refusal, `heap::NoMemory`, which becomes Luau's `not enough memory`. `heap::Buffer` puts a string together, and `Heap::try_intern`, which `NativeContext::string` calls, takes it into the heap. `Heap::intern` cannot refuse, and is for the names and the texts of a program and of a library. A line, a tag or a menu's caption that there is no memory for ends the story with the same error, since no call of the script's is left to catch it.

A function is `fn(&mut NativeContext<'_>) -> Result<usize, NativeFault>`. `math.clamp` is a whole one:

```rust
/// `math.clamp(number, least, most)` returns the number, or the bound it is past. A `least` above `most` raises an error.
fn clamp(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    let number = arguments::number(context, 0)?;
    let least = arguments::number(context, 1)?;
    let most = arguments::number(context, 2)?;
    if !matches!(least.partial_cmp(&most), Some(order) if order.is_le()) {
        let problem = "max must be greater than or equal to min";
        return Err(arguments::refused(context, 2, problem));
    }
    let raised = if number < least { least } else { number };
    let within = if raised > most { most } else { raised };
    context.push(Value::Number(within));
    Ok(1)
}
```

1. Its doc comment begins with the call as a script writes it, and says what the call returns and what makes it raise an error.
2. It reads its arguments first, through `crates/spark-stdlib/src/arguments.rs`, in the order Luau's own function reads them, since the first one that is wrong is the one the error names. `number`, `integer`, `string`, `table`, `function` and `any` each take what the `luaL_check` function of the same kind takes, and `integer_or` and `string_or` are the ones for an argument that can be left out. A whole number is one of 32 bits, as Luau's `int` is, and a number past them is the last one on its side. Each raises Luau's error by itself: `invalid argument #2 to 'clamp' (number expected, got nil)` or `missing argument #2 to 'clamp' (number expected)`. The function's name comes from the context, so no function writes its own name.
3. A rule of its own about an argument raises `arguments::refused`, with the words that stand in the parentheses of Luau's message, and an argument that can be of several kinds raises `arguments::mistyped`. Any other error is `context.error`, with Luau's message. The VM adds the script and the line that a protected call shows, so no message holds a place. An operation of the context that fails by itself, as a write to a frozen table, gives its own error, which the function passes on as it is.
4. It pushes its results and returns how many of its last slots they are. An argument that is itself a result needs no push where nothing stands above it, as `assert` and `select` show.
5. A value it still needs after it called the script back is in a slot, and it reads the value from there again, since the call may have let the heap collect. `xpcall` and `adjust_iter` in `base.rs` are the examples: each arranges the function and its arguments as its last slots, calls, and reads what the call left there. `string.gsub` in `crates/spark-stdlib/src/string/replace.rs` calls back once for each match, and `NativeContext::index` reads a table as a script does, whose `__index` can run script as well. Each function that waits for the script is a level of the machine's own stack, so `gsub` keeps the ones that wait few and small, and everything else it does is off that stack while the script runs.
6. A function whose work can grow past the size of what it is given counts that work, as [Calls and library functions](#calls-and-library-functions) describes. `Work` in `crates/spark-stdlib/src/string/pattern.rs` counts a step for each byte a search looks at.

7. A function reads a table through its context, and a tracked call lists that table among what it read, as [Tracked calls and the changed set](#tracked-calls-and-the-changed-set) describes. For a table whose change could not change what the function does for its caller, it says so first with `NativeContext::overlook`: a list it only writes, as `table.sort` does, or a table of its own that no script reaches. What it puts with `NativeContext::raw_set` in a table that the same call made is how the table begins, as the entries of a table constructor are, and neither the write summary nor the changed set hears of it. So a function that returns a new list needs nothing further.
8. It calls a metamethod with `NativeContext::call_metamethod` and any other function with `NativeContext::call`, because the two count their visits by different rules.

`define` at the top of the file lists every function the library holds, each once, with `library.define("math.clamp", Builtin::new(clamp))`, and `library.rs` calls the `define` of each file. Functions that differ in one computation share one body: `of_one` in `math.rs` reads a number and returns a function of it, and each function that does only that is a line of `define_of_one`. A constant is `library.define_constant`. A function that another one hands out as a value, as `pairs` and `string.gmatch` hand out the steps of their walks, is defined under a name that begins with two underscores. A function that a program also calls as a built-in method is defined a second time under `__method_` and its name, as `define_methods` in `string.rs` does for the methods of a string. No script reads such a name, and an error of the function names no function, as an error of a function without a name does in Luau. A function takes as many arguments as a call writes. `Builtin::taking(n)` cuts them to the first `n`, which a function needs only where the compiler calls it with the fixed form of `Native`, or where more arguments would change what it does.

A library is held to three things, and a change that adds a function extends each:

- `crates/spark-stdlib/tests/agreement.rs` holds its names to `packages/sparkdown/language/sparkdown.stdlib.json`, the data file the compiler reads, both ways: its functions, its constants, its built-in methods, and the functions of `count` that the file lists as other names of an instruction. A function that only another one hands out is on the test's own list.
- `packages/sparkdown/test/rust-vm/luau/libraryRules.txt` holds calls of its functions with what the official Luau VM returns and raises for them, as [The Luau cases](#the-luau-cases) describes. A slice adds its functions and arguments to `libraryToRecord` in `luauFixtures.ts` and records the file again. The calls of the string library are in `luauStringCalls.ts` beside it, with patterns and formats drawn from fixed seeds, and those of `bit32`, `utf8` and `os` in `luauOtherCalls.ts`. `crates/spark-stdlib/tests/luau.rs` plays it. `listRules.txt` beside it does the same for calls whose effect on a list matters, and `crates/spark-stdlib/tests/lists.rs` plays that.
- The corpus holds what a script sees, and the ratchet lists name the cases that pass. What neither of these can say, such as how often a function drew from the story's generator, is a unit test in the library's own file.

### API shape

Rules for the core:

- Ids (`SnapshotId`, `TableRefId`, `FunctionId`) are generational newtypes, so a stale id is declined and never a misread. Each crosses the JS and C boundary as one whole number that a 64-bit float holds exactly, as [Ids](#ids) gives it, and 0 is the id of nothing.
- A result that can take several forms is one enum whose variants carry their own data.
- Function arguments are enums or option structs, not bare booleans.
- A fallible call returns `Result` with its own domain failure enum (mapped to `{ ok: false, failure }` on the JS surface and `SparkStatus` + payload in C, never panicking or throwing).
- `step_loop<const INSTRUMENTED: bool>` is the stated exception to the function-size limit. Each arm of its `match` calls a small function. The `Display` of an error enum is the other: its `match` has one arm for each rule, each arm writes one sentence, and the function takes the exception with `#[expect(clippy::too_many_lines, reason = "...")]` once its arms pass the limit.
- A library function reads its arguments, allocates temporaries in rooted `NativeContext` stack slots, returns its values, raises `ScriptError`s, calls back into Luau and reaches story services only through `spark_vm::native`.

### Outside crates

A slice that needs an outside crate adds the crate, each crate it brings and their licences to `deny.toml`, and records each one here with its reason.

| Crate | Used by | Reason | Brings |
| --- | --- | --- | --- |
| `libm` | `spark-vm`, `spark-stdlib` | `floor`, `ceil`, `sqrt` and `pow` for the operators and the functions of `math`, which `core` does not have. `math.exp` alone is the VM's own (`crates/spark-stdlib/src/math/exp.rs`), since the crate's gives a neighbour of `math.e` for `math.exp(1)`. It is `no_std` and computes the same result on every host | None |
| `unicode-normalization` | `spark-stdlib` | `utf8.nfcnormalize` and `utf8.nfdnormalize` need Unicode's tables of which characters are made of which, which `core` does not have. It is `no_std` and gives the same result on every host | `tinyvec` |
| `wasm-bindgen` | `spark-vm-wasm` | It writes the JavaScript that calls the wasm layer's functions and the imports through which the layer calls its host. `Cargo.toml` pins it to one version, because the `wasm-bindgen` tool that writes the JavaScript has to be that same version | `wasm-bindgen-macro`, `wasm-bindgen-macro-support`, `wasm-bindgen-shared`, `bumpalo`, `cfg-if`, `rustversion`, `proc-macro2`, `quote`, `syn`, `unicode-ident` |
| `serde_json` | `spark-corpus`, and `spark-stdlib` for its tests | It reads the JSON of the corpus's cases and positions files and of the standard library's data file, and holds the records a test compares. It is in no crate that ships | `serde_core`, `itoa`, `memchr`, `zmij` |
| `proptest` | `spark-corpus`, for its tests | It makes up the sections and chunks that the reader's hostile-input tests read and the programs of arbitrary instructions that the VM's are made of, and shrinks one that fails to its least form. It is in no crate that ships | `autocfg`, `bitflags`, `chacha20`, `core_detect`, `cpufeatures`, `getrandom`, `libc`, `num-traits`, `r-efi`, `rand`, `rand_core`, `rand_xorshift`, `regex-syntax`, `unarray` |

`spark_vm::save` reads and writes the JSON of a save itself, in `json`. A save comes from outside and can be as large as the story it holds, so its text is read without a call inside a call for a list inside a list, a want of memory is an error, and a string keeps the bytes that are no UTF-8.

Every crate is under the MIT licence, alone or as one of the licences it offers, and `unicode-ident` is under Unicode-3.0 as well, for the Unicode data it holds.

## Core API

Every block is a signature sketch aligned with `docs/engine/vm-surface.md` (I-3012).

### Program, ids and host

```rust
/// A position in a program: a chunk id times 2^21 plus an offset in the chunk, or TOP_LEVEL_START (-1).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Address(i64);

/// A slot of an arena and the generation the slot had when its object took it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SnapshotId { slot: u32, generation: u32 }

/// The surface's table id, which `Refs` gives a table when it leaves the VM.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct TableRefId { slot: u32, generation: u32 }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct FunctionId { slot: u32, generation: u32 }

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
    /// A line the script printed, with the instruction that printed it and the warnings raised since the line before it.
    fn log(&mut self, level: LogLevel, text: &str, at: Option<Address>, warned_before: &[Diagnostic]);
    /// Seconds since the Unix epoch, for `os.time`, `os.date` and an omitted reset seed.
    fn unix_time(&mut self) -> f64;
    /// Monotonic seconds, for `os.clock`.
    fn clock(&mut self) -> f64;
    /// Seconds east of UTC in effect at `unix_time`, for `os.date` in local time.
    fn local_offset(&mut self, unix_time: f64) -> i32;
    /// Hears that the script asks for the player's console to open or to close, for `debug.console`.
    fn toggle_console(&mut self, console: Console);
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
    /// Gives an untouched story another seed without running its declarations again.
    pub fn reseed(&mut self, seed: i64) -> Result<(), ReseedError>;
    pub fn start(&mut self, target: &StartTarget<'_>, preset: Option<&StartPreset>) -> Result<Started, StartError>;
    pub fn run(&mut self, options: &RunOptions<'_>) -> RunResult;
    pub fn choose(&mut self, index: usize) -> Result<(), ChooseError>;
    pub fn end(&mut self);

    pub fn standing(&self) -> Standing;
    pub fn stack(&self) -> Vec<Address>;

    pub fn has_function(&self, name: &str) -> bool;
    pub fn call(&mut self, name: &str, args: &[Value]) -> Result<Called, CallError>;
}
```

`RunOptions` carries `steps`, `callback_steps`, `call_depth`, `history` (`Record | Skip`), `tunnel_at_base` (`Error | End`), `record_executed`, `record_beat_addresses`, `breakpoints`, `watches` (`Ignore | Check`), `decisions` (`Take | Pause`), `beats` (`Stop | Pass`, the surface's `stopAtBeats`) and `within: Option<&str>`. `Stop` covers `Beat`, `Choices`, `Chose`, `Ended`, `StepLimit`, `DepthLimit`, `Breakpoint`, `Decision` and `Left`.

### Values, references, snapshots, saves and surface groups

- **Internal `Value` (`Copy`, 16 bytes):** `Nil`, `Void`, `Bool(bool)`, `Number(f64)`, `String(StringId)`, `Text(TextId)` for story text, `Table(TableId)`, `Closure(ClosureId)`, `Tuple(TupleId)`, `Symbol(SymbolRef)`, `Builtin(BuiltinId)`, `Iterator(IteratorId)`, `Userdata(UserdataId)`, `VarPtr(CellId)`, and `Tag(StringId)` for a tag on its way to the choice that takes it, which no script holds.
- **External plain data (`SurfaceValue` vs `Literal`, `ValueRef` and `Argument`):**
  - `SurfaceValue` implements the exact table copy-out and copy-in rules of `docs/engine/vm-surface.md` (`1..=n` array detection, string-key precedence on key-text collision, own entries only, cycle/callable omission).
  - `Literal` preserves ordered `LiteralEntry` pairs, distinct numeric/boolean/table/string keys and `partial` truncation marks for `start` arguments, `save_values`, `apply_save_values`, `set_variable` and `set_entry`.
  - `ValueRef` (`Scalar | Text | Table(TableRefId) | Function(FunctionId)`) and `Argument` (`Value(SurfaceValue) | Text | Table(TableRefId) | Function(FunctionId)`) back `call_tracked`, `entries`, `variables`, `hold_ref` and `release_ref`.
- **Values group:** `global`, `set_global`, `set_host_field` (bypasses snapshot barriers, write tracking, `untouched` and frozen checks while recording reactive changes), `defines`, `define_of`, `define_of_table`, `entries`, `hold_ref`, `release_ref`.
- **Snapshots & saves:** `capture`, `capture_beat`, `can_restore`, `restore` (`Translated | Exact`), `load_snapshot`, `release_snapshot`, `snapshot_needs`, `snapshots_size(&[SnapshotId])`, `history`, `to_save`, `to_save_at`, `can_save_at`, `Save::parse` (`parse_save`), `check_save`, `load_save`, `save_values`, `apply_save_values`, `load_save_values`, `saved_key`, `place_saved_key`, `saved_instruction`, `place_saved_instruction`, `saved_statement`, `place_saved_statement`.
- **Debug, search, write-tracking & reactive groups:** `set_watches` (with captured-variable `watched` lineage across `to_save`/`load_save`), `threads`, `frames`, `variables`, `set_variable`, `set_entry`, `set_decisions`, `extend_decisions`, `decision_cursors`, `snapshot_digest` (distinguishing `-0.0` and `0.0`), `track_writes`, `take_write_summary`, `track_changes`, `call_tracked` (carrying `reads` on both `Ok` and `TrackedCallRaised`), `take_changes`, `restore_changes`.

## Values and the heap

`spark_vm::heap` holds every object of a story, and `spark_vm::refs` what code outside the VM holds of it. The module documentation of `crates/spark-vm/src/heap.rs` states what the heap, the version pool and the root set keep, and each of its modules states its own rule. This section records the choices the code makes where Luau or the surface leaves one, and the encodings that saves and the wasm layer (I-3053) implement.

### Tables

A table answers as Luau's does wherever Luau's answer follows from the operations the table was given: which keys are one key, what the array part holds and how the two parts are sized, which border `#` finds in a table with holes and which border the table keeps, that a cleared key keeps its place for `next` until the hash part is sized again, and what a nil key, a NaN key and an unknown key to `next` raise. `crates/spark-vm/src/heap/table.rs` follows `VM/src/ltable.cpp` of Luau for these.

Where Luau's answer follows from how its hash part happens to be laid out, or from when its collector ran, a table gives an answer that follows from the operations alone, so that a story plays the same on every machine and in every run:

| | The Rust VM | Luau |
| --- | --- | --- |
| The order `next` visits the hash part in | The order its keys arrived | The order of the places its hash function gave the keys |
| When the hash part is sized again | When a key arrives and every place has held a key | When a key arrives whose own place is taken and no free place is left, so a key may take the place of a cleared one |
| The border a table keeps from one `#` to the next | None while its hash part has a place | One, once its search for a free place has run through every place |
| A cleared key that is a string nothing else holds | Keeps its place until the hash part is next sized, so the same bytes spelled again are the same key | Loses its place when the collector frees the string, so `next` then raises for the same bytes |

After such a point the sizes of the two parts can differ from Luau's, and with them the border `#` finds in a table that has holes.

A part can have 2^26 slots or places, as in Luau, and a value under the key one past an array part of that size raises `table overflow`, as it does in Luau.

`Table::with_capacity` makes a table with the parts a constructor or `table.create` asks for, and `Table::resize_array` gives the array part the room a run of values from 1 needs, as Luau does before it writes one. `MakeTable` sizes its table as Luau's compiler sizes a constructor's: an array part with a slot for each pair whose key runs on from 1 in the order the pairs are written, which is what a list item is, each value of a last value that is spread among them, and a hash part with room for the other pairs. A last value that is spread and gives no value, as a call that returned nothing does, gives the table no entry, so an earlier pair of its key keeps its value. Its place in the list keeps its slot where it is a call, as Luau's compiler counts a slot for a call whose results it cannot see, and takes none where it is the running function's `...`. The program does not say which of the two the item is, and the VM tells by the value: a function's `...` is the multiple value that one of its locals holds, and a call leaves no value at all or a multiple value of its own.

### Ids

An object lives in a slot of its arena, and its id is the slot with the generation the slot had when the object took it. Freeing an object raises the slot's generation, so its id names nothing from then on. A generation goes up to 2^20 - 1, and a slot that has reached it takes no other object, so no id ever names two objects.

Two kinds of id name a table. A `TableId` is the heap's: which table a table is, whatever version it holds, for as long as the table lives. A `Value` holds it, a restore that gives a table an earlier version back leaves it as it was, and it never leaves the VM. A `TableRefId` is the surface's table id, which `Refs` gives a table when the table first leaves the VM, as it gives a `FunctionId` to a closure, an iterator, a function of the program or a function of the library. `ValueRef` and `Argument` carry these two, and they cross a boundary through `to_bits` and `from_bits` as one whole number from 1 to 2^52 - 1: one more than the generation above the 32 bits of the slot. 0 is the id of nothing on both sides of a boundary.

`Refs::ref_of` is where a table or a function leaves the VM. It gives what leaves an id, the same one each time while `Refs` holds its entry, and every operation that takes an id from outside finds the entry in `Refs`: `Refs::resolve`, `Refs::table`, `Refs::function`, `Refs::hold`, `Refs::release`, `Refs::entries` and `Refs::set_entry`. So an operation that tells code outside the VM of a table, as the write summary and the changed set do, gives it through `Refs::ref_of`, and one that takes an id from outside takes it through `Refs`. `Refs` keeps what `docs/engine/vm-surface.md` promises of an id: `Refs::ref_of` keeps what it hands out until `Refs::begin_run`, which every operation that runs the script calls after it has resolved its arguments, `Refs::hold` and `Refs::release` count a caller's holds, and an entry lasts until the heap frees what it names. A function of the program is no object of the heap, so its entry lasts until a collection comes to no value that names it. A story that is updated for hours therefore holds an entry for each function a caller can still have a use for, and none for the rest.

Every id goes stale when the story's tables are replaced, and stays stale. The operation that replaces them calls `Refs::begin_story`, which ends every hold and forgets every entry, and no id is given twice. A table or a function made before that may live on, where a snapshot keeps it or the changed set still lists it, and whatever returns it afterwards gives it a new id, as the TypeScript VM does: the first operation to read it after a restore has put it back in the story, or the changed set when it is taken. An id the changed set gives that way is good until the script next runs, as any id an operation returns is, though nothing in the story reaches its table. The TypeScript VM lists such a table under a new id too, and then refuses that id as an argument and in `setEntry`, since its adapter finds a table to write only among those the story reaches.

### Collection

`Heap::collect` frees what no root reaches, and runs only where everything a story uses is in a root. `Story::collect_when_wanted` is called at each such place, which is after every instruction and before a run returns, whatever stopped the run and whether or not it executed anything: it collects once the heap has allocated as much as its last collection left alive, as much as its slots hold at 16 bytes each, since a collection looks through every slot the heap ever filled, and at least 64 KiB. An operation that calls into the script from outside collects the same way once its call has returned. The roots a story marks are in `Roots` in `crates/spark-vm/src/vm.rs`: the strings and story texts of its program, the names of the built-in methods it calls, the names its marked names mean, the names it asks metatables by, what code outside the VM holds, its stack, the values that were called to reach the library functions that are running, the handlers of the protected calls that are, the line it is writing, the local variables of its call frames, of those of the threads that wait and of those that the raised choices hold, what the captured variables of a waiting thread and of a choice hold, its globals, what its declarations left in them, what a tracked call has read so far and which globals were assigned, the table it reads the library through, and what each snapshot that is kept stood on. A slice that adds a place where values live adds it there in the same pull request. A story holds a line's tables until the run hands the line to its caller, or until the choice is taken where the line is a menu's caption, what a line leaves for the next one until the next run hands that over, and its stack until it stops. A collection can run between any two instructions, those a library function's callback runs included, so a library function keeps every value it still needs in a slot of its `NativeContext`, which is a place on the story's stack.

One kind of root is the heap's own, and no caller marks it: a table that the write summary or the changed set is still to list.

A snapshot keeps what a table held with `Heap::retain_version` and ends the hold with `Heap::release_version`. A version held that way is part of its table, and no root by itself: a collection that reaches the table keeps every retained version of it with everything those refer to, and one that does not frees the table with all of them. What a snapshot keeps for a captured variable is kept with the variable's cell the same way. So a snapshot keeps alive what the story it holds stood on, which is what going back to it needs, and it can name every table there is without keeping garbage that happened not to be collected yet. If a retained version were a root, each beat's snapshot would hold whatever its line left behind for as long as the history keeps the beat.

Every write the story makes or could have made goes through `Heap::table_mut` for a table and `Heap::set_cell` for a captured variable: a frozen table declines it, a table whose version is retained is first given a version of its own, and the next snapshot, the write summary and the changed set hear of it. Two kinds of write are told apart. The heap stamps each table with the call of a library function that made it, and what that call puts in it is no write of the story's. A line that `display` joins in the table it is shown from goes through `Heap::line_table_mut`, which the changed set does not hear of, since showing a line changes nothing that a caller shows.

A field in which the host publishes its own state is no part of the story, and `Heap::set_host_field` is the one way it is written. It writes the field in every version of the table, the one it holds now and each one a snapshot retained, so every version agrees on it and a restore undoes nothing the host wrote. A frozen table takes the write, neither the next snapshot nor the write summary hears of it, and the changed set does. `Heap::host_keys` lists the keys the host wrote in a table, for the slices that write a table out, a save and a snapshot's digest, and have to leave the host's fields behind.

Nothing a script or a caller can tell depends on when the heap collected. A table keeps the string of a cleared key while the key keeps its place. A table that the write summary or the changed set is still to list is kept until the list is taken, and a captured variable that was written is counted whether or not anything still reaches its cell. The list of what the next snapshot holds is the heap's own, and a collection takes what it freed off it.

### Copies

| Copy | Reads | Builds |
| --- | --- | --- |
| `SurfaceValue`, through `Heap::copy_out` and `Heap::copy_in` | 64 tables inside each other | 64 lists and maps inside each other |
| `Literal`, through `Heap::literal_of` and `Heap::value_of_literal` | 8 tables inside each other | 64 tables inside each other |

A table nested deeper has no plain form where it stands: it is nil as an element of a list, is left out of a map, and is left out of a literal table, which is then `partial`. The limits keep the depth of what a script nests from becoming the depth of a call stack, in the VM and in whatever reads the copy. 8 is the depth the TypeScript VM reads a literal to, and 64 the depth at which the reader of literal text in `packages/sparkdown/src/program/startingValueLiterals.ts` stops. The TypeScript VM copies a `Value` out to any depth: the cases of the corpus area `deep-value-copies` return a list and a table nested 70 deep, expect the copy this table gives, and are on that VM's exemption list.

Story text is a value of its own kind, `Text`: parts that no script can change, with no entries, no metatable and no frozen mark. Its parts are the `StoryPart`s of `crates/spark-vm/src/story_part.rs`: text, raw text, a tag and a directive, the last two typed after the fields that `docs/engine/vm-surface.md` gives them. A directive can hold story text of its own, and directives nest at most 64 deep inside each other, so that reading a part never uses up a call stack: one that nests deeper is left out of the text around it. Only a line that writes parentheses more than 64 deep inside each other reaches that. Two story-text values are the same key of a table when they are one object. The operators take it as `docs/engine/vm-surface.md` gives it: `==` and `~=` hold two story texts equal when their parts show the same, each text part read without the backslashes that escape, and hold story text equal to nothing else; `..` joins it with story text, a string or a number into story text, in which a string or a number is one text part whose backslashes are doubled so that it shows as written; and `#` counts the bytes of the text it shows, as the length of a string is its bytes. The text it shows is its text parts with their escapes read, its raw parts, and in parentheses the text of a directive that is part of the line. It copies out as the list of its parts, crosses as `ValueRef::Text`, and its literal is a table whose one entry is the key `$parts`.

A userdata and a reference to a variable have no form outside the VM, and several values held at once cross as the first of them. An entry that holds a definition copies as a map of its `$type` and `$name`, with the fields that the entry changes, as [Definitions](#definitions) says, and so does a table that `new` made from a definition where a style holds it. A definition's literal comes in I-3049.

### Number text

`spark_vm::num::number_text` writes a number as Luau's `tostring` does, following `VM/src/lnumprint.cpp`: the shortest decimal that reads back as the number, the nearer of two that are as short and the even one of two as near, written in full from 0.000001 up to 21 digits before the point, and otherwise with an exponent of at least two digits. It is the one place a number becomes text, which a table key copied out as a map's key needs too.

`spark_vm::num::read_number` reads a number from text as Luau's `tonumber` reads a string, following `luaO_str2d` of `VM/src/lobject.cpp` and the C library it calls, and it is how an operator reads a string it is given for a number. Spaces around the number are passed over, and so is everything from the first zero byte on. A number is a decimal with an optional point and exponent, a hexadecimal number after `0x` with an optional point and an exponent of two after `p`, or `inf`, `infinity` or `nan` in letters of either case, each after an optional sign, and its digits read as the nearest number a 64-bit float holds. It reads back every text `number_text` writes as the number written. `spark_vm::num::read_whole_number` reads a whole number written in a base from 2 to 36, which is what `tonumber` does with a base other than 10, following `luaB_tonumber` of `VM/src/lbaselib.cpp` and the C library's `strtoull`: a number of 64 bits, the largest one for a number past them, and 2^64 less the number after a minus sign.

### Strings that are not UTF-8

A string is bytes, and `SurfaceValue`, `Literal` and `ValueRef` carry a string's bytes as they are. A string becomes text in two places: a JavaScript string in the wasm layer, and JSON text in a save. In both, every byte that is part of a well-formed UTF-8 sequence, as Unicode defines one, is read as UTF-8, and every other byte `b`, which is 0x80 or more, becomes the lone low surrogate U+DC00 + `b`. A save writes that surrogate as the escape `\udcXX`. Going back, a lone surrogate from U+DC80 to U+DCFF becomes its one byte, so every string of bytes comes back as the bytes it was, and so does every well-formed JavaScript string. Any other lone surrogate stands for no byte and becomes U+FFFD, as `TextEncoder` writes it. This is the mapping Python calls `surrogateescape`.

### Table keys in a save

A save holds a table's entries as the members of the JSON object `obj`, in the order `next` visits them, and the name of a member says which key it is:

| Key | Member name |
| --- | --- |
| A number | The text Luau writes for it: `1`, `-0`, `0.5`, `1e+21`, `inf` |
| A boolean | `true` or `false` |
| A string | The string itself. Where that is the name of a number or a boolean by the two rows above, or begins with `"`, a `"` followed by the string |

So the number 1 is the member `1`, and the string `"1"` the member `"1`, which JSON text writes as `"\"1"`. Read back, a name that begins with `"` is the string after it, `true` and `false` are the booleans, a name that is exactly the text Luau writes for a number other than NaN, which is no key, is that number, and any other name is the string it is. A string that is not UTF-8 is a name by the mapping above. An entry whose key is a table, a function or another object has no name of its own, so it is no member of `obj` and stands in the member `unnamed` of the table, as [What the Rust VM writes](binary-program.md#what-the-rust-vm-writes) gives it.

The TypeScript VM's tables hold text keys alone, so its saves write the number 1 and the string `"1"` as the one member `1`, which reads as the number, and it reads a member `"1` as a key of those two characters. A save says which VM wrote it in its header, so a member of a TypeScript VM's save that begins with `"` is read as the string it is, and one whose name JavaScript writes for a number, as `1e-7`, as that number.

### The Luau cases

`packages/sparkdown/test/rust-vm/luau/` holds six files of cases with what the official Luau VM does for each: `tableRules.txt`, operations on a table and what Luau prints for them; `numberText.txt`, numbers by their bits and the text Luau writes for them; `numberRead.txt`, texts by their bytes and the number `tonumber` reads each as; `operatorRules.txt`, operators, reads, writes and calls with their operands and what Luau gives or raises for them; `libraryRules.txt`, calls of library functions with their arguments and what Luau returns or raises for them; and `listRules.txt`, calls of the functions of `table` with what their lists hold afterwards and which calls they made. `node packages/sparkdown/scripts/recordLuauFixtures.ts` records them from the official VM under `packages/sparkdown/test/luau-conformance/upstream/vm/`, and with `--check` fails when a file is not what that VM records. `luauOracle.test.ts` holds the files to the official VM and to the cases the script draws, in the Test Suite workflow, and `crates/spark-vm/tests/luau.rs` holds the Rust tables, `number_text`, `read_number` and the VM's operators, reads, writes and calls to the first four, and `luau.rs` and `lists.rs` in `crates/spark-stdlib/tests` the library to the other two, in the Rust workflow.

A case is a title after `case`, one operation on each line, and the lines Luau printed, each after `= `. A case written by hand is added as its title and operations, and the script writes what Luau prints under it. The cases whose titles begin with `random` are drawn from fixed seeds by `luauFixtures.ts`.

| Operation | What it does |
| --- | --- |
| `new`, `create N`, `list V…` | Begins the case's table as `{}`, as `table.create(N)`, or as a constructor of the values |
| `set K V`, `get K` | `rawset` and `rawget`. A write that fails prints `! ` and Luau's message, and a read prints the value |
| `len` | Prints `#t` |
| `next K` | Prints the key and the value that `next(t, K)` gives, `nil` at the end, or `! ` and Luau's message |
| `push V`, `pop` | Writes `V` under `#t + 1`, and clears the key `#t` |
| `sweep` | Goes through the table with `next`, clears each key as it reaches it, and prints how many it reached |
| `keys` | Prints the keys that hold a value, sorted, since the order of the hash part is the Rust VM's own |
| `freeze`, `clear` | `table.freeze` and `table.clear` |

A value is `nil`, `true`, `false`, a number, `nan`, `inf`, `-inf`, `s:` before the text of a string, or `t:1` to `t:4`, four tables a case can use as keys and values.

A line of `numberRead.txt` is a text as its bytes in hex, where `-` is the text of no byte, and what it reads as: the 16 hex digits of the number's bits, `nil`, or `nan` for a number that is none. The texts written by hand are in `luauFixtures.ts`, beside the decimals, the hexadecimal numbers and the surroundings it draws from fixed seeds.

A line of `operatorRules.txt` is an operation, its operands as values, and after ` = ` the value Luau gives, or after ` ! ` the message of the error it raises, without the script and line before it. The operators are `add`, `sub`, `mul`, `div`, `idiv`, `mod`, `pow`, `unm`, `eq`, `ne`, `lt`, `le`, `gt`, `ge`, `concat`, `len` and `not`. A power whose exponent is 2, 0.5 or 3 is recorded with the exponent written out in the script, where Luau's compiler multiplies or takes the square root. Any other power is the one result the Rust VM may give one unit in the last place away from Luau's, since the two compute it with different math libraries.

Five more operations stand where an operator does: `index` reads `a[b]`, `newindex` writes `a[b] = true`, `call` calls `a(b)`, `method` calls `a:foo(b)`, and `gsub` calls `a:gsub(b)`, which the compiler writes as a call of a built-in method. The Rust test writes each as the compiler writes it.

An operand written `m:` and a name is a member of a family of tables and userdata with metatables, which `luauFixtures.ts` makes anew for each case and `crates/spark-vm/tests/luau.rs` makes the same way. A handler of a metatable notes each call it takes, as `A.add(m:a1,1)` for the `__add` of the set `A` given the member `a1` and the number 1, and a line holds the calls a case made, in order, after ` | `. So a case shows which handler Luau asked, what it gave the handler, and what it made of the answer.

| Member | What it is |
| --- | --- |
| `a1`, `a2` | Tables that share one metatable, which holds the handlers of the set `A` |
| `b1` | A table whose metatable holds the handlers of the set `B` |
| `c1` | A table with a metatable of its own that holds the functions `A`'s metatable holds |
| `d1`, `d2` | Tables that share a metatable that holds `__lt` alone |
| `e1` | A table with an empty metatable |
| `n1` | A table whose metatable holds the number 5 under every event |
| `k1`, `kh` | A table whose metatable holds the table `kh` under every event, and `kh`, whose own metatable has a `__call` |
| `ua1`, `ua2`, `ub1`, `ue1`, `un1`, `uk1` | Userdata, each with a metatable of its own that holds what the metatable of the table of the same letter holds |
| `ui1`, `uj1`, `um1` | Userdata whose metatables hold one handler: `A`'s `__index`, `B`'s `__index`, and `A`'s `__namecall` |

A handler of `A` answers with a string that names it and a second value after it, except that a comparison answers 1, `__len` answers 42, `__index` answers a function, written `f:A.method`, that notes its own calls, and `__newindex` answers nothing. A handler of `B` answers false, except that `__len` answers a string and a comparison, `__index` and `__newindex` answer nothing at all. The `__lt` of `d1` and `d2` answers false, and the `__call` of `kh` answers 7.

A line of `libraryRules.txt` is written the same way: a function by its name, its arguments, and after ` = ` each value Luau returns, after ` ! ` the message it raises, or after ` !! ` any other value it raises. A message is a string of printable ASCII, so `error 5 ! 5` raises text and `error 5 0 !! 5` raises a number. Each call goes through `pcall`, so the message has no script and line. Beside the values above, `t:` is a new empty table, `d:` and fields with commas between them, as `d:year=2020,month=1`, a table of those fields, `f:` before a name is that library function, and `x:` is a string by its bytes in hex, which a string with any other character than letters, digits and `_.+-` is written as. A table, a function and a userdata that a call returns are written as `table`, `function` and `userdata`. The results of the functions that compute a curve, such as `math.sin`, may stand one unit in the last place from Luau's. `string.format` has no case that writes NaN with `%e`, `%f` or `%g`, since the C library shows the sign the machine gave it and the Rust VM shows none. `os.date` has cases only for a time that is given and a format that begins with `!`, since every other date is the machine's to say, and none for `%Z` in local time, which has no name there. `math.random` has no case but for its errors, since the story draws from a generator of its own, and `math.frexp` has none for an infinite number or NaN, for which C leaves the exponent open and the Rust VM gives 0.

A line of `listRules.txt` is written as one of `libraryRules.txt` is, with two more values. `l:` and values with commas between them is a list of those values, made by `table.create` with a slot for each, nil among them, and `o:` before a name is a function that notes each call and the numbers it is given: `lt`, `gt`, `le` and `tens` order two numbers, `always`, `never`, `number` and `odd` are no order at all, `grow` and `empty` give the first list a key or clear it at the third call, and `visit`, `stop` and `drop` are for a walk. A table that a call returns is written as what it holds, its length after `#` and then each entry as `key=value`. After the results or the message stands, for each list the call was given, ` | ` and what it holds then, and, where a function was called, ` | `, how often, and a sum of the numbers it was given that depends on their order. So a sort that compares another pair than Luau does, or the same pairs in another order, differs.

## Running the script

The module documentation of `crates/spark-vm/src/vm.rs` and of each module under it states what the module keeps. This section records the choices the code makes where Luau or the surface leaves one.

### Linking

`Vm::new` links a program against a library once, and `Vm::sibling` shares what it resolved. `Linked` in `crates/spark-vm/src/vm/link.rs` holds, for each string of the program, the library function an instruction calls by it, as a `BuiltinId(u16)` with whether a call of it counts and how many arguments it is given; the scene or function that a read of a variable of that name falls back to; the slot of the global of that name; and whether a read of the name is what the library holds under it whatever the script's globals hold. It holds where each function is entered and how many values its entry binds, and the globals a story begins with slots for. `Linked` keeps what each statement asks of the names it uses, so the next version of a program is linked by the statements that an update added and took away, and is what linking it afresh would give. Each story interns the program's strings into its own heap when it is made, and those an update adds when it takes that up. So an instruction looks nothing up by name while it runs: a global is reached by its slot, a local by its place among its frame's locals, and a library function by its id.

A script that gives the global of a library's namespace a value, as `math = { floor = mine }` does, puts its table in the library's place for the functions of that namespace: a call of `math.floor` calls the function the table itself holds under `floor`, and the library's where the global holds a table without one or no table. This is so where an instruction of the program assigns the namespace by its name. A script that puts the table there through `_G` alone leaves the call the library's, as Luau does. Each namespace has one bit, which is set when its global is first assigned or first captured by a closure, and a call of a library function with a namespace looks at the global only while the bit is set.

A call written with a colon on a namespace, as `math:floor(1.5)`, gives the library's function the arguments that were written and no receiver, where Luau hands it the table `math` as its first argument. The compiler writes such a call as one of the library's function where the script never assigns the namespace. Where it does, the compiler tests whether the global holds a value and writes a method call with the receiver last, and the VM takes the receiver off that call where it is the library's own table.

### Names

A name can carry the mark of the declaration it means, which `docs/engine/binary-program.md` gives (I-4026). The compiler numbers the declarations of one name that a frame can hold at once and writes the number after the name: the first declaration of `a` is plain `a`, the next `a~1`, the one after that `a~2`. A write that declares a local binds the declaration its name is written with, so a frame's local is a name and a number. The name of every other instruction says which declarations it may mean: `a~2` the second, then the first, then plain `a`; `a~2,0` the second and then plain `a`; `a~1,` the first numbered one alone; `a~global` none of the frame's, which is the global `a`; and a name with no mark plain `a`. `Frames::find` asks each scope of the running function for them, the innermost first, and the first one a scope holds answers. The name without its mark is the name of the global, of the scene, function or library function the name falls back to, and of the key the table of globals is asked for, and a dotted name carries its mark on its first part. A write and a reference name their variable by the whole spelling without the mark, dots included; only a read takes a dotted name apart. `crates/spark-vm/src/vm/place.rs` reads a mark, and text after a `~` that is no mark the format defines leaves the name as it is written.

A read of a name gives the local of that name first. A name the library holds something under, a function, a constant or a namespace, is then that, whatever the table of globals holds, where no instruction of the program assigns a variable of that name and the script has no scene or function of it. Luau reads such a name once, when the script loads: `_G.pcall = 5` leaves `pcall` the library's function, and `pcall = 5` anywhere in the program, whether it runs or not, makes every read of `pcall` a read of the global. Linking decides it for each name, `Name::imported` in `crates/spark-vm/src/vm/link.rs`, from every assignment that declares no local, so an assignment to a local that bears a library function's name counts as well. Every other name is read through the table of globals: the global of the name where it holds a value, the table itself for `_G`, the scene or function of the script of that name, and then what stands behind the table, which is the library until a script sets the table's metatable. A script that calls `getfenv` holds the table as the environment of its functions, and from then on reads every name through it, the library's among them, as Luau does. A global that was never assigned is no variable. A global that holds nil is one: it hides a function of the script, as an assignment of nil removes a function a Luau script defined.

The library is read as tables, which `crates/spark-vm/src/vm/library.rs` makes when a script first asks for one: `math` alone is the read-only table of the functions and constants of `math`, the same table each time, and a namespace inside another is a table in the outer one's. One more read-only table holds the names with no dot, each namespace's table among them. A name that begins with two underscores is the compiler's, and no table holds it.

The table of globals holds what a script's own globals are in Luau: each global that was assigned, itself under `_G`, and each scene and function of the script under its name, so `rawget(_G, name)` reads those. It begins with the metatable Luau's begins with, a read-only table whose `__index` is the library's table of names, so `_G.pcall` is the function, `_G.math` is the table that `math` names and `rawget(_G, "pcall")` is nil. A script that gives the table another metatable or takes its metatable away has `_G.pcall` read what the script's metatable gives, or nil, while the name `pcall` alone still reads the function. `next` and `pairs` walk the table: itself under `_G`, the scenes and functions of the script in the order of their names, the other globals that hold a value in the order the story gave them slots, which is that in which the program first names them, and last the entries under keys that are no string. A walk that assigns or clears the globals it comes to visits each once, as it does in Luau.

A global's name reads and writes through that table once a script has frozen it or given it a metatable of its own, as Luau reads and writes a global. A frozen table refuses every write of a global, by its name, through the table, by a closure that captured it and by a declaration. A write to a global that holds nothing goes to the table's `__newindex`, and a read through the table that finds no value and no scene or function asks its `__index`. A declaration asks no `__newindex`. A write through a local that refers to a global, as a parameter that takes a variable by reference does, is a write of that global, which a frozen table refuses and `__newindex` takes. A read through such a local gives what the global itself holds and asks nothing else. A story whose script never reads the table pays nothing for any of this. The table keeps the globals in the story's slots and none of its own, so it has no border, a story's own test of a value holds it true whatever it holds, and it copies out as an empty map.

A dotted name is read one part at a time, as Luau reads `a.b.c`: what the first part names is indexed by each part after it. A local of the first part's name comes first. A whole name that the library holds, as it holds `math.floor` and `math.pi`, is then that wherever a plain name of the library's would be: where no instruction assigns the first part and the script defines nothing under it. Otherwise the first part is read as a plain name is, through the table of globals and then what stands behind it, except that the longest run of leading parts that names a scene or function of the script is that function. So `math.nope` is nil, `math.nope.x` raises `attempt to index nil with 'x'`, `math.pi.x` raises `attempt to index number with 'x'`, and `math.floor.x` the error for indexing a function. Once a script set the metatable, the first part is what that metatable gives: under an empty one `math.nope` raises `attempt to index nil with 'nope'` and `math.floor.x` raises `attempt to index nil with 'floor'`, while `math.floor` itself stays the library's function.

A closure captures a variable by its name. Where the function that makes it has no local of the name, the variable is the global, and the closure and the global share one cell from then on. For a global that was never assigned the cell holds no value at all, a `Value::Void`, until the global or a closure assigns it. Inside the closure the name is a local that refers to the cell, and a local that refers to the global of its own name reads as that global reads. So a closure that names a function of the script or of the library reads that function, then what an assignment gives the global, and after an assignment of nil what the name reads anywhere else.

A write that declares a variable with a reference to another binds it to that variable, which is the one at the end of whatever the reference leads through when the write runs. A local then holds that variable's cell, so a closure that captured a global holds, from the moment it is entered, the variable the global was bound to then. A global keeps a cell of its own, the one every closure that captured it was made with, and that cell refers to the other variable's, so a later declaration binds the global to another variable for every closure entered afterwards, and a declaration with a plain value makes the global its own again. A read or a write through a cell follows such references to the variable at their end (`referred` in `crates/spark-vm/src/vm/globals.rs`). A write that ends at a global's own cell is a write of that global, which goes through the table of globals once a script guarded it, and a write that ends at a local's cell is written there, whatever global led to it. A write that declares nothing gives its variable what a reference holds and binds nothing, whatever else its flags say.

### Calls and library functions

A call of a function of the script pushes a frame and goes on at the function's entry, so the function's instructions are the story's own and a run can stop between them. An instruction takes and changes values on the stack only down to where the frame of the function it runs in began. So a function reaches nothing that its caller keeps on the stack, or that a library function which called it back keeps in a slot, and code that takes more than its function holds ends the story with an error no protected call catches. A metamethod, and a function that a library function calls back, run to their return inside the instruction that reached them. The instructions they execute count towards a run's `steps` and against its `callback_steps`, and a run cannot pause among them.

Each such call that is waiting is a level of the machine's own stack, so the VM holds at most 100 at once (`MOST_WAITING` in `crates/spark-vm/src/vm/call.rs`), and one more ends the story with an error that no protected call catches. Luau lets its library functions nest 200 deep and raises an error a script can catch. The VM holds half as many because each level of a build with no optimisation takes several KB of a wasm module's 1 MB stack: 100 nested calls of `pcall` in the debug build took between 576 KB and 640 KB of it, of `string.gsub` with a function between 704 KB and 768 KB, of `string.format` with a `%*` whose value has a `__tostring` between 768 KB and 832 KB, and of `string.gsub` with a table whose `__index` is a function between 832 KB and 896 KB, or between 896 KB and 1 MB where the handler of an `xpcall` nests them. The release build fits each of these in 192 KB. The call stack holds 20,000 frames and the value stack 1,000,000 values, which are Luau's limits, and the call stack holds 1,000,000 scopes. Passing one of these raises `stack overflow`, which a protected call catches. All four limits are an eighth higher while the handler of an `xpcall` runs, so that a handler can answer for an error raised at the limit. A thread is still forked only where the call stacks fit within the limit itself.

A library function is `fn(&mut NativeContext<'_>) -> Result<usize, NativeFault>`. The call's arguments are the first slots of its context, and it returns how many of its last slots are its results. Every slot is a place on the story's stack, so a value in a slot lives through whatever the script runs when the function calls it back, and so does the value that was called to reach the function, an iterator with its state included. A function reads and gives values a script can hold: in a slot, a table it reads or writes, an iterator's state and a value it raises, no value at all is nil, several values held at once are the first of them, and a reference to a variable is what the variable holds. `NativeContext::running` gives the call that a level counts to, as `error` takes one: the function itself is level 0, what called it level 1, and so on through the script's calls and the library's. A metamethod is called by the code whose operator reached it, as in Luau. `error(message, level)` names the script and the line that the call at the level stands at, and no place where the level counts to a library function or to no call. A `NativeFault` is a `ScriptError`, which a protected call catches, or a `VmAbort`, which ends the story and which `NativeContext::call_protected` passes on. `NativeContext::call_handled` is a protected call with a handler, as Luau's `xpcall` is. The handler runs where the error is raised, before any call that led there returns, so a level that counts from the handler reaches those calls. The threads they forked end with the error, so the handler reads and writes the variables of the thread that made the protected call. A function returns the fault that a call gave it. One that goes on instead finds its slots and the running calls as they were before the call, except that a `VmAbort` ends the story all the same. `NativeContext::index` reads a value as a script that indexes it does, with the metatables it leads through, and an error of the reading itself reads alone, as Luau's does inside one of its own functions. So does the error of a `__tostring` that is no function, where `tostring`, `print` or `string.format` asks for a value's text. A function registered with `Builtin::taking(n)` is given at most the first `n` arguments of a call. The fixed form of the `Native` instruction is written for such a function: its code brings the values on the stack to `n` itself, and the instruction keeps the number of arguments the script wrote, so the VM gives the function the arguments that were written and none of the values the code pushed to fill the rest.

A library function can also work for long by itself, as a search with a pattern that goes back over what it matched does. `NativeContext::meter` lends the function the story's strings and a `Meter` at once, and each step the function counts with the meter stands for one more instruction: it is part of the run's `steps`, it is taken from what one instruction may use under `callback_steps`, and the host hears of it through `progress`. A function that has no step left ends the story with an error that no protected call catches, as a callback that never returns does. The string library counts a step for each byte that a search looks at and tells the meter of 1,024 at a time, so a call that looks at fewer costs nothing beside the call itself, and a run's `steps` are its instructions wherever no search goes on for longer.

Every string has one metatable, a read-only table whose `__index` is the library's table of `string`, which `getmetatable("")` gives, as in Luau. It is made with the library's other tables when a script first asks for one of them. A script cannot change it, so a read of a string's member goes to the library's function without it.

A method call is written as the method's lookup, an `Index` of the receiver by the method's name, and the `CallMethod` that stands right after it. The VM takes the `Index` before a `CallMethod` for that lookup, and resolves the call as Luau does. A table is asked for the method, by its own entry and then through its `__index`, and its `__namecall` is never asked. A receiver that is no table and has a `__namecall` is answered by it: the lookup reads nothing, so a `__index` beside the `__namecall` does not run, and the `CallMethod` calls the `__namecall` with the receiver and the call's arguments. Any other receiver is indexed as any `Index` indexes it. Every other `Index` reads its base as Luau reads an entry, so a userdata with no `__index` raises `attempt to index userdata with 'x'` whether or not it has a `__namecall`.

A method call whose name is that of a built-in method, as `t:gsub(...)` or `t:insert(1)`, is written as a `Native` of `__method_` and the method's name, with the receiver as its first argument, and is resolved the same way. A table is asked for what it holds under the method's name, by its own entry and then through its `__index`, and a function it gives is called in the built-in method's place. The library's method answers for a table that holds nothing under the name. A userdata is answered by its `__namecall` where it has one, and otherwise by what its `__index` gives. A userdata that gives nothing raises Luau's error: the one for indexing it where it has no `__index`, and `attempt to call missing method 'gsub' of userdata` where its `__index` gives nil. The library's method answers for any other receiver. A method of the string library answers for a string alone. It raises Luau's error for any other receiver: `attempt to call missing method 'upper' of table` for a table that holds nothing under the name, and `attempt to index number with 'upper'` for a value that has no members. The methods that Sparkdown adds, which are those of a table and `at`, `padstart` and `padend` of a string, are in `crates/spark-stdlib/src/methods.rs`. Four of a table's have the name of a string's, `find`, `len`, `reverse` and `sub`, and the receiver says which of the two answers. An error of a method that Luau has counts the receiver as its first argument, as Luau does, and one of a method that Sparkdown adds counts from the argument after it.

### Flow

A story stands at an instruction of a statement of a body, and a frame of its call stack is inside every block on the way from that body up to its flow. `crates/spark-vm/src/vm/frame.rs` states what a frame holds, `land.rs` how a frame's blocks and scopes follow from its position, and `divert.rs`, `thread.rs`, `start.rs` and `count.rs` what each way of moving the story does. All of it is the TypeScript VM's behaviour (`packages/sparkdown/src/ts-vm/ProgramStory.ts`), and the area `story-flow` of the corpus records it beside the older cases.

A frame has its own scope, a scope for the scene it stands in and one for the branch, and then those of the blocks around it. A jump makes the newest frame's blocks and scopes those of the place it goes to. The scopes that stand around both places stay open with their locals. A scene or a branch that is gone to by its name begins its own scope anew, and a branch of the scene the story is in keeps the scene's. A tunnel pushes a frame, and one into the scene the story is in gives that frame a reference to each of the scene's locals, so both frames read and write the same variables. The compiler does not know the parameters of a flow that a divert reaches through a variable, so the VM puts nil beneath the arguments such a divert writes for each one missing.

A thread is a copy of the whole call stack, and the thread it was forked from waits with its own until the fork ends. A local that a closure captured is a variable of its own in each thread as well: the fork gets a cell of its own for it, and the waiting thread's cell refers to that one for as long as the fork holds the local, so the closure reads the variable of whichever thread runs. What the waiting thread's variable held is put back when the fork ends or leaves the local's scope, and when the story stops, so a closure that outlives its flow keeps the variable of the thread that made it. A fork raises `stack overflow` when the call stacks of the threads that wait and its own copy would hold more frames or scopes together than one call stack can. The thread that runs has one call stack's limits to itself beside them.

A flow ends at a `Done`, or where its content runs out. That is the end of a forked thread alone, of the wait where the VM waits for the flow, and otherwise the story stops there: at a menu where a choice was raised, and at its end where none was. Its call stack then stays as it was, so that `standing` and `stack` show the tunnels it stopped inside. An `End` ends the story from any depth and leaves one frame.

`Vm::call` calls a scene as well as a function. The scene's threads and tunnels run to their end as part of the call. A scene returns where its flow ends, at a tunnel's return with no tunnel of the call open, at the return of a function that a divert went to, whose value the call then returns, or at an `End`, which ends the call and not the story. Whichever of its threads that happens in, the others end with it, except where the flow of a thread merely runs out.

A visit is counted by the symbol's count id. A function counts one when a function of the script, the story or a library function calls it, except when it calls itself. A metamethod counts one in a run and none while a call from outside runs, and the function called from outside counts none. A story that `Vm::new` or `Vm::reset` made has begun no turn and visited nothing but what its declarations called, and its first run counts the scene it begins in. `Vm::start` begins a turn and counts what it enters at once.

`Vm::start` takes no preset, which comes in I-3049.

### Choices

The module documentation of `crates/spark-vm/src/vm/choice.rs` states what a raised choice holds. A `Choice` raises one with the texts and the tags that the code before it captured, and the story keeps each until one is taken, whichever thread raised it. An `EndTag` in a capture pushes the tag as a value of its own kind, `Value::Tag`, beneath the text, and the `Choice` takes the tags beneath each text it pops. A `Done` with its hold ends the flow only where the statement it stands in raised one of the choices that wait.

Where the story's own flow ends and choices wait, the story shows them as a menu: `Vm::run` returns `Stop::Choices`, and returns the same menu again until `Vm::choose` takes a choice of it. `Menu::choices` leaves out the fallbacks, and a choice's index is its place in that list. Where nothing but fallbacks waits there is no menu, and the story goes on with the first of them in the same run and the same turn. `Vm::choose` begins a turn. A choice taken from a menu counts the scene and the branch it goes on in where the story was in another when it stopped, and a fallback counts none.

A choice holds a copy of the call stack of the thread that raised it, as a fork does, with what each captured local held. Taking it puts the copy in the place of the story's own and gives those locals their values back, so the choice's body, and a closure made before the choice was raised, read the variables as they were then. A captured local of a choice that a fork raised lives in the cell of the oldest thread that has it, and a closure that the fork made before the choice reaches it through one reference; one that the fork made after it keeps the fork's own variable. Closures that share a variable go on sharing it once its scope has closed, where the TypeScript VM parts one made before the fork from one made in it (I-4971). The choices that wait hold as many frames and scopes together as one call stack can, and one more raises `stack overflow`.

The choices raised in a call that the VM waits for, as it waits for a function that a library function calls, end with the call, and those of a declaration end with the declaration. A call from outside the VM leaves the menu that shows as it is. A scene it calls raises choices of its own, which are never shown: a fallback among them is taken where the flow that ended stands in a tunnel the scene entered, and not where it is the scene's own. A call that raises an error stops the story, and its menu goes with it.

### Alternators

An alternator is code like any other: it counts a visit of its own symbol, takes that count for its place among its arms, and tests the arms in turn. `VisitIndex` gives the count before the visit. `ShuffleIndex` gives the arm that a shuffle has at a place: each round of a shuffle deals its arms out in an order of its own, which follows from the alternator's name, the round and the story's seed. The round begins the step of the story's generator from a number that is scattered twice: the sum of the name's UTF-16 units and the seed is scattered, the round is added, and the result is scattered again. Scattering takes the low 32 bits of a number and mixes them as the last step of MurmurHash3 does (`scatter` in `crates/spark-vm/src/vm/random.rs`), so rounds that are one apart begin far from each other, and a round's order says nothing about the next one's: a shuffle of two arms repeats the order before about every other round. The round takes one step for each arm dealt and leaves the generator itself as it was, so a shuffle changes no other draw. The code the compiler writes asks a shuffle that goes round for the place as it was counted, and one that is played once or stops for a place no later than its last. An operation counts one draw for each arm a shuffle gives. A round that would begin at the state 0 begins as [Behaviour](#behaviour) says a seed does.

`Vm::reset` takes the seed of the story it makes, a whole number of 64 bits, and `Vm::new`, `Vm::sibling` and a reset with no seed take one from the host's time. The surface's seed is a whole number as well. A host whose numbers need not be whole gives the VM the greatest whole number that is not above the one it was given: the wasm layer does that, so a reset with 5.9 is one with 5, and one with -5.1 is one with -6, as in the TypeScript VM.

### Snapshots and the beat history

The module documentation of `crates/spark-vm/src/vm/capture.rs` states what a snapshot holds and what it leaves out, and that of `crates/spark-vm/src/snapshot/store.rs` and `history.rs` how long one is kept and what the beat history records. Which points become records, and which record is newest after a restore, a load or a write between two beats, is the TypeScript VM's behaviour (`packages/sparkdown/src/ts-vm/ProgramStory.ts`).

A snapshot copies where the story stands whole, since that is small at the end of a line, and holds the rest by key: the visits by count id, the globals by slot, the tables by the version each had and the captured variables by the value each had. A keyframe names all of them. A delta names those that were made or written since the snapshot before it and is read over that one, so taking it costs what changed. A chain has at most 64 deltas over its keyframe. Naming a table's version copies nothing: a table is copied once, when it is next written.

Going back puts every table and every captured variable that there was when the snapshot was taken, and that the heap still holds, back to what it held then. That is so whether or not the story reached it, so a table that only a caller holds goes back too, and it is so whichever way the story came to where it stands. A snapshot can promise it because of what each one names: a keyframe every table and cell in the heap, and a delta everything on the dirty list, which holds each table and cell that the snapshot beneath it does not know. Going back therefore lists again what the snapshot does not know, and leaves it as it is. Where the snapshot the story is over and the one it goes back to share a keyframe, only what the snapshots between them name and what was written since can differ, and only that is looked at, so going back costs what changed on the way. Otherwise everything is looked at, and the answer is the same one.

A snapshot is let go once its caller has released it and no record, no beat the story is inside and no other snapshot needs it. Its id names nothing from then on, also where the id came from `history` and the record has since been dropped, where the TypeScript VM finds such a snapshot until JavaScript collects it. Where the story is over a snapshot that is let go, it is over the one beneath that from then on, with what the one that is gone held on its dirty lists again. So a search that takes a delta, releases it and goes back pays for what changed, and never for the whole state.

A host's field is in every version of its table, so no way back undoes it.

### Program updates

`Vm::set_program` in `crates/spark-vm/src/vm/update.rs` takes a packed update. It applies, checks and links the program the update makes before anything of the VM changes, so an update of another program and one that names a library function the VM does not have are declined, and the story goes on in the program it had. One that is taken leaves the story at its beginning, with the snapshots and the beat history kept.

The declared globals carry over where nothing a declaration can run is another: the declarations and their order, the names of the constants, and the code inside every function, since a declaration may call any of them. The declarations run again all the same where one of them raised a warning, which an author has to hear again, and where the story wrote to a table that a constant holds, which has to be what the program says. What a story defined while it ran is in the tables of its globals, so it is carried over or made again with them. A program whose tables the compiler gave out anew always runs its declarations.

Within one generation the tables only grow, so an id, an index and a slot of `Linked` mean the same in each version, and the story takes up what is new at their ends. A story has slots of its own for its globals, which `Globals::linked` finds from the slot that `Linked` gives, since a script can make a global that a later version of the program names. Another generation gives every symbol another id. The heap, the versions of the tables that snapshots hold and the frames they hold are then gone through once and every symbol in them is given the id it has now. A symbol the program dropped goes on as one that names nothing and keeps its label, so text and errors still name it, until a version has a symbol of its name again, which it then is. The next snapshot after such a version is taken up is a keyframe.

A snapshot keeps the program it was captured in, and is taken to the one that plays when the story goes back to it. So an edit that leaves a snapshot without a place takes nothing from it, and it has its place again once a later edit gives the lines back. Its deltas can span versions whose tables only grew. `load_snapshot` refuses a snapshot of another version.

Going back in another version finds a place for every position before anything moves, so a story goes back whole or stays where it is. A position whose statement the program still holds stays in it. The compiler writes any statement that an edit touched as a new chunk, and a position in such a statement is found by where it is in the source, as section 8 of `docs/engine/binary-program.md` specifies for a save: `placement` states the form and the search, and `translate` what becomes of a frame whose place is found but whose code is another. `Placement::Exact` refuses every position that is not held as it was. The constants are what the program gives them, and a global that the snapshot knows nothing of has its first value and comes after those the snapshot holds. A function that captured such a global goes on reading and writing it.

A story that stood in a loop goes on in it where the loop runs by the variables the compiler gave it when it began, and after the loop where an edit made another kind of loop of it, whose variables the story never declared. The TypeScript VM goes on inside such a loop and raises an error at the next pass. Where an edit changes several blocks around the place at once, each is taken for the block it was by one rule, which decides both whether the story goes on in a loop and which variables each block has there: those that stand inside one another as they did by their source or their code, then those that changed places by the same, then for as many blocks around as before by how far out it is, and then by its order among those that are left, for a loop only where as many loops are around as before. Where one condition around the place is taken away and the one beside it edited, nothing says which is left, and a local of it can read as nil until the story enters the block again. A loop that was none of the earlier ones by this has no variables, and the story goes on after it. A frame keeps the variables of each scene, branch and block that is still around its place, and a block that an edit wrote around the place opens a scope of its own there, where the TypeScript VM closes one of the frame's own at the block's end.

What a statement had begun on the line goes with it where the story goes on after that statement: a capture, a tag or a directive that it would have ended is dropped with its text, also where the statement is further down the call stack. A choice is offered in the new version where the code it goes on at is there.

Of what a caller asked for, the verdicts stay: each names the instruction it decides, which is that one in the next version or none, so one for a statement that an edit changed waits for good. Write tracking stops, and with it go the lists of the globals and the visits that were written, whose slots and ids may be others now. Tracking changes goes on, with a changed set that is empty once the declarations have run. What the keyframes came to in a digest is forgotten and found again when it is next asked for. A digest says which of the versions the VM played its snapshot was captured in, so snapshots of two versions never have the same one.

### Saves

The module documentation of `crates/spark-vm/src/vm/saving.rs` states what a save holds of a story and how one is loaded, and [What the Rust VM writes](binary-program.md#what-the-rust-vm-writes) gives the text. A story is saved from its snapshots, without going back to any that was captured in the program it plays. The story goes back to a beat of an earlier version, is captured there as the program of now has it, and comes back to where it stood, so every beat of a save stands in one program. The save begins after the newest beat that the program has no place for. Either way, writing a save leaves the story where it stands, whatever it is doing.

A load reads the save twice: once into a heap of its own, which says whether every part of the save can be read and is all that `check_save` does, and once into the story, where each beat of the save is captured in turn and becomes a record of the history. A beat that the program has no place for becomes none, and what it says is read all the same, since a later beat says what changed alone. So is what a frame or a choice says that the program has dropped. A load that fails at any point leaves the story as it stood. The numbers a save's text asks for bound nothing by themselves: the sizes of tables that the text does not fill are limited together, a value that holds others is read no deeper than a story holds one, and an object is made once, however often the text names it. What has to be gone through again for each name, as the variables of a function or the keys of a table that a loop walks, counts against a number that grows with the text. So the time and the memory that a text takes grow with its length, and a text that asks for more memory than there is gives an error.

### Save values

`Vm::save_values`, `Vm::apply_save_values` and a start with a `StartPreset` name a value by the key that `docs/engine/vm-surface.md` gives, and `crates/spark-vm/src/vm/save_values.rs` and its modules hold what each key means:

- The stores and their fields are listed once, when the declarations have run, from what they left. So a store's keys stay what they are when a script gives it another table, and when an update carries the declarations. The fields of a definition and an instance are the ones a save holds of them. A field's key is written from the kind its key has, so `store:bag[23]` and `store:bag["23"]` are two fields. A byte of a key that is no part of UTF-8 is written by its number, as `"\255"`.
- The counts are listed from the program alone, the first time a caller asks for one in it.
- A `form:` key is the saved form of its count's symbol, in the text that the TypeScript VM writes, and is placed in the program of now as a snapshot's positions are: by the source around it.

A change is made as the script could have made it, and a frozen table takes it, since a person who edits a save changes what the script made and not what it may do. Afterwards the story stands at the beat it stood at, at no snapshot and after no choice, so a save that is written next holds the change.

`Vm::load_save_values` reads each beat of the save as a load does, but for where the story stood: of that it takes the state of the random generator and the locals of the frames. The story is then stopped with no beat in its history, and the frames are kept beside it until it is placed or given another state.

`Initial` in `crates/spark-vm/src/vm/declare.rs` holds the seed that the declarations ran under and whether they used the generator, which is what `Vm::reseed` and a preset go by.

What a program's declarations made keeps its identity over a load, as the TypeScript VM's tables do: a definition's fields that it does not store hold what they held in the story that loads the save. `Anchors` in `crates/spark-vm/src/save/anchors.rs` says where each of those objects stands, by its path from a global, and every snapshot keeps the one of its time. A story that went back to a snapshot of an earlier version has the snapshot's objects, and those of the version it plays for the constants and for the globals that the snapshot knows nothing of.

A value can name a function that no longer exists, which an update removed or which a save names and the program does not have. A save writes it by its name, or by its label where it has no name, and a load gives the value both again, so a later version that has the name gives the value its function.

A load puts the story somewhere else and assigns nothing, so what a caller is told was written, in the write summary and in the changed set, is what was written before it. A choice that the load takes again is reached by running the story, and what the story writes on the way is its own. The fields the host wrote in a table of the program's stay in it. The text gives the globals in the order in which they were first assigned, and a loaded story keeps that order. The verdicts that wait stay as they are over a load. Where the load takes the choice of a menu again, the run to that menu takes the verdicts on the conditions it meets, as any run does, and a verdict on the menu goes on waiting.

#### Placing a save

The program that loads a save can be a later version of the one that wrote it. Section 8 of `docs/engine/binary-program.md` gives the seven steps by which each beat finds its place, and the code of each names its step: the first four and the half of the fifth that finds a position are `Placer` in `crates/spark-vm/src/vm/placement/find.rs`, the half that says what becomes of a frame is `steps` in `crates/spark-vm/src/vm/translate/stack.rs`, and the sixth and the seventh are `newest_placed` and `refusal` in `crates/spark-vm/src/save/read.rs`. A snapshot that is gone back to in another version of the program is taken there by the same code, so a story stands where a load would put it, except that a position whose statement the program still holds stays in it. `crates/spark-vm/src/vm/placement/rename.rs` finds the flows that were renamed. Every beat is placed once with the names of the save and, where a flow was renamed, once more with those of now, since a frame that names a function of the renamed flow has no place by its old name.

The Rust VM does five things with a place that the TypeScript VM does not:

- Where a body reads as its listing says, every statement of it stands where it stood. So a story in a body of more than 512 statements that repeats itself is placed at its own statement, where lining the window up with the body could take one like it.
- A frame keeps the variables of each block that is still around its place, as [Program updates](#program-updates) says, by the names of the variables that the save gives each scope and the number of scopes that it gives each block.
- A frame that stands between two passes of a loop goes on after the loop where that is of another kind now, and where the frame has not got the variables the loop runs by.
- What a statement had begun on the line goes with it where the story goes on after that statement. A save does not say what its statements had begun. Of what is begun on the line, each part is of a frame that was writing there, by where the save says that each function began to write, and what none of the statements had begun that the story is still in was begun by one that it left.
- The sources of a save are held to those of the program a limited number of times, so a made-up save takes no longer than a large one. A save that would take more has no place.

A warning says each statement that a frame was placed after, each frame and each choice that was dropped and each flow that begins again, in the words of the TypeScript VM.

`Vm::saved_instruction` and the four operations beside it name one place of the program for a caller (`crates/spark-vm/src/save/positions.rs`). Either VM places what the other wrote.

`to_save` returns the text alone. The `watched` list of `docs/engine/vm-surface.md` is empty until I-3050 brings watches.

### Tracked calls and the changed set

The module documentation of `crates/spark-vm/src/reactive.rs` states what the VM keeps for a caller that shows values, and that of `crates/spark-vm/src/vm/track.rs` where it notes a read and a write. What counts as either is in `docs/engine/vm-surface.md`, and these are the points it leaves to the VM:

- A read is noted where the VM looks something up, and not worked out from the code. So a name notes the global of that name wherever it resolves to no local, a name that the library holds among them, and an index notes each table on its way with each metatable that led there.
- A variable that a closure or a reference reaches through a cell is noted by its cell. The names of the globals the cell belongs to are looked up once, when the call ends or the changed set is taken, so a read and a write cost the same however many globals the story has. A global that is bound to another is in the changed set when either is assigned, and a read through a reference to one lists both, since a declaration can bind it anew. Where a thread ends or a choice is taken, the VM gives a captured variable back what it held before, which is no write of the story's: the write summary leaves it out, and the changed set lists each global that is bound to the variable, since it reads another value from then on.
- What a block of a definition holds depends on the tables it reads from. A read of a block notes the block, the definition or block that holds it, every table that these inherit from and the metatables that say so.
- A string key of the table of globals notes the global and not the table. The table itself is noted by a walk, by a key that is no string, by a name that has no slot, by whatever asks for its metatable, and by a metatable that a script gave it. A script that gives it a metatable changes what every name without a value reads, so each such name that has a slot is then in the changed set, and a name that is given a slot by a write through the table puts the table there too, since a walk would come to it.
- The tables the library is read as never change, so they are not listed.
- A table that a call read stays alive until the call has ended, so the list does not depend on when the heap collected. A call may read 1,000,000 tables and as many globals. One more ends it with an error that no protected call catches, because a list that left some out would let a result go out of date unnoticed.
- An error of a trapped call is its answer whatever kind of error it is, those that no protected call catches among them, and the story goes on. The beat and the snapshot the story stands at are the ones it stood at, as after a call that returned.
- `reset` empties the changed set once the declarations have run, and tracking stays on. What the tracker keeps is no part of a snapshot, since it says what happened to the story and not what the story holds. The same goes for the stamp that says which library call made a table and for the count of those calls, so none of them reaches a digest. A global written through a cell is looked up before a restore puts back what the globals held, because it may have had no cell then.

`Vm::text_tracked` runs a `__tostring` as a call from outside does, so neither it nor a metamethod it triggers counts a visit.

`Vm::set_global` and `Vm::set_entry` write as the script could have. A table a caller names by an id is read and written as the script would: the table of globals lists and takes the globals, and a block lists what it reads from its definition.

### Search and write tracking

A caller gives a story verdicts with `Vm::set_decisions` and `Vm::extend_decisions`, and `crates/spark-vm/src/search.rs` holds those that wait, each under its decision site. A verdict decides a condition before its value is read, so it decides one whose value no jump can test. A story's own condition is a decision wherever it is evaluated, in a function, in a callback, in a call from outside and in a declaration. A condition of a Luau expression is one outside a function and outside the declarations alone, as `docs/engine/vm-surface.md` gives it. The verdicts are the caller's: no snapshot holds them, and a reset keeps them and lets the declarations take their own.

A run that pauses at decisions or stays within a scene takes the instrumented loop, which asks `Story::halt_before` before each instruction. What that asks costs the same however large the story is, except that the call stack is looked through where the story stands in another scene than the run's, and then once for each body or depth the story moves to. A run that begins between two lines begins the next line first, so a whole line that the line before kept for it is its stop before the edge of the scene is.

A run under `Beats::Pass` goes on past each line. It drops what the line shows without copying it, and records the beat history as runs that stop at each line do. A menu's text is copied, since the run stops there.

`Vm::snapshot_digest` hashes what a snapshot's own roots reach. `crates/spark-vm/src/heap/digest.rs` states how: each global is a root, and so is where the story stood, an object belongs to the first root that reaches it, and it is named by that root and its place among the root's objects. A table that a global holds itself belongs to that global, wherever else it is reached. So a story that comes to one state by two ways has one digest, whichever ids its objects have, however its snapshots were taken and whatever else they name. Two states whose objects are shared otherwise have two. What a script can ask the story for and be given the same object each time, which is each table of the library, the table of globals with the metatable it begins with, and a story text the program holds, is told from a copy that holds the same. A global or a local that a function captured, and whose cell nothing else refers to any longer, is as one that was never captured. The digest leaves out the fields the host wrote. It holds what a script can tell of a table beyond its entries as well: the order of its keys, a cleared key that keeps its place, the border the table keeps, how much room it has left, and what is noted of the table for the story's definitions. So a digest that was taken before the host wrote a field into a table with room to spare can differ from one taken after.

What each root of a keyframe came to is kept for as long as the keyframe is, and the digest of a delta over it hashes again only the globals that hold something else and those whose names for objects changed with them. A global that holds an instance refers to the global that holds its kind, so a change to the instance hashes nothing that the kind holds. A story whose script gives the table of globals a metatable after its keyframe is hashed whole for each digest. In a release build with 100, 1,000 and 5,000 globals that each hold a table, the digest of a delta that changed one of them took 2, 2 and 4 microseconds, and that of the keyframe, which reads everything once, 0.2, 1 and 8 milliseconds.

`Vm::track_writes` has the heap, the globals and the counts list what the story writes, and `Vm::take_write_summary` gives the lists. The cell of a global that a closure captured is the global's own, so a write through the closure is one of the global and no captured variable's. The VM moves captured variables between cells itself, where a thread forks or ends, where a choice is taken and where the story goes back to a snapshot, and none of that is a write. A table in which a walk keeps its place is no table of the story's, and is not listed. Going back leaves the summary as it was: what was written before it stays listed, and the generator's state that it puts back is no change. A reset stops the tracking.

### Output

The module documentation of `crates/spark-vm/src/vm/output.rs` states what a line keeps. A line is a list of pieces, one for each thing an instruction or a library function writes: text, story text, a display table, a tag, and the edges of a printed value, of a directive's text, of a tag and of a capture. The pieces name what they hold by ids of the heap, so writing a string of the program copies nothing, and they are read into parts once, when the line or the capture ends. The rules of a line end, of the text a function writes and of a capture are the TypeScript VM's (`packages/sparkdown/src/ts-vm/ProgramStoryState.ts`), since each of them is visible in a line that a player reads.

A line end that waits, as section 6 of `docs/engine/binary-program.md` describes it, is settled by running on. Where output that shows ends the wait, the line ends where the wait began, and that output is kept for the next line: the run that begins the next line has it already, and executes no instruction where it is a whole line. The addresses of the instructions that run during a wait are held whether or not the run asks for them, because a later run may, and they go to the beat that the wait turns out to belong to.

What a function writes that the VM waits for, as a metamethod, a `__call` or a function that a library function calls back, is dropped, and so is what a call from outside the VM writes. A library function that another library function calls, as `pcall(display, line)` does, writes to the line itself.

`Out` writes a value as Luau's `tostring` reads it. A table or a userdata without a `__tostring` is written by a number that the story gives it the first time it is written, from 1, and each such writing counts among the operation's `ambient_reads`. A function is written by the name it is shown by, in which a part that the compiler made up is `<anonymous>`, or the name of the field for a function written as one, where Luau writes an address: the corpus holds the name for a line and for `tostring` alike, and a name is no ambient read. A call that returned no value writes nothing, and one that returned its own empty `...` writes `nil`, as in the TypeScript VM.

`display` in `crates/spark-stdlib/src/story.rs` takes the display table that the compiler writes for a line. A frozen table that `display` has something to write to, because it has `parts` to join or `continues` a line that does not let it, is shown as a copy and stays as the script froze it, where the TypeScript VM writes to it. A block of a definition is shown as a copy with the fields it reads from the definition. `display` with an argument that is no table shows a line of the text of its arguments with a space between them, or adds that text to what is being captured, as the text of a string is that calls a function in its middle. An `EndTag` inside a capture gives a choice its tag, as [Choices](#choices) says.

`print` reaches the host's `log` with the text of its values and a tab between them, as Luau prints them, with the instruction that is executing and with the warnings the operation has raised since its last printed line. `warn` raises a warning of the text of its values with a space between them, as the TypeScript VM does; Luau has no `warn`. What the script prints is a line of the host's and no part of the story's, so it reaches the host as it is printed, inside a function whose output is dropped as well. A printed byte that is no part of UTF-8 reaches the host as U+FFFD, as it does in a diagnostic's message.

`VmOptions` holds `process_escapes` and `collapse_whitespace`, which say how a beat reads its line, `rewind_beats`, which says how many records the beat history keeps, and `save_history`, which says how many of them a save holds. They are the VM's for as long as it lives, and a sibling takes its own.

### Errors

A runtime error is worded as Luau words it: `Raised` in `crates/spark-vm/src/error.rs` has a variant for each. An error names the instruction that was executing when it was raised, which is the innermost one while a callback runs, and names none where none was executing, as when a call from outside cannot begin its function. The diagnostic of a declaration also names the declaration's own instruction and how many of the declaration's globals had been declared.

A script that catches a message reads it after the script and the line it was raised at, as in `main:12: attempt to index nil with 'x'`: the line of the instruction that raised it, or of the instruction that called the library function that did. A message that a library function raised while another library function was calling it has no such line and reads alone, and so does the message of a call that a library function made and that could not begin, and that of an operation a library function made on the story that failed by itself: a write to a frozen table, a key no table takes, a table too large, a step of `next` from an unknown key and a comparison `<` does not make. Luau raises those from its own code, with no line of the script running. `__adjust_iter`, which a `for` loop begins with, stands for the code of the loop here, so an error of a table's `__iter` names the loop's line. So `pcall(error, "no")` gives `no` and `pcall(5)` gives `attempt to call a number value`, as in Luau. `error` raises its message the same way, with the place of the call that its level counts to, which is 1 where the script gives none. At level 0 and below it raises a string or a number as it is, so `error(5, 0)` raises the number. Any other value that is raised is caught as it is.

A warning is a `Diagnostic` of the other severity, which a library function raises with `NativeContext::warn` at the instruction that is executing. It ends nothing. The operation returns its warnings in the order they were raised, before the error that ended it, and the declarations' warnings come before all of their errors.

### Declarations

Making a VM runs the program's declarations, each to its end in a frame of its own, and a program compiled from a Luau script runs none. A declaration and a call from outside take no limit, as `docs/engine/vm-surface.md` decides: the host hears a progress call once in every 1,024 instructions of every operation that runs the script, and a host that will not wait stops there.

### Definitions

The compiler writes a `define` as a table of the fields it states and a call of `__def` or `__defs`, an `override` as one of `__amend`, `new` as one of `__new`, and a field that names a definition as one of `__definition`. These functions stand in `crates/spark-stdlib/src/define.rs` and ask the VM for each through `NativeContext`, since what a definition is and what it inherits is the VM's to know. `crates/spark-vm/src/vm/define.rs` and its modules state how one is made, and `crates/spark-vm/src/heap/form.rs` how it reads.

A definition is a table with a metatable whose `__index` leads to the definition or the kind above it, so a script reads it as Luau reads any such table. What the table is beside that, a kind or a definition with its name, a block or a changed definition, is noted with the metatable as a `Role`, which no script can read or write: `getmetatable(item.axe)` gives a table that holds `__index` alone, and a definition that a script gives another metatable is none any longer. The notes are part of the table's version, so a snapshot that holds the table holds them too. The one other thing a story keeps of its definitions between two calls is which of them wait for the definition they inherit from, and a snapshot copies that list whole. What a definition does, down to which table keeps its identity when a later `define` writes it anew, is the TypeScript VM's behaviour (`packages/sparkdown/src/ts-vm/StdLib.ts`), and the corpus records it.

| | What it reads as |
| --- | --- |
| A block | The fields it states, and then those of the same field of what its holder inherits from. `pairs`, `next`, `#`, `rawget` and the functions of `table` go through all of them, down to the definition it reads from. `getmetatable` gives nil for it |
| A changed definition | The fields that a property changes of the definition it holds, and then that definition's |
| `$type` and `$name` of a definition, a block of one or a changed one | The names of its kind and its own |
| A property that an `override` clears with nil | Nil, and not what the definition inherits there, where the property holds a definition |

While the declarations run, a definition that is only named is a table that the definition takes for its own once its `define` runs, and a table that was made from a definition is made again when a later declaration writes that. What a table nested more than 64 deep in a definition holds is taken as it is, so that the depth of what a script nests is never the depth of a call stack.

`Vm::defines` gives the definitions as `docs/engine/vm-surface.md` specifies, and `Vm::define_of` and `Vm::define_of_table` name that of a table, which a path leads to or an id names. The wasm layer carries the last two. `Vm::defines` is carried by I-3053, and the C ABI carries them all in I-3054.

A key of a table constructor whose code failed in a declaration makes no entry, as a value whose code failed gives nil, so the error is told once and the other fields of the definition stand.

### Running calls

`debug.info` and `debug.traceback` read the calls that are running as `error` counts them. `debug.info` gives what Luau's does for a function: the script's name without its folders and its extension, the line, the name the script gave the function, the function itself, and its parameters. The story's own flow is a call as well, with the name of the scene or the branch it is in, and gives nil for the function. `debug.traceback` gives one line for each call of the script, the newest first, as Luau writes it, and a line of the same form with the word `scene` for the flow (I-4547):

```
main:3 function inner
main:8 scene start
```

A function that the script gave no name has its place alone. The TypeScript VM's layout differs, and the cases that hold one are on its exemption list.

## Boundary layer

The boundary is two thin crates over the core: flat functions, 53-bit-safe generational integer ids and compact binary buffers.

### Rules

- The core does not know the boundary exists and has no `serde` dependency.
- Structured options and results (`RunOptions`, `RunResult`, `Called`, `TrackedCall`, `Define`s, `SaveValues`, failures) cross as one compact binary buffer per call (in the style of `packedProgramCodec.ts`), while scalar-only hot calls (`choose`, `capture`, `capture_beat`, `can_restore`, `release_snapshot`, `snapshot_digest`, `hold_ref`, `release_ref`, `end`) cross directly as scalars with zero buffer encoding.
- In wasm, every fallible operation returns `{ ok: true, ... }` or `{ ok: false, failure }` matching `packages/sparkdown/src/vm`, never throwing a JS exception except when a `Host` callback re-entrantly calls the same `Vm` while a script is running, and except for what a `Host` callback itself throws, which the call throws once it has returned.
- In C (`spark-vm-ffi`), every call returns `SparkStatus`. A returned byte slice belongs to the `SparkVm` (or to a caller-provided `SparkErrorBuffer` for `spark_vm_new`, where no `SparkVm` exists yet on failure, and an initial `out_declared: *mut SparkBytes` on success) and is valid until the next call on that handle.
- Strings are UTF-8 (or length-prefixed bytes where noted) with an explicit length, never NUL-terminated.
- No panic crosses. Each entry point guards against re-entrancy, catches unwinding where `std` unwinding is enabled and returns `SparkStatus::Panic` / an internal error; console builds use `panic = "abort"`, backed by the core's static ban on panics and unchecked indexing.
- The C ABI exposes every operation a shipped Unity or Godot player and reactive Sparkle UI use: construction (`spark_vm_new`, `spark_vm_sibling`, `spark_vm_free`, `spark_vm_last_error`, `spark_vm_set_program`), running (`reset`, `start`, `run`, `choose`, `end`, `standing`, `stack`, `has_function`, `call`), values (`global`, `set_global`, `set_host_field`, `defines`, `define_of`, `entries`, `set_entry`, `hold_ref`, `release_ref`), snapshots (`capture`, `capture_beat`, `can_restore`, `restore`, `load_snapshot`, `release_snapshot`, `snapshot_needs`, `snapshots_size`, `history`), saves (`to_save`, `to_save_at`, `can_save_at`, `parse_save`, `check_save`, `load_save`) and reactive (`track_changes`, `call_tracked`, `take_changes`, `restore_changes`), with `SparkHost` carrying all 6 callbacks (`log`, `unix_time`, `clock`, `local_offset`, `toggle_console`, `progress`).

### The wire form

`spark-wire` writes each result as one buffer, in the form that the module documentation of `crates/spark-wire/src/result.rs` lists field by field. `packages/sparkdown/src/rust-vm/wire.ts` reads that form for the wasm layer, and a C caller reads it for itself. The options and the arguments of a call cross the other way as one buffer each, in the form that `crates/spark-wire/src/input.rs` lists and `wire.ts` writes, and a buffer that is not in that form is refused before the call does anything. The cases each side plays hold the two to each other: a field written in another order or width fails the case. The tests of `result.rs` write out the bytes of each result, and `packages/sparkdown/test/rust-vm/wire.test.ts` reads those same bytes, so the writer and the reader are also held to one set of examples where no case reaches yet, such as a diagnostic or a condition.

### The wasm layer

`spark-vm-wasm` exports `createVm(program, options, host)` and the class of the VM it makes, through `wasm-bindgen`. Each call answers with one wire buffer, and a refused program or update is the answer `{ ok: false, failure }`. Making a VM runs the program's declarations, so `createVm` calls the host as a run does. `rustVmOver` in `packages/sparkdown/src/rust-vm/RustVm.ts` decodes each answer into the types of `packages/sparkdown/src/vm`. `choose` answers with a number alone: -1 where it took the choice, and otherwise how many choices the menu has, which is 0 only where the story shows none.

The host is a JavaScript object. The layer calls it through an imported type whose methods are declared in a `#[wasm_bindgen] unsafe extern "C"` block, the form of an `extern` block that edition 2024 requires. A printed line reaches the object's `log` with its place as a number or `null` and the warnings before it as a list of diagnostics in the wire form, which `wireHostOver` in `RustVm.ts` decodes for a host of the surface.

No exception unwinds a frame of the VM, because a wasm frame that an exception passes through runs no destructor and never gives back what it holds. Each method of the host is imported with `catch`, so a host function that throws returns what it threw to Rust: the layer keeps it, answers the VM with a zero or with nothing, calls the host no more during that call, and throws it from the boundary once the VM's own call has returned. `createVm` does the same for a host function that throws while the declarations run: they run to their end, and it throws what the function threw and hands no VM over. A call that a host function makes on the VM that is calling it is the one call the surface says throws. The layer answers it from a guard of its own, a `RefCell` whose borrow it only ever tries, with the sentence the TypeScript VM throws, and through a returned error, which `wasm-bindgen` throws after the call has returned. The VM plays on after either. `wasm-bindgen` holds each exported struct in an `Rc`, so the module that exports them takes the exception to the lint that bans `Rc` and `RefCell`, with those two reasons.

A development build is two commands, the second with the `wasm-bindgen` tool of the version `Cargo.toml` pins the crate to:

```sh
cargo build -p spark-vm-wasm --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir <folder> target/wasm32-unknown-unknown/debug/spark_vm_wasm.wasm
```

`packages/sparkdown/test/rust-vm/wasmCase.test.ts` plays every case that the ratchet lists name through that build. It compiles the module with `WebAssembly.compile`, instantiates it, and replays each case with the TypeScript corpus runner. A case's records leave out what belongs to one build of the compiler, so for one case the file also holds each run's whole result, its count of steps included, and the host's progress calls to what the TypeScript VM gives for the same program, and it plays a host that calls the VM back and a host that throws on both VMs. It also makes a VM of a program it compiles, whose declarations run long enough for progress calls and raise an error: what they raised and what the host heard are held to the TypeScript VM's, and a host that throws there makes `createVm` throw. It runs when `SPARK_VM_WASM_DIR` names the folder, as the Rust workflow sets it, and is skipped where there is no build.

### The C ABI

`crates/spark-vm-ffi/include/spark_vm.h` declares what `spark-vm-ffi` exports. Each function is `#[unsafe(no_mangle)] pub unsafe extern "C"`, the form edition 2024 requires, and returns a `SparkStatus`. A result comes back as `SparkBytes`, a view of a wire buffer that the VM owns until the next call on it. A VM made here has the default `VmOptions`, and a run is given no option, until I-3054 completes the ABI. `spark_vm_new` has no VM to own a failure, so it copies the message into the caller's `SparkErrorBuffer`, cut to the buffer's capacity, and sets the message's whole length there. A call writes every place it is given for a result whatever it returns: a null VM, no bytes and a message length of 0 where it has none of these to give. A VM is busy while a call runs on it, and a call that a host function makes on a busy VM returns `SPARK_STATUS_BUSY` and touches nothing. That guard is for a call from inside a call: a caller may use a VM from any thread, and keeps two threads from calling one VM at once. After `SPARK_STATUS_PANIC` a VM is still safe to call and to free, and what its story holds is not defined. `SparkHost` holds the six host functions and the pointer each is called with, and a host with a function left null is refused. A line the script printed reaches the host's `log` as its text, a pointer to the address of the instruction that printed it, which is null where there is none, and the warnings raised since the line before it, as a list of diagnostics in the wire form. The text and the warnings are each a `SparkBytes`, and an empty line and no warning are each one of a null pointer and 0, as a result of no bytes is. A host function returns by returning: one that unwinds or jumps out of the VM's call, as a C++ exception or `longjmp` would, breaks the contract every call is made under.

`crates/spark-vm-ffi/c/play_case.c` plays a packed program through those functions. Of each result it reads what it shows: the text parts of a beat, and of a story's end how the story ended and each error it raised, which it prints to standard error. It is no reader of the whole wire form, and what it does not print, such as a part that is no text, a menu, a warning or a last beat at a story's end, it refuses with a sentence. It exits with 0 when the story ran out, and otherwise with 1 and a sentence on standard error that says why, as when no VM was made of the program, the program has no beginning, or an error ended the story.

The workflow compiles that program against the static library and plays three programs with it. The first is a corpus case: its output has to be the text the case expects, which `cargo run -p spark-corpus --example beat_text -- <area> <name>` prints for a case whose steps play its story from the beginning to the end, with nothing on standard error. The second is a story that an error ends: the first case with one table given more pairs than the stack holds, which `cargo run -p spark-corpus --example faulting_program -- <area> <name> <file>` writes. The third is a listed case whose program has no beginning. For each of those two the workflow requires an exit of 1, no text, and the program's sentences on standard error. The crate's own tests call the same functions under Miri.

## The corpus and the ratchet

`spark-corpus` plays the cases of `corpus/` as `corpus/README.md` specifies. It reads a case's steps and expected records from its area's file and its packed program and positions from `corpus/build/`, performs each step, and compares each record, where the numbers of a case marked `one-ulp` may stand one unit in the last place from the expected ones. Its host, `CorpusHost`, keeps each line the script prints, with its place, for the step's record. `cargo test -p spark-corpus` plays every case.

The crate also gives a player in another language what to be held to, and its two examples write each out. `Case::played_text` is the text a case's records expect of a player that plays the story from its beginning to its end and shows text alone, and it gives none for a case whose steps are no such play. `faulting` is a program changed so that an error ends its story, kept only when the change is what does it: no error ends the story of the program as it was, and one ends the story of the changed program.

`crates/spark-corpus/ratchet/<area>.txt` lists the cases of an area that the VM passes, one name on each line, in order. The test fails when a listed case fails, and when a case passes that no list names. So a change that makes a case pass adds the case's name in the same pull request. An area with no passing case has no list: the test also fails for a list that names no case, and for a file among the lists that is the list of no area.

The program reader reads every section of a packed program and of an update, and holds the whole program to the rules that the module documentation of `crates/spark-program/src/program.rs` lists, each beside the error it raises. It decodes every instruction of the format. An update decodes the chunks it holds and shares the others with the program it applies to, and the checks that relate one section to another then run over the whole of the result, so an updated program has passed what a program read whole has.

The VM does not run every instruction the reader decodes. `Vm::new` refuses a program that holds one it does not run, as `LinkError::Instruction`: a variable kept in a root slot. A case whose program holds what the VM does not run therefore fails at its first step, and no case passes because an instruction was skipped.

One more test of `spark-corpus` is the VM's. `tests/reckless.rs` gives the VM code that no compiler wrote: each program of the corpus with a bit changed, and programs that `proptest` packs from arbitrary instructions, with declarations, scenes, branches, labels, functions, blocks and library functions that call back. Each is refused when a VM is made of it, or is called, run and started at its flows and its instructions within limits, and none makes the VM panic; a declaration and a call from outside take no limit, so the tests' host gives up after a fixed number of progress calls. Each story then goes back to where each of its runs began and stands there as it stood.

`tests/going_back.rs` holds snapshots to every kind of state a story has. It plays one in three programs of the corpus in steps that stop inside lines and between them, takes a snapshot before each step, goes back to them out of order and takes the same steps again, and each has to do what it did the first time.

`tests/loading.rs` holds saves to the same. It plays the programs that `tests/loading.txt` names in such steps, writes a save of the snapshot before each, and loads each save into a story of its own, which has to stand where the saved one stood and to do in its next steps what that one did. It loads each save at the place it was written too, where the state has to have the digest that the snapshot has. It also loads a save of a whole history after each line into a fresh story, once as it is and once for each number of oldest beats that the program has no place for, and holds every beat to the digest it was saved with. `tests/saves.rs` has the cases that no program of the corpus has. The list holds programs whose states a save holds whole, so a case that is new to the corpus is not on it. What a save holds in neither VM is a field that a definition or an instance does not store, a constant's value and what a script does to a definition's metatable, so programs that change those are not on it either, nor those that hold equal story texts apart. `tests/hostile_saves.rs` cuts saves short, changes bits of them, loads them into the programs of other stories and gives the reader text that `proptest` makes up from the shapes of a save, its values in one test and its places in another. Each is refused with an error or loaded, and a story that was refused stands as it stood.

`packages/sparkdown/test/rust-vm/savesAcross.test.ts` holds the two VMs to each other through the wasm build. It plays each save case that the ratchet lists name with each VM loading what the other wrote, and holds every record to the case's. Then it loads each save that was written on the way, by either VM, into a new story of each, and holds the four stories to one another as they play on.

`packages/sparkdown/test/rust-vm/placementAcross.test.ts` beside it does that for a program that was edited since. It takes one in six hundred of the listed programs and edits the script of each in the ways that `scriptEdits.ts` names: a line written, taken away, written twice, moved, put in a block or taken out of one, a number, a word, a condition, a loop, a parameter or the name of a flow changed, and an option written, taken away or edited. A save that either VM writes after each line of the program is loaded into each edited one by both, which have to say the same of it, hold the same history and play on alike. Three kinds of edit are held to the first two alone: where lines are put in a condition or in a loop or taken out of a block, the TypeScript VM leaves the variables of their frame in the scopes they were in (I-5064). There the saves of both VMs have to play on alike in the Rust VM. `PLACEMENT_ACROSS_EVERY` and `PLACEMENT_ACROSS_PART` take another sample.

`tests/positions.rs` holds every instruction and every statement of every program of the corpus to its saved form, which has to lead back to it.

The other tests of `spark-corpus` are the reader's. `tests/program.rs` reads every program of the corpus and applies every update, compares what each update makes with the whole program that the pack step writes beside it, checks that the two versions share every chunk that did not change, and finds every address where its positions file places it. `tests/hostile.rs` cuts each program and each update short and changes bits of them, and gives the reader sections and chunks that `proptest` makes up. Each result is an error or a program whose every operand is then checked again.

## Behaviour

| Behaviour | Rule |
| --- | --- |
| Flow, beats, choices, tags, display tables, snapshots, saves, program updates | As the corpus records the TypeScript VM, through `docs/engine/vm-surface.md` |
| String length, indexing, comparison and patterns | Luau: bytes |
| Story text in `..`, `==`, `~=` and `#` | As `docs/engine/vm-surface.md` gives it, with `#` in bytes, as a string's length is |
| A frozen table of globals, and one with a metatable | Luau: a global's name reads and writes through the table |
| `string.upper` and `string.lower` | Luau: ASCII letters only |
| Patterns, in `string.find`, `string.match`, `string.gmatch` and `string.gsub` | Luau's own matcher, on bytes, with its limits: 32 captures, and `pattern too complex` where more than 200 parts of a match wait for the rest of the pattern. A search that looks at many bytes counts them as instructions |
| `string.format` | Luau, whose text for each directive is the C standard's: a number is rounded from its exact value, to the even digit where two are as near. NaN has no sign, as in `tostring`. `%s` takes story text for the text it shows |
| `string.rep` | Luau: a third argument is ignored |
| A string longer than 2^30 bytes, or than the machine has memory for | Luau's errors, which `pcall` catches: `resulting string too large` from `string.rep` past 2^30 bytes, and otherwise `not enough memory`, with no script and line before it. Story text is held to the same limit |
| `string.trim`, `string.trimstart` and `string.trimend` | Rust's `str::trim`: white space is each character that Unicode calls so. A byte that is no part of UTF-8 is none |
| `getmetatable("")` | Luau: one read-only metatable for every string, whose `__index` is `string` |
| Number to text and text to number, in `tostring`, `..`, `tonumber`, `string.format` and story text | Luau, implemented once in `spark_vm::num` |
| A frozen display table that a line has something to write to | Shown as a copy, and left as it is |
| `table.sort` | Luau's algorithm, which compares the same pairs in the same order, and its errors. A comparison that freezes the list being sorted ends the sort with the error of a write to a frozen table, where Luau goes on moving the values of the frozen table |
| `table.concat` of story text | Story text, where a value or the separator is story text, as the TypeScript VM joins it. Every other value is Luau's to join or refuse |
| Table keys | Luau: a number key and a string key are different keys (I-3220) |
| A table's two parts, their sizes and the border `#` finds | Luau, as [Tables](#tables) gives it |
| The order `next` visits a table in | The array part by key, then the hash part in the order its keys arrived |
| Runtime error wording | Luau |
| A method call on a table or a userdata | Luau: a table gives the function it holds under the method's name, by its own entry or its `__index`, before a built-in method of that name, and a userdata's `__namecall` answers before its `__index` |
| `==` and `~=` on two tables or two userdata | Luau: the `__eq` the two share is asked, of one value and itself as of two |
| A name the story holds no variable of | The scene or function of the script of that name, and then the library function. A global that holds nil hides the first and not the second, as in Luau |
| A dotted name whose first part names no variable | Luau: indexing a function raises, a namespace's missing member is nil, and indexing nil raises |
| `%` | Luau: `a - floor(a / b) * b`, so the result has the sign of `b` and is NaN where `b` is zero or infinite |
| `^` | A multiplication for the exponents 2 and 3 and a square root for 0.5, as Luau computes an exponent a script writes out, and `libm`'s `pow` for any other |
| Calls that wait inside one another for a metamethod or a library function's callback | At most 100, where Luau raises an error a script can catch at 200. One more ends the story with an error no protected call catches |
| `os.date` and `os.time` | Luau's, over the host's `unix_time` and `local_offset`. `%c` pads the day with a space and `%Z` is `GMT` in UTC, as C writes them. `%Y` has the digits of the year alone, as in `500`, which some C libraries pad to four. Local time has no name, so `%Z` there is `UTC` and the offset, as in `UTC-0400`. Summer time is where the offset is above the lesser of those of the first of January and of July. A time before 1970 has no local date, and one whose year 32 bits do not hold has none, which are nil |
| What `os.time`, `os.clock` and `os.date` read | The host, each reading counted in `ambient_reads` once: the time, the clock, and the local offset, however many times a date asks for it. `os.date` of a given time in UTC reads nothing |
| `utf8.codes(s)` | Luau: the same step function every time, the string and 0 |
| `utf8.nfcnormalize` and `utf8.nfdnormalize` | Unicode's canonical forms, with each byte that is no part of UTF-8 left as it is |
| `bit32` | Luau, whose functions take the low 32 bits of a number's whole part, where one past 64 bits is the last on its side |
| `debug.traceback` and `debug.info` | Luau, with a call for the story's own flow, as [Running calls](#running-calls) gives it |
| The methods Sparkdown gives a table and a string | As the corpus records the TypeScript VM, on bytes for a string. `list:concat(...)` is `table.concat`, with its errors, and an order that `<` does not give raises Luau's error |
| `coroutine`, `task`, `buffer` and `vector` | Each function the data file lists raises an error that says a story does not have it |
| `tostring(table)` and `tostring(userdata)` | A deterministic counter of the VM's, counted in `ambient_reads` |
| `tostring(function)` | The name the function is shown by, as a line writes it and as the corpus records the TypeScript VM. It is no ambient read |
| `pairs(table)` and `ipairs(table)` | Luau: each returns the same step function every time, which is not `next` |
| A `for` loop through a table, by `pairs`, by `next` or by the table itself | It comes to each entry it began with that is still there once, whatever its body does to the table, and to none that its body added. Luau's goes by the places of the entries, and leaves open what it meets once the body gave the table a new key |
| `collectgarbage` and `gcinfo` | 0, since nothing a script can tell depends on its heap |
| `setfenv` | Luau's error for a function whose environment cannot be changed, for every function |
| `math.sin`, `math.log`, `math.pow` and similar | One portable library (`libm`) on every host; the corpus compares `one-ulp` where marked |
| `math.exp` | The VM's own, on every host: the double nearest to the result in all but the rarest cases, where it is the neighbour of that. So `math.exp(1)` is `math.e`, as in Luau |
| `math.atan` and `math.ult` | `math.atan` with two arguments is `math.atan2`, where Luau reads the first alone, and `math.ult` compares two numbers as 32-bit whole numbers without a sign, which Luau does not have. The data file lists both |
| Random draws | The story's own generator, in whole-number arithmetic. A draw is a whole number from 1 to 2,147,483,646. `math.random()` returns the draw less 1, divided by 2,147,483,646, so from 0 up to but not including 1, as Luau's range is, and with a range takes the draw's remainder by the count of numbers in it. A seed is a whole number of 64 bits, `math.randomseed` takes the whole part of a number, and one past 64 bits is the last on its side. A seed that comes to the state 0, which every draw from it would keep, draws as a seed of 0 does |
| The arm a shuffle is at | The one the TypeScript VM picks for a whole seed of 64 bits, as [Alternators](#alternators) gives it |

## Open points

Each is settled in the slice named and recorded in this document.

- Whether a build on Windows and a build in CI produce the same wasm bytes. Settled in I-3055; if they differ, CI is the only producer.
- When a host function throws, the wasm layer lets the VM's own call run to its end on a zero or no answer before it throws what the function threw, where the TypeScript VM's call is abandoned at the instruction. Both leave a VM that plays on. Where the function throws while a declaration computes a value it guards, the TypeScript VM takes what was thrown for that declaration's diagnostic and makes the VM, and the wasm layer throws it from `createVm` and makes none. Whether the Rust VM should stop at the instruction, and what `createVm` should do, is settled in I-3053, which completes the wasm layer.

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
