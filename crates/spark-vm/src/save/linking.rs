//! Making a table that was read from a save what it was to the story's definitions.
//!
//! The definitions of a program stay the tables they are when a save is loaded: the declarations made them, and what leads to one of them, in the save or outside it, leads to it still. So a save gives a definition the fields it stores and leaves the others alone, and any other table that the declarations made is given everything the save says, in the place of what it held. A table that the declarations did not make is made anew, and reads from the program's definition that the save names. A definition that the program does not have is a table like any other, which keeps its names as the fields `$type` and `$name`, and so does a changed one. [`super::definitions`] is what writes all of it.

use alloc::vec::Vec;

use super::anchors::{Anchors, Reached};
use super::definitions::{origin_of, stated_in};
use crate::heap::{
    Beside, BlockPlace, Heap, HoldsTables, KIND_FIELD, MOST_ABOVE, NAME_FIELD, NoMemory, Role,
    Table, TableId,
};
use crate::value::Value;

/// What a save says that a table reads the fields from which it does not hold, where that is no metatable of its own.
pub(super) enum Above {
    /// The kind or the definition of this name, whose instance the table is.
    Instance(Vec<u8>),
    /// The kind or the definition of this name, whose changed definition the table is. Each list of keys leads to a field that was stated.
    Changed(Vec<u8>, Vec<Vec<Value>>),
    /// The kind or the definition of this name, which has the block that the table is under these keys.
    Block(Vec<u8>, Vec<Value>),
}

/// The table that a save calls `name`: a kind by its own name, and a definition by that of its kind, a dot and its own.
pub(super) fn named(anchors: &Anchors, heap: &Heap, name: &[u8]) -> Option<TableId> {
    let mut names = name.split(|byte| *byte == b'.');
    let kind = names.next().and_then(|kind| anchors.global(kind))?;
    names.try_fold(kind.value().as_table()?, |table, name| {
        let key = Value::String(heap.find(name)?);
        heap.table(table)?.get(key).as_table()
    })
}

/// Whether a save's object that is said to stand where `table` does is given to it. An object that the save says is a changed definition, and the name `changes` of that one, go into the changed definition of the same name alone, and a definition takes no object but itself.
pub(super) fn takes(heap: &Heap, table: TableId, is_defined: bool, changes: Option<&[u8]>) -> bool {
    if is_defined {
        return true;
    }
    if heap.is_definition(table) {
        return false;
    }
    let changed = heap.changed(table);
    let changed = changed.and_then(|(definition, _)| heap.defined(definition));
    match (changed, changes) {
        (None, None) => true,
        (Some(own), Some(name)) => super::definitions::full_name(heap, own) == name,
        (Some(_), None) | (None, Some(_)) => false,
    }
}

/// Gives `table`, a definition or an instance, the fields `fields` that it stores. Where they are `all` of them, a stored field that they leave out is one the table does not hold.
pub(super) fn give_stored(
    heap: &mut Heap,
    table: TableId,
    fields: &[(Value, Value)],
    all: bool,
    is_frozen: bool,
) {
    let mut own = Vec::new();
    let stored = all.then(|| heap.stored_fields(table, MOST_ABOVE));
    for key in stored.unwrap_or_default() {
        if fields.iter().any(|(own, _)| *own == key) {
            continue;
        }
        if !lists(heap, table, key) {
            own.push((key, None));
        } else if heap.shadowed(table, key).is_some() {
            keep_beside(heap, table, key, Value::Nil);
        }
    }
    for (key, value) in fields {
        if lists(heap, table, *key) {
            keep_beside(heap, table, *key, *value);
        } else {
            own.push((*key, Some(*value)));
        }
    }
    let Some(mut held) = heap.loaded_table_mut(table) else {
        return;
    };
    for (key, value) in own {
        held.remove(key);
        if let Some(value) = value {
            held.hold(key, value);
        }
    }
    held.set_frozen(is_frozen);
}

/// Gives `table` the fields `$type` and `$name`, as a definition `name` of the kind `kind` reads. It is for one that the program does not have.
pub(super) fn name_gone(
    heap: &mut Heap,
    table: TableId,
    kind: &[u8],
    name: &[u8],
) -> Result<(), NoMemory> {
    for (field, value) in [(KIND_FIELD, kind), (NAME_FIELD, name)] {
        let field = Value::String(heap.try_intern(field)?);
        let value = Value::String(heap.try_intern(value)?);
        if let Some(mut held) = heap.loaded_table_mut(table) {
            held.hold(field, value);
        }
    }
    Ok(())
}

/// The kind and the name of the definition that a save calls `name`.
pub(super) fn names_of(name: &[u8]) -> Option<(&[u8], &[u8])> {
    let mut names = name.split(|byte| *byte == b'.');
    Some((names.next()?, names.next()?))
}

/// Makes `table` read from `definition` what it does not hold.
fn derive(heap: &mut Heap, table: TableId, definition: TableId) {
    let index = Value::String(heap.intern(b"__index"));
    let mut metatable = Table::new();
    metatable.hold(index, Value::Table(definition));
    let metatable = heap.new_table(metatable);
    if let Some(mut held) = heap.loaded_table_mut(table) {
        held.set_metatable(Some(metatable));
    }
}

/// What a table reads from until it is linked, where the save gives it no metatable.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Without {
    /// Where the program's own table is a block, what that reads from.
    Block,
    /// Whatever it reads from: the save says something else that it is.
    Link,
    /// Nothing: the save says that it was a block and is none.
    Any,
}

/// Has `table` be what `held` is, with a metatable of its own where `held` has one. A block of the program's that the save gives none stays the block it is, and so does a table that [`link`] is still to come to. What the story notes of the table stays as well, since that is the program's: of a metatable, which table it makes what.
pub(super) fn put(heap: &mut Heap, table: TableId, mut held: Table, without: Without) {
    if let Some(earlier) = heap.table(table) {
        let keeps = match without {
            Without::Block => heap.is_block(table),
            Without::Link => true,
            Without::Any => false,
        };
        if held.metatable().is_none() && keeps {
            held.set_metatable(earlier.metatable());
        }
        held.keep_notes(earlier);
    }
    heap.replace_table(table, held);
}

/// Has `table` read what it does not hold from `above`, once every table of the save holds what the save says. An instance of the program's, a definition with the very changes that the save says, and a block that stands where it says one, do so already. Where the program does not have the definition, an instance and a changed definition read from nothing, and a block of the program's stays the block it is. Returns whether the program has it.
pub(super) fn link(heap: &mut Heap, anchors: &Anchors, table: TableId, above: &Above) -> bool {
    let is_programs = anchors.path_of(Reached::Table(table)).is_some();
    let (Above::Instance(name) | Above::Changed(name, _) | Above::Block(name, _)) = above;
    let from = named(anchors, heap, name);
    let metatable = match (above, from) {
        (Above::Instance(_), from) => {
            if let Some(definition) = from.filter(|_| !is_programs) {
                derive(heap, table, definition);
            }
            return from.is_some();
        }
        (Above::Changed(_, stated), Some(definition)) => {
            if is_changed_so(heap, table, definition, stated) {
                return true;
            }
            let changes = changes_at(heap, stated);
            Some(heap.role_table(Role::Changed { changes }, Some(definition)))
        }
        (Above::Block(_, path), Some(from)) => {
            let origin = origin_of(heap, table);
            if origin.is_some_and(|(own, way)| own == from && way == *path) {
                return true;
            }
            block_metatable(heap, from, path)
        }
        (Above::Block(..), None) if heap.is_block(table) => return false,
        (Above::Changed(..) | Above::Block(..), None) => None,
    };
    if let Some(mut held) = heap.loaded_table_mut(table) {
        held.set_metatable(metatable);
    }
    from.is_some()
}

/// Whether `table` is the definition `definition` with the changes at `stated`, and no others.
fn is_changed_so(heap: &Heap, table: TableId, definition: TableId, stated: &[Vec<Value>]) -> bool {
    let own = heap.changed(table);
    own.is_some_and(|(own, changes)| own == definition && stated_in(heap, changes) == stated)
}

/// Whether `table` lists a definition under `key`.
fn lists(heap: &Heap, table: TableId, key: Value) -> bool {
    let held = heap.held(table, key);
    held.is_some_and(|held| heap.is_member(table, held, key))
}

/// Gives the kind `table` the field `key` beside the definition that it lists there.
fn keep_beside(heap: &mut Heap, table: TableId, key: Value, value: Value) {
    let beside = if heap.displaced(table, key).is_some() {
        Beside::Displaced
    } else {
        Beside::Restated
    };
    heap.keep_beside(table, beside, key, value);
}

/// The table of changes that lists the field at each of `paths`.
fn changes_at(heap: &mut Heap, paths: &[Vec<Value>]) -> TableId {
    let changes = heap.new_table(Table::new());
    for path in paths {
        let mut level = changes;
        for key in path {
            let below = heap.table(level).map(|held| held.get(*key));
            level = match below {
                Some(Value::Table(below)) => below,
                _ => {
                    let below = heap.new_table(Table::new());
                    if let Ok(mut held) = heap.own_table_mut(level) {
                        held.hold(*key, Value::Table(below));
                    }
                    below
                }
            };
        }
    }
    changes
}

/// The metatable of a block that the definition `from` has under the keys `path`, whose holders are tables that hold nothing.
fn block_metatable(heap: &mut Heap, from: TableId, path: &[Value]) -> Option<TableId> {
    let mut holder = heap.new_table(Table::new());
    derive(heap, holder, from);
    let mut metatable = None;
    for field in path {
        let place = BlockPlace {
            holder,
            field: *field,
        };
        let role = heap.role_table(Role::Block(place), None);
        let mut block = Table::new();
        block.set_metatable(Some(role));
        holder = heap.new_table(block);
        metatable = Some(role);
    }
    metatable
}
