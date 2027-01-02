//! What a table is to the story's definitions, and how its fields read through the tables it inherits from.
//!
//! A `define` makes tables that lead to one another. A *kind*, as `item`, is the table of a type, a *definition*, as `item.axe`, is one of the tables it lists, and a definition reads what it does not state from the tables above it, its kind last. A script sees that as a metatable with an `__index`, like any other. What such a table is, beside what it holds, stands in the [`Notes`] of its metatable as a [`Role`], which no script reads: a kind or a definition with its name, a [`Role::Block`], or a [`Role::Changed`] one.
//!
//! - A *block* is a table that a definition states in part, as the `stats { strength = 4 }` of an `item.axe` whose kind has `stats` with more in it. It holds the fields that are stated, and reads any other from the field of the same name of what its holder inherits from, wherever that then is.
//! - A *changed* definition is a table that holds a definition with some fields of its own, as a property that holds `item.axe` and gives it another weight.
//!
//! The kind lists its definitions under their names among its own fields. A field of the kind that bears a definition's name would hide the definition, or be hidden by it, so the role of the kind keeps such a field beside the entry: a *displaced* one that stood there before the definition came, or a *restated* one that was given later. Whatever inherits from the kind reads that field, and the kind itself reads the definition.
//!
//! A field can hold nil of its own, which an `override` that gives a property nil leaves there: the field then reads as nil and not as what the table inherits. A table holds no nil, so the notes of the table list such a key.

use alloc::boxed::Box;
use alloc::collections::BTreeSet;
use alloc::vec::Vec;

use super::{Digest, Digester, Heap, StringId, Table, TableId, TableMut, TextId};
use crate::story_part::StoryPart;
use crate::value::{SymbolRef, Value};

/// How many tables a read of a field goes through before it gives up, which also ends one that leads round in a circle.
pub(crate) const MOST_LEVELS: usize = 32;

/// How many tables the way from a definition to its kind has at most.
const MOST_ANCESTORS: usize = 10_000;

/// How many tables the levels above a definition are read through.
pub(crate) const MOST_ABOVE: usize = 64;

/// The key of a definition's kind, as a field that no table holds.
pub(crate) const KIND_FIELD: &[u8] = b"$type";

/// The key of a definition's name.
pub(crate) const NAME_FIELD: &[u8] = b"$name";

/// The kind that the name of a picture with options has.
const LOOK_KIND: &[u8] = b"filteredimage";

/// The kind of the styles.
const STYLE_KIND: &[u8] = b"style";

/// The key under which a definition lists the names of the fields that an instance gets a copy of.
const STORED_FIELDS: &[u8] = b"__storeProps";

/// What a table that has a metatable is to the story's definitions.
#[derive(Clone, Debug)]
pub(crate) enum Role {
    /// A kind or a definition.
    Defined(Defined),
    /// A table that a definition, or a block of one, states in part under one of its fields.
    Block(BlockPlace),
    /// A definition with changes, which the metatable's `__index` leads to.
    Changed {
        /// The changes: a table of the fields that were given in the place of the definition's.
        changes: TableId,
    },
}

/// The name of a kind or a definition, and what a kind keeps of the fields that bear a definition's name.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Defined {
    /// Its name.
    pub(crate) name: StringId,
    /// The name of its kind, or `None` for a kind.
    pub(crate) kind: Option<StringId>,
    /// Whether it is a kind that no `define` wrote yet, which was made for the definition of it that came first.
    pub(crate) undeclared: bool,
    /// The fields that stood where a definition came, by the definition's name.
    pub(crate) displaced: Option<TableId>,
    /// The fields that were given under the name of a definition later.
    pub(crate) restated: Option<TableId>,
}

impl Defined {
    /// Has the kind keep the table `fields` beside its definitions, as `beside` says.
    const fn set_beside(&mut self, beside: Beside, fields: TableId) {
        match beside {
            Beside::Displaced => self.displaced = Some(fields),
            Beside::Restated => self.restated = Some(fields),
        }
    }
}

/// Which of the fields that a kind keeps beside a definition of their name.
#[derive(Clone, Copy, Debug)]
pub(crate) enum Beside {
    /// One that stood there before the definition came.
    Displaced,
    /// One that was given later.
    Restated,
}

/// Where a block is: the table that states it, and the field it is stated under.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct BlockPlace {
    /// The definition, or the block of one, that states it.
    pub(crate) holder: TableId,
    /// The field's key.
    pub(crate) field: Value,
}

/// What the story notes of a table beside its entries. Most tables have none.
#[derive(Clone, Debug, Default)]
pub(crate) struct Notes {
    /// What a table that has this one for its metatable is.
    pub(crate) role: Option<Role>,
    /// Whether the table was written as a part of a definition, or of the table given to `new`, and has not been put in its place yet.
    pub(crate) written: bool,
    /// The keys whose values the table got as copies of what it inherits, or `None` for a table that was given no copies.
    pub(crate) copies: Option<Vec<Value>>,
    /// The order that the entries were written in, where they stand in the places of what the table inherits instead.
    pub(crate) order: Option<Vec<Value>>,
    /// The keys that hold nil of their own.
    pub(crate) cleared: Vec<Value>,
    /// The definitions whose first level above is this one.
    pub(crate) children: Vec<TableId>,
    /// The definitions that wait for one of this kind to be defined, each with that one's name.
    pub(crate) waiting: Vec<(StringId, TableId)>,
}

impl Digest for Notes {
    fn digest(&self, to: &mut Digester<'_, '_>) {
        let Self {
            role,
            written,
            copies,
            order,
            cleared,
            children,
            waiting,
        } = self;
        to.option(role.as_ref(), |to, role| match role {
            Role::Defined(defined) => {
                let Defined {
                    name,
                    kind,
                    undeclared,
                    displaced,
                    restated,
                } = *defined;
                to.number(0);
                to.string(name);
                to.option(kind, Digester::string);
                to.flag(undeclared);
                to.option(displaced, Digester::table);
                to.option(restated, Digester::table);
            }
            Role::Block(BlockPlace { holder, field }) => {
                to.number(1);
                to.table(*holder);
                to.value(*field);
            }
            Role::Changed { changes } => {
                to.number(2);
                to.table(*changes);
            }
        });
        to.flag(*written);
        for keys in [copies, order] {
            to.option(keys.as_ref(), |to, keys| {
                to.list(keys.iter(), |to, key| to.value(*key));
            });
        }
        to.list(cleared.iter(), |to, key| to.value(*key));
        to.list(children.iter(), |to, child| to.table(*child));
        to.list(waiting.iter(), |to, (name, child)| {
            to.string(*name);
            to.table(*child);
        });
    }
}

impl Notes {
    /// Gives each symbol that is the key of a noted field the number that `renumber` gives for it.
    pub(super) fn renumber(&mut self, renumber: &mut dyn FnMut(SymbolRef) -> SymbolRef) {
        if let Some(Role::Block(place)) = &mut self.role {
            place.field = place.field.renumbered(renumber);
        }
        let noted = self.copies.iter_mut().chain(&mut self.order).flatten();
        for key in noted.chain(&mut self.cleared) {
            *key = key.renumbered(renumber);
        }
    }

    /// Whether they note nothing.
    pub(super) const fn is_blank(&self) -> bool {
        let is_plain =
            self.role.is_none() && !self.written && self.copies.is_none() && self.order.is_none();
        is_plain && self.cleared.is_empty() && self.children.is_empty() && self.waiting.is_empty()
    }

    /// Every value the notes refer to.
    pub(super) fn references(&self) -> impl Iterator<Item = Value> + '_ {
        let role = match &self.role {
            None => [None; 4],
            Some(Role::Defined(defined)) => [
                Some(Value::String(defined.name)),
                defined.kind.map(Value::String),
                defined.displaced.map(Value::Table),
                defined.restated.map(Value::Table),
            ],
            Some(Role::Block(place)) => [
                Some(Value::Table(place.holder)),
                Some(place.field),
                None,
                None,
            ],
            Some(Role::Changed { changes }) => [Some(Value::Table(*changes)), None, None, None],
        };
        let children = self.children.iter().map(|child| Value::Table(*child));
        let waiting = self.waiting.iter();
        let waiting =
            waiting.flat_map(|(name, child)| [Value::String(*name), Value::Table(*child)]);
        let copies = self.copies.iter().chain(&self.order).flatten().copied();
        let cleared = self.cleared.iter().copied();
        role.into_iter()
            .flatten()
            .chain(copies)
            .chain(cleared)
            .chain(children)
            .chain(waiting)
    }
}

/// A field that a table changes of what another holds.
#[derive(Clone, Copy, Debug)]
pub(crate) struct FieldChange {
    /// The field's key.
    pub(crate) key: Value,
    /// What the table holds there.
    pub(crate) value: Value,
    /// Whether the field was stated, and not only copied.
    pub(crate) is_written: bool,
    /// Whether the value is a block that stands at this field.
    pub(crate) is_placed: bool,
    /// The two tables whose own changes the field stands for, where both hold a table there of which the first is a part.
    pub(crate) within: Option<Compared>,
}

/// A table that is read as another with changes.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Compared {
    /// The table with the changes.
    pub(crate) record: TableId,
    /// What it changes.
    pub(crate) source: TableId,
    /// The table of what was stated of it, where there is one.
    pub(crate) changes: Option<TableId>,
}

/// The tables of a story and the strings that they are keyed by, and what each table is to the story's definitions.
///
/// The heap gives a table as it stands, and a [`Moment`](crate::vm::Moment) as one snapshot holds it.
pub(crate) trait HoldsTables {
    /// The table `table`, or `None` where there is none any longer.
    fn table(&self, table: TableId) -> Option<&Table>;

    /// The bytes of `string`.
    fn string(&self, string: StringId) -> Option<&[u8]>;

    /// The parts of the story text `text`.
    fn text(&self, text: TextId) -> Option<&[StoryPart]>;

    /// The string of `bytes`, where the heap holds one.
    fn find(&self, bytes: &[u8]) -> Option<StringId>;

    /// The role of `table`, which its metatable's notes say.
    fn role(&self, table: TableId) -> Option<&Role> {
        let metatable = self.table(table)?.metatable()?;
        self.table(metatable)?.notes()?.role.as_ref()
    }

    /// The name that makes `table` a kind or a definition, or `None` for any other table.
    fn defined(&self, table: TableId) -> Option<Defined> {
        match self.role(table)? {
            Role::Defined(defined) => Some(*defined),
            Role::Block(_) | Role::Changed { .. } => None,
        }
    }

    /// Whether `value` is a kind or a definition.
    fn is_defined(&self, value: Value) -> bool {
        matches!(value, Value::Table(table) if self.defined(table).is_some())
    }

    /// Whether `table` is a definition, which has a kind.
    fn is_definition(&self, table: TableId) -> bool {
        self.defined(table).is_some_and(|own| own.kind.is_some())
    }

    /// Where `table` is a block, or `None` for any other table.
    fn block_place(&self, table: TableId) -> Option<BlockPlace> {
        match self.role(table)? {
            Role::Block(place) => Some(*place),
            Role::Defined(_) | Role::Changed { .. } => None,
        }
    }

    /// Whether `table` is a block.
    fn is_block(&self, table: TableId) -> bool {
        self.block_place(table).is_some()
    }

    /// The block that `value` is where it stands under `field` of `holder`.
    fn placed_at(&self, value: Value, holder: TableId, field: Value) -> Option<TableId> {
        let Value::Table(table) = value else {
            return None;
        };
        let place = self.block_place(table)?;
        (place == BlockPlace { holder, field }).then_some(table)
    }

    /// The table that the `__index` of the metatable of `table` is.
    fn index_of(&self, table: TableId) -> Option<TableId> {
        let metatable = self.table(table)?.metatable()?;
        let index = Value::String(self.find(b"__index")?);
        self.table(metatable)?.get(index).as_table()
    }

    /// The definition that `table` changes and the table of its changes, or `None` for one that is no changed definition.
    fn changed(&self, table: TableId) -> Option<(TableId, TableId)> {
        match self.role(table)? {
            Role::Changed { changes } => Some((self.index_of(table)?, *changes)),
            Role::Defined(_) | Role::Block(_) => None,
        }
    }

    /// The definition that `table` is, or that it changes.
    fn definition_of(&self, table: TableId) -> Option<TableId> {
        if self.is_definition(table) {
            Some(table)
        } else {
            self.changed(table).map(|(definition, _)| definition)
        }
    }

    /// Whether `value` is a definition named `key` that leads to the kind `kind`, so that the kind's entry under `key` is its own listing of it.
    fn is_member(&self, kind: TableId, value: Value, key: Value) -> bool {
        let Value::Table(member) = value else {
            return false;
        };
        let is_named = |own: Defined| Value::String(own.name) == key;
        if !self.defined(member).is_some_and(is_named) || self.is_definition(kind) {
            return false;
        }
        let mut level = self.index_of(member);
        for _ in 0..MOST_ANCESTORS {
            match level {
                None => return false,
                Some(reached) if reached == kind => return true,
                Some(reached) => level = self.index_of(reached),
            }
        }
        false
    }

    /// Whether `value` is a definition named `key` whose kind has the name of `kind`.
    fn is_declared_under(&self, kind: TableId, value: Value, key: Value) -> bool {
        let Value::Table(member) = value else {
            return false;
        };
        let (Some(own), Some(of_kind)) = (self.defined(member), self.defined(kind)) else {
            return false;
        };
        let is_kind = of_kind.kind.is_none();
        is_kind && Value::String(own.name) == key && own.kind == Some(of_kind.name)
    }

    /// Whether `value` is a definition that `holder` holds as the value of a field, and does not list.
    fn holds_definition(&self, holder: TableId, value: Value, key: Value) -> bool {
        matches!(value, Value::Table(table) if self.is_definition(table))
            && !self.is_member(holder, value, key)
            && !self.is_declared_under(holder, value, key)
    }

    /// Whether `value` is a definition that a field of `holder` holds, whether or not the holder lists one of that name.
    fn is_definition_field(&self, holder: TableId, value: Value, key: Value) -> bool {
        self.holds_definition(holder, value, key)
            || (matches!(value, Value::Table(table) if self.is_definition(table))
                && self.shadowed(holder, key) == Some(value))
    }

    /// What `table` itself holds under `key`, which is nil where it holds nil of its own there, or `None` where it holds nothing.
    fn held(&self, table: TableId, key: Value) -> Option<Value> {
        self.table(table)?.held(key)
    }

    /// The field that stood under `key` of `kind` before a definition of that name came.
    fn displaced(&self, kind: TableId, key: Value) -> Option<Value> {
        self.held(self.defined(kind)?.displaced?, key)
    }

    /// The field of `kind` that its listing of the definition named `key` hides.
    fn shadowed(&self, kind: TableId, key: Value) -> Option<Value> {
        let displaced = self.displaced(kind, key);
        displaced.or_else(|| self.held(self.defined(kind)?.restated?, key))
    }

    /// What `table` gives a table that inherits from it under `key`: what it holds, or, where that is its listing of a definition, the field that the listing hides.
    fn inherited_entry(&self, table: TableId, key: Value) -> Option<Value> {
        let held = self.held(table, key)?;
        if !self.is_member(table, held, key) {
            return Some(held);
        }
        match self.shadowed(table, key) {
            None => Some(held),
            Some(field) => (!field.is_nil()).then_some(field),
        }
    }

    /// Whether `table` gives a table that inherits from it a field under `key`, which its listing of a definition alone is not.
    fn gives_field(&self, table: TableId, key: Value) -> bool {
        let is_listing = self
            .held(table, key)
            .is_some_and(|held| self.is_member(table, held, key))
            && self.shadowed(table, key).is_none();
        !is_listing && self.inherited_entry(table, key).is_some()
    }

    /// Every entry of `table` itself, those that hold nil of their own last.
    fn own_entries(&self, table: TableId) -> Vec<(Value, Value)> {
        let held = self.table(table);
        held.map_or_else(Vec::new, Table::held_entries)
    }

    /// What each entry of `table` gives a table that inherits from it.
    fn inherited_entries(&self, table: TableId) -> Vec<(Value, Value)> {
        let entries = self.own_entries(table).into_iter();
        entries
            .filter_map(|(key, _)| Some((key, self.inherited_entry(table, key)?)))
            .collect()
    }

    /// Whether `table` holds values under the keys 1 to n and nothing else, and holds one at least.
    fn is_list(&self, table: TableId) -> bool {
        let Some(held) = self.table(table) else {
            return false;
        };
        let count = held.entries().count();
        count > 0 && (1..=count).all(|key| !held.get(Value::Number(key as f64)).is_nil())
    }

    /// The table that `value` is where it has fields of its own to join: it is no kind, no definition and no list.
    fn as_record(&self, value: Value) -> Option<TableId> {
        let table = value.as_table()?;
        (self.defined(table).is_none() && !self.is_list(table)).then_some(table)
    }

    /// The record that `value` is where its fields join those of another. One that holds a `$type` and a `$name` alone names a definition, so it takes the place of what is there.
    fn as_joined(&self, value: Value) -> Option<TableId> {
        let record = self.as_record(value)?;
        (!self.only_names_definition(record)).then_some(record)
    }

    /// Whether `table` holds a `$type` and a `$name`, or one of them, and nothing else. A table with a metatable, such as a block, only holds copies of them.
    fn only_names_definition(&self, table: TableId) -> bool {
        let entries = self.own_entries(table);
        self.table(table).and_then(Table::metatable).is_none()
            && !entries.is_empty()
            && entries.iter().all(|(key, _)| self.is_name_field(*key))
    }

    /// Whether `table` only names a picture with options, such as `mia:face.sad`. That is no definition, so it has no fields to join another table to.
    fn names_look(&self, table: TableId) -> bool {
        let entries = self.own_entries(table);
        let text = |field: &[u8]| {
            entries.iter().find_map(|(key, value)| {
                let (Value::String(key), Value::String(text)) = (*key, *value) else {
                    return None;
                };
                (self.string(key) == Some(field)).then(|| self.string(text))?
            })
        };
        text(KIND_FIELD) == Some(LOOK_KIND)
            && text(NAME_FIELD).is_some_and(|name| name.contains(&b':'))
            && self.only_names_definition(table)
    }

    /// Whether `key` is `$type` or `$name`.
    fn is_name_field(&self, key: Value) -> bool {
        let Value::String(key) = key else {
            return false;
        };
        matches!(self.string(key), Some(KIND_FIELD | NAME_FIELD))
    }

    /// The table that `value` is where another can be joined into it: a record, a kind, a definition or a block, but not the name of a picture with options.
    fn as_mergeable(&self, value: Value) -> Option<TableId> {
        let Value::Table(table) = value else {
            return None;
        };
        let is_record = !self.is_list(table) && !self.names_look(table);
        let joins = self.defined(table).is_some() || is_record || self.is_block(table);
        joins.then_some(table)
    }

    /// The table that `value` is where a table that `holder` states can be joined into it. In a style, a block replaces what names a definition, as it replaces a text.
    fn as_mergeable_in(&self, holder: TableId, value: Value) -> Option<TableId> {
        let table = self.as_mergeable(value)?;
        (!self.is_in_style(holder) || !self.names_definition(table)).then_some(table)
    }

    /// The block of properties that `value` is in a style. A table that names a definition is a value there.
    fn as_style_block(&self, value: Value) -> Option<TableId> {
        let record = self.as_record(value)?;
        (!self.names_definition(record)).then_some(record)
    }

    /// Whether `table` names a kind or a definition: it is one, changes one, was made from one with `new`, or holds a `$type` or a `$name`, which a block can inherit. A block of a style names none, whatever the block above it is.
    fn names_definition(&self, table: TableId) -> bool {
        let is_block = self.is_block(table);
        if is_block && self.is_in_style(table) {
            return false;
        }
        let is_plain = self.table(table).and_then(Table::metatable).is_none();
        let fields = if is_plain || is_block {
            self.block_fields(table)
        } else {
            Vec::new()
        };
        fields.iter().any(|(key, _)| self.is_name_field(*key))
            || self.defined_above(table).is_some()
    }

    /// The kind or the definition that `table` was made from with `new`.
    fn instance_origin(&self, table: TableId) -> Option<TableId> {
        if self.is_block(table) || self.defined(table).is_some() {
            return None;
        }
        self.defined_above(table)
    }

    /// Whether `table` is a style, the kind of the styles, or a block that one of them states.
    fn is_in_style(&self, table: TableId) -> bool {
        let mut holder = table;
        for _ in 0..=MOST_LEVELS {
            let Some(place) = self.block_place(holder) else {
                break;
            };
            holder = place.holder;
        }
        let defined = self.defined(holder);
        defined.is_some_and(|own| self.string(own.kind.unwrap_or(own.name)) == Some(STYLE_KIND))
    }

    /// The table that `table` reads the fields from that it does not hold.
    fn inherited_from(&self, table: TableId) -> Option<TableId> {
        self.inherited_past(table, 0)
    }

    fn inherited_past(&self, table: TableId, depth: usize) -> Option<TableId> {
        let Some(place) = self.block_place(table) else {
            return self.index_of(table);
        };
        if depth > MOST_LEVELS {
            return None;
        }
        let deeper = depth.saturating_add(1);
        let from = self.inherited_past(place.holder, deeper)?;
        let above = self.field_past(from, place.field, deeper)?;
        self.as_mergeable_in(place.holder, above)
            .filter(|above| *above != table)
    }

    /// Every table that decides what `table` gives of the fields it inherits, itself among them: the tables it reads from, the holder of a block with those the holder reads from, and the metatable of each, which says what it is.
    fn inheritance(&self, table: TableId) -> BTreeSet<TableId> {
        let mut read = BTreeSet::new();
        let mut waiting = Vec::from([table]);
        while let Some(level) = waiting.pop() {
            if !read.insert(level) {
                continue;
            }
            waiting.extend(self.block_place(level).map(|place| place.holder));
            waiting.extend(self.inherited_from(level));
        }
        let metatables = read.iter();
        let metatables =
            metatables.filter_map(|level| self.table(*level).and_then(Table::metatable));
        let metatables: Vec<TableId> = metatables.collect();
        read.extend(metatables);
        read
    }

    /// What `table` holds under `key` or inherits there, which is nil where nil is held. `None` where it has nothing.
    fn field(&self, table: TableId, key: Value) -> Option<Value> {
        self.field_past(table, key, 0)
    }

    fn field_past(&self, table: TableId, key: Value, depth: usize) -> Option<Value> {
        let mut level = table;
        for at in depth..=MOST_LEVELS {
            if let Some(held) = self.inherited_entry(level, key) {
                return Some(held);
            }
            level = self.inherited_past(level, at)?;
        }
        None
    }

    /// The definition that `table` is, that it changes, or that the block it is reads its fields from.
    fn definition_named_by(&self, table: TableId) -> Option<TableId> {
        let mut level = table;
        for _ in 0..=MOST_LEVELS {
            let definition = self.definition_of(level);
            if definition.is_some() || !self.is_block(level) {
                return definition;
            }
            level = self.inherited_from(level)?;
        }
        None
    }

    /// What `table` gives for `$type` and `$name`, which name the definition it is or holds with changes. `None` for any other key, and for a table that names none.
    fn name_field(&self, table: TableId, key: Value) -> Option<Value> {
        let Value::String(key) = key else {
            return None;
        };
        let key = self.string(key)?;
        if key != KIND_FIELD && key != NAME_FIELD {
            return None;
        }
        let defined = self.defined(self.definition_named_by(table)?)?;
        if key == NAME_FIELD {
            Some(Value::String(defined.name))
        } else {
            defined.kind.map(Value::String)
        }
    }

    /// The tables that a read of `table` goes through before it comes to `source`, or to a kind or a definition, the farthest first.
    fn levels_until(&self, table: TableId, source: Option<TableId>) -> Vec<TableId> {
        let mut levels = Vec::new();
        let mut level = Some(table);
        while let Some(reached) = level
            && Some(reached) != source
            && self.defined(reached).is_none()
            && levels.len() <= MOST_LEVELS
        {
            levels.push(reached);
            level = if self.is_block(reached) {
                self.inherited_from(reached)
            } else {
                None
            };
        }
        levels.reverse();
        levels
    }

    /// The fields that a walk through `table` comes to: its own entries, and for a block those that it inherits as well, up to the kind or the definition it reads from.
    fn block_fields(&self, table: TableId) -> Vec<(Value, Value)> {
        if !self.is_block(table) {
            return self.own_entries(table);
        }
        let mut fields = Vec::new();
        for level in self.levels_until(table, None) {
            for (key, value) in self.own_entries(level) {
                put_in(&mut fields, key, value);
            }
        }
        fields
    }

    /// The names of the fields that an instance of `definition` gets copies of, those of the definitions above it with them.
    fn stored_fields(&self, definition: TableId, levels: usize) -> Vec<Value> {
        let mut names = Vec::new();
        let Some(list) = self.find(STORED_FIELDS).map(Value::String) else {
            return names;
        };
        let mut level = Some(definition);
        for _ in 0..levels {
            let Some(reached) = level else {
                break;
            };
            if let Some(Value::Table(listed)) = self.held(reached, list) {
                for (_, name) in self.own_entries(listed) {
                    if matches!(name, Value::String(_)) && !names.contains(&name) {
                        names.push(name);
                    }
                }
            }
            level = self.index_of(reached);
        }
        names
    }

    /// Whether `key` begins with two underscores, which is a key of the compiler's own.
    fn is_hidden(&self, key: Value) -> bool {
        matches!(key, Value::String(key) if self.string(key).is_some_and(|key| key.starts_with(b"__")))
    }

    /// The table of changes that a change `change` of a field holds, where it changes a table within. One that only names a definition is a value.
    fn changes_within(&self, change: Option<Value>) -> Option<TableId> {
        let Some(Value::Table(change)) = change else {
            return None;
        };
        let metatable = self.table(change)?.metatable();
        if metatable.is_none() {
            return (!self.only_names_definition(change)).then_some(change);
        }
        self.changed(change).map(|(_, changes)| changes)
    }

    /// Whether the field `key` of `level` was stated there, and not copied: whether the changes list it, those of the level itself before `changes`.
    fn is_written_in(&self, level: TableId, key: Value, changes: Option<TableId>) -> bool {
        let own = self.changed(level).map(|(_, changes)| changes);
        if let Some(changes) = own.or(changes) {
            return self.held(changes, key).is_some();
        }
        let notes = self.table(level).and_then(Table::notes);
        let copies = notes.and_then(|notes| notes.copies.as_ref());
        self.is_block(level) && !copies.is_some_and(|copies| copies.contains(&key))
    }

    /// Whether `value` and `other` show the same: they are one value, or two tables of the same fields.
    fn is_same(&self, value: Value, other: Option<Value>, depth: usize) -> bool {
        let Some(other) = other else {
            return false;
        };
        let (Value::Table(table), Value::Table(source)) = (value, other) else {
            return match (value, other) {
                (Value::Number(left), Value::Number(right)) => {
                    left.to_bits() == right.to_bits() || (left.is_nan() && right.is_nan())
                }
                (Value::Text(left), Value::Text(right)) => self.text(left) == self.text(right),
                _ => value == other,
            };
        };
        if table == source {
            return true;
        }
        let is_plain = |table: TableId| {
            let metatable = self.table(table).and_then(Table::metatable);
            metatable.is_none() || self.is_block(table)
        };
        if !is_plain(table)
            || !is_plain(source)
            || depth > MOST_LEVELS
            || self.definition_named_by(table) != self.definition_named_by(source)
        {
            return false;
        }
        let (fields, others) = (self.block_fields(table), self.block_fields(source));
        fields.len() == others.len()
            && fields.iter().all(|(key, field)| {
                let other = found_in(&others, *key);
                self.is_same(*field, other, depth.saturating_add(1))
            })
    }

    /// Whether `value` is a record that is part of a definition: a plain one, a block or a changed definition.
    fn is_part_record(&self, table: TableId) -> bool {
        let metatable = self.table(table).and_then(Table::metatable);
        self.as_joined(Value::Table(table)).is_some()
            && (metatable.is_none() || self.is_block(table) || self.changed(table).is_some())
    }

    /// Whether everything `table` holds is among `changes`.
    fn holds_only(&self, table: TableId, changes: Option<TableId>, depth: usize) -> bool {
        let Some(changes) = changes else {
            return false;
        };
        depth <= MOST_LEVELS
            && self.own_entries(table).into_iter().all(|(key, field)| {
                let change = self.held(changes, key);
                let Value::Table(inner) = field else {
                    return change.is_some();
                };
                let deeper = depth.saturating_add(1);
                change.is_some()
                    && (!self.is_part_record(inner)
                        || self.holds_only(inner, self.changes_within(change), deeper))
            })
    }

    /// Whether a read of `table` comes to `source`.
    fn reaches(&self, table: TableId, source: TableId) -> bool {
        let mut level = table;
        for _ in 0..=MOST_LEVELS {
            if level == source {
                return true;
            }
            if !self.is_block(level) {
                return false;
            }
            let Some(above) = self.inherited_from(level) else {
                return false;
            };
            level = above;
        }
        false
    }

    /// Whether `value` stands for `source` with changes, and not for a table of its own in its place.
    fn is_part_of(
        &self,
        value: TableId,
        source: TableId,
        is_written: bool,
        changes: Option<TableId>,
    ) -> bool {
        if self.changed(value).is_some() || self.reaches(value, source) {
            return true;
        }
        if is_written {
            return changes.is_some()
                && (self.is_block(value) || !self.holds_only(value, changes, 0));
        }
        let fields = self.block_fields(source).into_iter();
        fields
            .into_iter()
            .all(|(key, _)| self.is_hidden(key) || self.held(value, key).is_some())
    }

    /// The fields in which `record` differs from `source`, where `changes` lists what was stated of it, if anything does.
    fn field_changes(&self, compared: Compared) -> Vec<FieldChange> {
        let Compared {
            record,
            source,
            changes,
        } = compared;
        let mut written = Vec::new();
        let mut fields: Vec<FieldChange> = Vec::new();
        for level in self.levels_until(record, Some(source)) {
            let own = self.changed(level).map(|(_, changes)| changes);
            for (key, value) in self.own_entries(level) {
                if self.is_written_in(level, key, changes) && !written.contains(&key) {
                    written.push(key);
                }
                let original = self.field(source, key);
                let is_written = written.contains(&key);
                if !is_written && self.is_same(value, original, 0) {
                    fields.retain(|field| field.key != key);
                    continue;
                }
                let listed = own.or(changes).and_then(|changes| self.held(changes, key));
                let nested = self.changes_within(listed);
                let joined =
                    original.filter(|value| self.as_mergeable_in(record, *value).is_some());
                let change = FieldChange {
                    key,
                    value,
                    is_written,
                    is_placed: self.placed_at(value, level, key).is_some(),
                    within: self.compared_within(value, joined, is_written, nested),
                };
                match fields.iter_mut().find(|field| field.key == key) {
                    Some(field) => *field = change,
                    None => fields.push(change),
                }
            }
        }
        fields
    }

    /// The two tables whose own changes a field stands for that holds `value` where the source holds `original`.
    fn compared_within(
        &self,
        value: Value,
        original: Option<Value>,
        is_written: bool,
        changes: Option<TableId>,
    ) -> Option<Compared> {
        let Value::Table(record) = value else {
            return None;
        };
        let original = self.as_mergeable(original?)?;
        let is_within = self.is_part_record(record)
            && self.definition_named_by(record) == self.definition_named_by(original)
            && self.is_part_of(record, original, is_written, changes);
        let changed = self.changed(record).map(|(definition, _)| definition);
        is_within.then_some(Compared {
            record,
            source: changed.unwrap_or(original),
            changes,
        })
    }

    /// The table `above` is, where `table` is a block that reads its fields from it.
    fn continues(&self, table: TableId, above: Option<Value>) -> Option<TableId> {
        let Some(Value::Table(above)) = above else {
            return None;
        };
        (self.is_block(table) && self.inherited_from(table) == Some(above)).then_some(above)
    }

    /// The kind or the definition that `table` is, or the nearest one it inherits from.
    fn defined_above(&self, table: TableId) -> Option<TableId> {
        let mut level = table;
        for _ in 0..=MOST_LEVELS {
            if self.defined(level).is_some() {
                return Some(level);
            }
            level = self.inherited_from(level)?;
        }
        None
    }

    /// The tables that `table` inherits from in turn, itself first.
    fn above(&self, table: TableId) -> Vec<TableId> {
        let mut levels = Vec::from([table]);
        while levels.len() < MOST_ABOVE
            && let Some(above) = levels.last().and_then(|level| self.index_of(*level))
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
            level = self.index_of(reached);
        }
        false
    }

    /// The definitions that a loop over `kind` goes through, each with its name: those that the kind at the top of the way up from `kind` lists and that inherit from it, in the order they were defined.
    fn instances_of(&self, kind: TableId) -> Vec<(Value, Value)> {
        let home = self.above(kind).last().copied().unwrap_or(kind);
        let entries = self.own_entries(home).into_iter();
        entries
            .filter(|(key, member)| {
                let Value::Table(table) = *member else {
                    return false;
                };
                self.is_declared_under(home, *member, *key)
                    && table != kind
                    && (home == kind || self.leads_to(table, kind))
            })
            .collect()
    }
}

impl HoldsTables for Heap {
    fn table(&self, table: TableId) -> Option<&Table> {
        self.table(table)
    }

    fn string(&self, string: StringId) -> Option<&[u8]> {
        self.string(string)
    }

    fn text(&self, text: TextId) -> Option<&[StoryPart]> {
        self.text(text)
    }

    fn find(&self, bytes: &[u8]) -> Option<StringId> {
        self.find(bytes)
    }
}

impl Heap {
    /// Notes something of `table`, which is written as the story writes a table. A table that is gone or frozen is left as it is.
    pub(crate) fn note(&mut self, table: TableId, note: impl FnOnce(&mut Notes)) {
        if let Ok(mut held) = self.table_mut(table) {
            note(held.notes_mut());
        }
    }

    /// Changes the name that makes `table` a kind or a definition.
    pub(crate) fn change_defined(&mut self, table: TableId, change: impl FnOnce(&mut Defined)) {
        if let Some(metatable) = self.table(table).and_then(Table::metatable) {
            self.note(metatable, |notes| {
                if let Some(Role::Defined(defined)) = &mut notes.role {
                    change(defined);
                }
            });
        }
    }

    /// Keeps `value` beside the definition that `kind` lists under `key`, as the field of that name.
    pub(crate) fn keep_beside(&mut self, kind: TableId, beside: Beside, key: Value, value: Value) {
        let fields = self.fields_beside(kind, beside, key, value);
        self.change_defined(kind, |own| own.set_beside(beside, fields));
    }

    /// Keeps what a save says beside a definition, as [`Heap::keep_beside`] keeps what the story writes there, in a kind whose metatable is frozen too.
    pub(crate) fn keep_loaded_beside(
        &mut self,
        kind: TableId,
        beside: Beside,
        key: Value,
        value: Value,
    ) {
        self.keep_beside_in(kind, beside, key, value, Self::loaded_table_mut);
    }

    /// Keeps what a person who changes the story writes beside a definition, as [`Heap::keep_beside`] keeps what the story writes there, in a kind whose metatable is frozen too.
    pub(crate) fn keep_edited_beside(
        &mut self,
        kind: TableId,
        beside: Beside,
        key: Value,
        value: Value,
    ) {
        self.keep_beside_in(kind, beside, key, value, Self::edited_table_mut);
    }

    /// Keeps `value` beside the definition that `kind` lists under `key`, in the metatable that `written` hands out.
    fn keep_beside_in(
        &mut self,
        kind: TableId,
        beside: Beside,
        key: Value,
        value: Value,
        written: fn(&mut Self, TableId) -> Option<TableMut<'_>>,
    ) {
        let fields = self.fields_beside(kind, beside, key, value);
        let metatable = self.table(kind).and_then(Table::metatable);
        let metatable = metatable.and_then(|metatable| written(self, metatable));
        if let Some(mut held) = metatable
            && let Some(Role::Defined(own)) = &mut held.notes_mut().role
        {
            own.set_beside(beside, fields);
        }
    }

    /// A table of the fields that `kind` keeps beside its definitions as `beside` says, with `value` under `key`.
    fn fields_beside(
        &mut self,
        kind: TableId,
        beside: Beside,
        key: Value,
        value: Value,
    ) -> TableId {
        let own = self.defined(kind);
        let fields = own.and_then(|own| match beside {
            Beside::Displaced => own.displaced,
            Beside::Restated => own.restated,
        });
        let mut fields = fields.map_or_else(Vec::new, |fields| self.own_entries(fields));
        put_in(&mut fields, key, value);
        let mut table = Table::new();
        for (key, value) in fields {
            table.hold(key, value);
        }
        self.new_table(table)
    }

    /// A new table with the role `role`, for the metatable of a table that is to have it, which leads to `index` where there is one.
    pub(crate) fn role_table(&mut self, role: Role, index: Option<TableId>) -> TableId {
        let mut metatable = Table::new();
        if let Some(index) = index {
            let key = Value::String(self.intern(b"__index"));
            metatable.hold(key, Value::Table(index));
        }
        metatable.notes_mut().role = Some(role);
        self.new_table(metatable)
    }
}

/// Puts `value` under `key` of `fields`, in the place the key has or after the last.
pub(crate) fn put_in(fields: &mut Vec<(Value, Value)>, key: Value, value: Value) {
    match fields.iter_mut().find(|(held, _)| *held == key) {
        Some(field) => field.1 = value,
        None => fields.push((key, value)),
    }
}

/// What `fields` holds under `key`.
pub(crate) fn found_in(fields: &[(Value, Value)], key: Value) -> Option<Value> {
    let field = fields.iter().find(|(held, _)| *held == key);
    field.map(|(_, value)| *value)
}

impl Table {
    /// What the story notes of the table.
    pub(crate) fn notes(&self) -> Option<&Notes> {
        self.notes.as_deref()
    }

    /// The notes of the table, to write.
    pub(crate) fn notes_mut(&mut self) -> &mut Notes {
        self.notes.get_or_insert_with(Box::default)
    }

    /// Whether the table holds nil of its own under `key`.
    pub(crate) fn is_cleared(&self, key: Value) -> bool {
        self.notes()
            .is_some_and(|notes| notes.cleared.contains(&key))
    }

    /// What the table holds under `key`, which is nil where it holds nil of its own, or `None` where it holds nothing.
    pub(crate) fn held(&self, key: Value) -> Option<Value> {
        let value = self.get(key);
        (!value.is_nil() || self.is_cleared(key)).then_some(value)
    }

    /// Every entry of the table, those that hold nil of their own last.
    pub(crate) fn held_entries(&self) -> Vec<(Value, Value)> {
        let cleared = self.notes().map(|notes| notes.cleared.as_slice());
        let cleared = cleared.unwrap_or_default().iter();
        self.entries()
            .chain(cleared.map(|key| (*key, Value::Nil)))
            .collect()
    }

    /// Puts `value` under `key`, where nil is held as a nil of the table's own. A key that no table takes holds nothing.
    pub(crate) fn hold(&mut self, key: Value, value: Value) {
        let is_held = self.set(key, value).is_ok();
        if is_held && value.is_nil() {
            self.notes_mut().cleared.push(key);
        }
    }

    /// Has the table be noted as `earlier` is, with its own nils.
    pub(crate) fn keep_notes(&mut self, earlier: &Self) {
        let cleared = self.notes.take().map(|notes| notes.cleared);
        let cleared = cleared.unwrap_or_default();
        self.notes.clone_from(&earlier.notes);
        if self.notes.is_some() || !cleared.is_empty() {
            self.notes_mut().cleared = cleared;
        }
    }

    /// Takes `key` out of the table, a nil of its own as well.
    pub(crate) fn remove(&mut self, key: Value) {
        if self.held(key).is_some() {
            let removed = self.set(key, Value::Nil);
            debug_assert!(removed.is_ok(), "a key the table holds is one it takes");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{BlockPlace, Defined, HoldsTables, Role};
    use crate::heap::{Heap, Table, TableId};
    use crate::value::Value;

    fn key(heap: &mut Heap, bytes: &[u8]) -> Value {
        Value::String(heap.intern(bytes))
    }

    /// A table that holds `entries`, with the role `role` that leads to `index`.
    fn with_role(
        heap: &mut Heap,
        entries: &[(Value, Value)],
        role: Role,
        index: Option<TableId>,
    ) -> TableId {
        let mut table = Table::new();
        for (key, value) in entries {
            table.hold(*key, *value);
        }
        table.set_metatable(Some(heap.role_table(role, index)));
        heap.new_table(table)
    }

    fn defined(heap: &mut Heap, name: &[u8], kind: Option<&[u8]>) -> Role {
        Role::Defined(Defined {
            name: heap.intern(name),
            kind: kind.map(|kind| heap.intern(kind)),
            undeclared: false,
            displaced: None,
            restated: None,
        })
    }

    #[test]
    fn a_nil_of_a_table_s_own_is_held_until_the_key_is_written_again() {
        let mut heap = Heap::new();
        let name = key(&mut heap, b"name");
        let mut table = Table::new();

        table.hold(name, Value::Nil);
        assert_eq!(
            (table.get(name), table.held(name)),
            (Value::Nil, Some(Value::Nil))
        );
        assert_eq!(table.entries().count(), 0);
        assert_eq!(table.held_entries(), [(name, Value::Nil)]);

        table.set(name, Value::Bool(true)).unwrap();
        assert_eq!(table.held(name), Some(Value::Bool(true)));
        table.set(name, Value::Nil).unwrap();
        assert_eq!(table.held(name), None);
    }

    #[test]
    fn a_block_reads_what_it_does_not_hold_from_the_same_field_of_what_its_holder_inherits_from() {
        let mut heap = Heap::new();
        let [stats, luck, speed] =
            [&b"stats"[..], b"luck", b"speed"].map(|name| key(&mut heap, name));
        let above = heap.table_of(alloc::vec![
            (luck, Value::Number(5.0)),
            (speed, Value::Number(1.0))
        ]);
        let role = defined(&mut heap, b"item", None);
        let item = with_role(&mut heap, &[(stats, above)], role, None);
        let role = defined(&mut heap, b"axe", Some(b"item"));
        let axe = with_role(&mut heap, &[], role, Some(item));
        let role = Role::Block(BlockPlace {
            holder: axe,
            field: stats,
        });
        let block = with_role(
            &mut heap,
            &[(luck, Value::Number(9.0)), (speed, Value::Nil)],
            role,
            None,
        );

        assert_eq!(heap.inherited_from(block).map(Value::Table), Some(above));
        assert_eq!(heap.field(block, luck), Some(Value::Number(9.0)));
        assert_eq!(heap.field(block, speed), Some(Value::Nil));
        assert_eq!(heap.field(axe, stats), Some(above));
        assert_eq!(
            heap.block_fields(block),
            [(luck, Value::Number(9.0)), (speed, Value::Nil)]
        );
    }

    #[test]
    fn a_kind_gives_the_field_that_its_listing_of_a_definition_hides() {
        let mut heap = Heap::new();
        let axe_key = key(&mut heap, b"axe");
        let role = defined(&mut heap, b"item", None);
        let item = with_role(&mut heap, &[], role, None);
        let role = defined(&mut heap, b"axe", Some(b"item"));
        let axe = with_role(&mut heap, &[], role, Some(item));
        heap.table_mut(item)
            .unwrap()
            .hold(axe_key, Value::Table(axe));

        assert!(heap.is_member(item, Value::Table(axe), axe_key));
        assert_eq!(heap.inherited_entry(item, axe_key), Some(Value::Table(axe)));

        let hidden = heap.table_of(alloc::vec![(axe_key, Value::Number(3.0))]);
        let Value::Table(hidden) = hidden else {
            panic!("a table")
        };
        let metatable = heap.table(item).unwrap().metatable().unwrap();
        heap.note(metatable, |notes| {
            if let Some(Role::Defined(defined)) = &mut notes.role {
                defined.displaced = Some(hidden);
            }
        });
        assert_eq!(
            heap.inherited_entry(item, axe_key),
            Some(Value::Number(3.0))
        );
        assert_eq!(heap.held(item, axe_key), Some(Value::Table(axe)));
        let kind = key(&mut heap, b"$type");
        assert_eq!(heap.name_field(axe, kind), Some(key(&mut heap, b"item")));
    }

    #[test]
    fn a_role_lives_as_long_as_the_table_it_is_of() {
        let mut heap = Heap::new();
        let field = key(&mut heap, b"stats");
        let role = defined(&mut heap, b"item", None);
        let holder = with_role(&mut heap, &[], role, None);
        let role = Role::Block(BlockPlace { holder, field });
        let block = with_role(&mut heap, &[], role, None);

        heap.collect(&Value::Table(block));

        assert_eq!(heap.block_place(block), Some(BlockPlace { holder, field }));
        assert_eq!(
            heap.defined(holder)
                .map(|own| heap.string(own.name).unwrap().to_vec()),
            Some(b"item".to_vec())
        );
    }
}
