//! The story's definitions: what a `define` and an `override` make of the tables a script writes.
//!
//! The compiler writes a `define` as a table of the fields it states and a call that says whose definition the table is. The call finds the table of the kind, lists the definition there, gives it its role ([`Role`]) and the definition it inherits from, and brings what the two hold together: a field that the definition states in part becomes a block that reads the rest from above, a field that holds another definition with changes becomes a changed copy of that one, and a field that each instance is to have a value of its own for is copied down. `crate::heap`'s module `form` says how such tables read afterwards.
//!
//! The declarations of a program run in the order of its lines, and a definition can be named before its own has run. So while they run, [`Unsettled`] holds the tables that stand for the definitions that were only named, and which tables were made from which others: once a definition changes that others were made from, those are made again when the declaration that changed it ends. After the last declaration nothing is awaited and nothing follows anything, and a definition that a function makes later is made from what then stands.
//!
//! - `inherit` makes blocks, changed definitions and copies of stored fields.
//! - `merge` joins what a second `define` or an `override` states into a definition.
//! - `style` joins the fields of a style, where two spellings can name one property.
//! - `publish` gives what stands after all of it as plain data.

mod aliases;
mod inherit;
mod merge;
mod publish;
mod style;

use alloc::collections::{BTreeMap, VecDeque};
use alloc::vec::Vec;

use super::Story;
use crate::heap::{
    Defined, Digest, Digester, Marker, Notes, Role, StringId, Table, TableId, Trace,
};
use crate::value::Value;

pub use publish::{Define, DefineError, DefineName};

use inherit::Inheritance;

/// How many tables inside each other a definition is followed through. A table nested deeper is taken as it is.
const MOST_NESTED: usize = 64;

/// How many tables the levels above a definition are read through.
const MOST_ABOVE: usize = 64;

/// How many times tables are made again from what they follow when one declaration ends. No story comes near it: it ends two definitions that follow one another round.
const MOST_UPDATES: usize = 100_000;

/// The kinds whose definitions a second `define` of the same name replaces whole.
const WHOLE_KINDS: [&[u8]; 2] = [b"layout", b"component"];

/// The kind whose fields are the properties of a style.
const STYLE: &[u8] = b"style";

/// A definition that names, as the one it inherits from, one of its kind or of a kind beneath it that is not there yet.
#[derive(Clone, Copy, Debug)]
struct Waiting {
    /// The name of the kind.
    kind_name: StringId,
    /// The kind.
    kind: TableId,
    /// The name of the definition it waits for.
    parent: StringId,
    /// The definition that waits.
    child: TableId,
}

/// A record that stands at a field in the place of the table that was stated there, because the field above holds a definition.
#[derive(Clone, Copy, Debug)]
struct HeldChange {
    /// What was stated.
    stated: TableId,
    /// What the field above held.
    held: TableId,
    /// The table that has the field.
    holder: TableId,
    /// The field's key.
    field: Value,
}

/// A field inside a table: the table, and the keys that lead to it from there.
#[derive(Clone, Debug)]
struct FieldPlace {
    root: TableId,
    path: Vec<Value>,
}

/// How a table that was made from others is made again.
#[derive(Clone, Debug)]
enum Update {
    /// A block that reads from a definition takes what is stored there again.
    Block { block: TableId, merges_given: bool },
    /// A changed definition is made again from the definition and the changes.
    Changed(Changed),
    /// The fields that `new` was given join what the instance inherits.
    Given { instance: TableId, keys: Vec<Value> },
}

/// A changed definition: the record that is one, and what it is made of.
#[derive(Clone, Copy, Debug)]
struct Changed {
    /// The table that is the changed definition.
    record: TableId,
    /// The definition it changes.
    definition: TableId,
    /// What the field above held, which is the definition or a changed one itself.
    held: TableId,
    /// The changes that were stated.
    own: TableId,
    /// Whether the changes of `held` come before the stated ones.
    inherits: bool,
    merges_given: bool,
}

/// What the declarations that are running have left to settle.
#[derive(Clone, Debug, Default)]
struct Unsettled {
    /// Whether declarations are running.
    is_declaring: bool,
    /// The tables that stand for definitions that were named and are not defined yet, by their kind and name.
    awaited: Vec<((StringId, StringId), TableId)>,
    /// The tables that were made from each table.
    followers: BTreeMap<TableId, Vec<TableId>>,
    /// How each of those is made again.
    updates: BTreeMap<TableId, Update>,
    /// The followed tables that were written since they were last settled.
    written: VecDeque<TableId>,
    /// What each record that stands in the place of a stated table stands for.
    changes: BTreeMap<TableId, HeldChange>,
    /// Where each record was made that stands inside another.
    made: BTreeMap<TableId, FieldPlace>,
    /// What each `override` that ran stated, by the script and the line it stands at, for one that runs again.
    amended: BTreeMap<(Vec<u8>, i64), TableId>,
}

impl Trace for Unsettled {
    fn trace(&self, marker: &mut Marker<'_>) {
        for ((kind, name), table) in &self.awaited {
            marker.string(*kind);
            marker.string(*name);
            marker.table(*table);
        }
        for (table, followers) in &self.followers {
            marker.table(*table);
            for follower in followers {
                marker.table(*follower);
            }
        }
        for update in self.updates.values() {
            match update {
                Update::Block { block, .. } => marker.table(*block),
                Update::Changed(changed) => {
                    for table in [
                        changed.record,
                        changed.definition,
                        changed.held,
                        changed.own,
                    ] {
                        marker.table(table);
                    }
                }
                Update::Given { instance, keys } => {
                    marker.table(*instance);
                    keys.trace(marker);
                }
            }
        }
        for table in &self.written {
            marker.table(*table);
        }
        for (record, change) in &self.changes {
            for table in [*record, change.stated, change.held, change.holder] {
                marker.table(table);
            }
            marker.value(change.field);
        }
        for (record, place) in &self.made {
            marker.table(*record);
            marker.table(place.root);
            place.path.trace(marker);
        }
        for table in self.amended.values() {
            marker.table(*table);
        }
    }
}

/// The definitions that wait for one of their kind or of a kind beneath it. The only part of a story's [`Definitions`] that says anything once no declaration and no call runs, so a snapshot holds it.
#[derive(Clone, Debug, Default)]
pub(super) struct WaitingDefinitions(Vec<Waiting>);

impl WaitingDefinitions {
    /// How many bytes it holds.
    pub(super) fn bytes(&self) -> usize {
        size_of_val(&*self.0)
    }

    /// Those of them, and then those of `other` whose own table `is_new` holds for and whose kind, by its name, `stands` does.
    pub(super) fn beside(
        self,
        other: &Self,
        is_new: impl Fn(TableId) -> bool,
        stands: impl Fn(StringId, TableId) -> bool,
    ) -> Self {
        let mut waiting = self.0;
        let others = other.0.iter();
        let others = others
            .filter(|waiting| is_new(waiting.child) && stands(waiting.kind_name, waiting.kind));
        waiting.extend(others.copied());
        Self(waiting)
    }
}

impl Digest for WaitingDefinitions {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        to.list(self.0.iter(), |to, waiting| {
            let Waiting {
                kind_name,
                kind,
                parent,
                child,
            } = *waiting;
            to.string(kind_name);
            to.table(kind);
            to.string(parent);
            to.table(child);
        });
    }
}

impl Trace for WaitingDefinitions {
    fn trace(&self, marker: &mut Marker<'_>) {
        for waiting in &self.0 {
            marker.string(waiting.kind_name);
            marker.string(waiting.parent);
            marker.table(waiting.kind);
            marker.table(waiting.child);
        }
    }
}

/// What a story holds of its definitions beside their tables.
///
/// What is noted of a table is in the table's version, so a story that goes back goes back in it too. What is left to settle is empty once the declarations ran, how deep tables are followed and whether one is made again belong to one call, and the mark of a cleared property is one table for as long as the story lasts.
#[derive(Clone, Debug, Default)]
pub(super) struct Definitions {
    unsettled: Unsettled,
    waiting: WaitingDefinitions,
    /// The table that stands in the table of an `override` for a property that the block clears.
    cleared: Option<TableId>,
    /// How many tables inside each other are being followed.
    nested: usize,
    /// Whether what is written now is written by a table that is made again, which settles itself.
    is_settling: bool,
}

impl Definitions {
    /// The definitions that wait for another.
    pub(super) const fn waiting(&self) -> &WaitingDefinitions {
        &self.waiting
    }

    /// The table that stands for a property that an `override` clears, where the story has made it.
    pub(super) const fn cleared(&self) -> Option<TableId> {
        self.cleared
    }

    /// Has `waiting` wait, and no other.
    pub(super) fn wait_again(&mut self, waiting: WaitingDefinitions) {
        self.waiting = waiting;
    }
}

impl Trace for Definitions {
    fn trace(&self, marker: &mut Marker<'_>) {
        self.unsettled.trace(marker);
        self.waiting.trace(marker);
        if let Some(cleared) = self.cleared {
            marker.table(cleared);
        }
    }
}

/// How an `override` joins what it states to a definition.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Amending {
    /// The fields it states join those of the definition.
    Merges,
    /// The fields it states are all the definition has.
    Replaces,
}

/// Whether the table of an `override` marks properties that the block clears.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Clearing {
    /// It marks none.
    Nothing,
    /// It may hold the mark of a cleared property under any key.
    Marked,
}

/// Which definition a table is, or amends.
#[derive(Clone, Copy, Debug)]
pub struct DefinitionName {
    /// Its name.
    pub name: Value,
    /// The name of its kind, or the empty string or nil for a kind.
    pub kind: Value,
}

/// The table that a `define` writes to, and what it took the place of.
struct Taken {
    /// The definition's table.
    definition: TableId,
    /// A copy of what the definition was before, where it was defined already.
    replaced: Option<TableId>,
    /// Whether the table stood for the definition while it was only named.
    awaited: bool,
}

impl Story {
    /// The table that `Cleared` pushes: a property of an `override` holds it where the block clears the property.
    pub(super) fn cleared_mark(&mut self) -> Value {
        let mark = self.definitions.cleared;
        let mark = mark.unwrap_or_else(|| self.heap.new_table(Table::new()));
        self.definitions.cleared = Some(mark);
        Value::Table(mark)
    }

    /// Begins the program's declarations: every definition is awaited from now on.
    pub(super) fn begin_definitions(&mut self) {
        self.definitions = Definitions {
            cleared: self.definitions.cleared,
            ..Definitions::default()
        };
        self.definitions.unsettled.is_declaring = true;
    }

    /// Ends the program's declarations. A definition that was named and never defined is left a table of its two names.
    pub(super) fn end_definitions(&mut self) {
        let awaited = core::mem::take(&mut self.definitions.unsettled.awaited);
        for (_, table) in awaited {
            self.set_role(table, None);
            self.wrote(table);
        }
        self.definitions.unsettled.is_declaring = false;
        self.settle_definitions();
        self.definitions.unsettled = Unsettled::default();
    }

    /// Makes each table again that was made from one that was written since the last time.
    pub(super) fn settle_definitions(&mut self) {
        let mut updates: usize = 0;
        while let Some(written) = self.definitions.unsettled.written.pop_front() {
            let followers = self.definitions.unsettled.followers.get(&written);
            for follower in followers.cloned().unwrap_or_default() {
                updates = updates.saturating_add(1);
                if updates > MOST_UPDATES {
                    self.definitions.unsettled.written.clear();
                    return;
                }
                let update = self.definitions.unsettled.updates.get(&follower);
                if let Some(update) = update.cloned() {
                    self.update(update);
                }
            }
        }
    }

    /// Makes one table again.
    fn update(&mut self, update: Update) {
        let around = core::mem::replace(&mut self.definitions.is_settling, true);
        match update {
            Update::Block {
                block,
                merges_given,
            } => {
                self.inherit_held(block, &mut Inheritance::merging(merges_given));
            }
            Update::Changed(changed) => {
                self.make_changed(changed, &mut Inheritance::merging(changed.merges_given));
            }
            Update::Given { instance, keys } => {
                let stored = self.inherits_stored(instance);
                self.inherit_blocks(instance, &mut Inheritance::default(), &stored, &keys);
            }
        }
        self.definitions.is_settling = around;
    }

    /// Notes that `follower` was made from `table`, and is made again as `update` says once that is written. A table that is made while no declaration runs follows nothing.
    fn follow(&mut self, table: TableId, follower: TableId, update: &Update) {
        let unsettled = &mut self.definitions.unsettled;
        if !unsettled.is_declaring {
            return;
        }
        let followers = unsettled.followers.entry(table).or_default();
        if !followers.contains(&follower) {
            followers.push(follower);
        }
        unsettled.updates.insert(follower, update.clone());
    }

    /// Notes that `table` was written, for the tables that were made from it.
    fn wrote(&mut self, table: TableId) {
        let unsettled = &mut self.definitions.unsettled;
        if unsettled.followers.contains_key(&table) && !unsettled.written.contains(&table) {
            unsettled.written.push_back(table);
        }
    }

    /// Notes that a table is written by the definition that is being made. What a table that is made again writes is noted once it is done.
    fn writes(&mut self, table: TableId) {
        if !self.definitions.is_settling {
            self.wrote(table);
        }
    }

    /// Does `work` one table deeper, or gives `otherwise` where tables are nested too deep already.
    fn deeper<T>(&mut self, otherwise: T, work: impl FnOnce(&mut Self) -> T) -> T {
        if self.definitions.nested >= MOST_NESTED {
            return otherwise;
        }
        self.definitions.nested = self.definitions.nested.saturating_add(1);
        let done = work(self);
        self.definitions.nested = self.definitions.nested.saturating_sub(1);
        done
    }

    /// What `record` stands for, where it stands at the field `key` of `holder` in the place of a stated table.
    fn change_at(&self, holder: TableId, key: Value, record: Value) -> Option<HeldChange> {
        let Value::Table(record) = record else {
            return None;
        };
        let change = self.definitions.unsettled.changes.get(&record).copied();
        change.filter(|change| change.holder == holder && change.field == key)
    }

    /// Puts `value` under `key` of `table`, where nil is held as a nil of the table's own.
    fn hold(&mut self, table: TableId, key: Value, value: Value) {
        if let Ok(mut held) = self.heap.table_mut(table) {
            held.hold(key, value);
        }
    }

    /// Takes `key` out of `table`.
    fn take_out(&mut self, table: TableId, key: Value) {
        if let Ok(mut held) = self.heap.table_mut(table) {
            held.remove(key);
        }
    }

    /// Makes `fields` everything `table` holds.
    fn refill(&mut self, table: TableId, fields: &[(Value, Value)]) {
        if let Ok(mut held) = self.heap.table_mut(table) {
            held.clear();
            for (key, value) in fields {
                held.hold(*key, *value);
            }
        }
    }

    /// A new table of `fields`.
    fn table_with(&mut self, fields: &[(Value, Value)]) -> TableId {
        let table = self.heap.new_table(Table::new());
        self.refill(table, fields);
        table
    }

    /// Gives `table` the metatable `metatable`, or none.
    fn set_role(&mut self, table: TableId, metatable: Option<TableId>) {
        if let Ok(mut held) = self.heap.table_mut(table) {
            held.set_metatable(metatable);
        }
    }

    /// The tables that `table` inherits from in turn, itself first.
    fn above(&self, table: TableId) -> Vec<TableId> {
        let mut levels = Vec::from([table]);
        while levels.len() < MOST_ABOVE
            && let Some(above) = levels.last().and_then(|level| self.heap.index_of(*level))
        {
            levels.push(above);
        }
        levels
    }

    /// Whether the way up from `table` comes to `target`.
    fn leads_to(&self, table: TableId, target: TableId) -> bool {
        let mut seen = Vec::new();
        let mut level = Some(table);
        while let Some(reached) = level {
            if reached == target {
                return true;
            }
            if seen.contains(&reached) {
                return false;
            }
            seen.push(reached);
            level = self.heap.index_of(reached);
        }
        false
    }

    /// The string of `bytes` as a key.
    fn key(&mut self, bytes: &[u8]) -> Value {
        Value::String(self.heap.intern(bytes))
    }

    /// Whether `value` is the string `bytes`.
    fn reads(&self, value: Value, bytes: &[u8]) -> bool {
        matches!(value, Value::String(string) if self.heap.string(string) == Some(bytes))
    }

    /// The name that `value` is, or `None` for nil and the empty string.
    fn name_in(&self, value: Value) -> Option<StringId> {
        let Value::String(name) = value else {
            return None;
        };
        let bytes = self.heap.string(name)?;
        (!bytes.is_empty()).then_some(name)
    }

    /// The table that the variable `name` holds.
    fn table_named(&self, name: StringId) -> Option<TableId> {
        let name = self.heap.string(name)?;
        self.variable_named(name).as_table()
    }

    /// Notes that the script looked for the kind that the variable `name` holds, or for a definition of it.
    fn note_kind(&mut self, name: StringId) {
        let bytes: Vec<u8> = self.heap.string(name).unwrap_or_default().into();
        self.note_variable(&bytes);
        if let Some(kind) = self.table_named(name) {
            self.note_inheritance(kind);
        }
    }

    /// The kind that the variable `name` holds.
    fn kind_named(&self, name: StringId) -> Option<TableId> {
        let kind = self.table_named(name)?;
        self.heap.defined(kind).map(|_| kind)
    }

    /// The kind that the global `name` holds, whatever local of that name the story has where it stands.
    pub(super) fn global_kind(&self, name: StringId) -> Option<TableId> {
        let slot = self.globals.slot_of(name)?;
        let held = self.globals.get(slot, &self.heap)?;
        let kind = self.plain(held).as_table()?;
        self.heap.defined(kind).map(|_| kind)
    }

    /// The table that the variable `name` holds, which is made a kind that no `define` wrote yet where it holds none.
    fn kind_for(&mut self, name: StringId) -> TableId {
        if let Some(held) = self.table_named(name) {
            return held;
        }
        let kind = self.heap.new_table(Table::new());
        let role = self.heap.role_table(
            Role::Defined(Defined {
                name,
                kind: None,
                undeclared: true,
                displaced: None,
                restated: None,
            }),
            None,
        );
        self.set_role(kind, Some(role));
        if let Some(slot) = self.globals.slot_for(name) {
            self.assign_global(slot, Value::Table(kind));
        }
        kind
    }

    /// The definition named `name` of the kind that the variable `kind` holds.
    fn defined_as(&self, kind: StringId, name: StringId) -> Option<TableId> {
        let kind = self.kind_named(kind)?;
        let key = Value::String(name);
        match self.heap.held(kind, key) {
            Some(Value::Table(member)) if self.heap.is_member(kind, Value::Table(member), key) => {
                Some(member)
            }
            _ => None,
        }
    }

    /// The definition that `name` names, for a field that holds it. One that is not defined yet is a table that names it, which the definition takes for its own once its `define` runs.
    pub(crate) fn definition_named(&mut self, name: DefinitionName) -> TableId {
        let empty = self.heap.intern(b"");
        let kind = self.name_in(name.kind).unwrap_or(empty);
        let name = self.name_in(name.name).unwrap_or(empty);
        self.note_kind(if kind == empty { name } else { kind });
        if let Some(defined) = self.defined_as(kind, name) {
            return defined;
        }
        let awaited = self.definitions.unsettled.awaited.iter();
        let mut awaited = awaited.filter(|(held, _)| *held == (kind, name));
        if let Some((_, table)) = awaited.next() {
            return *table;
        }
        let [kind_field, name_field] = [&b"$type"[..], b"$name"].map(|field| self.key(field));
        let named = self.table_with(&[
            (kind_field, Value::String(kind)),
            (name_field, Value::String(name)),
        ]);
        if self.definitions.unsettled.is_declaring {
            let role = self.role_of(name, Some(kind), None);
            self.set_role(named, Some(role));
            let awaited = &mut self.definitions.unsettled.awaited;
            awaited.push(((kind, name), named));
        }
        named
    }

    /// A metatable that makes a table the definition `name` of the kind named `kind`, or the kind `name`.
    fn role_of(
        &mut self,
        name: StringId,
        kind: Option<StringId>,
        index: Option<TableId>,
    ) -> TableId {
        let role = Role::Defined(Defined {
            name,
            kind,
            undeclared: false,
            displaced: None,
            restated: None,
        });
        self.heap.role_table(role, index)
    }

    /// The table that the definition `name` of `kind` is written to, holding what `table` holds: the one it is already, the one that stood for it while it was only named, or `table` itself.
    fn take_definition(
        &mut self,
        kind: TableId,
        kind_name: StringId,
        name: StringId,
        table: TableId,
    ) -> Taken {
        let key = Value::String(name);
        let held = self.heap.held(kind, key).unwrap_or(Value::Nil);
        let defined = held.as_table().filter(|defined| {
            *defined != table
                && self.heap.is_member(kind, held, key)
                && self.heap.is_declared_under(kind, held, key)
        });
        let awaited = &mut self.definitions.unsettled.awaited;
        let taken = defined.or_else(|| {
            let place = awaited
                .iter()
                .position(|(held, _)| *held == (kind_name, name))?;
            Some(awaited.remove(place).1)
        });
        let Some(definition) = taken else {
            return Taken {
                definition: table,
                replaced: None,
                awaited: false,
            };
        };
        let replaced = defined.map(|defined| self.set_aside(kind, defined));
        self.writes(definition);
        let fields = self.heap.own_entries(table);
        self.refill(definition, &fields);
        Taken {
            definition,
            replaced,
            awaited: defined.is_none(),
        }
    }

    /// Moves what the definition `defined` of `kind` is to a new table, with everything that leads to it, so that the definition can be written anew.
    fn set_aside(&mut self, kind: TableId, defined: TableId) -> TableId {
        let fields = self.heap.own_entries(defined);
        let aside = self.table_with(&fields);
        let metatable = self.heap.table(defined).and_then(Table::metatable);
        self.set_role(aside, metatable);
        self.move_links(kind, defined, aside);
        for (key, value) in fields {
            let stated = self.stated_in(defined, key, value);
            self.hold(aside, key, stated);
        }
        self.inherit_all(aside);
        aside
    }

    /// Makes `to` stand for `from` wherever a definition of `kind` leads to it, waits for another or was given copies.
    fn move_links(&mut self, kind: TableId, from: TableId, to: TableId) {
        let notes = self.heap.table(from).and_then(Table::notes);
        let children = notes.map(|notes| notes.children.clone());
        let copies = notes.and_then(|notes| notes.copies.clone());
        for child in children.iter().flatten() {
            self.lead(*child, to);
        }
        let moved = children.unwrap_or_default();
        self.heap.note(from, |notes| {
            notes.children.clear();
            notes.copies = None;
        });
        self.heap.note(to, |notes| {
            notes.children = moved;
            notes.copies = copies;
        });
        let rename = |child: &mut TableId| {
            if *child == from {
                *child = to;
            }
        };
        if let Some(parent) = self.heap.index_of(to) {
            self.heap
                .note(parent, |notes| notes.children.iter_mut().for_each(rename));
        }
        self.heap.note(kind, |notes| {
            let waiting = notes.waiting.iter_mut();
            waiting.for_each(|(_, child)| rename(child));
        });
        let waiting = self.definitions.waiting.0.iter_mut();
        waiting.for_each(|waiting| rename(&mut waiting.child));
    }

    /// Makes the metatable of `child` lead to `parent`.
    fn lead(&mut self, child: TableId, parent: TableId) {
        let index = self.key(b"__index");
        if let Some(metatable) = self.heap.table(child).and_then(Table::metatable) {
            self.hold(metatable, index, Value::Table(parent));
        }
    }

    /// Makes `child` inherit from `parent`, unless that inherits from it. The answer is whether it does now.
    fn link(&mut self, child: TableId, parent: TableId) -> bool {
        if self.leads_to(parent, child) {
            return false;
        }
        self.writes(child);
        self.lead(child, parent);
        self.heap.note(parent, |notes| notes.children.push(child));
        true
    }

    /// `define name { … }`, or `define kind.name { … }`: makes `table` the kind, or the definition of the kind, and gives the table it then is. `parent` names a definition of the same kind that it inherits from.
    pub(crate) fn define(
        &mut self,
        table: TableId,
        name: DefinitionName,
        parent: Value,
    ) -> TableId {
        let Some(kind_name) = self.name_in(name.kind) else {
            return self.define_kind(table, name.name);
        };
        let kind = self.kind_for(kind_name);
        let empty = self.heap.intern(b"");
        let name = self.name_in(name.name).unwrap_or(empty);
        let key = Value::String(name);
        let taken = self.take_definition(kind, kind_name, name, table);
        let definition = taken.definition;
        self.writes(definition);
        let role = self.role_of(name, Some(kind_name), Some(kind));
        self.set_role(definition, Some(role));
        let held = self.heap.held(kind, key);
        let replaced = taken.replaced.map(Value::Table).or(held);
        let replaced = replaced.filter(|replaced| *replaced != Value::Table(definition));
        let replaced = replaced.filter(|replaced| self.heap.is_member(kind, *replaced, key));
        if let Some(Value::Table(replaced)) = replaced {
            self.fill(definition, replaced, None);
        }
        if let Some(parent) = self.name_in(parent) {
            let named = Value::String(parent);
            let above = if parent == name {
                replaced
            } else {
                self.heap.held(kind, named)
            };
            let above = above.filter(|above| self.heap.is_member(kind, *above, named));
            match above {
                Some(Value::Table(above)) if above != definition => {
                    self.link(definition, above);
                }
                _ => self
                    .heap
                    .note(kind, |notes| notes.waiting.push((parent, definition))),
            }
        }
        self.copy_stored_down(definition);
        self.list_member(kind, key, definition, taken.awaited);
        self.link_waiting(kind, name, definition);
        self.link_waiting_in_kinds();
        self.settle_written(table);
        definition
    }

    /// `define name { … }`: makes `table` the kind `name`. Where the variable holds that kind already, what the table states joins it.
    fn define_kind(&mut self, table: TableId, name: Value) -> TableId {
        let named = self.name_in(name);
        let empty = self.heap.intern(b"");
        self.writes(table);
        let role = self.role_of(named.unwrap_or(empty), None, None);
        self.set_role(table, Some(role));
        let joined = named.and_then(|name| self.join_kind(name, table));
        self.settle_written(table);
        joined.unwrap_or(table)
    }

    /// `define kind.name as parent { … }` where the kind can have others beneath it: makes `table` the definition of the kind, lists it there and in every kind above, and gives the table it then is. The definition it inherits from may be one of a kind beneath.
    pub(crate) fn define_in_kinds(
        &mut self,
        table: TableId,
        name: DefinitionName,
        parent: Value,
    ) -> TableId {
        let empty = self.heap.intern(b"");
        let kind_name = self.name_in(name.kind).unwrap_or(empty);
        let name = self.name_in(name.name).unwrap_or(empty);
        let key = Value::String(name);
        let kind = self.kind_for(kind_name);
        let taken = self.take_definition(kind, kind_name, name, table);
        let definition = taken.definition;
        self.writes(definition);
        let role = self.role_of(name, Some(kind_name), Some(kind));
        self.set_role(definition, Some(role));
        if let Some(parent) = self.name_in(parent) {
            if let Some(above) = self.parent_in_kinds(kind, parent, definition) {
                self.link(definition, above);
            } else {
                self.definitions.waiting.0.push(Waiting {
                    kind_name,
                    kind,
                    parent,
                    child: definition,
                });
            }
        }
        let held = self.heap.held(kind, key);
        let replaced = taken.replaced.map(Value::Table).or(held);
        let is_whole = WHOLE_KINDS
            .iter()
            .any(|whole| self.reads(Value::String(kind_name), whole));
        if let Some(Value::Table(replaced)) = replaced
            && !is_whole
            && replaced != definition
            && self.heap.is_member(kind, Value::Table(replaced), key)
        {
            self.fill(definition, replaced, None);
        }
        self.copy_stored_down(definition);
        for level in self.above(kind) {
            self.list_member(level, key, definition, taken.awaited);
        }
        self.link_waiting(kind, name, definition);
        self.link_waiting_in_kinds();
        self.settle_written(table);
        definition
    }

    /// The definition named `parent` that `child` inherits from: one of `kind`, or the nearest of a kind that `kind` holds the table of. A definition whose own name it is looks for it beneath its kind.
    fn parent_in_kinds(&self, kind: TableId, parent: StringId, child: TableId) -> Option<TableId> {
        let key = Value::String(parent);
        let is_own = self
            .heap
            .defined(child)
            .is_some_and(|own| own.name == parent);
        let mut kinds = Vec::from([kind]);
        let mut next: usize = 0;
        while let Some(table) = kinds.get(next).copied() {
            next = next.saturating_add(1);
            if !(is_own && table == kind)
                && let Some(Value::Table(member)) = self.heap.held(table, key)
                && member != child
                && self.heap.is_member(table, Value::Table(member), key)
            {
                return Some(member);
            }
            for (key, entry) in self.heap.own_entries(table) {
                if self.reads(key, STYLE)
                    || !self.heap.is_defined(entry)
                    || self.heap.holds_definition(table, entry, key)
                {
                    continue;
                }
                let Value::String(name) = key else {
                    continue;
                };
                if let Some(beneath) = self.kind_named(name)
                    && !kinds.contains(&beneath)
                {
                    kinds.push(beneath);
                }
            }
        }
        None
    }

    /// Links the definitions of `kind` that wait for the one named `name`, which `definition` is.
    fn link_waiting(&mut self, kind: TableId, name: StringId, definition: TableId) {
        let notes = self.heap.table(kind).and_then(Table::notes);
        let waiting = notes.map_or(&[][..], |notes| &notes.waiting[..]);
        let children: Vec<TableId> = waiting
            .iter()
            .filter_map(|(parent, child)| (*parent == name).then_some(*child))
            .collect();
        if children.is_empty() {
            return;
        }
        self.heap.note(kind, |notes| {
            notes.waiting.retain(|(parent, _)| *parent != name);
        });
        for child in children {
            if self.link(child, definition) {
                self.copy_stored_down(child);
            }
        }
    }

    /// Links the definitions that wait for one of their kind or of a kind beneath it, where it is there now. One whose kind the script replaced waits no longer.
    fn link_waiting_in_kinds(&mut self) {
        let waiting = core::mem::take(&mut self.definitions.waiting);
        let mut still = Vec::new();
        for each in waiting.0 {
            if self.kind_named(each.kind_name) != Some(each.kind) {
                continue;
            }
            match self.parent_in_kinds(each.kind, each.parent, each.child) {
                None => still.push(each),
                Some(parent) => {
                    if self.link(each.child, parent) {
                        self.copy_stored_down(each.child);
                    }
                }
            }
        }
        self.definitions.waiting = WaitingDefinitions(still);
    }

    /// Lists `member` under `key` of `kind`. A field that stood there is kept beside it.
    fn list_member(&mut self, kind: TableId, key: Value, member: TableId, awaited: bool) {
        let held = self.heap.held(kind, key);
        let has_metatable = self.heap.table(kind).and_then(Table::metatable).is_some();
        if let Some(held) = held
            && has_metatable
            && (!self.heap.is_member(kind, held, key) || (awaited && held == Value::Table(member)))
        {
            self.set_displaced(kind, key, held);
        }
        self.writes(kind);
        self.hold(kind, key, Value::Table(member));
    }

    /// Changes the notes of the role of `table`.
    fn change_defined(&mut self, table: TableId, change: impl FnOnce(&mut Defined)) {
        self.writes(table);
        let metatable = self.heap.table(table).and_then(Table::metatable);
        if let Some(metatable) = metatable {
            self.heap.note(metatable, |notes: &mut Notes| {
                if let Some(Role::Defined(defined)) = &mut notes.role {
                    change(defined);
                }
            });
        }
    }

    /// Keeps `value` as the field that stood under `key` of `kind` before a definition of that name came.
    fn set_displaced(&mut self, kind: TableId, key: Value, value: Value) {
        let fields = self.heap.defined(kind).and_then(|own| own.displaced);
        let mut fields = fields.map_or_else(Vec::new, |fields| self.heap.own_entries(fields));
        crate::heap::put_in(&mut fields, key, value);
        let fields = self.table_with(&fields);
        self.change_defined(kind, |own| own.displaced = Some(fields));
    }

    /// Keeps `value` as the field that was given under `key` of `kind` after a definition of that name came.
    fn set_restated(&mut self, kind: TableId, key: Value, value: Value) {
        let fields = self.heap.defined(kind).and_then(|own| own.restated);
        let mut fields = fields.map_or_else(Vec::new, |fields| self.heap.own_entries(fields));
        crate::heap::put_in(&mut fields, key, value);
        let fields = self.table_with(&fields);
        self.change_defined(kind, |own| own.restated = Some(fields));
    }

    /// Whether `table` lists a definition under `key`.
    fn lists(&self, table: TableId, key: Value) -> bool {
        let held = self.heap.held(table, key);
        held.is_some_and(|held| self.heap.is_member(table, held, key))
    }

    /// Gives `table` the field `key`: beside the definition that it lists there, or as its entry, where nil takes the entry out.
    fn set_field(&mut self, table: TableId, key: Value, value: Value) {
        if self.lists(table, key) {
            if self.heap.displaced(table, key).is_some() {
                self.set_displaced(table, key, value);
            } else {
                self.set_restated(table, key, value);
            }
            return;
        }
        self.writes(table);
        if value.is_nil() {
            self.take_out(table, key);
        } else {
            self.hold(table, key, value);
        }
    }

    /// `override name { … }`, or `override kind.name { … }`: joins what `table` states to the kind or the definition, or puts it in its place. A name that nothing is defined under is left alone, except that an override of a style makes the style. `literals` is the table as the script writes it, for the properties of a style whose value the script works out. `clears` says whether the table marks properties that it clears.
    pub(crate) fn amend(
        &mut self,
        table: TableId,
        name: DefinitionName,
        amending: Amending,
        literals: Option<TableId>,
        clears: Clearing,
    ) {
        let cleared = (clears == Clearing::Marked).then(|| self.take_cleared(table));
        let named = self.name_in(name.name);
        let kind = self.name_in(name.kind);
        self.writes(table);
        let target = match (kind, named) {
            (Some(kind), Some(name)) => self.defined_as(kind, name),
            (None, Some(name)) => self.kind_beside(name, table),
            (_, None) => None,
        };
        if let (Some(cleared), Some(target)) = (cleared, target) {
            self.clear_fields(target, table, cleared);
        }
        if let Some(earlier) = self.amended_before(table) {
            self.keep_written_tables(target, table, earlier, amending);
        }
        match (kind, target) {
            (None, Some(kind)) => {
                self.keep_field_lists(table, kind);
                if self.reads(name.name, STYLE) {
                    self.join_style_kind(kind, table, literals);
                } else if let Some(name) = named {
                    self.join_kind(name, table);
                }
                self.settle_written(kind);
            }
            (None, None) => {}
            (Some(kind), target) if self.reads(Value::String(kind), STYLE) => {
                let joined = match amending {
                    Amending::Merges => self.joined_style(target, table, literals),
                    Amending::Replaces => table,
                };
                if let Some(target) = target {
                    self.rewrite(target, joined);
                } else if !self.heap.own_entries(table).is_empty() {
                    self.define_in_kinds(joined, name, Value::Nil);
                }
            }
            (Some(_), Some(target)) => match amending {
                Amending::Merges => self.join_definition(target, table),
                Amending::Replaces => self.rewrite(target, table),
            },
            (Some(_), None) => {}
        }
        self.settle_written(table);
    }

    /// What the override that the running declaration is stated the last time it ran, and notes what `table` states now.
    fn amended_before(&mut self, table: TableId) -> Option<TableId> {
        let at = self.declaration_address()?;
        let location = self.program.location_of(at)?;
        let place = (location.script.to_vec(), location.start_line);
        let fields = self.heap.own_entries(table);
        let stated = self.table_with(&fields);
        self.definitions.unsettled.amended.insert(place, stated)
    }

    /// Makes the instance of `definition` that `new` gives, which reads what it does not hold from there and holds a copy of each stored field. The `init` that is to be called for it is the nearest one above.
    pub(crate) fn instance_of(&mut self, definition: TableId) -> (TableId, Option<Value>) {
        let index = self.key(b"__index");
        let metatable = self.table_with(&[(index, Value::Table(definition))]);
        let instance = self.heap.new_table(Table::new());
        self.set_role(instance, Some(metatable));
        let levels = self.above(definition);
        self.copy_stored(&levels, instance);
        let init = self.key(b"init");
        let inits = levels
            .iter()
            .filter_map(|level| self.heap.inherited_entry(*level, init));
        let init = inits.into_iter().find(|init| !init.is_nil());
        (instance, init)
    }

    /// Gives `instance` the fields of `given`, the table that `new` was given for a definition with no `init`. A kind, a definition, and a table that inherits from one, give none.
    pub(crate) fn give_fields(&mut self, instance: TableId, given: TableId) {
        let levels = self.above(given);
        if levels
            .iter()
            .any(|level| self.heap.defined(*level).is_some())
        {
            return;
        }
        let mut keys = Vec::new();
        for (key, value) in self.heap.block_fields(given) {
            if value.is_nil() || self.is_field_list(key) {
                continue;
            }
            self.hold(instance, key, value);
            keys.push(key);
        }
        let update = Update::Given {
            instance,
            keys: keys.clone(),
        };
        for level in self.above(instance).into_iter().skip(1) {
            self.follow(level, instance, &update);
        }
        self.update(update);
    }

    /// Puts the parts of `table` that were written as parts of a definition in their place: from now on they are tables like any other.
    pub(crate) fn settle_written(&mut self, table: TableId) {
        let is_written = |story: &Self, table: TableId| {
            let notes = story.heap.table(table).and_then(Table::notes);
            notes.is_some_and(|notes| notes.written)
        };
        if is_written(self, table) {
            self.heap.note(table, |notes| notes.written = false);
        }
        for (_, entry) in self.heap.own_entries(table) {
            if let Value::Table(entry) = entry
                && is_written(self, entry)
            {
                self.deeper((), |story| story.settle_written(entry));
            }
        }
    }

    /// Notes that `table` was written as a part of a definition. A list is a value like any other.
    pub(super) fn mark_written(&mut self, table: TableId) {
        if self.heap.is_list(table) {
            self.settle_written(table);
        } else {
            self.heap.note(table, |notes| notes.written = true);
        }
    }

    /// Whether `value` is a table that was written as a part of a definition and is not in its place yet.
    fn is_written(&self, value: Value) -> bool {
        let Value::Table(table) = value else {
            return false;
        };
        let notes = self.heap.table(table).and_then(Table::notes);
        notes.is_some_and(|notes| notes.written)
    }

    /// Brings `value`, which was just stored under `key` of `table`, together with what the table inherits there, where it was written as a part of a definition.
    pub(super) fn inherit_stored(&mut self, table: TableId, key: Value, value: Value) {
        let Value::Table(written) = value else {
            return;
        };
        if !self.is_written(value) {
            return;
        }
        if self.heap.inherited_from(table).is_some() {
            let stored = self.inherits_stored(table);
            self.inherit_blocks(table, &mut Inheritance::default(), &stored, &[key]);
        }
        self.settle_written(written);
    }

    /// The definitions that a loop over `kind` goes through, each with its name: those that the kind at the top of the way up from `kind` lists and that inherit from it, in the order they were defined.
    pub(crate) fn instances_of(&self, kind: TableId) -> Vec<(Value, Value)> {
        let home = self.above(kind).last().copied().unwrap_or(kind);
        let entries = self.heap.own_entries(home).into_iter();
        entries
            .filter(|(key, member)| {
                let Value::Table(table) = *member else {
                    return false;
                };
                self.heap.is_declared_under(home, *member, *key)
                    && table != kind
                    && (home == kind || self.leads_to(table, kind))
            })
            .collect()
    }

    /// The kind or the definition that the kind at the top of the way up from `kind` lists under `name`, or `None` where it lists none there.
    pub(crate) fn instance_named(&self, kind: TableId, name: Value) -> Option<Value> {
        let home = self.above(kind).last().copied().unwrap_or(kind);
        let held = self.heap.table(home)?.get(name);
        self.heap.is_defined(held).then_some(held)
    }

    /// Every field that `table` holds or inherits and that is no function, each once and as the nearest table that has it holds it.
    pub(crate) fn properties_of(&self, table: TableId) -> Vec<(Value, Value)> {
        let mut fields: Vec<(Value, Value)> = Vec::new();
        let mut hidden: Vec<Value> = Vec::new();
        let mut level = Some(table);
        for _ in 0..MOST_ABOVE {
            let Some(reached) = level else {
                break;
            };
            for (key, held) in self.heap.own_entries(reached) {
                let is_known = hidden.contains(&key) || fields.iter().any(|(own, _)| *own == key);
                if is_known || self.heap.is_hidden(key) {
                    continue;
                }
                let value = if reached == table {
                    Some(held)
                } else {
                    self.heap.inherited_entry(reached, key)
                };
                match value {
                    None => {}
                    Some(value) if self.is_function(value) || value.is_nil() => hidden.push(key),
                    Some(value) => fields.push((key, value)),
                }
            }
            level = self.heap.inherited_from(reached);
        }
        fields
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use spark_corpus::{Code, Packed};

    use super::{Waiting, WaitingDefinitions};
    use crate::fixture::vm;
    use crate::heap::Table;
    use crate::snapshot::SnapshotKind;

    #[test]
    fn which_definitions_wait_for_which_is_part_of_what_a_digest_says() {
        let mut vm = vm(&Packed::of_scene(&[Code::Done]));
        let heap = &mut vm.story.heap;
        let [item, late, other] = [&b"item"[..], b"late", b"other"].map(|name| heap.intern(name));
        let [kind, child] = [(); 2].map(|()| heap.new_table(Table::new()));
        let waits = |kind_name, parent, kind, child| Waiting {
            kind_name,
            kind,
            parent,
            child,
        };
        let waiting = [
            Vec::new(),
            Vec::from([waits(item, late, kind, child)]),
            Vec::from([waits(other, late, kind, child)]),
            Vec::from([waits(item, other, kind, child)]),
            Vec::from([waits(item, late, kind, kind)]),
        ];

        let mut digests: Vec<Option<u64>> = Vec::new();
        for waiting in waiting {
            vm.story.definitions.wait_again(WaitingDefinitions(waiting));
            let snapshot = vm.capture(SnapshotKind::Delta);
            let digest = vm.snapshot_digest(snapshot);
            assert!(!digests.contains(&digest));
            digests.push(digest);
        }
    }
}
