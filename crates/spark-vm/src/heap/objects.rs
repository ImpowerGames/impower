//! The objects a value names that are neither strings nor tables: closures, iterators and userdata.
//!
//! Each is made whole and never changes afterwards. What changes in a story is a table or a captured variable's cell, and a [`Closure`] holds its captured variables as the ids of their cells, so two closures that captured one variable share its cell.

use alloc::boxed::Box;
use alloc::vec::Vec;

use super::{CellId, TableId};
use crate::native::BuiltinId;
use crate::value::{SymbolRef, Value};

/// A function of the script, with the variables it captured.
///
/// ```
/// use spark_vm::heap::{Closure, Heap};
/// use spark_vm::value::{SymbolRef, Value};
///
/// let mut heap = Heap::new();
/// let counter = heap.new_cell(Value::Number(0.0));
/// let function = SymbolRef::new(3, 0);
///
/// let first = heap.new_closure(Closure::new(function, 1, vec![counter]));
/// let second = heap.new_closure(Closure::new(function, 1, vec![counter]));
/// heap.set_cell(counter, Value::Number(1.0));
///
/// assert_ne!(first, second);
/// let captured = heap.closure(second).map(|closure| closure.captures().to_vec());
/// assert_eq!(captured, Some(vec![counter]));
/// assert_eq!(heap.cell(counter), Some(Value::Number(1.0)));
/// ```
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Closure {
    function: SymbolRef,
    arity: u32,
    captures: Box<[CellId]>,
}

impl Closure {
    /// A closure over the function `function`, which takes `arity` arguments before its captured variables are bound, and captured `captures` in the order the function binds them.
    #[must_use]
    pub fn new(function: SymbolRef, arity: u32, captures: Vec<CellId>) -> Self {
        Self {
            function,
            arity,
            captures: captures.into_boxed_slice(),
        }
    }

    /// The function the closure runs.
    #[must_use]
    pub const fn function(&self) -> SymbolRef {
        self.function
    }

    /// Has the closure run the function that `renumber` gives for its own.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        self.function = renumber(self.function);
    }

    /// How many arguments the function takes before its captured variables are bound.
    #[must_use]
    pub const fn arity(&self) -> u32 {
        self.arity
    }

    /// The cells of the variables the closure captured, in the order the function binds them.
    #[must_use]
    pub fn captures(&self) -> &[CellId] {
        &self.captures
    }
}

/// An iterator that a library function made: the library function that takes each step, and the values it steps over.
#[derive(Clone, Debug, PartialEq)]
pub struct NativeIterator {
    step: BuiltinId,
    state: Box<[Value]>,
}

impl NativeIterator {
    /// The values the iterator keeps, to change.
    pub(super) fn state_mut(&mut self) -> &mut [Value] {
        &mut self.state
    }

    /// An iterator that `step` advances over `state`.
    #[must_use]
    pub fn new(step: BuiltinId, state: Vec<Value>) -> Self {
        Self {
            step,
            state: state.into_boxed_slice(),
        }
    }

    /// The library function that takes each step.
    #[must_use]
    pub const fn step(&self) -> BuiltinId {
        self.step
    }

    /// The values the iterator steps over.
    #[must_use]
    pub fn state(&self) -> &[Value] {
        &self.state
    }
}

/// A userdata, which `newproxy` makes: a value with an identity of its own and, when it was asked for one, a metatable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Userdata {
    metatable: Option<TableId>,
}

impl Userdata {
    /// A userdata with the metatable `metatable`, or with none.
    #[must_use]
    pub const fn new(metatable: Option<TableId>) -> Self {
        Self { metatable }
    }

    /// The userdata's metatable, or `None` when it has none.
    #[must_use]
    pub const fn metatable(&self) -> Option<TableId> {
        self.metatable
    }
}
