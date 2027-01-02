//! Performing the steps that read and change what a story holds by the keys an editor names it with.
//!
//! [`perform`] writes what each such operation returned as the record `corpus/README.md` gives it. A `form:` key is the VM's own text, so a case names one by the step that asked for it, and a record names a change that was skipped the way its step named it, which [`Changes`] keeps.

use serde_json::{Map, Value, json};
use spark_vm::{
    DefineError, DefineName, Literal, ReseedError, Save, SaveValue, SaveValues, SavedFrame,
    SkipReason, SkippedValue, SurfaceValue, Vm,
};

use crate::case::Positions;
use crate::host::CorpusHost;
use crate::names::Names;
use crate::play::literal;
use crate::record::{self, Unplaced};

/// The changes that a step gives, and how it named each.
pub(crate) struct Changes {
    /// The changes, each with the text of its key.
    pub(crate) values: Vec<SaveValue>,
    /// Whether each was named as `key` or as `form`, and the name.
    named: Vec<(&'static str, String)>,
}

impl Changes {
    /// Reads the changes `changes` of a step, or gives `None` where one names a form that no record gave or holds a value that is no literal.
    pub(crate) fn read(changes: &Value, names: &Names) -> Option<Self> {
        let (mut values, mut named) = (Vec::new(), Vec::new());
        for change in changes.as_array()? {
            let text = |field: &str| change.get(field).and_then(Value::as_str);
            let (field, name, key) = match text("key") {
                Some(key) => ("key", key, key),
                None => (
                    "form",
                    text("form")?,
                    names.forms.get(text("form")?)?.as_str(),
                ),
            };
            let value = literal(change.get("value")?)?;
            let key = key.to_owned();
            values.push(SaveValue { key, value });
            named.push((field, name.to_owned()));
        }
        Some(Self { values, named })
    }

    /// The record of those that the VM skipped. Each is the first change after the one before it that has its key.
    pub(crate) fn skipped(&self, skipped: &[SkippedValue]) -> Value {
        let mut changes = self.values.iter().zip(&self.named);
        let skipped = skipped.iter().map(|skipped| {
            let change = changes.find(|(change, _)| change.key == skipped.key);
            let (field, name) =
                change.map_or(("key", &skipped.key), |(_, named)| (named.0, &named.1));
            let reason = match skipped.reason {
                SkipReason::UnknownKey => "unknownKey",
                SkipReason::WrongType => "wrongType",
            };
            json!({ (field): name, "reason": reason })
        });
        skipped.collect()
    }
}

/// Performs a step that names the operation `op` and writes its record, or gives `None` for any other step and for one with an argument this runner does not read.
pub(crate) fn perform(
    positions: &Positions,
    vm: &mut Vm<CorpusHost>,
    names: &mut Names,
    op: &str,
    step: &Value,
) -> Option<Result<Value, Unplaced>> {
    let text = |field: &str| step.get(field).and_then(Value::as_str);
    Some(Ok(match op {
        "reseed" => match vm.reseed(step.get("seed")?.as_i64()?) {
            Ok(()) => json!({ "op": op, "ok": true }),
            Err(error) => {
                let kind = match error {
                    ReseedError::Touched => "touched",
                    ReseedError::Drawn => "drawn",
                };
                json!({ "op": op, "ok": false, "failure": { "kind": kind } })
            }
        },
        "saveValues" => return Some(listed(vm.save_values(), positions)),
        "applySaveValues" => {
            let changes = Changes::read(step.get("changes")?, names)?;
            let skipped = vm.apply_save_values(&changes.values);
            json!({ "op": op, "skipped": changes.skipped(&skipped) })
        }
        "loadSaveValues" => {
            let save = Save::parse(names.saves.get(text("save")?)?);
            match save.and_then(|save| vm.load_save_values(&save)) {
                Ok(()) => json!({ "op": op, "ok": true }),
                Err(error) => record::refused_save(op, &error),
            }
        }
        "savedKey" => {
            let form = vm.saved_key(text("key")?);
            let found = form.is_some();
            let name = text("as")?.to_owned();
            names.forms.extend(form.map(|form| (name, form)));
            json!({ "op": op, "found": found })
        }
        "placeSavedKey" => {
            let form = names.forms.get(text("form")?)?;
            json!({ "op": op, "key": vm.place_saved_key(form) })
        }
        "defineOf" => {
            let define = if let Some(table) = text("table") {
                vm.define_of_table(names.refs.find_table(table)?)
            } else {
                let path = step.get("path")?.as_array()?.iter().map(Value::as_str);
                let path: Vec<&str> = path.collect::<Option<_>>()?;
                let (global, fields) = path.split_first()?;
                vm.define_of(global, fields)
            };
            defined(&define)
        }
        _ => return None,
    }))
}

/// The record of a `defineOf` step.
fn defined(define: &Result<DefineName, DefineError>) -> Value {
    let name = |name: &[u8]| String::from_utf8_lossy(name).into_owned();
    let failure = match define {
        Ok(define) => {
            return json!({
                "op": "defineOf",
                "ok": true,
                "type": define.kind.as_deref().map(name),
                "name": name(&define.name),
            });
        }
        Err(DefineError::UnknownGlobal) => json!({ "kind": "unknownGlobal" }),
        Err(DefineError::StaleTable) => json!({ "kind": "staleTable" }),
        Err(DefineError::NotTable { depth }) => json!({ "kind": "notTable", "depth": depth }),
        Err(DefineError::NotDefined) => json!({ "kind": "notDefined" }),
    };
    json!({ "op": "defineOf", "ok": false, "failure": failure })
}

/// The record of a `saveValues` step, its values in the order of their keys.
fn listed(listed: SaveValues, positions: &Positions) -> Result<Value, Unplaced> {
    let mut values = listed.values;
    values.sort_by(|one, other| one.key.encode_utf16().cmp(other.key.encode_utf16()));
    let values = values
        .iter()
        .map(|held| json!({ "key": held.key, "value": plain(&held.value) }));
    let values: Vec<Value> = values.collect();
    let frames = listed.frames.iter().map(|frame| framed(frame, positions));
    let frames = frames.collect::<Result<Vec<_>, _>>()?;
    Ok(json!({ "op": "saveValues", "values": values, "frames": frames }))
}

/// A frame as a record writes it.
fn framed(frame: &SavedFrame, positions: &Positions) -> Result<Value, Unplaced> {
    let scopes = frame.scopes.iter().map(|scope| {
        let locals = scope.iter().map(|local| {
            let mut record = Map::from_iter([("name".to_owned(), json!(local.name))]);
            let value = local.value.as_ref().map(plain);
            record.extend(value.map(|value| ("value".to_owned(), value)));
            Value::Object(record)
        });
        locals.collect::<Value>()
    });
    let links = frame
        .links
        .iter()
        .map(|link| json!({ "name": link.name, "frame": link.frame, "scope": link.scope }));
    Ok(json!({
        "flow": frame.flow,
        "address": record::optional_position(frame.address, positions)?,
        "scopes": scopes.collect::<Value>(),
        "scopeFlows": frame.scope_flows,
        "links": links.collect::<Value>(),
    }))
}

/// A literal as a record writes it.
fn plain(value: &Literal) -> Value {
    let table = match value {
        Literal::Nil => return Value::Null,
        Literal::Bool(boolean) => return json!(boolean),
        Literal::Number(number) => return record::value(&SurfaceValue::Number(*number)),
        Literal::String(string) => return json!(String::from_utf8_lossy(string)),
        Literal::Table(table) => table,
    };
    let entries = table.entries.iter().map(|entry| {
        let mut record = Map::new();
        if let Some(key) = &entry.key {
            record.insert("key".to_owned(), plain(key));
        }
        record.insert("value".to_owned(), plain(&entry.value));
        Value::Object(record)
    });
    let entries = entries.collect::<Value>();
    if table.partial {
        json!({ "entries": entries, "partial": true })
    } else {
        json!({ "entries": entries })
    }
}
