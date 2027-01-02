//! The names a case gives what a VM names by an id, and the saves the VM wrote.
//!
//! An id belongs to one VM, so a record names a snapshot, a table or a function in its place, as Running a case of `corpus/README.md` says: by the name an earlier record gave the same one, and otherwise by the one its step proposes. A name stands for one of them from then on, whether or not the VM keeps it.

use alloc::collections::BTreeMap;

use serde_json::{Map, Value, json};
use spark_program::Address;
use spark_vm::refs::{FunctionId, TableRefId};
use spark_vm::{Menu, RunResult, SnapshotId, Stop, WatchedCapture};

use crate::case::Positions;
use crate::track::ChangedSets;

/// Every name that the records of a case gave so far.
#[derive(Debug, Default)]
pub(crate) struct Names {
    /// Those of snapshots.
    pub(crate) snapshots: SnapshotNames,
    /// Those of tables and functions.
    pub(crate) refs: RefNames,
    /// The changed sets that the case took.
    pub(crate) changed: ChangedSets,
    /// Those of digests.
    pub(crate) digests: BTreeMap<u64, String>,
    /// The decision that each position stands for.
    pub(crate) decisions: DecisionPlaces,
    /// The texts of the saves that the case holds and of those that the VM wrote.
    pub(crate) saves: BTreeMap<String, String>,
    /// What the steps that wrote those saves said of the watches.
    pub(crate) watched: BTreeMap<String, Vec<WatchedCapture>>,
    /// The number of each thread that the latest `threads` step listed.
    pub(crate) threads: Vec<u32>,
    /// The `form:` keys that the VM gave, by the names of the steps that asked for them.
    pub(crate) forms: BTreeMap<String, String>,
}

impl Names {
    /// Forgets what names an id, for a VM that gives its own. A save and a `form:` key are text, which any VM reads, and what was said of the watches goes with the save.
    pub(crate) fn begin_vm(&mut self) {
        let Self {
            saves,
            watched,
            forms,
            ..
        } = core::mem::take(self);
        *self = Self {
            saves,
            watched,
            forms,
            ..Self::default()
        };
    }
}

/// The position that a record writes for the site of a menu that shows before the story executed anything.
pub(crate) const BEFORE_ANYTHING: &str = "start";

/// The address that each position stood for where a record last wrote it for a decision, which is what a verdict names by it. A menu's site is `None` where the story had executed nothing.
#[derive(Debug, Default)]
pub(crate) struct DecisionPlaces(BTreeMap<String, Option<Address>>);

impl DecisionPlaces {
    /// Notes that a record wrote the position of `address` for a decision.
    pub(crate) fn note(&mut self, address: Option<Address>, positions: &Positions) {
        let position = match address {
            Some(address) => positions.of(address),
            None => Some(BEFORE_ANYTHING),
        };
        if let Some(position) = position {
            self.0.insert(position.to_owned(), address);
        }
    }

    /// Notes the site and the choices of `menu`.
    pub(crate) fn note_menu(&mut self, menu: &Menu, positions: &Positions) {
        self.note(menu.site, positions);
        for choice in &menu.choices {
            self.note(Some(choice.address), positions);
        }
    }

    /// Notes each decision that the record of a run writes.
    pub(crate) fn note_run(&mut self, run: &RunResult, positions: &Positions) {
        match &run.stop {
            Stop::Choices { menu } | Stop::Chose { menu, .. } => self.note_menu(menu, positions),
            Stop::Decision { site, raised, .. } => {
                for address in [site].into_iter().chain(raised) {
                    self.note(Some(*address), positions);
                }
            }
            Stop::Beat { .. }
            | Stop::Ended { .. }
            | Stop::StepLimit
            | Stop::DepthLimit
            | Stop::Breakpoint
            | Stop::Left { .. } => {}
        }
        for condition in &run.conditions {
            self.note(Some(condition.site), positions);
        }
    }

    /// Forgets every position, as an update of the program does, which gives its addresses anew.
    pub(crate) fn forget(&mut self) {
        self.0.clear();
    }

    /// The address that `position` stands for in a verdict, or nothing where no record wrote it for a decision.
    pub(crate) fn find(&self, position: &str) -> Option<Option<Address>> {
        self.0.get(position).copied()
    }
}

/// Each snapshot that a record named, with its name.
#[derive(Debug, Default)]
pub(crate) struct SnapshotNames {
    names: BTreeMap<SnapshotId, String>,
}

impl SnapshotNames {
    /// The name of `snapshot`, which is `proposed` from now on where no record named it.
    pub(crate) fn name(&mut self, snapshot: SnapshotId, proposed: &str) -> String {
        let name = self.names.entry(snapshot);
        name.or_insert_with(|| proposed.to_owned()).clone()
    }

    /// The snapshot that a record named `name`, or `None` where none did.
    pub(crate) fn find(&self, name: &str) -> Option<SnapshotId> {
        let named = self.names.iter().find(|(_, held)| *held == name);
        named.map(|(snapshot, _)| *snapshot)
    }

    /// The names of those of `snapshots` that a record named, in order.
    pub(crate) fn known(&self, snapshots: &[SnapshotId]) -> Vec<&str> {
        let named = snapshots
            .iter()
            .filter_map(|snapshot| self.names.get(snapshot));
        let mut named: Vec<&str> = named.map(String::as_str).collect();
        named.sort_unstable();
        named
    }
}

/// Each table and each function that a record named, with its name.
#[derive(Debug, Default)]
pub(crate) struct RefNames {
    tables: BTreeMap<TableRefId, String>,
    functions: BTreeMap<FunctionId, String>,
}

/// Names what the record of one step holds that no record named yet: the first is the step's stem and `-1`, the next the stem and `-2`.
#[derive(Debug)]
pub(crate) struct RefNamer<'names> {
    names: &'names mut RefNames,
    stem: &'names str,
    given: usize,
}

impl RefNames {
    /// Names what the record of the step that calls itself `stem` holds.
    pub(crate) const fn namer<'names>(&'names mut self, stem: &'names str) -> RefNamer<'names> {
        RefNamer {
            names: self,
            stem,
            given: 0,
        }
    }

    /// The table that a record named `name`, or `None` where none did.
    pub(crate) fn find_table(&self, name: &str) -> Option<TableRefId> {
        let named = self.tables.iter().find(|(_, held)| *held == name);
        named.map(|(table, _)| *table)
    }

    /// The function that a record named `name`, or `None` where none did.
    pub(crate) fn find_function(&self, name: &str) -> Option<FunctionId> {
        let named = self.functions.iter().find(|(_, held)| *held == name);
        named.map(|(function, _)| *function)
    }

    /// Names the one table among `tables` that no record named `name`, or gives `None` where there are several or none.
    pub(crate) fn name_only_new(&mut self, tables: &[TableRefId], name: &str) -> Option<()> {
        let unnamed = tables
            .iter()
            .filter(|table| !self.tables.contains_key(table));
        let unnamed: Vec<TableRefId> = unnamed.copied().collect();
        let [table] = unnamed[..] else {
            return None;
        };
        self.tables.insert(table, name.to_owned());
        Some(())
    }

    /// `globals` and `tables` as a set of reads or of writes, as a record writes one: their names, each list in order, and how many of the tables no record named.
    pub(crate) fn set(&self, globals: &[Box<[u8]>], tables: &[TableRefId]) -> Map<String, Value> {
        let globals = globals.iter().map(|name| String::from_utf8_lossy(name));
        let mut globals: Vec<_> = globals.collect();
        globals.sort_unstable();
        let named = tables.iter().filter_map(|table| self.tables.get(table));
        let mut named: Vec<&str> = named.map(String::as_str).collect();
        named.sort_unstable();
        let other = tables.len() - named.len();
        let fields = [
            ("globals", json!(globals)),
            ("tables", json!(named)),
            ("otherTables", json!(other)),
        ];
        let fields = fields.map(|(name, value)| (name.to_owned(), value));
        fields.into_iter().collect()
    }
}

impl RefNamer<'_> {
    /// The name of `table`.
    pub(crate) fn table(&mut self, table: TableRefId) -> String {
        let name = self.names.tables.entry(table);
        name.or_insert_with(|| next_name(self.stem, &mut self.given))
            .clone()
    }

    /// The name of `function`.
    pub(crate) fn function(&mut self, function: FunctionId) -> String {
        let name = self.names.functions.entry(function);
        name.or_insert_with(|| next_name(self.stem, &mut self.given))
            .clone()
    }
}

/// The name after the `given` names of `stem`.
fn next_name(stem: &str, given: &mut usize) -> String {
    *given += 1;
    format!("{stem}-{given}")
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};
    use spark_vm::SnapshotId;

    use spark_vm::refs::{FunctionId, TableRefId};

    use super::{RefNames, SnapshotNames};

    #[test]
    fn a_snapshot_keeps_the_first_name_a_record_gave_it() {
        let [first, second, third] = [1, 2, 3].map(|bits| SnapshotId::from_bits(bits).unwrap());
        let mut names = SnapshotNames::default();

        assert_eq!(names.name(second, "b"), "b");
        assert_eq!(names.name(first, "a"), "a");
        assert_eq!(names.name(second, "c"), "b");

        assert_eq!(names.find("b"), Some(second));
        assert_eq!(names.find("c"), None);
        assert_eq!(names.known(&[second, third, first]), ["a", "b"]);
    }

    #[test]
    fn a_table_and_a_function_are_named_by_the_step_whose_record_first_holds_them() {
        let [first, second, third] = [1, 2, 3].map(|bits| TableRefId::from_bits(bits).unwrap());
        let function = FunctionId::from_bits(1).unwrap();
        let mut names = RefNames::default();

        let mut namer = names.namer("a");
        assert_eq!(namer.table(second), "a-1");
        assert_eq!(namer.function(function), "a-2");
        assert_eq!(namer.table(second), "a-1");
        let mut namer = names.namer("b");
        assert_eq!(namer.function(function), "a-2");
        assert_eq!(namer.table(first), "b-1");

        let globals = [b"y"[..].into(), b"x"[..].into()];
        assert_eq!(
            Value::Object(names.set(&globals, &[first, third, second])),
            json!({ "globals": ["x", "y"], "tables": ["a-1", "b-1"], "otherTables": 1 })
        );
    }
}
