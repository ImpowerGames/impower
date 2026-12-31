//! What a debugger reads of a story.
//!
//! A [`Variable`] is one variable with what it holds, where a table and a function stay the ones they are and cross as their ids, so a caller can go on to read the table's entries. A [`VariableScope`] says whose variables are asked for.

use alloc::boxed::Box;

use crate::refs::ValueRef;

/// Whose variables a caller asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[non_exhaustive]
pub enum VariableScope {
    /// The story's globals.
    Globals,
}

/// One variable of a story.
#[derive(Clone, Debug, PartialEq)]
pub struct Variable {
    /// The variable's name.
    pub name: Box<[u8]>,
    /// What it holds.
    pub value: ValueRef,
}

/// Whether the compiler made `name` for a variable of its own, which no author wrote: a `$` stands in it after its first byte.
pub(crate) fn is_made_by_compiler(name: &[u8]) -> bool {
    name.iter().skip(1).any(|byte| *byte == b'$')
}
