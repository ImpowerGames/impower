//! What a save says of a table that a definition has a part in.
//!
//! The definitions of a program are the program's, so a save says of one no more than the player's part of it: the fields that it stores. What reads its other fields from a definition is written with the definition's name in the place of a metatable: an instance with the fields it stores, a changed definition with everything it holds and the fields that were stated of it, and a block with what it holds and the way to it from the definition. [`super::linking`] makes them again.
//!
//! What a table is follows from its metatable, as [`HoldsTables`] reads it, so it is asked of the story as one snapshot holds it.

use alloc::vec::Vec;

use super::anchors::Anchors;
use crate::heap::{
    Defined, HoldsTables, MOST_ABOVE, MOST_LEVELS, Role, Table, TableId, TableVersionId,
};
use crate::value::Value;
use crate::vm::Moment;

/// What a table is to the story's definitions.
pub(super) enum Standing {
    /// Nothing: its metatable is written with it, one that leads to a definition and says more than that too.
    Plain,
    /// The kind or the definition of this name.
    Defined(Vec<u8>),
    /// A table that `new` made, or another whose metatable says nothing but that it reads from the kind or the definition of this name.
    Instance(Vec<u8>),
    /// The definition of this name with changes, each the keys that lead to a field that was stated.
    Changed(Vec<u8>, Vec<Vec<Value>>),
    /// The block that the kind or the definition of this name has under these keys.
    Block(Vec<u8>, Vec<Value>),
    /// A block of a table that inherits from no definition.
    Loose,
}

/// What `table` is.
pub(super) fn standing_of(tables: &impl HoldsTables, table: TableId) -> Standing {
    if let Some(own) = tables.defined(table) {
        let name = tables.string(own.name).unwrap_or_default();
        return Standing::Defined(name.to_vec());
    }
    let above = tables.index_of(table);
    if let Some(above) = above.and_then(|above| tables.defined(above)) {
        let name = full_name(tables, above);
        return match tables.changed(table) {
            Some((_, changes)) => Standing::Changed(name, stated_in(tables, changes)),
            None if says_index_alone(tables, table) => Standing::Instance(name),
            None => Standing::Plain,
        };
    }
    if !tables.is_block(table) {
        return Standing::Plain;
    }
    let origin = origin_of(tables, table);
    let named = origin.and_then(|(from, path)| Some((tables.defined(from)?, path)));
    named.map_or(Standing::Loose, |(from, path)| {
        Standing::Block(full_name(tables, from), path)
    })
}

/// Whether the metatable of `table` is one that `new` makes: it holds `__index` and nothing else, and no script froze it or gave it a metatable.
pub(super) fn says_index_alone(tables: &impl HoldsTables, table: TableId) -> bool {
    let metatable = tables.table(table).and_then(Table::metatable);
    let metatable = metatable.and_then(|metatable| tables.table(metatable));
    metatable.is_some_and(|held| {
        held.entries().count() == 1 && !held.is_frozen() && held.metatable().is_none()
    })
}

/// The name a save calls a kind or a definition by from elsewhere: a definition's with that of its kind and a dot before it.
pub(super) fn full_name(tables: &impl HoldsTables, own: Defined) -> Vec<u8> {
    let name = tables.string(own.name).unwrap_or_default();
    let kind = own.kind.and_then(|kind| tables.string(kind));
    match kind.filter(|kind| !kind.is_empty()) {
        Some(kind) => [kind, b".", name].concat(),
        None => name.to_vec(),
    }
}

/// The table that the holder of the block `block` inherits from, and the keys that lead to the block from there.
pub(super) fn origin_of(
    tables: &impl HoldsTables,
    block: TableId,
) -> Option<(TableId, Vec<Value>)> {
    let mut path = Vec::new();
    let mut holder = block;
    while let Some(place) = tables.block_place(holder)
        && path.len() <= MOST_LEVELS
    {
        path.push(place.field);
        holder = place.holder;
    }
    path.reverse();
    let from = tables.index_of(holder)?;
    (!path.is_empty()).then_some((from, path))
}

/// The way to each field that the table of changes `changes` lists.
pub(super) fn stated_in(tables: &impl HoldsTables, changes: TableId) -> Vec<Vec<Value>> {
    struct Level {
        changes: TableId,
        key: Option<Value>,
        entries: Vec<(Value, Value)>,
        next: usize,
    }
    let level = |changes, key| Level {
        changes,
        key,
        entries: tables.own_entries(changes),
        next: 0,
    };
    let mut stated = Vec::new();
    let mut levels = Vec::from([level(changes, None)]);
    while let Some(top) = levels.last_mut() {
        let Some((key, change)) = top.entries.get(top.next).copied() else {
            levels.pop();
            continue;
        };
        top.next = top.next.saturating_add(1);
        let nested = tables.changes_within(Some(change));
        let nested = nested.filter(|nested| levels.iter().all(|level| level.changes != *nested));
        let nested = nested.map(|nested| level(nested, Some(key)));
        if let Some(nested) = nested.filter(|nested| !nested.entries.is_empty()) {
            levels.push(nested);
        } else {
            let above = levels.iter().filter_map(|level| level.key);
            stated.push(above.chain([key]).collect());
        }
    }
    stated
}

/// The names of the fields that `table` stores: those of what it reads from, and those of `kind`, which a definition still belongs to where a script took the kind out of its metatable.
fn stored_names(tables: &impl HoldsTables, table: TableId, kind: Option<TableId>) -> Vec<Value> {
    let own = tables.stored_fields(table, MOST_ABOVE);
    let kinds = kind.map(|kind| tables.stored_fields(kind, MOST_ABOVE));
    own.into_iter().chain(kinds.unwrap_or_default()).collect()
}

/// The names of the fields that `table`, a kind, a definition or an instance, stores, where `anchors` are what the declarations of its story left.
pub(crate) fn stored_names_of(
    tables: &impl HoldsTables,
    anchors: &Anchors,
    table: TableId,
) -> Vec<Value> {
    stored_names(tables, table, kind_of(tables, anchors, table))
}

/// The kind that the definition `table` belongs to, as the declarations that left `anchors` made it, where `table` no longer reads from one.
pub(super) fn kind_of(
    tables: &impl HoldsTables,
    anchors: &Anchors,
    table: TableId,
) -> Option<TableId> {
    let kind = tables.string(tables.defined(table)?.kind?)?;
    let is_kind = |level: TableId| tables.defined(level).is_some_and(|own| own.kind.is_none());
    let above = core::iter::successors(tables.index_of(table), |level| tables.index_of(*level));
    if above.take(MOST_ABOVE).any(is_kind) {
        return None;
    }
    anchors.global(kind)?.value().as_table()
}

/// The fields that a definition of the kind `kind`, a kind or an instance stores, each with what an instance takes of it: the field itself, where a kind lists a definition of the same name.
pub(super) fn stored_in(
    tables: &impl HoldsTables,
    table: TableId,
    kind: Option<TableId>,
) -> Vec<(Value, Value)> {
    let stored = stored_names(tables, table, kind);
    let entries = tables.own_entries(table).into_iter();
    let entries = entries.filter(|(key, _)| stored.contains(key));
    entries
        .filter_map(|(key, value)| {
            if !tables.is_member(table, value, key) {
                return Some((key, value));
            }
            let field = tables.shadowed(table, key)?;
            (!field.is_nil()).then_some((key, field))
        })
        .collect()
}

/// Whether `table` is a kind, or a definition of the kind `kind`, that stores no field, so that a save has nothing to say of it.
pub(super) fn is_the_programs(
    tables: &impl HoldsTables,
    table: TableId,
    kind: Option<TableId>,
) -> bool {
    tables.defined(table).is_some() && stored_names(tables, table, kind).is_empty()
}

/// The versions of the tables beside `table` that say what a save says of it: its metatable, which says what the table is and can be written to where it is, and the fields that a kind keeps beside its definitions.
pub(super) fn versions_beside(
    moment: &Moment<'_>,
    table: TableId,
) -> impl Iterator<Item = Option<TableVersionId>> {
    let metatable = moment.table(table).and_then(Table::metatable);
    let role = moment.role(table);
    let beside = match role {
        Some(Role::Defined(own)) => [metatable, own.displaced, own.restated],
        Some(Role::Changed { changes }) => [metatable, Some(*changes), None],
        Some(Role::Block(_)) | None => [metatable, None, None],
    };
    let beside = beside.into_iter().flatten();
    beside
        .map(|table| moment.version(table))
        .collect::<Vec<_>>()
        .into_iter()
}
