//! What a definition makes of the tables it states, beside what it inherits.
//!
//! Each field that a definition states as a table is looked at with the field of the same name above it. Where that one holds a plain record, the table becomes a block that reads the rest from there. Where it holds a definition, the table becomes that definition with changes, or a block of it where each instance is not to have a value of its own. A stored field that a block or a changed definition does not state is copied into it, as `new` copies the stored fields of a definition into an instance.
//!
//! A table that takes the place of a stated one keeps its identity through every declaration that makes it again: the table that stood at the field before is emptied and filled anew, so whatever holds it goes on holding what stands there. [`Inheritance`] remembers, for one pass, what each table held before it was emptied, and which record was made of which two.

use alloc::collections::BTreeMap;
use alloc::vec::Vec;

use super::{Changed, FieldPlace, HeldChange, Update};
use crate::heap::{
    BlockPlace, Compared, HoldsTables, MOST_LEVELS, Role, Table, TableId, found_in, put_in,
};
use crate::value::Value;
use crate::vm::Story;

/// One pass that brings a definition together with what it inherits.
#[derive(Debug, Default)]
pub(super) struct Inheritance {
    /// The record that was made of a stated table and what the field above held.
    made: BTreeMap<(TableId, TableId), TableId>,
    /// What each table held before it was emptied to be filled anew.
    earlier: BTreeMap<TableId, Vec<(Value, Value)>>,
    /// Whether a plain table that was given for a field joins what the field holds, as a stated one does.
    pub(super) merges_given: bool,
}

impl Inheritance {
    /// A pass in which a given table joins what its field holds where `merges_given` says so.
    pub(super) fn merging(merges_given: bool) -> Self {
        Self {
            merges_given,
            ..Self::default()
        }
    }
}

/// The fields that a table gets copies of.
#[derive(Debug)]
pub(super) enum Stored {
    /// Every field, or none.
    All(bool),
    /// The fields of these names.
    Named(Vec<Value>),
}

impl Stored {
    fn holds(&self, key: Value) -> bool {
        match self {
            Self::All(all) => *all,
            Self::Named(names) => names.contains(&key),
        }
    }
}

impl Story {
    /// Copies into `target` each stored field of the definitions `levels` that it does not hold, as the nearest of them holds it.
    pub(super) fn copy_stored(&mut self, levels: &[TableId], target: TableId) {
        let mut names = Vec::new();
        for level in levels {
            for name in self.heap.stored_fields(*level, 1) {
                if !names.contains(&name) {
                    names.push(name);
                }
            }
        }
        for name in names {
            if self.heap.held(target, name).is_some() {
                continue;
            }
            let mut held = levels
                .iter()
                .filter_map(|level| self.heap.inherited_entry(*level, name));
            if let Some(held) = held.next() {
                self.writes(target);
                self.hold(target, name, held);
            }
        }
    }

    /// Copies the stored fields above `definition` into it, and into each definition below, in place of the copies it got before.
    pub(super) fn copy_stored_down(&mut self, definition: TableId) {
        let mut left = Vec::from([definition]);
        let mut done = Vec::new();
        while let Some(table) = left.pop() {
            if done.contains(&table) {
                continue;
            }
            done.push(table);
            self.copy_stored_into(table);
            let notes = self.heap.table(table).and_then(Table::notes);
            let children = notes.map_or(&[][..], |notes| &notes.children[..]);
            left.extend(children.iter().rev());
        }
    }

    /// Copies the stored fields above `table` into it, in place of the copies it got before, and brings the tables it states together with what it inherits.
    fn copy_stored_into(&mut self, table: TableId) {
        let copies = self.copies_of(table);
        if !copies.is_empty() {
            self.writes(table);
        }
        for key in copies {
            self.take_out(table, key);
        }
        let own = self.heap.own_entries(table);
        self.inherit_all(table);
        let above = self.heap.above(table);
        self.copy_stored(above.get(1..).unwrap_or_default(), table);
        let entries = self.heap.own_entries(table).into_iter();
        let copied: Vec<Value> = entries
            .filter_map(|(key, _)| found_in(&own, key).is_none().then_some(key))
            .collect();
        self.heap.note(table, |notes| notes.copies = Some(copied));
        self.keep_inherited_places(table);
    }

    /// Gives each entry of `definition` that a table above it holds too the place it has there, the farthest table first, before the entries that only `definition` holds. Those stand in the order they were written in, which is noted where the places differ from it, so that the entries get their places anew when what is above changes.
    pub(super) fn keep_inherited_places(&mut self, definition: TableId) {
        let own = self.heap.own_entries(definition);
        let notes = self.heap.table(definition).and_then(Table::notes);
        let before = notes.and_then(|notes| notes.order.clone());
        let mut order = before.clone().unwrap_or_default();
        order.retain(|key| found_in(&own, *key).is_some());
        for (key, _) in &own {
            if !order.contains(key) {
                order.push(*key);
            }
        }
        let mut places = Vec::new();
        for level in self.heap.above(definition).into_iter().skip(1).rev() {
            let mut shared: Vec<Value> = own
                .iter()
                .map(|(key, _)| *key)
                .filter(|key| !places.contains(key) && self.heap.gives_field(level, *key))
                .collect();
            if shared.is_empty() {
                continue;
            }
            for (key, _) in self.heap.own_entries(level) {
                if let Some(at) = shared.iter().position(|held| *held == key) {
                    shared.swap_remove(at);
                    places.push(key);
                }
            }
        }
        for key in &order {
            if !places.contains(key) {
                places.push(*key);
            }
        }
        self.keep_places(definition, &places);
        let noted = (places != order).then_some(order);
        if noted != before {
            self.writes(definition);
            self.heap.note(definition, |notes| notes.order = noted);
        }
    }

    /// Puts the entries of `table` that `places` names first, in that order, before the others.
    pub(super) fn keep_places(&mut self, table: TableId, places: &[Value]) {
        let own = self.heap.own_entries(table);
        let mut placed = Vec::with_capacity(own.len());
        for key in places {
            if let Some(value) = found_in(&own, *key) {
                put_in(&mut placed, *key, value);
            }
        }
        for (key, value) in &own {
            put_in(&mut placed, *key, *value);
        }
        if placed != own {
            self.writes(table);
            self.refill(table, &placed);
        }
    }

    /// The keys whose values `table` got as copies.
    fn copies_of(&self, table: TableId) -> Vec<Value> {
        let notes = self.heap.table(table).and_then(Table::notes);
        let copies = notes.and_then(|notes| notes.copies.clone());
        copies.unwrap_or_default()
    }

    /// The fields of `block` that were stated and not copied.
    pub(super) fn written_fields(&self, block: TableId) -> Vec<(Value, Value)> {
        let copies = self.copies_of(block);
        let mut fields = self.heap.own_entries(block);
        fields.retain(|(key, _)| !copies.contains(key));
        fields
    }

    /// A new table of `fields` that counts as written as a part of a definition.
    pub(super) fn written_table(&mut self, fields: &[(Value, Value)]) -> TableId {
        let table = self.table_with(fields);
        self.mark_written(table);
        table
    }

    /// `value` where it stands for a record that is no kind, no definition and no list, and has no metatable.
    pub(super) fn plain_record(&self, value: Value) -> Option<TableId> {
        let record = self.heap.as_record(value)?;
        let metatable = self.heap.table(record).and_then(Table::metatable);
        metatable.is_none().then_some(record)
    }

    /// A copy of `table` that counts as written as a part of a definition, and so do the parts of it that did.
    pub(super) fn copy_written(&mut self, table: TableId) -> TableId {
        self.deeper(table, |story| {
            let mut fields = story.heap.own_entries(table);
            for (_, field) in &mut fields {
                if let Value::Table(inner) = *field
                    && story.is_written(*field)
                {
                    *field = Value::Table(story.copy_written(inner));
                }
            }
            story.written_table(&fields)
        })
    }

    /// What was stated under `key` of `holder` where `value` stands there now: a block, or a record that took the place of a stated table, is given as the table of what it states.
    pub(super) fn stated_in(&mut self, holder: TableId, key: Value, value: Value) -> Value {
        let change = self.change_at(holder, key, value);
        let stated = change.map_or(value, |change| Value::Table(change.stated));
        let Some(block) = self.heap.placed_at(stated, holder, key) else {
            return stated;
        };
        self.deeper(stated, |story| {
            let mut fields = story.written_fields(block);
            for (name, field) in &mut fields {
                *field = story.stated_in(block, *name, *field);
            }
            Value::Table(story.written_table(&fields))
        })
    }

    /// A copy of `value` where it is a record or a block, with copies of those inside it. A table with a metatable of its own, and one that names a definition, is given as it is.
    pub(super) fn copy_records(&mut self, value: Value) -> Value {
        self.copy_records_once(value, &mut BTreeMap::new())
    }

    fn copy_records_once(
        &mut self,
        value: Value,
        copies: &mut BTreeMap<TableId, TableId>,
    ) -> Value {
        let Value::Table(table) = value else {
            return value;
        };
        let metatable = self.heap.table(table).and_then(Table::metatable);
        let names_another =
            !self.heap.is_block(table) || self.heap.definition_named_by(table).is_some();
        if metatable.is_some() && names_another {
            return value;
        }
        if let Some(copy) = copies.get(&table) {
            return Value::Table(*copy);
        }
        self.deeper(value, |story| {
            let copy = story.heap.new_table(Table::new());
            copies.insert(table, copy);
            copies.insert(copy, copy);
            for (key, field) in story.heap.block_fields(table) {
                let field = story.copy_records_once(field, copies);
                story.hold(copy, key, field);
            }
            Value::Table(copy)
        })
    }

    /// `value`, or a copy of it where it is a block, which no longer reads from anywhere.
    pub(super) fn unlinked(&mut self, value: Value) -> Value {
        if value
            .as_table()
            .is_some_and(|table| self.heap.is_block(table))
        {
            self.copy_records(value)
        } else {
            value
        }
    }

    /// The table of what `block` states, with the blocks inside it as tables of what they state.
    fn copy_placed(&mut self, block: TableId) -> TableId {
        self.deeper(block, |story| {
            let mut fields = story.heap.own_entries(block);
            for (key, field) in &mut fields {
                *field = match story.heap.placed_at(*field, block, *key) {
                    Some(inner) => Value::Table(story.copy_placed(inner)),
                    None => story.copy_records(*field),
                };
            }
            story.written_table(&fields)
        })
    }

    /// Joins `stores` into `block` under the keys that it does not state, in place of the copies it got before.
    fn copy_stores(&mut self, block: TableId, stores: &[(Value, Value)]) {
        let mut fields = self.written_fields(block);
        let stores = stores.iter().copied();
        let copied: Vec<(Value, Value)> = stores
            .filter(|(key, _)| found_in(&fields, *key).is_none())
            .collect();
        self.writes(block);
        fields.extend(copied.iter().copied());
        self.refill(block, &fields);
        let copied = copied.into_iter().map(|(key, _)| key).collect();
        self.heap.note(block, |notes| notes.copies = Some(copied));
    }

    /// What `held` has under each stored field of `definition`.
    fn stores_of(&self, held: TableId, definition: TableId) -> Vec<(Value, Value)> {
        let names = self.heap.stored_fields(definition, MOST_LEVELS);
        let names = names.into_iter();
        names
            .filter_map(|name| Some((name, self.heap.field(held, name)?)))
            .collect()
    }

    /// The fields that `holder` gets copies of: the stored ones of the definition it inherits from.
    pub(super) fn inherits_stored(&self, holder: TableId) -> Stored {
        let above = self.heap.inherited_from(holder);
        Stored::Named(above.map_or_else(Vec::new, |above| {
            let definition = self.heap.definition_named_by(above);
            self.heap
                .stored_fields(definition.unwrap_or(above), MOST_LEVELS)
        }))
    }

    /// Fills `block`, which reads from a definition, with the stored fields of what it reads from, and brings the tables it states together with that. The block is filled again when one of the tables it reads from is written.
    pub(super) fn inherit_held(&mut self, block: TableId, from: &mut Inheritance) {
        let Some(held) = self.heap.inherited_from(block) else {
            return;
        };
        let Some(definition) = self.heap.definition_named_by(held) else {
            return;
        };
        let stores = self.stores_of(held, definition);
        self.copy_stores(block, &stores);
        let stored = self.inherits_stored(block);
        let keys = self.written_keys(block);
        self.inherit_blocks(block, from, &stored, &keys);
        let update = Update::Block {
            block,
            merges_given: from.merges_given,
        };
        self.follow(held, block, &update);
        for level in self.heap.above(definition) {
            self.follow(level, block, &update);
        }
        self.wrote(block);
    }

    /// The keys that `block` states.
    fn written_keys(&self, block: TableId) -> Vec<Value> {
        let fields = self.written_fields(block).into_iter();
        fields.map(|(key, _)| key).collect()
    }

    /// The changes that make `compared.record` of `compared.source`, as a table that a definition could state.
    pub(super) fn held_changes(&mut self, compared: Compared) -> TableId {
        self.held_changes_within(compared, &mut Vec::new())
    }

    fn held_changes_within(&mut self, compared: Compared, path: &mut Vec<TableId>) -> TableId {
        let mut fields = Vec::new();
        for change in self.heap.field_changes(compared) {
            path.push(compared.record);
            let within = change
                .within
                .filter(|within| !path.contains(&within.record));
            let nested = within.and_then(|within| {
                self.deeper(None, |story| Some(story.held_changes_within(within, path)))
            });
            path.pop();
            let value = match (nested, change.value) {
                (Some(nested), _) => {
                    if !change.is_written && self.heap.own_entries(nested).is_empty() {
                        continue;
                    }
                    Value::Table(nested)
                }
                (None, Value::Table(block)) if change.is_placed => {
                    Value::Table(self.copy_placed(block))
                }
                (None, value) => self.copy_records(value),
            };
            fields.push((change.key, value));
        }
        self.written_table(&fields)
    }

    /// Joins `own`, which was stated at `place`, into `changes`, those that the definition the field above holds came with. A field that both change is changed by both.
    pub(super) fn inherit_changes(
        &mut self,
        changes: TableId,
        own: TableId,
        from: &mut Inheritance,
        place: &FieldPlace,
    ) {
        for (key, value) in self.heap.own_entries(own) {
            let mut inner = place.clone();
            inner.path.push(key);
            let held = self.heap.held(changes, key).unwrap_or(Value::Nil);
            let stated = self
                .heap
                .as_joined(value)
                .filter(|_| self.is_written(value));
            let (Some(stated), Some(held)) = (stated, self.heap.as_mergeable(held)) else {
                self.hold(changes, key, value);
                continue;
            };
            let metatable = self.heap.table(held).and_then(Table::metatable);
            match self.heap.definition_named_by(held) {
                None if metatable.is_some() => self.hold(changes, key, value),
                None => self.deeper((), |story| {
                    story.inherit_changes(held, stated, from, &inner);
                }),
                Some(definition) => {
                    let inherited = if held == definition {
                        self.written_table(&[])
                    } else {
                        self.changes_held_in(held, definition)
                    };
                    let earlier = self.earlier_table_in(&inner, from);
                    let record = self.table_for(earlier, from);
                    self.note_made(record, inner);
                    let within = FieldPlace {
                        root: record,
                        path: Vec::new(),
                    };
                    self.deeper((), |story| {
                        story.inherit_changes(inherited, stated, from, &within);
                    });
                    let changed = Changed {
                        record,
                        definition,
                        held: definition,
                        own: inherited,
                        inherits: false,
                        merges_given: from.merges_given,
                    };
                    from.made.insert((inherited, definition), record);
                    self.deeper((), |story| story.change_definition(changed, from));
                    self.hold(changes, key, Value::Table(record));
                }
            }
        }
    }

    /// Notes where `record` was made, while declarations run.
    fn note_made(&mut self, record: TableId, place: FieldPlace) {
        let unsettled = &mut self.definitions.unsettled;
        if unsettled.is_declaring {
            unsettled.made.insert(record, place);
        }
    }

    /// Makes `changed.record` the definition with its changes, and has it made again whenever the definition, or one above it, is written.
    pub(super) fn change_definition(&mut self, changed: Changed, from: &mut Inheritance) {
        self.make_changed(changed, from);
    }

    /// Fills `changed.record` as [`Story::change_definition`] describes it.
    pub(super) fn make_changed(&mut self, changed: Changed, from: &mut Inheritance) {
        let Changed {
            record,
            definition,
            held,
            own,
            ..
        } = changed;
        let update = Update::Changed(changed);
        self.follow(held, record, &update);
        let levels = self.heap.above(definition);
        for level in &levels {
            self.follow(*level, record, &update);
        }
        let fields = if changed.inherits {
            let changes = self.heap.changed(held).map(|(_, changes)| changes);
            let inherited = self.held_changes(Compared {
                record: held,
                source: definition,
                changes,
            });
            let place = FieldPlace {
                root: record,
                path: Vec::new(),
            };
            self.inherit_changes(inherited, own, from, &place);
            inherited
        } else {
            own
        };
        let is_named = self.heap.is_definition(definition);
        let (filled, metatable) = if is_named {
            let changes = self.copy_records(Value::Table(fields)).as_table();
            let changes = changes.unwrap_or(fields);
            let role = Role::Changed { changes };
            let metatable = self.heap.role_table(role, Some(definition));
            (self.heap.own_entries(fields), Some(metatable))
        } else {
            let merged = self.merged_record(definition, fields, &mut Vec::new());
            let metatable = self.heap.table(merged).and_then(Table::metatable);
            (self.heap.own_entries(merged), metatable)
        };
        self.note_earlier(record, from);
        self.refill(record, &filled);
        self.set_role(record, metatable);
        if is_named {
            let stored = self.inherits_stored(record);
            let keys: Vec<Value> = filled.iter().map(|(key, _)| *key).collect();
            self.inherit_blocks(record, from, &stored, &keys);
            let around = core::mem::replace(&mut self.definitions.is_settling, true);
            self.copy_stored(&levels, record);
            self.definitions.is_settling = around;
        }
        self.wrote(record);
    }

    /// Notes what `table` holds before it is emptied, the first time in this pass.
    fn note_earlier(&self, table: TableId, from: &mut Inheritance) {
        let fields = || self.heap.own_entries(table);
        from.earlier.entry(table).or_insert_with(fields);
    }

    /// What `key` of `holder` held when this pass began.
    fn earlier_field(&self, holder: TableId, key: Value, from: &Inheritance) -> Option<Value> {
        match from.earlier.get(&holder) {
            Some(fields) => found_in(fields, key),
            None => self.heap.held(holder, key),
        }
    }

    /// Whether `table` was made for the field `key` of `holder`, inside the record that this leads to.
    fn is_made_at(&self, table: TableId, holder: TableId, key: Value) -> bool {
        let Some(made) = self.definitions.unsettled.made.get(&table) else {
            return false;
        };
        let Some((last, path)) = made.path.split_last() else {
            return false;
        };
        if *last != key {
            return false;
        }
        let mut level = Some(holder);
        for field in path.iter().rev() {
            let place = level.and_then(|level| self.heap.block_place(level));
            let place = place.filter(|place| place.field == *field);
            level = place.map(|place| place.holder);
        }
        level == Some(made.root)
    }

    /// The table that stood under `key` of `holder` when this pass began and was made for that place, while declarations run.
    fn earlier_table_at(&self, holder: TableId, key: Value, from: &Inheritance) -> Option<TableId> {
        if !self.definitions.unsettled.is_declaring {
            return None;
        }
        let value = self.earlier_field(holder, key, from)?;
        let Value::Table(table) = value else {
            return None;
        };
        let is_of_place = self.heap.placed_at(value, holder, key).is_some()
            || self.change_at(holder, key, value).is_some()
            || self.is_made_at(table, holder, key);
        is_of_place.then_some(table)
    }

    /// The table that stood at `place` when this pass began and was made for it.
    fn earlier_table_in(&self, place: &FieldPlace, from: &Inheritance) -> Option<TableId> {
        let (last, path) = place.path.split_last()?;
        let mut holder = place.root;
        for key in path {
            let Value::Table(table) = self.earlier_field(holder, *key, from)? else {
                return None;
            };
            holder = table;
        }
        self.earlier_table_at(holder, *last, from)
    }

    /// `earlier`, emptied, or a new table where there is none.
    fn table_for(&mut self, earlier: Option<TableId>, from: &mut Inheritance) -> TableId {
        let Some(table) = earlier else {
            return self.heap.new_table(Table::new());
        };
        self.writes(table);
        let unsettled = &mut self.definitions.unsettled;
        unsettled.updates.remove(&table);
        unsettled.changes.remove(&table);
        unsettled.made.remove(&table);
        self.note_earlier(table, from);
        self.heap.note(table, |notes| {
            notes.copies = None;
            notes.order = None;
        });
        self.refill(table, &[]);
        self.set_role(table, None);
        table
    }

    /// What stands under `key` of `holder` for the table `stated` there, where the field above holds `held`, or nothing that a table joins.
    fn inherited_block(
        &mut self,
        holder: TableId,
        key: Value,
        stated: TableId,
        held: Option<TableId>,
        is_stored: bool,
        from: &mut Inheritance,
    ) -> TableId {
        if let Some(known) = held.and_then(|held| from.made.get(&(stated, held))) {
            return *known;
        }
        let definition = held.and_then(|held| self.heap.definition_named_by(held));
        let earlier = self.earlier_table_at(holder, key, from);
        let value = Value::Table(stated);
        let is_placed = self.heap.placed_at(value, holder, key).is_some();
        if let (Some(held), Some(definition)) = (held, definition)
            && is_stored
        {
            let own = if is_placed {
                let own = self.stated_in(holder, key, value).as_table();
                own.unwrap_or(stated)
            } else {
                self.copy_written(stated)
            };
            let record = self.table_for(earlier, from);
            from.made.insert((stated, held), record);
            let changed = Changed {
                record,
                definition,
                held,
                own,
                inherits: held != definition,
                merges_given: from.merges_given,
            };
            self.change_definition(changed, from);
            let unsettled = &mut self.definitions.unsettled;
            if unsettled.is_declaring {
                let change = HeldChange {
                    stated: own,
                    held,
                    holder,
                    field: key,
                };
                unsettled.changes.insert(record, change);
            }
            return record;
        }
        let block = if is_placed {
            stated
        } else {
            let fields = self.heap.own_entries(stated);
            let block = self.table_for(earlier, from);
            for (name, field) in fields {
                self.hold(block, name, field);
            }
            let role = Role::Block(BlockPlace { holder, field: key });
            let role = self.heap.role_table(role, None);
            self.set_role(block, Some(role));
            block
        };
        if let Some(held) = held {
            from.made.insert((stated, held), block);
        }
        if definition.is_some() {
            self.inherit_held(block, from);
            return block;
        }
        let mut stores = Vec::new();
        if let Some(held) = held.filter(|_| is_stored) {
            for (name, value) in self.heap.block_fields(held) {
                let value = self.copy_records(value);
                put_in(&mut stores, name, value);
            }
        }
        self.copy_stores(block, &stores);
        let keys = self.written_keys(block);
        self.inherit_blocks(block, from, &Stored::All(is_stored), &keys);
        block
    }

    /// Brings every table that `holder` states together with what it inherits.
    pub(super) fn inherit_all(&mut self, holder: TableId) {
        let stored = self.inherits_stored(holder);
        let entries = self.heap.own_entries(holder).into_iter();
        let keys: Vec<Value> = entries.map(|(key, _)| key).collect();
        self.inherit_blocks(holder, &mut Inheritance::default(), &stored, &keys);
    }

    /// Brings the tables that `holder` states under `keys` together with what it inherits there. `stored` says which of the fields it gets copies of.
    pub(super) fn inherit_blocks(
        &mut self,
        holder: TableId,
        from: &mut Inheritance,
        stored: &Stored,
        keys: &[Value],
    ) {
        let above = self.heap.inherited_from(holder);
        for key in keys {
            let Some(value) = self.heap.held(holder, *key) else {
                continue;
            };
            if self.heap.is_hidden(*key) {
                if let Value::Table(list) = value
                    && self.is_written(value)
                {
                    self.settle_written(list);
                }
                continue;
            }
            self.inherit_field(holder, above, (*key, value), stored.holds(*key), from);
        }
    }

    /// Brings the table that `holder` states in one field, whose key and value are `field`, together with what `above` has there. In a style, a table that names a definition is a value, so it stays as it is.
    fn inherit_field(
        &mut self,
        holder: TableId,
        above: Option<TableId>,
        field: (Value, Value),
        is_stored: bool,
        from: &mut Inheritance,
    ) {
        let (key, value) = field;
        let change = self.change_at(holder, key, value);
        let stated = change.map_or(value, |change| Value::Table(change.stated));
        let Some(stated) = self.heap.as_joined(stated) else {
            return;
        };
        if self.heap.is_in_style(holder) && self.heap.names_definition(stated) {
            return;
        }
        let held = above.and_then(|above| self.heap.field(above, key));
        let held = held.and_then(|held| self.heap.as_mergeable_in(holder, held));
        let held = held.filter(|held| *held != stated);
        if let Some(change) = change
            && Some(change.held) == held
            && self.heap.is_definition(change.held)
            && is_stored
        {
            return;
        }
        let is_own = self.is_written(Value::Table(stated))
            || self
                .heap
                .placed_at(Value::Table(stated), holder, key)
                .is_some();
        let is_merged = from.merges_given
            && held.is_some()
            && above.is_some_and(|above| self.written_keys(above).contains(&key));
        let own = if is_own {
            Some(stated)
        } else if is_merged {
            self.unlinked(Value::Table(stated)).as_table()
        } else {
            None
        };
        let has_metatable =
            |table: TableId| self.heap.table(table).and_then(Table::metatable).is_some();
        let Some(own) = own.filter(|own| is_own || !has_metatable(*own)) else {
            return;
        };
        let around = core::mem::replace(&mut from.merges_given, is_merged);
        let inherited = self.deeper(None, |story| {
            Some(story.inherited_block(holder, key, own, held, is_stored, from))
        });
        from.merges_given = around;
        if let Some(inherited) = inherited.map(Value::Table)
            && inherited != value
        {
            self.writes(holder);
            self.hold(holder, key, inherited);
        }
    }
}
