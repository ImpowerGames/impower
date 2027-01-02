//! The interface a library function is written against.
//!
//! A library function is a [`NativeFunction`]. It is given a [`NativeContext`], and reaches its arguments and the story through that alone, so nothing a library does can depend on how the VM holds its state. A [`Library`] holds the functions a program may call by name, each as a [`Builtin`]. [`Vm::new`](crate::Vm::new) resolves every name a program calls against the library once, so a call looks nothing up by name while the story runs.
//!
//! # Slots
//!
//! A function's arguments and whatever it keeps while it works are values in slots of the story's own stack, numbered from 0 at its first argument. A slot is a root of the heap, so a value in one lives through anything the function does, a call back into the script and the collection that call may run among them. A [`Value`] that the function holds in a variable of its own is a copy that keeps nothing alive: once the function has called back into the script, an object that only such a copy names may be gone, and every operation then declines the copy as it declines any stale id. So a function pushes what it makes before it calls the script, and reads it back from its slot afterwards.
//!
//! # Results and errors
//!
//! A function returns how many of the values on top of its slots are its results. It fails with a [`NativeFault`]: a [`ScriptError`], which a script catches with a protected call, or a [`VmAbort`], which nothing catches and which ends the story. A function that calls the script passes on whatever fault the call returns, and [`NativeContext::call_protected`] is the one place a [`ScriptError`] stops.

use alloc::borrow::Cow;
use alloc::boxed::Box;
use alloc::string::ToString;
use alloc::vec::Vec;
use core::fmt::{self, Write as _};

use spark_program::Address;
pub use spark_program::CountForm;

use crate::error::Raised;
use crate::heap::{
    Buffer, HoldsTables, NativeIterator, NoMemory, Table, TableId, Userdata, readable,
};
use crate::host::{Console, Host, LogLevel};
use crate::num::number_text;
use crate::story_part::{append_part, append_value};
use crate::value::Value;
pub use crate::vm::{Amending, Clearing, DefinitionName};
use crate::vm::{Caller, LineEnd, Meter, Story, Strings};

/// A function of a library, which a program calls by the name the library holds it under.
///
/// It returns how many of the values on top of its slots it returns to its caller.
///
/// # Errors
///
/// The function's own [`NativeFault`], or the one a call it made into the script returned.
pub type NativeFunction = fn(&mut NativeContext<'_>) -> Result<usize, NativeFault>;

/// The place of a function in the library that a VM was linked against.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct BuiltinId(u16);

/// The name of the library function that takes a step of a `for` loop through a table. The state of its iterator is a table that holds under 1 the place of the next key among the values after it, counted from 1, and then each key.
///
/// The functions that take an iterator's steps have names here because a save tells them apart: the TypeScript VM writes each kind of iterator in a form of its own.
pub const LOOP_STEP: &str = "__loop_step";

/// The name of the library function that `pairs` gives as its iterator.
pub const PAIRS_STEP: &str = "__pairs_step";

/// The name of the library function that `ipairs` gives as its iterator.
pub const IPAIRS_STEP: &str = "__ipairs_step";

/// The name of the library function that takes a step of what `string.gmatch` gives. The state of its iterator is the string, the pattern and a table that holds under 1 how many bytes of the string were passed.
pub const GMATCH_STEP: &str = "__gmatch_step";

/// The name of the library function that `utf8.codes` gives as its iterator.
pub const CODES_STEP: &str = "__codes_step";

/// The name of the library function that takes a step of what `instances` gives. The state of its iterator is a table that holds under 1 the place of the name it came to, counted from 1, then the kind or the definition, and then each name.
pub const INSTANCES_STEP: &str = "__instances_step";

/// The name of the library function that takes a step of what `iinstances` gives, whose state is that of [`INSTANCES_STEP`].
pub const IINSTANCES_STEP: &str = "__iinstances_step";

impl BuiltinId {
    /// The place, counted from 0.
    pub(crate) const fn index(self) -> usize {
        self.0 as usize
    }

    /// The function at the place `index`, for a test that needs a library function to name.
    #[cfg(test)]
    pub(crate) const fn at(index: u16) -> Self {
        Self(index)
    }
}

/// How many of a call's arguments a library function is given.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Parameters {
    /// This many at most: the arguments a call wrote past them are not given to the function. The code of a `Native` in its fixed form brings the values on the stack to this number itself.
    Fixed(u16),
    /// As many as the call wrote.
    Written,
}

/// Whether a call of a library function is one the story counts among the calls it made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Counted {
    /// The call is counted.
    Call,
    /// The call is not counted, as that of a function the compiler itself writes for a line of text.
    Nothing,
}

/// A library function as a library holds it: the function, how many values it takes and whether a call of it counts.
#[derive(Clone, Copy, Debug)]
pub struct Builtin {
    function: NativeFunction,
    parameters: Parameters,
    counted: Counted,
}

impl Builtin {
    /// `function` as a library function that takes as many values as a call writes, and whose calls the story counts.
    #[must_use]
    pub const fn new(function: NativeFunction) -> Self {
        Self {
            function,
            parameters: Parameters::Written,
            counted: Counted::Call,
        }
    }

    /// The same function, given the first `parameters` arguments of a call at most.
    #[must_use]
    pub const fn taking(self, parameters: u16) -> Self {
        Self {
            parameters: Parameters::Fixed(parameters),
            ..self
        }
    }

    /// The same function, whose calls the story does not count.
    #[must_use]
    pub const fn uncounted(self) -> Self {
        Self {
            counted: Counted::Nothing,
            ..self
        }
    }

    /// The function.
    #[must_use]
    pub const fn function(&self) -> NativeFunction {
        self.function
    }

    /// How many values the function takes.
    #[must_use]
    pub const fn parameters(&self) -> Parameters {
        self.parameters
    }

    /// Whether a call of the function is counted.
    #[must_use]
    pub const fn counted(&self) -> Counted {
        self.counted
    }
}

/// A value a library holds under a name beside its functions, as `math.pi`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum LibraryConstant {
    /// A number.
    Number(f64),
    /// A string's bytes.
    String(&'static [u8]),
}

/// The functions a program may call by name, and the constants it may read by name.
///
/// A name with a dot is the member of a namespace: `math.floor` is the function `floor` of `math`. A script reads a namespace as a table of its members, and the names with no dot through the table of globals. A name that begins with two underscores is the compiler's own, or that of a function that a function of the library hands out: a program calls it by that name, and no table a script reads holds it.
///
/// ```
/// use spark_vm::LineEnd;
/// use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
///
/// fn show(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
///     if let Some(table) = context.table(0) {
///         context.show(table)?;
///     }
///     context.end_line(LineEnd::Written);
///     Ok(0)
/// }
///
/// let mut library = Library::new();
/// library.define("show", Builtin::new(show).uncounted());
/// ```
#[derive(Clone, Debug, Default)]
pub struct Library {
    functions: Vec<(Box<str>, Builtin)>,
    constants: Vec<(Box<str>, LibraryConstant)>,
}

impl Library {
    /// The most functions a library holds, which is how many a [`BuiltinId`] can name.
    const MOST: usize = u16::MAX as usize;

    /// A library that holds no function.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            functions: Vec::new(),
            constants: Vec::new(),
        }
    }

    /// Holds `function` under `name`, in place of a function the library held under that name. A library that already holds as many functions as it can name holds no more.
    pub fn define(&mut self, name: &str, function: Builtin) {
        match self.search(name.as_bytes()) {
            Ok(held) => {
                if let Some(entry) = self.functions.get_mut(held) {
                    entry.1 = function;
                }
            }
            Err(place) if self.functions.len() < Self::MOST => {
                self.functions.insert(place, (name.into(), function));
            }
            Err(_) => {}
        }
    }

    /// Holds the constant `value` under `name`, in place of a constant the library held under that name.
    pub fn define_constant(&mut self, name: &str, value: LibraryConstant) {
        let place = self
            .constants
            .binary_search_by(|(held, _)| held.as_bytes().cmp(name.as_bytes()));
        match place {
            Ok(held) => {
                if let Some(entry) = self.constants.get_mut(held) {
                    entry.1 = value;
                }
            }
            Err(place) => self.constants.insert(place, (name.into(), value)),
        }
    }

    /// The name of each function the library holds, in order.
    pub fn functions(&self) -> impl Iterator<Item = &str> {
        self.functions.iter().map(|(name, _)| &**name)
    }

    /// Each constant the library holds, with its name, in the order of their names.
    pub fn constants(&self) -> impl Iterator<Item = (&str, LibraryConstant)> {
        let constants = self.constants.iter();
        constants.map(|(name, constant)| (&**name, *constant))
    }

    /// Whether the library holds something under `name` that a script reads from a table of the library and that is no function: a constant, or a namespace.
    pub(crate) fn holds_value(&self, name: &[u8]) -> bool {
        let mut constants = self.constants.iter();
        constants.any(|(held, _)| held.as_bytes() == name) || self.has_namespace(name)
    }

    /// The function the library holds under `name`, or `None` when it holds none.
    pub(crate) fn find(&self, name: &[u8]) -> Option<BuiltinId> {
        let place = self.search(name).ok()?;
        u16::try_from(place).ok().map(BuiltinId)
    }

    /// Whether `name` is the name of a namespace of the library: the part before a dot in the name of a function or a constant it holds, as `math` in `math.floor`.
    fn has_namespace(&self, name: &[u8]) -> bool {
        let dotted = [name, b"."].concat();
        starts_an_entry(&self.functions, &dotted) || starts_an_entry(&self.constants, &dotted)
    }

    /// The name the library holds the function `id` under, or `None` when it holds no such function.
    pub(crate) fn name(&self, id: BuiltinId) -> Option<&str> {
        self.functions.get(id.index()).map(|(name, _)| &**name)
    }

    /// The function at the place that [`Library::find`] gave.
    pub(crate) fn builtin(&self, id: BuiltinId) -> Option<Builtin> {
        self.functions.get(id.index()).map(|(_, builtin)| *builtin)
    }

    fn search(&self, name: &[u8]) -> Result<usize, usize> {
        self.functions
            .binary_search_by(|(held, _)| held.as_bytes().cmp(name))
    }
}

/// Whether the name of one of `entries`, which stand in the order of their names, begins with `start`.
fn starts_an_entry<T>(entries: &[(Box<str>, T)], start: &[u8]) -> bool {
    let place = entries.partition_point(|(held, _)| held.as_bytes() < start);
    let first = entries.get(place);
    first.is_some_and(|(held, _)| held.as_bytes().starts_with(start))
}

/// An error that a script raised, or that the VM or a library function raised for it, which a protected call catches.
///
/// It is either a value, which is what `error` was given, or a message. A message reads as itself in the diagnostic of a story it ends. A script that catches it reads it with a script and a line before it, as Luau writes the errors it raises: those of the instruction that raised it, or of the instruction that called the library function that did, or of the call that [`NativeContext::error_from`] named. A message that a library function raised while another library function was calling it has no such line, and reads alone. So does the message of an operation of [`NativeContext`] that fails by itself, as a write to a frozen table, since no code of the script was making it.
#[derive(Clone, Debug, PartialEq)]
pub struct ScriptError {
    payload: Payload,
    address: Option<Address>,
    named: Named,
    answered: bool,
}

/// The place that a script reads before the message of an error it catches.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Named {
    /// The instruction that was executing when the error was raised.
    Raising,
    /// This instruction.
    At(Address),
    /// None: the message reads alone.
    Nothing,
}

/// What a script error carries.
#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Payload {
    /// The value a script raised.
    Value(Value),
    /// The bytes of a message, without the place it was raised at.
    Message(Vec<u8>),
}

impl ScriptError {
    /// The error that says `message`.
    #[must_use]
    pub fn message(message: impl Into<Vec<u8>>) -> Self {
        Self {
            payload: Payload::Message(message.into()),
            address: None,
            named: Named::Raising,
            answered: false,
        }
    }

    /// The error that says `message`, or Luau's memory error where there is no memory for what it says.
    pub(crate) fn saying(message: impl fmt::Display) -> Self {
        let mut said = Buffer::default();
        match write!(said, "{message}") {
            Ok(()) => Self::message(said.into_bytes()),
            Err(fmt::Error) => NoMemory.into(),
        }
    }

    /// The error that carries `value`, as `error(value)` raises it.
    ///
    /// The value is a copy that keeps nothing alive, so it is raised at once, before anything else runs the script.
    #[must_use]
    pub const fn value(value: Value) -> Self {
        Self {
            payload: Payload::Value(value),
            address: None,
            named: Named::Raising,
            answered: false,
        }
    }

    /// What the error carries.
    pub(crate) const fn payload(&self) -> &Payload {
        &self.payload
    }

    /// Whether a handler answered the error, so that no other is asked.
    pub(crate) const fn is_answered(&self) -> bool {
        self.answered
    }

    /// The same error, which carries `answer`, what a handler returned for it.
    pub(crate) fn answered_with(self, answer: Value) -> Self {
        Self {
            payload: Payload::Value(answer),
            answered: true,
            ..self
        }
    }

    /// The instruction that was executing when the error was raised, once the VM has noted it.
    pub(crate) const fn address(&self) -> Option<Address> {
        self.address
    }

    /// The same error, raised while the instruction at `address` was executing, unless it already says where it was raised.
    pub(crate) fn raised_at(mut self, address: Option<Address>) -> Self {
        self.address = self.address.or(address);
        self
    }

    /// The instruction whose script and line a script that catches the error's message reads before it, or `None` for a message it reads alone.
    pub(crate) const fn named_place(&self) -> Option<Address> {
        match self.named {
            Named::Raising => self.address,
            Named::At(address) => Some(address),
            Named::Nothing => None,
        }
    }

    /// The same error, whose message a script reads after the place of the instruction at `address`, or alone where `address` is `None`.
    fn naming(mut self, address: Option<Address>) -> Self {
        self.named = address.map_or(Named::Nothing, Named::At);
        self
    }

    /// The same error where an instruction of the script raised it. Where none did, which is where a library function raised it while another was calling it, its message is one a script reads alone, as Luau gives the message of an error that no function of the script was running for.
    pub(crate) fn raised_for_library(self) -> Self {
        if self.address.is_none() && self.named == Named::Raising {
            self.naming(None)
        } else {
            self
        }
    }
}

/// An error that ends the story and that no protected call catches.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VmAbort {
    /// The script that library functions called back ran more instructions than one instruction of the story may run there.
    CallbackSteps {
        /// The most it may run, which the run was given.
        limit: u64,
    },
    /// A library function did more steps of work of its own than one instruction of the story may take in its library functions.
    Work {
        /// The most it may take, which the run was given.
        limit: u64,
    },
    /// Library functions called back into the script from inside one another more deeply than the VM lets them.
    CallbackDepth {
        /// How deep they may go.
        limit: u32,
    },
    /// A tracked call read more globals or more tables than the VM keeps for one.
    Reads {
        /// How many of either it may read.
        limit: usize,
    },
    /// An instruction takes more values off the stack than the stack holds for the function it runs in.
    StackUnderflow {
        /// How many values the instruction takes.
        needed: usize,
        /// How many values the stack holds that are the function's own.
        held: usize,
    },
    /// An instruction is one that linking refuses, or names a string, a symbol or a function that linking did not resolve.
    Unlinked,
    /// The code the story stands in ran out where it has to return or to go on.
    RanOut,
    /// An instruction that belongs to a scope, a block or a function ran where none is open.
    Misplaced,
}

impl fmt::Display for VmAbort {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::CallbackSteps { limit } => write!(
                f,
                "A library function ran more than {limit} instructions of the script it called back."
            ),
            Self::Work { limit } => write!(
                f,
                "A library function did more work than the {limit} instructions it may take."
            ),
            Self::CallbackDepth { limit } => write!(
                f,
                "Library functions called back into the script more than {limit} deep."
            ),
            Self::Reads { limit } => write!(
                f,
                "A tracked call read more than {limit} tables or {limit} globals."
            ),
            Self::StackUnderflow { needed, held } => write!(
                f,
                "The instruction takes {needed} values off the stack, and the stack holds {held}."
            ),
            Self::Unlinked => f.write_str(
                "The instruction is one that the VM did not link, or names a string, a symbol or a library function that it did not.",
            ),
            Self::RanOut => f.write_str(
                "The code of a function ended where the function has to return.",
            ),
            Self::Misplaced => f.write_str(
                "The instruction closes a scope, leaves a loop or returns from a function where none is open.",
            ),
        }
    }
}

impl core::error::Error for VmAbort {}

/// Why a library function, or the script it called, did not finish.
#[derive(Clone, Debug, PartialEq)]
pub enum NativeFault {
    /// An error a protected call catches.
    ScriptError(ScriptError),
    /// An error that ends the story.
    VmAbort(VmAbort),
}

impl From<ScriptError> for NativeFault {
    fn from(error: ScriptError) -> Self {
        Self::ScriptError(error)
    }
}

/// Luau's memory error, whose message a script reads alone.
impl From<NoMemory> for ScriptError {
    fn from(error: NoMemory) -> Self {
        Self::message(error.to_string()).naming(None)
    }
}

impl From<NoMemory> for NativeFault {
    fn from(error: NoMemory) -> Self {
        Self::ScriptError(error.into())
    }
}

impl From<VmAbort> for NativeFault {
    fn from(abort: VmAbort) -> Self {
        Self::VmAbort(abort)
    }
}

/// A call that is running, as [`NativeContext::running`] counts to it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Running {
    /// A function of the library.
    Library,
    /// Code of the script: a function, or the story's own flow.
    Script {
        /// The instruction the code is executing, which is the one that called on where another call runs above it.
        address: Address,
    },
}

/// The script and the line that code of the script stands at, as an error or a script that asks is told them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Source {
    /// The script's name, which is its file's without the folders before it and what stands after the first dot.
    pub script: Vec<u8>,
    /// The line, counted from 1.
    pub line: i64,
}

/// What the code of a call or of a function is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RunsAs {
    /// A function of the library, which has no line.
    Library,
    /// A function of the script, with the line a running call of it stands at, or the one it begins at.
    Function(Source),
    /// The story's own flow, with the line it stands at.
    Flow(Source),
}

/// What a script that asks is told of a call that is running, or of a function.
#[derive(Clone, Debug, PartialEq)]
pub struct Described {
    /// The function itself, or nil for the story's own flow, which no script calls.
    pub function: Value,
    /// The function's name, without that of the function it is written in, or the name of the scene or the branch. `None` for what has none, as a function that a script writes as a value.
    pub name: Option<Vec<u8>>,
    /// What the code is, and where.
    pub runs: RunsAs,
    /// How many parameters the function has, those of a `...` and of the variables it captured left out.
    pub parameters: usize,
    /// Whether the function takes a `...`, as every function of the library does.
    pub variadic: bool,
}

/// What a protected call did.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Protected {
    /// The function returned, and this many values on top of the slots are what it returned.
    Returned(usize),
    /// The function raised an error, and the value on top of the slots is what it raised.
    Raised,
}

/// What a library function is given: the arguments of the call it answers, and the story it is called in.
///
/// Every value the function reads or gives is one value that a script can hold. No value at all is nil, several values held at once are the first of them, and a reference to a variable is what the variable holds, in a slot the function reads or fills, in a table it reads or writes, in an iterator's state and in a value it raises. So the number of values a function returns is the number of slots it says, and each argument it passes on is one argument.
///
/// A function that calls back into the script keeps what it needs afterwards in its slots. This one calls the function it is given once for each of the numbers 1 to 3, and returns a table of what the calls returned:
///
/// ```
/// use std::sync::Arc;
///
/// use spark_corpus::{Code, CorpusHost, Function, Packed};
/// use spark_program::{IntrinsicOp, Program};
/// use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};
/// use spark_vm::value::{SurfaceValue, Value};
/// use spark_vm::{Vm, VmOptions};
///
/// fn collect(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
///     let gathered = context.new_table(3, 0)?;
///     let results = context.push(Value::Table(gathered));
///     for number in 1..=3 {
///         context.push(context.value(0));
///         context.push(Value::Number(f64::from(number)));
///         context.call(1)?;
///         let returned = context.pop();
///         let Value::Table(gathered) = context.value(results) else {
///             return Err(context.error("the table of results is gone"));
///         };
///         context.raw_set(gathered, Value::Number(f64::from(number)), returned)?;
///     }
///     Ok(1)
/// }
///
/// let mut story = Packed::new();
/// let garbage = |_| [Code::MakeTable { pairs: 0 }, Code::Pop];
/// let mut doubled: Vec<Code> = (0..4096).flat_map(garbage).collect();
/// doubled.extend([Code::get("n"), Code::Int(2), Code::Intrinsic(IntrinsicOp::Multiply), Code::Return]);
/// story.function(Function::named("double").parameters(&["n"]).body(&doubled));
/// story.function(Function::named("main").body(&[
///     Code::get("double"),
///     Code::call_std("collect", 1),
///     Code::Return,
/// ]));
/// let mut library = Library::new();
/// library.define("collect", Builtin::new(collect));
///
/// let program = Arc::new(Program::from_bytes(&story.pack())?);
/// let (mut vm, _) = Vm::new(program, Arc::new(library), CorpusHost::new(), VmOptions::default())?;
/// let called = vm.call("main", &[])?;
///
/// let doubles = [2.0, 4.0, 6.0].map(SurfaceValue::Number).to_vec();
/// assert_eq!(called.values, [SurfaceValue::List(doubles)]);
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
///
/// Each call of `double` makes enough tables for the heap to collect while it runs, and the table of results lives through that because a slot holds it.
pub struct NativeContext<'vm> {
    story: &'vm mut Story,
    host: &'vm mut dyn Host,
    base: usize,
    arguments: usize,
    callee: Value,
    /// The tables that the function's own reads of are no reads of the call.
    overlooked: Vec<TableId>,
}

impl fmt::Debug for NativeContext<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NativeContext")
            .field("base", &self.base)
            .field("arguments", &self.arguments)
            .field("callee", &self.callee)
            .finish_non_exhaustive()
    }
}

impl<'vm> NativeContext<'vm> {
    /// The context of a call of `callee` whose `arguments` arguments are the values from `base` of the story's stack on.
    pub(crate) fn new(
        story: &'vm mut Story,
        host: &'vm mut dyn Host,
        base: usize,
        arguments: usize,
        callee: Value,
    ) -> Self {
        Self {
            story,
            host,
            base,
            arguments,
            callee,
            overlooked: Vec::new(),
        }
    }

    /// Keeps the function's own reads of `table` out of what a tracked call is said to read: of a table that the function writes and reads for no other reason, as `table.sort` does its list, and of one it keeps to itself. What a tracked call read is every table whose change could change its result, and [`NativeContext`] notes each table that the function reads through it, so a function says so for the tables whose change could not.
    pub fn overlook(&mut self, table: TableId) {
        if self.story.tracker.records() {
            self.overlooked.push(table);
        }
    }

    /// Notes that the function read the fields of `table`.
    fn note_fields(&mut self, table: TableId) {
        if !self.overlooked.contains(&table) {
            self.story.note_fields(table);
        }
    }

    /// How many arguments the call passed.
    #[must_use]
    pub const fn arguments(&self) -> usize {
        self.arguments
    }

    /// How many slots hold a value: the arguments, and what the function has pushed and not popped.
    #[must_use]
    pub fn slots(&self) -> usize {
        self.story.stack.len().saturating_sub(self.base)
    }

    /// The value in `slot`, which is nil for a slot that holds none.
    #[must_use]
    pub fn value(&self, slot: usize) -> Value {
        let held = self.base.checked_add(slot);
        let held = held.and_then(|at| self.story.stack.get(at));
        held.map_or(Value::Nil, |value| self.story.plain(*value))
    }

    /// The argument `index`, counted from 0, or `None` when the call passed fewer.
    #[must_use]
    pub fn argument(&self, index: usize) -> Option<Value> {
        (index < self.arguments).then(|| self.value(index))
    }

    /// The table the call passed as its argument `index`, counted from 0.
    ///
    /// `None` when the call passed fewer arguments, or passed a value there that is no table.
    #[must_use]
    pub fn table(&self, index: usize) -> Option<TableId> {
        if let Some(Value::Table(table)) = self.argument(index) {
            Some(table)
        } else {
            None
        }
    }

    /// The value the script called to reach this function: the function itself, or the iterator whose step it is.
    #[must_use]
    pub const fn callee(&self) -> Value {
        self.callee
    }

    /// The name an error calls the function by: the last part of the name the library holds it under, without the `__method_` of a built-in method. `None` for a function whose name is no script's to say, as Luau's errors name no function it made for itself.
    #[must_use]
    pub fn name(&self) -> Option<&str> {
        self.story.called_name(self.callee)
    }

    /// The whole name the library holds the function under, as `math.floor`.
    #[must_use]
    pub fn library_name(&self) -> Option<&str> {
        self.story.library_name(self.callee)
    }

    /// The call that `level` counts to, as Luau counts the levels of `error`: this function is level 0, what called it is level 1, and what called that is level 2. `None` past the call that everything else runs in. A function that [`NativeContext::name`] gives no name is no level, so the code of the script that called it is one level up from what it calls.
    #[must_use]
    pub fn running(&self, level: usize) -> Option<Running> {
        self.story.running_call(level)
    }

    /// What a script is told of the call that `level` counts to, as [`NativeContext::running`] counts them. `None` past the call that everything else runs in.
    #[must_use]
    pub fn described_call(&self, level: usize) -> Option<Described> {
        self.story.described_call(level)
    }

    /// What a script is told of each running call from the one that `level` counts to on, the newest first, as [`NativeContext::described_call`] gives it.
    pub fn described_calls(&self, level: usize) -> impl Iterator<Item = Described> + '_ {
        self.story.described_calls(level)
    }

    /// What a script is told of the function `function`, or `None` for a value that is no function.
    #[must_use]
    pub fn described(&self, function: Value) -> Option<Described> {
        self.story.described(function)
    }

    /// Puts `value` in the next slot, and gives the slot's number.
    pub fn push(&mut self, value: Value) -> usize {
        let slot = self.slots();
        let value = self.story.plain(value);
        self.story.stack.push(value);
        slot
    }

    /// Takes the value out of the last slot, which is nil when the function has no slot left of its own.
    pub fn pop(&mut self) -> Value {
        if self.slots() == 0 {
            return Value::Nil;
        }
        let taken = self.story.stack.pop();
        taken.map_or(Value::Nil, |value| self.story.plain(value))
    }

    /// Puts `value` in `slot`, in place of what it held. A slot past the last is left alone.
    pub fn set(&mut self, slot: usize, value: Value) {
        let value = self.story.plain(value);
        let held = self.base.checked_add(slot);
        if let Some(held) = held.and_then(|at| self.story.stack.get_mut(at)) {
            *held = value;
        }
    }

    /// Puts `value` in `slot` and moves what stood there, and everything after it, one slot up. A slot past the last takes the value as the next slot.
    pub fn insert(&mut self, slot: usize, value: Value) {
        let value = self.story.plain(value);
        let at = self.base.saturating_add(slot).min(self.story.stack.len());
        self.story.stack.insert(at, value);
    }

    /// Drops every slot from `slots` on.
    pub fn truncate(&mut self, slots: usize) {
        self.story.stack.truncate(self.base.saturating_add(slots));
    }

    /// The string of the bytes `bytes`, as a value.
    ///
    /// # Errors
    ///
    /// Luau's memory error when the string is longer than [`LONGEST_STRING`](crate::heap::LONGEST_STRING), or the machine has no memory for it.
    pub fn string(&mut self, bytes: &[u8]) -> Result<Value, NativeFault> {
        Ok(Value::String(self.story.heap.try_intern(bytes)?))
    }

    /// The bytes of `value`, or `None` when it is no string.
    #[must_use]
    pub fn bytes(&self, value: Value) -> Option<&[u8]> {
        if let Value::String(string) = value {
            self.story.heap.string(string)
        } else {
            None
        }
    }

    /// The number `value` is, or reads as when it is a string, as an operator takes it. `None` for any other value.
    #[must_use]
    pub fn number(&self, value: Value) -> Option<f64> {
        self.story.number_of(value)
    }

    /// The bytes of `value` as Luau takes a value for a string: those of a string, and the text of a number. `None` for any other value.
    #[must_use]
    pub fn string_bytes(&self, value: Value) -> Option<Cow<'_, [u8]>> {
        if let Value::Number(number) = value {
            Some(Cow::Owned(number_text(number).into_bytes()))
        } else {
            self.bytes(value).map(Cow::Borrowed)
        }
    }

    /// What `value` reads as in text, as a string: what `tostring` returns for it, and what a line shows for it.
    ///
    /// A table or a userdata that has no `__tostring` reads as a number that the story gives it the first time it is written, and each such reading counts as something the operation read from outside the story. A `__tostring` runs script, so the function keeps what it needs afterwards in slots.
    ///
    /// # Errors
    ///
    /// The [`NativeFault`] that a `__tostring` raised, and a [`ScriptError`] with Luau's message where it returned neither a string nor a number.
    pub fn text(&mut self, value: Value) -> Result<Value, NativeFault> {
        let text = self.story.text_of(self.host, value);
        self.story.ended_by(text).map(Value::String)
    }

    /// What Luau's `type` calls `value`.
    #[must_use]
    pub fn type_name(&self, value: Value) -> &'static str {
        self.story.type_name(value)
    }

    /// Makes a table with an array part of `array` slots and a hash part with room for `hash` keys.
    ///
    /// The table is the function's to keep alive: it pushes it, or stores it in something a slot holds, before it next calls the script.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when a part would be larger than a table can have.
    pub fn new_table(&mut self, array: usize, hash: usize) -> Result<TableId, NativeFault> {
        let table = Table::with_capacity(array, hash);
        let table = table.map_err(|error| self.unplaced(error))?;
        Ok(self.story.heap.new_table(table))
    }

    /// `value` as the key of a table: the string that story text shows, and any other value itself. A function that takes a key from a script reads the entry under what this gives.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the string.
    pub fn key(&mut self, value: Value) -> Result<Value, NativeFault> {
        let value = self.story.plain(value);
        Ok(self.story.heap.key_of(value)?)
    }

    /// The value `table` holds under `key`, read from the table itself: its metatable is not asked. Story text is no key, and [`NativeContext::key`] gives the key it stands for. A block of a definition holds what it reads from the definition as well, and a definition the names it has as `$type` and `$name`.
    pub fn raw_get(&mut self, table: TableId, key: Value) -> Value {
        let key = self.story.plain(key);
        if !self.overlooked.contains(&table) {
            self.story.note_entry(table, key);
        }
        let held = self.story.raw_get(table, key);
        self.story.plain(held)
    }

    /// The value of `base` at `key`, as a script that indexes it reads it: a table's own entry, or what the `__index` of the metatable gives. An `__index` can run script, so the function keeps what it needs afterwards in slots.
    ///
    /// # Errors
    ///
    /// The [`NativeFault`] that an `__index` raised, and a [`ScriptError`] with Luau's message where the base, or a value its `__index` leads to, has no entries to read.
    pub fn index(&mut self, base: Value, key: Value) -> Result<Value, NativeFault> {
        let read = self.story.index_for_library(self.host, base, key)?;
        Ok(self.story.plain(read))
    }

    /// Puts `value` under `key` of `table`, written to the table itself: its metatable is not asked. The key is what [`NativeContext::key`] gives for it. What a call of a function puts in a table that it made is how the table begins, and no write that anyone hears of.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the table is frozen, when the key is nil or NaN, and when the table cannot grow to hold the key.
    pub fn raw_set(&mut self, table: TableId, key: Value, value: Value) -> Result<(), NativeFault> {
        let (key, value) = (self.key(key)?, self.story.plain(value));
        let written = self.story.raw_set(table, key, value);
        self.reads_alone(written)
    }

    /// Puts `value` under `key` of `table`, which holds something of the function's own that no script reaches, as an iterator's count. A story that goes back to a snapshot goes back in it too, and whoever asks what the story wrote does not hear of it.
    ///
    /// # Errors
    ///
    /// Those of [`NativeContext::raw_set`].
    pub fn keep(&mut self, table: TableId, key: Value, value: Value) -> Result<(), NativeFault> {
        let (key, value) = (self.story.plain(key), self.story.plain(value));
        self.story.keep(table, key, value)
    }

    /// Puts `value` under `key` of `table`, which a line is shown from, to join the line in it. Whoever asks what the story wrote hears of it, and a caller that shows values does not, since showing a line changes none.
    ///
    /// # Errors
    ///
    /// Those of [`NativeContext::raw_set`].
    pub fn join(&mut self, table: TableId, key: Value, value: Value) -> Result<(), NativeFault> {
        let (key, value) = (self.story.plain(key), self.story.plain(value));
        self.story.join(table, key, value)
    }

    /// The entries of `table` itself, each a key and its value: those of the array part by key, and then the others in the order their keys arrived. Those of a block of a definition are the ones it reads from the definition, and its own over them.
    #[must_use]
    pub fn entries(&mut self, table: TableId) -> Vec<(Value, Value)> {
        self.note_fields(table);
        let entries = self.story.entries_of(table).into_iter();
        entries
            .map(|(key, value)| (key, self.story.plain(value)))
            .collect()
    }

    /// The entry of `table` itself that comes after the one under `key`, or the first where `key` is nil, in the order [`NativeContext::entries`] gives them. `None` when no entry is left. The key may be one whose value was cleared since the walk reached it.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the table has no place for `key`.
    pub fn next_entry(
        &mut self,
        table: TableId,
        key: Value,
    ) -> Result<Option<(Value, Value)>, NativeFault> {
        let key = self.key(key)?;
        self.note_fields(table);
        let next = self.story.field_after(table, key);
        next.map_err(|error| self.unplaced(error))
    }

    /// How many values `table` itself holds in a row from the key 1, as `#` counts them: its metatable is not asked.
    pub fn length(&mut self, table: TableId) -> usize {
        self.note_fields(table);
        self.story.length_of(table)
    }

    /// How many slots the array part of `table` has, whether or not each holds a value. The values that [`NativeContext::length`] counts are all in it, and it stays as it is until a key arrives that the table has no place for, so a function that calls the script back can tell from it whether the table was sized again.
    #[must_use]
    pub fn array_size(&self, table: TableId) -> usize {
        let held = self.story.heap.table(table);
        held.map_or(0, Table::array_size)
    }

    /// Gives the array part of `table` at least `size` slots, as a function does before it fills a run of keys.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the table is frozen, and when the array part would be larger than a table can have.
    pub fn resize_array(&mut self, table: TableId, size: usize) -> Result<(), NativeFault> {
        let resized = self.story.resize_array(table, size);
        self.reads_alone(resized)
    }

    /// Clears every entry of `table` itself and keeps its parts at their sizes. The table of globals loses every global.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the table is frozen.
    pub fn clear_table(&mut self, table: TableId) -> Result<(), NativeFault> {
        let cleared = self.story.clear_table(table);
        self.reads_alone(cleared)
    }

    /// Whether `left` and `right` are one value, as `rawequal` holds them, which asks no `__eq`: two story texts are one where `==` holds them equal.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory to compare two story texts.
    pub fn raw_equal(&self, left: Value, right: Value) -> Result<bool, NativeFault> {
        let (left, right) = (self.story.plain(left), self.story.plain(right));
        Ok(self.story.heap.raw_equal(left, right)?)
    }

    /// Whether `left` and `right` are equal as `==` holds them, which for two tables or two userdata can be what an `__eq` says. That runs script, so the function keeps what it needs afterwards in slots.
    ///
    /// # Errors
    ///
    /// The [`NativeFault`] that an `__eq` raised.
    pub fn equal(&mut self, left: Value, right: Value) -> Result<bool, NativeFault> {
        let (left, right) = (self.story.plain(left), self.story.plain(right));
        let equal = self.story.equals(self.host, left, right);
        self.reads_alone(equal)
    }

    /// Whether `left` is before `right` as `<` orders them, which for two tables or two userdata is what an `__lt` says. That runs script, so the function keeps what it needs afterwards in slots.
    ///
    /// # Errors
    ///
    /// The [`NativeFault`] that an `__lt` raised, and a [`ScriptError`] with Luau's message for two values that `<` does not order.
    pub fn less(&mut self, left: Value, right: Value) -> Result<bool, NativeFault> {
        let (left, right) = (self.story.plain(left), self.story.plain(right));
        let less = self.story.less(self.host, left, right);
        self.reads_alone(less)
    }

    /// What the variable named `name` holds where the function was called: the caller's local of that name, or the global. Nil where there is neither.
    #[must_use]
    pub fn variable(&mut self, name: &str) -> Value {
        self.story.note_variable(name.as_bytes());
        self.story.variable_named(name.as_bytes())
    }

    /// The table a script reads its globals through, which `_G` names, as the environment of the script's functions: from now on the script reads every name through the table, the names of the library's functions among them, as Luau does once a script holds an environment.
    pub fn environment(&mut self) -> TableId {
        self.story.globals.note_environment();
        self.story.globals_table()
    }

    /// Makes a table of the entries of `table` itself, those that a block of a definition reads from the definition among them, with no metatable and not frozen. It is the function's to keep alive, as a table it makes is.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the copy cannot be made as large as it has to be.
    pub fn copy_table(&mut self, table: TableId) -> Result<TableId, NativeFault> {
        self.note_fields(table);
        let copy = self.story.copy_table(table);
        self.reads_alone(copy)
    }

    /// Joins `values` into story text: the parts of a value that is story text, and one part that shows a string as it is written. Any other value adds nothing.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the story text.
    pub fn story_text(&mut self, values: &[Value]) -> Result<Value, NativeFault> {
        let mut parts = Vec::new();
        for value in values {
            if let Value::Text(text) = value {
                for part in self.story.heap.text(*text).unwrap_or_default() {
                    append_part(&mut parts, part)?;
                }
            } else if let Some(string) = self.bytes(*value) {
                append_value(&mut parts, string)?;
            }
        }
        Ok(Value::Text(self.story.heap.try_new_text(parts)?))
    }

    /// Whether `table` is a block of a definition: a table that the definition states in part, which reads the rest from the definition above it.
    #[must_use]
    pub fn is_block(&self, table: TableId) -> bool {
        self.story.heap.is_block(table)
    }

    /// Whether `table` is frozen, so that nothing writes to it.
    pub fn is_frozen(&mut self, table: TableId) -> bool {
        if !self.overlooked.contains(&table) {
            self.story.note_table(table);
        }
        self.takes_no_write(table)
    }

    /// Whether `table` is frozen, as a function that writes it asks.
    fn takes_no_write(&self, table: TableId) -> bool {
        let held = self.story.heap.table(table);
        held.is_some_and(Table::is_frozen)
    }

    /// Whether a function may write to `table`, for one that has to say so before it does anything else.
    ///
    /// # Errors
    ///
    /// The [`ScriptError`] that a write to the table raises when it is frozen.
    pub fn check_writable(&self, table: TableId) -> Result<(), NativeFault> {
        if self.takes_no_write(table) {
            return Err(self.unplaced(Raised::Readonly));
        }
        Ok(())
    }

    /// Freezes `table`: from then on a write to it, and a change of its metatable, raises Luau's error. A table that is frozen already stays so.
    pub fn freeze(&mut self, table: TableId) {
        if !self.takes_no_write(table)
            && let Ok(mut held) = self.story.heap.table_mut(table)
        {
            held.freeze();
        }
    }

    /// Makes a userdata with the metatable `metatable`, or with none. It is the function's to keep alive, as a table it makes is.
    pub fn new_userdata(&mut self, metatable: Option<TableId>) -> Value {
        Value::Userdata(self.story.heap.new_userdata(Userdata::new(metatable)))
    }

    /// Makes `table` the definition that a `define` names, or a kind, brings it together with what it inherits, and gives the table that the definition then is, which is another where it was defined or named before. `parent` is the name of the definition of the same kind that it inherits from, or nil or the empty string where it inherits from the kind alone.
    pub fn define(&mut self, table: TableId, name: DefinitionName, parent: Value) -> TableId {
        self.story.define(table, name, parent)
    }

    /// Makes `table` a definition as [`NativeContext::define`] does, of a kind that others can stand above and beneath: each kind above lists the definition, and `parent` can name one of a kind beneath.
    pub fn define_in_kinds(
        &mut self,
        table: TableId,
        name: DefinitionName,
        parent: Value,
    ) -> TableId {
        self.story.define_in_kinds(table, name, parent)
    }

    /// The definition that `name` names. While the declarations run, one that is not defined yet is a table that the definition takes for its own once it is, and afterwards it is a table of its two names.
    pub fn definition_named(&mut self, name: DefinitionName) -> TableId {
        self.story.definition_named(name)
    }

    /// Joins what `table` states to the definition that `name` names, or puts it in its place, as `amending` says. `literals` is the table that lists the properties the script writes, those whose value came out as nil among them, which a style joins by, and `clears` says whether the table marks properties that are to be cleared. A name that nothing is defined under is left alone, except one of a style, which is then defined.
    pub fn amend(
        &mut self,
        table: TableId,
        name: DefinitionName,
        amending: Amending,
        literals: Option<TableId>,
        clears: Clearing,
    ) {
        self.story.amend(table, name, amending, literals, clears);
    }

    /// Makes an instance of `definition`, which reads from it what it does not hold and holds a copy of each of its stored fields, and gives it with the nearest `init` that it inherits, which the function calls. The instance is the function's to keep alive, as a table it makes is.
    pub fn new_instance(&mut self, definition: TableId) -> (TableId, Option<Value>) {
        self.story.note_inheritance(definition);
        self.story.instance_of(definition)
    }

    /// Gives `instance` the fields of `given`, each brought together with what the instance inherits there. A `given` that is a definition, or inherits from one, gives none.
    pub fn give_fields(&mut self, instance: TableId, given: TableId) {
        self.story.note_inheritance(given);
        self.story.give_fields(instance, given);
    }

    /// Makes `table`, which a script wrote as a part of a definition or for `new`, a table like any other.
    pub fn settle_written(&mut self, table: TableId) {
        self.story.settle_written(table);
    }

    /// Each definition of the kind `kind`, or each that inherits from it where it is a definition, with its name, in the order they were defined.
    pub fn instances(&mut self, kind: TableId) -> Vec<(Value, Value)> {
        self.story.note_inheritance(kind);
        self.story.heap.instances_of(kind)
    }

    /// The definition that stands now under `name`, a name that [`NativeContext::instances`] gave for `kind`, or `None` where the script took it away or put another value there.
    pub fn instance_named(&mut self, kind: TableId, name: Value) -> Option<Value> {
        self.story.note_inheritance(kind);
        self.story.instance_named(kind, name)
    }

    /// Each field that `table` holds or inherits and that is no function, with its key: the table's own first, and then those of each table it inherits from that no nearer one has.
    pub fn properties(&mut self, table: TableId) -> Vec<(Value, Value)> {
        self.story.note_inheritance(table);
        self.story.properties_of(table)
    }

    /// The library function named `name`, as a value a script can call, or `None` when the library holds none of that name.
    #[must_use]
    pub fn function(&self, name: &str) -> Option<Value> {
        self.story
            .library_function(name.as_bytes())
            .map(Value::Builtin)
    }

    /// Makes an iterator: a value that, when a script calls it, calls the library function `step` with the call's arguments, and gives that function the values of `state` through [`NativeContext::state`]. `None` when `step` is no library function.
    ///
    /// An iterator never changes once it is made, so one that counts keeps its count in a table among its state, which it writes with [`NativeContext::keep`].
    pub fn new_iterator(&mut self, step: Value, state: &[Value]) -> Option<Value> {
        let Value::Builtin(step) = step else {
            return None;
        };
        let state = state.iter().map(|value| self.story.plain(*value));
        let iterator = NativeIterator::new(step, state.collect());
        Some(Value::Iterator(self.story.heap.new_iterator(iterator)))
    }

    /// The value `index` of the state of the iterator whose step this call is, counted from 0. Nil when the function was not reached through an iterator, or the iterator holds fewer values. The story holds the iterator for as long as the function runs, so its state is there after the function has called the script back.
    #[must_use]
    pub fn state(&self, index: usize) -> Value {
        let Value::Iterator(iterator) = self.callee else {
            return Value::Nil;
        };
        let held = self.story.heap.iterator(iterator);
        let held = held.and_then(|held| held.state().get(index));
        held.copied().unwrap_or(Value::Nil)
    }

    /// The metatable of `value`, or `None` when it has none. Every string has one and the same, which is read-only and leads to the library's table of `string`. A block of a definition has none of its own until the script gives it one.
    pub fn metatable(&mut self, value: Value) -> Option<TableId> {
        if !matches!(value, Value::Table(table) if self.overlooked.contains(&table)) {
            self.story.note_metatable(value);
        }
        if matches!(value, Value::String(_)) {
            self.story.string_metatable()
        } else if matches!(value, Value::Table(table) if self.story.heap.is_block(table)) {
            None
        } else {
            self.story.metatable(value)
        }
    }

    /// Gives `table` the metatable `metatable`, or none.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] with Luau's message when the table is frozen.
    pub fn set_metatable(
        &mut self,
        table: TableId,
        metatable: Option<TableId>,
    ) -> Result<(), NativeFault> {
        let given = self.story.set_metatable(table, metatable);
        self.reads_alone(given)
    }

    /// Calls the function in the slot below the last `arguments` slots with those as its arguments, takes the function and the arguments off, and leaves what the call returned in their place. The answer is how many values that is.
    ///
    /// The values are spread as a call's are: several values held at once in the last argument are each an argument.
    ///
    /// # Errors
    ///
    /// The [`NativeFault`] the call raised, which the function returns, and a [`VmAbort`] when the function and its arguments are not all there, when the script has run more instructions than a library function's callbacks may, or when callbacks are nested deeper than the VM lets them be.
    pub fn call(&mut self, arguments: usize) -> Result<usize, NativeFault> {
        self.call_as(arguments, Caller::Library)
    }

    /// Calls a metamethod as [`NativeContext::call`] calls a function. It counts a visit where the metamethod of an operator does, which is in a run and not while a caller outside the VM runs a function.
    ///
    /// # Errors
    ///
    /// Those of [`NativeContext::call`].
    pub fn call_metamethod(&mut self, arguments: usize) -> Result<usize, NativeFault> {
        self.call_as(arguments, Caller::Metamethod)
    }

    fn call_as(&mut self, arguments: usize, caller: Caller) -> Result<usize, NativeFault> {
        let floor = self.call_floor(arguments)?;
        let story = &mut self.story;
        story.call_back_for_library(self.host, arguments, caller)?;
        Ok(self.story.spread_result(floor))
    }

    /// Calls a function as [`NativeContext::call`] does, and catches a [`ScriptError`] it raises: the function and its arguments are then replaced by the one value that was raised.
    ///
    /// # Errors
    ///
    /// The [`VmAbort`] the call raised, which nothing catches, and a [`VmAbort`] when the function and its arguments are not all there.
    pub fn call_protected(&mut self, arguments: usize) -> Result<Protected, VmAbort> {
        let floor = self.call_floor(arguments)?;
        let story = &mut self.story;
        story.call_back_protected(self.host, arguments, floor, None)
    }

    /// Calls a function as [`NativeContext::call_protected`] does, and calls `handler` with the value of a [`ScriptError`] it raises. The handler is called where the error is raised, before the calls that led there return, so a level counts to them. The first value it returns, or nil, is then on top of the slots. An error that the handler raises gives the message `error in error handling` in its place.
    ///
    /// # Errors
    ///
    /// The [`VmAbort`] the call or the handler raised, which nothing catches, and a [`VmAbort`] when the function and its arguments are not all there.
    pub fn call_handled(&mut self, arguments: usize, handler: Value) -> Result<Protected, VmAbort> {
        let floor = self.call_floor(arguments)?;
        let story = &mut self.story;
        story.call_back_protected(self.host, arguments, floor, Some(handler))
    }

    /// Where the stack stands below a function and its `arguments` arguments, which are the function's own slots.
    fn call_floor(&mut self, arguments: usize) -> Result<usize, VmAbort> {
        let needed = arguments.saturating_add(1);
        let held = self.slots();
        let floor = self.story.stack.len().checked_sub(needed);
        let floor = floor.filter(|_| needed <= held);
        floor.ok_or_else(|| self.story.end(VmAbort::StackUnderflow { needed, held }))
    }

    /// The story's strings, and the count of the function's own work, lent at once so that the function reads a string where the story holds it while it counts. A function counts its work where that can grow past the size of what the function was given, as a search with a pattern does.
    ///
    /// ```
    /// use spark_vm::native::{NativeContext, NativeFault};
    /// use spark_vm::value::Value;
    ///
    /// fn zeros(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    ///     let given = context.value(0);
    ///     let (strings, mut meter) = context.meter();
    ///     let bytes = strings.bytes(given).unwrap_or_default();
    ///     meter.count(bytes.len() as u64)?;
    ///     let zeros = bytes.iter().filter(|byte| **byte == 0).count();
    ///     context.push(Value::Number(zeros as f64));
    ///     Ok(1)
    /// }
    /// # let _ = zeros;
    /// ```
    pub fn meter(&mut self) -> (Strings<'_>, Meter<'_>) {
        self.story.meter(self.host)
    }

    /// The error that says `message`, for the function to return.
    pub fn error(&self, message: impl fmt::Display) -> NativeFault {
        NativeFault::ScriptError(ScriptError::saying(message))
    }

    /// The error that says `message`, which a script reads alone, as Luau gives the errors of the operations a library function makes through it.
    fn unplaced(&self, message: impl fmt::Display) -> NativeFault {
        self.error_from(0, message.to_string().as_bytes())
    }

    /// `done`, where the message of an error that the operation raised itself is one a script reads alone. An error of the script that the operation called keeps its place.
    fn reads_alone<T>(&mut self, done: Result<T, NativeFault>) -> Result<T, NativeFault> {
        self.story.ended_by(done).map_err(|fault| match fault {
            NativeFault::ScriptError(error) => error.raised_for_library().into(),
            NativeFault::VmAbort(abort) => abort.into(),
        })
    }

    /// The error that says `message`, for the function to return, which names the place of the call that `level` counts to, as [`NativeContext::running`] counts them: a script that catches the message reads it after that call's script and line. It reads the message alone at level 0, and where the level counts to a function of the library or to no call.
    #[must_use]
    pub fn error_from(&self, level: usize, message: &[u8]) -> NativeFault {
        let place = match self.running(level) {
            Some(Running::Script { address }) if level > 0 => Some(address),
            Some(Running::Script { .. } | Running::Library) | None => None,
        };
        match Buffer::of(message) {
            Ok(message) => ScriptError::message(message.into_bytes())
                .naming(place)
                .into(),
            Err(error) => error.into(),
        }
    }

    /// Hands the host `text` as a line the script printed, with the instruction that is executing and the warnings raised since the last such line. A byte that is no part of UTF-8 reaches the host as U+FFFD.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the text with each such byte as U+FFFD. The host then hears nothing.
    pub fn log(&mut self, text: &[u8]) -> Result<(), NativeFault> {
        let text = match str::from_utf8(text) {
            Ok(text) => Cow::Borrowed(text),
            Err(_) => Cow::Owned(readable(text)?),
        };
        let (at, warned) = self.story.logged();
        self.host.log(LogLevel::Info, &text, at, &warned);
        Ok(())
    }

    /// Asks the host for the time, in seconds since the start of 1970 in UTC, which counts as something the operation read from outside the story.
    pub fn unix_time(&mut self) -> f64 {
        self.story.note_ambient_read();
        self.host.unix_time()
    }

    /// Asks the host for the seconds on a clock that never goes back, which counts as something the operation read from outside the story.
    pub fn clock(&mut self) -> f64 {
        self.story.note_ambient_read();
        self.host.clock()
    }

    /// Asks the host how many seconds its local time is ahead of UTC at each of `times`, which are seconds since the start of 1970 in UTC. It is one reading of something outside the story, however many times it asks for.
    pub fn local_offsets<const TIMES: usize>(&mut self, times: [f64; TIMES]) -> [i32; TIMES] {
        self.story.note_ambient_read();
        times.map(|time| self.host.local_offset(time))
    }

    /// Asks the host for the player's console to be as `console` says. The host decides whether to act on it.
    pub fn toggle_console(&mut self, console: Console) {
        self.host.toggle_console(console);
    }

    /// Draws from the story's random generator: a whole number from 1 to 2,147,483,646, which the generator's seed and its last draw decide. The operation that runs the story says how often it drew.
    pub const fn draw(&mut self) -> u32 {
        self.story.random.draw()
    }

    /// How many choices the story has raised since one was last taken, those that no menu shows among them.
    #[must_use]
    pub fn choices(&self) -> usize {
        self.story.choices_raised()
    }

    /// How often the story visited the scene, the branch or the label that `target` names, or how many turns began since it last did, as `form` says, which is -1 for one it never visited. A target that the program no longer has was never visited, and the story warns of it.
    ///
    /// # Errors
    ///
    /// A [`ScriptError`] for a value that names none.
    pub fn count_of(&mut self, form: CountForm, target: Value) -> Result<f64, NativeFault> {
        self.story.count_of_value(form, target)
    }

    /// How many turns the story has begun.
    #[must_use]
    pub fn turns(&self) -> u32 {
        self.story.turns()
    }

    /// Seeds the story's random generator with `seed`, so that what it draws from now on follows from `seed` alone.
    pub const fn seed(&mut self, seed: i64) {
        self.story.random.seed(seed);
    }

    /// Raises a warning that says `message`, at the instruction that is executing. The story goes on, and the operation that runs it returns the warning among its diagnostics. A byte that is no part of UTF-8 reads as U+FFFD.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the warning. The story then raises none.
    pub fn warn(&mut self, message: &[u8]) -> Result<(), NativeFault> {
        Ok(self.story.warn(message)?)
    }

    /// Says that what the function writes next joins the line before it, and whether it does: a line before it that is still open, one whose end was offered with [`LineEnd::Offered`], and one that ended with [`LineEnd::Extended`].
    pub fn join_line(&mut self) -> bool {
        self.story.line.join()
    }

    /// Whether what the script writes now is taken as a value, as the text of a string that calls a function in its middle is, and not shown.
    #[must_use]
    pub fn is_capturing(&self) -> bool {
        self.story.is_capturing()
    }

    /// Writes `text`, which is a string or story text, to the line the story is writing, or to the text that is being taken as a value. Any other value writes nothing.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the pieces the text is written as.
    pub fn write(&mut self, text: Value) -> Result<(), NativeFault> {
        Ok(self.story.write_shown(text)?)
    }

    /// Writes a tag of the beat to the line the story is writing. `text` is the string that is the tag's text, and a value that is no string writes nothing.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the pieces the text is written as.
    pub fn show_tag(&mut self, text: Value) -> Result<(), NativeFault> {
        if let Value::String(text) = text {
            self.story.show_tag(text)?;
        }
        Ok(())
    }

    /// Writes `table` to the line the story is writing, as a display table: the table is shown with the line's beat, and its `text`, story text or a string, is the line's text. The beat copies the table when the line ends, so it shows what the table then holds, except that a table whose `text` is a string is shown as it is now.
    ///
    /// # Errors
    ///
    /// Luau's memory error where there is no memory for the text of a table whose `text` is a string. Nothing is then written.
    pub fn show(&mut self, table: TableId) -> Result<(), NativeFault> {
        Ok(self.story.show(table)?)
    }

    /// Ends the line the story is writing, as `end` says. A line that nothing is written to has no end, and a line ends once.
    pub fn end_line(&mut self, end: LineEnd) {
        self.story.end_line(end);
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::{String, ToString};
    use alloc::vec::Vec;
    use core::ptr::fn_addr_eq;

    use spark_corpus::{Code, Function, Statement};
    use spark_program::Instruction;

    use super::{
        Builtin, Counted, Library, LibraryConstant, NativeContext, NativeFault, NativeFunction,
        Parameters, Protected, ScriptError,
    };
    use crate::error::CallError;
    use crate::fixture;
    use crate::heap::{TableId, Tracking};
    use crate::value::{SurfaceValue, Value};
    use crate::vm::LineEnd;

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn ends_line(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.end_line(LineEnd::Written);
        Ok(0)
    }

    fn reads_table(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let _ = context.table(0);
        Ok(0)
    }

    fn holds(library: &Library, name: &[u8], function: NativeFunction) -> bool {
        let held = library.find(name).and_then(|id| library.builtin(id));
        held.is_some_and(|held| fn_addr_eq(held.function(), function))
    }

    #[test]
    fn a_function_is_found_by_the_name_it_is_held_under() {
        let mut library = Library::new();
        library.define("print", Builtin::new(ends_line));
        library.define("display", Builtin::new(reads_table));

        assert!(holds(&library, b"display", reads_table));
        assert!(holds(&library, b"print", ends_line));
        assert_eq!(library.find(b"warn"), None);
    }

    #[test]
    fn a_namespace_is_what_stands_before_a_dot_in_a_function_s_name() {
        let mut library = Library::new();
        library.define("math.floor", Builtin::new(ends_line));
        library.define("mathematics", Builtin::new(ends_line));
        library.define("os.date.parts", Builtin::new(ends_line));

        assert!(library.has_namespace(b"math"));
        assert!(library.has_namespace(b"os"));
        assert!(library.has_namespace(b"os.date"));
        assert!(!library.has_namespace(b"mat"));
        assert!(!library.has_namespace(b"mathematics"));
        assert!(!library.has_namespace(b"math.floor"));
        assert!(!library.has_namespace(b""));
    }

    #[test]
    fn a_name_defined_again_holds_the_later_function() {
        let mut library = Library::new();
        library.define("display", Builtin::new(ends_line));
        library.define("display", Builtin::new(reads_table));

        assert!(holds(&library, b"display", reads_table));
    }

    #[test]
    fn a_function_takes_what_a_call_writes_and_counts_unless_it_says_otherwise() {
        let plain = Builtin::new(ends_line);
        let shaped = Builtin::new(ends_line).taking(2).uncounted();

        assert_eq!(
            (plain.parameters(), plain.counted()),
            (Parameters::Written, Counted::Call)
        );
        assert_eq!(
            (shaped.parameters(), shaped.counted()),
            (Parameters::Fixed(2), Counted::Nothing)
        );
    }

    fn calling(name: &str, function: NativeFunction, code: &[Code]) -> Returned {
        let mut library = fixture::library();
        library.define(name, Builtin::new(function));
        let fails = Function::named("fails").body(&[
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Return,
        ]);
        let story = fixture::story(&[fails, fixture::main(code)]);
        fixture::called(&mut fixture::vm_with(&story, library), "main")
    }

    fn number(number: f64) -> SurfaceValue {
        SurfaceValue::Number(number)
    }

    fn arranges(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let first = context.push(Value::Number(1.0));
        context.push(Value::Number(2.0));
        context.set(first, Value::Number(10.0));
        context.set(99, Value::Number(-1.0));
        context.insert(first, Value::Number(5.0));
        let popped = context.pop();
        context.insert(99, popped);
        let held = context.slots();
        context.push(Value::Number(held as f64));
        Ok(4)
    }

    #[test]
    fn a_function_keeps_values_in_slots_after_its_arguments_and_returns_the_last_of_them() {
        let code = [
            Code::str("a"),
            Code::str("b"),
            Code::call_std("arranges", 2),
            Code::Return,
        ];

        assert_eq!(
            calling("arranges", arranges, &code),
            Ok(Vec::from([5.0, 10.0, 2.0, 5.0].map(number)))
        );
    }

    fn reads(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.arguments();
        let absent = context.argument(given).is_none() && context.value(given).is_nil();
        let table = context.table(0).is_some() && context.table(1).is_none();
        let bytes = context.bytes(context.value(1)) == Some(b"0x10");
        let read = context.number(context.value(1)) == Some(16.0);
        let named = context.type_name(context.value(0)) == "table";
        let own = context.function("reads") == Some(context.callee());
        let unknown = context.function("nowhere").is_none();
        let all = absent && table && bytes && read && named && own && unknown;
        context.truncate(0);
        let emptied = context.slots() == 0 && context.pop().is_nil();
        context.push(Value::Number(given as f64));
        context.push(Value::Bool(all && emptied));
        Ok(9)
    }

    #[test]
    fn a_function_reads_its_arguments_by_their_place_and_what_they_are() {
        let code = [
            Code::MakeTable { pairs: 0 },
            Code::str("0x10"),
            Code::call_std("reads", 2),
            Code::Return,
        ];

        assert_eq!(
            calling("reads", reads, &code),
            Ok(Vec::from([number(2.0), SurfaceValue::Bool(true)]))
        );
    }

    fn fills(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.new_table(2, 1)?;
        context.push(Value::Table(table));
        let key = context.string(b"name")?;
        context.raw_set(table, Value::Number(1.0), Value::Bool(true))?;
        context.raw_set(table, key, Value::Number(7.0))?;
        let read = context.raw_get(table, key);
        context.push(read);
        let refused = context.raw_set(table, Value::Nil, Value::Bool(true));
        let refused = refused.is_err() && context.new_table(usize::MAX, 0).is_err();
        context.freeze(table);
        let frozen = context.is_frozen(table) && context.raw_set(table, key, Value::Nil).is_err();
        context.push(Value::Bool(refused && frozen));
        Ok(3)
    }

    #[test]
    fn a_function_makes_a_table_and_reads_and_writes_it_past_its_metatable() {
        let code = [Code::call_std("fills", 0), Code::Return];
        let table = SurfaceValue::Map(Vec::from([
            (b"1"[..].into(), SurfaceValue::Bool(true)),
            (b"name"[..].into(), number(7.0)),
        ]));

        let returned = calling("fills", fills, &code).unwrap();

        assert_eq!(
            returned.get(1..),
            Some(&[number(7.0), SurfaceValue::Bool(true)][..])
        );
        assert_eq!(returned.first(), Some(&table), "{returned:?}");
    }

    fn keeps_under_no_key(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.new_table(0, 0)?;
        let _ = context.story.heap.take_dirty();
        let refused = [Value::Nil, Value::Number(f64::NAN)]
            .map(|key| context.keep(table, key, Value::Bool(true)).is_err());
        let untouched = context.story.heap.take_dirty().tables.is_empty();
        context.push(Value::Bool(refused == [true; 2] && untouched));
        Ok(1)
    }

    #[test]
    fn a_key_no_table_takes_is_refused_before_a_write_of_the_function_s_own_is_noted() {
        let code = [Code::call_std("keeps_under_no_key", 0), Code::Return];

        assert_eq!(
            calling("keeps_under_no_key", keeps_under_no_key, &code),
            Ok(Vec::from([SurfaceValue::Bool(true)]))
        );
    }

    type Write = fn(&mut NativeContext<'_>, TableId) -> Result<(), NativeFault>;

    /// Every operation by which a function changes a table that a script reaches.
    const WRITES: [Write; 6] = [
        |context, table| context.raw_set(table, Value::Number(1.0), Value::Nil),
        |context, table| context.raw_set(table, Value::Number(2.0), Value::Bool(true)),
        |context, table| context.resize_array(table, 9),
        |context, table| context.clear_table(table),
        |context, table| context.set_metatable(table, Some(table)),
        |context, table| {
            context.freeze(table);
            Ok(())
        },
    ];

    /// Makes a table for each of the writes as the script would, holds the version it has as a snapshot would, and makes the write. Returns whether each write gave its table a version of its own, left the held one as it was and is on each of the three lists.
    fn writes_while_shared(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        for write in WRITES {
            let function = context.story.heap.enter_script();
            let table = context.new_table(1, 0)?;
            context.story.heap.go_on_as(function);
            context.push(Value::Table(table));
            context.raw_set(table, Value::Number(1.0), Value::Bool(true))?;
            let heap = &mut context.story.heap;
            let shared = heap.version_of(table).unwrap();
            heap.retain_version(shared);
            heap.take_dirty();
            heap.track_writes(Tracking::On);
            heap.track_changes(Tracking::On);

            write(context, table)?;

            let heap = &mut context.story.heap;
            let held = heap.version(shared).unwrap();
            let kept = held.entries().collect::<Vec<_>>()
                == [(Value::Number(1.0), Value::Bool(true))]
                && (held.array_size(), held.metatable(), held.is_frozen()) == (1, None, false);
            let forked = heap.version_of(table) != Some(shared);
            let listed = [
                heap.take_dirty().tables,
                heap.take_written().tables,
                heap.take_changed(),
            ];
            let noted = listed.iter().all(|tables| tables.contains(&table));
            context.push(Value::Bool(kept && forked && noted));
        }
        for (slot, place) in (0..).zip(WRITES.iter().enumerate()) {
            context.set(slot, context.value(place.0 * 2 + 1));
        }
        context.truncate(WRITES.len());
        Ok(WRITES.len())
    }

    #[test]
    fn every_write_of_a_function_s_forks_a_shared_table_and_is_noted_for_the_three_who_ask() {
        let code = [Code::call_std("writes_while_shared", 0), Code::Return];

        assert_eq!(
            calling("writes_while_shared", writes_while_shared, &code),
            Ok(Vec::from([const { SurfaceValue::Bool(true) }; 6]))
        );
    }

    /// `fails_by(which)`: makes the operation of the context that `which` counts fail by itself.
    fn fails_by(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let which = context.number(context.value(0)).unwrap_or(0.0) as usize;
        let table = context.new_table(0, 0)?;
        context.push(Value::Table(table));
        if which < 5 {
            context.freeze(table);
        }
        match which {
            0 => context.raw_set(table, Value::Bool(true), Value::Nil)?,
            1 => context.resize_array(table, 1)?,
            2 => context.clear_table(table)?,
            3 => context.set_metatable(table, None)?,
            4 => context.check_writable(table)?,
            5 => context.raw_set(table, Value::Nil, Value::Nil)?,
            6 => drop(context.next_entry(table, Value::Bool(true))?),
            7 => drop(context.less(Value::Table(table), Value::Table(table))?),
            _ => drop(context.new_table(usize::MAX, 0)?),
        }
        Ok(0)
    }

    #[test]
    fn an_operation_that_fails_by_itself_gives_a_message_that_a_script_reads_alone() {
        let readonly = "attempt to modify a readonly table";
        for (which, message) in (0..).zip([
            readonly,
            readonly,
            readonly,
            readonly,
            readonly,
            "table index is nil",
            "invalid key to 'next'",
            "attempt to compare table < table",
            "table overflow",
        ]) {
            let fails = Function::named("failing").body(&[
                Code::Int(which),
                Code::call_std("fails_by", 1),
                Code::Return,
            ]);
            let code = [
                Code::get("failing"),
                Code::call_std("pcall", 1),
                Code::Return,
            ];
            let mut library = fixture::library();
            library.define("fails_by", Builtin::new(fails_by));
            let story = fixture::story(&[fails, fixture::main(&code)]);

            assert_eq!(
                fixture::called(&mut fixture::vm_with(&story, library), "main"),
                Ok(Vec::from([
                    SurfaceValue::Bool(false),
                    fixture::text(message)
                ]))
            );
        }
    }

    fn guards(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let kept = context.push(Value::Number(1.0));
        context.push(context.value(0));
        context.push(Value::Number(2.0));
        let caught = context.call_protected(1)?;
        let raised = context.pop();
        let intact = context.slots() == kept.saturating_add(1);
        context.push(Value::Bool(caught == Protected::Raised && intact));
        context.push(raised);
        Ok(2)
    }

    #[test]
    fn a_protected_call_leaves_what_was_raised_in_place_of_the_function_and_its_arguments() {
        let code = [
            Code::get("fails"),
            Code::call_std("guards", 1),
            Code::Return,
        ];

        let returned = calling("guards", guards, &code).unwrap();

        let [SurfaceValue::Bool(true), SurfaceValue::String(message)] = &returned[..] else {
            panic!("{returned:?}");
        };
        assert!(message.ends_with(b": no"), "{returned:?}");
    }

    fn overreaches(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.call(context.slots())
    }

    #[test]
    fn a_call_of_more_slots_than_the_function_has_ends_the_story() {
        let code = [
            Code::Int(0),
            Code::get("fails"),
            Code::call_std("overreaches", 1),
            Code::Return,
        ];

        assert_eq!(
            calling("overreaches", overreaches, &code),
            Err("The instruction takes 2 values off the stack, and the stack holds 1.".into())
        );
    }

    fn counts(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.arguments();
        context.push(Value::Number(given as f64));
        Ok(1)
    }

    fn fills_with_no_value(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let first = context.push(Value::Void);
        let second = context.push(Value::Number(2.0));
        context.set(second, Value::Void);
        context.insert(first, Value::Void);
        Ok(3)
    }

    fn passes_no_value(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let counts = context.function("counts");
        context.push(counts.unwrap_or(Value::Nil));
        context.push(Value::Void);
        context.call(1)
    }

    fn raises_no_value(_context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        Err(NativeFault::ScriptError(ScriptError::value(Value::Void)))
    }

    fn keeps_what_it_is_given(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.value(0);
        let table = context.new_table(0, 1)?;
        context.push(Value::Table(table));
        let key = context.string(b"held")?;
        context.raw_set(table, key, given)?;
        let held = context.raw_get(table, key);
        context.push(given);
        context.push(held);
        Ok(2)
    }

    /// What `main` returns when its body is `code` and the library holds the four functions above beside `counts`.
    fn with_plain_values(code: &[Code]) -> Returned {
        let mut library = fixture::library();
        library.define("counts", Builtin::new(counts));
        library.define("fills_with_no_value", Builtin::new(fills_with_no_value));
        library.define("passes_no_value", Builtin::new(passes_no_value));
        library.define("raises_no_value", Builtin::new(raises_no_value));
        library.define(
            "keeps_what_it_is_given",
            Builtin::new(keeps_what_it_is_given),
        );
        let story = fixture::story(&[fixture::main(code)]);
        fixture::called(&mut fixture::vm_with(&story, library), "main")
    }

    #[test]
    fn no_value_at_all_is_nil_wherever_a_function_gives_a_value() {
        let counted = |function: &str| {
            [
                Code::call_std(function, 0),
                Code::call_std("counts", 1),
                Code::Return,
            ]
        };
        let caught = [
            Code::get("raises_no_value"),
            Code::call_std("pcall", 1),
            Code::call_std("counts", 1),
            Code::Return,
        ];
        let one = |count: f64| Ok(Vec::from([number(count)]));

        assert_eq!(with_plain_values(&counted("fills_with_no_value")), one(3.0));
        assert_eq!(with_plain_values(&counted("passes_no_value")), one(1.0));
        assert_eq!(with_plain_values(&caught), one(2.0));
        assert_eq!(
            with_plain_values(&[Code::call_std("passes_no_value", 0), Code::Return]),
            one(1.0)
        );
    }

    #[test]
    fn a_reference_to_a_variable_is_the_variable_s_value_to_a_function() {
        let code = [
            Code::Int(5),
            Code::local("held"),
            Code::var_ptr("held"),
            Code::call_std("keeps_what_it_is_given", 1),
            Code::Return,
        ];

        assert_eq!(
            with_plain_values(&code),
            Ok(Vec::from([number(5.0), number(5.0)]))
        );
    }

    fn passes_on(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.push(context.value(0));
        context.call(0)
    }

    #[test]
    fn an_error_a_callback_raised_is_the_function_s_to_pass_on_and_names_where_it_was_raised() {
        let code = [
            Code::get("fails"),
            Code::call_std("passes_on", 1),
            Code::Return,
        ];
        let mut library = fixture::library();
        library.define("passes_on", Builtin::new(passes_on));
        let fails = Function::named("fails").body(&[
            Code::str("no"),
            Code::call_std("error", 1),
            Code::Return,
        ]);
        let story = fixture::story(&[fails, fixture::main(&code)]);
        let mut vm = fixture::vm_with(&story, library);

        let Err(CallError::Raised { diagnostics, .. }) = vm.call("main", &[]) else {
            panic!("the call returned");
        };

        let program = vm.program();
        let raising = program.chunks().find(|chunk| {
            let code = chunk.code();
            code.len() == 3 && matches!(code.first(), Some(Instruction::Str { .. }))
        });
        assert_eq!(diagnostics.len(), 1);
        assert_eq!(diagnostics[0].message, "no");
        assert_eq!(
            diagnostics[0].address,
            raising.map(|chunk| chunk.address(1))
        );
    }

    /// Calls its first argument, whatever that raises, and then the function that counts the calls that are running. Returns how many slots the failed call left, and the count.
    fn ignores(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.push(context.value(0));
        let _ = context.call(0);
        let left = context.slots();
        context.truncate(0);
        context.push(context.function("counts_calls").unwrap_or(Value::Nil));
        let counted = context.call(0)?;
        context.insert(0, Value::Number(left as f64));
        Ok(counted.saturating_add(1))
    }

    fn counts_calls(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let running = (0..9).take_while(|level| context.running(*level).is_some());
        let running = running.count();
        context.push(Value::Number(running as f64));
        Ok(1)
    }

    /// What `main` returns when it calls `ignores` with the function `fails`, whose body is `code`.
    fn ignoring(code: &[Code]) -> Returned {
        let mut library = fixture::library();
        library.define("ignores", Builtin::new(ignores));
        library.define("counts_calls", Builtin::new(counts_calls));
        library.define("overreaches", Builtin::new(overreaches));
        let calls = [
            Code::get("fails"),
            Code::call_std("ignores", 1),
            Code::Return,
        ];
        let fails = Function::named("fails").body(code);
        let story = fixture::story(&[fails, fixture::main(&calls)]);
        fixture::called(&mut fixture::vm_with(&story, library), "main")
    }

    #[test]
    fn a_function_that_goes_on_after_an_error_finds_its_slots_and_the_calls_as_they_were() {
        let raises = [Code::str("no"), Code::call_std("error", 1), Code::Return];

        assert_eq!(ignoring(&raises), Ok(Vec::from([number(1.0), number(3.0)])));
    }

    #[test]
    fn an_error_that_ends_the_story_ends_it_though_a_function_goes_on_after_it() {
        let aborts = [Code::call_std("overreaches", 0), Code::Return];

        assert_eq!(
            ignoring(&aborts),
            Err("The instruction takes 1 values off the stack, and the stack holds 0.".into())
        );
    }

    fn raises_after(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        context.push(context.value(0));
        let _ = context.call(0);
        Err(context.error("after"))
    }

    /// `marks(table)`: holds true under 1 of the table.
    fn marks(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if let Some(table) = context.table(0) {
            context.raw_set(table, Value::Number(1.0), Value::Bool(true))?;
        }
        Ok(0)
    }

    /// Asks twice for more slots than it has, checks that a call of `marks` then runs nothing, and raises an error of its own.
    fn overreaches_and_raises(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let _ = context.call(context.slots());
        let _ = context.call(context.slots().saturating_add(5));
        let table = context.new_table(1, 0)?;
        context.push(context.function("marks").unwrap_or(Value::Nil));
        context.push(Value::Table(table));
        assert!(context.call(1).is_err());
        assert_eq!(context.raw_get(table, Value::Number(1.0)), Value::Nil);
        Err(context.error("after"))
    }

    #[test]
    fn an_error_that_ends_the_story_is_not_caught_as_one_the_function_raised_after_it() {
        let ending = |function: &str| {
            let mut library = fixture::library();
            library.define("marks", Builtin::new(marks));
            library.define("raises_after", Builtin::new(raises_after));
            library.define(
                "overreaches_and_raises",
                Builtin::new(overreaches_and_raises),
            );
            library.define("overreaches", Builtin::new(overreaches));
            let code = [
                Code::get(function),
                Code::get("aborts"),
                Code::call_std("pcall", 2),
                Code::Return,
            ];
            let aborts =
                Function::named("aborts").body(&[Code::call_std("overreaches", 0), Code::Return]);
            let story = fixture::story(&[aborts, fixture::main(&code)]);
            fixture::called(&mut fixture::vm_with(&story, library), "main")
        };
        let short = |needed: u32, held: u32| {
            Err(alloc::format!(
                "The instruction takes {needed} values off the stack, and the stack holds {held}."
            ))
        };

        assert_eq!(ending("raises_after"), short(1, 0));
        assert_eq!(ending("overreaches_and_raises"), short(2, 1));
    }

    /// Calls its first argument with an iterator that no slot holds as the handler of its errors.
    fn hands_over_its_handler(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let counts = context.function("counts").unwrap_or(Value::Nil);
        let handler = context.new_iterator(counts, &[]).unwrap_or(Value::Nil);
        context.push(context.value(0));
        context.call_handled(0, handler)?;
        Ok(1)
    }

    #[test]
    fn a_handler_that_no_slot_holds_is_there_after_the_heap_collected() {
        let mut library = fixture::library();
        library.define("counts", Builtin::new(counts));
        library.define(
            "hands_over_its_handler",
            Builtin::new(hands_over_its_handler),
        );
        let garbage = |_| [Code::MakeTable { pairs: 0 }, Code::Pop];
        let mut wastes: Vec<Code> = (0..4096).flat_map(garbage).collect();
        wastes.extend([Code::str("no"), Code::call_std("error", 1), Code::Return]);
        let wastes = Function::named("wastes").body(&wastes);
        let code = [
            Code::get("wastes"),
            Code::call_std("hands_over_its_handler", 1),
            Code::Return,
        ];
        let story = fixture::story(&[wastes, fixture::main(&code)]);

        assert_eq!(
            fixture::called(&mut fixture::vm_with(&story, library), "main"),
            Ok(Vec::from([number(1.0)]))
        );
    }

    /// `reads_as_a_script(base, key)`: returns what a script that indexes the base reads.
    fn reads_as_a_script(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let read = context.index(context.value(0), context.value(1))?;
        context.push(read);
        Ok(1)
    }

    /// What `reads_as_a_script` returns through `pcall` for the base that `base` pushes and the key `x`, beside a function `answers` that returns its second argument.
    fn read_as_a_script(base: &[Code]) -> Returned {
        let mut library = fixture::library();
        library.define("reads_as_a_script", Builtin::new(reads_as_a_script));
        let answers = Function::named("answers").parameters(&["base", "key"]);
        let answers = answers.body(&[Code::get("key"), Code::Return]);
        let mut code = Vec::from([Code::get("reads_as_a_script")]);
        code.extend(base.iter().cloned());
        code.extend([Code::str("x"), Code::call_std("pcall", 3), Code::Return]);
        let story = fixture::story(&[answers, fixture::main(&code)]);
        fixture::called(&mut fixture::vm_with(&story, library), "main")
    }

    #[test]
    fn a_function_indexes_a_value_as_a_script_does_and_its_error_names_no_place() {
        let answered = |index: &[Code]| {
            let mut base = Vec::from([Code::MakeTable { pairs: 0 }, Code::str("__index")]);
            base.extend(index.iter().cloned());
            base.extend([
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
            ]);
            read_as_a_script(&base)
        };
        let gives = |value: SurfaceValue| Ok(Vec::from([SurfaceValue::Bool(true), value]));
        let refused = || {
            let message = fixture::text("attempt to index number with 'x'");
            Ok(Vec::from([SurfaceValue::Bool(false), message]))
        };
        let own = [Code::str("x"), Code::Int(7), Code::MakeTable { pairs: 1 }];

        assert_eq!(read_as_a_script(&own), gives(number(7.0)));
        assert_eq!(answered(&own), gives(number(7.0)));
        assert_eq!(answered(&[Code::get("answers")]), gives(fixture::text("x")));
        assert_eq!(read_as_a_script(&[Code::Int(5)]), refused());
        assert_eq!(answered(&[Code::Int(5)]), refused());
    }

    /// `reads_as_text(value)`: returns the value's text.
    fn reads_as_text(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let text = context.text(context.value(0))?;
        context.push(text);
        Ok(1)
    }

    #[test]
    fn a_tostring_that_is_no_function_raises_an_error_that_names_no_place() {
        let mut library = fixture::library();
        library.define("reads_as_text", Builtin::new(reads_as_text));
        let asks = Function::named("asks").parameters(&["handler"]).body(&[
            Code::MakeTable { pairs: 0 },
            Code::str("__tostring"),
            Code::get("handler"),
            Code::MakeTable { pairs: 1 },
            Code::call_std("setmetatable", 2),
            Code::call_std("reads_as_text", 1),
            Code::Return,
        ]);
        let gives_a_table = Function::named("gives_a_table");
        let gives_a_table = gives_a_table.body(&[Code::MakeTable { pairs: 0 }, Code::Return]);
        let raised = |handler: Code| {
            let code = [
                Code::get("asks"),
                handler,
                Code::call_std("pcall", 2),
                Code::Return,
            ];
            let functions = [asks.clone(), gives_a_table.clone(), fixture::main(&code)];
            let story = fixture::story(&functions);
            let called = fixture::called(&mut fixture::vm_with(&story, library.clone()), "main");
            let called = called.unwrap();
            let [SurfaceValue::Bool(false), SurfaceValue::String(message)] = &called[..] else {
                panic!("{called:?}");
            };
            String::from_utf8_lossy(message).into_owned()
        };

        assert_eq!(raised(Code::Int(5)), "attempt to call a number value");
        let placed = raised(Code::get("gives_a_table"));
        assert!(
            placed.ends_with(": '__tostring' must return a string"),
            "{placed}"
        );
    }

    /// `metatable_twice(value, collects, library)`: returns whether the value has one read-only metatable before and after the function `collects` ran, and whether what the metatable holds under `__index` is `library`.
    fn metatable_twice(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let given = context.value(0);
        let before = context.metatable(given);
        context.push(context.value(1));
        context.call(0)?;
        let after = context.metatable(given);
        let index = context.string(b"__index")?;
        let leads = after.map(|table| context.raw_get(table, index));
        let is_frozen = after.is_some_and(|table| context.is_frozen(table));
        context.push(Value::Bool(
            before.is_some() && before == after && is_frozen,
        ));
        let leads = leads.unwrap_or(Value::Nil) == context.value(2);
        context.push(Value::Bool(leads));
        Ok(2)
    }

    #[test]
    fn every_string_has_one_metatable_where_the_library_has_functions_for_strings() {
        let metatable = |mut library: Library| {
            library.define("metatable_twice", Builtin::new(metatable_twice));
            let garbage = |_| [Code::MakeTable { pairs: 0 }, Code::Pop];
            let mut wastes: Vec<Code> = (0..4096).flat_map(garbage).collect();
            wastes.extend([Code::Void, Code::Return]);
            let wastes = Function::named("wastes").body(&wastes);
            let code = [
                Code::str("a"),
                Code::get("wastes"),
                Code::get("string"),
                Code::call_std("metatable_twice", 3),
                Code::Return,
            ];
            let story = fixture::story(&[wastes, fixture::main(&code)]);
            fixture::called(&mut fixture::vm_with(&story, library), "main")
        };
        let held = |held| Ok(Vec::from([held, true].map(SurfaceValue::Bool)));
        let mut with_strings = fixture::library();
        with_strings.define("string.x", Builtin::new(counts));

        assert_eq!(metatable(fixture::library()), held(false));
        assert_eq!(metatable(with_strings), held(true));
    }

    fn names_itself(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let name = context.name().unwrap_or("nobody").to_string();
        let name = context.string(name.as_bytes())?;
        context.push(name);
        Ok(1)
    }

    #[test]
    fn an_error_calls_a_function_by_the_last_part_of_its_name_and_the_compiler_s_own_by_none() {
        for (name, called) in [
            ("names", "names"),
            ("library.names", "names"),
            ("outer.inner.names", "names"),
            ("__method_names", "names"),
            ("__names", "nobody"),
        ] {
            let code = [Code::call_std(name, 0), Code::Return];

            assert_eq!(
                calling(name, names_itself, &code),
                Ok(Vec::from([fixture::text(called)])),
                "{name}"
            );
        }
    }

    /// `blames(level)`: raises `no` from the call that the level counts to.
    fn blames(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let level = context.number(context.value(0)).unwrap_or(0.0) as usize;
        Err(context.error_from(level, b"no"))
    }

    /// What `main` catches for an error that `blames` raises from `level`, where `main` has `pcall` call `outer` on its third statement, `outer` calls `inner` through `passes_on` on its second, and `inner` calls `blames` on its only one. The three functions stand one after another in the program's source.
    fn blamed_at(level: i32) -> (SurfaceValue, [SurfaceValue; 3]) {
        let inner = Function::named("inner").body(&[
            Code::Int(level),
            Code::call_std("blames", 1),
            Code::Return,
        ]);
        let nothing = Statement::new(&[Code::Nil, Code::Pop]);
        let outer = Function::named("outer").statements(&[
            nothing.clone(),
            Statement::new(&[
                Code::get("inner"),
                Code::call_std("passes_on", 1),
                Code::Return,
            ]),
        ]);
        let main = Function::named("main").statements(&[
            nothing.clone(),
            nothing,
            Statement::new(&[
                Code::get("outer"),
                Code::call_std("pcall", 1),
                Code::Unpack(2),
                Code::Pop,
                Code::Return,
            ]),
        ]);
        let mut library = fixture::library();
        library.define("blames", Builtin::new(blames));
        library.define("passes_on", Builtin::new(passes_on));
        let mut vm = fixture::vm_with(&fixture::story(&[inner, outer, main]), library);

        let caught = fixture::called(&mut vm, "main").unwrap();

        let calling = |call: usize| {
            let chunks = vm.program().chunks();
            let calls = chunks.filter_map(|chunk| {
                let calls =
                    |instruction: &&Instruction| matches!(instruction, Instruction::CallStd { .. });
                let index = chunk.code().iter().position(|each| calls(&each))?;
                Some(chunk.address(u32::try_from(index).unwrap()))
            });
            calls.collect::<Vec<_>>()[call]
        };
        let at = [0, 1, 2].map(|call| fixture::caught_at(&vm, calling(call), "no"));
        (caught[0].clone(), at)
    }

    #[test]
    fn a_level_counts_the_calls_that_are_running_and_names_the_place_of_one_of_the_script_s() {
        let bare = fixture::text("no");
        let (caught, [inner, outer, main]) = blamed_at(1);
        assert_eq!(caught, inner);
        assert_ne!(inner, outer);
        assert_ne!(outer, main);

        assert_eq!(blamed_at(0).0, bare);
        assert_eq!(
            blamed_at(2).0,
            bare,
            "`passes_on` is a function of the library"
        );
        assert_eq!(blamed_at(3).0, outer);
        assert_eq!(blamed_at(4).0, bare, "`pcall` is a function of the library");
        assert_eq!(blamed_at(5).0, main);
        assert_eq!(blamed_at(6).0, bare);
        assert_eq!(blamed_at(99).0, bare);
    }

    #[test]
    fn a_level_passes_over_a_function_that_only_the_compiler_calls() {
        let inner = Function::named("inner").body(&[
            Code::Int(2),
            Code::call_std("blames", 1),
            Code::Return,
        ]);
        let main = fixture::main(&[
            Code::get("inner"),
            Code::call_std("__passes_on", 1),
            Code::Return,
        ]);
        let guarded = Function::named("guarded").body(&[
            Code::get("main"),
            Code::call_std("pcall", 1),
            Code::Unpack(2),
            Code::Pop,
            Code::Return,
        ]);
        let mut library = fixture::library();
        library.define("blames", Builtin::new(blames));
        library.define("__passes_on", Builtin::new(passes_on));
        let mut vm = fixture::vm_with(&fixture::story(&[inner, main, guarded]), library);

        let caught = fixture::called(&mut vm, "guarded").unwrap();

        let passing = fixture::address_where(&vm, |instruction| {
            matches!(instruction, Instruction::GetVar(_))
        });
        assert_eq!(caught, [fixture::caught_at(&vm, passing, "no")]);
    }

    fn says(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let text = context.text(context.value(0))?;
        let text = context.bytes(text).unwrap_or_default().to_vec();
        context.log(&text)?;
        context.warn(b"mind")?;
        Ok(0)
    }

    #[test]
    fn a_printed_line_reaches_the_host_with_its_place_and_the_warnings_since_the_last() {
        let code = [
            Code::Num(1e-7),
            Code::call_std("says", 1),
            Code::Pop,
            Code::str("b"),
            Code::call_std("says", 1),
            Code::Return,
        ];
        let mut library = fixture::library();
        library.define("says", Builtin::new(says));
        let mut vm = fixture::vm_with(&fixture::story(&[fixture::main(&code)]), library);

        let called = vm.call("main", &[]).unwrap();
        vm.call("main", &[]).unwrap();

        assert_eq!(called.diagnostics.len(), 2);
        let first = fixture::address_where(&vm, |instruction| {
            matches!(instruction, Instruction::CallStd { .. })
        });
        let printed = &vm.host_mut().printed;
        let [one, two, again, _] = printed.as_slice() else {
            panic!("{printed:?}");
        };
        assert_eq!(one, &("1e-07".into(), Some(first), Vec::new()));
        assert_eq!((two.0.as_str(), &two.2), ("b", &Vec::from(["mind".into()])));
        assert_eq!(again, one, "a warning is no later operation's");
    }

    fn draws_twice(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        if let Some(seed) = context.number(context.value(0)) {
            context.seed(seed as i64);
        }
        let drawn = [context.draw(), context.draw()];
        for drawn in drawn {
            context.push(Value::Number(f64::from(drawn)));
        }
        Ok(2)
    }

    #[test]
    fn a_draw_follows_from_the_seed_and_counts_among_the_operation_s_draws() {
        let code = [Code::Int(1), Code::call_std("draws_twice", 1), Code::Return];
        let mut library = fixture::library();
        library.define("draws_twice", Builtin::new(draws_twice));
        let mut vm = fixture::vm_with(&fixture::story(&[fixture::main(&code)]), library);

        for _ in 0..2 {
            let called = vm.call("main", &[]).unwrap();

            assert_eq!(called.values, [number(48_271.0), number(182_654_065.0)]);
            assert_eq!(called.draws, 2);
        }
    }

    #[test]
    fn a_library_names_its_functions_and_its_constants_in_order() {
        let mut library = Library::new();
        library.define("b.c", Builtin::new(ends_line));
        library.define("a", Builtin::new(ends_line));
        library.define_constant("b.pi", LibraryConstant::Number(3.0));
        library.define_constant("b.e", LibraryConstant::Number(2.0));
        library.define_constant("b.pi", LibraryConstant::Number(3.5));

        assert_eq!(library.functions().collect::<Vec<_>>(), ["a", "b.c"]);
        assert_eq!(
            library.constants().collect::<Vec<_>>(),
            [
                ("b.e", LibraryConstant::Number(2.0)),
                ("b.pi", LibraryConstant::Number(3.5))
            ]
        );
        library.define_constant("limits.most", LibraryConstant::Number(9.0));
        assert!(library.holds_value(b"b.pi") && library.holds_value(b"b"));
        assert!(library.holds_value(b"limits") && !library.holds_value(b"limit"));
        assert!(!library.holds_value(b"a") && !library.holds_value(b"b.c"));
    }
}
