//! The interface a library function is written against.
//!
//! A library function is a [`NativeFunction`]. It is given a [`NativeContext`], and reaches its arguments and the story through that alone, so nothing a library does can depend on how the VM holds its state. A [`Library`] holds the functions a program may call by name. [`Vm::new`](crate::Vm::new) resolves every name a program calls against the library once, so a call looks nothing up by name while the story runs.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::TableId;
use crate::value::Value;
use crate::vm::Story;

/// A function of a library, which a program calls by the name the library holds it under.
pub type NativeFunction = fn(&mut NativeContext<'_>);

/// The place of a function in the library that a VM was linked against.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct BuiltinId(usize);

impl BuiltinId {
    /// The place, counted from 0.
    pub(crate) const fn index(self) -> usize {
        self.0
    }

    /// The function at the place `index`, for a test that needs a library function to name.
    #[cfg(test)]
    pub(crate) const fn at(index: usize) -> Self {
        Self(index)
    }
}

/// The functions a program may call by name.
///
/// ```
/// use spark_vm::native::{Library, NativeContext};
///
/// fn show(context: &mut NativeContext<'_>) {
///     if let Some(table) = context.table(0) {
///         context.show(table);
///     }
///     context.end_line();
/// }
///
/// let mut library = Library::new();
/// library.define("show", show);
/// ```
#[derive(Clone, Debug, Default)]
pub struct Library {
    functions: Vec<(Box<str>, NativeFunction)>,
}

impl Library {
    /// A library that holds no function.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            functions: Vec::new(),
        }
    }

    /// Holds `function` under `name`, in place of a function the library held under that name.
    pub fn define(&mut self, name: &str, function: NativeFunction) {
        match self.search(name.as_bytes()) {
            Ok(held) => {
                if let Some(entry) = self.functions.get_mut(held) {
                    entry.1 = function;
                }
            }
            Err(place) => self.functions.insert(place, (name.into(), function)),
        }
    }

    /// The function the library holds under `name`, or `None` when it holds none.
    pub(crate) fn find(&self, name: &[u8]) -> Option<BuiltinId> {
        self.search(name).ok().map(BuiltinId)
    }

    /// The function at the place that [`Library::find`] gave.
    pub(crate) fn function(&self, id: BuiltinId) -> Option<NativeFunction> {
        self.functions.get(id.0).map(|(_, function)| *function)
    }

    fn search(&self, name: &[u8]) -> Result<usize, usize> {
        self.functions
            .binary_search_by(|(held, _)| held.as_bytes().cmp(name))
    }
}

/// What a library function is given: the arguments of the call it answers, and the story it is called in.
#[derive(Debug)]
pub struct NativeContext<'story> {
    story: &'story mut Story,
    base: usize,
}

impl<'story> NativeContext<'story> {
    /// The context of a call whose first argument is the value at `base` of the story's stack.
    pub(crate) const fn new(story: &'story mut Story, base: usize) -> Self {
        Self { story, base }
    }

    /// The table the call passed as its argument `index`, counted from 0.
    ///
    /// `None` when the call passed fewer arguments, or passed a value there that is no table.
    #[must_use]
    pub fn table(&self, index: usize) -> Option<TableId> {
        let argument = self.story.stack.get(self.base.checked_add(index)?)?;
        if let Value::Table(table) = argument {
            Some(*table)
        } else {
            None
        }
    }

    /// Writes `table` to the line the story is writing, as a display table: the table is shown with the line's beat, and its `text` is the line's text.
    pub fn show(&mut self, table: TableId) {
        self.story.line.show(table, &self.story.heap);
    }

    /// Ends the line the story is writing, which a line that shows nothing does not have.
    pub fn end_line(&mut self) {
        self.story.line.end();
    }
}

#[cfg(test)]
mod tests {
    use core::ptr::fn_addr_eq;

    use super::{Library, NativeContext, NativeFunction};

    fn ends_line(context: &mut NativeContext<'_>) {
        context.end_line();
    }

    fn reads_table(context: &mut NativeContext<'_>) {
        let _ = context.table(0);
    }

    fn holds(library: &Library, name: &[u8], function: NativeFunction) -> bool {
        let held = library.find(name).and_then(|id| library.function(id));
        held.is_some_and(|held| fn_addr_eq(held, function))
    }

    #[test]
    fn a_function_is_found_by_the_name_it_is_held_under() {
        let mut library = Library::new();
        library.define("print", ends_line);
        library.define("display", reads_table);

        assert!(holds(&library, b"display", reads_table));
        assert!(holds(&library, b"print", ends_line));
        assert_eq!(library.find(b"warn"), None);
    }

    #[test]
    fn a_name_defined_again_holds_the_later_function() {
        let mut library = Library::new();
        library.define("display", ends_line);
        library.define("display", reads_table);

        assert!(holds(&library, b"display", reads_table));
    }
}
