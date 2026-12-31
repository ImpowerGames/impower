//! Reading the variables of a story from outside it.
//!
//! Reading changes nothing of the story. What it gives a caller names each table and each function by an id, which is good until the script next runs, as every id that an operation returns is.

use alloc::boxed::Box;
use alloc::vec::Vec;

use super::{Story, Vm};
use crate::debug::{Variable, VariableScope, is_made_by_compiler};
use crate::host::Host;
use crate::value::Value;

impl<H: Host> Vm<H> {
    /// The variables of `scope`, without those the compiler made for itself. A global that was never assigned is none. The globals come in the order in which they were first assigned.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::CorpusHost;
    /// use spark_program::Program;
    /// use spark_vm::refs::ValueRef;
    /// use spark_vm::{VariableScope, Vm, VmOptions};
    ///
    /// let program = spark_corpus::program("write-tracking", "summarizes-nothing-while-tracking-is-off")?;
    /// let program = Arc::new(Program::from_bytes(&program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (mut vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// let globals = vm.variables(VariableScope::Globals);
    /// let names: Vec<_> = globals.iter().map(|global| &*global.name).collect();
    /// assert_eq!(names, [&b"gold"[..], b"bag"]);
    /// assert!(matches!(globals[1].value, ValueRef::Table(_)));
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    pub fn variables(&mut self, scope: VariableScope) -> Vec<Variable> {
        let story = &mut self.story;
        let held = match scope {
            VariableScope::Globals => story.assigned_globals(),
        };
        let variables = held.into_iter().map(|(name, value)| Variable {
            name,
            value: story.refs.ref_of(&story.heap, value),
        });
        variables.collect()
    }
}

impl Story {
    /// The name of each global that was assigned with what it holds, those the compiler made left out.
    fn assigned_globals(&self) -> Vec<(Box<[u8]>, Value)> {
        let slots = self.globals.in_order().into_iter();
        let held = slots.filter_map(|slot| {
            let name = self.heap.string(self.globals.name(slot)?)?;
            let value = self.globals.get(slot, &self.heap)?;
            (!is_made_by_compiler(name)).then(|| (name.into(), value))
        });
        held.collect()
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Packed};

    use crate::debug::VariableScope;
    use crate::fixture::{called, vm};
    use crate::refs::{Scalar, ValueRef};
    use crate::value::SurfaceValue;

    #[test]
    fn the_globals_are_those_that_were_assigned_and_that_an_author_wrote() {
        let mut packed = Packed::new();
        let first = [Code::get("cleared"), Code::Return];
        packed.function(Function::named("first").body(&first));
        packed.function(Function::named("fill").body(&[
            Code::Int(3),
            Code::set("count"),
            Code::Int(1),
            Code::set("made$1"),
            Code::Int(2),
            Code::set("$own"),
            Code::Nil,
            Code::set("cleared"),
            Code::get("unset"),
            Code::Pop,
            Code::Void,
            Code::Return,
        ]));
        let mut vm = vm(&packed);
        assert!(vm.variables(VariableScope::Globals).is_empty());

        called(&mut vm, "fill").unwrap();

        let globals = vm.variables(VariableScope::Globals).into_iter();
        let globals: Vec<_> = globals.map(|global| (global.name, global.value)).collect();
        let number = |number| ValueRef::Scalar(Scalar::Number(number));
        let expected = [
            (b"count"[..].into(), number(3.0)),
            (b"$own"[..].into(), number(2.0)),
            (b"cleared"[..].into(), ValueRef::Scalar(Scalar::Nil)),
        ];
        assert_eq!(globals, expected);
        assert_eq!(vm.global("count"), Ok(SurfaceValue::Number(3.0)));
    }
}
