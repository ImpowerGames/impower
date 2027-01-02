//! Copies of values as plain data: out of a heap, and into it.
//!
//! A copy holds nothing of the heap: [`Heap::copy_out`] reads a value into a [`SurfaceValue`] and [`Heap::copy_in`] builds a value of one, by the rules `docs/engine/vm-surface.md` gives for a `Value`. A copy reads no deeper than [`COPY_DEPTH`] tables inside each other and builds no deeper, so the depth of what a script nests is never the depth of a call stack, here or in whatever reads the copy afterwards.

use alloc::boxed::Box;
use alloc::vec::Vec;

use super::{Compared, Heap, HoldsTables, Table, TableId, found_in};
use crate::num::number_text;
use crate::story_part::StoryPart;
use crate::value::{SurfaceValue, Value};

/// How many tables inside each other a copy reads, and how many lists and maps inside each other a copy builds.
const COPY_DEPTH: usize = 64;

impl Heap {
    /// A copy of `value` as plain data.
    ///
    /// - Nil, a boolean, a number and a string copy as themselves, and story text as the list of its parts.
    /// - A table that holds at least one entry, and whose keys are exactly the whole numbers from 1 to n, copies as a list of n values.
    /// - Any other table, the empty one included, copies as a map of its entries in the order [`Table::next`] visits them. An entry is kept when its key is a string, a number or a boolean, under the text Luau writes for the key. Where a number or a boolean gives the text of a string key the table also holds, the string key's entry is the one kept.
    /// - A table's own entries are copied, and its metatable is not. A block of a definition is copied with the fields it reads from the definition.
    /// - An entry that holds a definition copies as a map of its `$type` and `$name`, with the fields that are changed where it holds the definition with changes. A kind's own entry for each of its definitions copies as any table does.
    /// - A function, an iterator, a userdata and a reference to a variable have no plain form. Neither has a table met again inside its own copy, or one nested deeper than 64 tables. Each is nil as an element of a list, is left out as an entry of a map, and is nil on its own.
    /// - A table reached twice without containing itself is copied at each place.
    ///
    /// ```
    /// use spark_vm::SurfaceValue;
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let name = Value::String(heap.intern(b"name"));
    /// let mut list = Table::new();
    /// list.set(Value::Number(1.0), name)?;
    /// list.set(Value::Number(2.0), Value::Bool(true))?;
    /// let list = Value::Table(heap.new_table(list));
    /// let mut record = Table::new();
    /// record.set(name, list)?;
    /// record.set(Value::Number(7.0), Value::Number(0.5))?;
    /// let record = heap.new_table(record);
    ///
    /// let copied = SurfaceValue::List(vec![
    ///     SurfaceValue::String(b"name"[..].into()),
    ///     SurfaceValue::Bool(true),
    /// ]);
    /// assert_eq!(heap.copy_out(list), copied);
    /// assert_eq!(
    ///     heap.copy_out(Value::Table(record)),
    ///     SurfaceValue::Map(vec![
    ///         (b"name"[..].into(), copied),
    ///         (b"7"[..].into(), SurfaceValue::Number(0.5)),
    ///     ])
    /// );
    /// # Ok::<(), spark_vm::heap::SetError>(())
    /// ```
    #[must_use]
    pub fn copy_out(&self, value: Value) -> SurfaceValue {
        let copy = self.copy(value, &mut Vec::new());
        copy.unwrap_or(SurfaceValue::Nil)
    }

    /// Builds the value that `value` is a copy of, and gives it.
    ///
    /// Nil, a boolean, a number and a string become themselves. A list becomes a table with its values under the keys 1 to n, and a map a table with its values under its keys as strings, in the map's order. A nil element of a list, and a nil entry of a map, make no entry. Where a map names a key twice, the later entry stands, and a later nil entry clears the earlier one. A list or a map nested deeper than 64 inside each other makes no entry, and is nil on its own, and neither does a string there is no memory for.
    ///
    /// ```
    /// use spark_vm::SurfaceValue;
    /// use spark_vm::heap::Heap;
    /// use spark_vm::value::Value;
    ///
    /// let mut heap = Heap::new();
    /// let list = SurfaceValue::List(vec![SurfaceValue::Number(1.5), SurfaceValue::Nil, SurfaceValue::Bool(true)]);
    ///
    /// let Value::Table(table) = heap.copy_in(&list) else { panic!("a list is copied in as a table") };
    ///
    /// let held = heap.table(table).map(|table| table.entries().collect::<Vec<_>>());
    /// let entries = vec![(Value::Number(1.0), Value::Number(1.5)), (Value::Number(3.0), Value::Bool(true))];
    /// assert_eq!(held, Some(entries));
    /// ```
    pub fn copy_in(&mut self, value: &SurfaceValue) -> Value {
        let built = self.build(value, COPY_DEPTH);
        built.unwrap_or(Value::Nil)
    }

    /// The copy of `value` inside the copies of the tables `within`, or `None` when it has no plain form there.
    fn copy(&self, value: Value, within: &mut Vec<TableId>) -> Option<SurfaceValue> {
        match self.single(value) {
            Value::Nil | Value::Void | Value::Tuple(_) => Some(SurfaceValue::Nil),
            Value::Bool(boolean) => Some(SurfaceValue::Bool(boolean)),
            Value::Number(number) => Some(SurfaceValue::Number(number)),
            Value::String(string) => self
                .string(string)
                .map(|bytes| SurfaceValue::String(bytes.into())),
            Value::Text(text) => {
                let parts = self.text(text)?.iter().map(StoryPart::plain);
                Some(SurfaceValue::List(parts.collect()))
            }
            Value::Table(table) => {
                self.table(table)?;
                if within.len() >= COPY_DEPTH || within.contains(&table) {
                    return None;
                }
                within.push(table);
                let copy = self.copy_table(table, within);
                within.pop();
                Some(copy)
            }
            Value::Closure(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => None,
        }
    }

    fn copy_table(&self, table: TableId, within: &mut Vec<TableId>) -> SurfaceValue {
        let mut fields = self.block_fields(table);
        fields.retain(|(_, value)| !value.is_nil());
        let keys = || (1..=fields.len()).map(|key| Value::Number(key as f64));
        let values = keys().map(|key| Some((key, found_in_order(&fields, key)?)));
        if !fields.is_empty()
            && let Some(values) = values.collect::<Option<Vec<_>>>()
        {
            let values = values
                .into_iter()
                .map(|(key, value)| self.copy_field(table, (key, value), None, within));
            return SurfaceValue::List(
                values
                    .map(|copy| copy.unwrap_or(SurfaceValue::Nil))
                    .collect(),
            );
        }
        SurfaceValue::Map(self.copy_map(table, &fields, None, within))
    }

    /// The copies of `fields`, which are those of `table`. `above` is the table that `table` inherits from, for one whose blocks are copied as what they state of the fields there.
    pub(crate) fn copy_fields(
        &self,
        table: TableId,
        fields: &[(Value, Value)],
        above: Option<TableId>,
    ) -> Vec<(Box<[u8]>, SurfaceValue)> {
        self.copy_map(table, fields, above, &mut Vec::from([table]))
    }

    fn copy_map(
        &self,
        table: TableId,
        fields: &[(Value, Value)],
        above: Option<TableId>,
        within: &mut Vec<TableId>,
    ) -> Vec<(Box<[u8]>, SurfaceValue)> {
        let mut entries = Vec::new();
        for (key, value) in fields {
            if let Some(name) = self.key_text(fields, *key)
                && let Some(copy) = self.copy_field(table, (*key, *value), above, within)
            {
                entries.push((name, copy));
            }
        }
        entries
    }

    /// The copy of one field of `holder`. A definition is copied as its two names, one with changes as its names and the fields that are changed, and a block that reads from the same field of `above` as the fields that it states. In a style, a table that `new` made from a definition is copied as the names of that definition and its own fields.
    fn copy_field(
        &self,
        holder: TableId,
        field: (Value, Value),
        above: Option<TableId>,
        within: &mut Vec<TableId>,
    ) -> Option<SurfaceValue> {
        let (key, value) = field;
        let value = self.single(value);
        let Value::Table(table) = value else {
            return self.copy(value, within);
        };
        if self.is_definition_field(holder, value, key) {
            return Some(SurfaceValue::Map(self.copy_names(table)));
        }
        if within.len() >= COPY_DEPTH || within.contains(&table) {
            return None;
        }
        let held = above.and_then(|above| self.field(above, key));
        if let Some(source) = self.continues(table, held) {
            let compared = Compared {
                record: table,
                source,
                changes: None,
            };
            return Some(SurfaceValue::Map(self.copy_changes(compared, within)));
        }
        let definition = self.definition_named_by(table);
        match definition.filter(|definition| *definition != table) {
            None => {
                let copy = self.copy(value, within)?;
                let origin = self.instance_origin(table);
                let origin = origin.filter(|_| self.is_within_style(within));
                Some(match (origin, copy) {
                    (Some(origin), SurfaceValue::Map(fields)) => {
                        let mut named = self.copy_origin(origin);
                        named.retain(|(name, _)| !fields.iter().any(|(own, _)| own == name));
                        named.extend(fields);
                        SurfaceValue::Map(named)
                    }
                    (_, copy) => copy,
                })
            }
            Some(source) => {
                let mut fields = self.copy_names(source);
                let changes = self.changed(table).map(|(_, changes)| changes);
                let compared = Compared {
                    record: table,
                    source,
                    changes,
                };
                fields.extend(self.copy_changes(compared, within));
                Some(SurfaceValue::Map(fields))
            }
        }
    }

    /// Whether the innermost of the tables `within` that is a part of a style or names a definition is a part of a style.
    fn is_within_style(&self, within: &[TableId]) -> bool {
        for table in within.iter().rev() {
            if self.is_in_style(*table) {
                return true;
            }
            if self.names_definition(*table) {
                return false;
            }
        }
        false
    }

    /// The names of `origin`, which `new` made a table from. A kind gives its name as the type and no name.
    fn copy_origin(&self, origin: TableId) -> Vec<(Box<[u8]>, SurfaceValue)> {
        let mut names = self.copy_names(origin);
        if let [(_, kind), (_, name)] = names.as_mut_slice()
            && *kind == SurfaceValue::Nil
        {
            core::mem::swap(kind, name);
        }
        names
    }

    /// The names of the definition `table`, under the keys that a script reads them by.
    fn copy_names(&self, table: TableId) -> Vec<(Box<[u8]>, SurfaceValue)> {
        let own = self.defined(table);
        let name = |name| {
            let name = self.string(name).map(Into::into);
            name.map_or(SurfaceValue::Nil, SurfaceValue::String)
        };
        let kind = own.and_then(|own| own.kind).map_or(SurfaceValue::Nil, name);
        let own = own.map_or(SurfaceValue::Nil, |own| name(own.name));
        Vec::from([(b"$type"[..].into(), kind), (b"$name"[..].into(), own)])
    }

    /// The copies of the fields in which a table differs from what it changes.
    fn copy_changes(
        &self,
        compared: Compared,
        within: &mut Vec<TableId>,
    ) -> Vec<(Box<[u8]>, SurfaceValue)> {
        let changes = self.field_changes(compared);
        let keys: Vec<(Value, Value)> = changes
            .iter()
            .map(|change| (change.key, change.value))
            .collect();
        within.push(compared.record);
        let mut fields = Vec::new();
        for change in changes {
            let Some(name) = self.key_text(&keys, change.key) else {
                continue;
            };
            let nested = change
                .within
                .filter(|inner| !within.contains(&inner.record) && within.len() < COPY_DEPTH);
            if let Some(nested) = nested {
                let nested = self.copy_changes(nested, within);
                if change.is_written || !nested.is_empty() {
                    fields.push((name, SurfaceValue::Map(nested)));
                }
            } else if let Some(copy) =
                self.copy_field(compared.record, (change.key, change.value), None, within)
            {
                fields.push((name, copy));
            }
        }
        within.pop();
        fields
    }

    /// The text that a map holds the entry with the key `key` under, or `None` for a key that no map holds an entry under.
    pub(crate) fn key_name(&self, key: Value) -> Option<Box<[u8]>> {
        self.key_text(&[], key)
    }

    /// The text under which a map holds the entry of `fields` with the key `key`, or `None` when the map holds no such entry.
    fn key_text(&self, fields: &[(Value, Value)], key: Value) -> Option<Box<[u8]>> {
        let written: Box<[u8]> = match key {
            Value::String(string) => return self.string(string).map(Into::into),
            Value::Number(number) => number_text(number).into_bytes().into(),
            Value::Bool(true) => b"true"[..].into(),
            Value::Bool(false) => b"false"[..].into(),
            Value::Nil
            | Value::Void
            | Value::Text(_)
            | Value::Table(_)
            | Value::Closure(_)
            | Value::Tuple(_)
            | Value::Symbol(_)
            | Value::Builtin(_)
            | Value::Iterator(_)
            | Value::Tag(_)
            | Value::Userdata(_)
            | Value::VarPtr(_) => return None,
        };
        let taken = self.find(&written);
        let taken = taken.and_then(|string| found_in(fields, Value::String(string)));
        let taken = taken.is_some_and(|value| !value.is_nil());
        (!taken).then_some(written)
    }

    /// The value that `value` is a copy of, where `depth` more lists and maps may nest, or `None` for a list or a map nested deeper and for a string there is no memory for.
    fn build(&mut self, value: &SurfaceValue, depth: usize) -> Option<Value> {
        let entries: Vec<(Value, Value)> = match value {
            SurfaceValue::Nil => return Some(Value::Nil),
            SurfaceValue::Bool(boolean) => return Some(Value::Bool(*boolean)),
            SurfaceValue::Number(number) => return Some(Value::Number(*number)),
            SurfaceValue::String(bytes) => return self.try_intern(bytes).ok().map(Value::String),
            SurfaceValue::List(values) => {
                let inside = depth.checked_sub(1)?;
                let values = values.iter().zip(1u32..);
                let entries = values.filter_map(|(value, key)| {
                    Some((Value::Number(f64::from(key)), self.build(value, inside)?))
                });
                entries.collect()
            }
            SurfaceValue::Map(entries) => {
                let inside = depth.checked_sub(1)?;
                let entries = entries.iter().filter_map(|(key, value)| {
                    let key = Value::String(self.try_intern(key).ok()?);
                    Some((key, self.build(value, inside)?))
                });
                entries.collect()
            }
        };
        Some(self.table_of(entries))
    }

    /// A new table that holds `entries`, each a key and its value, written in order: a later entry replaces what an earlier one put under its key, and a nil value clears what its key held and otherwise makes no entry. The table stops at the first entry it has no room for.
    pub(crate) fn table_of(&mut self, entries: Vec<(Value, Value)>) -> Value {
        let mut table = Table::new();
        for (key, value) in entries {
            let Ok(key) = self.key_of(key) else {
                break;
            };
            let makes_no_entry = value.is_nil() && table.get(key).is_nil();
            if !makes_no_entry && table.set(key, value).is_err() {
                break;
            }
        }
        Value::Table(self.new_table(table))
    }
}

/// What `fields` holds under the whole number `key`, which the fields of a table's array part stand in the order of.
fn found_in_order(fields: &[(Value, Value)], key: Value) -> Option<Value> {
    let place = if let Value::Number(key) = key {
        (key as usize).checked_sub(1)
    } else {
        None
    };
    let there = place.and_then(|place| fields.get(place));
    let there = there.filter(|(held, _)| *held == key);
    there.map_or_else(|| found_in(fields, key), |(_, value)| Some(*value))
}

#[cfg(test)]
mod tests {
    use alloc::vec;
    use alloc::vec::Vec;

    use super::COPY_DEPTH;
    use crate::heap::{Closure, Heap, NativeIterator, Userdata};
    use crate::native::BuiltinId;
    use crate::story_part::StoryPart;
    use crate::value::{SurfaceValue, SymbolRef, Value};

    fn string(bytes: &[u8]) -> SurfaceValue {
        SurfaceValue::String(bytes.into())
    }

    fn table(heap: &mut Heap, entries: &[(Value, Value)]) -> Value {
        heap.table_of(entries.to_vec())
    }

    fn key(heap: &mut Heap, bytes: &[u8]) -> Value {
        Value::String(heap.intern(bytes))
    }

    #[test]
    fn nil_a_boolean_a_number_and_a_string_copy_as_themselves() {
        let mut heap = Heap::new();
        let text = key(&mut heap, &[0xff, b'a']);

        assert_eq!(heap.copy_out(Value::Nil), SurfaceValue::Nil);
        assert_eq!(heap.copy_out(Value::Void), SurfaceValue::Nil);
        assert_eq!(heap.copy_out(Value::Bool(false)), SurfaceValue::Bool(false));
        assert_eq!(
            heap.copy_out(Value::Number(-0.5)),
            SurfaceValue::Number(-0.5)
        );
        assert_eq!(heap.copy_out(text), string(&[0xff, b'a']));
    }

    #[test]
    fn story_text_copies_out_as_the_list_of_its_parts() {
        let mut heap = Heap::new();
        let text = heap.new_text(vec![StoryPart::Text {
            text: b"Hello world."[..].into(),
        }]);

        let part = SurfaceValue::Map(vec![
            (b"kind"[..].into(), string(b"text")),
            (b"text"[..].into(), string(b"Hello world.")),
        ]);
        assert_eq!(
            heap.copy_out(Value::Text(text)),
            SurfaceValue::List(vec![part])
        );
    }

    #[test]
    fn a_table_whose_keys_are_1_to_n_copies_as_a_list_and_any_other_as_a_map() {
        let mut heap = Heap::new();
        let [one, two, three] = [1.0, 2.0, 3.0].map(Value::Number);
        let list = table(
            &mut heap,
            &[(two, Value::Bool(false)), (one, Value::Bool(true))],
        );
        let gap = table(
            &mut heap,
            &[(one, Value::Bool(true)), (three, Value::Bool(false))],
        );
        let empty = table(&mut heap, &[]);

        let listed = vec![SurfaceValue::Bool(true), SurfaceValue::Bool(false)];
        assert_eq!(heap.copy_out(list), SurfaceValue::List(listed));
        assert_eq!(
            heap.copy_out(gap),
            SurfaceValue::Map(vec![
                (b"1"[..].into(), SurfaceValue::Bool(true)),
                (b"3"[..].into(), SurfaceValue::Bool(false)),
            ])
        );
        assert_eq!(heap.copy_out(empty), SurfaceValue::Map(Vec::new()));
    }

    #[test]
    fn a_map_keeps_string_number_and_boolean_keys_under_their_text_in_the_table_s_order() {
        let mut heap = Heap::new();
        let name = key(&mut heap, b"name");
        let inner = table(&mut heap, &[]);
        let entries = [
            (name, Value::Number(1.0)),
            (Value::Number(-1.5), Value::Number(2.0)),
            (Value::Bool(true), Value::Number(3.0)),
            (inner, Value::Number(4.0)),
            (Value::Number(1e21), Value::Number(5.0)),
        ];
        let map = table(&mut heap, &entries);

        assert_eq!(
            heap.copy_out(map),
            SurfaceValue::Map(vec![
                (b"name"[..].into(), SurfaceValue::Number(1.0)),
                (b"-1.5"[..].into(), SurfaceValue::Number(2.0)),
                (b"true"[..].into(), SurfaceValue::Number(3.0)),
                (b"1e+21"[..].into(), SurfaceValue::Number(5.0)),
            ])
        );
    }

    #[test]
    fn a_string_key_is_kept_over_a_number_or_a_boolean_of_the_same_text() {
        let mut heap = Heap::new();
        let [one, yes, two] = [&b"1"[..], b"true", b"2"].map(|bytes| key(&mut heap, bytes));
        let entries = [
            (Value::Number(1.0), Value::Number(10.0)),
            (Value::Number(3.0), Value::Number(30.0)),
            (Value::Bool(true), Value::Number(40.0)),
            (one, Value::Number(11.0)),
            (yes, Value::Number(41.0)),
        ];
        let map = table(&mut heap, &entries);

        assert_eq!(
            heap.copy_out(map),
            SurfaceValue::Map(vec![
                (b"3"[..].into(), SurfaceValue::Number(30.0)),
                (b"1"[..].into(), SurfaceValue::Number(11.0)),
                (b"true"[..].into(), SurfaceValue::Number(41.0)),
            ])
        );
        let unlike = table(
            &mut heap,
            &[(Value::Number(2.0), Value::Bool(true)), (two, Value::Nil)],
        );
        assert_eq!(
            heap.copy_out(unlike),
            SurfaceValue::Map(vec![(b"2"[..].into(), SurfaceValue::Bool(true))])
        );
    }

    #[test]
    fn a_copy_holds_a_table_s_own_entries_and_not_its_metatable() {
        let mut heap = Heap::new();
        let name = key(&mut heap, b"name");
        let Value::Table(inherited) = table(&mut heap, &[(name, Value::Bool(true))]) else {
            panic!("a table was made")
        };
        let Value::Table(own) = table(&mut heap, &[]) else {
            panic!("a table was made")
        };
        heap.table_mut(own).unwrap().set_metatable(Some(inherited));

        assert_eq!(
            heap.copy_out(Value::Table(own)),
            SurfaceValue::Map(Vec::new())
        );
    }

    #[test]
    fn what_has_no_plain_form_is_nil_in_a_list_left_out_of_a_map_and_nil_on_its_own() {
        let mut heap = Heap::new();
        let name = key(&mut heap, b"name");
        let callable =
            Value::Closure(heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![])));
        let others = [
            Value::Symbol(SymbolRef::new(1, 0)),
            Value::Builtin(BuiltinId::at(0)),
            Value::Iterator(heap.new_iterator(NativeIterator::new(BuiltinId::at(0), vec![]))),
            Value::Userdata(heap.new_userdata(Userdata::new(None))),
            Value::VarPtr(heap.new_cell(Value::Nil)),
        ];
        let list = table(
            &mut heap,
            &[(Value::Number(1.0), callable), (Value::Number(2.0), name)],
        );
        let map = table(&mut heap, &[(name, callable), (Value::Bool(true), name)]);

        assert_eq!(heap.copy_out(callable), SurfaceValue::Nil);
        assert!(
            others
                .iter()
                .all(|other| heap.copy_out(*other) == SurfaceValue::Nil)
        );
        assert_eq!(
            heap.copy_out(list),
            SurfaceValue::List(vec![SurfaceValue::Nil, string(b"name")])
        );
        assert_eq!(
            heap.copy_out(map),
            SurfaceValue::Map(vec![(b"true"[..].into(), string(b"name"))])
        );
    }

    #[test]
    fn a_tuple_copies_as_its_first_value() {
        let mut heap = Heap::new();
        let pair = heap.new_tuple(vec![Value::Number(1.0), Value::Number(2.0)]);
        let none = heap.new_tuple(vec![]);

        assert_eq!(heap.copy_out(Value::Tuple(pair)), SurfaceValue::Number(1.0));
        assert_eq!(heap.copy_out(Value::Tuple(none)), SurfaceValue::Nil);
    }

    #[test]
    fn a_table_met_again_inside_its_own_copy_is_left_out_and_one_reached_twice_is_copied_twice() {
        let mut heap = Heap::new();
        let [me, left, right] =
            [&b"self"[..], b"left", b"right"].map(|bytes| key(&mut heap, bytes));
        let shared = table(&mut heap, &[(left, Value::Bool(true))]);
        let Value::Table(outer) = table(&mut heap, &[(left, shared), (right, shared)]) else {
            panic!("a table was made")
        };
        let mut held = heap.table_mut(outer).unwrap();
        held.set(me, Value::Table(outer)).unwrap();
        drop(held);

        let copied = SurfaceValue::Map(vec![(b"left"[..].into(), SurfaceValue::Bool(true))]);
        assert_eq!(
            heap.copy_out(Value::Table(outer)),
            SurfaceValue::Map(vec![
                (b"left"[..].into(), copied.clone()),
                (b"right"[..].into(), copied)
            ])
        );
    }

    #[test]
    fn a_list_that_holds_itself_holds_nil_in_its_own_place() {
        let mut heap = Heap::new();
        let Value::Table(list) = table(&mut heap, &[(Value::Number(1.0), Value::Bool(true))])
        else {
            panic!("a table was made")
        };
        let mut held = heap.table_mut(list).unwrap();
        held.set(Value::Number(2.0), Value::Table(list)).unwrap();
        drop(held);

        assert_eq!(
            heap.copy_out(Value::Table(list)),
            SurfaceValue::List(vec![SurfaceValue::Bool(true), SurfaceValue::Nil])
        );
    }

    #[test]
    fn a_copy_reads_no_deeper_than_its_limit() {
        let mut heap = Heap::new();
        let inside = key(&mut heap, b"in");
        let mut nested = table(&mut heap, &[]);
        for _ in 0..COPY_DEPTH {
            nested = table(&mut heap, &[(inside, nested)]);
        }

        let mut copy = heap.copy_out(nested);
        let mut depth = 1;
        while let SurfaceValue::Map(entries) = &copy
            && let Some((_, inner)) = entries.first()
        {
            copy = inner.clone();
            depth += 1;
        }

        assert_eq!(depth, COPY_DEPTH);
        assert_eq!(copy, SurfaceValue::Map(Vec::new()));
    }

    #[test]
    fn a_stale_value_has_no_plain_form() {
        let mut heap = Heap::new();
        let stale = table(&mut heap, &[]);
        let text = key(&mut heap, b"gone");
        heap.collect(&());

        assert_eq!(heap.copy_out(stale), SurfaceValue::Nil);
        assert_eq!(heap.copy_out(text), SurfaceValue::Nil);
    }

    #[test]
    fn a_list_copies_in_as_keys_1_to_n_and_a_map_as_string_keys_where_nil_makes_no_entry() {
        let mut heap = Heap::new();
        let list = SurfaceValue::List(vec![
            string(b"a"),
            SurfaceValue::Nil,
            SurfaceValue::Number(3.0),
        ]);
        let map = SurfaceValue::Map(vec![
            (b"list"[..].into(), list.clone()),
            (b"none"[..].into(), SurfaceValue::Nil),
            (b"1"[..].into(), SurfaceValue::Bool(true)),
        ]);

        let Value::Table(built) = heap.copy_in(&map) else {
            panic!("a map is copied in as a table")
        };

        let [inner, one, a] = [&b"list"[..], b"1", b"a"].map(|bytes| key(&mut heap, bytes));
        let held = heap.table(built).unwrap();
        let Value::Table(listed) = held.get(inner) else {
            panic!("a list is copied in as a table")
        };
        assert_eq!(held.entries().count(), 2);
        assert_eq!(held.get(one), Value::Bool(true));
        assert_eq!(held.get(Value::Number(1.0)), Value::Nil);
        let listed = heap.table(listed).unwrap();
        assert_eq!(
            listed.entries().collect::<Vec<_>>(),
            [
                (Value::Number(1.0), a),
                (Value::Number(3.0), Value::Number(3.0))
            ]
        );
    }

    #[test]
    fn a_later_entry_of_a_map_replaces_an_earlier_one_for_its_key_and_a_nil_one_clears_it() {
        let mut heap = Heap::new();
        let map = SurfaceValue::Map(vec![
            (b"a"[..].into(), SurfaceValue::Number(1.0)),
            (b"b"[..].into(), SurfaceValue::Number(2.0)),
            (b"a"[..].into(), SurfaceValue::Nil),
            (b"b"[..].into(), SurfaceValue::Number(3.0)),
        ]);

        let built = heap.copy_in(&map);

        assert_eq!(
            heap.copy_out(built),
            SurfaceValue::Map(vec![(b"b"[..].into(), SurfaceValue::Number(3.0))])
        );
    }

    #[test]
    fn a_map_nested_too_deep_makes_no_entry_and_leaves_what_an_earlier_entry_wrote() {
        let mut heap = Heap::new();
        let mut nested = SurfaceValue::Map(vec![
            (b"a"[..].into(), SurfaceValue::Number(1.0)),
            (b"a"[..].into(), SurfaceValue::Map(Vec::new())),
        ]);
        for _ in 1..COPY_DEPTH {
            nested = SurfaceValue::List(vec![nested]);
        }

        let mut value = heap.copy_in(&nested);

        for _ in 1..COPY_DEPTH {
            let Value::Table(table) = value else {
                panic!("a list is copied in as a table")
            };
            value = heap.table(table).unwrap().get(Value::Number(1.0));
        }
        let Value::Table(innermost) = value else {
            panic!("a map is copied in as a table")
        };
        let a = key(&mut heap, b"a");
        assert_eq!(heap.table(innermost).unwrap().get(a), Value::Number(1.0));
    }

    #[test]
    fn what_was_copied_out_copies_in_as_an_equal_copy() {
        let mut heap = Heap::new();
        let copy = SurfaceValue::Map(vec![
            (b"name"[..].into(), string(&[0xc3, 0x28])),
            (
                b"list"[..].into(),
                SurfaceValue::List(vec![SurfaceValue::Number(-0.0), SurfaceValue::Bool(true)]),
            ),
            (b"empty"[..].into(), SurfaceValue::Map(Vec::new())),
        ]);

        let built = heap.copy_in(&copy);

        assert_eq!(heap.copy_out(built), copy);
    }

    #[test]
    fn a_copy_builds_no_deeper_than_its_limit() {
        let mut heap = Heap::new();
        let mut nested = SurfaceValue::Bool(true);
        for _ in 0..=COPY_DEPTH {
            nested = SurfaceValue::List(vec![nested]);
        }

        let built = heap.copy_in(&nested);

        let mut depth = 0;
        let mut value = built;
        while let Value::Table(table) = value {
            value = heap.table(table).unwrap().get(Value::Number(1.0));
            depth += 1;
        }
        assert_eq!(depth, COPY_DEPTH);
        assert_eq!(value, Value::Nil);
    }
}
