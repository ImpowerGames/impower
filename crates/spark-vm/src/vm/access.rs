//! Reading and writing variables and the entries of tables.
//!
//! A variable is read by its name: a local of the function that is running, then a global, and then what the name means where the story holds no variable of it, which is the scene or function of that name or the library function of that name. A global that holds nil hides the script's function of its name and leaves the library's in view. A write that declares nothing goes to the local of the name, or to the global where the function has no such local. A local or a global that holds a reference to a variable is read and written as that variable, which is how a closure and the function that made it share one.
//!
//! An entry of a table is read and written as Luau reads and writes it: the table's own entry first, and its metatable's `__index` or `__newindex` where the table has no entry under the key. A metamethod that is a function runs inside the instruction that reached it.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Assignment, Instruction, PointerScope, StrForm, StringIndex, SymbolId};

use super::Story;
use super::link::{GLOBALS_TABLE, GlobalSlot};
use super::meta::Event;
use crate::error::{Fault, KeyShown, Raised};
use crate::heap::{StringId, Table, TableId, WriteError};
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

    /// What the story holds under the name `name`, whose global has the slot `global`: the local of the function that is running, read through the reference it holds where it holds one, and otherwise the global. A local that refers to the global of its own name is the binding of a closure that captured that global, and the name then reads as the global does.
    fn held(&self, name: StringId, global: Option<GlobalSlot>) -> Held {
        if let Some(local) = self.frames.local(name) {
            let Value::VarPtr(cell) = local.value else {
                return Held::Value(local.value);
            };
            if !global.is_some_and(|slot| self.globals.holds_cell(slot, cell)) {
                let referred = self.heap.cell(cell).unwrap_or(Value::Nil);
                return Held::Value(referred.or_nil());
            }
        }
        match global.and_then(|slot| self.globals.get(slot, &self.heap)) {
            Some(Value::Nil) => Held::Nil,
            Some(value) => Held::Value(value),
            None => Held::Nothing,
        }
    }

    /// The scene or function of the script that `symbol` names, as a value.
    fn flow_value(&self, symbol: SymbolId) -> Value {
        Value::Symbol(SymbolRef::new(symbol.get(), self.program.generation()))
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

    /// The value of the variable that `name` names: a local, a global, the table of globals for its name, the entry a dotted name leads to, the scene or function of that name, the library function of that name, or nil. A global that holds nil leaves the library function of its name in view, as Luau's globals leave its library, and hides a scene or function of the script, as an assignment of nil removes a function Luau's script defined.
    fn read_variable(&mut self, host: &mut dyn Host, name: StringIndex) -> Result<Value, Fault> {
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        let library = link
            .function
            .map_or(Value::Nil, |function| Value::Builtin(function.id));
        match self.held(string, link.global) {
            Held::Value(value) => return Ok(value),
            Held::Nil if library.is_nil() => return self.asked_of_globals(host, string),
            Held::Nil => return Ok(library),
            Held::Nothing => {}
        }
        if link.globals_table {
            return Ok(Value::Table(self.globals.table(&mut self.heap)));
        }
        let bytes = self.heap.string(string).unwrap_or_default();
        let path: Vec<Vec<u8>> = if bytes.contains(&b'.') {
            bytes.split(|byte| *byte == b'.').map(Vec::from).collect()
        } else {
            Vec::new()
        };
        if let Some(value) = self.read_path(host, &path)? {
            return Ok(value);
        }
        if let Some(flow) = link.flow {
            return Ok(self.flow_value(flow));
        }
        if link.function.is_some() {
            return Ok(library);
        }
        if path.is_empty() {
            return self.asked_of_globals(host, string);
        }
        self.read_named_path(host, &path)
    }

    /// What the name `name` reads as where the story holds nothing under it: nil, or what the table of globals gives for it where a script gave that table a metatable, since Luau reads a global through the table.
    fn asked_of_globals(&mut self, host: &mut dyn Host, name: StringId) -> Result<Value, Fault> {
        if !self.globals.is_guarded(&self.heap) {
            return Ok(Value::Nil);
        }
        let table = self.globals.table(&mut self.heap);
        self.index_value(host, Value::Table(table), Value::String(name))
    }

    /// The value a dotted name leads to: the variable its first part names, indexed by each part after it. `None` when the story holds no variable of the first part's name, so that the whole name may be that of a function. A global that holds nil is such a variable unless its name is that of a library function, which it leaves in view, or of a library's namespace, whose functions it leaves in view.
    fn read_path(&mut self, host: &mut dyn Host, path: &[Vec<u8>]) -> Result<Option<Value>, Fault> {
        let Some((first, rest)) = path.split_first() else {
            return Ok(None);
        };
        let name = self.heap.intern(first);
        let variable = match self.held(name, self.globals.slot_of(name)) {
            Held::Value(value) => Some(value),
            Held::Nil => match self.library.find(first) {
                Some(function) => Some(Value::Builtin(function)),
                None if self.library.has_namespace(first) => None,
                None => Some(self.asked_of_globals(host, name)?),
            },
            Held::Nothing if first == GLOBALS_TABLE => {
                Some(Value::Table(self.globals.table(&mut self.heap)))
            }
            Held::Nothing => None,
        };
        let Some(value) = variable else {
            return Ok(None);
        };
        self.index_by_each(host, value, rest).map(Some)
    }

    /// `value` indexed by each part of `parts` in turn, as Luau reads `value.a.b`.
    fn index_by_each(
        &mut self,
        host: &mut dyn Host,
        value: Value,
        parts: &[Vec<u8>],
    ) -> Result<Value, Fault> {
        let mut value = value;
        for part in parts {
            let key = Value::String(self.heap.intern(part));
            value = self.index_value(host, value, key)?;
        }
        Ok(value)
    }

    /// The value a dotted name leads to where its first part names no variable and the whole name names nothing, as Luau reads it. The longest run of leading parts that names a scene, a function of the script or a library function is that function, indexed by each part after it, which raises Luau's error for indexing a function. Where no run names one, the parts that name a library's namespace lead to nil at the part after them: nil is what the name gives where it ends there, and the part after that raises Luau's error for indexing nil. A first part that names nothing at all is nil itself, and the part after it raises that error.
    fn read_named_path(&mut self, host: &mut dyn Host, path: &[Vec<u8>]) -> Result<Value, Fault> {
        for parts in (1..path.len()).rev() {
            let Some((named, rest)) = path.split_at_checked(parts) else {
                continue;
            };
            let name = named.join(&b'.');
            let flow = self.linked.function(&name);
            let function = flow.map(|flow| self.flow_value(flow));
            let function = function.or_else(|| self.library.find(&name).map(Value::Builtin));
            if let Some(function) = function {
                return self.index_by_each(host, function, rest);
            }
        }
        let namespaces = (1..=path.len()).take_while(|parts| {
            let name = path.get(..*parts).unwrap_or_default().join(&b'.');
            self.library.has_namespace(&name)
        });
        let missing = namespaces.last().unwrap_or(0);
        if let (0, Some((first, rest))) = (missing, path.split_first()) {
            let first = self.heap.intern(first);
            let root = self.asked_of_globals(host, first)?;
            return self.index_by_each(host, root, rest);
        }
        match path.get(missing.saturating_add(1)) {
            Some(part) => {
                let key = Value::String(self.heap.intern(part));
                Err(self.index_error(Value::Nil, key))
            }
            None => Ok(Value::Nil),
        }
    }

    /// `SetVar`: pops a value and writes it to the variable that `name` names, as `assignment` says. A write of a global goes through the table of globals once a script froze that table or gave it a metatable, and a declaration of a global is refused by a frozen table.
    pub(super) fn set_variable(
        &mut self,
        host: &mut dyn Host,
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
                if self.globals.is_frozen(&self.heap) {
                    return Err(Raised::Readonly.into());
                }
                self.globals.set(slot, value, &mut self.heap);
                self.note_declared_global();
            } else {
                self.frames.declare(string, value);
            }
            return Ok(());
        }
        match self.frames.local(string) {
            Some(local) => {
                let Value::VarPtr(cell) = local.value else {
                    self.frames.set_local(string, value);
                    return Ok(());
                };
                let captured = link.global;
                let captured = captured.is_some_and(|slot| self.globals.holds_cell(slot, cell));
                if captured && self.globals.is_guarded(&self.heap) {
                    return self.store_global(host, string, value);
                }
                self.heap.set_cell(cell, value);
            }
            None => {
                let slot = self.global_slot(link.global, string)?;
                if self.globals.is_guarded(&self.heap) {
                    return self.store_global(host, string, value);
                }
                self.globals.set(slot, value, &mut self.heap);
            }
        }
        Ok(())
    }

    /// Writes `value` to the global named `name` through the table of globals, as Luau writes a global: a frozen table refuses the write, and the table's `__newindex` takes a write to a global that holds nothing.
    fn store_global(
        &mut self,
        host: &mut dyn Host,
        name: StringId,
        value: Value,
    ) -> Result<(), Fault> {
        let table = self.globals.table(&mut self.heap);
        self.store_value(host, Value::Table(table), Value::String(name), value)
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

    /// `Index`: pops a key and a base beneath it, and pushes the base's value at the key. Where the instruction looks a method up for the `CallMethod` after it and the base is one whose `__namecall` takes its method calls, the base is not asked for the method and nil is pushed, so that the call reaches the `__namecall`, as Luau asks it before any `__index`.
    pub(super) fn index(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let key = self.pop_one()?;
        let base = self.pop_one()?;
        let (key, base) = (self.heap.single(key), self.heap.single(base));
        let value = if self.named_call(base).is_some() && self.looks_up_method() {
            Value::Nil
        } else {
            self.index_value(host, base, key)?
        };
        self.stack.push(value);
        Ok(())
    }

    /// The `__namecall` that takes the method calls on `receiver`, or `None` where the receiver is asked for the method itself: Luau asks the `__namecall` of a receiver that is no table, and never a table's.
    pub(super) fn named_call(&self, receiver: Value) -> Option<Value> {
        if matches!(receiver, Value::Table(_)) {
            None
        } else {
            self.metamethod(receiver, Event::NameCall)
        }
    }

    /// Whether the instruction that is executing looks up the method of a method call, which is the instruction that stands before the call's `CallMethod` in its statement.
    fn looks_up_method(&self) -> bool {
        let Some(at) = self.executing else {
            return false;
        };
        let after = (at.instruction() as usize).saturating_add(1);
        let chunk = self.chunk(at.sequence(), at.entry());
        let next = chunk.and_then(|chunk| chunk.code().get(after));
        matches!(next, Some(Instruction::CallMethod { .. }))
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

    /// What indexing `base` with `key` gives where the base is no table or has no entry of its own under the key: a value, or the `__index` of its metatable to ask next. The table of globals gives the library function of the key's name, which stands behind a script's globals as Luau's library stands behind its own, until a script sets the table's metatable.
    fn index_handler(&mut self, base: Value, key: Value) -> Result<Indexed, Fault> {
        match base {
            Value::Table(table) => {
                if let Some(function) = self.library_global(table, key) {
                    return Ok(Indexed::Value(function));
                }
                let handler = self.metamethod(base, Event::Index);
                Ok(handler.map_or(Indexed::Value(Value::Nil), Indexed::Handler))
            }
            Value::Userdata(_) => {
                let handler = self.metamethod(base, Event::Index);
                handler
                    .map(Indexed::Handler)
                    .ok_or_else(|| self.index_error(base, key))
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

    /// The entry a table itself holds under `key`, where a string key of the table of globals reads the global of that name. Until a script assigns that global, the table's own name reads the table, and the name of a scene or a function of the script reads that function, which are the globals Luau's own table of globals holds for a script.
    pub(crate) fn own_entry(&self, table: TableId, key: Value) -> Value {
        if let Value::String(name) = key
            && self.globals.is_table(table)
        {
            let slot = self.globals.slot_of(name);
            let global = slot.and_then(|slot| self.globals.get(slot, &self.heap));
            let bytes = self.heap.string(name).unwrap_or_default();
            return match global {
                Some(value) => value,
                None if bytes == GLOBALS_TABLE => Value::Table(table),
                None => {
                    let flow = self.linked.function(bytes);
                    flow.map_or(Value::Nil, |flow| self.flow_value(flow))
                }
            };
        }
        let held = self.heap.table(table);
        held.map_or(Value::Nil, |held| held.get(key))
    }

    /// The library function that the table of globals gives under `key`, where `table` is that table, the library stands behind it and holds a function of the key's name.
    fn library_global(&self, table: TableId, key: Value) -> Option<Value> {
        if !self.globals.is_table(table) || !self.globals.gives_library() {
            return None;
        }
        let Value::String(name) = key else {
            return None;
        };
        let function = self.library.find(self.heap.string(name)?);
        function.map(Value::Builtin)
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

    /// Puts `value` under `key` of `table`, written to the table itself: its metatable is not asked. A string key of the table of globals writes the global of that name, which is assigned what a reference to a variable holds and is never bound to the variable.
    pub(crate) fn raw_set(
        &mut self,
        table: TableId,
        key: Value,
        value: Value,
    ) -> Result<(), Fault> {
        if let Value::String(name) = key
            && self.globals.is_table(table)
        {
            if self.globals.is_frozen(&self.heap) {
                return Err(Raised::Readonly.into());
            }
            let slot = self.global_slot(None, name)?;
            let value = self.plain(value);
            self.globals.set(slot, value, &mut self.heap);
            return Ok(());
        }
        let frozen = self.heap.table(table).is_some_and(Table::is_frozen);
        let refused = if frozen {
            Some(Raised::Readonly)
        } else {
            key_refusal(key)
        };
        if let Some(refused) = refused {
            return Err(refused.into());
        }
        match self.heap.table_mut(table) {
            Ok(mut held) => Ok(held.set(key, value)?),
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }

    /// Gives `table` the metatable `metatable`, or none. The table of globals gives no library function of its own from then on: Luau's reaches its library through the metatable it begins with, which the script's takes the place of.
    pub(crate) fn set_metatable(
        &mut self,
        table: TableId,
        metatable: Option<TableId>,
    ) -> Result<(), Fault> {
        match self.heap.table_mut(table) {
            Ok(mut held) => {
                held.set_metatable(metatable);
                if self.globals.is_table(table) {
                    self.globals.note_metatable();
                }
                Ok(())
            }
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }
}

/// What a story holds under a name.
#[derive(Clone, Copy, Debug)]
enum Held {
    /// The value of a local, or of a global that holds one.
    Value(Value),
    /// A global that holds nil, which hides a scene or function of the script of its name and leaves the library in view.
    Nil,
    /// No variable.
    Nothing,
}

/// What an index found where a table holds no entry of its own.
#[derive(Clone, Copy, Debug)]
enum Indexed {
    /// The value the index gives.
    Value(Value),
    /// The `__index` to ask next.
    Handler(Value),
}

/// Why a table takes no value under `key`, which is no key. Luau refuses a frozen table before it looks at the key, and so does the caller.
fn key_refusal(key: Value) -> Option<Raised> {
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
    use crate::native::{Builtin, NativeContext, NativeFault};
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
        assert_eq!(nested("nothing.x"), raises("attempt to index nil with 'x'"));
    }

    #[test]
    fn a_dotted_name_that_no_variable_begins_is_read_as_luau_reads_it() {
        let helper = Function::named("helper").body(&[Code::Int(7), Code::Return]);
        let read = |name: &str| {
            let mut library = library();
            library.define("math.floor", Builtin::new(type_of));
            library.define("os.date.parts", Builtin::new(type_of));
            let code = [Code::get(name), Code::Return];
            let story = story(&[helper.clone(), main(&code)]);
            called(&mut vm_with(&story, library), "main")
        };
        let of_nil = |key: &str| raises(&alloc::format!("attempt to index nil with '{key}'"));
        let of_a_function = raises("attempt to index function with 'x'");

        assert_eq!(read("nothing.x"), of_nil("x"));
        assert_eq!(read("nothing.x.y"), of_nil("x"));
        assert_eq!(read("helper.x"), of_a_function);
        assert_eq!(read("helper.x.y"), of_a_function);
        assert_eq!(read("pcall.x"), of_a_function);
        assert_eq!(read("math.floor.x"), of_a_function);
        assert_eq!(read("os.date.parts.x"), of_a_function);
        assert_eq!(read("math.nope"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read("math.nope.x"), of_nil("x"));
        assert_eq!(read("math.nope.x.y"), of_nil("x"));
        assert_eq!(read("os.date.nope"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read("os.date.nope.y"), of_nil("y"));
        assert_eq!(read("os.nope.parts"), of_nil("parts"));
    }

    fn rawget(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let Some(table) = context.table(0) else {
            return Err(context.error("invalid argument #1 to 'rawget' (table expected)"));
        };
        let held = context.raw_get(table, context.value(1));
        context.push(held);
        Ok(1)
    }

    fn rawset(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let Some(table) = context.table(0) else {
            return Err(context.error("invalid argument #1 to 'rawset' (table expected)"));
        };
        context.raw_set(table, context.value(1), context.value(2))?;
        context.truncate(1);
        Ok(1)
    }

    /// What `main` returns when its body is `statements`, beside the function `helper`, which returns 7, with `rawget` and `rawset` in the library.
    fn beside_helper(statements: &[Statement]) -> Returned {
        let helper = Function::named("helper").body(&[Code::Int(7), Code::Return]);
        let main = Function::named("main").statements(statements);
        let mut library = library();
        library.define("rawget", Builtin::new(rawget));
        library.define("rawset", Builtin::new(rawset));
        called(&mut vm_with(&story(&[helper, main]), library), "main")
    }

    #[test]
    fn a_frozen_table_of_globals_takes_no_write_of_a_global() {
        let writes = [Code::Int(5), Code::set("kept"), Code::Void, Code::Return];
        let frozen = |write: &[Code]| {
            let mut last = Vec::from(write);
            last.extend([Code::get("kept"), Code::Return]);
            beside_helper(&[
                Statement::new(&[Code::Int(1), Code::set("kept")]),
                local_function("write", "\0write", &[], &["kept"], &writes),
                Statement::new(&[Code::get("_G"), Code::call_std("freeze", 1), Code::Pop]),
                Statement::new(&last),
            ])
        };
        let through =
            |code: &[Code]| [&[Code::get("_G"), Code::str("fresh"), Code::Int(2)], code].concat();
        let refused = raises("attempt to modify a readonly table");

        assert_eq!(frozen(&[Code::Int(2), Code::set("fresh")]), refused);
        assert_eq!(frozen(&[Code::Int(2), Code::set("kept")]), refused);
        assert_eq!(frozen(&[Code::Int(2), Code::global("fresh")]), refused);
        assert_eq!(frozen(&through(&[Code::StoreIndex])), refused);
        assert_eq!(frozen(&through(&[Code::call_std("rawset", 3)])), refused);
        assert_eq!(
            frozen(&[Code::get("write"), Code::call_value(0), Code::Pop]),
            refused
        );
        assert_eq!(frozen(&[]), gives(&[number(1.0)]));
    }

    /// What `main` returns for `code` once the table of globals has a metatable whose `__index` answers `asked` and the key, and whose `__newindex` writes the value and 1 more to the global itself. The global `kept` holds 1 before that.
    fn with_asking_globals(code: &[Code]) -> Returned {
        let asked = [
            Code::str("asked "),
            Code::get("key"),
            Code::Intrinsic(IntrinsicOp::Concat),
            Code::Return,
        ];
        let took = [
            Code::get("held"),
            Code::get("key"),
            Code::get("value"),
            Code::Int(1),
            Code::Intrinsic(IntrinsicOp::Add),
            Code::call_std("rawset", 3),
            Code::Pop,
            Code::Void,
            Code::Return,
        ];
        beside_helper(&[
            Statement::new(&[Code::Int(1), Code::set("kept")]),
            local_function("asked", "\0asked", &["held", "key"], &[], &asked),
            local_function("took", "\0took", &["held", "key", "value"], &[], &took),
            Statement::new(&[
                Code::get("_G"),
                Code::str("__index"),
                Code::get("asked"),
                Code::str("__newindex"),
                Code::get("took"),
                Code::MakeTable { pairs: 2 },
                Code::call_std("setmetatable", 2),
                Code::Pop,
            ]),
            Statement::new(code),
        ])
    }

    #[test]
    fn a_global_the_story_does_not_hold_is_read_and_written_through_the_metatable_of_the_table_of_globals()
     {
        let read = |name: &str| with_asking_globals(&[Code::get(name), Code::Return]);
        let kind = |name: &str| {
            with_asking_globals(&[Code::get(name), Code::call_std("type", 1), Code::Return])
        };
        let written = |name: &str| {
            with_asking_globals(&[
                Code::Int(10),
                Code::set(name),
                Code::get(name),
                Code::Return,
            ])
        };
        let cleared = [
            Code::Nil,
            Code::set("kept"),
            Code::get("kept"),
            Code::Return,
        ];
        let through_the_table = [
            Code::get("_G"),
            Code::str("nowhere"),
            Code::Index,
            Code::Return,
        ];

        assert_eq!(read("nowhere"), gives(&[text("asked nowhere")]));
        assert_eq!(read("_G.nowhere"), gives(&[text("asked nowhere")]));
        assert_eq!(
            with_asking_globals(&through_the_table),
            gives(&[text("asked nowhere")])
        );
        assert_eq!(read("nowhere.x"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read("kept"), gives(&[number(1.0)]));
        assert_eq!(kind("helper"), gives(&[text("function")]));
        assert_eq!(kind("pcall"), gives(&[text("function")]));
        assert_eq!(written("fresh"), gives(&[number(11.0)]));
        assert_eq!(written("kept"), gives(&[number(10.0)]));
        assert_eq!(written("helper"), gives(&[number(10.0)]));
        assert_eq!(with_asking_globals(&cleared), gives(&[text("asked kept")]));
        assert_eq!(read("_G.pcall"), gives(&[text("asked pcall")]));
    }

    /// What `main` returns for `code` once `before` has run, beside the function `helper` and with the global `kept` holding 1.
    fn after(before: &[Code], code: &[Code]) -> Returned {
        beside_helper(&[
            Statement::new(&[Code::Int(1), Code::set("kept")]),
            Statement::new(before),
            Statement::new(code),
        ])
    }

    #[test]
    fn the_table_of_globals_gives_the_library_s_functions_until_a_script_sets_its_metatable() {
        let kind = |name: &str| [Code::get(name), Code::call_std("type", 1), Code::Return];
        let given = |metatable: Code| {
            let set = Code::call_std("setmetatable", 2);
            [Code::get("_G"), metatable, set, Code::Pop]
        };
        let untouched = [Code::Nil, Code::Pop];
        let frozen = [Code::get("_G"), Code::call_std("freeze", 1), Code::Pop];
        let empty = given(Code::MakeTable { pairs: 0 });
        let none = given(Code::Nil);
        let none_and_frozen = [none.as_slice(), frozen.as_slice()].concat();
        let kept = [Code::get("_G.kept"), Code::Return];
        let (function, nil) = (gives(&[text("function")]), gives(&[text("nil")]));

        assert_eq!(after(&untouched, &kind("_G.pcall")), function);
        assert_eq!(after(&frozen, &kind("_G.pcall")), function);
        assert_eq!(after(&empty, &kind("_G.pcall")), nil);
        assert_eq!(after(&empty, &kind("pcall")), function);
        assert_eq!(after(&empty, &kind("_G.helper")), function);
        assert_eq!(after(&empty, &kept), gives(&[number(1.0)]));
        assert_eq!(after(&none, &kind("_G.pcall")), nil);
        assert_eq!(after(&none, &kind("pcall")), function);
        assert_eq!(after(&none, &kind("_G.helper")), function);
        assert_eq!(after(&none_and_frozen, &kind("_G.pcall")), nil);
    }

    /// What `main` returns for `code` once the table of globals has a metatable whose `__index` is the table `answers` and whose `__newindex` is the table `store`, both locals of `main`. `answers` holds 42 under `answer` and the string `shadow` under `helper` and `kept`, `store` holds nothing, and the global `kept` holds 1.
    fn with_tables_behind_globals(code: &[Code]) -> Returned {
        let shadow = |name: &str| [Code::str(name), Code::str("shadow")];
        let answers = [
            [Code::str("answer"), Code::Int(42)].as_slice(),
            &shadow("helper"),
            &shadow("kept"),
            &[Code::MakeTable { pairs: 3 }, Code::local("answers")],
        ]
        .concat();
        beside_helper(&[
            Statement::new(&[Code::Int(1), Code::set("kept")]),
            Statement::new(&[Code::MakeTable { pairs: 0 }, Code::local("store")]),
            Statement::new(&answers),
            Statement::new(&[
                Code::get("_G"),
                Code::str("__index"),
                Code::get("answers"),
                Code::str("__newindex"),
                Code::get("store"),
                Code::MakeTable { pairs: 2 },
                Code::call_std("setmetatable", 2),
                Code::Pop,
            ]),
            Statement::new(code),
        ])
    }

    #[test]
    fn a_global_the_story_does_not_hold_is_read_through_a_table_that_is_the_index_of_its_table() {
        let read = |name: &str| with_tables_behind_globals(&[Code::get(name), Code::Return]);
        let kind = [Code::get("helper"), Code::call_std("type", 1), Code::Return];

        assert_eq!(read("answer"), gives(&[number(42.0)]));
        assert_eq!(read("_G.answer"), gives(&[number(42.0)]));
        assert_eq!(
            with_tables_behind_globals(&kind),
            gives(&[text("function")])
        );
        assert_eq!(read("kept"), gives(&[number(1.0)]));
        assert_eq!(read("nowhere"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read("answer.x"), raises("attempt to index number with 'x'"));
    }

    #[test]
    fn a_write_to_a_global_that_holds_nothing_goes_to_a_table_that_is_the_newindex_of_its_table() {
        let returned = |code: &[&[Code]], values: u32| {
            let code = [code.concat(), Vec::from([Code::Pack(values), Code::Return])].concat();
            with_tables_behind_globals(&code)
        };
        let nil = || SurfaceValue::Nil;
        let set = |value: i32, name: &str| [Code::Int(value), Code::set(name)];
        let placed = |key: Code, value: i32| {
            let value = Code::Int(value);
            [Code::get("_G"), key, value, Code::StoreIndex]
        };
        let both = |name: &str| [Code::get(name), Code::get(&alloc::format!("store.{name}"))];
        let raw = |name: &str| {
            let read = Code::call_std("rawget", 2);
            [Code::get("_G"), Code::str(name), read]
        };
        let at_one = |table: &str| [Code::get(table), Code::Int(1), Code::Index];
        let kind = Code::call_std("type", 1);
        let kind = [Code::get("pcall"), kind, Code::get("store.pcall")];
        let cleared = [Code::Nil, Code::set("kept")];

        assert_eq!(
            returned(&[&set(5, "fresh"), &both("fresh"), &raw("fresh")], 3),
            gives(&[nil(), number(5.0), nil()])
        );
        assert_eq!(
            returned(&[&set(6, "kept"), &both("kept")], 2),
            gives(&[number(6.0), nil()])
        );
        assert_eq!(
            returned(&[&set(7, "answer"), &both("answer")], 2),
            gives(&[number(42.0), number(7.0)])
        );
        assert_eq!(
            returned(&[&placed(Code::str("placed"), 8), &both("placed")], 2),
            gives(&[nil(), number(8.0)])
        );
        assert_eq!(
            returned(
                &[&placed(Code::Int(1), 9), &at_one("_G"), &at_one("store")],
                2
            ),
            gives(&[nil(), number(9.0)])
        );
        assert_eq!(
            returned(&[&placed(Code::str("pcall"), 10), &kind, &raw("pcall")], 3),
            gives(&[text("function"), number(10.0), nil()])
        );
        assert_eq!(
            returned(
                &[&cleared, &set(11, "kept"), &both("kept"), &raw("kept")],
                3
            ),
            gives(&[text("shadow"), number(11.0), nil()])
        );
    }

    #[test]
    fn the_table_of_globals_holds_the_script_s_functions_and_gives_the_library_s() {
        let entry = |name: &str| [Code::get("_G"), Code::str(name), Code::Index];
        let raw = |name: &str| {
            [
                Code::get("_G"),
                Code::str(name),
                Code::call_std("rawget", 2),
            ]
        };
        let kind = Code::call_std("type", 1);
        let mut code = Vec::new();
        for name in ["helper", "pcall", "_G", "nowhere"] {
            code.extend(entry(name));
            code.push(kind.clone());
            code.extend(raw(name));
            code.push(kind.clone());
        }
        code.extend([Code::get("_G.helper"), Code::call_value(0)]);
        code.extend([Code::get("_G.pcall"), kind]);
        code.extend([Code::Pack(10), Code::Return]);

        let kinds = [
            "function", "function", "function", "nil", "table", "table", "nil", "nil",
        ];
        let mut held: Vec<SurfaceValue> = kinds.iter().map(|kind| text(kind)).collect();
        held.extend([number(7.0), text("function")]);
        assert_eq!(beside_helper(&[Statement::new(&code)]), gives(&held));
        assert_eq!(
            beside_helper(&[Statement::new(&[Code::get("_G.helper.x"), Code::Return])]),
            raises("attempt to index function with 'x'")
        );
        assert_eq!(
            beside_helper(&[Statement::new(&[Code::get("_G.nowhere.x"), Code::Return])]),
            raises("attempt to index nil with 'x'")
        );
    }

    #[test]
    fn a_global_that_holds_nil_hides_a_function_of_the_script_and_not_one_of_the_library() {
        let kind = Code::call_std("type", 1);
        let statements = [
            Statement::new(&[Code::Nil, Code::set("helper")]),
            Statement::new(&[
                Code::get("_G"),
                Code::str("pcall"),
                Code::Nil,
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("helper"),
                kind.clone(),
                Code::get("_G.helper"),
                kind.clone(),
                Code::get("pcall"),
                kind.clone(),
                Code::get("_G"),
                Code::str("pcall"),
                Code::Index,
                kind.clone(),
                Code::get("_G"),
                Code::str("pcall"),
                Code::call_std("rawget", 2),
                kind,
                Code::Pack(5),
                Code::Return,
            ]),
        ];

        assert_eq!(
            beside_helper(&statements),
            gives(&[
                text("nil"),
                text("nil"),
                text("function"),
                text("function"),
                text("nil")
            ])
        );
    }

    #[test]
    fn a_dotted_name_whose_first_part_is_a_global_that_holds_nil_leaves_the_library_in_view() {
        let read = |cleared: &str, name: &str| {
            let mut library = library();
            library.define("rawget", Builtin::new(rawget));
            library.define("math.floor", Builtin::new(type_of));
            let helper = Function::named("helper").body(&[Code::Int(7), Code::Return]);
            let main = Function::named("main").statements(&[
                Statement::new(&[Code::Nil, Code::set(cleared)]),
                Statement::new(&[Code::get(name), Code::Return]),
            ]);
            called(&mut vm_with(&story(&[helper, main]), library), "main")
        };
        let kind = |cleared: &str, name: &str| {
            let mut library = library();
            library.define("math.floor", Builtin::new(type_of));
            let main = Function::named("main").statements(&[
                Statement::new(&[Code::Nil, Code::set(cleared)]),
                Statement::new(&[Code::get(name), Code::call_std("type", 1), Code::Return]),
            ]);
            called(&mut vm_with(&story(&[main]), library), "main")
        };

        assert_eq!(
            read("pcall", "pcall.x"),
            raises("attempt to index function with 'x'")
        );
        assert_eq!(
            read("helper", "helper.x"),
            raises("attempt to index nil with 'x'")
        );
        assert_eq!(kind("math", "math.floor"), gives(&[text("function")]));
        assert_eq!(read("math", "math.nope"), gives(&[SurfaceValue::Nil]));
        assert_eq!(
            read("math", "math.nope.x"),
            raises("attempt to index nil with 'x'")
        );
    }

    #[test]
    fn a_closure_that_captured_a_global_reads_it_as_the_global_reads_once_it_holds_nil() {
        let kind = Code::call_std("type", 1);
        let reads = [
            Code::get("helper"),
            kind.clone(),
            Code::get("pcall"),
            kind,
            Code::Pack(2),
            Code::Return,
        ];
        let read = local_function("read", "\0read", &[], &["helper", "pcall"], &reads);
        let clearing = |name: &str| {
            Statement::new(&[
                Code::get("_G"),
                Code::str(name),
                Code::Nil,
                Code::StoreIndex,
            ])
        };
        let statements = [
            read,
            clearing("helper"),
            clearing("pcall"),
            Statement::new(&[Code::get("read"), Code::call_value(0), Code::Return]),
        ];

        assert_eq!(
            beside_helper(&statements),
            gives(&[text("nil"), text("function")])
        );
    }

    #[test]
    fn a_local_that_refers_to_another_variable_reads_that_variable_and_nothing_else() {
        let code = [
            Code::GlobalPtr("pcall".into()),
            Code::local("alias"),
            Code::get("alias"),
            Code::Int(3),
            Code::set("alias"),
            Code::get("alias"),
            Code::get("pcall"),
            Code::Pack(3),
            Code::Return,
        ];

        assert_eq!(
            evaluate(&code),
            gives(&[SurfaceValue::Nil, number(3.0), number(3.0)])
        );
    }

    #[test]
    fn a_closure_that_captured_the_name_of_a_function_reads_the_function_until_it_is_assigned() {
        let kind = Code::call_std("type", 1);
        let reads = [
            Code::get("helper"),
            kind.clone(),
            Code::get("pcall"),
            kind.clone(),
            Code::get("_G"),
            kind,
            Code::get("nowhere"),
            Code::Pack(4),
            Code::Return,
        ];
        let captured = ["helper", "pcall", "_G", "nowhere"];
        let read = local_function("read", "\0read", &[], &captured, &reads);
        let replaces = [
            Code::str("replaced"),
            Code::set("helper"),
            Code::Int(4),
            Code::set("nowhere"),
            Code::Void,
            Code::Return,
        ];
        let names = ["helper", "nowhere"];
        let replace = local_function("replace", "\0replace", &[], &names, &replaces);
        let reading = [Code::get("read"), Code::call_value(0), Code::Return];
        let replacing = [
            Code::get("replace"),
            Code::call_value(0),
            Code::Pop,
            Code::get("helper"),
            Code::get("_G.helper"),
            Code::get("nowhere"),
            Code::get("read"),
            Code::call_value(0),
            Code::Pack(4),
            Code::Return,
        ];
        let kinds = |helper: &str, nowhere: SurfaceValue| {
            [text(helper), text("function"), text("table"), nowhere]
        };

        assert_eq!(
            beside_helper(&[read.clone(), Statement::new(&reading)]),
            gives(&kinds("function", SurfaceValue::Nil))
        );
        let mut replaced = Vec::from([text("replaced"), text("replaced"), number(4.0)]);
        replaced.extend(kinds("string", number(4.0)));
        assert_eq!(
            beside_helper(&[read, replace, Statement::new(&replacing)]),
            gives(&replaced)
        );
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
