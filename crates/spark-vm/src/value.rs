//! The values a running story computes with.
//!
//! A [`Value`] is 16 bytes and `Copy`: a number and a boolean are in the value itself, and a string, story text, a table and every other object are each an id into the VM's [`Heap`](crate::heap::Heap), so the stack and a table's entries hold values and never the objects themselves. Each kind of value is a variant of its own, so no table stands for a function, an iterator or a userdata. A [`SurfaceValue`] is the other form, plain data that owns everything it holds and leaves the VM.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::{CellId, ClosureId, IteratorId, StringId, TableId, TextId, TupleId, UserdataId};
use crate::native::BuiltinId;

/// The key under which the plain form of a story-text part holds what kind of part it is.
pub(crate) const PART_KIND: &[u8] = b"kind";

/// The kind of a text part, and the key under which its plain form holds the text.
pub(crate) const PART_TEXT: &[u8] = b"text";

/// A value on the stack, in a variable or in a table.
///
/// Two values are equal as Luau's `rawequal` holds them. Numbers are compared as numbers, so NaN equals nothing and negative zero equals zero. Every other value is compared by what it names: a string equals the string of the same bytes, because a heap holds a string once, and a table equals itself alone.
///
/// ```
/// use spark_vm::heap::{Heap, Table};
/// use spark_vm::value::Value;
///
/// let mut heap = Heap::new();
/// let text = Value::String(heap.intern(b"text"));
/// let table = Value::Table(heap.new_table(Table::new()));
///
/// assert_eq!(text, Value::String(heap.intern(b"text")));
/// assert_ne!(table, Value::Table(heap.new_table(Table::new())));
/// assert_eq!(Value::Number(0.0), Value::Number(-0.0));
/// assert_ne!(Value::Number(f64::NAN), Value::Number(f64::NAN));
/// assert_ne!(Value::Number(1.0), Value::String(heap.intern(b"1")));
/// ```
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Value {
    /// Nil.
    Nil,
    /// No value at all, which a call that returned nothing leaves. It is nil wherever one value is taken.
    Void,
    /// A boolean.
    Bool(bool),
    /// A number. There is one kind of number, a 64-bit float.
    Number(f64),
    /// A string: bytes, which the heap holds once.
    String(StringId),
    /// Story text: the parts of what a line shows, which no script can change.
    Text(TextId),
    /// A table.
    Table(TableId),
    /// A function of the script with the variables it captured.
    Closure(ClosureId),
    /// Several values at once: what a call returned, or what `...` holds.
    Tuple(TupleId),
    /// A function, scene, branch or label of the program, by its symbol.
    Symbol(SymbolRef),
    /// A function of the library.
    Builtin(BuiltinId),
    /// An iterator that a library function made.
    Iterator(IteratorId),
    /// A userdata, which `newproxy` makes.
    Userdata(UserdataId),
    /// A reference to a variable: the cell of a variable that a closure captured or a call passed by reference.
    VarPtr(CellId),
}

/// Holds a value to 16 bytes at compile time: the array's length is the size of a value.
const _: [(); 16] = [(); size_of::<Value>()];

impl Value {
    /// Whether the value is nil.
    #[must_use]
    pub const fn is_nil(self) -> bool {
        matches!(self, Self::Nil)
    }

    /// The value as one value: nil for no value at all, and otherwise itself.
    #[must_use]
    pub const fn or_nil(self) -> Self {
        if matches!(self, Self::Void) {
            Self::Nil
        } else {
            self
        }
    }
}

/// A symbol of a program, which is what one chunk names something another defines by: a function, a scene, a branch or a label.
///
/// A symbol's number belongs to one generation of the program's tables, so the value holds both, and a later generation finds the symbol by the two.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct SymbolRef {
    symbol: u32,
    generation: u32,
}

impl SymbolRef {
    /// The symbol numbered `symbol` in the generation `generation` of a program's tables.
    #[must_use]
    pub const fn new(symbol: u32, generation: u32) -> Self {
        Self { symbol, generation }
    }

    /// The symbol's number in its generation.
    #[must_use]
    pub const fn symbol(self) -> u32 {
        self.symbol
    }

    /// The generation of the program's tables that the number belongs to.
    #[must_use]
    pub const fn generation(self) -> u32 {
        self.generation
    }
}

/// One piece of what a line shows.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StoryPart {
    /// Text the script wrote, as its bytes.
    Text {
        /// The text.
        text: Box<[u8]>,
    },
}

/// Adds `part` to the end of `parts`, where text that follows text joins it and empty text adds nothing.
pub(crate) fn append_part(parts: &mut Vec<StoryPart>, part: &StoryPart) {
    let StoryPart::Text { text } = part;
    match parts.last_mut() {
        _ if text.is_empty() => {}
        Some(StoryPart::Text { text: last }) => {
            *last = [&**last, &**text].concat().into_boxed_slice()
        }
        None => parts.push(part.clone()),
    }
}

/// The text a text part shows: its bytes without the backslashes that escape, each of which is taken out with the byte after it kept as it is. A backslash the text ends with shows nothing.
pub(crate) fn shown_text(text: &[u8]) -> Vec<u8> {
    let mut shown = Vec::with_capacity(text.len());
    let mut escaped = false;
    for byte in text {
        if escaped || *byte != b'\\' {
            shown.push(*byte);
            escaped = false;
        } else {
            escaped = true;
        }
    }
    shown
}

/// The parts of story text as they show: each text part with its escapes read, where text that follows text joins it and text that shows nothing is no part. Two story texts whose shown parts are equal show the same.
pub(crate) fn shown_parts(parts: &[StoryPart]) -> Vec<StoryPart> {
    let mut shown = Vec::new();
    for part in parts {
        let StoryPart::Text { text } = part;
        let text = shown_text(text).into_boxed_slice();
        append_part(&mut shown, &StoryPart::Text { text });
    }
    shown
}

/// The part that shows `text` as it is written: a text part whose backslashes are doubled, so that none of them escapes the byte after it. A string or a number that joins story text becomes this part.
pub(crate) fn value_part(text: &[u8]) -> StoryPart {
    let mut written = Vec::with_capacity(text.len());
    for byte in text {
        if *byte == b'\\' {
            written.push(b'\\');
        }
        written.push(*byte);
    }
    StoryPart::Text {
        text: written.into_boxed_slice(),
    }
}

/// A value copied out of the VM as plain data, or to be copied in.
///
/// [`Heap::copy_out`](crate::heap::Heap::copy_out) and [`Heap::copy_in`](crate::heap::Heap::copy_in) say what each value becomes.
#[derive(Clone, Debug, PartialEq)]
pub enum SurfaceValue {
    /// Nil.
    Nil,
    /// A boolean.
    Bool(bool),
    /// A number.
    Number(f64),
    /// A string's bytes.
    String(Box<[u8]>),
    /// The values of a list, in order. Story text copies out as the list of its parts, each a map.
    List(Vec<Self>),
    /// A table's entries, each under the text of its key, in the order the table visits them.
    Map(Vec<(Box<[u8]>, Self)>),
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{StoryPart, SymbolRef, Value, append_part, shown_parts, shown_text, value_part};

    fn text(text: &[u8]) -> StoryPart {
        StoryPart::Text { text: text.into() }
    }

    #[test]
    fn text_that_follows_text_joins_it() {
        let mut parts = Vec::new();

        append_part(&mut parts, &text(b"Hello world."));
        append_part(&mut parts, &text(b""));
        append_part(&mut parts, &text(b"\n"));

        assert_eq!(parts, [text(b"Hello world.\n")]);
    }

    #[test]
    fn a_backslash_shows_the_byte_after_it_and_a_value_part_shows_what_was_written() {
        assert_eq!(shown_text(br"a \* b"), b"a * b");
        assert_eq!(shown_text(br"\\"), br"\");
        assert_eq!(shown_text(br"end\"), b"end");
        assert_eq!(shown_text("\\\u{e9}".as_bytes()), "\u{e9}".as_bytes());
        assert_eq!(value_part(br"a\b"), text(br"a\\b"));
        let StoryPart::Text { text: written } = value_part(br"\*\");
        assert_eq!(shown_text(&written), br"\*\");
    }

    #[test]
    fn the_shown_parts_of_story_text_join_what_shows_and_leave_out_what_shows_nothing() {
        let parts = [text(br"\a"), text(b""), text(br"b\"), text(br"\")];

        assert_eq!(shown_parts(&parts), [text(b"ab")]);
        assert_eq!(shown_parts(&[text(br"\")]), []);
    }

    #[test]
    fn a_value_is_16_bytes() {
        assert_eq!(size_of::<Value>(), 16);
        assert_eq!(size_of::<Option<Value>>(), 16);
    }

    #[test]
    fn numbers_are_equal_as_numbers_and_no_value_at_all_is_nil_where_one_value_is_taken() {
        assert_eq!(Value::Number(0.0), Value::Number(-0.0));
        assert_ne!(Value::Number(f64::NAN), Value::Number(f64::NAN));
        assert_ne!(Value::Nil, Value::Void);
        assert_ne!(Value::Bool(false), Value::Nil);

        assert_eq!(Value::Void.or_nil(), Value::Nil);
        assert_eq!(Value::Bool(false).or_nil(), Value::Bool(false));
        assert!(Value::Nil.is_nil());
        assert!(!Value::Void.is_nil());
    }

    #[test]
    fn a_symbol_is_its_number_and_the_generation_the_number_belongs_to() {
        let symbol = SymbolRef::new(7, 2);

        assert_eq!((symbol.symbol(), symbol.generation()), (7, 2));
        assert_ne!(Value::Symbol(symbol), Value::Symbol(SymbolRef::new(7, 3)));
    }
}
