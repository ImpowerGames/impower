//! The program reader over bytes that no compiler wrote: programs and updates of the corpus cut short or with a bit changed, and files with sections and chunks made up of arbitrary words. Each is refused with an error or read as a program whose every operand is in range, and none makes the reader panic.

#![cfg(test)]

use core::cell::Cell;
use std::thread;

use proptest::collection::vec;
use proptest::prelude::{Just, ProptestConfig, Strategy, any, prop_oneof, proptest};

use spark_corpus::{Area, PackedUpdate, areas, program, updates};
use spark_program::{
    Address, Chunk, Instruction, Mark, NumberIndex, Program, StringIndex, SymbolId,
};

/// How many places of each program of the corpus are cut at, and how many bits of it are changed.
const PROGRAM_SAMPLES: usize = 12;

/// How many places of each update of the corpus are cut at, and how many bits of it are changed.
const UPDATE_SAMPLES: usize = 400;

/// The bytes of a file's header, before its directory.
const HEADER: usize = 36;

/// How many sections a file has a place for.
const SECTIONS: usize = 17;

/// The section that holds the chunks.
const CHUNKS: usize = 9;

/// Checks that what each instruction of `program` names is there, that every jump lands in its chunk, and that the first address of every chunk has a location.
fn assert_sound(program: &Program) {
    let string = |index: StringIndex| assert!(program.strings().get(index).is_some());
    let number = |index: NumberIndex| assert!(program.numbers().get(index).is_some());
    let symbol = |id: SymbolId| assert!(program.definition(id).is_some());
    for chunk in program.chunks() {
        let lands = |to: u32| assert!(to as usize <= chunk.code().len());
        assert!(program.location_of(chunk.address(0)).is_some());
        for instruction in chunk.code() {
            match *instruction {
                Instruction::Text(name)
                | Instruction::Tag(name)
                | Instruction::Str { string: name, .. }
                | Instruction::VarPtr { name, .. }
                | Instruction::GetVar(name)
                | Instruction::SetVar { name, .. }
                | Instruction::Native { name, .. }
                | Instruction::CallStd { name, .. }
                | Instruction::JumpVar(name)
                | Instruction::CallVar { name, .. }
                | Instruction::TunnelVar(name)
                | Instruction::CallMethod { name, .. }
                | Instruction::Run(Mark::Raw(name)) => string(name),
                Instruction::Num(name) => number(name),
                Instruction::Sym(id)
                | Instruction::GetCount(id)
                | Instruction::VisitIndex(id)
                | Instruction::ShuffleIndex(id)
                | Instruction::Visit(id)
                | Instruction::JumpSym { symbol: id, .. }
                | Instruction::Call { symbol: id, .. }
                | Instruction::Tunnel { symbol: id, .. } => symbol(id),
                Instruction::Run(Mark::Tag(tag)) => {
                    assert!((tag as usize) < program.tags().len());
                }
                Instruction::Run(Mark::Directive(directive) | Mark::DirectiveOpen(directive)) => {
                    assert!((directive as usize) < program.directives().len());
                }
                Instruction::GuardValue { to, .. }
                | Instruction::Jump { to }
                | Instruction::JumpIfFalse { to, .. }
                | Instruction::JumpIfKeep { to, .. }
                | Instruction::Thread { to }
                | Instruction::Choice { to, .. } => lands(to),
                Instruction::EnterBlock(block) => {
                    let body = chunk.blocks()[block as usize].body;
                    assert!(program.sequence(body).is_some());
                }
                Instruction::LineStart(_)
                | Instruction::Newline
                | Instruction::Out
                | Instruction::BeginTag
                | Instruction::EndTag
                | Instruction::BeginString
                | Instruction::EndString(_)
                | Instruction::Run(Mark::ValueOpen | Mark::ValueClose | Mark::DirectiveClose)
                | Instruction::Int(_)
                | Instruction::Const(_)
                | Instruction::MakeTable { .. }
                | Instruction::MakeClosure { .. }
                | Instruction::Dup
                | Instruction::Pop
                | Instruction::Pack(_)
                | Instruction::Unpack(_)
                | Instruction::DeclareValue(_)
                | Instruction::Index
                | Instruction::StoreIndex
                | Instruction::CountOf(_)
                | Instruction::BeginScope
                | Instruction::EndScope
                | Instruction::Intrinsic(_)
                | Instruction::CallValue { .. }
                | Instruction::Return
                | Instruction::TunnelReturn
                | Instruction::Leave(_)
                | Instruction::Done(_)
                | Instruction::End => {}
            }
        }
        for row in chunk.blocks() {
            lands(row.resume);
            row.break_to.into_iter().for_each(lands);
            assert!(program.sequence(row.body).is_some());
        }
        for row in chunk.exports() {
            lands(row.at);
            symbol(row.symbol);
        }
    }
    assert!(
        program
            .location_of(Address::new(spark_program::ChunkId::new(u32::MAX), 0))
            .is_none()
    );
}

/// Numbers that look arbitrary and are the same in every run.
struct Numbers(u64);

impl Numbers {
    /// A number below `bound`.
    fn below(&mut self, bound: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        usize::try_from(self.0 >> 33).unwrap() % bound
    }
}

/// Cuts `bytes` short and changes a bit of them, `samples` times each, and gives each result to `read`, which says whether it made a program.
fn mistreat(
    bytes: &[u8],
    samples: usize,
    numbers: &mut Numbers,
    read: impl Fn(&[u8]) -> Option<Program>,
) {
    for _ in 0..samples {
        let length = numbers.below(bytes.len());
        assert!(
            read(&bytes[..length]).is_none(),
            "the first {length} bytes of {} are read",
            bytes.len()
        );
        let mut changed = bytes.to_vec();
        changed[numbers.below(bytes.len())] ^= 1 << numbers.below(8);
        if let Some(program) = read(&changed) {
            assert_sound(&program);
        }
    }
}

#[test]
fn no_program_or_update_of_the_corpus_cut_short_or_changed_by_a_bit_is_read_wrong() {
    let areas = areas().unwrap();
    let threads = thread::available_parallelism().map_or(1, usize::from);
    let share = areas.len().div_ceil(threads);
    thread::scope(|scope| {
        for (first, areas) in (1..).zip(areas.chunks(share)) {
            scope.spawn(move || {
                let mut numbers = Numbers(first);
                for area in areas {
                    for name in Area::read(area).unwrap().case_names() {
                        let bytes = program(area, name).unwrap();
                        mistreat(&bytes, PROGRAM_SAMPLES, &mut numbers, |bytes| {
                            Program::from_bytes(bytes).ok()
                        });
                        let mut held = Program::from_bytes(&bytes).unwrap();
                        for PackedUpdate { update, .. } in updates(area, name).unwrap() {
                            mistreat(&update, UPDATE_SAMPLES, &mut numbers, |bytes| {
                                held.with_update(bytes).ok()
                            });
                            held = held.with_update(&update).unwrap();
                        }
                    }
                }
            });
        }
    });
}

/// A file as its header and its sections, an empty one being one the file does not hold.
#[derive(Clone, Debug)]
struct Sections {
    header: Vec<u8>,
    sections: Vec<Vec<u8>>,
}

fn word(bytes: &[u8], at: usize) -> usize {
    u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap()) as usize
}

fn bytes_of(words: &[i32]) -> Vec<u8> {
    words.iter().flat_map(|word| word.to_le_bytes()).collect()
}

impl Sections {
    fn of(bytes: &[u8]) -> Self {
        let sections = (0..SECTIONS).map(|index| {
            let entry = HEADER + index * 8;
            let (offset, size) = (word(bytes, entry), word(bytes, entry + 4));
            bytes[offset..offset + size].to_vec()
        });
        Self {
            header: bytes[..HEADER].to_vec(),
            sections: sections.collect(),
        }
    }

    /// An update of the program these are the sections of, which holds none.
    fn update(&self) -> Self {
        let mut header = self.header.clone();
        header.copy_within(16..20, 24);
        Self {
            header,
            sections: vec![Vec::new(); SECTIONS],
        }
    }

    fn bytes(&self) -> Vec<u8> {
        let mut bytes = self.header.clone();
        bytes.resize(HEADER + SECTIONS * 8, 0);
        for (index, section) in self.sections.iter().enumerate() {
            if section.is_empty() {
                continue;
            }
            bytes.resize(bytes.len().next_multiple_of(8), 0);
            let place = [bytes.len(), section.len()].map(|at| u32::try_from(at).unwrap());
            let entry = HEADER + index * 8;
            bytes[entry..entry + 8].copy_from_slice(&place.map(u32::to_le_bytes).concat());
            bytes.extend(section);
        }
        bytes
    }
}

/// A program of the corpus with branches, functions, choices and declarations, as its sections.
fn base() -> (Program, Sections) {
    let bytes = areas()
        .unwrap()
        .iter()
        .find_map(|area| {
            let area_cases = Area::read(area).unwrap();
            area_cases.case_names().find_map(|name| {
                let bytes = program(area, name).unwrap();
                let read = Program::from_bytes(&bytes).unwrap();
                let blocks = read.chunks().filter(|chunk| !chunk.blocks().is_empty());
                let rich = blocks.count() > 1
                    && read.flows().len() > 2
                    && !read.initialization().is_empty()
                    && !read.numbers().is_empty();
                rich.then_some(bytes)
            })
        })
        .expect("a program with something in most sections");
    (Program::from_bytes(&bytes).unwrap(), Sections::of(&bytes))
}

/// A word a file might hold: most often a small one, which is in some range.
fn any_word() -> impl Strategy<Value = i32> {
    prop_oneof![8 => -2..12_i32, 1 => any::<i32>(), 1 => Just(i32::MAX), 1 => Just(i32::MIN)]
}

/// The two words of an instruction, most often one the format defines.
fn any_instruction() -> impl Strategy<Value = [i32; 2]> {
    let opcode = prop_oneof![12 => 1..54_u8, 1 => any::<u8>()];
    let flags = prop_oneof![12 => Just(0), 4 => 0..4_u8, 1 => any::<u8>()];
    let aux = prop_oneof![12 => Just(0), 4 => 0..4_u8, 1 => any::<u8>()];
    (opcode, flags, aux, any_word())
        .prop_map(|(opcode, flags, aux, arg)| [i32::from_le_bytes([opcode, flags, aux, 0]), arg])
}

/// The words of a chunk with the id `id`, whose counts agree with its rows.
fn any_chunk(id: i32) -> impl Strategy<Value = Vec<i32>> {
    let rows = |words: usize, most: usize| vec(vec(any_word(), words), 0..=most);
    (
        vec(any_instruction(), 0..12),
        rows(6, 3),
        rows(2, 2),
        rows(5, 2),
        rows(2, 2),
    )
        .prop_map(move |(code, lines, exports, blocks, references)| {
            let count = |rows: &Vec<Vec<i32>>| i32::try_from(rows.len()).unwrap();
            let mut words = vec![
                i32::try_from(code.len() * 2).unwrap(),
                count(&lines),
                count(&exports),
                count(&blocks),
                count(&references),
                id,
                0,
                0,
                0,
                0,
            ];
            words.extend(code.as_flattened());
            words.extend([lines, exports, blocks, references].concat().concat());
            words
        })
}

/// A keyed section of one record.
fn one_record(key: i32, words: &[i32]) -> Vec<u8> {
    let size = i32::try_from(words.len() * 4).unwrap();
    bytes_of(&[&[0, 1, key, size], words].concat())
}

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 2_000,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

#[test]
fn arbitrary_bytes_after_a_program_s_header_are_never_read_wrong() {
    let (_, sections) = base();
    let header = sections.header;
    proptest!(config(), |(rest in vec(any::<u8>(), 0..2_048))| {
        let bytes = [&header[..], &rest].concat();
        if let Ok(program) = Program::from_bytes(&bytes) {
            assert_sound(&program);
        }
    });
}

#[test]
fn a_section_of_arbitrary_words_is_never_read_wrong() {
    let (held, sections) = base();
    proptest!(config(), |(index in 0..SECTIONS, words in vec(any_word(), 1..64))| {
        let mut program = sections.clone();
        program.sections[index] = bytes_of(&words);
        if let Ok(program) = Program::from_bytes(&program.bytes()) {
            assert_sound(&program);
        }
        let mut update = sections.update();
        update.sections[index] = bytes_of(&words);
        if let Ok(program) = held.with_update(&update.bytes()) {
            assert_sound(&program);
        }
    });
}

#[test]
fn a_chunk_of_arbitrary_instructions_and_rows_is_never_read_wrong() {
    let (held, sections) = base();
    let is_plain = |chunk: &Chunk| chunk.blocks().is_empty() && chunk.exports().is_empty();
    let plain = held.chunks().find(|chunk| is_plain(chunk)).unwrap();
    let id = i32::try_from(plain.id().get()).unwrap();
    let read = Cell::new(0);
    proptest!(config(), |(words in any_chunk(id))| {
        let mut update = sections.update();
        update.sections[CHUNKS] = one_record(id, &words);
        if let Ok(program) = held.with_update(&update.bytes()) {
            assert_sound(&program);
        }
    });
    proptest!(config(), |(code in vec(any_instruction(), 1..3))| {
        let mut words = vec![i32::try_from(code.len() * 2).unwrap(), 0, 0, 0, 0, id, 0, 0, 0, 0];
        words.extend(code.as_flattened());
        let mut update = sections.update();
        update.sections[CHUNKS] = one_record(id, &words);
        if let Ok(program) = held.with_update(&update.bytes()) {
            assert_sound(&program);
            read.set(read.get() + 1);
        }
    });
    let read = read.get();
    assert!(read > 100, "only {read} chunks of arbitrary code are read");
}
