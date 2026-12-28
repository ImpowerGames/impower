//! Calling functions and returning from them.
//!
//! A call of a library function hands the function the values on top of the stack as its arguments, through a [`NativeContext`], and takes them off the stack when the function returns. The arguments stay on the stack for as long as the function runs, so they belong to the story throughout.

use spark_program::StringIndex;

use super::Story;
use crate::error::Fault;
use crate::native::NativeContext;

impl Story {
    /// `CallStd`: calls the library function that `name` names with the top `arity` values of the stack, and drops what it returns.
    pub(super) fn call_library(&mut self, name: StringIndex, arity: u16) -> Result<(), Fault> {
        let function = self
            .builtin(name)
            .and_then(|builtin| self.library.function(builtin));
        let function = function.ok_or(Fault::Unlinked)?;
        let held = self.stack.len();
        let needed = usize::from(arity);
        let base = held
            .checked_sub(needed)
            .ok_or(Fault::StackUnderflow { needed, held })?;
        function(&mut NativeContext::new(self, base));
        self.stack.truncate(base);
        Ok(())
    }
}
