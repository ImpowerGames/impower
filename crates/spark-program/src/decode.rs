//! Reading an instruction from its two words.
//!
//! The first word holds the opcode in its low byte, flags that belong to the opcode in the next byte, and a 16-bit operand, `aux`, in its high half; the second is a signed operand, `arg`. [`instruction`] reads a pair once, when the program is loaded, against the [`Site`] it stands at. A pair whose opcode or flags the format does not define is [`Undecoded::Unknown`], and one whose operand breaks a rule, or that holds an operand its opcode does not take, is [`Undecoded::Operand`]: no instruction is half read.
//!
//! Four things a pair says are not kept, because nothing that runs reads them: how many operands a script wrote for an operator, which the code has brought to the number the operator takes; the mark of a `Num` for a number that is not whole, since Luau has one kind of number; the `open` flag of a `CallStd`, which its display table restates; and the lines a held `Done` gives for the end of its `choose` block, which only a lookup by line reads.

use core::num::NonZeroU16;

use crate::instruction::{
    AlternatorPlace, Assignment, CallResult, CalleePlace, CaptureForm, ChoiceForm, Constant,
    CountForm, Decision, DivertArguments, DoneForm, Instruction, Keep, LastValue, LeaveTo,
    LineStart, Mark, NativeForm, PointerScope, ReceiverPlace, StrForm, TableForm, Truth,
};
use crate::intrinsic::IntrinsicOp;
use crate::symbol::SymbolId;
use crate::table::{NumberIndex, StringIndex, Tables};

/// How many words an instruction is.
pub(crate) const INSTRUCTION_WORDS: u32 = 2;

/// Why a pair of words is no [`Instruction`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Undecoded {
    /// The format does not define the opcode, or these flags on it.
    Unknown {
        /// The opcode.
        opcode: u8,
        /// The flags.
        flags: u8,
    },
    /// The operand names nothing the program holds, is no count, or is one the opcode does not take.
    Operand,
}

/// What a pair of words is decoded against: the tables its operands index, and the chunk around it.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Site<'program> {
    /// The program's tables.
    pub(crate) tables: Tables<'program>,
    /// How many instructions the chunk holds.
    pub(crate) instructions: u32,
    /// How many blocks the chunk holds.
    pub(crate) blocks: u32,
    /// The index of the instruction in the chunk's code.
    pub(crate) index: u32,
}

mod opcode {
    pub(super) const LINE_START: u8 = 1;
    pub(super) const TEXT: u8 = 2;
    pub(super) const NEWLINE: u8 = 3;
    pub(super) const BEGIN_TAG: u8 = 4;
    pub(super) const END_TAG: u8 = 5;
    pub(super) const STR: u8 = 6;
    pub(super) const INT: u8 = 7;
    pub(super) const NUM: u8 = 8;
    pub(super) const CONST: u8 = 9;
    pub(super) const MAKE_TABLE: u8 = 10;
    pub(super) const POP: u8 = 11;
    pub(super) const CALL_STD: u8 = 12;
    pub(super) const DONE: u8 = 13;
    pub(super) const END: u8 = 14;
    pub(super) const OUT: u8 = 15;
    pub(super) const BEGIN_STRING: u8 = 16;
    pub(super) const END_STRING: u8 = 17;
    pub(super) const NATIVE: u8 = 18;
    pub(super) const JUMP_IF_KEEP: u8 = 19;
    pub(super) const JUMP_IF_FALSE: u8 = 20;
    pub(super) const JUMP: u8 = 21;
    pub(super) const GET_VAR: u8 = 22;
    pub(super) const SET_VAR: u8 = 23;
    pub(super) const INDEX: u8 = 24;
    pub(super) const STORE_INDEX: u8 = 25;
    pub(super) const DUP: u8 = 26;
    pub(super) const PACK: u8 = 27;
    pub(super) const UNPACK: u8 = 28;
    pub(super) const BEGIN_SCOPE: u8 = 29;
    pub(super) const END_SCOPE: u8 = 30;
    pub(super) const ENTER_BLOCK: u8 = 31;
    pub(super) const LEAVE: u8 = 32;
    pub(super) const CALL_VALUE: u8 = 33;
    pub(super) const SYM: u8 = 34;
    pub(super) const VAR_PTR: u8 = 35;
    pub(super) const CALL: u8 = 36;
    pub(super) const CALL_VAR: u8 = 37;
    pub(super) const RETURN: u8 = 38;
    pub(super) const JUMP_SYM: u8 = 39;
    pub(super) const JUMP_VAR: u8 = 40;
    pub(super) const TUNNEL_RETURN: u8 = 41;
    pub(super) const THREAD: u8 = 42;
    pub(super) const VISIT: u8 = 43;
    pub(super) const GET_COUNT: u8 = 44;
    pub(super) const COUNT_OF: u8 = 45;
    pub(super) const VISIT_INDEX: u8 = 46;
    pub(super) const SHUFFLE_INDEX: u8 = 47;
    pub(super) const TAG: u8 = 48;
    pub(super) const CHOICE: u8 = 49;
    pub(super) const RUN: u8 = 50;
    pub(super) const DECLARE_VALUE: u8 = 51;
    pub(super) const MAKE_CLOSURE: u8 = 52;
    pub(super) const GUARD_VALUE: u8 = 53;
}

/// The flags of each opcode that has some.
mod flag {
    pub(super) const LINE_CONTINUES: u8 = 1;
    pub(super) const STORY_TEXT: u8 = 1;
    pub(super) const NUM_FLOAT: u8 = 1;
    pub(super) const TABLE_SPREAD: u8 = 1;
    pub(super) const TABLE_WRITTEN: u8 = 2;
    pub(super) const CALL_DISCARD: u8 = 1;
    pub(super) const CALL_OPEN: u8 = 2;
    pub(super) const NATIVE_CALL: u8 = 1;
    pub(super) const NATIVE_RECEIVER_LAST: u8 = 2;
    pub(super) const KEEP_OR: u8 = 1;
    pub(super) const JUMP_LUAU: u8 = 1;
    pub(super) const DECISION: u8 = 2;
    pub(super) const ROOT_SLOT: u8 = 1;
    pub(super) const ROOT_GLOBAL: u8 = 2;
    pub(super) const METHOD: u8 = 1;
    pub(super) const RECEIVER_LAST: u8 = 2;
    pub(super) const CALLEE_LAST: u8 = 4;
    pub(super) const LEAVE_CONTINUE: u8 = 1;
    pub(super) const TUNNEL: u8 = 1;
    pub(super) const DIVERT_ARGUMENTS: u8 = 2;
    pub(super) const COUNT_TURNS: u8 = 1;
    pub(super) const COUNT_VISITED: u8 = 2;
    pub(super) const DONE_HOLD: u8 = 1;
}

/// Reads the instruction that the two words `word` and `arg` write at `site`.
///
/// # Errors
///
/// [`Undecoded::Unknown`] for an opcode or flags the format does not define, and [`Undecoded::Operand`] for an operand that names nothing the program holds, lands outside the chunk's code, is no count, or stands where the opcode takes none.
pub(crate) fn instruction(word: i32, arg: i32, site: Site<'_>) -> Result<Instruction, Undecoded> {
    let [opcode, flags, aux_low, aux_high] = word.to_le_bytes();
    let pair = Pair {
        opcode,
        flags,
        aux: u16::from_le_bytes([aux_low, aux_high]),
        arg,
        site,
    };
    match opcode {
        opcode::LINE_START..=opcode::END_TAG
        | opcode::OUT..=opcode::END_STRING
        | opcode::TAG
        | opcode::RUN => pair.output(),
        opcode::STR..=opcode::POP
        | opcode::DUP..=opcode::UNPACK
        | opcode::SYM
        | opcode::MAKE_CLOSURE => pair.value(),
        opcode::GET_VAR..=opcode::STORE_INDEX
        | opcode::BEGIN_SCOPE
        | opcode::END_SCOPE
        | opcode::VAR_PTR
        | opcode::VISIT..=opcode::SHUFFLE_INDEX
        | opcode::DECLARE_VALUE => pair.state(),
        opcode::CALL_STD
        | opcode::NATIVE
        | opcode::CALL_VALUE
        | opcode::CALL..=opcode::RETURN
        | opcode::TUNNEL_RETURN => pair.call(),
        opcode::JUMP_IF_KEEP..=opcode::JUMP
        | opcode::JUMP_SYM
        | opcode::JUMP_VAR
        | opcode::THREAD
        | opcode::GUARD_VALUE => pair.jump(),
        _ => pair.block(),
    }
}

/// The four fields of a pair of words, each taken by the rule its opcode gives it.
#[derive(Clone, Copy)]
struct Pair<'program> {
    opcode: u8,
    flags: u8,
    aux: u16,
    arg: i32,
    site: Site<'program>,
}

impl Pair<'_> {
    const fn unknown(self) -> Undecoded {
        Undecoded::Unknown {
            opcode: self.opcode,
            flags: self.flags,
        }
    }

    /// `set` when the pair carries `flag`, and `clear` otherwise.
    fn either<T>(self, flag: u8, set: T, clear: T) -> T {
        if self.flags & flag == 0 { clear } else { set }
    }

    /// Checks that the pair carries no flag beside those of `defined`.
    const fn flags_in(self, defined: u8) -> Result<Self, Undecoded> {
        if self.flags & !defined == 0 {
            Ok(self)
        } else {
            Err(self.unknown())
        }
    }

    /// Checks that the pair carries no flag beside those of `defined`, and no `aux`.
    fn arg_alone(self, defined: u8) -> Result<Self, Undecoded> {
        let pair = self.flags_in(defined)?;
        if pair.aux == 0 {
            Ok(pair)
        } else {
            Err(Undecoded::Operand)
        }
    }

    /// Checks that the pair holds no `arg`.
    const fn no_arg(self) -> Result<Self, Undecoded> {
        if self.arg == 0 {
            Ok(self)
        } else {
            Err(Undecoded::Operand)
        }
    }

    /// Checks that the pair is an opcode with no flag and no operand, whose instruction is `instruction`.
    fn alone(self, instruction: Instruction) -> Result<Instruction, Undecoded> {
        self.arg_alone(0)?.no_arg()?;
        Ok(instruction)
    }

    /// The `arg` as a count.
    fn count(self) -> Result<u32, Undecoded> {
        u32::try_from(self.arg).map_err(|_| Undecoded::Operand)
    }

    /// The `arg` as an index below `held`.
    fn below(self, held: usize) -> Result<u32, Undecoded> {
        self.count()
            .ok()
            .filter(|index| (*index as usize) < held)
            .ok_or(Undecoded::Operand)
    }

    /// The `arg` as a string of the string table.
    fn string(self) -> Result<StringIndex, Undecoded> {
        self.below(self.site.tables.strings.len())
            .map(StringIndex::new)
    }

    /// The `arg` as a symbol the program holds.
    fn symbol(self) -> Result<SymbolId, Undecoded> {
        self.below(self.site.tables.symbols).map(SymbolId::new)
    }

    /// The `arg` as a jump, counted in words from the instruction after this one.
    fn target(self) -> Result<u32, Undecoded> {
        let words = i64::from(self.arg);
        let width = i64::from(INSTRUCTION_WORDS);
        i64::from(self.site.index)
            .checked_add(1)
            .filter(|_| words % width == 0)
            .and_then(|after| after.checked_add(words / width))
            .and_then(|to| u32::try_from(to).ok())
            .filter(|to| *to <= self.site.instructions)
            .ok_or(Undecoded::Operand)
    }

    fn decision(self) -> Decision {
        self.either(flag::DECISION, Decision::Site, Decision::None)
    }

    fn divert_arguments(self) -> DivertArguments {
        self.either(
            flag::DIVERT_ARGUMENTS,
            DivertArguments::Written,
            DivertArguments::Omitted,
        )
    }

    /// The instructions that write output.
    fn output(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::LINE_START => {
                self.arg_alone(flag::LINE_CONTINUES)?.no_arg()?;
                Ok(Instruction::LineStart(self.either(
                    flag::LINE_CONTINUES,
                    LineStart::Continues,
                    LineStart::Begins,
                )))
            }
            opcode::TEXT => Ok(Instruction::Text(self.arg_alone(0)?.string()?)),
            opcode::NEWLINE => self.alone(Instruction::Newline),
            opcode::OUT => self.alone(Instruction::Out),
            opcode::BEGIN_TAG => self.alone(Instruction::BeginTag),
            opcode::END_TAG => self.alone(Instruction::EndTag),
            opcode::TAG => Ok(Instruction::Tag(self.arg_alone(0)?.string()?)),
            opcode::BEGIN_STRING => self.alone(Instruction::BeginString),
            opcode::END_STRING => {
                self.arg_alone(flag::STORY_TEXT)?.no_arg()?;
                Ok(Instruction::EndString(self.either(
                    flag::STORY_TEXT,
                    CaptureForm::StoryText,
                    CaptureForm::String,
                )))
            }
            opcode::RUN => self.flags_in(0)?.mark().map(Instruction::Run),
            _ => Err(self.unknown()),
        }
    }

    /// The mark of a `Run`, whose `aux` says its kind.
    fn mark(self) -> Result<Mark, Undecoded> {
        let tables = self.site.tables;
        match self.aux {
            0 => self.below(tables.tags).map(Mark::Tag),
            1 => self.below(tables.directives).map(Mark::Directive),
            2 => self.string().map(Mark::Raw),
            3 => self.no_arg().map(|_| Mark::ValueOpen),
            4 => self.no_arg().map(|_| Mark::ValueClose),
            5 => self.below(tables.directives).map(Mark::DirectiveOpen),
            6 => self.no_arg().map(|_| Mark::DirectiveClose),
            _ => Err(Undecoded::Operand),
        }
    }

    /// The instructions that push a constant or make a value.
    fn value(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::STR => Ok(Instruction::Str {
                string: self.arg_alone(flag::STORY_TEXT)?.string()?,
                form: self.either(flag::STORY_TEXT, StrForm::StoryText, StrForm::String),
            }),
            opcode::INT => Ok(Instruction::Int(self.arg_alone(0)?.arg)),
            opcode::NUM => {
                let number = self.arg_alone(flag::NUM_FLOAT)?;
                let number = number.below(self.site.tables.numbers)?;
                Ok(Instruction::Num(NumberIndex::new(number)))
            }
            opcode::CONST => {
                self.flags_in(0)?.no_arg()?;
                Ok(Instruction::Const(match self.aux {
                    0 => Constant::Nil,
                    1 => Constant::Void,
                    2 => Constant::True,
                    3 => Constant::False,
                    4 => Constant::Cleared,
                    _ => return Err(Undecoded::Operand),
                }))
            }
            opcode::SYM => Ok(Instruction::Sym(self.arg_alone(0)?.symbol()?)),
            opcode::MAKE_TABLE => Ok(Instruction::MakeTable {
                pairs: self
                    .arg_alone(flag::TABLE_SPREAD | flag::TABLE_WRITTEN)?
                    .count()?,
                last: self.either(flag::TABLE_SPREAD, LastValue::Spread, LastValue::One),
                form: self.either(flag::TABLE_WRITTEN, TableForm::Written, TableForm::Plain),
            }),
            opcode::MAKE_CLOSURE => Ok(Instruction::MakeClosure {
                captures: self.flags_in(0)?.count()?,
                arity: self.aux,
            }),
            opcode::PACK => Ok(Instruction::Pack(self.arg_alone(0)?.count()?)),
            opcode::UNPACK => Ok(Instruction::Unpack(self.arg_alone(0)?.count()?)),
            opcode::DUP => self.alone(Instruction::Dup),
            opcode::POP => self.alone(Instruction::Pop),
            _ => Err(self.unknown()),
        }
    }

    /// The instructions that read and write variables, tables and counts.
    fn state(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::GET_VAR => Ok(Instruction::GetVar(self.arg_alone(0)?.string()?)),
            opcode::SET_VAR => Ok(Instruction::SetVar {
                name: self.arg_alone(Assignment::DEFINED)?.string()?,
                assignment: Assignment::new(self.flags),
            }),
            opcode::VAR_PTR => {
                let scope = match self.flags {
                    0 => PointerScope::Nearest,
                    flag::ROOT_SLOT => PointerScope::RootSlot,
                    flag::ROOT_GLOBAL => PointerScope::Global,
                    _ => return Err(self.unknown()),
                };
                let name = self.arg_alone(self.flags)?.string()?;
                Ok(Instruction::VarPtr { name, scope })
            }
            opcode::INDEX => self.alone(Instruction::Index),
            opcode::STORE_INDEX => self.alone(Instruction::StoreIndex),
            opcode::BEGIN_SCOPE => self.alone(Instruction::BeginScope),
            opcode::END_SCOPE => self.alone(Instruction::EndScope),
            opcode::VISIT => Ok(Instruction::Visit(self.arg_alone(0)?.symbol()?)),
            opcode::GET_COUNT => Ok(Instruction::GetCount(self.arg_alone(0)?.symbol()?)),
            opcode::VISIT_INDEX => Ok(Instruction::VisitIndex(self.arg_alone(0)?.symbol()?)),
            opcode::SHUFFLE_INDEX => Ok(Instruction::ShuffleIndex(self.arg_alone(0)?.symbol()?)),
            opcode::COUNT_OF => {
                let form = match self.flags {
                    0 => CountForm::Visits,
                    flag::COUNT_TURNS => CountForm::TurnsSince,
                    flag::COUNT_VISITED => CountForm::Visited,
                    _ => return Err(self.unknown()),
                };
                self.arg_alone(self.flags)?.no_arg()?;
                Ok(Instruction::CountOf(form))
            }
            opcode::DECLARE_VALUE => Ok(Instruction::DeclareValue(self.arg_alone(0)?.count()?)),
            _ => Err(self.unknown()),
        }
    }

    /// The instructions that call functions and return from them.
    fn call(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::NATIVE => self.native(),
            opcode::CALL_STD => Ok(Instruction::CallStd {
                name: self
                    .flags_in(flag::CALL_DISCARD | flag::CALL_OPEN)?
                    .string()?,
                arity: self.aux,
                result: self.either(flag::CALL_DISCARD, CallResult::Discard, CallResult::Push),
            }),
            opcode::CALL if self.flags == 0 => Ok(Instruction::Call {
                symbol: self.symbol()?,
                arguments: self.aux,
            }),
            opcode::CALL if self.flags & flag::TUNNEL != 0 => Ok(Instruction::Tunnel {
                symbol: self
                    .arg_alone(flag::TUNNEL | flag::DIVERT_ARGUMENTS)?
                    .symbol()?,
                arguments: self.divert_arguments(),
            }),
            opcode::CALL_VAR if self.flags == 0 => Ok(Instruction::CallVar {
                name: self.string()?,
                arguments: self.aux,
            }),
            opcode::CALL_VAR => Ok(Instruction::TunnelVar(
                self.arg_alone(flag::TUNNEL)?.string()?,
            )),
            opcode::CALL_VALUE if self.flags & flag::METHOD != 0 => Ok(Instruction::CallMethod {
                name: self
                    .flags_in(flag::METHOD | flag::RECEIVER_LAST)?
                    .string()?,
                arguments: self.aux,
                receiver: self.either(
                    flag::RECEIVER_LAST,
                    ReceiverPlace::Last,
                    ReceiverPlace::First,
                ),
            }),
            opcode::CALL_VALUE => {
                self.flags_in(flag::CALLEE_LAST)?.no_arg()?;
                Ok(Instruction::CallValue {
                    arguments: self.aux,
                    callee: self.either(
                        flag::CALLEE_LAST,
                        CalleePlace::AboveArguments,
                        CalleePlace::BelowArguments,
                    ),
                })
            }
            opcode::RETURN => self.alone(Instruction::Return),
            opcode::TUNNEL_RETURN => self.alone(Instruction::TunnelReturn),
            _ => Err(self.unknown()),
        }
    }

    /// A `Native`, which is an operator where its name is one's. The code pads or cuts what an operator is given to the operands it takes, so how many a script wrote says nothing of what is on the stack.
    fn native(self) -> Result<Instruction, Undecoded> {
        let form = match self.flags {
            0 => NativeForm::Fixed,
            flag::NATIVE_CALL => NativeForm::Call,
            flag::NATIVE_RECEIVER_LAST => NativeForm::ReceiverLast,
            _ => return Err(self.unknown()),
        };
        let name = self.string()?;
        let operator = self.site.tables.strings.get(name);
        match operator.and_then(IntrinsicOp::named) {
            Some(operator) if form == NativeForm::Fixed => Ok(Instruction::Intrinsic(operator)),
            Some(_) => Err(Undecoded::Operand),
            None => Ok(Instruction::Native {
                name,
                arguments: self.aux,
                form,
            }),
        }
    }

    /// The instructions that go on at another place of the program.
    fn jump(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::JUMP => Ok(Instruction::Jump {
                to: self.arg_alone(0)?.target()?,
            }),
            opcode::JUMP_IF_FALSE => Ok(Instruction::JumpIfFalse {
                to: self.flags_in(flag::JUMP_LUAU | flag::DECISION)?.target()?,
                truth: self.either(flag::JUMP_LUAU, Truth::Luau, Truth::Story),
                decision: self.decision(),
                alternator: NonZeroU16::new(self.aux).map(AlternatorPlace::new),
            }),
            opcode::JUMP_IF_KEEP => Ok(Instruction::JumpIfKeep {
                to: self.arg_alone(flag::KEEP_OR | flag::DECISION)?.target()?,
                keep: self.either(flag::KEEP_OR, Keep::Or, Keep::And),
                decision: self.decision(),
            }),
            opcode::JUMP_SYM => Ok(Instruction::JumpSym {
                symbol: self.arg_alone(flag::DIVERT_ARGUMENTS)?.symbol()?,
                arguments: self.divert_arguments(),
            }),
            opcode::JUMP_VAR => Ok(Instruction::JumpVar(self.arg_alone(0)?.string()?)),
            opcode::THREAD => Ok(Instruction::Thread {
                to: self.arg_alone(0)?.target()?,
            }),
            opcode::GUARD_VALUE => Ok(Instruction::GuardValue {
                to: self.flags_in(0)?.target()?,
                values: self.aux,
            }),
            _ => Err(self.unknown()),
        }
    }

    /// The instructions that enter and leave blocks, offer choices and stop.
    fn block(self) -> Result<Instruction, Undecoded> {
        match self.opcode {
            opcode::ENTER_BLOCK => {
                let block = self.arg_alone(0)?.below(self.site.blocks as usize)?;
                Ok(Instruction::EnterBlock(block))
            }
            opcode::LEAVE => {
                self.arg_alone(flag::LEAVE_CONTINUE)?.no_arg()?;
                Ok(Instruction::Leave(self.either(
                    flag::LEAVE_CONTINUE,
                    LeaveTo::Continue,
                    LeaveTo::Break,
                )))
            }
            opcode::CHOICE => Ok(Instruction::Choice {
                to: self.arg_alone(ChoiceForm::DEFINED)?.target()?,
                form: ChoiceForm::new(self.flags),
            }),
            opcode::DONE if self.flags == flag::DONE_HOLD => {
                self.arg_alone(flag::DONE_HOLD)?;
                Ok(Instruction::Done(DoneForm::WhenChoicesWait))
            }
            opcode::DONE => self.alone(Instruction::Done(DoneForm::Always)),
            opcode::END => self.alone(Instruction::End),
            _ => Err(self.unknown()),
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{Site, Undecoded, instruction};
    use crate::error::Part;
    use crate::fixture::{self, list};
    use crate::instruction::{
        CallResult, CalleePlace, Constant, CountForm, Decision, DivertArguments, DoneForm,
        Instruction, Keep, LastValue, LeaveTo, LineStart, Mark, NativeForm, PointerScope,
        ReceiverPlace, StrForm, TableForm, Truth,
    };
    use crate::intrinsic::IntrinsicOp;
    use crate::reader::Reader;
    use crate::symbol::SymbolId;
    use crate::table::{NumberIndex, StringIndex, StringTable, Tables};

    /// The instruction at index 2 of a chunk of five instructions and two blocks, in a program of four strings, two numbers, three symbols, two tags and one directive.
    fn decode(opcode: u8, flags: u8, aux: u16, arg: i32) -> Result<Instruction, Undecoded> {
        let bytes = list(&[b"+", b"math.floor", b"name", b"MIN"]);
        let strings = StringTable::default()
            .grown(Reader::new(&bytes, Part::Strings))
            .unwrap();
        let [word, arg] = fixture::instruction(opcode, flags, aux, arg);
        let site = Site {
            tables: Tables {
                strings: &strings,
                numbers: 2,
                symbols: 3,
                tags: 2,
                directives: 1,
            },
            instructions: 5,
            blocks: 2,
            index: 2,
        };
        instruction(word, arg, site)
    }

    const NAME: StringIndex = StringIndex::new(2);

    /// The opcode, the flags, the `aux` and the `arg` of a pair.
    type Written = (u8, u8, u16, i32);

    fn each_decodes(pairs: &[(Written, Instruction)]) {
        for ((opcode, flags, aux, arg), read) in pairs {
            assert_eq!(decode(*opcode, *flags, *aux, *arg), Ok(*read));
        }
    }

    #[test]
    fn output_and_values_decode_with_what_they_name() {
        each_decodes(&[
            ((1, 1, 0, 0), Instruction::LineStart(LineStart::Continues)),
            ((2, 0, 0, 2), Instruction::Text(NAME)),
            (
                (6, 1, 0, 2),
                Instruction::Str {
                    string: NAME,
                    form: StrForm::StoryText,
                },
            ),
            ((7, 0, 0, -9), Instruction::Int(-9)),
            ((8, 1, 0, 1), Instruction::Num(NumberIndex::new(1))),
            ((9, 0, 3, 0), Instruction::Const(Constant::False)),
            ((9, 0, 4, 0), Instruction::Const(Constant::Cleared)),
            (
                (10, 3, 0, 2),
                Instruction::MakeTable {
                    pairs: 2,
                    last: LastValue::Spread,
                    form: TableForm::Written,
                },
            ),
            (
                (52, 0, 4, 2),
                Instruction::MakeClosure {
                    captures: 2,
                    arity: 4,
                },
            ),
            ((34, 0, 0, 2), Instruction::Sym(SymbolId::new(2))),
            (
                (35, 2, 0, 2),
                Instruction::VarPtr {
                    name: NAME,
                    scope: PointerScope::Global,
                },
            ),
            ((45, 2, 0, 0), Instruction::CountOf(CountForm::Visited)),
            ((50, 0, 1, 0), Instruction::Run(Mark::Directive(0))),
            ((50, 0, 4, 0), Instruction::Run(Mark::ValueClose)),
        ]);
    }

    #[test]
    fn calls_decode_with_the_place_of_what_they_call() {
        each_decodes(&[
            (
                (12, 3, 1, 2),
                Instruction::CallStd {
                    name: NAME,
                    arity: 1,
                    result: CallResult::Discard,
                },
            ),
            (
                (33, 4, 2, 0),
                Instruction::CallValue {
                    arguments: 2,
                    callee: CalleePlace::AboveArguments,
                },
            ),
            (
                (33, 3, 2, 2),
                Instruction::CallMethod {
                    name: NAME,
                    arguments: 2,
                    receiver: ReceiverPlace::Last,
                },
            ),
            (
                (36, 3, 0, 1),
                Instruction::Tunnel {
                    symbol: SymbolId::new(1),
                    arguments: DivertArguments::Written,
                },
            ),
            (
                (36, 0, 2, 1),
                Instruction::Call {
                    symbol: SymbolId::new(1),
                    arguments: 2,
                },
            ),
            ((37, 1, 0, 2), Instruction::TunnelVar(NAME)),
        ]);
    }

    #[test]
    fn an_operator_is_told_from_a_library_function_by_its_name() {
        each_decodes(&[
            ((18, 0, 2, 0), Instruction::Intrinsic(IntrinsicOp::Add)),
            ((18, 0, 2, 3), Instruction::Intrinsic(IntrinsicOp::Min)),
            ((18, 0, 1, 3), Instruction::Intrinsic(IntrinsicOp::Min)),
            ((18, 0, 3, 3), Instruction::Intrinsic(IntrinsicOp::Min)),
            (
                (18, 1, 1, 1),
                Instruction::Native {
                    name: StringIndex::new(1),
                    arguments: 1,
                    form: NativeForm::Call,
                },
            ),
        ]);
        assert_eq!(
            decode(18, 1, 2, 0),
            Err(Undecoded::Operand),
            "`+` as a call"
        );
    }

    #[test]
    fn a_jump_lands_on_an_instruction_of_the_chunk_or_just_past_the_last() {
        each_decodes(&[
            ((21, 0, 0, 4), Instruction::Jump { to: 5 }),
            ((21, 0, 0, -6), Instruction::Jump { to: 0 }),
            (
                (19, 1, 0, 0),
                Instruction::JumpIfKeep {
                    to: 3,
                    keep: Keep::Or,
                    decision: Decision::None,
                },
            ),
        ]);
        for opcode in [19, 20, 21, 42, 49, 53] {
            for words in [6, -8, 1, -1, i32::MAX, i32::MIN] {
                assert_eq!(
                    decode(opcode, 0, 0, words),
                    Err(Undecoded::Operand),
                    "{opcode} by {words}"
                );
            }
        }
    }

    #[test]
    fn the_test_of_an_alternator_s_arm_says_where_the_alternator_is() {
        let Ok(Instruction::JumpIfFalse {
            to: 3,
            truth: Truth::Luau,
            decision: Decision::Site,
            alternator: Some(place),
        }) = decode(20, 3, 2 * 2048 + 8, 0)
        else {
            panic!("the test of an alternator's arm")
        };

        assert_eq!((place.line(), place.column()), (2, 7));
    }

    #[test]
    fn a_done_that_holds_keeps_no_lines_and_a_loop_is_left_two_ways() {
        each_decodes(&[
            ((13, 1, 0, 4), Instruction::Done(DoneForm::WhenChoicesWait)),
            ((13, 0, 0, 0), Instruction::Done(DoneForm::Always)),
            ((32, 0, 0, 0), Instruction::Leave(LeaveTo::Break)),
            ((32, 1, 0, 0), Instruction::Leave(LeaveTo::Continue)),
        ]);
    }

    #[test]
    fn an_operand_past_what_the_program_holds_is_refused_for_every_instruction_that_names_something()
     {
        let strings = [2, 6, 12, 18, 22, 23, 35, 37, 40, 48].map(|opcode| (opcode, 0, 4));
        let symbols = [34, 36, 39, 43, 44, 46, 47].map(|opcode| (opcode, 0, 3));
        let others = [
            (8, 0, 2),
            (31, 0, 2),
            (50, 0, 2),
            (50, 1, 1),
            (50, 2, 4),
            (50, 5, 1),
        ];
        let named: Vec<_> = strings.into_iter().chain(symbols).chain(others).collect();

        for (opcode, aux, past) in named {
            let last = decode(opcode, 0, aux, past - 1);
            assert!(last.is_ok(), "{opcode} {aux}");
            for arg in [past, -1, i32::MAX, i32::MIN] {
                assert_eq!(
                    decode(opcode, 0, aux, arg),
                    Err(Undecoded::Operand),
                    "{opcode} {aux} {arg}"
                );
            }
        }
    }

    #[test]
    fn a_count_is_not_negative() {
        for opcode in [10, 27, 28, 51, 52] {
            assert_eq!(
                decode(opcode, 0, 0, -1),
                Err(Undecoded::Operand),
                "{opcode}"
            );
        }
    }

    #[test]
    fn an_operand_an_instruction_does_not_take_is_refused() {
        for opcode in [
            1, 3, 4, 5, 11, 13, 14, 15, 16, 17, 24, 25, 26, 29, 30, 32, 38, 41, 45,
        ] {
            assert!(decode(opcode, 0, 0, 0).is_ok(), "{opcode}");
            assert_eq!(decode(opcode, 0, 0, 1), Err(Undecoded::Operand));
            assert_eq!(decode(opcode, 0, 1, 0), Err(Undecoded::Operand));
        }
        assert_eq!(decode(9, 0, 5, 0), Err(Undecoded::Operand));
        assert_eq!(decode(50, 0, 7, 0), Err(Undecoded::Operand));
    }

    #[test]
    fn an_opcode_and_a_flag_the_format_does_not_define_are_named() {
        let past_the_defined = [
            2, 1, 1, 1, 1, 2, 1, 2, 1, 4, 1, 4, 2, 1, 1, 1, 2, 4, 4, 4, 1, 1, 32, 1, 1, 1, 1, 1, 1,
            1, 1, 2, 8, 1, 4, 4, 2, 1, 4, 1, 1, 1, 1, 1, 4, 1, 1, 1, 16, 1, 1, 1, 1,
        ];

        for (opcode, flags) in (1..=53).zip(past_the_defined) {
            assert_eq!(
                decode(opcode, flags, 0, 0),
                Err(Undecoded::Unknown { opcode, flags })
            );
        }
        for opcode in [0, 54, 255] {
            assert_eq!(
                decode(opcode, 0, 0, 0),
                Err(Undecoded::Unknown { opcode, flags: 0 })
            );
        }
    }
}
