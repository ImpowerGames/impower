//! The functions Sparkdown adds for telling a story.

use spark_vm::native::{Builtin, Library, NativeContext, NativeFault};

/// Holds each function of this module in `library`, under the name a program calls it by.
pub(crate) fn define(library: &mut Library) {
    library.define("display", Builtin::new(display).uncounted());
}

/// `display(table)` shows a line: the table is shown with the line's beat, its `text` is the line's text, and the line ends.
#[expect(
    clippy::unnecessary_wraps,
    reason = "a library function returns a result, whether or not it can fail"
)]
fn display(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
    if let Some(table) = context.table(0) {
        context.show(table);
    }
    context.end_line();
    Ok(0)
}
