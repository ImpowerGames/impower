//! The names a case gives a VM's snapshots and the saves it wrote.
//!
//! An id belongs to one VM, so a record names a snapshot in its place, as Running a case of `corpus/README.md` says: by the name an earlier record gave the same snapshot, and otherwise by the one its step proposes. A name stands for one snapshot from then on, whether or not the VM keeps the snapshot.

use alloc::collections::BTreeMap;

use spark_vm::SnapshotId;

/// Each snapshot that a record named, with its name.
#[derive(Debug, Default)]
pub(crate) struct SnapshotNames {
    names: BTreeMap<SnapshotId, String>,
}

/// What the steps of a case named.
#[derive(Debug, Default)]
pub(crate) struct Names {
    /// The snapshots.
    pub(crate) snapshots: SnapshotNames,
    /// The texts of the saves that the VM wrote.
    pub(crate) saves: BTreeMap<String, String>,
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

#[cfg(test)]
mod tests {
    use spark_vm::SnapshotId;

    use super::SnapshotNames;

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
}
