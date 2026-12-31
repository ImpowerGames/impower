//! What a value is to the script: its type, its metatable and the metamethods an operation asks it for.
//!
//! An [`Event`] is one operation a metatable can answer, and [`Metanames`] holds the name of each as a string of the story's heap, made once, so that asking a metatable for a metamethod is one lookup by a key the story already has.

use alloc::vec::Vec;

use super::Story;
use super::globals::referred;
use crate::heap::{Heap, Marker, StringId, TableId, Trace};
use crate::num::read_number;
use crate::value::Value;

/// An operation a metatable can answer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Event {
    /// Reading a key the value has no entry for.
    Index,
    /// Writing a key the value has no entry for.
    NewIndex,
    /// Calling the value.
    Call,
    /// Calling a method of the value by name.
    NameCall,
    /// `+`.
    Add,
    /// `-`.
    Subtract,
    /// `*`.
    Multiply,
    /// `/`.
    Divide,
    /// `//`.
    FloorDivide,
    /// `%`.
    Modulo,
    /// `^`.
    Power,
    /// Unary `-`.
    Negate,
    /// `..`.
    Concat,
    /// `#`.
    Length,
    /// `==`.
    Equal,
    /// `<`.
    Less,
    /// `<=`.
    LessOrEqual,
    /// Writing the value as text.
    ToString,
}

impl Event {
    /// Every event, in the order [`Metanames`] holds their names.
    const ALL: [Self; 18] = [
        Self::Index,
        Self::NewIndex,
        Self::Call,
        Self::NameCall,
        Self::Add,
        Self::Subtract,
        Self::Multiply,
        Self::Divide,
        Self::FloorDivide,
        Self::Modulo,
        Self::Power,
        Self::Negate,
        Self::Concat,
        Self::Length,
        Self::Equal,
        Self::Less,
        Self::LessOrEqual,
        Self::ToString,
    ];

    /// The key a metatable holds the event's metamethod under.
    pub(crate) const fn key(self) -> &'static str {
        match self {
            Self::Index => "__index",
            Self::NewIndex => "__newindex",
            Self::Call => "__call",
            Self::NameCall => "__namecall",
            Self::Add => "__add",
            Self::Subtract => "__sub",
            Self::Multiply => "__mul",
            Self::Divide => "__div",
            Self::FloorDivide => "__idiv",
            Self::Modulo => "__mod",
            Self::Power => "__pow",
            Self::Negate => "__unm",
            Self::Concat => "__concat",
            Self::Length => "__len",
            Self::Equal => "__eq",
            Self::Less => "__lt",
            Self::LessOrEqual => "__le",
            Self::ToString => "__tostring",
        }
    }

    /// The event's name as an error says it: its key without the underscores.
    pub(crate) fn name(self) -> &'static str {
        self.key().trim_start_matches('_')
    }
}

/// The key of each event's metamethod, as a string of one story's heap.
#[derive(Clone, Debug)]
pub(crate) struct Metanames {
    keys: Vec<StringId>,
}

impl Metanames {
    /// The keys, interned in `heap`.
    pub(crate) fn new(heap: &mut Heap) -> Self {
        let keys = Event::ALL.map(|event| heap.intern(event.key().as_bytes()));
        Self {
            keys: Vec::from(keys),
        }
    }

    /// The key a metatable holds the metamethod of `event` under.
    fn key(&self, event: Event) -> Option<Value> {
        let place = Event::ALL.iter().position(|each| *each == event)?;
        self.keys.get(place).copied().map(Value::String)
    }
}

impl Trace for Metanames {
    fn trace(&self, marker: &mut Marker<'_>) {
        for key in &self.keys {
            marker.string(*key);
        }
    }
}

impl Story {
    /// What Luau's `type` calls `value`. Story text is a table to a script, a reference to a scene or a function is a function, and several values held at once are the first of them.
    pub(crate) fn type_name(&self, value: Value) -> &'static str {
        match self.heap.single(value) {
            Value::Nil | Value::Void | Value::Tuple(_) | Value::Tag(_) => "nil",
            Value::Bool(_) => "boolean",
            Value::Number(_) => "number",
            Value::String(_) => "string",
            Value::Text(_) | Value::Table(_) => "table",
            Value::Closure(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::VarPtr(_) => "function",
            Value::Userdata(_) => "userdata",
        }
    }

    /// `value` as a library function holds it, which is one value that a script can hold: no value at all is nil, several values held at once are the first of them, a choice's tag is nil, and a reference to a variable is what the variable holds, read through whatever variable it was bound to.
    pub(crate) fn plain(&self, value: Value) -> Value {
        let mut held = self.heap.single(value);
        if let Value::VarPtr(cell) = held {
            let referred = self.heap.cell(referred(&self.heap, cell));
            held = self.heap.single(referred.unwrap_or(Value::Nil));
        }
        if matches!(held, Value::VarPtr(_) | Value::Tag(_)) {
            Value::Nil
        } else {
            held
        }
    }

    /// Whether `value` is a function: one of the script's, one of the library's, or an iterator a library function made.
    pub(super) const fn is_function(&self, value: Value) -> bool {
        matches!(
            value,
            Value::Closure(_) | Value::Symbol(_) | Value::Builtin(_) | Value::Iterator(_)
        )
    }

    /// The metatable of `value`, or `None` when it has none. A table and a userdata can have one.
    pub(crate) fn metatable(&self, value: Value) -> Option<TableId> {
        match value {
            Value::Table(table) => self.heap.table(table)?.metatable(),
            Value::Userdata(userdata) => self.heap.userdata(userdata)?.metatable(),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::String(_)
            | Value::Text(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::VarPtr(_) => None,
        }
    }

    /// The metamethod that the metatable of `value` holds for `event`, or `None` when the value has no metatable or the metatable holds nil there. The metatable's own entry is read.
    pub(super) fn metamethod(&self, value: Value, event: Event) -> Option<Value> {
        let metatable = self.heap.table(self.metatable(value)?)?;
        let handler = metatable.get(self.metanames.key(event)?);
        (!handler.is_nil()).then_some(handler)
    }

    /// The metamethod that [`Story::metamethod`] gives, for an operation whose result depends on it: the value and its metatable are read. What the table of globals does not hold is looked for behind it, and is noted by its name alone while the metatable there is the one the table begins with, since a script that gives it another changes every such name.
    pub(super) fn asked_metamethod(&mut self, value: Value, event: Event) -> Option<Value> {
        let is_name = event == Event::Index
            && self.globals.gives_library()
            && matches!(value, Value::Table(table) if self.globals.is_table(table));
        if !is_name {
            self.note_metatable(value);
        }
        self.metamethod(value, event)
    }

    /// The number `value` is, or reads as when it is a string, as an arithmetic operator takes it. `None` for any other value.
    pub(crate) fn number_of(&self, value: Value) -> Option<f64> {
        match value {
            Value::Number(number) => Some(number),
            Value::String(string) => read_number(self.heap.string(string)?),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{Event, Metanames};
    use crate::heap::Heap;
    use crate::value::Value;

    #[test]
    fn an_event_is_named_by_its_key_without_the_underscores() {
        assert_eq!(Event::FloorDivide.key(), "__idiv");
        assert_eq!(Event::FloorDivide.name(), "idiv");
        assert_eq!(Event::Negate.name(), "unm");
    }

    #[test]
    fn each_event_has_its_own_key_in_the_heap() {
        let mut heap = Heap::new();
        let names = Metanames::new(&mut heap);

        let index = Value::String(heap.intern(b"__index"));
        let less = Value::String(heap.intern(b"__lt"));

        assert_eq!(names.key(Event::Index), Some(index));
        assert_eq!(names.key(Event::Less), Some(less));
    }
}
