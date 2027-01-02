//! The story's random generator.
//!
//! A [`Random`] is two whole numbers, the seed and the last draw, and a save holds both, so a story that is loaded goes on drawing as the one that was saved. Each draw is one step of the generator `x * 48271 mod (2^31 - 1)` from the sum of the two, in whole-number arithmetic, so every machine draws the same. The generator also counts the draws of the operation that is running, which its result reports.

use alloc::vec::Vec;

/// What each step of the generator is taken modulo, 2^31 - 1.
const MODULUS: i64 = 2_147_483_647;

/// What each step of the generator multiplies by.
const MULTIPLIER: i64 = 48_271;

/// How many seeds a story that was given none can begin with.
const FRESH_SEEDS: u32 = 100;

/// A story's random generator: its seed, the last draw, and how often the running operation drew.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Random {
    seed: i64,
    previous: u32,
    draws: u32,
    /// Whether the running operation gave it a seed.
    seeded: bool,
}

impl Random {
    /// The generator of a story that begins with the seed `seed`.
    pub(crate) const fn new(seed: i64) -> Self {
        Self::after(seed, 0)
    }

    /// The generator of a story that goes on from the draw `previous` under the seed `seed`.
    pub(crate) const fn after(seed: i64, previous: u32) -> Self {
        Self {
            seed,
            previous,
            draws: 0,
            seeded: false,
        }
    }

    /// The seed.
    pub(crate) const fn seeded(&self) -> i64 {
        self.seed
    }

    /// The last draw, which is 0 where there was none under the seed.
    pub(crate) const fn previous(&self) -> u32 {
        self.previous
    }

    /// The seed of a story that is given none and begins `unix_time` seconds after the Unix epoch: one of a hundred, by the millisecond.
    pub(crate) fn fresh_seed(unix_time: f64) -> i64 {
        let milliseconds = libm::floor(unix_time * 1000.0) as i64;
        (step_from(milliseconds as i128) % FRESH_SEEDS) as i64
    }

    /// Draws the next number, from 1 to 2^31 - 2.
    pub(crate) const fn draw(&mut self) -> u32 {
        self.draws = self.draws.saturating_add(1);
        self.previous = step_from(self.seed as i128 + self.previous as i128);
        self.previous
    }

    /// The arm, counted from 0, that a shuffle of `arms` arms deals at `place`, counted from 0 on through its rounds. `name` tells one shuffle from another under the same seed, and is the number that [`Random::name_number`] gives its name. Each round begins a generator of its own from the three, whose steps pick each arm out of those the round has left, so the story's own draws are as they were. The sum of the name and the seed is scattered, and so is that with the round added, so the rounds of one shuffle, and those of two whose names or seeds are close, have nothing to do with each other. It counts as one draw. A shuffle of no arms deals the arm 0. Dealing takes as many steps as the arm's place in its round.
    pub(crate) fn deal(&mut self, name: u32, place: u64, arms: usize) -> usize {
        self.draws = self.draws.saturating_add(1);
        let in_round = (arms as u64).max(1);
        let round = place / in_round;
        let first_round = scatter((i128::from(name) + i128::from(self.seed)) as u32);
        let mut state = i128::from(scatter(first_round.wrapping_add(round as u32)));
        let mut picks = Vec::new();
        for dealt in 0..=place % in_round {
            let step = step_from(state);
            picks.push(u64::from(step) % (in_round - dealt));
            state = i128::from(step);
        }
        let last = picks.pop().unwrap_or(0);
        let arm = picks
            .iter()
            .rev()
            .fold(last, |arm, dealt| if arm < *dealt { arm } else { arm + 1 });
        arm as usize
    }

    /// The number that stands for a shuffle's name, given by its UTF-16 units. Each unit is joined by an exclusive or to what the units before it came to and the result is scattered, so the number follows from the order of the units as well as from what they are.
    pub(crate) fn name_number(units: impl Iterator<Item = u16>) -> u32 {
        units.fold(0, |number, unit| scatter(number ^ u32::from(unit)))
    }

    /// Begins again from `seed`, as if nothing had been drawn.
    pub(crate) const fn seed(&mut self, seed: i64) {
        self.seed = seed;
        self.previous = 0;
        self.seeded = true;
    }

    /// Goes on from the draw `previous` under the seed it has.
    pub(crate) const fn go_on_from(&mut self, previous: u32) {
        self.previous = previous;
    }

    /// The seed and the last draw, which say what every later draw is.
    pub(crate) const fn state(&self) -> (i64, u32) {
        (self.seed, self.previous)
    }

    /// Begins an operation, whose draws are counted from none.
    pub(crate) const fn begin_count(&mut self) {
        self.draws = 0;
        self.seeded = false;
    }

    /// Whether the running operation drew or gave the generator a seed.
    pub(crate) const fn was_used(&self) -> bool {
        self.draws > 0 || self.seeded
    }

    /// How often the running operation drew.
    pub(crate) const fn draws(&self) -> u32 {
        self.draws
    }
}

/// The step of the generator from `state`, which is first brought into the generator's own range, from 1 to 2^31 - 2. No step leaves the state 0, so where the state comes to 0 the last number of the range stands in for it.
const fn step_from(state: i128) -> u32 {
    let remainder = (state % MODULUS as i128) as i64;
    let within = if remainder < 0 {
        remainder + MODULUS - 1
    } else {
        remainder
    };
    let within = if within == 0 { MODULUS - 1 } else { within };
    (within * MULTIPLIER % MODULUS) as u32
}

/// A number whose bits each follow from all the bits of `value`, and no other value gives it, so values that are one apart give numbers with no pattern between them. It is the last step of the hash MurmurHash3.
const fn scatter(value: u32) -> u32 {
    let bits = (value ^ (value >> 16)).wrapping_mul(0x85eb_ca6b);
    let bits = (bits ^ (bits >> 13)).wrapping_mul(0xc2b2_ae35);
    bits ^ (bits >> 16)
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;

    use super::{MODULUS, Random};

    #[test]
    fn a_draw_follows_from_the_seed_and_the_last_draw() {
        let mut random = Random::new(1);

        assert_eq!([random.draw(), random.draw()], [48_271, 182_654_065]);
        assert_eq!(random.draws(), 2);

        random.seed(1);
        assert_eq!(random.draw(), 48_271);
        random.begin_count();
        assert_eq!(random.draws(), 0);
    }

    #[test]
    fn a_seed_of_any_size_draws_other_numbers_of_the_generator_s_range_each_time() {
        let edges = [MODULUS - 1, MODULUS, MODULUS + 1, 2 * MODULUS - 1];
        let edges = edges.into_iter().flat_map(|edge| [edge, -edge]);
        for seed in edges.chain([0, -1, i64::MAX, i64::MAX - 1023, i64::MIN]) {
            let mut random = Random::new(seed);
            let draws = [(); 100].map(|()| random.draw());
            assert!(draws.iter().all(|draw| (1..=2_147_483_646).contains(draw)));
            assert!(draws.windows(2).all(|pair| pair[0] != pair[1]), "{seed}");
        }
    }

    #[test]
    fn a_seed_that_comes_to_0_draws_as_a_seed_of_0_does() {
        let first = |seed: i64| Random::new(seed).draw();

        assert_eq!(first(1 - MODULUS), first(0));
        assert_eq!(first(0), first(MODULUS - 1));
        assert_eq!(first(-1), first(MODULUS - 2));
    }

    #[test]
    fn a_shuffle_deals_what_the_generator_s_steps_pick_and_leaves_the_story_s_own_draws() {
        let mut random = Random::new(1);
        let round = |random: &mut Random, first: u64| {
            let places = first..first + 3;
            places
                .map(|place| random.deal(9, place, 3))
                .collect::<Vec<_>>()
        };

        assert_eq!(round(&mut random, 0), [1, 0, 2]);
        assert_eq!(round(&mut random, 3), [0, 2, 1]);
        assert_eq!(random.draws(), 6);
        assert_eq!(random.draw(), Random::new(1).draw());
        assert_eq!(random.deal(9, 7, 0), 0);
    }

    #[test]
    fn a_shuffle_deals_each_arm_once_in_each_round_and_a_million_arms_as_fast_as_a_few() {
        for arms in 1..=12 {
            let mut random = Random::new(-7);
            for round in 0..20 {
                let first = round * arms as u64;
                let places = first..first + arms as u64;
                let mut dealt: Vec<usize> =
                    places.map(|place| random.deal(5, place, arms)).collect();
                dealt.sort_unstable();
                assert!(dealt.into_iter().eq(0..arms));
            }
        }

        assert!(Random::new(1).deal(9, 999_999, 1_000_000) < 1_000_000);
    }

    #[test]
    fn a_shuffle_of_two_arms_repeats_the_round_before_as_often_as_not() {
        let mut repeats = 0;
        for seed in 0..100 {
            let mut random = Random::new(seed);
            let opens: Vec<usize> = (0..100).map(|round| random.deal(9, round * 2, 2)).collect();
            let repeated = opens.windows(2).filter(|pair| pair[0] == pair[1]).count();
            assert!((25..75).contains(&repeated), "{seed}: {repeated}");
            repeats += repeated;
        }
        assert!((4_750..5_150).contains(&repeats), "{repeats}");
    }

    #[test]
    fn a_shuffle_of_three_arms_deals_each_order_after_each_other_about_as_often() {
        let mut follows = [[0_u32; 3]; 3];
        for seed in 0..100 {
            let mut random = Random::new(seed);
            let mut before = random.deal(9, 0, 3);
            for round in 1..=90 {
                let opens = random.deal(9, round * 3, 3);
                follows[before][opens] += 1;
                before = opens;
            }
        }
        let counts = follows.as_flattened();
        assert!(
            counts.iter().all(|count| (880..1_120).contains(count)),
            "{counts:?}"
        );
    }

    #[test]
    fn a_shuffle_whose_generator_would_begin_at_0_is_dealt_in_an_order_of_its_own() {
        let round = |seed: i64| {
            let mut random = Random::new(seed);
            [0, 1, 2, 3, 4].map(|place| random.deal(9, place, 5))
        };

        assert_eq!(round(-9), [1, 2, 3, 0, 4]);
        for seed in [i64::MAX, i64::MIN] {
            let mut dealt = round(seed);
            dealt.sort_unstable();
            assert_eq!(dealt, [0, 1, 2, 3, 4]);
        }
    }

    #[test]
    fn a_name_s_number_follows_from_the_order_of_its_letters() {
        let number = |name: &str| Random::name_number(name.encode_utf16());

        assert_eq!(number(""), 0);
        assert_eq!(number("ab"), number("ab"));
        assert_ne!(number("ab"), number("ba"));
        assert_ne!(number("ab"), number("abab"));
        assert_ne!(number("bb"), number("ac"));
    }

    #[test]
    fn a_story_given_no_seed_takes_one_from_the_time() {
        assert_eq!(Random::fresh_seed(1_779_148_800.0), 76);
        assert_eq!(Random::fresh_seed(f64::NAN), Random::fresh_seed(0.0));
    }
}
