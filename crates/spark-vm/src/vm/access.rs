//! Reading and writing variables and the entries of tables.
//!
//! A variable is read by its name: a local of the function that is running, then a global, and then what the name means where the story holds no variable of it, which is the scene or function of that name or the library function of that name. A write that declares nothing goes to the local of the name, or to the global where the function has no such local. A local or a global that holds a reference to a variable is read and written as that variable, which is how a closure and the function that made it share one.
//!
//! An entry of a table is read and written as Luau reads and writes it: the table's own entry first, and its metatable's `__index` or `__newindex` where the table has no entry under the key. A metamethod that is a function runs inside the instruction that reached it.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Assignment, PointerScope, StrForm, StringIndex};

use super::Story;
use super::link::{GLOBALS_TABLE, GlobalSlot};
use super::meta::Event;
use crate::error::{Fault, KeyShown, Raised};
use crate::heap::{StringId, TableId, WriteError};
use crate::host::Host;
use crate::native::VmAbort;
use crate::value::{SymbolRef, Value};

/// How many tables an index goes through by `__index`, or a write by `__newindex`, before Luau gives up.
const MOST_LINKS: usize = 100;

/// The longest key an index error quotes, in bytes.
const LONGEST_QUOTED: usize = 64;

impl Story {
    /// The string that linking gave a string of the program, as the value an instruction pushes in `form`.
    pub(super) fn linked_string(&self, string: StringIndex, form: StrForm) -> Option<Value> {
        match form {
            StrForm::String => self.strings.get(string.get()).copied().map(Value::String),
            StrForm::StoryText => {
                let text = self.texts.get(string.get()).copied().flatten();
                text.map(Value::Text)
            }
        }
    }

    /// The name that a string of the program is in this story's heap.
    pub(super) fn name_of(&self, string: StringIndex) -> Result<StringId, Fault> {
        let name = self.strings.get(string.get()).copied();
        Ok(name.ok_or(VmAbort::Unlinked)?)
    }

    /// What a local or a global holds: the value of the variable it refers to where it holds a reference, and otherwise its own.
    fn held(&self, value: Value) -> Value {
        if let Value::VarPtr(cell) = value {
            self.heap.cell(cell).unwrap_or(Value::Nil)
        } else {
            value
        }
    }

    /// `GetVar`: pushes the value of the variable that `name` names.
    pub(super) fn get_variable(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
    ) -> Result<(), Fault> {
        let value = self.read_variable(host, name)?;
        self.stack.push(value);
        Ok(())
    }

    /// The value of the variable that `name` names: a local, a global, the table of globals for its name, the entry a dotted name leads to, the scene or function of that name, the library function of that name, or nil.
    fn read_variable(&mut self, host: &mut dyn Host, name: StringIndex) -> Result<Value, Fault> {
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        if let Some(local) = self.frames.local(string) {
            return Ok(self.held(local.value));
        }
        let global = link
            .global
            .and_then(|slot| self.globals.get(slot, &self.heap));
        if let Some(value) = global {
            return Ok(value);
        }
        if link.globals_table {
            return Ok(Value::Table(self.globals.table(&mut self.heap)));
        }
        let bytes = self.heap.string(string).unwrap_or_default();
        if bytes.contains(&b'.') {
            let path: Vec<Vec<u8>> = bytes.split(|byte| *byte == b'.').map(Vec::from).collect();
            if let Some(value) = self.read_path(host, &path)? {
                return Ok(value);
            }
        }
        if let Some(flow) = link.flow {
            let symbol = SymbolRef::new(flow.get(), self.program.generation());
            return Ok(Value::Symbol(symbol));
        }
        Ok(link
            .function
            .map_or(Value::Nil, |function| Value::Builtin(function.id)))
    }

    /// The value a dotted name leads to: the variable its first part names, indexed by each part after it. `None` when the story holds no variable of the first part's name, so that the whole name may be that of a function.
    fn read_path(&mut self, host: &mut dyn Host, path: &[Vec<u8>]) -> Result<Option<Value>, Fault> {
        let Some((first, rest)) = path.split_first() else {
            return Ok(None);
        };
        let name = self.heap.intern(first);
        let variable = if let Some(local) = self.frames.local(name) {
            Some(self.held(local.value))
        } else {
            let slot = self.globals.slot_of(name);
            slot.and_then(|slot| self.globals.get(slot, &self.heap))
        };
        let variable = match variable {
            None if first == GLOBALS_TABLE => {
                Some(Value::Table(self.globals.table(&mut self.heap)))
            }
            held => held,
        };
        let Some(mut value) = variable else {
            return Ok(None);
        };
        for part in rest {
            let key = Value::String(self.heap.intern(part));
            value = self.index_value(host, value, key)?;
        }
        Ok(Some(value))
    }

    /// `SetVar`: pops a value and writes it to the variable that `name` names, as `assignment` says.
    pub(super) fn set_variable(
        &mut self,
        name: StringIndex,
        assignment: Assignment,
    ) -> Result<(), Fault> {
        let value = self.pop_one()?;
        let value = if assignment.keeps_every_value() {
            value
        } else {
            self.heap.single(value)
        };
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        if assignment.declares() {
            if assignment.is_global() {
                let slot = self.global_slot(link.global, string)?;
                self.globals.set(slot, value, &mut self.heap);
                self.note_declared_global();
            } else {
                self.frames.declare(string, value);
            }
            return Ok(());
        }
        match self.frames.local(string) {
            Some(local) => {
                if let Value::VarPtr(cell) = local.value {
                    self.heap.set_cell(cell, value);
                } else {
                    self.frames.set_local(string, value);
                }
            }
            None => {
                let slot = self.global_slot(link.global, string)?;
                self.globals.set(slot, value, &mut self.heap);
            }
        }
        Ok(())
    }

    /// The slot of the global named `name`, which is `linked` where linking gave the name one.
    fn global_slot(
        &mut self,
        linked: Option<GlobalSlot>,
        name: StringId,
    ) -> Result<GlobalSlot, Fault> {
        let slot = linked.or_else(|| self.globals.slot_for(name));
        Ok(slot.ok_or(VmAbort::Unlinked)?)
    }

    /// `VarPtr`: pushes a reference to the variable that `name` names, which is the same reference each time for one variable. The variable is a local of the function that is running, or the global of the name where it has none or where `scope` asks for the global.
    pub(super) fn push_pointer(
        &mut self,
        name: StringIndex,
        scope: PointerScope,
    ) -> Result<(), Fault> {
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        let local = match scope {
            PointerScope::Nearest => self.frames.local(string),
            PointerScope::Global | PointerScope::RootSlot => None,
        };
        let cell = match local {
            Some(local) => {
                if let Value::VarPtr(cell) = local.value {
                    cell
                } else {
                    let cell = self.heap.new_cell(local.value);
                    self.frames.set_local(string, Value::VarPtr(cell));
                    cell
                }
            }
            None => {
                let slot = self.global_slot(link.global, string)?;
                let cell = self.globals.cell(slot, &mut self.heap);
                cell.ok_or(VmAbort::Unlinked)?
            }
        };
        self.stack.push(Value::VarPtr(cell));
        Ok(())
    }

    /// `Index`: pops a key and a base beneath it, and pushes the base's value at the key.
    pub(super) fn index(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let key = self.pop_one()?;
        let base = self.pop_one()?;
        let (key, base) = (self.heap.single(key), self.heap.single(base));
        let value = self.index_value(host, base, key)?;
        self.stack.push(value);
        Ok(())
    }

    /// The value of `base` at `key`, as Luau indexes: a table's own entry, or what its metatable's `__index` gives, which for a function is what the function returns for the table and the key.
    pub(super) fn index_value(
        &mut self,
        host: &mut dyn Host,
        base: Value,
        key: Value,
    ) -> Result<Value, Fault> {
        let mut base = base;
        for _ in 0..MOST_LINKS {
            if let Value::Table(table) = base {
                let own = self.own_entry(table, key);
                if !own.is_nil() {
                    return Ok(own);
                }
            }
            let handler = match self.index_handler(base, key)? {
                Indexed::Value(value) => return Ok(value),
                Indexed::Handler(handler) => handler,
            };
            if self.is_function(handler) {
                self.stack.extend([handler, base, key]);
                return self.call_for_value(host, 2);
            }
            base = handler;
        }
        Err(Raised::IndexChain.into())
    }

    /// What indexing `base` with `key` gives where the base is no table or has no entry of its own under the key: a value, or the `__index` of its metatable to ask next.
    fn index_handler(&mut self, base: Value, key: Value) -> Result<Indexed, Fault> {
        match base {
            Value::Table(_) | Value::Userdata(_) => {
                let handler = self.metamethod(base, Event::Index);
                if let Some(handler) = handler {
                    return Ok(Indexed::Handler(handler));
                }
                let quiet = matches!(base, Value::Table(_))
                    || self.metamethod(base, Event::NameCall).is_some();
                if quiet {
                    Ok(Indexed::Value(Value::Nil))
                } else {
                    Err(self.index_error(base, key))
                }
            }
            Value::String(_) => Ok(Indexed::Value(self.string_member(key))),
            Value::Text(_) => Ok(Indexed::Value(Value::Nil)),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::VarPtr(_) => Err(self.index_error(base, key)),
        }
    }

    /// The entry a table itself holds under `key`, where a string key of the table of globals reads the global of that name, and the table's own name reads the table until a script assigns that global.
    pub(crate) fn own_entry(&self, table: TableId, key: Value) -> Value {
        if let Value::String(name) = key
            && self.globals.is_table(table)
        {
            let slot = self.globals.slot_of(name);
            let global = slot.and_then(|slot| self.globals.get(slot, &self.heap));
            return match global {
                Some(value) => value,
                None if self.heap.string(name) == Some(GLOBALS_TABLE) => Value::Table(table),
                None => Value::Nil,
            };
        }
        let held = self.heap.table(table);
        held.map_or(Value::Nil, |held| held.get(key))
    }

    /// The function of the string library that a string gives under `key`, or nil when the library holds none of that name.
    fn string_member(&self, key: Value) -> Value {
        let Value::String(key) = key else {
            return Value::Nil;
        };
        let member = self.heap.string(key).unwrap_or_default();
        let name = [b"string.", member].concat();
        let function = self.library.find(&name);
        function.map_or(Value::Nil, Value::Builtin)
    }

    /// The error Luau raises for indexing `base`, which holds no entries, with `key`.
    pub(super) fn index_error(&self, base: Value, key: Value) -> Fault {
        let name = match key {
            Value::String(key) => self.heap.string(key),
            Value::Nil
            | Value::Void
            | Value::Bool(_)
            | Value::Number(_)
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => None,
        };
        let key = match name.filter(|name| name.len() <= LONGEST_QUOTED) {
            Some(name) => {
                let shown = name.split(|byte| *byte == 0).next().unwrap_or_default();
                KeyShown::Name(String::from_utf8_lossy(shown).into_owned())
            }
            None => KeyShown::Kind(self.type_name(key)),
        };
        Raised::Index {
            base: self.type_name(base),
            key,
        }
        .into()
    }

    /// `StoreIndex`: pops a value, a key and a base beneath them, and writes the value at the key.
    pub(super) fn store_index(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let value = self.pop_one()?;
        let key = self.pop_one()?;
        let base = self.pop_one()?;
        let single = |value: Value| self.heap.single(value);
        let (value, key, base) = (single(value), single(key), single(base));
        self.store_value(host, base, key, value)
    }

    /// Writes `value` to `base` at `key`, as Luau assigns: to a table's own entry where it holds one or has no `__newindex`, and otherwise through the `__newindex` of its metatable.
    fn store_value(
        &mut self,
        host: &mut dyn Host,
        base: Value,
        key: Value,
        value: Value,
    ) -> Result<(), Fault> {
        let mut base = base;
        for _ in 0..MOST_LINKS {
            let handler = self.metamethod(base, Event::NewIndex);
            if let Value::Table(table) = base {
                let own = self.own_entry(table, key);
                if !own.is_nil() || handler.is_none() {
                    return self.raw_set(table, key, value);
                }
            }
            let Some(handler) = handler else {
                return Err(self.index_error(base, key));
            };
            if self.is_function(handler) {
                self.stack.extend([handler, base, key, value]);
                self.call_for_value(host, 3)?;
                return Ok(());
            }
            base = handler;
        }
        Err(Raised::NewIndexChain.into())
    }

    /// Puts `value` under `key` of `table`, written to the table itself: its metatable is not asked. A string key of the table of globals writes the global of that name.
    pub(crate) fn raw_set(
        &mut self,
        table: TableId,
        key: Value,
        value: Value,
    ) -> Result<(), Fault> {
        if let Value::String(name) = key
            && self.globals.is_table(table)
        {
            let slot = self.global_slot(None, name)?;
            self.globals.set(slot, value, &mut self.heap);
            return Ok(());
        }
        if let Some(refused) = self
            .heap
            .table(table)
            .and_then(|held| key_refusal(held.is_frozen(), key))
        {
            return Err(refused.into());
        }
        match self.heap.table_mut(table) {
            Ok(mut held) => Ok(held.set(key, value)?),
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }

    /// Gives `table` the metatable `metatable`, or none.
    pub(crate) fn set_metatable(
        &mut self,
        table: TableId,
        metatable: Option<TableId>,
    ) -> Result<(), Fault> {
        match self.heap.table_mut(table) {
            Ok(mut held) => {
                held.set_metatable(metatable);
                Ok(())
            }
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }
}

/// What an index found where a table holds no entry of its own.
#[derive(Clone, Copy, Debug)]
enum Indexed {
    /// The value the index gives.
    Value(Value),
    /// The `__index` to ask next.
    Handler(Value),
}

/// Why a table takes no value under `key`, checked before the table is handed out to be written, in the order Luau checks: a frozen table first, and then a key that is no key.
fn key_refusal(frozen: bool, key: Value) -> Option<Raised> {
    if frozen {
        return Some(Raised::Readonly);
    }
    match key {
        Value::Nil | Value::Void => Some(Raised::Table(crate::heap::SetError::NilKey)),
        Value::Number(number) if number.is_nan() => {
            Some(Raised::Table(crate::heap::SetError::NanKey))
        }
        Value::Number(_)
        | Value::Bool(_)
        | Value::String(_)
        | Value::Text(_)
        | Value::Table(_)
        | Value::Closure(_)
        | Value::Tuple(_)
        | Value::Symbol(_)
        | Value::Builtin(_)
        | Value::Iterator(_)
        | Value::Userdata(_)
        | Value::VarPtr(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function, Statement};
    use spark_program::IntrinsicOp;

    use crate::fixture::{
        called, evaluate, evaluate_beside, evaluate_statements, library, local_function, main,
        number, story, table_with_metatable, text, type_of, vm, vm_with,
    };
    use crate::native::Builtin;
    use crate::value::SurfaceValue;

    type Returned = Result<Vec<SurfaceValue>, String>;

    fn gives(values: &[SurfaceValue]) -> Returned {
        Ok(values.to_vec())
    }

    fn raises(message: &str) -> Returned {
        Err(message.into())
    }

    #[test]
    fn a_write_goes_to_the_local_of_the_name_and_to_the_global_where_the_function_has_none() {
        let read = Function::named("read").body(&[Code::get("g"), Code::Return]);
        let main = Function::named("main").statements(&[
            Statement::new(&[Code::Int(1), Code::set("g")]),
            Statement::new(&[Code::Int(2), Code::local("g")]),
            Statement::new(&[Code::Int(3), Code::set("g")]),
            Statement::new(&[
                Code::get("g"),
                Code::call("read", 0),
                Code::Pack(2),
                Code::Return,
            ]),
        ]);

        assert_eq!(
            called(&mut vm(&story(&[read, main])), "main"),
            gives(&[number(3.0), number(1.0)])
        );
    }

    #[test]
    fn a_name_the_story_holds_no_variable_of_reads_as_the_function_of_that_name_or_as_nil() {
        let ten = Function::named("ten").body(&[Code::Int(10), Code::Return]);
        let script = [Code::get("ten"), Code::call_value(0), Code::Return];
        let library = [Code::get("pcall"), Code::call_std("type", 1), Code::Return];
        let nothing = [Code::get("nowhere"), Code::Return];
        let assigned = [
            Code::Int(5),
            Code::set("ten"),
            Code::get("ten"),
            Code::Return,
        ];

        assert_eq!(
            evaluate_beside(core::slice::from_ref(&ten), &script),
            gives(&[number(10.0)])
        );
        assert_eq!(evaluate(&library), gives(&[text("function")]));
        assert_eq!(evaluate(&nothing), gives(&[SurfaceValue::Nil]));
        assert_eq!(evaluate_beside(&[ten], &assigned), gives(&[number(5.0)]));
    }

    #[test]
    fn the_table_of_globals_reads_and_writes_each_global_by_its_name() {
        let statements = [
            Statement::new(&[Code::Int(4), Code::set("g")]),
            Statement::new(&[
                Code::get("_G"),
                Code::str("h"),
                Code::Int(5),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("_G"),
                Code::str("g"),
                Code::Index,
                Code::get("h"),
                Code::get("_G"),
                Code::str("_G"),
                Code::Index,
                Code::get("_G"),
                Code::Intrinsic(IntrinsicOp::Equal),
                Code::get("_G.g"),
                Code::get("_G"),
                Code::str("never_assigned"),
                Code::Index,
                Code::Pack(5),
                Code::Return,
            ]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[
                number(4.0),
                number(5.0),
                SurfaceValue::Bool(true),
                number(4.0),
                SurfaceValue::Nil
            ])
        );
    }

    #[test]
    fn a_variable_named_as_the_table_of_globals_is_read_in_its_place() {
        let local = [
            Code::Int(1),
            Code::local("_G"),
            Code::get("_G"),
            Code::Return,
        ];
        let global = [Code::Int(2), Code::set("_G"), Code::get("_G"), Code::Return];

        assert_eq!(evaluate(&local), gives(&[number(1.0)]));
        assert_eq!(evaluate(&global), gives(&[number(2.0)]));
    }

    #[test]
    fn a_dotted_name_reads_the_entry_its_parts_lead_to_from_the_variable_of_its_first_part() {
        let nested = |read: &str| {
            evaluate(&[
                Code::str("x"),
                Code::str("y"),
                Code::Int(7),
                Code::MakeTable { pairs: 1 },
                Code::MakeTable { pairs: 1 },
                Code::local("t"),
                Code::get(read),
                Code::Return,
            ])
        };

        assert_eq!(nested("t.x.y"), gives(&[number(7.0)]));
        assert_eq!(nested("t.missing"), gives(&[SurfaceValue::Nil]));
        assert_eq!(
            nested("t.x.y.z"),
            raises("attempt to index number with 'z'")
        );
        assert_eq!(nested("nothing.x"), gives(&[SurfaceValue::Nil]));
    }

    #[test]
    fn a_dotted_name_that_no_variable_begins_is_the_library_function_of_the_whole_name() {
        let run = |code: &[Code]| {
            let mut library = library();
            library.define("math.floor", Builtin::new(type_of));
            called(&mut vm_with(&story(&[main(code)]), library), "main")
        };
        let function = [
            Code::get("math.floor"),
            Code::call_std("type", 1),
            Code::Return,
        ];
        let replaced = [
            Code::str("floor"),
            Code::Int(5),
            Code::MakeTable { pairs: 1 },
            Code::set("math"),
            Code::get("math.floor"),
            Code::Return,
        ];

        assert_eq!(run(&function), gives(&[text("function")]));
        assert_eq!(run(&replaced), gives(&[number(5.0)]));
    }

    #[test]
    fn two_closures_that_captured_one_variable_share_it() {
        let add = [
            Code::get("n"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("n"),
            Code::Void,
            Code::Return,
        ];
        let read = [Code::get("n"), Code::Return];
        let statements = [
            Statement::new(&[Code::Int(0), Code::local("n")]),
            local_function("add", "\0add", &[], &["n"], &add),
            local_function("read", "\0read", &[], &["n"], &read),
            Statement::new(&[
                Code::get("add"),
                Code::call_value(0),
                Code::Pop,
                Code::get("add"),
                Code::call_value(0),
                Code::Pop,
                Code::get("read"),
                Code::call_value(0),
                Code::Return,
            ]),
        ];

        assert_eq!(evaluate_statements(&statements), gives(&[number(2.0)]));
    }

    #[test]
    fn a_closure_that_captured_a_global_reads_and_writes_the_global() {
        let add = [
            Code::get("g"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::set("g"),
            Code::Void,
            Code::Return,
        ];
        let call = [Code::get("add"), Code::call_value(0), Code::Pop];
        let statements = [
            Statement::new(&[Code::Int(1), Code::set("g")]),
            local_function("add", "\0add", &[], &["g"], &add),
            Statement::new(&call),
            Statement::new(&[Code::Int(10), Code::set("g")]),
            Statement::new(&call),
            Statement::new(&[
                Code::get("g"),
                Code::GlobalPtr("g".into()),
                Code::GlobalPtr("g".into()),
                Code::Intrinsic(IntrinsicOp::Equal),
                Code::Pack(2),
                Code::Return,
            ]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(11.0), SurfaceValue::Bool(true)])
        );
    }

    #[test]
    fn an_index_reads_a_table_s_own_entry_and_then_what_its_metatable_s_index_holds() {
        let statements = [
            Statement::new(&[
                Code::str("own"),
                Code::Int(1),
                Code::MakeTable { pairs: 1 },
                Code::str("__index"),
                Code::str("inherited"),
                Code::Int(2),
                Code::MakeTable { pairs: 1 },
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::local("t"),
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::str("own"),
                Code::Index,
                Code::get("t"),
                Code::str("inherited"),
                Code::Index,
                Code::get("t"),
                Code::str("missing"),
                Code::Index,
                Code::Pack(3),
                Code::Return,
            ]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(1.0), number(2.0), SurfaceValue::Nil])
        );
    }

    #[test]
    fn an_index_function_is_called_with_the_table_and_the_key_for_an_entry_the_table_lacks() {
        let handlers: &[(&str, &[&str], &[Code])] = &[(
            "__index",
            &["self", "key"],
            &[
                Code::get("key"),
                Code::get("self"),
                Code::get("t"),
                Code::Intrinsic(IntrinsicOp::Equal),
                Code::Pack(2),
                Code::Return,
            ],
        )];
        let mut statements = Vec::from([Statement::new(&[Code::Nil, Code::set("t")])]);
        statements.extend(table_with_metatable(handlers));
        statements.extend([
            Statement::new(&[Code::get("t"), Code::set("t")]),
            Statement::new(&[
                Code::get("t"),
                Code::str("held"),
                Code::Int(1),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::str("held"),
                Code::Index,
                Code::get("t"),
                Code::str("asked"),
                Code::Index,
                Code::Pack(2),
                Code::Return,
            ]),
        ]);

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(1.0), text("asked")])
        );
    }

    #[test]
    fn a_string_gives_the_function_of_the_string_library_that_a_key_names() {
        let run = |key: Code| {
            let mut library = library();
            library.define("string.len", Builtin::new(type_of));
            let code = [
                Code::str("abc"),
                key,
                Code::Index,
                Code::call_std("type", 1),
                Code::Return,
            ];
            called(&mut vm_with(&story(&[main(&code)]), library), "main")
        };

        assert_eq!(run(Code::str("len")), gives(&[text("function")]));
        assert_eq!(run(Code::str("nope")), gives(&[text("nil")]));
        assert_eq!(run(Code::Int(1)), gives(&[text("nil")]));
    }

    #[test]
    fn indexing_a_value_that_holds_no_entries_raises_luau_s_error() {
        let index = |base: Code, key: Code| evaluate(&[base, key, Code::Index, Code::Return]);
        let long = "k".repeat(65);

        assert_eq!(
            index(Code::Nil, Code::str("x")),
            raises("attempt to index nil with 'x'")
        );
        assert_eq!(
            index(Code::Nil, Code::Int(1)),
            raises("attempt to index nil with number")
        );
        assert_eq!(
            index(Code::Int(1), Code::str("x")),
            raises("attempt to index number with 'x'")
        );
        assert_eq!(
            index(Code::True, Code::str("x")),
            raises("attempt to index boolean with 'x'")
        );
        assert_eq!(
            index(Code::get("pcall"), Code::str("x")),
            raises("attempt to index function with 'x'")
        );
        assert_eq!(
            index(Code::Nil, Code::str(&long)),
            raises("attempt to index nil with string")
        );
        assert_eq!(
            index(Code::Nil, Code::Str(b"ab\0cd".to_vec())),
            raises("attempt to index nil with 'ab'")
        );
        assert_eq!(
            index(Code::call_std("newproxy", 0), Code::str("x")),
            raises("attempt to index userdata with 'x'")
        );
    }

    #[test]
    fn a_write_goes_to_the_table_itself_unless_it_lacks_the_entry_and_has_a_newindex() {
        let statements = [
            Statement::new(&[Code::MakeTable { pairs: 0 }, Code::local("store")]),
            Statement::new(&[
                Code::str("held"),
                Code::Int(1),
                Code::MakeTable { pairs: 1 },
                Code::str("__newindex"),
                Code::get("store"),
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::local("t"),
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::str("held"),
                Code::Int(2),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::str("fresh"),
                Code::Int(3),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::str("held"),
                Code::Index,
                Code::get("t"),
                Code::str("fresh"),
                Code::Index,
                Code::get("store"),
                Code::str("fresh"),
                Code::Index,
                Code::Pack(3),
                Code::Return,
            ]),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(2.0), SurfaceValue::Nil, number(3.0)])
        );
    }

    #[test]
    fn a_newindex_function_is_called_with_the_table_the_key_and_the_value() {
        let handlers: &[(&str, &[&str], &[Code])] = &[(
            "__newindex",
            &["self", "key", "value"],
            &[
                Code::get("log"),
                Code::get("key"),
                Code::get("value"),
                Code::StoreIndex,
                Code::Void,
                Code::Return,
            ],
        )];
        let mut statements = Vec::from([Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::set("log"),
        ])]);
        statements.extend(table_with_metatable(handlers));
        statements.extend([
            Statement::new(&[
                Code::get("t"),
                Code::str("x"),
                Code::Int(9),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("log"),
                Code::str("x"),
                Code::Index,
                Code::get("t"),
                Code::str("x"),
                Code::Index,
                Code::Pack(2),
                Code::Return,
            ]),
        ]);

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(9.0), SurfaceValue::Nil])
        );
    }

    #[test]
    fn a_write_that_a_table_refuses_raises_luau_s_error() {
        let store = |base: &[Code], key: Code| {
            let mut code = Vec::from(base);
            code.extend([
                key,
                Code::Int(1),
                Code::StoreIndex,
                Code::Void,
                Code::Return,
            ]);
            evaluate(&code)
        };
        let table = [Code::MakeTable { pairs: 0 }];
        let frozen = [Code::MakeTable { pairs: 0 }, Code::call_std("freeze", 1)];
        let with_metatable = [
            Code::MakeTable { pairs: 0 },
            Code::call_std("freeze", 1),
            Code::MakeTable { pairs: 0 },
            Code::call_std("setmetatable", 2),
            Code::Return,
        ];

        assert_eq!(store(&table, Code::Nil), raises("table index is nil"));
        assert_eq!(
            store(&table, Code::Num(f64::NAN)),
            raises("table index is NaN")
        );
        assert_eq!(
            store(&frozen, Code::str("x")),
            raises("attempt to modify a readonly table")
        );
        assert_eq!(
            store(&frozen, Code::Nil),
            raises("attempt to modify a readonly table")
        );
        assert_eq!(
            store(&[Code::Nil], Code::str("x")),
            raises("attempt to index nil with 'x'")
        );
        assert_eq!(
            store(&[Code::Int(5)], Code::str("x")),
            raises("attempt to index number with 'x'")
        );
        assert_eq!(
            evaluate(&with_metatable),
            raises("attempt to modify a readonly table")
        );
    }

    #[test]
    fn a_chain_of_metatables_that_never_ends_raises_luau_s_error() {
        let looped = |key: &str, then: &[Code]| {
            let mut code = Vec::from([
                Code::MakeTable { pairs: 0 },
                Code::local("t"),
                Code::get("t"),
                Code::str(key),
                Code::get("t"),
                Code::MakeTable { pairs: 1 },
                Code::call_std("setmetatable", 2),
                Code::Pop,
            ]);
            code.extend_from_slice(then);
            evaluate(&code)
        };
        let read = [
            Code::get("t"),
            Code::str("missing"),
            Code::Index,
            Code::Return,
        ];
        let write = [
            Code::get("t"),
            Code::str("missing"),
            Code::Int(1),
            Code::StoreIndex,
            Code::Void,
            Code::Return,
        ];

        assert_eq!(
            looped("__index", &read),
            raises("'__index' chain too long; possible loop")
        );
        assert_eq!(
            looped("__newindex", &write),
            raises("'__newindex' chain too long; possible loop")
        );
    }
}
