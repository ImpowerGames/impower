//! The story's definitions as plain data, for whoever shows them outside the VM.
//!
//! [`Vm::defines`] gives every kind and definition that a global holds, or that one of those lists, with the fields of each table it reads from as a level of its own, and [`Vm::define_of`] names the one that a table belongs to. The two read the roles of the tables (`crate::heap`'s module `form`), and `docs/engine/vm-surface.md` specifies what they give.

use alloc::boxed::Box;
use alloc::collections::BTreeMap;
use alloc::string::String;
use alloc::sync::Arc;
use alloc::vec::Vec;
use core::fmt;

use super::MOST_ABOVE;
use crate::heap::{Compared, HoldsTables, StringId, TableId};
use crate::host::Host;
use crate::refs::TableRefId;
use crate::value::{SurfaceValue, Value};
use crate::vm::{Story, Vm};

/// The fields of one table, each under the text of its key.
type Fields = Vec<(Box<[u8]>, SurfaceValue)>;

/// The names that lead to a field inside the fields of a level.
type FieldPath = Vec<Box<[u8]>>;

/// A kind or a definition, as [`Vm::defines`] gives it.
#[derive(Clone, Debug, PartialEq)]
pub struct Define {
    /// The name of its kind, or `None` for a kind.
    pub kind: Option<Box<[u8]>>,
    /// Its name.
    pub name: Box<[u8]>,
    /// The names of the kinds that list it.
    pub within: Vec<Box<[u8]>>,
    /// The fields of its own table, and then those of each table it reads from, the nearest first. A table that several definitions read from is copied once.
    pub levels: Vec<Arc<Fields>>,
}

/// The kind or the definition that a table belongs to, as [`Vm::define_of`] names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DefineName {
    /// The name of its kind, or `None` for a kind.
    pub kind: Option<Box<[u8]>>,
    /// Its name.
    pub name: Box<[u8]>,
}

/// Why [`Vm::define_of`] and [`Vm::define_of_table`] name nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DefineError {
    /// The story holds no global of the first name.
    UnknownGlobal,
    /// A name of the path leads to a value that is no table, and more names follow.
    NotTable {
        /// How many names of the path led to a table before it.
        depth: usize,
    },
    /// The id of a table is stale.
    StaleTable,
    /// The path leads to no table, or the table inherits from no definition.
    NotDefined,
}

impl fmt::Display for DefineError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownGlobal => f.write_str("The story holds no global of that name."),
            Self::NotTable { depth } => {
                write!(f, "The value after {depth} names of the path is no table.")
            }
            Self::StaleTable => f.write_str("The id names no table of this story."),
            Self::NotDefined => f.write_str("There is no table of a definition there."),
        }
    }
}

impl core::error::Error for DefineError {}

/// A level as it is copied, and the fields that it has in the place of the ones that the levels after it hold there.
struct Level {
    fields: Arc<Fields>,
    replaced: Vec<Replaced>,
}

/// A field that a level has in the place of the one that a level after it holds.
#[derive(Clone)]
struct Replaced {
    path: FieldPath,
    /// Whether the copy of the level holds the field.
    is_copied: bool,
}

impl<H: Host> Vm<H> {
    /// Every kind and definition that a global of the story holds, and every definition that one of those lists, in that order.
    ///
    /// A level holds nil for a field, inside a block too, where a nearer level has a list, or another table that is no block, under the same name: that one takes its value and keeps its place. A block that a definition states in part is in its level with the fields that it states.
    ///
    /// ```
    /// use std::sync::Arc;
    ///
    /// use spark_corpus::{Case, CorpusHost};
    /// use spark_program::Program;
    /// use spark_vm::{Vm, VmOptions};
    ///
    /// let case = Case::read("instances-held-define", "leave-out-a-define-of-another-type-held-under-its-own-name")?;
    /// let program = Arc::new(Program::from_bytes(&case.program)?);
    /// let library = Arc::new(spark_stdlib::library());
    /// let (vm, _) = Vm::new(program, library, CorpusHost::new(), VmOptions::default())?;
    ///
    /// for define in vm.defines() {
    ///     assert_eq!(define.kind.is_none(), define.within.is_empty());
    ///     assert!(!define.levels.is_empty());
    /// }
    /// # Ok::<(), Box<dyn std::error::Error>>(())
    /// ```
    #[must_use]
    pub fn defines(&self) -> Vec<Define> {
        self.story.defines()
    }

    /// Names the kind or the definition that a table belongs to: the one that it is, or else the nearest that it inherits from, as an instance made with `new` inherits from the definition it was made from. `global` is the name of a global, and `path` the names of the fields that lead on from there, each read as a table's own.
    ///
    /// # Errors
    ///
    /// [`DefineError::UnknownGlobal`] where the story holds no such global, [`DefineError::NotTable`] where a name of the path leads to no table and more follow, and [`DefineError::NotDefined`] where the value that the path leads to is no table, or inherits from no definition within the 32 tables that a read of a field goes through.
    pub fn define_of(&self, global: &str, path: &[&str]) -> Result<DefineName, DefineError> {
        let story = &self.story;
        let slot = story.heap.find(global.as_bytes());
        let slot = slot.and_then(|name| story.globals.slot_of(name));
        let held = slot.and_then(|slot| story.globals.get(slot, &story.heap));
        let mut value = held.ok_or(DefineError::UnknownGlobal)?;
        for (depth, field) in path.iter().enumerate() {
            let Value::Table(table) = value else {
                return Err(DefineError::NotTable { depth });
            };
            let key = story.heap.find(field.as_bytes()).map(Value::String);
            let held = key.and_then(|key| {
                let is_part = story.heap.is_block(table) || story.heap.changed(table).is_some();
                if is_part {
                    story.heap.field(table, key)
                } else {
                    story.heap.held(table, key)
                }
            });
            value = held.unwrap_or(Value::Nil);
        }
        let define = value.as_table().and_then(|table| story.define_above(table));
        define.ok_or(DefineError::NotDefined)
    }

    /// Names the kind or the definition that the table whose id is `table` belongs to, as [`Vm::define_of`] names that of a table a path leads to.
    ///
    /// # Errors
    ///
    /// [`DefineError::StaleTable`] for a stale id, and [`DefineError::NotDefined`] for a table that inherits from no definition.
    pub fn define_of_table(&self, table: TableRefId) -> Result<DefineName, DefineError> {
        let story = &self.story;
        let table = story.refs.table(&story.heap, table);
        let table = table.ok_or(DefineError::StaleTable)?;
        story.define_above(table).ok_or(DefineError::NotDefined)
    }
}

impl Story {
    /// The bytes of `name`.
    fn name_bytes(&self, name: StringId) -> Box<[u8]> {
        self.heap.string(name).unwrap_or_default().into()
    }

    /// The names of the kind or the definition `table`.
    fn define_name(&self, table: TableId) -> Option<DefineName> {
        let own = self.heap.defined(table)?;
        Some(DefineName {
            kind: own.kind.map(|kind| self.name_bytes(kind)),
            name: self.name_bytes(own.name),
        })
    }

    /// The names of the kind or the definition that `table` is, or else of the nearest that it inherits from.
    fn define_above(&self, table: TableId) -> Option<DefineName> {
        self.define_name(self.heap.defined_above(table)?)
    }

    fn defines(&self) -> Vec<Define> {
        let mut listed: Vec<(TableId, Vec<Box<[u8]>>)> = Vec::new();
        let mut slot = self.globals.slot_after(None);
        while let Some(reached) = slot {
            slot = self.globals.slot_after(Some(reached));
            let Some(Value::Table(table)) = self.globals.get(reached, &self.heap) else {
                continue;
            };
            let Some(own) = self.heap.defined(table) else {
                continue;
            };
            list(&mut listed, table, None);
            for (key, member) in self.heap.own_entries(table) {
                let Value::Table(defined) = member else {
                    continue;
                };
                if self.heap.is_defined(member) && !self.heap.holds_definition(table, member, key) {
                    let is_own = self.heap.is_declared_under(table, member, key);
                    let within = is_own.then(|| self.name_bytes(own.name));
                    list(&mut listed, defined, within);
                }
            }
        }
        let mut kinds = BTreeMap::new();
        for (table, _) in &listed {
            if let Some(own) = self.heap.defined(*table)
                && own.kind.is_none()
            {
                kinds.insert(own.name, *table);
            }
        }
        let mut copies = BTreeMap::new();
        let defines = listed.into_iter().filter_map(|(table, within)| {
            let kind = self.heap.defined(table)?.kind;
            let kind = kind.and_then(|kind| kinds.get(&kind).copied());
            let DefineName { kind: of, name } = self.define_name(table)?;
            Some(Define {
                kind: of,
                name,
                within,
                levels: self.levels_of(table, kind, &mut copies),
            })
        });
        defines.collect()
    }

    /// The levels of `define`. The table of its own kind comes last where nothing leads to it.
    fn levels_of(
        &self,
        define: TableId,
        kind: Option<TableId>,
        copies: &mut BTreeMap<TableId, Level>,
    ) -> Vec<Arc<Fields>> {
        let mut levels = Vec::new();
        let mut replaced: Vec<Replaced> = Vec::new();
        let mut last = kind;
        let mut level = Some(define);
        while let Some(table) = level
            && levels.len() < MOST_ABOVE
        {
            if last == Some(table) {
                last = None;
            }
            let copy = copies.entry(table).or_insert_with(|| self.level(table));
            let mut fields = Arc::clone(&copy.fields);
            for Replaced { path, is_copied } in &replaced {
                if has_field(&fields, path) {
                    take_field(Arc::make_mut(&mut fields), path, *is_copied);
                }
            }
            levels.push(fields);
            replaced.extend(copy.replaced.iter().cloned());
            level = self.heap.inherited_from(table).or(last);
        }
        levels
    }

    /// The copy of what `table` gives the tables that inherit from it, without the definitions it lists.
    fn level(&self, table: TableId) -> Level {
        let above = self.heap.inherited_from(table);
        let mut entries = self.heap.inherited_entries(table);
        entries.retain(|(key, field)| {
            !self.heap.is_defined(*field) || self.heap.is_definition_field(table, *field, *key)
        });
        let fields = self.heap.copy_fields(table, &entries, above);
        let replaced = above.map_or_else(Vec::new, |above| self.replaced_fields(table, above));
        let replaced = replaced.into_iter().map(|path| Replaced {
            is_copied: has_field(&fields, &path),
            path,
        });
        Level {
            replaced: replaced.collect(),
            fields: Arc::new(fields),
        }
    }

    /// Whether `value` is a table that takes the place of `held`, another one.
    fn replaces(&self, value: Value, held: Option<Value>) -> bool {
        matches!((value, held), (Value::Table(table), Some(Value::Table(held))) if table != held)
            && !self.heap.is_defined(value)
    }

    /// The fields of `table` that take the place of a table that `above` holds or inherits there, inside its blocks too. A field whose key no map holds an entry under is in no level, so it is not among them.
    fn replaced_fields(&self, table: TableId, above: TableId) -> Vec<FieldPath> {
        let mut paths = Vec::new();
        for (key, value) in self.heap.inherited_entries(table) {
            let held = self.heap.field(above, key);
            if !self.replaces(value, held) {
                continue;
            }
            let Value::Table(block) = value else {
                continue;
            };
            match self.heap.continues(block, held) {
                None => paths.extend(self.under(key, Vec::new())),
                Some(source) => {
                    let compared = Compared {
                        record: block,
                        source,
                        changes: None,
                    };
                    let inner = self.replaced_within(compared, 0).into_iter();
                    paths.extend(inner.filter_map(|path| self.under(key, path)));
                }
            }
        }
        paths
    }

    /// The fields of the table that `compared` compares that take the place of a table of what it changes.
    fn replaced_within(&self, compared: Compared, depth: usize) -> Vec<FieldPath> {
        let mut paths = Vec::new();
        for change in self.heap.field_changes(compared) {
            if let Some(within) = change.within
                && depth < MOST_ABOVE
            {
                let inner = self.replaced_within(within, depth.saturating_add(1));
                let inner = inner.into_iter();
                paths.extend(inner.filter_map(|path| self.under(change.key, path)));
            } else if self.replaces(change.value, self.heap.field(compared.source, change.key)) {
                paths.extend(self.under(change.key, Vec::new()));
            }
        }
        paths
    }

    /// `path` inside the field `key`, or `None` for a key that no map holds an entry under.
    fn under(&self, key: Value, path: FieldPath) -> Option<FieldPath> {
        let mut whole = Vec::from([self.heap.key_name(key)?]);
        whole.extend(path);
        Some(whole)
    }
}

/// Lists `table` once, and adds `within` to the names of the kinds that list it.
fn list(listed: &mut Vec<(TableId, Vec<Box<[u8]>>)>, table: TableId, within: Option<Box<[u8]>>) {
    let place = listed.iter().position(|(held, _)| *held == table);
    let place = place.unwrap_or_else(|| {
        listed.push((table, Vec::new()));
        listed.len().saturating_sub(1)
    });
    if let (Some((_, names)), Some(within)) = (listed.get_mut(place), within)
        && !names.contains(&within)
    {
        names.push(within);
    }
}

/// Whether `fields` has the field that `path` leads to.
fn has_field(fields: &Fields, path: &[Box<[u8]>]) -> bool {
    let Some((name, rest)) = path.split_first() else {
        return false;
    };
    let field = fields.iter().find(|(held, _)| held == name);
    match field {
        None => false,
        Some(_) if rest.is_empty() => true,
        Some((_, SurfaceValue::Map(inner))) => has_field(inner, rest),
        Some(_) => false,
    }
}

/// Takes the value of the field that `path` leads to out of `fields`, and leaves nil in its place where `keeps_place`.
fn take_field(fields: &mut Fields, path: &[Box<[u8]>], keeps_place: bool) {
    let Some((name, rest)) = path.split_first() else {
        return;
    };
    if rest.is_empty() && !keeps_place {
        fields.retain(|(held, _)| held != name);
        return;
    }
    let Some((_, field)) = fields.iter_mut().find(|(held, _)| held == name) else {
        return;
    };
    if rest.is_empty() {
        *field = SurfaceValue::Nil;
    } else if let SurfaceValue::Map(inner) = field {
        take_field(inner, rest, keeps_place);
    }
}

impl fmt::Display for DefineName {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if let Some(kind) = &self.kind {
            write!(f, "{}.", String::from_utf8_lossy(kind))?;
        }
        f.write_str(&String::from_utf8_lossy(&self.name))
    }
}
