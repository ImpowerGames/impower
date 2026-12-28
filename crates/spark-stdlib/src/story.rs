//! The functions Sparkdown adds for telling a story.

use spark_vm::native::{Library, NativeContext};

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("display", display);
}

/// `display(table)` shows a line: the table is shown with the line's beat, its `text` is the line's text, and the line ends.
fn display(context: &mut NativeContext<'_>) {
    if let Some(table) = context.table(0) {
        context.show(table);
    }
    context.end_line();
}
