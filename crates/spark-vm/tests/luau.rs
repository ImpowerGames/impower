//! Tables, number text and operators held to what the official Luau VM does.
//!
//! The cases are under `packages/sparkdown/test/rust-vm/luau`, recorded from the official Luau VM by `node packages/sparkdown/scripts/recordLuauFixtures.ts`. A table rule case is a list of operations on one table, and each line it expects is what Luau printed for them. A number text case is the bits of a number and the text Luau writes for it. A number read case is the bytes of a text, in hex, and the bits of the number `tonumber` reads it as, or `nil`, or `nan` for a number that is none. An operator rule case is an operator, its operands and what Luau gives for them, after `=`, or the error it raises, after `!`; a power whose exponent is 2, 0.5 or 3 is recorded with the exponent written out in the script, which is where Luau computes it by a multiplication or a square root. `luauOracle.test.ts`, beside the cases, holds them to the official VM, and this file holds the Rust VM to them.
//!
//! An operand written `m:` and a name is one of a family of tables and userdata that have metatables, which each case makes anew. The handlers of a metatable note each call they take, with its arguments, and a case holds those calls in order after `|`, so that it shows which handler an operator asked, with what, and what the operator made of its answer. Beside the operators, a case reads an entry (`index`), writes one (`newindex`), calls a value (`call`), and calls a method of it that no library has (`method`) or one named as a built-in method is (`gsub`).

extern crate alloc;

#[cfg(test)]
mod luau {
    use alloc::sync::Arc;
    use core::cell::Cell;
    use core::cmp::Ordering;

    use spark_corpus::{Code, CorpusHost, Function, Packed, Statement};
    use spark_program::{CalleePlace, IntrinsicOp, NativeForm, Program, ReceiverPlace};
    use spark_vm::heap::{Heap, Table, TableId};
    use spark_vm::native::{Builtin, NativeContext, NativeFault};
    use spark_vm::num::{number_text, read_number};
    use spark_vm::value::{SurfaceValue, Value};
    use spark_vm::{CallError, Vm, VmOptions};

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

    /// The events a metatable of the family answers, by the key each is held under without its underscores.
    const EVENTS: [&str; 17] = [
        "add", "sub", "mul", "div", "idiv", "mod", "pow", "unm", "concat", "len", "eq", "lt", "le",
        "index", "newindex", "call", "namecall",
    ];

    std::thread_local! {
        /// Each call a handler of the family took since the case began, in order, as a case writes it.
        static CALLS: Cell<Vec<String>> = const { Cell::new(Vec::new()) };
        /// The tables, userdata and functions a case names, each with its name.
        static NAMED: Cell<Vec<(Value, String)>> = const { Cell::new(Vec::new()) };
    }

    /// The values the case that is playing names, each with its name.
    fn names() -> Vec<(Value, String)> {
        let named = NAMED.take();
        NAMED.set(named.clone());
        named
    }

    /// The handlers the family's metatables hold, each by the name its calls are noted under: every event of the sets `A` and `B`, the `__lt` of the set `D`, the `__call` of the table that stands for every event of the set `K`, and the method that the `__index` of the set `A` gives.
    fn handler_tags() -> Vec<String> {
        let sets = ["A", "B"].iter();
        let mut tags: Vec<String> = sets
            .flat_map(|set| EVENTS.iter().map(move |event| format!("{set}.{event}")))
            .collect();
        tags.extend(["D.lt", "K.call", "A.method"].map(str::to_owned));
        tags
    }

    /// The name of the script's function that is the handler `tag`.
    fn handler_name(tag: &str) -> String {
        tag.replace('.', "_")
    }

    /// How a case writes `value`: by its name where it has one, and otherwise as a table rule case writes it.
    fn shown(context: &NativeContext<'_>, value: Value) -> String {
        let mut named = names().into_iter();
        let name = named.find(|(held, _)| *held == value);
        match (name.map(|(_, name)| name), value) {
            (Some(name), _) => name,
            (None, Value::Nil | Value::Void) => "nil".to_owned(),
            (None, Value::Bool(boolean)) => boolean.to_string(),
            (None, Value::Number(number)) => number_text(number),
            (None, Value::String(_)) => {
                let bytes = context.bytes(value).unwrap();
                format!("s:{}", String::from_utf8_lossy(bytes))
            }
            (None, other) => panic!("{other:?} is no value an operator rule case holds"),
        }
    }

    /// `note(tag, ...)`: notes a call of the handler `tag` with its arguments, and returns what that handler answers.
    fn note(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let tag = String::from_utf8_lossy(context.bytes(context.value(0)).unwrap()).into_owned();
        let given = (1..context.arguments()).map(|slot| shown(context, context.value(slot)));
        let given = given.collect::<Vec<_>>().join(",");
        let mut calls = CALLS.take();
        calls.push(format!("{tag}({given})"));
        CALLS.set(calls);
        let answers: Vec<Value> = match tag.split_once('.').unwrap() {
            ("A", "eq" | "lt" | "le") => vec![Value::Number(1.0)],
            ("D", "lt") => vec![Value::Bool(false)],
            (_, "eq" | "lt" | "le" | "newindex") | ("B", "index") => Vec::new(),
            ("A", "len") => vec![Value::Number(42.0)],
            ("B", "len") => vec![context.string(b"long")?],
            ("A", "index") => vec![named("f:A.method")],
            ("K", "call") => vec![Value::Number(7.0)],
            ("A", "method") => vec![context.string(tag.as_bytes())?],
            ("A", _) => vec![context.string(tag.as_bytes())?, Value::Number(99.0)],
            _ => vec![Value::Bool(false)],
        };
        for answer in &answers {
            context.push(*answer);
        }
        Ok(answers.len())
    }

    /// The value a case names `name`.
    fn named(name: &str) -> Value {
        let mut named = names().into_iter();
        let found = named.find(|(_, held)| held == name);
        found.map(|(value, _)| value).unwrap()
    }

    /// `shown(value)`: returns how a case writes the value.
    fn shows(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let text = shown(context, context.value(0));
        let text = context.string(text.as_bytes())?;
        context.push(text);
        Ok(1)
    }

    /// The method `gsub` as the library holds it, which no case of the family reaches.
    fn built_in(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let answer = context.string(b"built in")?;
        context.push(answer);
        Ok(1)
    }

    /// A table the function keeps in a slot, holding `entries`, with the metatable `metatable` where one is given.
    fn kept(
        context: &mut NativeContext<'_>,
        entries: &[(String, Value)],
        metatable: Option<TableId>,
    ) -> Result<TableId, NativeFault> {
        let table = context.new_table(0, entries.len())?;
        context.push(Value::Table(table));
        for (key, value) in entries {
            let key = context.string(key.as_bytes())?;
            context.raw_set(table, key, *value)?;
        }
        context.set_metatable(table, metatable)?;
        Ok(table)
    }

    /// A userdata the function keeps in a slot, whose own metatable holds `entries`.
    fn kept_proxy(
        context: &mut NativeContext<'_>,
        entries: &[(String, Value)],
    ) -> Result<Value, NativeFault> {
        let metatable = kept(context, entries, None)?;
        let proxy = context.new_userdata(Some(metatable));
        context.push(proxy);
        Ok(proxy)
    }

    /// `family(handlers, t1, t2)`: makes the family of values with metatables that a case names, out of the handlers the script holds by their names, and returns the table that holds each member under its name. From then on a case's values have their names: the members, the two plain tables given, and the method one handler answers with.
    fn family(context: &mut NativeContext<'_>) -> Result<usize, NativeFault> {
        let handlers = context.table(0).unwrap();
        let handler = |context: &mut NativeContext<'_>, tag: &str| {
            let tag = context.string(tag.as_bytes()).unwrap();
            context.raw_get(handlers, tag)
        };
        let events = |answer: &mut dyn FnMut(&str) -> Value| -> Vec<(String, Value)> {
            let held = EVENTS.iter();
            held.map(|event| (format!("__{event}"), answer(event)))
                .collect()
        };
        let a = events(&mut |event| handler(context, &format!("A.{event}")));
        let b = events(&mut |event| handler(context, &format!("B.{event}")));
        let d = [("__lt".to_owned(), handler(context, "D.lt"))];
        let calls = [("__call".to_owned(), handler(context, "K.call"))];
        let callable = kept(context, &calls, None)?;
        let callable = kept(context, &[], Some(callable))?;
        let k = events(&mut |_| Value::Table(callable));
        let n = events(&mut |_| Value::Number(5.0));
        let only = |held: &[(String, Value)], event: &str| {
            let one = held.iter().find(|(key, _)| key == event);
            Vec::from_iter(one.cloned())
        };

        let shared = kept(context, &a, None)?;
        let ordered = kept(context, &d, None)?;
        let mut members: Vec<(String, Value)> = Vec::new();
        let mut table = |context: &mut NativeContext<'_>, name: &str, metatable: TableId| {
            let made = kept(context, &[], Some(metatable))?;
            members.push((name.to_owned(), Value::Table(made)));
            Ok::<(), NativeFault>(())
        };
        table(context, "a1", shared)?;
        table(context, "a2", shared)?;
        let own = kept(context, &b, None)?;
        table(context, "b1", own)?;
        let copied = kept(context, &a, None)?;
        table(context, "c1", copied)?;
        table(context, "d1", ordered)?;
        table(context, "d2", ordered)?;
        let empty = kept(context, &[], None)?;
        table(context, "e1", empty)?;
        let numbers = kept(context, &n, None)?;
        table(context, "n1", numbers)?;
        let called = kept(context, &k, None)?;
        table(context, "k1", called)?;
        members.push(("kh".to_owned(), Value::Table(callable)));
        let proxies: [(&str, &[(String, Value)]); 9] = [
            ("ua1", &a),
            ("ua2", &a),
            ("ub1", &b),
            ("ue1", &[]),
            ("ui1", &only(&a, "__index")),
            ("uj1", &only(&b, "__index")),
            ("um1", &only(&a, "__namecall")),
            ("un1", &n),
            ("uk1", &k),
        ];
        for (name, entries) in proxies {
            let proxy = kept_proxy(context, entries)?;
            members.push((name.to_owned(), proxy));
        }

        let mut names: Vec<(Value, String)> = members
            .iter()
            .map(|(name, member)| (*member, format!("m:{name}")))
            .collect();
        names.push((context.value(1), "t:1".to_owned()));
        names.push((context.value(2), "t:2".to_owned()));
        names.push((handler(context, "A.method"), "f:A.method".to_owned()));
        NAMED.set(names);
        kept(context, &members, None)?;
        Ok(1)
    }

    /// The code that pushes the operand a case writes as `token`.
    fn operand(token: &str) -> Vec<Code> {
        let one = match token {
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
                } else if let Some(member) = token.strip_prefix("m:") {
                    return vec![Code::get("M"), Code::str(member), Code::Index];
                } else {
                    Code::Num(token.parse().unwrap())
                }
            }
        };
        vec![one]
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

    /// The code of the operation a case names `name` on the operands it writes, as a compiler writes that operation, which leaves what the operation gives on the stack.
    fn operation(name: &str, operands: &[&str]) -> Vec<Code> {
        let written: Vec<Vec<Code>> = operands.iter().map(|token| operand(token)).collect();
        let mut code = written.concat();
        match name {
            "index" => code.push(Code::Index),
            "newindex" => code.extend([Code::True, Code::StoreIndex, Code::Nil]),
            "call" => code.push(Code::CallValue {
                arguments: 1,
                callee: CalleePlace::BelowArguments,
            }),
            "method" => {
                code.extend(written.first().unwrap().clone());
                code.extend([
                    Code::str("foo"),
                    Code::Index,
                    Code::CallMethod {
                        name: "foo".into(),
                        arguments: 2,
                        receiver: ReceiverPlace::First,
                    },
                ]);
            }
            "gsub" => code.push(Code::Native {
                name: "__method_gsub".into(),
                arguments: 2,
                form: NativeForm::Fixed,
            }),
            _ => code.push(Code::Intrinsic(operator(name))),
        }
        code
    }

    /// The function of the script that is the handler `tag`: it takes any arguments, and returns what `note` answers for them.
    fn handler(tag: &str) -> Function {
        let noted = [
            Code::str(tag),
            Code::get("__varargs$"),
            Code::call_std("note", 2),
            Code::Return,
        ];
        Function::named(&handler_name(tag)).variadic().body(&noted)
    }

    /// The statement that makes the family and keeps it in the global `M`, out of the handlers `tags`, which the program holds as functions.
    fn making_the_family(tags: &[String]) -> Statement {
        let held = tags.iter();
        let mut code: Vec<Code> = held
            .flat_map(|tag| [Code::str(tag), Code::get(&handler_name(tag))])
            .collect();
        code.extend([
            Code::MakeTable {
                pairs: u32::try_from(tags.len()).unwrap(),
            },
            Code::get("T1"),
            Code::get("T2"),
            Code::call_std("family", 3),
            Code::set("M"),
        ]);
        Statement::new(&code)
    }

    /// What an operation gives for its operands, as an operator rule case writes it: `= ` and the value, or `! ` and the message of the error, and then ` | ` and the calls the family's handlers took, where they took any. The family is made for a case that names a member of it.
    fn operated(name: &str, operands: &[&str]) -> String {
        CALLS.set(Vec::new());
        NAMED.set(Vec::new());
        let names_a_member = operands.iter().any(|token| token.starts_with("m:"));
        let tags = if names_a_member {
            handler_tags()
        } else {
            Vec::new()
        };
        let mut statements = Vec::from([Statement::new(&[
            Code::MakeTable { pairs: 0 },
            Code::set("T1"),
            Code::MakeTable { pairs: 0 },
            Code::set("T2"),
        ])]);
        if names_a_member {
            statements.push(making_the_family(&tags));
        }
        let mut code = operation(name, operands);
        code.extend([Code::call_std("shown", 1), Code::Return]);
        statements.push(Statement::new(&code));
        let mut story = Packed::new();
        for tag in &tags {
            story.function(handler(tag));
        }
        story.function(Function::named("main").statements(&statements));
        let program = Arc::new(Program::from_bytes(&story.pack()).unwrap());
        let mut library = spark_stdlib::library();
        library.define("note", Builtin::new(note));
        library.define("family", Builtin::new(family));
        library.define("shown", Builtin::new(shows));
        library.define("__method_gsub", Builtin::new(built_in));
        let options = VmOptions::default();
        let (mut vm, _) = Vm::new(program, Arc::new(library), CorpusHost::new(), options).unwrap();
        let given = match vm.call("main", &[]) {
            Ok(called) => match called.values.as_slice() {
                [SurfaceValue::String(text)] => format!("= {}", String::from_utf8_lossy(text)),
                other => panic!("{name} gave {other:?}"),
            },
            Err(CallError::Raised { diagnostics, .. }) => {
                format!("! {}", diagnostics.last().unwrap().message)
            }
            Err(error) => panic!("{name}: {error}"),
        };
        let calls = CALLS.take().join(" ");
        if calls.is_empty() {
            given
        } else {
            format!("{given} | {calls}")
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
        assert!(count > 4400, "{count} cases");
    }
}
