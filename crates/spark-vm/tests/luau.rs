//! Tables, number text and operators held to what the official Luau VM does.
//!
//! The cases are under `packages/sparkdown/test/rust-vm/luau`, recorded from the official Luau VM by `node packages/sparkdown/scripts/recordLuauFixtures.ts`. A table rule case is a list of operations on one table, and each line it expects is what Luau printed for them. A number text case is the bits of a number and the text Luau writes for it. A number read case is the bytes of a text, in hex, and the bits of the number `tonumber` reads it as, or `nil`, or `nan` for a number that is none. An operator rule case is an operator, its operands and what Luau gives for them, after `=`, or the error it raises, after `!`; a power whose exponent is 2, 0.5 or 3 is recorded with the exponent written out in the script, which is where Luau computes it by a multiplication or a square root. `luauOracle.test.ts`, beside the cases, holds them to the official VM, and this file holds the Rust VM to them.

extern crate alloc;

#[cfg(test)]
mod luau {
    use alloc::sync::Arc;
    use core::cmp::Ordering;

    use spark_corpus::{Code, CorpusHost, Function, Packed, Statement};
    use spark_program::{IntrinsicOp, Program};
    use spark_vm::heap::{Heap, Table, TableId};
    use spark_vm::num::{number_text, read_number};
    use spark_vm::value::{SurfaceValue, Value};
    use spark_vm::{CallError, Vm};

    const TABLE_RULES: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/sparkdown/test/rust-vm/luau/tableRules.txt"
    ));

    const NUMBER_TEXT: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/sparkdown/test/rust-vm/luau/numberText.txt"
    ));

    const NUMBER_READ: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/sparkdown/test/rust-vm/luau/numberRead.txt"
    ));

    const OPERATOR_RULES: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/sparkdown/test/rust-vm/luau/operatorRules.txt"
    ));

    /// One table rule case: its title, its operations and the lines Luau printed for them.
    struct Case<'file> {
        title: &'file str,
        ops: Vec<&'file str>,
        outputs: Vec<&'file str>,
    }

    fn cases() -> Vec<Case<'static>> {
        let mut cases: Vec<Case<'static>> = Vec::new();
        for line in TABLE_RULES.lines().filter(|line| !line.is_empty()) {
            if let Some(title) = line.strip_prefix("case ") {
                cases.push(Case {
                    title,
                    ops: Vec::new(),
                    outputs: Vec::new(),
                });
            } else if let Some(output) = line.strip_prefix("= ") {
                cases.last_mut().unwrap().outputs.push(output);
            } else {
                cases.last_mut().unwrap().ops.push(line);
            }
        }
        cases
    }

    /// The table a case's operations act on, and the four tables its `t:1` to `t:4` name.
    struct Play {
        heap: Heap,
        named: Vec<TableId>,
        table: Option<TableId>,
        printed: Vec<String>,
    }

    impl Play {
        fn new() -> Self {
            let mut heap = Heap::new();
            let named = (0..4).map(|_| heap.new_table(Table::new())).collect();
            Self {
                heap,
                named,
                table: None,
                printed: Vec::new(),
            }
        }

        fn value(&mut self, token: &str) -> Value {
            match token {
                "nil" => Value::Nil,
                "true" => Value::Bool(true),
                "false" => Value::Bool(false),
                "nan" => Value::Number(f64::NAN),
                "inf" => Value::Number(f64::INFINITY),
                "-inf" => Value::Number(f64::NEG_INFINITY),
                _ => {
                    if let Some(text) = token.strip_prefix("s:") {
                        Value::String(self.heap.intern(text.as_bytes()))
                    } else if let Some(number) = token.strip_prefix("t:") {
                        Value::Table(self.named[number.parse::<usize>().unwrap() - 1])
                    } else {
                        Value::Number(token.parse().unwrap())
                    }
                }
            }
        }

        fn shown(&self, value: Value) -> String {
            if let Value::Bool(boolean) = value {
                boolean.to_string()
            } else if let Value::Number(number) = value {
                number_text(number)
            } else if let Value::String(string) = value {
                let text = String::from_utf8_lossy(self.heap.string(string).unwrap());
                format!("s:{text}")
            } else if let Value::Table(table) = value {
                format!("t:{}", self.place(table) + 1)
            } else {
                assert!(
                    value.is_nil(),
                    "{value:?} is no value a table rule case holds"
                );
                "nil".to_owned()
            }
        }

        fn place(&self, table: TableId) -> usize {
            let place = self.named.iter().position(|named| *named == table);
            place.unwrap()
        }

        fn table(&self) -> TableId {
            self.table.unwrap()
        }

        fn length(&mut self) -> usize {
            let table = self.table();
            self.heap.length(table).unwrap()
        }

        fn set(&mut self, key: Value, value: Value) -> Result<(), String> {
            let table = self.table();
            let mut written = self.heap.table_mut(table);
            let written = written.as_mut().map_err(|error| error.to_string())?;
            written.set(key, value).map_err(|error| error.to_string())
        }

        fn print_failure(&mut self, done: Result<(), String>) {
            if let Err(message) = done {
                self.printed.push(format!("! {message}"));
            }
        }

        fn keys(&self) -> String {
            let held = self.heap.table(self.table()).unwrap();
            let mut keys: Vec<Value> = held.entries().map(|(key, _)| key).collect();
            keys.sort_by(|left, right| self.order(*left, *right));
            if keys.is_empty() {
                "-".to_owned()
            } else {
                let shown: Vec<String> = keys.into_iter().map(|key| self.shown(key)).collect();
                shown.join(" ")
            }
        }

        fn order(&self, left: Value, right: Value) -> Ordering {
            let rank = |value: Value| {
                [
                    matches!(value, Value::Number(_)),
                    matches!(value, Value::String(_)),
                    matches!(value, Value::Bool(_)),
                ]
                .iter()
                .position(|is| *is)
            };
            match (left, right) {
                (Value::Number(left), Value::Number(right)) => left.partial_cmp(&right).unwrap(),
                (Value::String(left), Value::String(right)) => {
                    self.heap.string(left).cmp(&self.heap.string(right))
                }
                (Value::Bool(left), Value::Bool(right)) => left.cmp(&right),
                (Value::Table(left), Value::Table(right)) => {
                    self.place(left).cmp(&self.place(right))
                }
                _ => rank(left).unwrap_or(3).cmp(&rank(right).unwrap_or(3)),
            }
        }

        fn sweep(&mut self) -> usize {
            let mut count = 0;
            let mut key = Value::Nil;
            while let Some((next, _)) = self.heap.table(self.table()).unwrap().next(key).unwrap() {
                count += 1;
                self.set(next, Value::Nil).unwrap();
                key = next;
            }
            count
        }

        fn list(&mut self, items: &[&str]) -> Table {
            let mut list = Table::with_capacity(items.len(), 0).unwrap();
            for (item, key) in items.iter().zip(1u32..) {
                let value = self.value(item);
                if !value.is_nil() {
                    list.set(Value::Number(f64::from(key)), value).unwrap();
                }
            }
            list
        }

        fn perform(&mut self, op: &str) {
            let tokens: Vec<&str> = op.split(' ').collect();
            match tokens.as_slice() {
                ["new"] => self.table = Some(self.heap.new_table(Table::new())),
                ["create", size] => {
                    let made = Table::with_capacity(size.parse().unwrap(), 0).unwrap();
                    self.table = Some(self.heap.new_table(made));
                }
                ["list", items @ ..] => {
                    let made = self.list(items);
                    self.table = Some(self.heap.new_table(made));
                }
                ["set", key, value] => {
                    let (key, value) = (self.value(key), self.value(value));
                    let done = self.set(key, value);
                    self.print_failure(done);
                }
                ["get", key] => {
                    let key = self.value(key);
                    let held = self.heap.table(self.table()).unwrap().get(key);
                    self.printed.push(self.shown(held));
                }
                ["len"] => {
                    let length = self.length();
                    self.printed.push(length.to_string());
                }
                ["next", key] => {
                    let key = self.value(key);
                    let line = match self.heap.table(self.table()).unwrap().next(key) {
                        Ok(Some((key, value))) => {
                            format!("{} {}", self.shown(key), self.shown(value))
                        }
                        Ok(None) => "nil".to_owned(),
                        Err(error) => format!("! {error}"),
                    };
                    self.printed.push(line);
                }
                ["push", value] => {
                    let (after, value) = (self.length() + 1, self.value(value));
                    self.set(Value::Number(after as f64), value).unwrap();
                }
                ["pop"] => {
                    let length = self.length();
                    if length > 0 {
                        self.set(Value::Number(length as f64), Value::Nil).unwrap();
                    }
                }
                ["sweep"] => {
                    let count = self.sweep();
                    self.printed.push(count.to_string());
                }
                ["keys"] => self.printed.push(self.keys()),
                ["freeze"] => {
                    let table = self.table();
                    self.heap.table_mut(table).unwrap().freeze();
                }
                ["clear"] => {
                    let table = self.table();
                    let done = match self.heap.table_mut(table) {
                        Ok(mut written) => {
                            written.clear();
                            Ok(())
                        }
                        Err(error) => Err(error.to_string()),
                    };
                    self.print_failure(done);
                }
                _ => panic!("{op:?} is no operation of a table rule case"),
            }
        }
    }

    #[test]
    fn a_table_does_what_the_official_luau_vm_does_for_every_recorded_case() {
        let cases = cases();
        assert!(cases.len() > 240, "{} cases", cases.len());

        for case in cases {
            let mut play = Play::new();
            for op in &case.ops {
                play.perform(op);
            }

            assert_eq!(play.printed, case.outputs, "{}", case.title);
        }
    }

    #[test]
    fn a_number_is_written_as_the_official_luau_vm_writes_it_for_every_recorded_number() {
        let mut count = 0;
        for line in NUMBER_TEXT.lines().filter(|line| !line.is_empty()) {
            let (bits, text) = line.split_once(' ').unwrap();
            let number = f64::from_bits(u64::from_str_radix(bits, 16).unwrap());

            assert_eq!(number_text(number), text, "{bits}");
            count += 1;
        }

        assert!(count > 4000, "{count} numbers");
    }

    #[test]
    fn the_text_luau_writes_for_a_number_reads_back_as_the_number() {
        for line in NUMBER_TEXT.lines().filter(|line| !line.is_empty()) {
            let (bits, text) = line.split_once(' ').unwrap();
            let number = f64::from_bits(u64::from_str_radix(bits, 16).unwrap());

            let read = read_number(text.as_bytes()).unwrap();

            if number.is_nan() {
                assert!(read.is_nan(), "{text}");
            } else {
                assert_eq!(read.to_bits(), number.to_bits(), "{text}");
            }
        }
    }

    /// The bytes a number read case writes in hex, where `-` is the text of no byte.
    fn bytes_of(hex: &str) -> Vec<u8> {
        if hex == "-" {
            return Vec::new();
        }
        let pairs = hex.as_bytes().chunks(2);
        let bytes = pairs.map(|pair| u8::from_str_radix(str::from_utf8(pair).unwrap(), 16));
        bytes.map(Result::unwrap).collect()
    }

    #[test]
    fn a_text_is_read_as_the_official_luau_vm_reads_it_for_every_recorded_text() {
        let mut count = 0;
        for line in NUMBER_READ.lines().filter(|line| !line.is_empty()) {
            let (text, recorded) = line.split_once(' ').unwrap();

            let read = match read_number(&bytes_of(text)) {
                None => "nil".to_owned(),
                Some(number) if number.is_nan() => "nan".to_owned(),
                Some(number) => format!("{:016x}", number.to_bits()),
            };

            assert_eq!(
                read,
                recorded,
                "{:?}",
                String::from_utf8_lossy(&bytes_of(text))
            );
            count += 1;
        }

        assert!(count > 900, "{count} texts");
    }

    fn operand(token: &str) -> Code {
        match token {
            "nil" => Code::Nil,
            "true" => Code::True,
            "false" => Code::False,
            "nan" => Code::Num(f64::NAN),
            "inf" => Code::Num(f64::INFINITY),
            "-inf" => Code::Num(f64::NEG_INFINITY),
            _ => {
                if let Some(text) = token.strip_prefix("s:") {
                    Code::str(text)
                } else if let Some(number) = token.strip_prefix("t:") {
                    Code::get(&format!("T{number}"))
                } else {
                    Code::Num(token.parse().unwrap())
                }
            }
        }
    }

    fn operator(name: &str) -> IntrinsicOp {
        match name {
            "add" => IntrinsicOp::Add,
            "sub" => IntrinsicOp::Subtract,
            "mul" => IntrinsicOp::Multiply,
            "div" => IntrinsicOp::Divide,
            "idiv" => IntrinsicOp::FloorDivide,
            "mod" => IntrinsicOp::Modulo,
            "pow" => IntrinsicOp::Power,
            "unm" => IntrinsicOp::Negate,
            "eq" => IntrinsicOp::Equal,
            "ne" => IntrinsicOp::NotEqual,
            "lt" => IntrinsicOp::Less,
            "le" => IntrinsicOp::LessOrEqual,
            "gt" => IntrinsicOp::Greater,
            "ge" => IntrinsicOp::GreaterOrEqual,
            "concat" => IntrinsicOp::Concat,
            "len" => IntrinsicOp::Length,
            "not" => IntrinsicOp::Not,
            _ => panic!("{name:?} is no operator of an operator rule case"),
        }
    }

    /// What an operator gives for its operands, as an operator rule case writes it: `= ` and the value, or `! ` and the message of the error.
    fn operated(name: &str, operands: &[&str]) -> String {
        let tables = Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::set("T1"),
            Code::MakeTable { pairs: 0 },
            Code::set("T2"),
        ]);
        let mut code: Vec<Code> = operands.iter().map(|token| operand(token)).collect();
        code.extend([Code::Intrinsic(operator(name)), Code::Return]);
        let mut story = Packed::new();
        story.function(Function::named("main").statements(&[tables, Statement::new(&code)]));
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let library = Arc::new(spark_stdlib::library());
        let (mut vm, _) = Vm::new(program, library, CorpusHost).unwrap();
        match vm.call("main", &[]) {
            Ok(called) => match called.values.as_slice() {
                [SurfaceValue::Nil] => "= nil".to_owned(),
                [SurfaceValue::Bool(boolean)] => format!("= {boolean}"),
                [SurfaceValue::Number(number)] => format!("= {}", number_text(*number)),
                [SurfaceValue::String(text)] => format!("= s:{}", String::from_utf8_lossy(text)),
                other => panic!("{name} gave {other:?}"),
            },
            Err(CallError::Raised { diagnostics, .. }) => {
                format!("! {}", diagnostics.last().unwrap().message)
            }
            Err(error) => panic!("{name}: {error}"),
        }
    }

    /// Whether two results are numbers one unit in the last place apart, which is how far a power computed by the VM's portable math library may stand from the one Luau's C library computes.
    fn is_within_one_place(given: &str, recorded: &str) -> bool {
        let number = |result: &str| {
            result
                .strip_prefix("= ")
                .and_then(|text| read_number(text.as_bytes()))
        };
        match (number(given), number(recorded)) {
            (Some(given), Some(recorded)) => given.to_bits().abs_diff(recorded.to_bits()) == 1,
            _ => false,
        }
    }

    #[test]
    fn an_operator_gives_what_the_official_luau_vm_gives_for_every_recorded_case() {
        let mut differences = Vec::new();
        let mut count = 0;
        for line in OPERATOR_RULES.lines().filter(|line| !line.is_empty()) {
            let at = line.find(" = ").or_else(|| line.find(" ! ")).unwrap();
            let (case, recorded) = line.split_at(at);
            let recorded = recorded.trim_start();
            let mut tokens = case.split(' ');
            let name = tokens.next().unwrap();
            let operands: Vec<&str> = tokens.collect();

            let given = operated(name, &operands);

            let near = name == "pow" && is_within_one_place(&given, recorded);
            if given != recorded && !near {
                differences.push(format!("{case}: {given}, and Luau {recorded}"));
            }
            count += 1;
        }

        assert_eq!(differences, Vec::<String>::new());
        assert!(count > 3000, "{count} cases");
    }
}
