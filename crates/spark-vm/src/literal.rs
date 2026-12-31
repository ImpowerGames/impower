//! Plain data that crosses the VM's surface with its keys and their order kept.
//!
//! A [`Literal`] is a value a person reads and edits: a save's values, starting values, a value typed into the debugger. Where a [`SurfaceValue`](crate::SurfaceValue) holds a table as a list or as a map of text keys, a literal holds a table as its entries in order, each with its key as the kind of value it is, so the number 1 and the string `"1"` stay two keys and a table read out and written back is the same table. [`Heap::literal_of`] reads a value out and [`Heap::value_of_literal`] writes one in, by the rules `docs/engine/vm-surface.md` gives for a `Literal`.

use alloc::boxed::Box;
use alloc::vec::Vec;

use crate::heap::{Heap, Table};
use crate::num::number_text;
use crate::story_part::{MOST_LEVELS, StoryPart, append_part};
use crate::value::{SurfaceValue, Value};

/// How many tables inside each other a literal reads. A table nested deeper has no literal form.
const READ_DEPTH: usize = 8;

/// How many tables inside each other a literal writes. A table nested deeper makes no entry.
const WRITE_DEPTH: usize = 64;

/// How many tables inside each other a part of story text is read from.
const PART_DEPTH: usize = MOST_LEVELS + 2;

/// The one key of the literal table that story text reads out as, which holds its parts.
const PARTS: &[u8] = b"$parts";

/// A value a person reads and edits.
#[derive(Clone, Debug, PartialEq)]
pub enum Literal {
    /// Nil.
    Nil,
    /// A boolean.
    Bool(bool),
    /// A number.
    Number(f64),
    /// A string's bytes.
    String(Box<[u8]>),
    /// A table.
    Table(LiteralTable),
}

/// A table as a literal: its entries in order.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct LiteralTable {
    /// The entries, in the order the table visits them.
    pub entries: Vec<LiteralEntry>,
    /// Whether the table read out holds entries with no literal form, which were left out. A literal written in is not asked.
    pub partial: bool,
}

/// One entry of a literal table.
#[derive(Clone, Debug, PartialEq)]
pub struct LiteralEntry {
    /// The entry's key, of any kind but nil, or `None` for an entry that takes the next whole-number key from 1.
    pub key: Option<Literal>,
    /// The entry's value.
    pub value: Literal,
}

impl Heap {
    /// `value` as a literal, or `None` when it has no literal form.
    ///
    /// - Nil, a boolean, a number and a string read out as themselves.
    /// - A table reads out as its own entries. The values under the keys 1, 2 and so on, up to the first that holds none, come first and without keys, and every other entry follows in the order [`Table::next`] visits them, each with its key.
    /// - An entry with no literal form is left out, and the table is then `partial`: one whose key is neither a string, a number nor a boolean, and one whose value has none. A value left out of the run from 1 gives the values after it their keys.
    /// - A function, an iterator, a userdata and a reference to a variable have no literal form. Neither has a table with a metatable, nor a table nested deeper than 8 tables, which is also what ends the reading of a table that holds itself.
    /// - Story text reads out as a table whose one entry is the key `$parts`, holding its parts.
    ///
    /// ```
    /// use spark_vm::heap::{Heap, Table};
    /// use spark_vm::value::Value;
    /// use spark_vm::{Literal, LiteralEntry, LiteralTable};
    ///
    /// let mut heap = Heap::new();
    /// let one = Value::String(heap.intern(b"1"));
    /// let mut table = Table::new();
    /// table.set(Value::Number(1.0), Value::Bool(true))?;
    /// table.set(one, Value::Bool(false))?;
    /// let table = heap.new_table(table);
    ///
    /// let entries = vec![
    ///     LiteralEntry { key: None, value: Literal::Bool(true) },
    ///     LiteralEntry { key: Some(Literal::String(b"1"[..].into())), value: Literal::Bool(false) },
    /// ];
    /// let read = Literal::Table(LiteralTable { entries, partial: false });
    /// assert_eq!(heap.literal_of(Value::Table(table)), Some(read));
    /// # Ok::<(), spark_vm::heap::SetError>(())
    /// ```
    #[must_use]
    pub fn literal_of(&self, value: Value) -> Option<Literal> {
        self.read(value, READ_DEPTH)
    }

    /// Builds the value that `literal` writes, and gives it.
    ///
    /// Nil, a boolean, a number and a string become themselves. A table becomes a new table with its entries written in order, where an entry without a key takes the next whole-number key from 1 and a later entry replaces what an earlier one put under its key. An entry whose value is nil clears what an earlier entry put under its key, as it does in a table constructor of Luau's, and otherwise makes no entry. Neither does one whose key is nil or NaN, since no table holds such a key. A table with the one key `$parts` that holds the parts of story text becomes that story text. A table nested deeper than 64 tables makes no entry, and is nil on its own, and neither does a string there is no memory for.
    ///
    /// ```
    /// use spark_vm::heap::Heap;
    /// use spark_vm::value::Value;
    /// use spark_vm::{Literal, LiteralEntry, LiteralTable};
    ///
    /// let mut heap = Heap::new();
    /// let entries = vec![
    ///     LiteralEntry { key: None, value: Literal::Number(10.0) },
    ///     LiteralEntry { key: Some(Literal::Number(f64::NAN)), value: Literal::Number(20.0) },
    ///     LiteralEntry { key: None, value: Literal::Number(30.0) },
    /// ];
    /// let literal = Literal::Table(LiteralTable { entries, partial: false });
    ///
    /// let Value::Table(table) = heap.value_of_literal(&literal) else { panic!("a table is written in as a table") };
    ///
    /// let held = heap.table(table).map(|table| table.entries().collect::<Vec<_>>());
    /// let written = vec![(Value::Number(1.0), Value::Number(10.0)), (Value::Number(2.0), Value::Number(30.0))];
    /// assert_eq!(held, Some(written));
    /// ```
    pub fn value_of_literal(&mut self, literal: &Literal) -> Value {
        let written = self.write(literal, WRITE_DEPTH);
        written.unwrap_or(Value::Nil)
    }

    /// `value` as a literal, where `depth` more tables may nest.
    fn read(&self, value: Value, depth: usize) -> Option<Literal> {
        match self.single(value) {
            Value::Nil | Value::Void | Value::Tuple(_) => Some(Literal::Nil),
            Value::Bool(boolean) => Some(Literal::Bool(boolean)),
            Value::Number(number) => Some(Literal::Number(number)),
            Value::String(string) => Some(Literal::String(self.string(string)?.into())),
            Value::Text(text) => {
                let parts = self.text(text)?.iter().map(|part| LiteralEntry {
                    key: None,
                    value: literal_of_plain(&part.plain()),
                });
                Some(table_holding(PARTS, list(parts.collect())))
            }
            Value::Table(table) => {
                let held = self
                    .table(table)
                    .filter(|held| held.metatable().is_none())?;
                Some(Literal::Table(self.read_table(held, depth.checked_sub(1)?)))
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

    fn read_table(&self, table: &Table, depth: usize) -> LiteralTable {
        let mut read = LiteralTable::default();
        let mut position: u32 = 1;
        let mut gap = false;
        loop {
            let value = table.get(Value::Number(f64::from(position)));
            if value.is_nil() {
                break;
            }
            match self.read(value, depth) {
                Some(value) => read.entries.push(LiteralEntry {
                    key: gap.then_some(Literal::Number(f64::from(position))),
                    value,
                }),
                None => (gap, read.partial) = (true, true),
            }
            position = position.saturating_add(1);
        }
        for (key, value) in table.entries() {
            let in_run = |number: f64| {
                number >= 1.0 && number < f64::from(position) && f64::from(number as u32) == number
            };
            if matches!(key, Value::Number(number) if in_run(number)) {
                continue;
            }
            let key = match key {
                Value::String(_) | Value::Number(_) | Value::Bool(_) => self.read(key, 0),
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
                | Value::VarPtr(_) => None,
            };
            match (key, self.read(value, depth)) {
                (Some(key), Some(value)) => read.entries.push(LiteralEntry {
                    key: Some(key),
                    value,
                }),
                (None, _) | (_, None) => read.partial = true,
            }
        }
        read
    }

    /// The value `literal` writes, where `depth` more tables may nest, or `None` for a table nested deeper and for a string there is no memory for.
    fn write(&mut self, literal: &Literal, depth: usize) -> Option<Value> {
        let table = match literal {
            Literal::Nil => return Some(Value::Nil),
            Literal::Bool(boolean) => return Some(Value::Bool(*boolean)),
            Literal::Number(number) => return Some(Value::Number(*number)),
            Literal::String(bytes) => return self.try_intern(bytes).ok().map(Value::String),
            Literal::Table(table) => table,
        };
        if let Some(parts) = parts_of(table) {
            return Some(Value::Text(self.new_text(parts)));
        }
        let inside = depth.checked_sub(1)?;
        let mut position: u32 = 0;
        let mut entries = Vec::new();
        for entry in &table.entries {
            let key = match &entry.key {
                Some(key) => self.write(key, inside),
                None => {
                    position = position.saturating_add(1);
                    Some(Value::Number(f64::from(position)))
                }
            };
            let key = key.filter(|key| {
                !key.is_nil() && !matches!(key, Value::Number(number) if number.is_nan())
            });
            if let Some(key) = key
                && let Some(value) = self.write(&entry.value, inside)
            {
                entries.push((key, value));
            }
        }
        Some(self.table_of(entries))
    }
}

/// A literal table that holds `entries` and is not partial.
const fn list(entries: Vec<LiteralEntry>) -> Literal {
    Literal::Table(LiteralTable {
        entries,
        partial: false,
    })
}

/// A literal table whose one entry is `value` under the string key `key`.
fn table_holding(key: &[u8], value: Literal) -> Literal {
    list(Vec::from([LiteralEntry {
        key: Some(Literal::String(key.into())),
        value,
    }]))
}

/// Plain data as a literal: a list as a table of its values without keys, and a map as a table of its entries.
fn literal_of_plain(plain: &SurfaceValue) -> Literal {
    match plain {
        SurfaceValue::Nil => Literal::Nil,
        SurfaceValue::Bool(boolean) => Literal::Bool(*boolean),
        SurfaceValue::Number(number) => Literal::Number(*number),
        SurfaceValue::String(string) => Literal::String(string.clone()),
        SurfaceValue::List(values) => {
            let entries = values.iter().map(|value| LiteralEntry {
                key: None,
                value: literal_of_plain(value),
            });
            list(entries.collect())
        }
        SurfaceValue::Map(entries) => {
            let entries = entries.iter().map(|(key, value)| LiteralEntry {
                key: Some(Literal::String(key.clone())),
                value: literal_of_plain(value),
            });
            list(entries.collect())
        }
    }
}

/// The plain data that `literal` writes: a table whose entries have no keys as a list, and one whose entries all have keys as a map, under the text of each key. `None` where a table inside it is neither, or has a key that is nil or a table. `depth` more tables may nest, and a table nested deeper is written as false, which no field of a part takes: only a directive that story text leaves out for its depth is written past that.
fn plain_of_literal(literal: &Literal, depth: usize) -> Option<SurfaceValue> {
    let table = match literal {
        Literal::Nil => return Some(SurfaceValue::Nil),
        Literal::Bool(boolean) => return Some(SurfaceValue::Bool(*boolean)),
        Literal::Number(number) => return Some(SurfaceValue::Number(*number)),
        Literal::String(string) => return Some(SurfaceValue::String(string.clone())),
        Literal::Table(table) => table,
    };
    let Some(inside) = depth.checked_sub(1) else {
        return Some(SurfaceValue::Bool(false));
    };
    if table.entries.iter().all(|entry| entry.key.is_none()) {
        let values = table.entries.iter();
        let values = values.map(|entry| plain_of_literal(&entry.value, inside));
        return Some(SurfaceValue::List(values.collect::<Option<_>>()?));
    }
    let entries = table.entries.iter().map(|entry| {
        let key = match &entry.key {
            Some(Literal::String(key)) => key.clone(),
            Some(Literal::Number(key)) => number_text(*key).into_bytes().into(),
            Some(Literal::Bool(true)) => b"true"[..].into(),
            Some(Literal::Bool(false)) => b"false"[..].into(),
            None | Some(Literal::Nil | Literal::Table(_)) => return None,
        };
        Some((key, plain_of_literal(&entry.value, inside)?))
    });
    Some(SurfaceValue::Map(entries.collect::<Option<_>>()?))
}

/// The parts of the story text that `table` writes, or `None` when it is not the literal of story text.
fn parts_of(table: &LiteralTable) -> Option<Vec<StoryPart>> {
    let [
        LiteralEntry {
            key: Some(Literal::String(key)),
            value: Literal::Table(written),
        },
    ] = table.entries.as_slice()
    else {
        return None;
    };
    if **key != *PARTS {
        return None;
    }
    let mut parts = Vec::with_capacity(written.entries.len());
    for entry in &written.entries {
        let plain = plain_of_literal(&entry.value, PART_DEPTH).filter(|_| entry.key.is_none());
        append_part(&mut parts, &StoryPart::read(&plain?)?).ok()?;
    }
    Some(parts)
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;
    use alloc::vec;
    use alloc::vec::Vec;

    use super::{Literal, LiteralEntry, LiteralTable, READ_DEPTH, WRITE_DEPTH};
    use crate::heap::{Closure, Heap, NativeIterator, NextError, Userdata};
    use crate::native::BuiltinId;
    use crate::story_part::{CompiledTag, MOST_NESTED, StoryPart};
    use crate::value::{SurfaceValue, SymbolRef, Value};

    fn string(bytes: &[u8]) -> Literal {
        Literal::String(bytes.into())
    }

    fn item(value: Literal) -> LiteralEntry {
        LiteralEntry { key: None, value }
    }

    fn keyed(key: Literal, value: Literal) -> LiteralEntry {
        LiteralEntry {
            key: Some(key),
            value,
        }
    }

    fn whole(entries: Vec<LiteralEntry>) -> Literal {
        Literal::Table(LiteralTable {
            entries,
            partial: false,
        })
    }

    fn partial(entries: Vec<LiteralEntry>) -> Literal {
        Literal::Table(LiteralTable {
            entries,
            partial: true,
        })
    }

    fn key(heap: &mut Heap, bytes: &[u8]) -> Value {
        Value::String(heap.intern(bytes))
    }

    #[test]
    fn nil_a_boolean_a_number_and_a_string_read_out_as_themselves() {
        let mut heap = Heap::new();
        let text = key(&mut heap, &[0xff]);

        assert_eq!(heap.literal_of(Value::Nil), Some(Literal::Nil));
        assert_eq!(
            heap.literal_of(Value::Bool(true)),
            Some(Literal::Bool(true))
        );
        assert_eq!(
            heap.literal_of(Value::Number(0.5)),
            Some(Literal::Number(0.5))
        );
        assert_eq!(heap.literal_of(text), Some(string(&[0xff])));
    }

    #[test]
    fn a_table_reads_out_its_run_from_1_without_keys_and_then_every_other_entry_with_its_key() {
        let mut heap = Heap::new();
        let [name, one] = [&b"name"[..], b"1"].map(|bytes| key(&mut heap, bytes));
        let entries = [
            (name, Value::Number(1.0)),
            (Value::Number(2.0), Value::Number(20.0)),
            (Value::Number(1.0), Value::Number(10.0)),
            (Value::Number(4.0), Value::Number(40.0)),
            (Value::Bool(false), Value::Number(2.0)),
            (one, Value::Number(3.0)),
            (Value::Number(-0.5), Value::Number(4.0)),
        ];
        let table = heap.table_of(entries.to_vec());

        assert_eq!(
            heap.literal_of(table),
            Some(whole(vec![
                item(Literal::Number(10.0)),
                item(Literal::Number(20.0)),
                keyed(Literal::Number(4.0), Literal::Number(40.0)),
                keyed(string(b"name"), Literal::Number(1.0)),
                keyed(Literal::Bool(false), Literal::Number(2.0)),
                keyed(string(b"1"), Literal::Number(3.0)),
                keyed(Literal::Number(-0.5), Literal::Number(4.0)),
            ]))
        );
    }

    #[test]
    fn an_entry_with_no_literal_form_is_left_out_and_marks_the_table_partial() {
        let mut heap = Heap::new();
        let name = key(&mut heap, b"name");
        let callable =
            Value::Closure(heap.new_closure(Closure::new(SymbolRef::new(1, 0), 0, vec![])));
        let by_table = heap.table_of(vec![]);
        let entries = [
            (Value::Number(1.0), Value::Number(10.0)),
            (Value::Number(2.0), callable),
            (Value::Number(3.0), Value::Number(30.0)),
            (name, callable),
            (by_table, Value::Number(1.0)),
            (Value::Bool(true), Value::Number(2.0)),
        ];
        let table = heap.table_of(entries.to_vec());

        assert_eq!(
            heap.literal_of(table),
            Some(partial(vec![
                item(Literal::Number(10.0)),
                keyed(Literal::Number(3.0), Literal::Number(30.0)),
                keyed(Literal::Bool(true), Literal::Number(2.0)),
            ]))
        );
        assert_eq!(heap.literal_of(callable), None);
        let others = [
            Value::Symbol(SymbolRef::new(1, 0)),
            Value::Builtin(BuiltinId::at(0)),
            Value::Iterator(heap.new_iterator(NativeIterator::new(BuiltinId::at(0), vec![]))),
            Value::Userdata(heap.new_userdata(Userdata::new(None))),
            Value::VarPtr(heap.new_cell(Value::Nil)),
        ];
        assert!(others.iter().all(|other| heap.literal_of(*other).is_none()));
    }

    #[test]
    fn a_table_with_a_metatable_has_no_literal_form() {
        let mut heap = Heap::new();
        let Value::Table(metatable) = heap.table_of(vec![]) else {
            panic!("a table was made")
        };
        let Value::Table(table) = heap.table_of(vec![]) else {
            panic!("a table was made")
        };
        heap.table_mut(table)
            .unwrap()
            .set_metatable(Some(metatable));
        let holder = heap.table_of(vec![(Value::Number(1.0), Value::Table(table))]);

        assert_eq!(heap.literal_of(Value::Table(table)), None);
        assert_eq!(heap.literal_of(holder), Some(partial(vec![])));
    }

    #[test]
    fn a_literal_reads_no_deeper_than_its_limit_which_ends_a_table_that_holds_itself() {
        let mut heap = Heap::new();
        let Value::Table(table) = heap.table_of(vec![]) else {
            panic!("a table was made")
        };
        let mut held = heap.table_mut(table).unwrap();
        held.set(Value::Number(1.0), Value::Table(table)).unwrap();
        drop(held);

        let mut read = heap.literal_of(Value::Table(table)).unwrap();
        let mut depth = 0;
        while let Literal::Table(LiteralTable { entries, partial }) = read {
            depth += 1;
            assert_eq!(partial, entries.is_empty());
            let Some(LiteralEntry { value, .. }) = entries.into_iter().next() else {
                break;
            };
            read = value;
        }

        assert_eq!(depth, READ_DEPTH);
    }

    #[test]
    fn story_text_reads_out_as_a_table_of_its_parts_and_writes_back_as_story_text() {
        let mut heap = Heap::new();
        let tag = CompiledTag::Closing {
            name: b"b"[..].into(),
        };
        let parts = vec![
            StoryPart::Text {
                text: b"Hello."[..].into(),
            },
            StoryPart::Tag { tag: Arc::new(tag) },
        ];
        let text = heap.new_text(parts.clone());

        let literal = heap.literal_of(Value::Text(text)).unwrap();

        let part = whole(vec![
            keyed(string(b"kind"), string(b"text")),
            keyed(string(b"text"), string(b"Hello.")),
        ]);
        let tag = whole(vec![
            keyed(string(b"name"), string(b"b")),
            keyed(string(b"closes"), Literal::Bool(true)),
        ]);
        let tag = whole(vec![
            keyed(string(b"kind"), string(b"tag")),
            keyed(string(b"tag"), tag),
        ]);
        let written = whole(vec![item(part), item(tag)]);
        assert_eq!(literal, whole(vec![keyed(string(b"$parts"), written)]));
        let Value::Text(written) = heap.value_of_literal(&literal) else {
            panic!("the literal of story text writes story text")
        };
        assert_eq!(heap.text(written), Some(&parts[..]));
    }

    #[test]
    fn a_table_that_only_looks_like_story_text_is_written_as_a_table() {
        let mut heap = Heap::new();
        let unknown = whole(vec![
            keyed(string(b"kind"), string(b"tag")),
            keyed(string(b"text"), string(b"b")),
        ]);
        let literal = whole(vec![keyed(string(b"$parts"), whole(vec![item(unknown)]))]);

        assert!(matches!(heap.value_of_literal(&literal), Value::Table(_)));
    }

    /// The literal of story text whose one part is a `load` directive that has `fields` too.
    fn load(fields: Vec<LiteralEntry>) -> Literal {
        let mut directive = vec![keyed(string(b"kind"), string(b"load"))];
        directive.extend(fields);
        let part = whole(vec![
            keyed(string(b"kind"), string(b"directive")),
            keyed(string(b"directive"), whole(directive)),
        ]);
        whole(vec![keyed(string(b"$parts"), whole(vec![item(part)]))])
    }

    #[test]
    fn a_literal_whose_parts_hold_a_value_that_no_part_takes_is_written_as_a_table() {
        let field = |name: &[u8], value: Literal| keyed(string(name), value);
        let assets =
            |values: Vec<Literal>| field(b"assets", whole(values.into_iter().map(item).collect()));
        let clauses = |entries| field(b"clauses", whole(entries));
        let numbered = || whole(vec![keyed(Literal::Number(1.0), Literal::Number(1.0))]);
        let mixed = || whole(vec![item(string(b"a")), field(b"b", Literal::Bool(true))]);
        let mut deep = whole(vec![]);
        for _ in 0..300 {
            deep = whole(vec![item(deep)]);
        }
        let park = || string(b"park");
        let named = |clauses| whole(vec![field(b"name", string(b"fade")), clauses]);
        let effects = whole(vec![item(numbered()), item(named(clauses(vec![])))]);
        let text = whole(vec![item(mixed())]);

        let is_text =
            |literal: &Literal| matches!(Heap::new().value_of_literal(literal), Value::Text(_));
        assert!(is_text(&load(vec![assets(vec![park()]), clauses(vec![])])));
        let word = keyed(Literal::Number(1.0), Literal::Number(2.0));
        assert!(is_text(&load(vec![assets(vec![]), clauses(vec![word])])));
        for refused in [
            vec![assets(vec![park(), numbered()]), clauses(vec![])],
            vec![assets(vec![park(), mixed()]), clauses(vec![])],
            vec![assets(vec![park(), deep]), clauses(vec![])],
            vec![assets(vec![]), clauses(vec![]), field(b"with", effects)],
            vec![assets(vec![]), clauses(vec![]), field(b"text", text)],
        ] {
            assert!(!is_text(&load(refused.clone())), "{refused:?}");
        }
    }

    #[test]
    fn the_most_deeply_nested_directive_is_written_with_all_it_holds() {
        let looks = [(b"color"[..].into(), b"red"[..].into())];
        let mut part = StoryPart::Tag {
            tag: Arc::new(CompiledTag::Opening {
                name: b"b"[..].into(),
                argument: None,
                level: None,
                value: None,
                class_name: None,
                look: Some(looks.to_vec()),
            }),
        };
        for _ in 0..MOST_NESTED {
            let directive = SurfaceValue::Map(vec![
                (b"kind"[..].into(), SurfaceValue::String(b"load"[..].into())),
                (b"assets"[..].into(), SurfaceValue::List(vec![])),
                (b"clauses"[..].into(), SurfaceValue::Map(vec![])),
                (b"text"[..].into(), SurfaceValue::List(vec![part.plain()])),
            ]);
            let plain = SurfaceValue::Map(vec![
                (
                    b"kind"[..].into(),
                    SurfaceValue::String(b"directive"[..].into()),
                ),
                (b"directive"[..].into(), directive),
            ]);
            part = StoryPart::read(&plain).unwrap();
        }
        let mut heap = Heap::new();
        let text = Value::Text(heap.new_text(vec![part]));

        let literal = heap.literal_of(text).unwrap();
        let written = heap.value_of_literal(&literal);

        assert!(matches!(written, Value::Text(_)));
        assert_eq!(heap.literal_of(written), Some(literal));
    }

    #[test]
    fn a_literal_writes_its_entries_in_order_and_counts_only_entries_without_keys() {
        let mut heap = Heap::new();
        let literal = whole(vec![
            item(Literal::Number(10.0)),
            keyed(string(b"name"), Literal::Bool(true)),
            item(Literal::Nil),
            item(Literal::Number(30.0)),
            keyed(Literal::Number(1.0), Literal::Number(11.0)),
            keyed(Literal::Nil, Literal::Number(1.0)),
            keyed(Literal::Number(f64::NAN), Literal::Number(1.0)),
            keyed(Literal::Bool(false), string(b"no")),
        ]);

        let Value::Table(table) = heap.value_of_literal(&literal) else {
            panic!("a table is written in as a table")
        };

        let [name, no] = [&b"name"[..], b"no"].map(|bytes| key(&mut heap, bytes));
        assert_eq!(
            heap.table(table).unwrap().entries().collect::<Vec<_>>(),
            [
                (Value::Number(1.0), Value::Number(11.0)),
                (name, Value::Bool(true)),
                (Value::Number(3.0), Value::Number(30.0)),
                (Value::Bool(false), no),
            ]
        );
    }

    #[test]
    fn a_later_entry_replaces_an_earlier_one_for_its_key_and_a_nil_one_clears_it() {
        let mut heap = Heap::new();
        let literal = whole(vec![
            item(Literal::Number(10.0)),
            keyed(string(b"a"), Literal::Number(1.0)),
            keyed(Literal::Number(1.0), Literal::Nil),
            keyed(string(b"a"), Literal::Nil),
            keyed(string(b"never"), Literal::Nil),
        ]);

        let Value::Table(table) = heap.value_of_literal(&literal) else {
            panic!("a table is written in as a table")
        };

        let never = key(&mut heap, b"never");
        let held = heap.table(table).unwrap();
        assert_eq!(held.entries().count(), 0);
        assert_eq!(held.next(never), Err(NextError::UnknownKey));
    }

    #[test]
    fn a_table_nested_too_deep_makes_no_entry_and_leaves_what_an_earlier_entry_wrote() {
        let mut heap = Heap::new();
        let mut literal = whole(vec![
            keyed(string(b"a"), Literal::Number(1.0)),
            keyed(string(b"a"), whole(vec![])),
        ]);
        for _ in 1..WRITE_DEPTH {
            literal = whole(vec![item(literal)]);
        }

        let mut value = heap.value_of_literal(&literal);

        for _ in 1..WRITE_DEPTH {
            let Value::Table(table) = value else {
                panic!("a table is written in as a table")
            };
            value = heap.table(table).unwrap().get(Value::Number(1.0));
        }
        let Value::Table(innermost) = value else {
            panic!("a table is written in as a table")
        };
        let a = key(&mut heap, b"a");
        assert_eq!(heap.table(innermost).unwrap().get(a), Value::Number(1.0));
    }

    #[test]
    fn a_number_key_and_the_string_that_spells_it_stay_two_keys_through_a_literal() {
        let mut heap = Heap::new();
        let literal = partial(vec![
            item(Literal::Bool(true)),
            keyed(string(b"1"), Literal::Bool(false)),
            keyed(Literal::Number(7.0), string(b"seven")),
            keyed(string(b"7"), string(b"text")),
        ]);

        let written = heap.value_of_literal(&literal);

        let Literal::Table(read) = heap.literal_of(written).unwrap() else {
            panic!("a table reads out as a table")
        };
        let Literal::Table(expected) = literal else {
            panic!("the literal is a table")
        };
        assert_eq!(read.entries, expected.entries);
        assert!(!read.partial);
    }

    #[test]
    fn a_literal_writes_no_deeper_than_its_limit() {
        let mut heap = Heap::new();
        let mut nested = Literal::Bool(true);
        for _ in 0..=WRITE_DEPTH {
            nested = whole(vec![item(nested)]);
        }

        let mut value = heap.value_of_literal(&nested);

        let mut depth = 0;
        while let Value::Table(table) = value {
            value = heap.table(table).unwrap().get(Value::Number(1.0));
            depth += 1;
        }
        assert_eq!(depth, WRITE_DEPTH);
        assert_eq!(value, Value::Nil);
    }
}
