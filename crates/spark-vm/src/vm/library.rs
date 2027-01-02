//! The library and the globals as a script reads them: as tables.
//!
//! A script that names a function of the library calls it with no table in between. One that reads a namespace as a value, as `local m = math` does, or that reads the table of globals, meets the tables this module makes, as Luau has them: a read-only table for each namespace, with its functions and constants, one for the names with no dot, which holds those tables, and the table of globals, whose metatable leads to that last one through `__index`. They are made when a script first asks for one of them and stay the same tables from then on, so a story that asks for none pays for none.
//!
//! The table of globals keeps no global itself: a string key of it is the global of that name, or the scene or function of the script of that name where the global was never assigned. A walk through it visits its own name, then the script's scenes and functions in the order of their names, then the other globals in the order of their slots, and then the entries under keys that are no string, which the table itself holds. Where a name stands in that order depends on nothing a script can change, so a walk that assigns or clears the globals it visits visits each once.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;
use core::iter;

use super::Story;
use super::link::{GLOBALS_TABLE, is_script_name};
use super::meta::Event;
use crate::heap::{Heap, HoldsTables, Marker, NextError, StringId, Table, TableId, Trace};
use crate::native::{Library, LibraryConstant};
use crate::value::Value;

/// The namespace whose functions are the members of every string.
const STRINGS: &[u8] = b"string";

/// The tables a script reads the library through, once the story has made them.
#[derive(Clone, Debug)]
pub(super) struct LibraryTables {
    /// The table of the names with no dot, which holds every other one.
    pub(super) names: TableId,
    /// The table of each namespace.
    namespaces: Vec<TableId>,
    /// The metatable of every string, where the library has a namespace `string`.
    pub(super) strings: Option<TableId>,
}

impl LibraryTables {
    /// Makes the tables of `library` in `heap`.
    pub(super) fn of(library: &Library, heap: &mut Heap) -> Self {
        let members = members_of(library, heap);
        let mut namespaces = Vec::new();
        let names = table_of(&members, &mut namespaces, heap);
        let key = Value::String(heap.intern(STRINGS));
        let strings = heap.table(names).map(|held| held.get(key));
        let strings = strings
            .filter(|strings| matches!(strings, Value::Table(_)))
            .map(|strings| indexing(strings, heap));
        Self {
            names,
            namespaces,
            strings,
        }
    }

    /// Every one of the tables, in an order that is the same for as long as the VM lives.
    pub(super) fn all(&self) -> impl Iterator<Item = TableId> {
        let first = [Some(self.names), self.strings].into_iter().flatten();
        first.chain(self.namespaces.iter().copied())
    }
}

impl Trace for LibraryTables {
    fn trace(&self, marker: &mut Marker<'_>) {
        marker.table(self.names);
        if let Some(strings) = self.strings {
            marker.table(strings);
        }
    }
}

/// What a table of the library holds under one name.
enum Member<'library> {
    /// A function or a constant.
    Value(Value),
    /// The members of a namespace, by their names.
    Namespace(Members<'library>),
}

/// The members of a namespace, by their names.
type Members<'library> = BTreeMap<&'library str, Member<'library>>;

/// Every name of `library` that a script reads from a table, under its namespaces: all but those that begin with two underscores.
fn members_of<'library>(library: &'library Library, heap: &mut Heap) -> Members<'library> {
    let functions = library.functions().filter_map(|name| {
        let function = library.find(name.as_bytes())?;
        Some((name, Value::Builtin(function)))
    });
    let constants = library.constants().map(|(name, constant)| {
        let value = match constant {
            LibraryConstant::Number(number) => Value::Number(number),
            LibraryConstant::String(string) => Value::String(heap.intern(string)),
        };
        (name, value)
    });
    let mut members = Members::new();
    for (name, value) in functions.chain(constants) {
        if is_script_name(name.as_bytes()) {
            place(&mut members, name, value);
        }
    }
    members
}

/// Puts `value` under the dotted name `name` of `members`, in the namespaces that the name's parts lead through. A part that is the name of a function leads nowhere.
fn place<'library>(members: &mut Members<'library>, name: &'library str, value: Value) {
    match name.split_once('.') {
        Some((first, rest)) => {
            let held = members
                .entry(first)
                .or_insert_with(|| Member::Namespace(Members::new()));
            if let Member::Namespace(members) = held {
                place(members, rest, value);
            }
        }
        None => {
            members.insert(name, Member::Value(value));
        }
    }
}

/// The frozen table of `members`, and beneath it one for each namespace among them, which `namespaces` is given too.
fn table_of(members: &Members<'_>, namespaces: &mut Vec<TableId>, heap: &mut Heap) -> TableId {
    let mut table = Table::with_capacity(0, members.len()).unwrap_or_default();
    for (name, member) in members {
        let value = match member {
            Member::Value(value) => *value,
            Member::Namespace(members) => {
                let namespace = table_of(members, namespaces, heap);
                namespaces.push(namespace);
                Value::Table(namespace)
            }
        };
        let name = Value::String(heap.intern(name.as_bytes()));
        if table.set(name, value).is_err() {
            break;
        }
    }
    table.freeze();
    heap.new_table(table)
}

/// Makes a read-only table that holds `library` under `__index`, as the metatable of what leads to a table of the library.
fn indexing(library: Value, heap: &mut Heap) -> TableId {
    let index = Value::String(heap.intern(Event::Index.key().as_bytes()));
    let mut metatable = Table::new();
    if metatable.set(index, library).is_ok() {
        metatable.freeze();
    }
    heap.new_table(metatable)
}

impl Story {
    /// The table of the library's names that have no dot, each function, constant and namespace, which a script reaches through the metatable of the table of globals.
    fn library_table(&mut self) -> TableId {
        if let Some(tables) = &self.library_tables {
            return tables.names;
        }
        let tables = LibraryTables::of(&self.library, &mut self.heap);
        let names = tables.names;
        self.library_tables = Some(tables);
        names
    }

    /// The metatable of every string: a read-only table whose `__index` is the library's table of `string`, so that a string's members are the functions of that library. `None` where the library has no such namespace.
    pub(crate) fn string_metatable(&mut self) -> Option<TableId> {
        self.library_table();
        self.library_tables.as_ref()?.strings
    }

    /// Whether `value` is the table of a namespace of the library.
    pub(super) fn is_namespace(&self, value: Value) -> bool {
        let Value::Table(table) = value else {
            return false;
        };
        let tables = self.library_tables.as_ref();
        tables.is_some_and(|tables| tables.namespaces.contains(&table))
    }

    /// Whether `table` is one of those the library is read as, which never change.
    pub(super) fn is_of_library(&self, table: TableId) -> bool {
        let tables = self.library_tables.as_ref();
        tables.is_some_and(|tables| {
            tables.names == table
                || tables.strings == Some(table)
                || tables.namespaces.contains(&table)
        })
    }

    /// What the library holds under `name`, whose parts after a dot are each read from the table of the part before it, or nil where it holds nothing.
    pub(super) fn library_value(&mut self, name: StringId) -> Value {
        let mut value = Value::Table(self.library_table());
        let name = self.heap.string(name).unwrap_or_default();
        for part in name.split(|byte| *byte == b'.') {
            let Value::Table(table) = value else {
                return Value::Nil;
            };
            let key = self.heap.find(part).map(Value::String);
            let held = key.and_then(|key| Some(self.heap.table(table)?.get(key)));
            value = held.unwrap_or(Value::Nil);
        }
        value
    }

    /// The table a script reads its globals through, which is made when it is first asked for and is the same one from then on. Its metatable is Luau's: a frozen table whose `__index` is the library's.
    pub(crate) fn globals_table(&mut self) -> TableId {
        if let Some(table) = self.globals.table() {
            return table;
        }
        let table = self.new_globals_table(true);
        self.globals.set_table(table);
        table
    }

    /// Makes a table such as [`Story::globals_table`] gives, through which the story does not read its globals yet. Where it is not `is_read`, nothing will be read through it, and the library's tables are not made for it.
    pub(super) fn new_globals_table(&mut self, is_read: bool) -> TableId {
        let mut table = Table::new();
        if is_read {
            let library = Value::Table(self.library_table());
            table.set_metatable(Some(indexing(library, &mut self.heap)));
        }
        self.heap.new_table(table)
    }

    /// The entry of `table` itself after the one under `key`, or its first where `key` is nil, as [`Table::next`] gives it. The table of globals gives each global that holds a value.
    ///
    /// # Errors
    ///
    /// [`NextError::UnknownKey`] when the table has no place for `key`.
    pub(crate) fn entry_after(
        &mut self,
        table: TableId,
        key: Value,
    ) -> Result<Option<(Value, Value)>, NextError> {
        let own = |story: &Self, key: Value| match story.heap.table(table) {
            Some(held) => held.next(key),
            None => Ok(None),
        };
        if !self.globals.is_table(table) {
            return own(self, key);
        }
        let mut name = match key {
            Value::String(name) => {
                if !self.has_place(name) {
                    return Err(NextError::UnknownKey);
                }
                self.name_after(Some(name))
            }
            Value::Nil | Value::Void => self.name_after(None),
            Value::Bool(_)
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
            | Value::VarPtr(_) => return own(self, key),
        };
        while let Some(reached) = name {
            self.note_global(reached);
            let value = self.own_entry(table, Value::String(reached));
            if !value.is_nil() {
                return Ok(Some((Value::String(reached), value)));
            }
            name = self.name_after(Some(reached));
        }
        own(self, Value::Nil)
    }

    /// Every entry of `table` itself, in the order [`Story::entry_after`] visits them, or the fields of a block of a definition with those it reads from the definition.
    pub(crate) fn entries_of(&mut self, table: TableId) -> Vec<(Value, Value)> {
        if !self.globals.is_table(table) {
            if self.heap.is_block(table) {
                let mut fields = self.heap.block_fields(table);
                fields.retain(|(_, value)| !value.is_nil());
                return fields;
            }
            let held = self.heap.table(table);
            return held.map_or_else(Vec::new, |held| held.entries().collect());
        }
        let mut key = Value::Nil;
        iter::from_fn(|| {
            let entry = self.entry_after(table, key).ok().flatten()?;
            key = entry.0;
            Some(entry)
        })
        .collect()
    }

    /// Whether a walk through the table of globals has a place for the name `name`: its own name, that of a scene or a function of the script, or that of a global that was assigned.
    fn has_place(&self, name: StringId) -> bool {
        let bytes = self.heap.string(name).unwrap_or_default();
        let slot = self.globals.slot_of(name);
        bytes == GLOBALS_TABLE
            || self.linked.function(bytes).is_some()
            || slot.is_some_and(|slot| self.globals.get(slot, &self.heap).is_some())
    }

    /// The name that a walk through the table of globals comes to after `name`, or the first where that is `None`.
    fn name_after(&mut self, name: Option<StringId>) -> Option<StringId> {
        let Some(name) = name else {
            return Some(self.heap.intern(GLOBALS_TABLE));
        };
        let bytes = self.heap.string(name).unwrap_or_default();
        let of_script = bytes == GLOBALS_TABLE || self.linked.function(bytes).is_some();
        if of_script {
            let after = (bytes != GLOBALS_TABLE).then_some(bytes);
            if let Some(next) = self.linked.name_after(after) {
                return Some(self.heap.intern(next));
            }
        }
        let after = (!of_script).then(|| self.globals.slot_of(name)).flatten();
        let mut slot = self.globals.slot_after(after);
        while let Some(reached) = slot {
            let name = self.globals.name(reached)?;
            let bytes = self.heap.string(name).unwrap_or_default();
            if bytes != GLOBALS_TABLE && self.linked.function(bytes).is_none() {
                return Some(name);
            }
            slot = self.globals.slot_after(Some(reached));
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use alloc::string::String;
    use alloc::vec::Vec;

    use spark_corpus::{Code, Function};
    use spark_program::ReceiverPlace;

    use crate::fixture;
    use crate::native::{Builtin, Library, LibraryConstant, NativeContext, NativeFault};
    use crate::value::{SurfaceValue, Value};

    /// `keys(table)`: the keys of the table itself, joined by spaces, as a walk visits them. The walk gives each global `one` to `three` the value nil as it comes to it.
    fn keys(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let table = context.table(0).unwrap();
        let mut visited = Vec::new();
        let mut key = Value::Nil;
        while let Some((next, _)) = context.next_entry(table, key)? {
            let text = context.text(next)?;
            let name = context.bytes(text).unwrap().to_vec();
            if [&b"one"[..], b"two", b"three"].contains(&name.as_slice()) {
                context.raw_set(table, next, Value::Nil)?;
            }
            visited.push(name);
            key = next;
        }
        let visited = context.string(&visited.join(&b' '))?;
        context.push(visited);
        Ok(1)
    }

    /// `after(table, key)`: the key that a walk of the table comes to after the key.
    fn after(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let next = context.next_entry(context.table(0).unwrap(), context.value(1))?;
        context.push(next.map_or(Value::Nil, |(key, _)| key));
        Ok(1)
    }

    fn library() -> Library {
        let mut library = fixture::library();
        library.define("keys", Builtin::new(keys));
        library.define("after", Builtin::new(after));
        library.define("sums.add", Builtin::new(keys));
        library.define("sums.far.sub", Builtin::new(keys));
        library.define("sums.next", Builtin::new(after));
        library.define("__hidden", Builtin::new(keys));
        library.define_constant("sums.first", LibraryConstant::Number(1.0));
        library.define_constant("NAME", LibraryConstant::String(b"spark"));
        library
    }

    fn returned(functions: &[Function], code: &[Code]) -> Result<Vec<SurfaceValue>, String> {
        let mut all = functions.to_vec();
        all.push(fixture::main(code));
        fixture::called(
            &mut fixture::vm_with(&fixture::story(&all), library()),
            "main",
        )
    }

    fn text(text: &str) -> Result<Vec<SurfaceValue>, String> {
        Ok(Vec::from([fixture::text(text)]))
    }

    #[test]
    fn a_namespace_read_as_a_value_is_one_read_only_table_of_its_members() {
        let listed = [Code::get("sums"), Code::call_std("keys", 1), Code::Return];
        assert_eq!(returned(&[], &listed), text("add far first next"));

        let far = [
            Code::get("sums"),
            Code::local("s"),
            Code::get("s"),
            Code::str("far"),
            Code::Index,
            Code::call_std("keys", 1),
            Code::Return,
        ];
        assert_eq!(returned(&[], &far), text("sub"));

        let same = [
            Code::get("sums"),
            Code::get("sums"),
            Code::Intrinsic(spark_program::IntrinsicOp::Equal),
            Code::Return,
        ];
        assert_eq!(
            returned(&[], &same),
            Ok(Vec::from([SurfaceValue::Bool(true)]))
        );

        let write = [
            Code::get("sums"),
            Code::str("first"),
            Code::Int(2),
            Code::StoreIndex,
            Code::Void,
            Code::Return,
        ];
        assert_eq!(
            returned(&[], &write),
            Err("attempt to modify a readonly table".into())
        );
    }

    #[test]
    fn a_method_call_on_a_namespace_gives_its_function_the_arguments_that_were_written() {
        let called = |member: &str| {
            let code = [
                Code::MakeTable { pairs: 0 },
                Code::Nil,
                Code::get("sums"),
                Code::get("sums"),
                Code::str(member),
                Code::Index,
                Code::CallMethod {
                    name: member.into(),
                    arguments: 3,
                    receiver: ReceiverPlace::Last,
                },
                Code::Return,
            ];
            returned(&[], &code)
        };

        assert_eq!(called("next"), Ok(Vec::from([SurfaceValue::Nil])));
        assert_eq!(
            called("nowhere"),
            Err("attempt to call missing method 'nowhere' of table".into())
        );
    }

    #[test]
    fn a_constant_is_read_by_its_name_and_indexed_as_the_value_it_is() {
        let read = |name: &str| returned(&[], &[Code::get(name), Code::Return]);

        assert_eq!(read("NAME"), text("spark"));
        assert_eq!(read("sums.first"), Ok(Vec::from([fixture::number(1.0)])));
        assert_eq!(read("sums.two"), Ok(Vec::from([SurfaceValue::Nil])));
        assert_eq!(
            read("sums.first.x"),
            Err("attempt to index number with 'x'".into())
        );
        assert_eq!(
            read("sums.two.x"),
            Err("attempt to index nil with 'x'".into())
        );
        assert_eq!(
            read("sums.add.x"),
            Err("attempt to index function with 'x'".into())
        );
    }

    #[test]
    fn the_table_of_globals_leads_to_the_library_s_names_and_not_to_the_compiler_s() {
        let through = |name: &str| {
            let code = [
                Code::get("_G"),
                Code::str(name),
                Code::Index,
                Code::call_std("type", 1),
                Code::Return,
            ];
            returned(&[], &code)
        };

        assert_eq!(through("keys"), text("function"));
        assert_eq!(through("sums"), text("table"));
        assert_eq!(through("NAME"), text("string"));
        assert_eq!(through("__hidden"), text("nil"));
        assert_eq!(through("sums.add"), text("nil"));
    }

    #[test]
    fn a_walk_of_the_globals_visits_each_that_holds_a_value_once_while_it_clears_them() {
        let functions = [Function::named("beta"), Function::named("alpha")];
        let mut code = Vec::from([Code::get("two"), Code::Pop, Code::get("never"), Code::Pop]);
        for name in ["one", "two", "three", "cleared", "alpha"] {
            code.extend([Code::Int(1), Code::set(name)]);
        }
        code.extend([
            Code::Nil,
            Code::set("cleared"),
            Code::get("_G"),
            Code::Int(7),
            Code::True,
            Code::StoreIndex,
            Code::get("_G"),
            Code::call_std("keys", 1),
            Code::get("_G"),
            Code::call_std("keys", 1),
            Code::Pack(2),
            Code::Return,
        ]);

        assert_eq!(
            returned(&functions, &code),
            Ok(Vec::from([
                fixture::text("_G alpha beta main two one three 7"),
                fixture::text("_G alpha beta main 7"),
            ]))
        );
    }

    #[test]
    fn a_walk_of_the_globals_goes_on_from_a_name_it_has_a_place_for_and_from_no_other() {
        let from = |key: Code| {
            let code = [
                Code::Int(1),
                Code::set("held"),
                Code::Nil,
                Code::set("cleared"),
                Code::get("never"),
                Code::Pop,
                Code::get("_G"),
                key,
                Code::call_std("after", 2),
                Code::Return,
            ];
            returned(&[], &code)
        };
        let unknown = || Err("invalid key to 'next'".into());

        assert_eq!(from(Code::Nil), text("_G"));
        assert_eq!(from(Code::str("_G")), text("main"));
        assert_eq!(from(Code::str("main")), text("held"));
        assert_eq!(from(Code::str("held")), Ok(Vec::from([SurfaceValue::Nil])));
        assert_eq!(
            from(Code::str("cleared")),
            Ok(Vec::from([SurfaceValue::Nil]))
        );
        assert_eq!(from(Code::str("never")), unknown());
        assert_eq!(from(Code::str("nowhere")), unknown());
        assert_eq!(from(Code::True), unknown());
    }

    #[test]
    fn a_collection_keeps_the_library_s_tables_for_as_long_as_the_story_lives() {
        let mut vm = fixture::vm_with(
            &fixture::story(&[fixture::main(&[
                Code::get("sums"),
                Code::call_std("keys", 1),
                Code::call_std("churn", 0),
                Code::Pop,
                Code::Return,
            ])]),
            library(),
        );

        for _ in 0..3 {
            assert_eq!(fixture::called(&mut vm, "main"), text("add far first next"));
        }
    }
}
