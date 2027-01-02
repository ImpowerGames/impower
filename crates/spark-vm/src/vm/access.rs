//! Reading and writing variables and the entries of tables.
//!
//! A name can carry the mark of the declaration it means, which the compiler writes ([`Mark`]): the mark says which of a frame's locals of the name an instruction may mean, and the name without it is the global's and what the name falls back to.
//!
//! A variable is read by its name, as Luau reads one: a local of the function that is running, then the library's function of the name where no instruction of the program assigns the name and the script defines nothing under it, and otherwise what the table of globals gives, which is the global of the name, the scene or function of the script of that name, and what stands behind the table. A global that holds nil hides the script's function of its name. A write that declares nothing goes to the local of the name, or to the global where the function has no such local. A local or a global that holds a reference to a variable is read and written as that variable, which is how a closure and the function that made it share one.
//!
//! An entry of a table is read and written as Luau reads and writes it: the table's own entry first, and its metatable's `__index` or `__newindex` where the table has no entry under the key. A metamethod that is a function runs inside the instruction that reached it.

use alloc::string::String;
use alloc::vec::Vec;

use spark_program::{Assignment, Instruction, PointerScope, StrForm, StringIndex, SymbolId};

use super::Story;
use super::globals::{referred, referred_until};
use super::link::{GLOBALS_TABLE, GlobalSlot, Name};
use super::meta::Event;
use super::place::Mark;
use crate::error::{Fault, KeyShown, Raised};
use crate::heap::{
    CellId, HoldsTables, NextError, StringId, Table, TableId, TableMut, WriteError, found_in,
    joined,
};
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

    /// The name that the string `string` of the program writes a variable by, in this story's heap, without the mark of a declaration: the name of the global, and what the table of globals and a fallback know the variable by.
    pub(super) fn name_of(&self, string: StringIndex) -> Result<StringId, Fault> {
        let marked = self.marked.get(string.get()).and_then(Option::as_ref);
        let written = self.strings.get(string.get()).copied();
        let name = marked.map(|marked| marked.name).or(written);
        Ok(name.ok_or(VmAbort::Unlinked)?)
    }

    /// The declarations that the string `string` of the program may mean, which its mark lists.
    fn mark_of(&self, string: StringIndex) -> &Mark {
        let marked = self.marked.get(string.get()).and_then(Option::as_ref);
        marked.map_or(&Mark::Unmarked, |marked| &marked.mark)
    }

    /// The local that a write of the string `string` declares: the name without its number, and the number. A name written with a number, as `a~2` is, declares that declaration of `a`, and any other name declares the one its whole spelling names.
    pub(super) fn declared(&self, string: StringIndex) -> Result<(StringId, u32), Fault> {
        let marked = self.marked.get(string.get()).and_then(Option::as_ref);
        if let Some(marked) = marked
            && let Mark::Deepest(number) = marked.mark
            && !self.linked.name(string).dotted
        {
            return Ok((marked.name, number));
        }
        let written = self.strings.get(string.get()).copied();
        Ok((written.ok_or(VmAbort::Unlinked)?, 0))
    }

    /// What the local at `place` among the call stack's locals gives a script that reads it, where the global of the name that was read has the slot `global`: the value it holds, or the value of the variable it refers to where it holds a reference, which is nil where that variable holds nothing. `None` where `place` is none, which is a name the function has no local of, and for a local that refers to the global of its own name, which is the binding of a closure that captured that global: the name then reads as the global does.
    fn local_value(&mut self, place: Option<usize>, global: Option<GlobalSlot>) -> Option<Value> {
        let local = self.frames.at(place?)?;
        let Value::VarPtr(cell) = local.value else {
            return Some(local.value);
        };
        let reached = referred(&self.heap, cell);
        if global.is_some_and(|slot| self.globals.holds_cell(slot, reached)) {
            return None;
        }
        self.note_reference(cell);
        Some(self.plain(Value::VarPtr(reached)))
    }

    /// What the variable that `name` names holds, as a local of the function that is running or as a global, or `None` where the story holds no variable of the name.
    pub(super) fn variable_held(&mut self, name: StringIndex) -> Result<Option<Value>, Fault> {
        let global = self.slot_linked(self.linked.name(name));
        let written = self.name_of(name)?;
        let local = self.frames.find(written, self.mark_of(name));
        let local = self.local_value(local, global);
        if local.is_some() {
            return Ok(local);
        }
        self.note_global(written);
        let slot = global.or_else(|| self.globals.slot_of(written));
        Ok(slot.and_then(|slot| self.globals.get(slot, &self.heap)))
    }

    /// The scene or function of the script that `symbol` names, as a value.
    pub(super) fn flow_value(&self, symbol: SymbolId) -> Value {
        Value::Symbol(SymbolRef::new(symbol.get(), self.program.generation()))
    }

    /// Notes that a script read the variable named `name`, as [`Story::variable_named`] gives it.
    pub(crate) fn note_variable(&mut self, name: &[u8]) {
        if !self.tracker.records() {
            return;
        }
        let name = self.heap.intern(name);
        let place = self.frames.find(name, &Mark::Unmarked);
        match place.and_then(|place| self.frames.at(place)) {
            Some(local) => {
                if let Value::VarPtr(cell) = local.value {
                    self.note_reference(cell);
                }
            }
            None => self.note_global(name),
        }
    }

    /// What the variable named `name` holds: the running function's local of that name, or the global, or nil where there is neither.
    pub(crate) fn variable_named(&self, name: &[u8]) -> Value {
        let Some(name) = self.heap.find(name) else {
            return Value::Nil;
        };
        let place = self.frames.find(name, &Mark::Unmarked);
        let local = place.and_then(|place| self.frames.at(place));
        let held = local.map(|local| local.value).or_else(|| {
            let slot = self.globals.slot_of(name)?;
            self.globals.get(slot, &self.heap)
        });
        held.map_or(Value::Nil, |held| self.plain(held))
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

    /// The value of the variable that `name` names, as Luau reads a name. A local of the function that is running comes first. A name that linking found imported is what the library holds under it whatever the table of globals holds, as Luau reads a library's name once, when a script that never assigns it loads. Any other name is read through the table of globals: the global of the name where it holds a value, the table itself under its own name, the scene or function of the script of that name unless the global holds nil, as an assignment of nil removes a function a Luau script defined, and then what stands behind the table.
    fn read_variable(&mut self, host: &mut dyn Host, name: StringIndex) -> Result<Value, Fault> {
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        if link.dotted {
            return self.read_dotted(host, name, link, string);
        }
        let local = self.frames.find(string, self.mark_of(name));
        let global = self.slot_linked(link);
        if let Some(value) = self.local_value(local, global) {
            return Ok(value);
        }
        let held = global.and_then(|slot| self.globals.get(slot, &self.heap));
        if !link.globals_table || held.is_some() {
            self.note_global(string);
        }
        if self.is_imported(link) {
            return Ok(self.library_named(link, string));
        }
        match held {
            Some(Value::Nil) => self.behind_globals(host, link, string),
            Some(value) => Ok(value),
            None if link.globals_table => Ok(Value::Table(self.globals_table())),
            None => match link.flow {
                Some(flow) => Ok(self.flow_value(flow)),
                None => self.behind_globals(host, link, string),
            },
        }
    }

    /// Whether a read of a name that linking resolved as `link` is what the library holds under it, whatever the table of globals holds.
    pub(super) const fn is_imported(&self, link: Name) -> bool {
        link.imported && self.globals.keeps_imports()
    }

    /// What the library holds under the name `name`, which linking resolved as `link`: a function, a constant, the table of a namespace, or nil where it holds nothing.
    fn library_named(&mut self, link: Name, name: StringId) -> Value {
        match link.function {
            Some(function) => Value::Builtin(function.id),
            None if link.library_value => self.library_value(name),
            None => Value::Nil,
        }
    }

    /// What stands behind the table of globals for the name `name`, which linking resolved as `link` and under which the table holds nothing of its own: what the library holds under it until a script sets the table's metatable, and from then on what that metatable gives.
    fn behind_globals(
        &mut self,
        host: &mut dyn Host,
        link: Name,
        name: StringId,
    ) -> Result<Value, Fault> {
        if self.globals.gives_library() {
            Ok(self.library_named(link, name))
        } else {
            self.asked_of_globals(host, name)
        }
    }

    /// What the table of globals gives for the name `name`, under which the story holds nothing: nil, or what indexing the table gives where a script froze it or gave it a metatable, since Luau reads a global through the table.
    fn asked_of_globals(&mut self, host: &mut dyn Host, name: StringId) -> Result<Value, Fault> {
        if !self.globals.is_guarded(&self.heap) {
            return Ok(Value::Nil);
        }
        let table = self.globals_table();
        self.index_value(host, Value::Table(table), Value::String(name))
    }

    /// The value the dotted name `string` leads to, which the program writes as the string `written`, as Luau reads `a.b.c`: what its first part names, indexed by each part after it. A local of the first part's name comes first, which is one of the declarations the mark on that part lists. A whole name that linking found imported is what the library holds under it, whatever the table of globals holds. Otherwise the first part is read through the table of globals: the global of that name where it holds a value, the table itself for its own name, and what the script and what stands behind the table give where the global holds nothing.
    fn read_dotted(
        &mut self,
        host: &mut dyn Host,
        written: StringIndex,
        link: Name,
        string: StringId,
    ) -> Result<Value, Fault> {
        let bytes = self.heap.string(string).unwrap_or_default();
        let path: Vec<Vec<u8>> = bytes.split(|byte| *byte == b'.').map(Vec::from).collect();
        let Some((first, rest)) = path.split_first() else {
            return Ok(Value::Nil);
        };
        let root = self.heap.intern(first);
        let slot = self.globals.slot_of(root);
        let local = self.frames.find(root, self.mark_of(written));
        if let Some(value) = self.local_value(local, slot) {
            return self.index_by_each(host, value, rest);
        }
        let held = slot.and_then(|slot| self.globals.get(slot, &self.heap));
        if first != GLOBALS_TABLE || held.is_some() {
            self.note_global(root);
        }
        if self.is_imported(link) {
            return Ok(self.library_named(link, string));
        }
        match held {
            Some(Value::Nil) => self.read_behind(host, &path, Root::HoldsNil),
            Some(value) => self.index_by_each(host, value, rest),
            None if first == GLOBALS_TABLE => {
                let table = Value::Table(self.globals_table());
                self.index_by_each(host, table, rest)
            }
            None => self.read_behind(host, &path, Root::Unheld),
        }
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

    /// The value a dotted name leads to where the global of its first part holds no value, which `root` tells from one that holds nil. The longest run of leading parts that names a scene or a function of the script is that function, indexed by each part after it; a first part alone names none where its global holds nil. Then what stands behind the table of globals answers for the first part, and is indexed by each part after it: what the library holds under that part until a script sets the table's metatable, and from then on what the table gives for it.
    fn read_behind(
        &mut self,
        host: &mut dyn Host,
        path: &[Vec<u8>],
        root: Root,
    ) -> Result<Value, Fault> {
        let shortest = match root {
            Root::Unheld => 1,
            Root::HoldsNil => 2,
        };
        for parts in (shortest..=path.len()).rev() {
            let Some((named, rest)) = path.split_at_checked(parts) else {
                continue;
            };
            if let Some(flow) = self.linked.function(&named.join(&b'.')) {
                return self.index_by_each(host, self.flow_value(flow), rest);
            }
        }
        let Some((first, rest)) = path.split_first() else {
            return Ok(Value::Nil);
        };
        let first = self.heap.intern(first);
        let held = if self.globals.gives_library() {
            self.library_value(first)
        } else {
            self.asked_of_globals(host, first)?
        };
        self.index_by_each(host, held, rest)
    }

    /// `SetVar`: pops a value and writes it to the variable that `name` names, as `assignment` says. A write that declares a variable binds the name as it is written, and binds the variable to another where the value is a reference to one: to the variable that [`Story::bound_to`] gives, as it stands when the write runs. Any other write goes to the declaration the name's mark means, follows the references that variable holds to the variable at their end, and gives that one what a reference holds. A write that reaches a global goes through the table of globals once a script froze that table or gave it a metatable, whether it named the global or a variable that refers to it, and a declaration of a global is refused by a frozen table.
    pub(super) fn set_variable(
        &mut self,
        host: &mut dyn Host,
        name: StringIndex,
        assignment: Assignment,
    ) -> Result<(), Fault> {
        let value = self.pop_one()?;
        let value = self.written(value, assignment);
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        if assignment.declares() {
            if assignment.is_global() {
                let slot = self.global_slot(link, string)?;
                if self.globals.is_frozen(&self.heap) {
                    return Err(Raised::Readonly.into());
                }
                let value = self.bound_to(value);
                self.globals.declare(slot, value, &mut self.heap);
                self.note_assigned(slot);
                self.note_declared_global();
            } else {
                let (declared, number) = self.declared(name)?;
                let value = self.bound_to(value);
                self.frames.declare(declared, number, value);
            }
            return Ok(());
        }
        let local = self.frames.find(string, self.mark_of(name));
        match local.and_then(|place| Some((place, self.frames.at(place)?))) {
            Some((place, local)) => {
                let Value::VarPtr(cell) = local.value else {
                    self.frames.set_at(place, value);
                    return Ok(());
                };
                let cell = referred(&self.heap, cell);
                self.store_cell(host, cell, value)
            }
            None => {
                let slot = self.global_slot(link, string)?;
                if !self.globals.is_guarded(&self.heap) {
                    self.assign_global(slot, value);
                    return Ok(());
                }
                match self.globals.bound(slot, &self.heap) {
                    Some(cell) => self.store_cell(host, cell, value),
                    None => self.store_global(host, string, value),
                }
            }
        }
    }

    /// What a variable that is declared with `value` holds. A reference binds it to the variable at the end of the references that one leads through. The reference from a waiting thread's variable to the fork's is not one of those, since it stands only while the fork has the variable. Any other value is the variable's own.
    fn bound_to(&self, value: Value) -> Value {
        if let Value::VarPtr(cell) = value {
            let lent = |cell| self.threads.lends(cell);
            Value::VarPtr(referred_until(&self.heap, cell, lent))
        } else {
            value
        }
    }

    /// The value a `SetVar` writes of the one it popped. A write that declares its variable keeps a reference, which binds the variable, and the write of a variadic function's `...` keeps every value it is given. Any other write takes one value, and takes what a reference holds.
    fn written(&self, value: Value, assignment: Assignment) -> Value {
        let several = assignment.keeps_every_value() && !matches!(value, Value::VarPtr(_));
        match (several, assignment.declares()) {
            (true, _) => value,
            (false, true) => self.heap.single(value),
            (false, false) => self.plain(value),
        }
    }

    /// Writes `value` to the variable whose cell is `cell`, the cell at the end of whatever references led to it. Where the cell is a global's own and a script guarded the table of globals, the write goes through the table, as a write of that global by its name does; a local's cell, and any cell while the table is unguarded, is written itself.
    fn store_cell(&mut self, host: &mut dyn Host, cell: CellId, value: Value) -> Result<(), Fault> {
        if self.globals.is_guarded(&self.heap)
            && let Some(global) = self.globals.name_of_cell(cell)
        {
            return self.store_global(host, global, value);
        }
        self.heap.set_cell(cell, value);
        self.note_written_cell(cell);
        Ok(())
    }

    /// Writes `value` to the global named `name` through the table of globals, as Luau writes a global: a frozen table refuses the write, and the table's `__newindex` takes a write to a global that holds nothing.
    fn store_global(
        &mut self,
        host: &mut dyn Host,
        name: StringId,
        value: Value,
    ) -> Result<(), Fault> {
        let table = self.globals_table();
        self.store_value(host, Value::Table(table), Value::String(name), value)
    }

    /// The slot of the global that linking found under a name, where it found one.
    fn slot_linked(&self, link: Name) -> Option<GlobalSlot> {
        self.globals.linked(link.global?)
    }

    /// The slot of the global named `name`, which linking resolved as `link`.
    fn global_slot(&mut self, link: Name, name: StringId) -> Result<GlobalSlot, Fault> {
        let slot = self.slot_linked(link);
        let slot = slot.or_else(|| self.globals.slot_for(name));
        Ok(slot.ok_or(VmAbort::Unlinked)?)
    }

    /// `VarPtr`: pushes a reference to the variable that `name` names, which is the same reference each time for one variable. The variable is the local of the function that is running that the name's mark means, or the global of the name where the function has none or where `scope` asks for the global.
    pub(super) fn push_pointer(
        &mut self,
        name: StringIndex,
        scope: PointerScope,
    ) -> Result<(), Fault> {
        let link = self.linked.name(name);
        let string = self.name_of(name)?;
        let local = match scope {
            PointerScope::Nearest => self.frames.find(string, self.mark_of(name)),
            PointerScope::Global | PointerScope::RootSlot => None,
        };
        let cell = if let Some(cell) = local.and_then(|place| self.cell_of_local(place)) {
            cell
        } else {
            let slot = self.global_slot(link, string)?;
            let cell = self.globals.cell(slot, &mut self.heap);
            cell.ok_or(VmAbort::Unlinked)?
        };
        self.stack.push(Value::VarPtr(cell));
        Ok(())
    }

    /// The cell of the variable that the local at `place` among the call stack's locals is, or refers to. A local that holds its value itself is moved to a cell of its own first. `None` where the call stack holds no local there.
    pub(super) fn cell_of_local(&mut self, place: usize) -> Option<CellId> {
        let local = self.frames.at(place)?;
        if let Value::VarPtr(cell) = local.value {
            self.frames.give_out(place);
            return Some(cell);
        }
        let cell = self.heap.new_cell(local.value);
        self.frames.capture(place, cell);
        Some(cell)
    }

    /// `Index`: pops a key and a base beneath it, and pushes the base's value at the key. Where the instruction looks a method up for the `CallMethod` after it and the base is one whose `__namecall` takes its method calls, the base is not asked for the method and nil is pushed, so that the call reaches the `__namecall`, as Luau asks it before any `__index`.
    pub(super) fn index(&mut self, host: &mut dyn Host) -> Result<(), Fault> {
        let key = self.pop_one()?;
        let base = self.pop_one()?;
        let (key, base) = (self.heap.single(key), self.heap.single(base));
        self.note_named_call(base);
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

    /// The value of `base` at `key`, as Luau indexes: a table's own entry, or what its metatable's `__index` gives, which for a function is what the function returns for the table and the key. Story text reads the entry under the string it shows, and a function is given the text itself.
    pub(super) fn index_value(
        &mut self,
        host: &mut dyn Host,
        base: Value,
        key: Value,
    ) -> Result<Value, Fault> {
        let filed = self.heap.key_of(key)?;
        let mut base = base;
        for link in 0..MOST_LINKS {
            if let Value::Table(table) = base {
                self.note_entry(table, filed);
                let own = self.own_entry(table, filed);
                match self.defined_entry(table, filed, own, link) {
                    Entry::Value(value) => return Ok(value),
                    Entry::Above(above) => {
                        base = Value::Table(above);
                        continue;
                    }
                    Entry::Nothing => {}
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

    /// What a table gives for a key under which it holds `own` itself, as `link` counts the tables that a read went through before it. A table that is no part of a definition gives what it holds. A definition gives its names, a kind that another inherits from gives the field that its listing of a definition hides, a nil that a table holds of its own is given as it is, and a block reads what it does not hold from the table above it.
    fn defined_entry(&self, table: TableId, key: Value, own: Value, link: usize) -> Entry {
        let held = self.heap.table(table);
        let is_plain = held.is_none_or(|held| held.metatable().is_none() && held.notes().is_none());
        if is_plain || (link == 0 && !own.is_nil()) {
            return if own.is_nil() {
                Entry::Nothing
            } else {
                Entry::Value(own)
            };
        }
        if held.is_some_and(|held| own.is_nil() && held.is_cleared(key)) {
            return Entry::Value(Value::Nil);
        }
        if !own.is_nil()
            && let Some(value) = self.heap.inherited_entry(table, key)
        {
            return Entry::Value(value);
        }
        if link == 0
            && let Some(name) = self.heap.name_field(table, key)
        {
            return Entry::Value(name);
        }
        if !self.heap.is_block(table) {
            return Entry::Nothing;
        }
        let above = self.heap.inherited_from(table);
        above.map_or(Entry::Value(Value::Nil), Entry::Above)
    }

    /// What a library function that asks no metatable reads under `key` of `table`: what the table itself holds, or what a block of a definition reads from the definition, or a definition's own name.
    pub(crate) fn raw_get(&self, table: TableId, key: Value) -> Value {
        let own = self.own_entry(table, key);
        let metatable = self.heap.table(table).and_then(Table::metatable);
        if !own.is_nil() || metatable.is_none() {
            return own;
        }
        if self.heap.is_block(table) {
            let held = found_in(&self.heap.block_fields(table), key);
            if held.is_some() {
                return held.unwrap_or(Value::Nil);
            }
        }
        self.heap.name_field(table, key).unwrap_or(Value::Nil)
    }

    /// How many values `table` holds in a row from the key 1, with those that a block of a definition reads from the definition.
    pub(crate) fn length_of(&mut self, table: TableId) -> usize {
        if !self.heap.is_block(table) {
            return self.heap.length(table).unwrap_or(0);
        }
        let fields = self.heap.block_fields(table);
        let keys = (1..=fields.len()).map(|key| Value::Number(key as f64));
        let held = |key: &Value| found_in(&fields, *key).is_some_and(|held| !held.is_nil());
        keys.take_while(held).count()
    }

    /// The field that a walk through `table` comes to after the one under `key`, as [`Story::entry_after`] gives it, with those that a block of a definition reads from the definition.
    pub(crate) fn field_after(
        &mut self,
        table: TableId,
        key: Value,
    ) -> Result<Option<(Value, Value)>, NextError> {
        if !self.heap.is_block(table) {
            return self.entry_after(table, key);
        }
        let fields = self.heap.block_fields(table);
        let from = if key.is_nil() {
            0
        } else {
            match fields.iter().position(|(held, _)| *held == key) {
                Some(place) => place.saturating_add(1),
                None => return self.own_field_after(table, key),
            }
        };
        let mut after = fields.into_iter().skip(from);
        Ok(after.find(|(_, value)| !value.is_nil()))
    }

    /// The field that a walk through the block `table` comes to after the one under `key`, a key of the block's own whose value was cleared since the walk reached it. A walk comes to the fields that the block inherits before those that it alone has.
    fn own_field_after(
        &mut self,
        table: TableId,
        key: Value,
    ) -> Result<Option<(Value, Value)>, NextError> {
        let above = self.heap.inherited_from(table);
        let above = above.filter(|above| !self.heap.is_defined(Value::Table(*above)));
        let inherited = above.map_or_else(Vec::new, |above| self.heap.block_fields(above));
        let mut after = self.entry_after(table, key)?;
        while let Some((next, _)) = after
            && found_in(&inherited, next).is_some()
        {
            after = self.entry_after(table, next)?;
        }
        Ok(after)
    }

    /// What indexing `base` with `key` gives where the base is no table or has no entry of its own under the key: a value, or the `__index` of its metatable to ask next.
    fn index_handler(&mut self, base: Value, key: Value) -> Result<Indexed, Fault> {
        match base {
            Value::Table(_) => {
                let handler = self.asked_metamethod(base, Event::Index);
                Ok(handler.map_or(Indexed::Value(Value::Nil), Indexed::Handler))
            }
            Value::Userdata(_) => {
                let handler = self.asked_metamethod(base, Event::Index);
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
            | Value::Tag(_)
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

    /// The function of the string library that a string gives under `key`, or nil when the library holds none of that name.
    fn string_member(&self, key: Value) -> Value {
        let Value::String(key) = key else {
            return Value::Nil;
        };
        let member = self.heap.string(key).unwrap_or_default();
        let name = joined(&[b"string.", member]).ok();
        let function = name.and_then(|name| self.library.find(&name));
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
            | Value::Tag(_)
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

    /// Writes `value` to `base` at `key`, as Luau assigns: to a table's own entry where it holds one or has no `__newindex`, and otherwise through the `__newindex` of its metatable. Story text writes the entry under the string it shows, and a function is given the text itself.
    fn store_value(
        &mut self,
        host: &mut dyn Host,
        base: Value,
        key: Value,
        value: Value,
    ) -> Result<(), Fault> {
        let filed = self.heap.key_of(key)?;
        let mut base = base;
        for _ in 0..MOST_LINKS {
            let handler = self.metamethod(base, Event::NewIndex);
            if let Value::Table(table) = base {
                let own = self.own_entry(table, filed);
                if !own.is_nil() || handler.is_none() {
                    self.raw_set(table, filed, value)?;
                    self.inherit_stored(table, filed, value);
                    return Ok(());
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

    /// Puts `value` under `key` of `table`, written to the table itself: its metatable is not asked. A string key of the table of globals writes the global of that name, which is assigned what a reference to a variable holds and is never bound to the variable. A walk through the globals comes to every name that has a slot, so the name that is given one here changes the table as well as the global.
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
            let is_new = self.globals.slot_of(name).is_none();
            let slot = self.global_slot(Name::default(), name)?;
            let value = self.plain(value);
            self.assign_global(slot, value);
            if is_new {
                self.heap.restore_changed(&[table]);
            }
            return Ok(());
        }
        self.check_write(table, key)?;
        set_in(self.heap.table_mut(table), key, value)
    }

    /// Puts `value` under `key` of `table`, in which a library function keeps something of its own that no script reaches. A key the table does not take is refused before the write is noted, as [`Story::raw_set`] refuses it.
    pub(crate) fn keep(&mut self, table: TableId, key: Value, value: Value) -> Result<(), Fault> {
        self.check_write(table, key)?;
        set_in(self.heap.own_table_mut(table), key, value)
    }

    /// Puts `value` under `key` of `table`, which a line is shown from, to join the line in it. A key the table does not take is refused before the write is noted, as [`Story::raw_set`] refuses it.
    pub(crate) fn join(&mut self, table: TableId, key: Value, value: Value) -> Result<(), Fault> {
        self.check_write(table, key)?;
        set_in(self.heap.line_table_mut(table), key, value)
    }

    /// The error Luau raises for a write under `key` of `table` where the table is frozen or the key is none that a table holds.
    fn check_write(&self, table: TableId, key: Value) -> Result<(), Fault> {
        let frozen = self.heap.table(table).is_some_and(Table::is_frozen);
        let refused = if frozen {
            Some(Raised::Readonly)
        } else {
            key_refusal(key)
        };
        refused.map_or(Ok(()), |refused| Err(refused.into()))
    }

    /// Gives `table` the metatable `metatable`, or none. The table of globals reaches the library through the metatable it begins with, which the script's takes the place of. A block of a definition holds what it read until then once it is given one of its own, and stays a block where it is given none. The blocks inside a table go on reading what they read.
    pub(crate) fn set_metatable(
        &mut self,
        table: TableId,
        metatable: Option<TableId>,
    ) -> Result<(), Fault> {
        if self.heap.table(table).is_some_and(Table::is_frozen) {
            return Err(Raised::Readonly.into());
        }
        let held = self.heap.table(table).and_then(Table::metatable);
        if self.heap.is_block(table) {
            if metatable.is_none() {
                return Ok(());
            }
            self.end_block(table);
        } else if held.is_some() && held != metatable {
            self.keep_blocks_linked(table);
        }
        let was_changed = self.heap.changed(table).is_some();
        self.replace_metatable(table, metatable)?;
        if self.globals.is_table(table) {
            self.note_unheld_globals();
        }
        if was_changed && self.heap.changed(table).is_none() {
            self.drop_nils(table);
        }
        Ok(())
    }

    /// Puts `metatable` in the place of the one `table` has.
    fn replace_metatable(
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

    /// Gives the array part of `table` at least `size` slots.
    pub(crate) fn resize_array(&mut self, table: TableId, size: usize) -> Result<(), Fault> {
        match self.heap.table_mut(table) {
            Ok(mut held) => Ok(held.resize_array(size)?),
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }

    /// Clears every entry of `table` itself, and every global where it is the table of globals: the names of the script's scenes and functions then hold nil.
    pub(crate) fn clear_table(&mut self, table: TableId) -> Result<(), Fault> {
        if self.globals.is_table(table) {
            for (key, _) in self.entries_of(table) {
                self.raw_set(table, key, Value::Nil)?;
            }
        }
        match self.heap.table_mut(table) {
            Ok(mut held) => {
                held.clear();
                Ok(())
            }
            Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
            Err(WriteError::Stale) => Ok(()),
        }
    }

    /// Makes a table of the entries of `table` itself, each global among them where it is the table of globals, with no metatable and not frozen. A table that is gone has none.
    ///
    /// # Errors
    ///
    /// The error Luau raises for a table too large to make.
    pub(crate) fn copy_table(&mut self, table: TableId) -> Result<TableId, Fault> {
        let held = self.heap.table(table);
        let mut copy = held.map(Table::detached).unwrap_or_default();
        if self.heap.is_block(table) {
            copy = Table::new();
            for (key, value) in self.entries_of(table) {
                copy.set(key, value)?;
            }
        }
        if self.globals.is_table(table) {
            for (key, value) in self.entries_of(table) {
                copy.set(key, value)?;
            }
        }
        Ok(self.heap.new_table(copy))
    }
}

/// What the global of a dotted name's first part holds, where it holds no value to index.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Root {
    /// Nothing: the global was never assigned.
    Unheld,
    /// Nil, which hides the scene or function of the script of the global's name.
    HoldsNil,
}

/// What a table that can be part of a definition gives for a key.
#[derive(Clone, Copy, Debug)]
enum Entry {
    /// This value.
    Value(Value),
    /// What this table gives, which is the one above a block.
    Above(TableId),
    /// Nothing of its own, so its metatable is asked.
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

/// Puts `value` under `key` of a table handed out to be written, which takes the key. A table that is gone takes nothing.
fn set_in(table: Result<TableMut<'_>, WriteError>, key: Value, value: Value) -> Result<(), Fault> {
    match table {
        Ok(mut held) => Ok(held.set(key, value)?),
        Err(WriteError::Frozen) => Err(Raised::Readonly.into()),
        Err(WriteError::Stale) => Ok(()),
    }
}

/// Why a table takes no value under `key`, which is no key. Luau refuses a frozen table before it looks at the key, and so does the caller.
fn key_refusal(key: Value) -> Option<Raised> {
    match key {
        Value::Nil | Value::Void | Value::Text(_) | Value::Tag(_) => {
            Some(Raised::Table(crate::heap::SetError::NilKey))
        }
        Value::Number(number) if number.is_nan() => {
            Some(Raised::Table(crate::heap::SetError::NanKey))
        }
        Value::Number(_)
        | Value::Bool(_)
        | Value::String(_)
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

    use spark_corpus::{Code, Function, Statement, Write};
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
    fn story_text_reads_and_writes_the_entry_under_the_string_it_shows() {
        let story_text = |written: &str| Code::StoryText(written.as_bytes().to_vec());
        let read = |key: Code| [Code::get("t"), key, Code::Index];
        let write = |table: &str, key: &str, value: i32| {
            let pushed = [Code::get(table), story_text(key), Code::Int(value)];
            let [table, key, value] = pushed;
            Statement::new(&[table, key, value, Code::StoreIndex])
        };
        let mut reads = Vec::new();
        reads.extend(read(story_text("a")));
        reads.extend(read(story_text(r"\a")));
        reads.extend(read(Code::str("b")));
        reads.push(Code::get("g"));
        reads.extend([Code::get("_G"), story_text("g"), Code::Index]);
        reads.extend([Code::Pack(5), Code::Return]);
        let statements = [
            Statement::new(&[
                story_text("a"),
                Code::Int(1),
                Code::str("a"),
                Code::Int(2),
                Code::MakeTable { pairs: 2 },
                Code::set("t"),
            ]),
            write("t", "b", 3),
            write("_G", "g", 4),
            Statement::new(&reads),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[2.0, 2.0, 3.0, 4.0, 4.0].map(number))
        );
    }

    #[test]
    fn a_function_that_answers_for_a_table_is_given_the_story_text_itself() {
        let kind = [Code::get("key"), Code::call_std("type", 1), Code::Return];
        let noted = [
            Code::get("key"),
            Code::call_std("type", 1),
            Code::set("seen"),
            Code::Nil,
            Code::Return,
        ];
        let handlers = [
            ("__index", &["table", "key"][..], &kind[..]),
            ("__newindex", &["table", "key", "value"][..], &noted[..]),
        ];
        let mut statements = table_with_metatable(&handlers);
        statements.extend([
            Statement::new(&[
                Code::get("t"),
                Code::StoryText(b"a".to_vec()),
                Code::Int(1),
                Code::StoreIndex,
            ]),
            Statement::new(&[
                Code::get("t"),
                Code::StoryText(b"a".to_vec()),
                Code::Index,
                Code::get("seen"),
                Code::Pack(2),
                Code::Return,
            ]),
        ]);

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[text("table"), text("table")])
        );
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

    /// What `main` returns when its body is `statements`, beside the function `helper`, which returns 7, and the functions `others`, with `rawget`, `rawset` and `math.floor` in the library.
    fn beside(others: &[Function], statements: &[Statement]) -> Returned {
        let helper = Function::named("helper").body(&[Code::Int(7), Code::Return]);
        let main = Function::named("main").statements(statements);
        let functions = [&[helper][..], others, &[main][..]].concat();
        let mut library = library();
        library.define("rawget", Builtin::new(rawget));
        library.define("rawset", Builtin::new(rawset));
        library.define("math.floor", Builtin::new(type_of));
        called(&mut vm_with(&story(&functions), library), "main")
    }

    /// What `main` returns when its body is `statements`, beside the function `helper`.
    fn beside_helper(statements: &[Statement]) -> Returned {
        beside(&[], statements)
    }

    /// What `main` returns for `code` once the global `kept` holds 1 and `before` has run, beside the function `helper` and the functions `others`.
    fn then(others: &[Function], before: &[Statement], code: &[Code]) -> Returned {
        let mut statements = Vec::from([Statement::new(&[Code::Int(1), Code::set("kept")])]);
        statements.extend_from_slice(before);
        statements.push(Statement::new(code));
        beside(others, &statements)
    }

    /// The code that reads the name `name` and returns what it gives.
    fn read_of(name: &str) -> [Code; 2] {
        [Code::get(name), Code::Return]
    }

    /// The code that reads the name `name` and returns what `type` calls it.
    fn kind_of(name: &str) -> [Code; 3] {
        [Code::get(name), Code::call_std("type", 1), Code::Return]
    }

    /// The statement that gives the table of globals the metatable that `metatable` pushes.
    fn given(metatable: &[Code]) -> Statement {
        let set = [Code::call_std("setmetatable", 2), Code::Pop];
        Statement::new(&[&[Code::get("_G")][..], metatable, &set[..]].concat())
    }

    /// The statement that freezes the table of globals.
    fn freezing() -> Statement {
        Statement::new(&[Code::get("_G"), Code::call_std("freeze", 1), Code::Pop])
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

    /// The statement `local asked = function(held, key) return "asked " .. key end`.
    fn asked_function() -> Statement {
        let asked = [
            Code::str("asked "),
            Code::get("key"),
            Code::Intrinsic(IntrinsicOp::Concat),
            Code::Return,
        ];
        local_function("asked", "\0asked", &["held", "key"], &[], &asked)
    }

    /// The statements that give the table of globals a metatable whose `__index` answers `asked` and the key, and whose `__newindex` writes the value and 1 more to the global itself.
    fn asking() -> [Statement; 3] {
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
        let handlers = [
            Code::str("__index"),
            Code::get("asked"),
            Code::str("__newindex"),
            Code::get("took"),
            Code::MakeTable { pairs: 2 },
        ];
        [
            asked_function(),
            local_function("took", "\0took", &["held", "key", "value"], &[], &took),
            given(&handlers),
        ]
    }

    /// What `main` returns for `code` once the table of globals has the metatable of [`asking`]. The global `kept` holds 1 before that.
    fn with_asking_globals(code: &[Code]) -> Returned {
        then(&[], &asking(), code)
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
        then(&[], &[Statement::new(before)], code)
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
    fn a_library_s_name_that_no_instruction_assigns_reads_the_library_whatever_the_table_holds() {
        let through = |key: &str, value: &[Code]| {
            let table = [Code::get("_G"), Code::str(key)];
            [&table[..], value, &[Code::StoreIndex][..]].concat()
        };
        let replacement = [
            Code::str("floor"),
            Code::str("f"),
            Code::str("custom"),
            Code::Int(42),
            Code::MakeTable { pairs: 2 },
        ];
        let by_table = [
            through("pcall", &[Code::Int(5)]),
            through("math", &replacement),
            through("math.floor", &[Code::Int(6)]),
        ];
        let by_table = [Statement::new(&by_table.concat())];
        let named = [Code::Int(5), Code::set("pcall")];
        let by_name = [&named[..], &replacement[..], &[Code::set("math")][..]].concat();
        let by_name = [Statement::new(&by_name)];
        let raw = Code::call_std("rawget", 2);
        let raw = [Code::get("_G"), Code::str("pcall"), raw, Code::Return];
        let dotted_key = Code::str("math.floor");
        let dotted_key = [Code::get("_G"), dotted_key, Code::Index, Code::Return];
        let function = gives(&[text("function")]);
        let custom = read_of("math.custom");

        assert_eq!(then(&[], &by_table, &kind_of("pcall")), function);
        assert_eq!(then(&[], &by_table, &raw), gives(&[number(5.0)]));
        assert_eq!(then(&[], &by_table, &kind_of("math.floor")), function);
        assert_eq!(then(&[], &by_table, &custom), gives(&[number(42.0)]));
        assert_eq!(then(&[], &by_table, &dotted_key), gives(&[number(6.0)]));
        assert_eq!(
            then(&[], &by_name, &kind_of("pcall")),
            gives(&[text("number")])
        );
        assert_eq!(
            then(&[], &by_name, &kind_of("math.floor")),
            gives(&[text("string")])
        );
        assert_eq!(then(&[], &by_name, &custom), gives(&[number(42.0)]));
    }

    #[test]
    fn a_name_the_script_assigns_or_defines_is_read_through_the_table_of_globals() {
        let five = [Statement::new(&[Code::Int(5), Code::set("math")])];
        let own = [Function::named("pcall").body(&[Code::Int(1), Code::Return])];
        let call = [Code::get("pcall"), Code::call_value(0), Code::Return];

        assert_eq!(
            then(&[], &five, &read_of("math.floor")),
            raises("attempt to index number with 'floor'")
        );
        assert_eq!(
            then(&own, &[], &kind_of("pcall")),
            gives(&[text("function")])
        );
        assert_eq!(then(&own, &[], &call), gives(&[number(1.0)]));
    }

    #[test]
    fn a_name_the_program_assigns_anywhere_is_read_through_the_table_of_globals_each_time() {
        let assigns = [
            Code::Nil,
            Code::set("pcall"),
            Code::Nil,
            Code::set("math"),
            Code::Void,
            Code::Return,
        ];
        let never = [Function::named("never").body(&assigns)];
        let asked = |others: &[Function], code: &[Code]| then(others, &asking(), code);
        let (function, nil) = (gives(&[text("function")]), gives(&[SurfaceValue::Nil]));

        assert_eq!(asked(&[], &kind_of("pcall")), function);
        assert_eq!(asked(&[], &kind_of("math.floor")), function);
        assert_eq!(asked(&[], &read_of("math.nope")), nil);
        assert_eq!(asked(&[], &read_of("pcall.x")), nil);
        assert_eq!(
            asked(&[], &read_of("math.floor.x")),
            raises("attempt to index nil with 'x'")
        );
        assert_eq!(asked(&[], &kind_of("helper")), function);
        assert_eq!(
            asked(&[], &read_of("helper.x")),
            raises("attempt to index function with 'x'")
        );
        assert_eq!(
            asked(&never, &read_of("pcall")),
            gives(&[text("asked pcall")])
        );
        assert_eq!(asked(&never, &read_of("math.floor")), nil);
        assert_eq!(asked(&never, &kind_of("math.floor")), gives(&[text("nil")]));
        assert_eq!(asked(&never, &read_of("math.nope")), nil);
    }

    #[test]
    fn a_name_is_read_through_the_metatable_a_script_gave_the_table_of_globals_or_through_none() {
        let empty = [given(&[Code::MakeTable { pairs: 0 }])];
        let none = [given(&[Code::Nil])];
        let frozen = [freezing()];
        let function = gives(&[text("function")]);
        let of_nil = |key: &str| raises(&alloc::format!("attempt to index nil with '{key}'"));
        let of_a_function = raises("attempt to index function with 'x'");
        let read = |before: &[Statement], name: &str| then(&[], before, &read_of(name));
        let kind = |before: &[Statement], name: &str| then(&[], before, &kind_of(name));

        assert_eq!(kind(&empty, "pcall"), function);
        assert_eq!(kind(&empty, "math.floor"), function);
        assert_eq!(read(&empty, "nowhere"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read(&empty, "nowhere.x"), of_nil("x"));
        assert_eq!(read(&empty, "math.nope"), of_nil("nope"));
        assert_eq!(read(&empty, "math.nope.x"), of_nil("nope"));
        assert_eq!(read(&empty, "pcall.x"), of_nil("x"));
        assert_eq!(read(&empty, "math.floor.x"), of_nil("floor"));
        assert_eq!(kind(&empty, "helper"), function);
        assert_eq!(read(&empty, "helper.x"), of_a_function);
        assert_eq!(kind(&none, "math.floor"), function);
        assert_eq!(read(&none, "math.nope"), of_nil("nope"));
        assert_eq!(read(&none, "math.floor.x"), of_nil("floor"));
        assert_eq!(read(&none, "nowhere.x"), of_nil("x"));
        assert_eq!(read(&frozen, "math.nope"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read(&frozen, "math.nope.x"), of_nil("x"));
        assert_eq!(read(&frozen, "math.floor.x"), of_a_function);
        assert_eq!(read(&frozen, "pcall.x"), of_a_function);
    }

    #[test]
    fn a_name_the_library_holds_is_read_from_a_table_that_is_the_index_of_the_table_of_globals() {
        let entry = |key: &str, field: &str, value: i32| {
            let value = Code::Int(value);
            [
                Code::str(key),
                Code::str(field),
                value,
                Code::MakeTable { pairs: 1 },
            ]
        };
        let made = [Code::MakeTable { pairs: 2 }, Code::MakeTable { pairs: 1 }];
        let answers = [
            &[Code::str("__index")][..],
            &entry("pcall", "x", 88),
            &entry("math", "custom", 42),
            &made,
        ];
        let behind = given(&answers.concat());
        let through = |name: &str| {
            [
                Code::get("_G"),
                Code::str(name),
                Code::Nil,
                Code::StoreIndex,
            ]
        };
        let named = [Code::Nil, Code::set("pcall"), Code::Nil, Code::set("math")];
        let untouched = [behind.clone()];
        let by_name = [Statement::new(&named), behind.clone()];
        let by_table = [through("pcall"), through("math")].concat();
        let by_table = [Statement::new(&by_table), behind];
        let read = |before: &[Statement], name: &str| then(&[], before, &read_of(name));
        let kind = |before: &[Statement], name: &str| then(&[], before, &kind_of(name));
        let function = gives(&[text("function")]);
        let (x, custom) = (gives(&[number(88.0)]), gives(&[number(42.0)]));

        assert_eq!(kind(&untouched, "pcall"), function);
        assert_eq!(read(&untouched, "pcall.x"), x);
        assert_eq!(read(&untouched, "math.custom"), custom);
        assert_eq!(kind(&untouched, "math.floor"), function);
        assert_eq!(
            read(&untouched, "math.custom.x"),
            raises("attempt to index number with 'x'")
        );
        assert_eq!(read(&untouched, "math.nope"), gives(&[SurfaceValue::Nil]));
        assert_eq!(
            read(&untouched, "math.floor.x"),
            raises("attempt to index nil with 'x'")
        );
        assert_eq!(kind(&by_name, "pcall"), gives(&[text("table")]));
        assert_eq!(read(&by_name, "pcall.x"), x);
        assert_eq!(read(&by_name, "math.custom"), custom);
        assert_eq!(kind(&by_name, "math.floor"), gives(&[text("nil")]));
        assert_eq!(kind(&by_table, "pcall"), function);
        assert_eq!(read(&by_table, "pcall.x"), x);
        assert_eq!(read(&by_table, "math.custom"), custom);
        assert_eq!(kind(&by_table, "math.floor"), function);
    }

    #[test]
    fn a_write_through_a_local_that_refers_to_a_global_is_a_write_of_the_global_to_a_guarded_table()
    {
        let alias = |global: &str| {
            let reference = Code::GlobalPtr(global.into());
            Statement::new(&[reference, Code::local("alias")])
        };
        let write = [Code::Int(5), Code::set("alias")];
        let frozen = [alias("kept"), freezing()];
        let kept = [&write[..], &read_of("kept")].concat();
        let store = [Code::MakeTable { pairs: 0 }, Code::local("store")];
        let handlers = [
            Code::str("__newindex"),
            Code::get("store"),
            Code::MakeTable { pairs: 1 },
        ];
        let taking = [alias("fresh"), Statement::new(&store), given(&handlers)];
        let taken = [
            Code::get("store.fresh"),
            Code::get("_G"),
            Code::str("fresh"),
            Code::call_std("rawget", 2),
            Code::get("alias"),
            Code::Pack(3),
            Code::Return,
        ];
        let taken = [&write[..], &taken].concat();
        let nil = || SurfaceValue::Nil;

        assert_eq!(
            then(&[], &frozen, &kept),
            raises("attempt to modify a readonly table")
        );
        assert_eq!(
            then(&[], &taking, &taken),
            gives(&[number(5.0), nil(), nil()])
        );
    }

    #[test]
    fn a_closure_reads_and_writes_a_global_it_captured_through_the_metatable_of_the_table() {
        let reads = [Code::get("g"), Code::Return];
        let writes = [Code::get("v"), Code::set("g"), Code::Void, Code::Return];
        let store = [Code::MakeTable { pairs: 0 }, Code::local("store")];
        let handlers = [
            Code::str("__index"),
            Code::get("asked"),
            Code::str("__newindex"),
            Code::get("store"),
            Code::MakeTable { pairs: 2 },
        ];
        let before = [
            local_function("read_g", "\0read_g", &[], &["g"], &reads),
            local_function("write_g", "\0write_g", &["v"], &["g"], &writes),
            Statement::new(&store),
            asked_function(),
            given(&handlers),
        ];
        let read = [Code::get("read_g"), Code::call_value(0)];
        let write = [
            Code::get("write_g"),
            Code::Int(55),
            Code::call_value(1),
            Code::Pop,
        ];
        let raw = [
            Code::get("store.g"),
            Code::get("_G"),
            Code::str("g"),
            Code::call_std("rawget", 2),
            Code::Pack(4),
            Code::Return,
        ];
        let code = [&read[..], &write, &read, &raw].concat();
        let asked = || text("asked g");

        assert_eq!(
            then(&[], &before, &code),
            gives(&[asked(), asked(), number(55.0), SurfaceValue::Nil])
        );
    }

    #[test]
    fn a_name_marked_for_the_global_skips_the_locals_of_its_frame() {
        let hidden = [
            Statement::new(&[Code::Int(10), Code::set("total")]),
            Statement::new(&[Code::Int(99), Code::local("total")]),
            Statement::new(&[Code::Int(1), Code::local("helper")]),
            Statement::new(&[Code::Int(1), Code::local("pcall")]),
            Statement::new(&[Code::Int(1), Code::local("_G")]),
            Statement::new(&[Code::Int(1), Code::local("math")]),
        ];
        let read = |code: &[Code]| then(&[], &hidden, code);
        let both = [
            Code::get("total~global"),
            Code::get("total"),
            Code::Pack(2),
            Code::Return,
        ];
        let written = [
            Code::Int(20),
            Code::set("total~global"),
            Code::get("total~global"),
            Code::get("total"),
            Code::get("_G~global.total"),
            Code::Pack(3),
            Code::Return,
        ];
        let function = gives(&[text("function")]);

        assert_eq!(read(&both), gives(&[number(10.0), number(99.0)]));
        assert_eq!(
            read(&written),
            gives(&[number(20.0), number(99.0), number(20.0)])
        );
        assert_eq!(read(&kind_of("helper~global")), function);
        assert_eq!(read(&kind_of("pcall~global")), function);
        assert_eq!(read(&kind_of("math~global.floor")), function);
        assert_eq!(read(&kind_of("_G~global")), gives(&[text("table")]));
        assert_eq!(read(&read_of("_G~global.kept")), gives(&[number(1.0)]));
        assert_eq!(read(&kind_of("pcall")), gives(&[text("number")]));
    }

    #[test]
    fn a_marked_name_reads_and_writes_the_declaration_its_mark_means() {
        let declared = [
            Statement::new(&[Code::Int(1), Code::local("n")]),
            Statement::new(&[Code::Int(3), Code::local("n~2")]),
            Statement::new(&[Code::Int(40), Code::set("m")]),
            Statement::new(&[Code::Int(41), Code::local("m~1")]),
        ];
        let read = |name: &str| then(&[], &declared, &read_of(name));
        let written = |name: &str, shown: &[&str]| {
            let mut code = Vec::from([Code::Int(7), Code::set(name)]);
            code.extend(shown.iter().map(|name| Code::get(name)));
            code.extend([Code::Pack(3), Code::Return]);
            then(&[], &declared, &code)
        };
        let one = |value: f64| gives(&[number(value)]);
        let three = |values: [f64; 3]| gives(&values.map(number));

        assert_eq!(read("n"), one(1.0));
        assert_eq!(read("n~1"), one(1.0));
        assert_eq!(read("n~2"), one(3.0));
        assert_eq!(read("n~5"), one(3.0));
        assert_eq!(read("n~2,0"), one(3.0));
        assert_eq!(read("n~1,0"), one(1.0));
        assert_eq!(read("n~1,"), gives(&[SurfaceValue::Nil]));
        assert_eq!(read("m"), one(40.0));
        assert_eq!(read("m~1"), one(41.0));
        assert_eq!(read("m~1,"), one(41.0));
        assert_eq!(read("m~2,"), one(40.0));
        assert_eq!(read("m~global"), one(40.0));
        assert_eq!(
            written("n~2", &["n", "n~2", "n~global"]),
            gives(&[number(1.0), number(7.0), SurfaceValue::Nil])
        );
        assert_eq!(
            written("n~1", &["n", "n~2", "n~global"]),
            gives(&[number(7.0), number(3.0), SurfaceValue::Nil])
        );
        assert_eq!(
            written("n~1,", &["n", "n~2", "n~global"]),
            three([1.0, 3.0, 7.0])
        );
        assert_eq!(
            written("m~1,", &["m~global", "m~1", "m"]),
            three([40.0, 7.0, 40.0])
        );
        assert_eq!(
            written("m~global", &["m~global", "m~1", "m"]),
            three([7.0, 41.0, 7.0])
        );
    }

    #[test]
    fn a_marked_name_is_asked_of_each_scope_from_the_innermost_and_of_a_reference_and_a_table() {
        let scoped = [
            Code::Int(3),
            Code::local("n~2"),
            Code::BeginScope,
            Code::Int(10),
            Code::local("n"),
            Code::get("n~2"),
            Code::get("n~2,"),
            Code::EndScope,
            Code::get("n~2"),
            Code::Pack(3),
            Code::Return,
        ];
        let referred = [
            Code::Int(2),
            Code::local("n~1"),
            Code::var_ptr("n~1,"),
            Code::local("alias"),
            Code::Int(7),
            Code::set("alias"),
            Code::get("n~1"),
            Code::Return,
        ];
        let field = [Code::str("x"), Code::Int(5), Code::MakeTable { pairs: 1 }];
        let dotted = [
            &field[..],
            &[Code::set("t")],
            &[Code::str("x"), Code::Int(9), Code::MakeTable { pairs: 1 }],
            &[Code::local("t~1")],
            &[
                Code::get("t~1,.x"),
                Code::get("t~global.x"),
                Code::get("t.x"),
            ],
            &[Code::Pack(3), Code::Return],
        ];

        assert_eq!(
            evaluate(&scoped),
            gives(&[number(10.0), number(3.0), number(3.0)])
        );
        assert_eq!(evaluate(&referred), gives(&[number(7.0)]));
        assert_eq!(
            evaluate(&dotted.concat()),
            gives(&[number(9.0), number(5.0), number(5.0)])
        );
    }

    #[test]
    fn a_closure_that_captured_a_global_follows_the_variable_a_declaration_binds_it_to() {
        let reads = [Code::get("cell"), Code::Return];
        let writes = [Code::Int(5), Code::set("cell"), Code::Void, Code::Return];
        let bound = |value: i32, local: &str| {
            let reference = Code::var_ptr(local);
            [
                Code::Int(value),
                Code::local(local),
                reference,
                Code::global("cell"),
            ]
        };
        let read = [Code::get("read"), Code::call_value(0)];
        let write = [Code::get("write"), Code::call_value(0), Code::Pop];
        let shown = [Code::get("doubled"), Code::get("other"), Code::get("cell")];
        let code = [
            &read[..],
            &bound(8, "doubled"),
            &read,
            &bound(13, "other"),
            &read,
            &write,
            &shown,
            &[Code::Pack(6), Code::Return],
        ];
        let statements = [
            local_function("read", "\0read", &[], &["cell"], &reads),
            local_function("write", "\0write", &[], &["cell"], &writes),
            Statement::new(&code.concat()),
        ];
        let held = [
            SurfaceValue::Nil,
            number(8.0),
            number(13.0),
            number(8.0),
            number(5.0),
            number(5.0),
        ];

        assert_eq!(evaluate_statements(&statements), gives(&held));
    }

    #[test]
    fn a_closure_holds_the_variable_its_global_was_bound_to_when_it_was_entered() {
        let rebinds = [
            Code::Int(13),
            Code::local("other"),
            Code::var_ptr("other"),
            Code::global("cell"),
            Code::Void,
            Code::Return,
        ];
        let reads = [
            Code::get("rebind"),
            Code::call_value(0),
            Code::Pop,
            Code::get("cell"),
            Code::Return,
        ];
        let code = [
            Code::Int(8),
            Code::local("doubled"),
            Code::var_ptr("doubled"),
            Code::global("cell"),
            Code::get("read"),
            Code::call_value(0),
            Code::get("cell"),
            Code::Pack(2),
            Code::Return,
        ];
        let statements = [
            local_function("rebind", "\0rebind", &[], &[], &rebinds),
            local_function("read", "\0read", &[], &["cell", "rebind"], &reads),
            Statement::new(&code),
        ];

        assert_eq!(
            evaluate_statements(&statements),
            gives(&[number(8.0), number(13.0)])
        );
    }

    #[test]
    fn a_write_that_reaches_a_local_through_a_bound_global_is_no_write_of_a_global() {
        let reads = [Code::get("cell"), Code::Return];
        let writes = [Code::Int(5), Code::set("cell"), Code::Void, Code::Return];
        let closures = [
            local_function("read", "\0read", &[], &["cell"], &reads),
            local_function("write", "\0write", &[], &["cell"], &writes),
        ];
        let bound = |held: Code| {
            let reference = Code::var_ptr("other");
            Statement::new(&[held, Code::local("other"), reference, Code::global("cell")])
        };
        let store = [Code::MakeTable { pairs: 0 }, Code::local("store")];
        let handlers = [
            Code::str("__index"),
            Code::get("asked"),
            Code::str("__newindex"),
            Code::get("store"),
            Code::MakeTable { pairs: 2 },
        ];
        let guarded = [Statement::new(&store), asked_function(), given(&handlers)];
        let run = |held: Code, guard: &[Statement], code: &[Code]| {
            let before = [&closures[..], &[bound(held)], guard].concat();
            then(&[], &before, code)
        };
        let through_the_closure = [
            Code::get("write"),
            Code::call_value(0),
            Code::Pop,
            Code::get("other"),
            Code::Return,
        ];
        let by_name = [
            Code::Int(6),
            Code::set("cell"),
            Code::get("other"),
            Code::Return,
        ];
        let read = [Code::get("read"), Code::call_value(0), Code::Return];
        let taken = [
            Code::get("write"),
            Code::call_value(0),
            Code::Pop,
            Code::get("other"),
            Code::get("store.cell"),
            Code::get("store.other"),
            Code::Pack(3),
            Code::Return,
        ];
        let frozen = [freezing()];
        let nil = || SurfaceValue::Nil;

        assert_eq!(
            run(Code::Int(13), &frozen, &through_the_closure),
            gives(&[number(5.0)])
        );
        assert_eq!(run(Code::Int(13), &frozen, &by_name), gives(&[number(6.0)]));
        assert_eq!(run(Code::Nil, &guarded, &read), gives(&[nil()]));
        assert_eq!(
            run(Code::Nil, &guarded, &taken),
            gives(&[number(5.0), nil(), nil()])
        );
    }

    #[test]
    fn a_closure_entered_before_its_global_was_bound_writes_the_variable_it_is_bound_to() {
        let rebinds = [
            Code::Nil,
            Code::local("other"),
            Code::var_ptr("other"),
            Code::global("cell"),
            Code::Void,
            Code::Return,
        ];
        let lates = [
            Code::get("rebind"),
            Code::call_value(0),
            Code::Pop,
            Code::get("cell"),
            Code::set("seen"),
            Code::Int(7),
            Code::set("cell"),
            Code::get("cell"),
            Code::Return,
        ];
        let store = [Code::MakeTable { pairs: 0 }, Code::local("store")];
        let handlers = [
            Code::str("__index"),
            Code::get("asked"),
            Code::str("__newindex"),
            Code::get("store"),
            Code::MakeTable { pairs: 2 },
        ];
        let before = [
            local_function("rebind", "\0rebind", &[], &[], &rebinds),
            local_function("late", "\0late", &[], &["cell", "rebind"], &lates),
            Statement::new(&store),
            asked_function(),
            given(&handlers),
        ];
        let code = [
            Code::get("late"),
            Code::call_value(0),
            Code::get("cell"),
            Code::get("store.cell"),
            Code::get("store.seen"),
            Code::Pack(4),
            Code::Return,
        ];
        let nil = || SurfaceValue::Nil;

        assert_eq!(
            then(&[], &before, &code),
            gives(&[number(7.0), number(7.0), nil(), nil()])
        );
    }

    #[test]
    fn a_write_of_a_global_bound_to_another_global_is_a_write_of_that_one_to_a_guarded_table() {
        let store = [Code::MakeTable { pairs: 0 }, Code::local("store")];
        let handlers = [
            Code::str("__newindex"),
            Code::get("store"),
            Code::MakeTable { pairs: 1 },
        ];
        let before = [
            Statement::new(&[Code::GlobalPtr("second".into()), Code::global("first")]),
            Statement::new(&store),
            given(&handlers),
        ];
        let raw = Code::call_std("rawget", 2);
        let code = [
            Code::Int(5),
            Code::set("first"),
            Code::get("store.second"),
            Code::get("store.first"),
            Code::get("_G"),
            Code::str("second"),
            raw,
            Code::Pack(3),
            Code::Return,
        ];
        let nil = || SurfaceValue::Nil;

        assert_eq!(
            then(&[], &before, &code),
            gives(&[number(5.0), nil(), nil()])
        );
    }

    #[test]
    fn a_dotted_name_that_is_written_names_a_variable_of_its_whole_spelling() {
        let code = [
            Code::Int(10),
            Code::global("a"),
            Code::Int(99),
            Code::set("a.b"),
            Code::get("a"),
            Code::get("_G"),
            Code::str("a.b"),
            Code::Index,
            Code::Pack(2),
            Code::Return,
        ];

        assert_eq!(evaluate(&code), gives(&[number(10.0), number(99.0)]));
    }

    #[test]
    fn a_write_that_declares_nothing_gives_a_variable_what_a_reference_holds() {
        let own = [
            Code::Int(1),
            Code::local("x"),
            Code::var_ptr("x"),
            Code::set("x"),
            Code::get("x"),
            Code::Return,
        ];
        let other = [
            Code::Int(2),
            Code::set("g"),
            Code::GlobalPtr("g".into()),
            Code::set("h"),
            Code::Int(3),
            Code::set("g"),
            Code::get("h"),
            Code::get("g"),
            Code::Pack(2),
            Code::Return,
        ];

        let every = |name: &str| Code::SetVar {
            name: name.into(),
            write: Write::Every,
        };
        let own_every = [
            Code::Int(1),
            Code::local("x"),
            Code::var_ptr("x"),
            every("x"),
            Code::get("x"),
            Code::Return,
        ];
        let other_every = [
            Code::Int(2),
            Code::set("g"),
            Code::GlobalPtr("g".into()),
            every("h"),
            Code::Int(3),
            Code::set("g"),
            Code::get("h"),
            Code::get("g"),
            Code::Pack(2),
            Code::Return,
        ];

        assert_eq!(evaluate(&own), gives(&[number(1.0)]));
        assert_eq!(evaluate(&other), gives(&[number(2.0), number(3.0)]));
        assert_eq!(evaluate(&own_every), gives(&[number(1.0)]));
        assert_eq!(evaluate(&other_every), gives(&[number(2.0), number(3.0)]));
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
            Code::get("_G"),
            Code::str("pcall"),
            Code::Index,
            Code::get("pcall"),
            Code::call_std("type", 1),
            Code::Pack(4),
            Code::Return,
        ];
        let held = [
            SurfaceValue::Nil,
            number(3.0),
            number(3.0),
            text("function"),
        ];

        assert_eq!(evaluate(&code), gives(&held));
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
