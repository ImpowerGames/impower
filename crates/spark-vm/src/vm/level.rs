//! The calls that are running, and how a level counts to one of them.
//!
//! Luau numbers the calls that are running from the newest: level 0 is the library function that asks, level 1 what called it, and so on down. Here they stand in two lists, the frames of the script and the functions of the library ([`Running`] in [`Story`]'s `callees`). A library function notes how many frames stood when it was called, so the frames above that number belong to what it called back, and the two lists read as one. A frame notes the instruction that pushed it, which is what the code beneath it is executing.

use alloc::vec::Vec;

use spark_program::Address;

use super::Story;
use crate::error::Diagnostic;
use crate::native::Running;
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

impl Story {
    /// The call that `level` counts to from the library function that is running, which is level 0. `None` past the first call.
    pub(crate) fn running_call(&self, level: usize) -> Option<Running> {
        let mut left = level;
        let mut depth = self.frames.depth();
        let mut executing = self.running;
        let mut callees = self.callees.iter().rev().peekable();
        while depth > 0 || callees.peek().is_some() {
            let call = if let Some(callee) = callees.next_if(|callee| callee.depth >= depth) {
                if self.called_name(callee.value).is_none() {
                    continue;
                }
                Running::Library
            } else {
                let address = executing?;
                executing = self.frames.called_at(depth);
                depth = depth.saturating_sub(1);
                Running::Script { address }
            };
            if left == 0 {
                return Some(call);
            }
            left = left.saturating_sub(1);
        }
        None
    }

    /// The name that an error calls the library function `callee` by, or `None` for one that no script names.
    pub(crate) fn called_name(&self, callee: Value) -> Option<&str> {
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
            | Value::Userdata(_)
            | Value::VarPtr(_) => return None,
        };
        let name = self.library.name(function)?;
        let member = name.rsplit('.').next().unwrap_or(name);
        let method = member.strip_prefix(METHOD);
        method.or_else(|| (!member.starts_with(UNNAMED)).then_some(member))
    }

    /// What a line the script prints now is given beside its text: the instruction that is executing, and the warnings raised since the last line, which no later line is given.
    pub(crate) fn logged(&mut self) -> (Option<Address>, Vec<Diagnostic>) {
        (self.running, core::mem::take(&mut self.unlogged))
    }
}
