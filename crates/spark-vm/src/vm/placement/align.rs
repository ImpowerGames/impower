//! The prints by which the sources of statements and of their parts are told apart.

use alloc::string::String;

/// The hash of a source, as its two words.
pub(crate) type Print = [i32; 2];

/// The multiplier of the hash's first word.
const PRIME: u32 = 0x0100_0193;

/// The print of the part whose source has the hash that a program writes as `text`.
pub(crate) fn print_of(text: &[u8]) -> Print {
    let text = String::from_utf8_lossy(text);
    let mut words = [0x811c_9dc5, PRIME ^ 0x9e37_79b9];
    let mut length: u32 = 0;
    for unit in text.encode_utf16() {
        let [first, second] = words.map(|word| word ^ u32::from(unit));
        words = [
            first.wrapping_mul(PRIME),
            second.wrapping_mul(PRIME.wrapping_add(0x100)),
        ];
        length = length.wrapping_add(1);
    }
    let [first, second] = words;
    [first ^ length, second].map(|word| spread(word).cast_signed())
}

/// Spreads the bits of a word over all of it.
const fn spread(mut word: u32) -> u32 {
    word ^= word >> 16;
    word = word.wrapping_mul(0x85eb_ca6b);
    word ^= word >> 13;
    word = word.wrapping_mul(0xc2b2_ae35);
    word ^ (word >> 16)
}

#[cfg(test)]
mod tests {
    use super::print_of;

    #[test]
    fn a_print_is_the_hash_the_compiler_side_gives_the_same_text() {
        assert_eq!(print_of(b""), [-1_421_968_373, -1_487_728_713]);
        assert_eq!(print_of(b"1f"), [-1_384_177_323, 1_450_510_920]);
        let past_ascii = "é𝄞x";
        assert_eq!(
            print_of(past_ascii.as_bytes()),
            [-2_000_109_254, 287_380_714]
        );
    }
}
