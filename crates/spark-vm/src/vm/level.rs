//! The calls that are running, and how a level counts to one of them.
//!
//! Luau numbers the calls that are running from the newest: level 0 is the library function that asks, level 1 what called it, and so on down. Here they stand in two lists, the frames of the script and the functions of the library (a [`Callee`] for each). A library function notes how many frames stood when it was called, so the frames above that number belong to what it called back, and the two lists read as one. A frame notes the instruction that pushed it, which is what the code beneath it is executing.

use alloc::vec::Vec;

use spark_program::{Address, Place, SymbolId, SymbolKind};

use super::Story;
use crate::native::{Described, Running, RunsAs, Source};
use crate::value::Value;

/// What the name of a built-in method begins with in the library.
const METHOD: &str = "__method_";

/// What the name of a function that no script calls by name begins with in the library.
const UNNAMED: &str = "__";

/// A library function that is running.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Callee {
    /// The value that was called to reach the function: the function itself, or the iterator whose step it is.
    pub(crate) value: Value,
    /// How many frames the call stack held when it was called.
    pub(crate) depth: usize,
}

/// One of the calls that are running.
#[derive(Clone, Copy, Debug)]
enum Call {
    /// The library function reached by calling this value.
    Library(Value),
    /// Code of the script.
    Script {
        /// The frame it runs in, counted from 1 at the bottom of the call stack.
        frame: usize,
        /// The instruction it is executing.
        address: Address,
    },
}

impl Story {
    /// The call that `level` counts to from the library function that is running, which is level 0. `None` past the first call.
    pub(crate) fn running_call(&self, level: usize) -> Option<Running> {
        self.calls().nth(level).map(|call| match call {
            Call::Library(_) => Running::Library,
            Call::Script { address, .. } => Running::Script { address },
        })
    }

    /// The calls that are running, the newest first, as [`Story::running_call`] counts them.
    fn calls(&self) -> impl Iterator<Item = Call> + '_ {
        let mut depth = self.frames.depth();
        let mut executing = self.running;
        let mut callees = self.callees.iter().rev().peekable();
        core::iter::from_fn(move || {
            while depth > 0 || callees.peek().is_some() {
                if let Some(callee) = callees.next_if(|callee| callee.depth >= depth) {
                    if self.called_name(callee.value).is_some() {
                        return Some(Call::Library(callee.value));
                    }
                    continue;
                }
                let call = Call::Script {
                    frame: depth,
                    address: executing?,
                };
                executing = self.frames.called_at(depth);
                depth = depth.saturating_sub(1);
                return Some(call);
            }
            None
        })
    }

    /// What a script that asks is told of the call that `level` counts to, whose line is the one it stands at. `None` past the first call.
    pub(crate) fn described_call(&self, level: usize) -> Option<Described> {
        self.described_calls(level).next()
    }

    /// What a script that asks is told of each call from the one that `level` counts to on, as [`Story::described_call`] gives it.
    pub(crate) fn described_calls(&self, level: usize) -> impl Iterator<Item = Described> + '_ {
        let calls = self.calls().skip(level);
        calls.filter_map(|call| self.described_as(call))
    }

    fn described_as(&self, call: Call) -> Option<Described> {
        match call {
            Call::Library(callee) => self.described(callee),
            Call::Script { frame, address } => {
                let frame = self.frames.numbered(frame)?;
                let source = self.source_at(address).unwrap_or_default();
                let symbol = frame.symbol.or_else(|| self.flow_at(address));
                let function = match (frame.closure, symbol) {
                    (Some(closure), _) => Some(Value::Closure(closure)),
                    (None, Some(symbol)) => {
                        let kind = self.program.definition(symbol).and_then(|held| held.kind);
                        (kind == Some(SymbolKind::Function)).then(|| self.flow_value(symbol))
                    }
                    (None, None) => None,
                };
                if let Some(described) = function.and_then(|function| self.described(function)) {
                    return Some(Described {
                        runs: RunsAs::Function(source),
                        ..described
                    });
                }
                let label = symbol.and_then(|symbol| self.program.shown_label(symbol));
                Some(Described {
                    function: Value::Nil,
                    name: label.filter(|label| !label.is_empty()),
                    runs: RunsAs::Flow(source),
                    parameters: 0,
                    variadic: false,
                })
            }
        }
    }

    /// What a script that asks is told of the function `function`, whose line is the one it begins at. `None` for a value that is no function.
    pub(crate) fn described(&self, function: Value) -> Option<Described> {
        let Some(entered) = self.entered(function) else {
            let step = matches!(function, Value::Builtin(_) | Value::Iterator(_));
            return step.then(|| Described {
                function,
                name: self
                    .called_name(function)
                    .map(|name| name.as_bytes().to_vec()),
                runs: RunsAs::Library,
                parameters: 0,
                variadic: true,
            });
        };
        let begins = self.program.definition(entered.symbol);
        let begins = begins.and_then(|definition| definition.entry);
        let source = begins.and_then(|entry| self.source_at(entry));
        Some(Described {
            function,
            name: self
                .program
                .written_name(entered.symbol)
                .map(<[u8]>::to_vec),
            runs: RunsAs::Function(source.unwrap_or_default()),
            parameters: entered.fixed,
            variadic: entered.target.variadic,
        })
    }

    /// The scene, the branch or the function whose body the instruction at `address` stands in, or `None` for one that stands in none.
    fn flow_at(&self, address: Address) -> Option<SymbolId> {
        match self.program.holder(address.chunk())?.0.place() {
            Place::Flow { symbol, .. } => Some(symbol),
            Place::Block { flow, .. } => flow,
            Place::Declarations { .. } => None,
        }
    }

    /// The script and the line that the instruction at `address` stands at.
    pub(super) fn source_at(&self, address: Address) -> Option<Source> {
        let location = self.program.location_of(address)?;
        let file = location.script.rsplit(|byte| *byte == b'/').next();
        let name = file.and_then(|file| file.split(|byte| *byte == b'.').next());
        Some(Source {
            script: Vec::from(name.unwrap_or_default()),
            line: location.start_line.saturating_add(1),
        })
    }

    /// The name that an error calls the library function `callee` by, or `None` for one that no script names.
    pub(crate) fn called_name(&self, callee: Value) -> Option<&str> {
        let name = self.library_name(callee)?;
        let member = name.rsplit('.').next().unwrap_or(name);
        let method = member.strip_prefix(METHOD);
        method.or_else(|| (!member.starts_with(UNNAMED)).then_some(member))
    }

    /// The name the library holds the library function `callee` under, or `None` for a value that is none.
    pub(crate) fn library_name(&self, callee: Value) -> Option<&str> {
        let function = match callee {
            Value::Builtin(function) => function,
            Value::Iterator(iterator) => self.heap.iterator(iterator)?.step(),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => return None,
        };
        self.library.name(function)
    }
}
