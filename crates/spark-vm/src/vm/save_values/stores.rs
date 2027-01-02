//! The stores of a story by the keys an editor names them with.
//!
//! A [`Stores`] is what the declarations of a program left to be read and written by a key: each global they declare that is no constant and whose first value has a literal form, each field that they give the table of such a global, and each field that an instance or a definition stores. It is made of what is listed when the declarations have run ([`DeclaredStores`]), so a store that is given another table later keeps its keys, and so does one whose program an update changed without the declarations running again.
//!
//! A key is `store:` and the name of the global, and for a field the key of the field after that, as a script would write it: `store:bag.hp`, `store:bag[7]` or `store:bag["a.b"]`. The field of a definition is named by the definition, as in `store:item.axe.weight`.

use alloc::borrow::Cow;
use alloc::boxed::Box;
use alloc::collections::{BTreeMap, BTreeSet};
use alloc::format;
use alloc::string::String;
use alloc::vec::Vec;

use spark_program::Instruction;

use crate::heap::{Heap, HoldsTables, Marker, StringId, Table, TableId, Trace};
use crate::literal::Literal;
use crate::num::number_text;
use crate::save::stored_names_of;
use crate::value::Value;
use crate::vm::Story;

/// What the key of a store begins with.
const PREFIX: &str = "store:";

/// The words that no field is named by after a dot.
const RESERVED: [&[u8]; 21] = [
    b"and",
    b"break",
    b"do",
    b"else",
    b"elseif",
    b"end",
    b"false",
    b"for",
    b"function",
    b"if",
    b"in",
    b"local",
    b"nil",
    b"not",
    b"or",
    b"repeat",
    b"return",
    b"then",
    b"true",
    b"until",
    b"while",
];

/// Where the value of a store is.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::vm) struct StorePath {
    /// The name of the global.
    global: Box<[u8]>,
    /// The key of the field of its table, where the store is a field.
    field: Option<FieldKey>,
}

impl StorePath {
    /// Whether the store is a field of another's table.
    pub(super) const fn is_field(&self) -> bool {
        self.field.is_some()
    }
}

/// The key of a field, whose bytes no heap holds for it.
#[derive(Clone, Debug, PartialEq)]
enum FieldKey {
    String(Box<[u8]>),
    Number(f64),
    Bool(bool),
}

/// Every store that the declarations left, by its key.
#[derive(Clone, Debug, Default)]
pub(in crate::vm) struct Stores(BTreeMap<String, StorePath>);

impl Stores {
    /// The store that `key` names.
    pub(super) fn get(&self, key: &str) -> Option<&StorePath> {
        self.0.get(key)
    }

    /// Each key with the store it names.
    pub(super) fn iter(&self) -> impl Iterator<Item = (&String, &StorePath)> {
        self.0.iter()
    }

    /// Adds the global `global`, or its field `field`, under the name `name`.
    fn add(&mut self, name: &[u8], global: &[u8], field: Option<FieldKey>) {
        let mut key = String::from(PREFIX);
        key.push_str(&String::from_utf8_lossy(name));
        if let Some(field) = &field {
            write_accessor(&mut key, field);
        }
        let global = global.into();
        self.0.entry(key).or_insert(StorePath { global, field });
    }
}

/// A global that the declarations left to be listed, by the strings and keys that the heap holds.
#[derive(Clone, Debug)]
struct DeclaredStore {
    /// The global.
    global: StringId,
    /// The name of its kind and its own, where it is a definition that the program keeps under a name of its own.
    definition: Option<[StringId; 2]>,
    /// Whether the global is a store itself, beside its fields.
    is_store: bool,
    /// The keys of its fields.
    fields: Vec<Value>,
}

/// What the declarations of a program left that [`Stores`] are made of, once a caller asks for one. Listing it costs the declarations little, and it holds what they left whatever the story has written since.
#[derive(Clone, Debug, Default)]
pub(in crate::vm) struct DeclaredStores(Vec<DeclaredStore>);

impl DeclaredStores {
    /// The stores by their keys. `heap` is the story's.
    pub(super) fn keyed(&self, heap: &Heap) -> Stores {
        let mut stores = Stores::default();
        for store in &self.0 {
            let global = heap.string(store.global).unwrap_or_default();
            let name = match store.definition {
                Some(names) => {
                    let [kind, own] = names.map(|name| heap.string(name).unwrap_or_default());
                    Cow::Owned([kind, b".", own].concat())
                }
                None => Cow::Borrowed(global),
            };
            if store.is_store {
                stores.add(&name, global, None);
            }
            for field in store.fields.iter().filter_map(|key| field_key(heap, *key)) {
                stores.add(&name, global, Some(field));
            }
        }
        stores
    }
}

impl Trace for DeclaredStores {
    fn trace(&self, marker: &mut Marker<'_>) {
        for store in &self.0 {
            marker.string(store.global);
            for name in store.definition.into_iter().flatten() {
                marker.string(name);
            }
            store.fields.trace(marker);
        }
    }
}

/// The key of a field as a store's path holds it, or `None` for one that no literal keeps an entry under.
fn field_key(heap: &Heap, key: Value) -> Option<FieldKey> {
    if let Value::String(string) = key {
        return Some(FieldKey::String(heap.string(string)?.into()));
    }
    match heap.literal_of(key)? {
        Literal::Number(number) => Some(FieldKey::Number(number)),
        Literal::Bool(boolean) => Some(FieldKey::Bool(boolean)),
        Literal::Nil | Literal::String(_) | Literal::Table(_) => None,
    }
}

impl Story {
    /// The stores of the story as its declarations have just left it.
    pub(in crate::vm) fn declared_stores(&self) -> DeclaredStores {
        let program = &self.program;
        let constants: BTreeSet<&[u8]> = program.constant_names().collect();
        let opaque = self.opaque_tables();
        let chunks = program.declarations().flat_map(|body| body.chunks());
        let code = chunks.flat_map(|chunk| chunk.code());
        let names = code.filter_map(|instruction| {
            let Instruction::SetVar { name, assignment } = instruction else {
                return None;
            };
            let is_declared = assignment.declares() && assignment.is_global();
            let name = program.strings().get(*name).filter(|_| is_declared)?;
            (!constants.contains(name)).then_some(name)
        });
        let stores = names.filter_map(|name| self.declared_store(name, &opaque));
        DeclaredStores(stores.collect())
    }

    /// The global `name` and the keys of its fields, or `None` for one that is not listed.
    fn declared_store(&self, name: &[u8], opaque: &BTreeSet<TableId>) -> Option<DeclaredStore> {
        let heap = &self.heap;
        let global = heap.find(name)?;
        let value = self.global_value(name);
        let is_made = name.starts_with(b"$");
        let instance = value.as_table().filter(|table| {
            let metatable = heap.table(*table).and_then(Table::metatable);
            let is_plain_block =
                || heap.is_block(*table) && heap.definition_named_by(*table).is_none();
            metatable.is_some() && !is_plain_block()
        });
        let Some(instance) = instance else {
            let fields = heap.literal_fields(value, opaque);
            return fields.filter(|_| !is_made).map(|fields| DeclaredStore {
                global,
                definition: None,
                is_store: true,
                fields,
            });
        };
        let definition = if is_made {
            let own = heap.defined(instance)?;
            Some([own.kind?, own.name])
        } else {
            None
        };
        let named = heap.definition_named_by(instance);
        heap.defined_above(instance)?;
        Some(DeclaredStore {
            global,
            definition,
            is_store: !is_made && named.is_some(),
            fields: stored_names_of(heap, &self.anchors, named.unwrap_or(instance)),
        })
    }

    /// What the global `name` holds, which is nil where it was never assigned.
    fn global_value(&self, name: &[u8]) -> Value {
        let slot = self.heap.find(name);
        let slot = slot.and_then(|name| self.globals.slot_of(name));
        let held = slot.and_then(|slot| self.globals.get(slot, &self.heap));
        self.plain(held.unwrap_or(Value::Nil))
    }

    /// The tables that have no literal form for what they are: those that the library and the globals are read through.
    pub(super) fn opaque_tables(&self) -> BTreeSet<TableId> {
        let library = self.library_tables.iter();
        let library = library.flat_map(|tables| tables.all());
        library.chain(self.globals.table()).collect()
    }

    /// What the store at `path` holds, which is nil for a field that the store's table does not have and for one of a store that holds no table.
    pub(super) fn value_of_store(&self, path: &StorePath) -> Value {
        let held = self.global_value(&path.global);
        let Some(field) = &path.field else {
            return held;
        };
        let key = match field {
            FieldKey::String(bytes) => self.heap.find(bytes).map(Value::String),
            FieldKey::Number(number) => Some(Value::Number(*number)),
            FieldKey::Bool(boolean) => Some(Value::Bool(*boolean)),
        };
        let field = held.as_table().zip(key);
        let field = field.and_then(|(table, key)| self.heap.field(table, key));
        field.unwrap_or(Value::Nil)
    }

    /// The table that a field of the store at `path` is written to: the one that the store holds, unless the library or the globals are read through it.
    fn table_of_store(&self, path: &StorePath) -> Option<TableId> {
        let table = self.global_value(&path.global).as_table();
        table.filter(|table| !self.opaque_tables().contains(table))
    }

    /// Whether [`Story::write_store`] can write the store at `path`: a field needs a table in the store that it is a field of.
    pub(super) fn is_store_writable(&self, path: &StorePath) -> bool {
        !path.is_field() || self.table_of_store(path).is_some()
    }

    /// Gives the store at `path` the value that `literal` writes, as a script could have. A frozen table takes the field as well, since what is edited is what the script made of its stores and not what it may do with them.
    pub(super) fn write_store(&mut self, path: &StorePath, literal: &Literal) {
        let value = self.value_of_literal(literal);
        let Some(field) = &path.field else {
            let name = self.heap.intern(&path.global);
            if let Some(slot) = self.globals.slot_for(name) {
                self.assign_global(slot, value);
            }
            return;
        };
        let key = match field {
            FieldKey::String(bytes) => Value::String(self.heap.intern(bytes)),
            FieldKey::Number(number) => Value::Number(*number),
            FieldKey::Bool(boolean) => Value::Bool(*boolean),
        };
        if let Some(table) = self.table_of_store(path) {
            self.edit_field(table, key, value);
        }
    }
}

/// Writes the key `field` after the name of the store that it is a field of: with a dot where it is a name, and in brackets where it is not.
fn write_accessor(key: &mut String, field: &FieldKey) {
    key.push_str(&match field {
        FieldKey::String(name) if is_name(name) => format!(".{}", String::from_utf8_lossy(name)),
        FieldKey::String(bytes) => format!("[{}]", quoted(bytes)),
        FieldKey::Number(number) => format!("[{}]", number_literal(*number)),
        FieldKey::Bool(boolean) => format!("[{boolean}]"),
    });
}

/// Whether a script can write `bytes` after a dot: parts of letters, digits and underscores with an `@` between them, of which the first does not begin with a digit, and no reserved word.
fn is_name(bytes: &[u8]) -> bool {
    let is_part = |part: &[u8]| {
        let is_word = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
        !part.is_empty() && part.iter().all(is_word)
    };
    let begins = bytes.first().is_some_and(|byte| !byte.is_ascii_digit());
    begins && bytes.split(|byte| *byte == b'@').all(is_part) && !RESERVED.contains(&bytes)
}

/// The string `bytes` in quotes. A control character and a byte that is no part of UTF-8 are written by their numbers.
fn quoted(bytes: &[u8]) -> String {
    let mut text = String::from("\"");
    for chunk in bytes.utf8_chunks() {
        for character in chunk.valid().chars() {
            match character {
                '\\' => text.push_str("\\\\"),
                '"' => text.push_str("\\\""),
                '\n' => text.push_str("\\n"),
                '\r' => text.push_str("\\r"),
                '\t' => text.push_str("\\t"),
                '\0'..='\u{1f}' => text.push_str(&numbered(character as u8)),
                _ => text.push(character),
            }
        }
        let invalid = chunk.invalid().iter().copied().map(numbered);
        text.extend(invalid);
    }
    text.push('"');
    text
}

/// The escape that writes `byte` by its number.
fn numbered(byte: u8) -> String {
    format!("\\{byte:03}")
}

/// The number `number` as a script writes it. An exponent is written without a zero before it.
fn number_literal(number: f64) -> String {
    if number == f64::INFINITY {
        return "math.huge".into();
    }
    if number == f64::NEG_INFINITY {
        return "-math.huge".into();
    }
    number_text(number).replace("e-0", "e-")
}

#[cfg(test)]
mod tests {
    use alloc::string::String;

    use super::{FieldKey, number_literal, write_accessor};

    fn accessor(field: &FieldKey) -> String {
        let mut key = String::new();
        write_accessor(&mut key, field);
        key
    }

    fn named(name: &[u8]) -> String {
        accessor(&FieldKey::String(name.into()))
    }

    #[test]
    fn a_field_is_named_as_a_script_would_write_it() {
        assert_eq!(named(b"hp"), ".hp");
        assert_eq!(named(b"_a1@x2"), "._a1@x2");
        for (name, written) in [
            (&b"end"[..], "[\"end\"]"),
            (b"a.b", "[\"a.b\"]"),
            (b"23", "[\"23\"]"),
            (b"", "[\"\"]"),
            (b"a@", "[\"a@\"]"),
            (b"a\"\\\n\x01\xff", "[\"a\\\"\\\\\\n\\001\\255\"]"),
            ("é b".as_bytes(), "[\"é b\"]"),
        ] {
            assert_eq!(named(name), written);
        }
        assert_eq!(accessor(&FieldKey::Number(23.0)), "[23]");
        assert_eq!(accessor(&FieldKey::Bool(true)), "[true]");
    }

    #[test]
    fn a_number_is_written_as_the_editor_s_literal_text_writes_it() {
        assert_eq!(number_literal(0.5), "0.5");
        assert_eq!(number_literal(1.25e-7), "1.25e-7");
        assert_eq!(number_literal(1.5e-10), "1.5e-10");
        assert_eq!(number_literal(1e21), "1e+21");
        assert_eq!(number_literal(f64::NEG_INFINITY), "-math.huge");
    }
}
