//! What a value reads as in text: what a line prints for it, as Luau's `tostring` writes it.
//!
//! A string reads as itself, a number as Luau writes it and story text as the text it shows. A table or a userdata reads as what the `__tostring` of its metatable gives, and otherwise as its identity, a number that [`Identities`] gives it the first time it is written. The numbers count from 1 in one story, so a story that plays the same writes the same identities on every machine. They are no part of the story all the same: a story made again could number its tables in another order, so each identity written counts as something the operation read from outside the story.

use alloc::collections::BTreeMap;
use alloc::format;
use alloc::string::{String, ToString};

use super::Story;
use super::call::{Caller, raised_for_library};
use super::meta::Event;
use crate::error::{Fault, Raised, Shown};
use crate::heap::{Heap, NoMemory, StringId, TableId, UserdataId, readable};
use crate::host::Host;
use crate::native::BuiltinId;
use crate::num::number_text;
use crate::story_part::shown_text;
use crate::value::{SymbolRef, Value};

/// An object that text names by a number of its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Identified {
    Table(TableId),
    Userdata(UserdataId),
}

/// The numbers that text names a story's tables and userdata by.
#[derive(Clone, Debug, Default)]
pub(super) struct Identities {
    numbers: BTreeMap<Identified, u64>,
    given: u64,
}

impl Identities {
    /// The number of `object`, which is the next one where it has none.
    fn number(&mut self, object: Identified) -> u64 {
        let given = &mut self.given;
        *self.numbers.entry(object).or_insert_with(|| {
            *given = given.saturating_add(1);
            *given
        })
    }

    /// Forgets the numbers of the objects that `heap` has freed. No other object is given them.
    pub(super) fn forget_freed(&mut self, heap: &Heap) {
        self.numbers.retain(|object, _| match object {
            Identified::Table(table) => heap.table(*table).is_some(),
            Identified::Userdata(userdata) => heap.userdata(*userdata).is_some(),
        });
    }
}

impl Story {
    /// What `value` reads as in text.
    ///
    /// # Errors
    ///
    /// The fault that the value's `__tostring` raised, and [`Raised::TextResult`] when it returned neither a string nor a number, and Luau's memory error where there is no memory for the text. Where a library function asks for the text, an error of a `__tostring` that could not begin is one whose message a script reads alone.
    pub(crate) fn text_of(&mut self, host: &mut dyn Host, value: Value) -> Result<StringId, Fault> {
        self.text_for(host, value, Caller::Metamethod)
    }

    /// Whether a `__tostring` says what `value` reads as.
    pub(super) fn asks_for_text(&self, value: Value) -> bool {
        self.metamethod(value, Event::ToString).is_some()
    }

    /// What `value` reads as in text, as [`Story::text_of`] gives it, where `caller` is what the VM calls a `__tostring` for.
    pub(super) fn text_for(
        &mut self,
        host: &mut dyn Host,
        value: Value,
        caller: Caller,
    ) -> Result<StringId, Fault> {
        let value = self.plain(value);
        if let Some(handler) = self.asked_metamethod(value, Event::ToString) {
            self.stack.extend([handler, value]);
            let for_library = self.is_called_by_library();
            let returned = self.call_back(host, 1, caller);
            let returned = returned.and_then(|()| self.pop_one());
            let returned = if for_library {
                returned.map_err(raised_for_library)
            } else {
                returned
            };
            return match self.plain(returned?) {
                Value::String(string) => Ok(string),
                Value::Number(number) => Ok(self.heap.intern(number_text(number).as_bytes())),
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
                | Value::VarPtr(_) => Err(Raised::TextResult.into()),
            };
        }
        let text = match value {
            Value::String(string) => return Ok(string),
            Value::Text(text) => {
                let shown = shown_text(self.heap.text(text).unwrap_or_default())?;
                return Ok(self.heap.try_intern(shown.bytes())?);
            }
            Value::Nil | Value::Void | Value::Tuple(_) | Value::VarPtr(_) | Value::Tag(_) => {
                "nil".into()
            }
            Value::Bool(true) => "true".into(),
            Value::Bool(false) => "false".into(),
            Value::Number(number) => number_text(number),
            Value::Table(table) => {
                let number = self.identity(Identified::Table(table));
                format!("table: 0x{number:08x}")
            }
            Value::Userdata(userdata) => {
                let number = self.identity(Identified::Userdata(userdata));
                format!("userdata: 0x{number:08x}")
            }
            Value::Symbol(symbol) => self.function_text(symbol),
            Value::Closure(closure) => {
                let function = self.heap.closure(closure).map(|held| held.function());
                function
                    .map(|function| self.function_text(function))
                    .unwrap_or_default()
            }
            Value::Builtin(function) => self.builtin_text(function),
            Value::Iterator(iterator) => {
                let step = self.heap.iterator(iterator).map(|held| held.step());
                step.map(|step| self.builtin_text(step)).unwrap_or_default()
            }
        };
        Ok(self.heap.intern(text.as_bytes()))
    }

    /// What an error says of `value` where a divert or a count wants a scene, a function or a label.
    ///
    /// # Errors
    ///
    /// [`NoMemory`] where there is none for a string.
    pub(super) fn shown(&self, value: Value) -> Result<Shown, NoMemory> {
        let value = self.plain(value);
        Ok(match value {
            Value::String(string) => {
                let bytes = self.heap.string(string).unwrap_or_default();
                Shown::String(readable(bytes)?)
            }
            Value::Number(number) if number % 1.0 == 0.0 => Shown::Whole(number_text(number)),
            Value::Number(number) => Shown::Text(number_text(number)),
            Value::Bool(boolean) => Shown::Text(boolean.to_string()),
            Value::Nil | Value::Void | Value::Tuple(_) | Value::VarPtr(_) | Value::Tag(_) => {
                Shown::Text("nil".into())
            }
            Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Userdata(_) => Shown::Kind(self.type_name(value)),
        })
    }

    /// The number that text names `object` by, read as something the story does not hold.
    fn identity(&mut self, object: Identified) -> u64 {
        self.note_ambient_read();
        self.identities.number(object)
    }

    /// Counts one more reading of something the story does not hold.
    pub(crate) const fn note_ambient_read(&mut self) {
        self.ambient_reads = self.ambient_reads.saturating_add(1);
    }

    /// The text of a function of the script, or of a scene or a label, which names it as a reader is shown it.
    fn function_text(&self, function: SymbolRef) -> String {
        let label = self.symbol_of(function);
        let label = label.and_then(|symbol| self.program.shown_label(symbol));
        let lost = || self.lost.shown_label(function).unwrap_or_default().to_vec();
        let label = label.unwrap_or_else(lost);
        format!("function: {}", String::from_utf8_lossy(&label))
    }

    fn builtin_text(&self, function: BuiltinId) -> String {
        let name = self.library.name(function).unwrap_or_default();
        format!("function: builtin: {name}")
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Statement};
    use spark_program::CaptureForm;

    use crate::fixture::{
        evaluate_beside, evaluate_statements, local_function, main, story, table_with_metatable,
        text, vm,
    };
    use crate::value::SurfaceValue;

    /// The instructions that leave the text of the value `value` pushes, as an interpolated string does.
    fn printed(value: &[Code]) -> Vec<Code> {
        let captured = [Code::Out, Code::EndString(CaptureForm::String)];
        [&[Code::BeginString][..], value, &captured].concat()
    }

    fn reads_as(value: &[Code]) -> Result<Vec<SurfaceValue>, String> {
        let mut code = printed(value);
        code.push(Code::Return);
        let helper = spark_corpus::Function::named("helper").body(&[]);
        evaluate_beside(&[helper], &code)
    }

    #[test]
    fn a_value_reads_as_luau_writes_it() {
        for (value, expected) in [
            (Code::Nil, "nil"),
            (Code::True, "true"),
            (Code::False, "false"),
            (Code::Int(-3), "-3"),
            (Code::Num(1e21), "1e+21"),
            (Code::Num(1e-7), "1e-07"),
            (Code::Num(f64::NAN), "nan"),
            (Code::Num(f64::NEG_INFINITY), "-inf"),
            (Code::Num(-0.0), "-0"),
            (Code::str(r"a\b"), r"a\b"),
            (Code::StoryText(r"a\*b".into()), "a*b"),
            (Code::get("helper"), "function: helper"),
            (Code::get("pcall"), "function: builtin: pcall"),
        ] {
            assert_eq!(
                reads_as(core::slice::from_ref(&value)),
                Ok(Vec::from([text(expected)])),
                "{value:?}"
            );
        }
        assert_eq!(reads_as(&[Code::Void]), Ok(Vec::from([text("")])));
        assert_eq!(
            reads_as(&[Code::Void, Code::Pack(1)]),
            Ok(Vec::from([text("nil")])),
            "several values held at once, and none of them"
        );
    }

    #[test]
    fn a_table_reads_as_its_identity_which_it_keeps_and_which_counts_as_an_ambient_read() {
        let mut code = Vec::from([
            Code::MakeTable { pairs: 0 },
            Code::local("first"),
            Code::MakeTable { pairs: 0 },
            Code::local("second"),
        ]);
        for name in ["second", "first", "second"] {
            code.extend(printed(&[Code::get(name)]));
        }
        code.extend([
            Code::call_std("newproxy", 0),
            Code::local("proxy"),
            Code::BeginString,
            Code::get("proxy"),
            Code::Out,
            Code::EndString(CaptureForm::String),
            Code::Pack(4),
            Code::Return,
        ]);
        let mut vm = vm(&story(&[main(&code)]));

        let called = vm.call("main", &[]).unwrap();

        assert_eq!(
            called.values,
            [
                "table: 0x00000001",
                "table: 0x00000002",
                "table: 0x00000001",
                "userdata: 0x00000003",
            ]
            .map(text)
        );
        assert_eq!(called.ambient_reads, 4);
        assert_eq!(vm.call("main", &[]).unwrap().ambient_reads, 4);
    }

    #[test]
    fn a_table_reads_as_what_its_tostring_gives() {
        let returning = |value: Code| {
            let mut statements =
                table_with_metatable(&[("__tostring", &["self"], &[value, Code::Return])]);
            let mut code = printed(&[Code::get("t")]);
            code.push(Code::Return);
            statements.push(Statement::new(&code));
            evaluate_statements(&statements)
        };

        assert_eq!(
            returning(Code::str("named")),
            Ok(Vec::from([text("named")]))
        );
        assert_eq!(returning(Code::Int(7)), Ok(Vec::from([text("7")])));
        assert_eq!(
            returning(Code::True),
            Err("'__tostring' must return a string".into())
        );
        assert_eq!(
            returning(Code::Void),
            Err("'__tostring' must return a string".into())
        );
    }

    #[test]
    fn a_closure_reads_as_the_name_its_function_is_shown_by() {
        let statements = [
            local_function("held", "outer.__synth$outer$0", &[], &[], &[]),
            Statement::new(&[&printed(&[Code::get("held")])[..], &[Code::Return]].concat()),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            Ok(Vec::from([text("function: outer.<anonymous>")]))
        );
    }
}
