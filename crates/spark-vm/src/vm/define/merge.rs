//! What a second `define` of a name, and an `override`, make of the definition that is there.
//!
//! Both join tables of fields. [`Story::fill`] keeps what the new table states and takes the rest from the earlier one, as a second `define` does, and [`Story::join_entries`] puts what the new table states over what is there. A field that holds a table on both sides is joined inside, except that a list, a table that only names a definition, and a table a script gave a metatable, replaces what is there whole. The field of a kind that a definition's name hides is joined beside the listing, as `crate::heap`'s module `form` describes.

use alloc::vec::Vec;

use super::inherit::Inheritance;
use super::{Amending, Changed};
use crate::heap::{
    BlockPlace, Compared, Defined, HoldsTables, Role, StringId, Table, TableId, found_in,
};
use crate::value::Value;
use crate::vm::Story;

/// The keys under which a definition lists its fields of each sort.
const FIELD_LISTS: [&[u8]; 3] = [b"__storeProps", b"__readProps", b"__writeProps"];

/// The properties that an `override` clears: each key, with the ones cleared inside the table there, or none for the property itself.
#[derive(Debug, Default)]
pub(super) struct Cleared(Vec<(Value, Option<Self>)>);

impl Story {
    /// Whether `value` is a definition with changes.
    fn is_changed_definition(&self, value: Value) -> bool {
        matches!(value, Value::Table(table)
            if !self.heap.is_definition(table) && self.heap.definition_named_by(table).is_some())
    }

    /// A record of the fields of `fields`, with the metatable of `stated`, or else with what `inherited` inherits from.
    fn new_record(&mut self, fields: TableId, stated: TableId, inherited: TableId) -> TableId {
        let mut entries = self.heap.own_entries(fields);
        if self.heap.defined(fields).is_some() {
            entries.retain(|(key, _)| !self.heap.is_hidden(*key));
        }
        let metatable = self.heap.table(stated).and_then(Table::metatable);
        let metatable = metatable.or_else(|| self.inheritance_of(inherited));
        let record = self.table_with(&entries);
        self.set_role(record, metatable);
        record
    }

    /// The metatable that makes another table inherit what `table` inherits: its own, or one that leads where a definition leads, without its name.
    fn inheritance_of(&mut self, table: TableId) -> Option<TableId> {
        if self.heap.defined(table).is_none() {
            return self.heap.table(table)?.metatable();
        }
        let parent = self.heap.index_of(table)?;
        let index = self.key(b"__index");
        Some(self.table_with(&[(index, Value::Table(parent))]))
    }

    /// `merged`, which stands where `held` did: it is as much a stated part of a definition as that was.
    fn kept_in_place(&mut self, merged: TableId, held: TableId) -> TableId {
        if self.is_written(Value::Table(held)) {
            self.mark_written(merged);
        } else {
            self.settle_written(merged);
        }
        merged
    }

    /// The changes that `held` makes of `definition`, as they were stated.
    pub(super) fn changes_held_in(&mut self, held: TableId, definition: TableId) -> TableId {
        let Some((_, changes)) = self.heap.changed(held) else {
            return self.held_changes(Compared {
                record: held,
                source: definition,
                changes: None,
            });
        };
        let mut fields = Vec::new();
        for (key, _) in self.heap.own_entries(changes) {
            if let Some(value) = self.heap.held(held, key) {
                fields.push((key, self.stated_in(held, key, value)));
            }
        }
        self.written_table(&fields)
    }

    /// A new changed definition: `definition` with the changes `own`.
    fn definition_with(&mut self, definition: TableId, own: TableId) -> TableId {
        let record = self.heap.new_table(Table::new());
        let changed = Changed {
            record,
            definition,
            held: definition,
            own,
            inherits: false,
            merges_given: true,
        };
        self.deeper((), |story| {
            story.change_definition(changed, &mut Inheritance::merging(true));
        });
        record
    }

    /// `definition` with the changes that the new table `stated` holds, each table inside it a part of the definition that is stated in part.
    pub(in crate::vm) fn changed_as_stated(
        &mut self,
        definition: TableId,
        stated: TableId,
    ) -> TableId {
        self.mark_all_written(stated);
        let changed = self.definition_with(definition, stated);
        self.settle_written(changed);
        changed
    }

    /// Notes that `table` was written as a part of a definition, and every plain table inside it.
    fn mark_all_written(&mut self, table: TableId) {
        for (_, field) in self.heap.own_entries(table) {
            if let Some(record) = self.plain_record(field) {
                self.deeper((), |story| story.mark_all_written(record));
            }
        }
        self.mark_written(table);
    }

    /// The table that `held` and `value` make together, where `value` comes over `held`. The two stay as they are.
    pub(super) fn merged_record(
        &mut self,
        held: TableId,
        value: TableId,
        active: &mut Vec<TableId>,
    ) -> TableId {
        if self.is_changed_definition(Value::Table(value)) {
            return value;
        }
        let metatable = self.heap.table(value).and_then(Table::metatable);
        if metatable.is_none() {
            if self.heap.is_definition(held) {
                let own = self.copy_written(value);
                return self.definition_with(held, own);
            }
            if let Some(definition) = self.heap.definition_named_by(held) {
                let changes = self.changes_held_in(held, definition);
                self.join_entries(changes, value, active);
                return self.definition_with(definition, changes);
            }
        }
        let base = self.unlinked(Value::Table(held)).as_table();
        let base = base.unwrap_or(held);
        let merged = self.new_record(base, value, base);
        active.push(held);
        self.join_entries(merged, value, active);
        active.retain(|table| *table != held);
        self.kept_in_place(merged, held)
    }

    /// Joins the entries of `from` into `into`, over what it holds. `active` lists the tables that are being joined, which are not joined into themselves.
    pub(super) fn join_entries(&mut self, into: TableId, from: TableId, active: &mut Vec<TableId>) {
        self.writes(into);
        for (key, given) in self.heap.own_entries(from) {
            self.deeper((), |story| story.join_entry(into, key, given, active));
        }
    }

    /// Joins `given` into `into` under `key`.
    fn join_entry(&mut self, into: TableId, key: Value, given: Value, active: &mut Vec<TableId>) {
        let held = self.heap.held(into, key).unwrap_or(Value::Nil);
        let value = if matches!(held, Value::Table(_)) && held != given {
            self.unlinked(given)
        } else {
            given
        };
        let is_member = self.heap.is_member(into, held, key);
        let has_metatable = self.heap.table(into).and_then(Table::metatable).is_some();
        let record = self.heap.as_joined(value);
        if has_metatable && is_member {
            let is_undeclared = self.heap.defined(into).is_some_and(|own| own.undeclared);
            let is_beside = is_undeclared || self.heap.displaced(into, key).is_some();
            self.restate_beside(into, key, value, active);
            if is_beside || record.is_none() {
                return;
            }
        }
        let (Value::Table(table), Some(record)) = (held, record) else {
            self.hold(into, key, given);
            return;
        };
        if held == value || active.contains(&table) {
            self.hold(into, key, given);
        } else if is_member {
            active.push(table);
            self.join_entries(table, record, active);
            active.retain(|joined| *joined != table);
        } else {
            let stated = self.stated_in(into, key, held);
            let joined = match self.heap.as_mergeable(stated) {
                Some(stated) => Value::Table(self.merged_record(stated, record, active)),
                None => given,
            };
            self.hold(into, key, joined);
        }
    }

    /// Gives the field of `kind` that its listing of the definition `key` hides the value `value`, joined to what the field holds. Where the kind has no such field yet, the listing moves behind the fields it has.
    fn restate_beside(
        &mut self,
        kind: TableId,
        key: Value,
        value: Value,
        active: &mut Vec<TableId>,
    ) {
        if !self.heap.gives_field(kind, key) {
            let mut entries = self.heap.own_entries(kind);
            entries.sort_by_key(|(held, _)| *held == key);
            self.writes(kind);
            self.refill(kind, &entries);
        }
        let held = self.heap.shadowed(kind, key);
        let held = held.and_then(|held| self.heap.as_mergeable(held));
        let held = held.filter(|_| self.heap.as_joined(value).is_some());
        let merged = held.and_then(|held| {
            let copy = self.copy_records(value).as_table()?;
            Some(Value::Table(self.merged_record(held, copy, active)))
        });
        let is_undeclared = self.heap.defined(kind).is_some_and(|own| own.undeclared);
        if is_undeclared || self.heap.displaced(kind, key).is_some() {
            self.set_displaced(kind, key, merged.unwrap_or(value));
        } else {
            let value = match merged {
                Some(merged) => merged,
                None => self.copy_records(value),
            };
            self.set_restated(kind, key, value);
        }
    }

    /// Gives `into` what `from` holds and it does not, inside the tables that both hold too, with each entry of `from` in the place it has there. `holder` is the table that the fields of `from` stand in, where `from` is a copy of its stated ones.
    pub(super) fn fill(&mut self, into: TableId, from: TableId, holder: Option<TableId>) {
        let holder = holder.unwrap_or(from);
        let is_styled = self.heap.is_in_style(holder);
        self.fill_within(into, from, holder, is_styled, &mut Vec::from([into]));
    }

    fn fill_within(
        &mut self,
        into: TableId,
        from: TableId,
        holder: TableId,
        is_styled: bool,
        active: &mut Vec<TableId>,
    ) {
        for (key, held) in self.heap.own_entries(from) {
            if self.heap.is_hidden(key) {
                continue;
            }
            let given = self.heap.held(into, key);
            if given == Some(held) {
                continue;
            }
            let value = self.stated_in(holder, key, held);
            let Some(given) = given else {
                self.writes(into);
                self.hold(into, key, value);
                continue;
            };
            let own = self.unlinked(given);
            let names_definition = |side: Value| {
                let table = side.as_table();
                table.is_some_and(|table| self.heap.names_definition(table))
            };
            if is_styled && (names_definition(own) || names_definition(value)) {
                continue;
            }
            let joined = self.filled(from, (key, value), own, is_styled, active);
            if let Some(joined) = joined {
                self.writes(into);
                self.hold(into, key, Value::Table(joined));
            }
        }
        let places: Vec<Value> = self
            .heap
            .own_entries(from)
            .into_iter()
            .map(|(key, _)| key)
            .collect();
        self.keep_places(into, &places);
    }

    /// The table that `own` makes with the field `field` of `from` beneath it, or `None` where the two do not join.
    fn filled(
        &mut self,
        from: TableId,
        field: (Value, Value),
        own: Value,
        is_styled: bool,
        active: &mut Vec<TableId>,
    ) -> Option<TableId> {
        let (key, value) = field;
        let beneath = self.heap.as_mergeable(value)?;
        let record = self.heap.as_joined(own)?;
        if let Some(own) = self.plain_record(own)
            && (self.heap.holds_definition(from, value, key) || self.is_changed_definition(value))
        {
            return self.deeper(None, |story| {
                Some(story.merged_record(beneath, own, active))
            });
        }
        if active.contains(&record) || self.is_changed_definition(own) {
            return None;
        }
        self.deeper(None, |story| {
            let below = story.unlinked(value).as_table().unwrap_or(beneath);
            let filled = story.new_record(record, record, below);
            active.push(record);
            story.fill_within(filled, below, below, is_styled, active);
            active.retain(|table| *table != record);
            Some(story.kept_in_place(filled, beneath))
        })
    }

    /// The kind that the variable `name` holds, where it is one named `name` and not `table` itself.
    pub(super) fn kind_beside(&self, name: StringId, table: TableId) -> Option<TableId> {
        let held = self.table_named(name)?;
        let own = self.heap.defined(held)?;
        (held != table && own.name == name && own.kind.is_none()).then_some(held)
    }

    /// Joins what `table` states to the kind that the variable `name` holds, and copies the stored fields of the kind into its definitions again. `None` where the variable holds no such kind.
    pub(super) fn join_kind(&mut self, name: StringId, table: TableId) -> Option<TableId> {
        let kind = self.kind_beside(name, table)?;
        self.join_entries(kind, table, &mut Vec::from([kind]));
        self.change_undeclared(kind);
        for (key, member) in self.heap.own_entries(kind) {
            let Value::Table(member) = member else {
                continue;
            };
            let own = self.heap.defined(member);
            let is_listed = |own: Defined| own.kind.is_some() && Value::String(own.name) == key;
            if !own.is_some_and(is_listed) {
                continue;
            }
            let levels = self.heap.above(member);
            if !levels.contains(&kind) {
                continue;
            }
            let notes = self.heap.table(member).and_then(Table::notes);
            if notes.is_some_and(|notes| notes.copies.is_some()) {
                self.copy_stored_down(member);
            } else {
                self.copy_stored(levels.get(1..).unwrap_or_default(), member);
                self.keep_inherited_places(member);
            }
        }
        Some(kind)
    }

    /// Notes that a `define` wrote `kind`.
    fn change_undeclared(&mut self, kind: TableId) {
        if self.heap.defined(kind).is_some_and(|own| own.undeclared) {
            self.change_defined(kind, |own| own.undeclared = false);
        }
    }

    /// Whether `key` is one that a definition lists its fields under.
    pub(super) fn is_field_list(&self, key: Value) -> bool {
        FIELD_LISTS.iter().any(|list| self.reads(key, list))
    }

    /// Adds the names of the fields that `target` lists to the lists of `table`, which is to take its place.
    pub(super) fn keep_field_lists(&mut self, table: TableId, target: TableId) {
        for list in FIELD_LISTS {
            let list = self.key(list);
            let mut names: Vec<Value> = Vec::new();
            for listed in [target, table].map(|table| self.heap.held(table, list)) {
                let Some(Value::Table(listed)) = listed else {
                    continue;
                };
                for (_, name) in self.heap.own_entries(listed) {
                    if !names.contains(&name) {
                        names.push(name);
                    }
                }
            }
            if names.is_empty() {
                continue;
            }
            let entries = names.into_iter().zip(1_u32..);
            let entries: Vec<(Value, Value)> = entries
                .map(|(name, place)| (Value::Number(f64::from(place)), name))
                .collect();
            let listed = self.table_with(&entries);
            self.hold(table, list, Value::Table(listed));
        }
    }

    /// Joins what `table` states to the definition `target`, over what that states.
    pub(super) fn join_definition(&mut self, target: TableId, table: TableId) {
        let own = self.written_fields(target);
        let own = self.table_with(&own);
        self.keep_field_lists(table, own);
        for (key, value) in self.heap.own_entries(own) {
            if self.heap.held(table, key).is_none() {
                self.hold(table, key, value);
            }
        }
        self.fill(table, own, Some(target));
        self.rewrite(target, table);
    }

    /// Makes what `table` holds everything that the definition `target` states, and brings it together with what it inherits.
    pub(super) fn rewrite(&mut self, target: TableId, table: TableId) {
        self.writes(target);
        let fields = self.heap.own_entries(table);
        self.refill(target, &fields);
        self.heap.note(target, |notes| notes.copies = None);
        self.copy_stored_down(target);
    }

    /// Whether what stands in a field as `held` is what `value` states there, so that the tables that stand there can stay. `earlier` is what the same `override` stated there the last time it ran.
    fn holds_stated(
        &self,
        held: Option<Value>,
        value: Value,
        earlier: Option<Value>,
        amending: Amending,
        depth: usize,
    ) -> bool {
        if held == Some(value) {
            return true;
        }
        let (Some(Value::Table(held)), Value::Table(table)) = (held, value) else {
            return false;
        };
        let has_metatable =
            |table: TableId| self.heap.table(table).and_then(Table::metatable).is_some();
        let is_foreign = has_metatable(held) && !self.heap.is_block(held);
        if is_foreign || has_metatable(table) || depth >= super::MOST_NESTED {
            return false;
        }
        let fields = self.written_fields(held);
        let stated = self.heap.own_entries(table);
        let is_reference = earlier == Some(value);
        let is_whole = amending == Amending::Replaces || self.heap.as_joined(value).is_none();
        if is_whole && (is_reference || fields.len() != stated.len()) {
            return false;
        }
        stated.iter().all(|(key, entry)| {
            let kept = found_in(&fields, *key);
            let is_block = matches!(kept, Some(Value::Table(kept)) if self.heap.is_block(kept));
            if is_reference && !is_block {
                return kept == Some(*entry);
            }
            let earlier = match earlier {
                Some(Value::Table(earlier)) => self.heap.held(earlier, *key),
                _ => None,
            };
            let deeper = depth.saturating_add(1);
            self.holds_stated(kept, *entry, earlier, amending, deeper)
        })
    }

    /// Puts the tables that stand in the fields of `target` in the place of the ones `table` states, where they hold what is stated already, so that an `override` that runs again leaves them as they are.
    pub(super) fn keep_written_tables(
        &mut self,
        target: Option<TableId>,
        table: TableId,
        earlier: TableId,
        amending: Amending,
    ) {
        for (key, value) in self.heap.own_entries(table) {
            let held = target.and_then(|target| self.heap.held(target, key));
            let before = self.heap.held(earlier, key);
            if let Some(held @ Value::Table(_)) = held
                && self.holds_stated(Some(held), value, before, amending, 0)
            {
                self.hold(table, key, held);
            }
        }
    }

    /// Takes the marks of cleared properties out of `table` and the tables inside it, and gives what they marked.
    pub(super) fn take_cleared(&mut self, table: TableId) -> Cleared {
        self.take_cleared_within(table, &mut Vec::new())
    }

    fn take_cleared_within(&mut self, table: TableId, seen: &mut Vec<TableId>) -> Cleared {
        let mark = self.definitions.cleared;
        let mut cleared = Cleared::default();
        seen.push(table);
        for (key, value) in self.heap.own_entries(table) {
            let Value::Table(inner) = value else {
                continue;
            };
            if Some(inner) == mark {
                self.writes(table);
                self.take_out(table, key);
                cleared.0.push((key, None));
            } else if !seen.contains(&inner) {
                let within = self.deeper(Cleared::default(), |story| {
                    story.take_cleared_within(inner, seen)
                });
                if !within.0.is_empty() {
                    cleared.0.push((key, Some(within)));
                }
            }
        }
        if !cleared.0.is_empty() {
            self.mark_written(table);
        }
        cleared
    }

    /// Makes each cleared property a nil that `given` holds of its own.
    fn keep_nils(&mut self, given: TableId, cleared: &Cleared) {
        for (key, inner) in &cleared.0 {
            match inner {
                None => self.hold(given, *key, Value::Nil),
                Some(inner) => {
                    if let Some(Value::Table(table)) = self.heap.held(given, *key) {
                        self.keep_nils(table, inner);
                    }
                }
            }
        }
    }

    /// Makes each property that is cleared of a definition that a field holds a nil that `given` holds of its own, and takes it off `cleared`. `held` is what the field holds.
    fn keep_nils_of_held(&mut self, given: Value, cleared: &mut Cleared, held: Option<Value>) {
        let (Value::Table(given), Some(Value::Table(held))) = (given, held) else {
            return;
        };
        if self.heap.definition_named_by(held).is_some() {
            self.keep_nils(given, cleared);
            cleared.0.clear();
            return;
        }
        for (key, inner) in &mut cleared.0 {
            if let Some(inner) = inner {
                let within = self.heap.held(given, *key).unwrap_or(Value::Nil);
                let field = self.heap.field(held, *key);
                self.keep_nils_of_held(within, inner, field);
            }
        }
        cleared
            .0
            .retain(|(_, inner)| inner.as_ref().is_none_or(|inner| !inner.0.is_empty()));
    }

    /// Clears the properties `cleared` of `target`, before what `given` states joins it.
    pub(super) fn clear_fields(&mut self, target: TableId, given: TableId, cleared: Cleared) {
        for (key, mut inner) in cleared.0 {
            let stated = self.heap.held(given, key).unwrap_or(Value::Nil);
            if let Some(inner) = &mut inner {
                let field = self.heap.field(target, key);
                self.keep_nils_of_held(stated, inner, field);
            }
            let Some(own) = self.heap.inherited_entry(target, key) else {
                continue;
            };
            match inner {
                None if self.lists(target, key) => self.set_field(target, key, Value::Nil),
                None => {
                    self.writes(target);
                    self.take_out(target, key);
                }
                Some(inner) if inner.0.is_empty() => {}
                Some(inner) => {
                    let own = self.stated_in(target, key, own);
                    let own = self.cleared_record(own);
                    if let (Some(own), Value::Table(stated)) = (own, stated) {
                        let left = self.without_cleared(own, stated, &inner);
                        self.set_field(target, key, Value::Table(left));
                    }
                }
            }
        }
    }

    /// The record that `value` is where a property of it can be cleared: the name of a picture with options has none.
    fn cleared_record(&self, value: Value) -> Option<TableId> {
        let record = self.heap.as_record(value)?;
        self.heap.as_mergeable(Value::Table(record))
    }

    /// A copy of the record `own` without the properties `cleared`. Where it is a list and `given` is none, `given` takes the items that are left.
    fn without_cleared(&mut self, own: TableId, given: TableId, cleared: &Cleared) -> TableId {
        let kept = self.new_record(own, own, own);
        for (key, inner) in &cleared.0 {
            let Some(inner) = inner else {
                self.take_out(kept, *key);
                continue;
            };
            let held = self.heap.held(kept, *key).unwrap_or(Value::Nil);
            if let Some(held) = self.cleared_record(held)
                && let Some(Value::Table(given)) = self.heap.held(given, *key)
            {
                let left = self.without_cleared(held, given, inner);
                self.hold(kept, *key, Value::Table(left));
            }
        }
        if self.heap.is_list(kept) && !self.heap.is_list(given) {
            for (key, item) in self.heap.own_entries(kept) {
                if self.heap.held(given, key).is_none() {
                    self.hold(given, key, item);
                }
            }
        }
        self.kept_in_place(kept, own)
    }

    /// Ends the block `table`, which the script gives a metatable of its own: it holds every field that it read until now, and the blocks it states go on reading what they did.
    pub(in crate::vm) fn end_block(&mut self, table: TableId) {
        let mut fields = self.heap.block_fields(table);
        fields.retain(|(_, value)| !value.is_nil());
        self.keep_blocks_linked(table);
        self.wrote(table);
        self.refill(table, &fields);
    }

    /// Lets the blocks that `holder` states go on reading what they read, once the script changes the metatable of `holder`: they read through a table that keeps the one it had.
    pub(in crate::vm) fn keep_blocks_linked(&mut self, holder: TableId) {
        let blocks: Vec<(Value, TableId)> = self
            .heap
            .own_entries(holder)
            .into_iter()
            .filter_map(|(key, value)| Some((key, self.heap.placed_at(value, holder, key)?)))
            .collect();
        if blocks.is_empty() {
            return;
        }
        let kept = self.heap.new_table(Table::new());
        let metatable = self.heap.table(holder).and_then(Table::metatable);
        self.set_role(kept, metatable);
        for (field, block) in blocks {
            self.wrote(block);
            let role = Role::Block(BlockPlace {
                holder: kept,
                field,
            });
            let role = self.heap.role_table(role, None);
            self.set_role(block, Some(role));
        }
    }

    /// Takes the nils of its own out of `table`, once it is no changed definition any longer.
    pub(in crate::vm) fn drop_nils(&mut self, table: TableId) {
        let has_nils = self.heap.table(table).and_then(Table::notes);
        if has_nils.is_some_and(|notes| !notes.cleared.is_empty()) {
            self.heap.note(table, |notes| notes.cleared.clear());
        }
    }
}
