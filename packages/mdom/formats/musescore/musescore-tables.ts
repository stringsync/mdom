import type { HarmonyDegreeSpec, HarmonyKindValue } from "../../harmony";
import type { NoteheadValue, NoteType, PitchSpec } from "../../note";
import type { StaffTuningSpec } from "../../staff-details";

/** Exact rational fraction `num / den` (`den > 0`) for tick-accurate beat arithmetic. */
export interface Fraction {
	readonly num: number;
	readonly den: number;
}

export const ZERO_FRACTION: Fraction = { num: 0, den: 1 };

export function fraction(num: number, den = 1): Fraction {
	if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) {
		throw new Error(`Invalid fraction: ${num}/${den}`);
	}
	const sign = den < 0 ? -1 : 1;
	const numerator = Math.round(num * sign);
	const denominator = Math.round(Math.abs(den));
	const divisor = gcd(Math.abs(numerator), denominator);
	return { num: numerator / divisor, den: denominator / divisor };
}

export function addFraction(left: Fraction, right: Fraction): Fraction {
	return fraction(
		left.num * right.den + right.num * left.den,
		left.den * right.den,
	);
}

export function mulFraction(left: Fraction, right: Fraction): Fraction {
	return fraction(left.num * right.num, left.den * right.den);
}

export function fractionToNumber(value: Fraction): number {
	return value.num / value.den;
}

export function parseFraction(text: string): Fraction {
	const trimmed = text.trim();
	const parts = trimmed.split("/");
	if (parts.length === 1) {
		const num = Number(parts[0]);
		if (!Number.isInteger(num)) {
			throw new Error(`Invalid MuseScore fraction: ${text}`);
		}
		return fraction(num, 1);
	}
	if (parts.length === 2) {
		const num = Number(parts[0]);
		const den = Number(parts[1]);
		if (!Number.isInteger(num) || !Number.isInteger(den) || den === 0) {
			throw new Error(`Invalid MuseScore fraction: ${text}`);
		}
		return fraction(num, den);
	}
	throw new Error(`Invalid MuseScore fraction: ${text}`);
}

export function gcd(left: number, right: number): number {
	let first = Math.abs(left);
	let second = Math.abs(right);
	while (second !== 0) {
		const remainder = first % second;
		first = second;
		second = remainder;
	}
	return first || 1;
}

/**
 * Converts a MuseScore Tonal Pitch Class (`tpc`, where C = 14, G = 15, F = 13)
 * into a MusicXML diatonic step and chromatic alteration.
 */
export function tpcToStepAlter(tpc: number): { step: string; alter: number } {
	if (!Number.isInteger(tpc) || tpc < -1 || tpc > 33) {
		throw new Error(`Invalid MuseScore TPC value: ${tpc}`);
	}
	const shifted = tpc + 1;
	const stepIndex = ((shifted % 7) + 7) % 7;
	const alter = Math.floor(shifted / 7) - 2;
	return { step: CIRCLE_OF_FIFTHS_STEPS[stepIndex]!, alter };
}

/**
 * Derives a written MusicXML {@link PitchSpec} from a MuseScore sounding MIDI
 * pitch, concert TPC, optional written TPC (`tpc2`), and instrument chromatic
 * transposition (sounding minus written).
 */
export function writtenPitchFromMuseScore(
	soundingMidi: number,
	tpc: number | null,
	tpc2: number | null,
	transposeChromatic = 0,
): PitchSpec {
	const writtenMidi = soundingMidi - transposeChromatic;
	const chosenTpc = tpc2 ?? tpc;
	if (chosenTpc !== null && chosenTpc >= -1 && chosenTpc <= 33) {
		const { step, alter } = tpcToStepAlter(chosenTpc);
		const naturalSemitone = STEP_TO_SEMITONE[step]!;
		const octave = Math.round((writtenMidi - naturalSemitone - alter) / 12) - 1;
		return alter === 0 ? { step, octave } : { step, octave, alter };
	}
	return midiToDefaultPitch(writtenMidi);
}

/** Converts an open-string MIDI pitch (e.g. 40 -> E2) into a {@link StaffTuningSpec}. */
export function tuningFromMidi(midi: number): StaffTuningSpec {
	return midiToDefaultPitch(midi);
}

/** Maps a MuseScore clef code (e.g. `G`, `F`, `C3`, `G8vb`, `TAB`, `PERC`) to MusicXML. */
export function clefFromMuseScore(code: string): ClefSpec | null {
	const key = code.trim();
	return Object.hasOwn(CLEF_TABLE, key) ? (CLEF_TABLE[key] ?? null) : null;
}

/** Maps a MuseScore `<durationType>` to its MusicXML note type and quarter-note fraction. */
export function durationFromMuseScore(
	durationType: string,
): DurationInfo | null {
	const key = durationType.trim();
	return Object.hasOwn(DURATION_TABLE, key)
		? (DURATION_TABLE[key] ?? null)
		: null;
}

/** Multiplier for `dots` augmentation dots: 0 -> 1/1, 1 -> 3/2, 2 -> 7/4, etc. */
export function dotMultiplier(dots: number): Fraction {
	if (dots <= 0) {
		return fraction(1, 1);
	}
	const den = 2 ** dots;
	return fraction(2 * den - 1, den);
}

/** Maps a MuseScore `<Accidental><subtype>` to a MusicXML accidental text value. */
export function accidentalFromMuseScore(subtype: string): string | null {
	const key = subtype.trim();
	return Object.hasOwn(ACCIDENTAL_TABLE, key)
		? (ACCIDENTAL_TABLE[key] ?? null)
		: null;
}

/** Maps a MuseScore `<Articulation><subtype>` (v3 or v4 SMuFL) to MusicXML marks. */
export function articulationFromMuseScore(
	subtype: string,
): ArticulationMapping | null {
	const key = subtype.trim();
	return Object.hasOwn(ARTICULATION_TABLE, key)
		? (ARTICULATION_TABLE[key] ?? null)
		: null;
}

/** Returns a valid MusicXML `<dynamics>` tag name, or null when non-standard. */
export function dynamicFromMuseScore(subtype: string): string | null {
	const clean = subtype.trim().toLowerCase();
	return VALID_MUSICXML_DYNAMICS.has(clean) ? clean : null;
}

/** Maps a MuseScore drum or note `<head>` name to a MusicXML {@link NoteheadValue}. */
export function noteheadFromMuseScore(head: string): NoteheadValue | null {
	const key = head.trim();
	return Object.hasOwn(NOTEHEAD_TABLE, key)
		? (NOTEHEAD_TABLE[key] ?? null)
		: null;
}

/**
 * Converts a MuseScore percussion `<Drum><line>` (half-spaces below the top
 * staff line, where `0` = F5 on a 5-line percussion staff) into a MusicXML
 * `<unpitched>` display step and octave.
 */
export function percussionDisplayFromLine(line: number): {
	step: string;
	octave: number;
} {
	const diatonicIndex = 38 - line;
	const stepIndex = ((diatonicIndex % 7) + 7) % 7;
	const octave = Math.floor(diatonicIndex / 7);
	return { step: DIATONIC_STEPS[stepIndex]!, octave };
}

/** Maps a MuseScore `<Harmony><name>` suffix into a MusicXML kind and degrees. */
export function harmonyQualityFromMuseScore(
	rawName: string,
): ParsedHarmonyQuality {
	const name = rawName.trim();
	const exact = HARMONY_QUALITY_MAP.get(name);
	if (exact) {
		return exact;
	}
	return { kind: "other", text: name };
}

/** Maps a MuseScore `<BarLine><subtype>` into MusicXML barline style and repeat flags. */
export function barlineFromMuseScore(subtype: string): BarlineMapping | null {
	const key = subtype.trim();
	return Object.hasOwn(BARLINE_TABLE, key)
		? (BARLINE_TABLE[key] ?? null)
		: null;
}

/**
 * Computes the written key fifths for a transposing instrument when `<actualKey>`
 * is absent (such as MuseScore 3 `<KeySig><accidental>`).
 */
export function writtenKeyFromConcert(
	concertFifths: number,
	transposeChromatic: number,
	transposeDiatonic: number,
): number {
	if (transposeChromatic === 0 && transposeDiatonic === 0) {
		return concertFifths;
	}
	// Sounding = written + transpose, so written = sounding - transpose.
	const targetDiatonic = ((-transposeDiatonic % 7) + 7) % 7;
	const targetChromatic = ((-transposeChromatic % 12) + 12) % 12;
	for (let shift = -7; shift <= 7; shift++) {
		const dia = (((shift * 4) % 7) + 7) % 7;
		const chr = (((shift * 7) % 12) + 12) % 12;
		if (dia === targetDiatonic && chr === targetChromatic) {
			let written = concertFifths + shift;
			while (written > 7) {
				written -= 12;
			}
			while (written < -7) {
				written += 12;
			}
			return written;
		}
	}
	return concertFifths;
}

export interface ClefSpec {
	sign: string;
	line?: number;
	octaveChange?: number;
}

export interface DurationInfo {
	type: NoteType;
	quarterFraction: Fraction;
}

export interface ArticulationMapping {
	kind: "articulation" | "bowing" | "harmonic" | "ornament";
	names: readonly string[];
	placement?: "above" | "below";
}

export interface ParsedHarmonyQuality {
	kind: HarmonyKindValue;
	text?: string;
	degrees?: HarmonyDegreeSpec[];
}

export interface BarlineMapping {
	barStyle?: string;
	repeat?: "forward" | "backward" | "both";
}

const CIRCLE_OF_FIFTHS_STEPS = ["F", "C", "G", "D", "A", "E", "B"] as const;
const DIATONIC_STEPS = ["C", "D", "E", "F", "G", "A", "B"] as const;
const STEP_TO_SEMITONE: Readonly<Record<string, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

function midiToDefaultPitch(midi: number): {
	step: string;
	octave: number;
	alter?: number;
} {
	const pitchClass = ((midi % 12) + 12) % 12;
	const octave = Math.floor(midi / 12) - 1;
	const table: ReadonlyArray<{ step: string; alter?: number }> = [
		{ step: "C" },
		{ step: "C", alter: 1 },
		{ step: "D" },
		{ step: "E", alter: -1 },
		{ step: "E" },
		{ step: "F" },
		{ step: "F", alter: 1 },
		{ step: "G" },
		{ step: "A", alter: -1 },
		{ step: "A" },
		{ step: "B", alter: -1 },
		{ step: "B" },
	];
	const entry = table[pitchClass]!;
	return entry.alter === undefined
		? { step: entry.step, octave }
		: { step: entry.step, octave, alter: entry.alter };
}

const CLEF_TABLE: Readonly<Record<string, ClefSpec>> = {
	G: { sign: "G", line: 2 },
	G1: { sign: "G", line: 1 },
	G8va: { sign: "G", line: 2, octaveChange: 1 },
	G15ma: { sign: "G", line: 2, octaveChange: 2 },
	G8vb: { sign: "G", line: 2, octaveChange: -1 },
	G8vbp: { sign: "G", line: 2, octaveChange: -1 },
	G8vbm: { sign: "G", line: 2, octaveChange: -1 },
	G15mb: { sign: "G", line: 2, octaveChange: -2 },
	F: { sign: "F", line: 4 },
	F8va: { sign: "F", line: 4, octaveChange: 1 },
	F15ma: { sign: "F", line: 4, octaveChange: 2 },
	F8vb: { sign: "F", line: 4, octaveChange: -1 },
	F15mb: { sign: "F", line: 4, octaveChange: -2 },
	F3: { sign: "F", line: 3 },
	F5: { sign: "F", line: 5 },
	C1: { sign: "C", line: 1 },
	C2: { sign: "C", line: 2 },
	C3: { sign: "C", line: 3 },
	C4: { sign: "C", line: 4 },
	C4_8vb: { sign: "C", line: 4, octaveChange: -1 },
	C5: { sign: "C", line: 5 },
	PERC: { sign: "percussion", line: 2 },
	PERC2: { sign: "percussion", line: 2 },
	TAB: { sign: "TAB", line: 5 },
	TAB2: { sign: "TAB", line: 5 },
	TAB4: { sign: "TAB", line: 5 },
	TAB4_SERIF: { sign: "TAB", line: 5 },
	TAB_SERIF: { sign: "TAB", line: 5 },
	NONE: { sign: "none" },
};

const DURATION_TABLE: Readonly<Record<string, DurationInfo>> = {
	whole: { type: "whole", quarterFraction: fraction(4, 1) },
	half: { type: "half", quarterFraction: fraction(2, 1) },
	quarter: { type: "quarter", quarterFraction: fraction(1, 1) },
	eighth: { type: "eighth", quarterFraction: fraction(1, 2) },
	"16th": { type: "16th", quarterFraction: fraction(1, 4) },
	"32nd": { type: "32nd", quarterFraction: fraction(1, 8) },
	"64th": { type: "64th", quarterFraction: fraction(1, 16) },
	"128th": { type: "128th", quarterFraction: fraction(1, 32) },
	"256th": { type: "256th", quarterFraction: fraction(1, 64) },
};

const ACCIDENTAL_TABLE: Readonly<Record<string, string>> = {
	accidentalSharp: "sharp",
	accidentalFlat: "flat",
	accidentalNatural: "natural",
	accidentalDoubleSharp: "double-sharp",
	accidentalDoubleFlat: "flat-flat",
	accidentalTripleSharp: "triple-sharp",
	accidentalTripleFlat: "triple-flat",
	accidentalSharpSharp: "sharp-sharp",
	accidentalNaturalSharp: "natural-sharp",
	accidentalNaturalFlat: "natural-flat",
	sharp: "sharp",
	flat: "flat",
	natural: "natural",
	sharp2: "double-sharp",
	flat2: "flat-flat",
	"double-sharp": "double-sharp",
	"flat-flat": "flat-flat",
};

const ARTICULATION_TABLE: Readonly<Record<string, ArticulationMapping>> = {
	articStaccatoAbove: {
		kind: "articulation",
		names: ["staccato"],
		placement: "above",
	},
	articStaccatoBelow: {
		kind: "articulation",
		names: ["staccato"],
		placement: "below",
	},
	staccato: { kind: "articulation", names: ["staccato"] },
	articStaccatissimoAbove: {
		kind: "articulation",
		names: ["staccatissimo"],
		placement: "above",
	},
	articStaccatissimoBelow: {
		kind: "articulation",
		names: ["staccatissimo"],
		placement: "below",
	},
	articStaccatissimoWedgeAbove: {
		kind: "articulation",
		names: ["staccatissimo"],
		placement: "above",
	},
	articStaccatissimoWedgeBelow: {
		kind: "articulation",
		names: ["staccatissimo"],
		placement: "below",
	},
	staccatissimo: { kind: "articulation", names: ["staccatissimo"] },
	articAccentAbove: {
		kind: "articulation",
		names: ["accent"],
		placement: "above",
	},
	articAccentBelow: {
		kind: "articulation",
		names: ["accent"],
		placement: "below",
	},
	sforzato: { kind: "articulation", names: ["accent"] },
	accent: { kind: "articulation", names: ["accent"] },
	articTenutoAbove: {
		kind: "articulation",
		names: ["tenuto"],
		placement: "above",
	},
	articTenutoBelow: {
		kind: "articulation",
		names: ["tenuto"],
		placement: "below",
	},
	tenuto: { kind: "articulation", names: ["tenuto"] },
	articMarcatoAbove: {
		kind: "articulation",
		names: ["strong-accent"],
		placement: "above",
	},
	articMarcatoBelow: {
		kind: "articulation",
		names: ["strong-accent"],
		placement: "below",
	},
	marcato: { kind: "articulation", names: ["strong-accent"] },
	articTenutoStaccatoAbove: {
		kind: "articulation",
		names: ["detached-legato"],
		placement: "above",
	},
	articTenutoStaccatoBelow: {
		kind: "articulation",
		names: ["detached-legato"],
		placement: "below",
	},
	portato: { kind: "articulation", names: ["detached-legato"] },
	articAccentStaccatoAbove: {
		kind: "articulation",
		names: ["accent", "staccato"],
		placement: "above",
	},
	articAccentStaccatoBelow: {
		kind: "articulation",
		names: ["accent", "staccato"],
		placement: "below",
	},
	articMarcatoStaccatoAbove: {
		kind: "articulation",
		names: ["strong-accent", "staccato"],
		placement: "above",
	},
	articMarcatoStaccatoBelow: {
		kind: "articulation",
		names: ["strong-accent", "staccato"],
		placement: "below",
	},
	articMarcatoTenutoAbove: {
		kind: "articulation",
		names: ["strong-accent", "tenuto"],
		placement: "above",
	},
	articMarcatoTenutoBelow: {
		kind: "articulation",
		names: ["strong-accent", "tenuto"],
		placement: "below",
	},
	articStressAbove: {
		kind: "articulation",
		names: ["stress"],
		placement: "above",
	},
	articStressBelow: {
		kind: "articulation",
		names: ["stress"],
		placement: "below",
	},
	articUnstressAbove: {
		kind: "articulation",
		names: ["unstress"],
		placement: "above",
	},
	articUnstressBelow: {
		kind: "articulation",
		names: ["unstress"],
		placement: "below",
	},
	pluckedSnapPizzicatoAbove: {
		kind: "articulation",
		names: ["plop"],
		placement: "above",
	},
	stringsUpBow: { kind: "bowing", names: ["up"] },
	upbow: { kind: "bowing", names: ["up"] },
	stringsDownBow: { kind: "bowing", names: ["down"] },
	downbow: { kind: "bowing", names: ["down"] },
	stringsHarmonic: { kind: "harmonic", names: ["natural"] },
	ouvert: { kind: "harmonic", names: ["natural"] },
	ornamentTrill: { kind: "ornament", names: ["trill-mark"] },
	trill: { kind: "ornament", names: ["trill-mark"] },
	ornamentTurn: { kind: "ornament", names: ["turn"] },
	ornamentTurnInverted: { kind: "ornament", names: ["inverted-turn"] },
	ornamentMordent: { kind: "ornament", names: ["mordent"] },
	ornamentShortTrill: { kind: "ornament", names: ["inverted-mordent"] },
};

const VALID_MUSICXML_DYNAMICS = new Set([
	"p",
	"pp",
	"ppp",
	"pppp",
	"ppppp",
	"pppppp",
	"f",
	"ff",
	"fff",
	"ffff",
	"fffff",
	"ffffff",
	"mp",
	"mf",
	"sf",
	"sfp",
	"sfpp",
	"fp",
	"rf",
	"rfz",
	"sfz",
	"sffz",
	"fz",
	"n",
	"pf",
	"sfzp",
]);

const NOTEHEAD_TABLE: Readonly<Record<string, NoteheadValue>> = {
	normal: "normal",
	cross: "x",
	plus: "x",
	xcircle: "circle-x",
	diamond: "diamond",
	triangle: "triangle",
	slash: "slash",
	slash2: "slash",
	none: "none",
};

const HARMONY_QUALITY_MAP = new Map<string, ParsedHarmonyQuality>([
	["", { kind: "major" }],
	["maj", { kind: "major", text: "" }],
	["M", { kind: "major", text: "" }],
	["m", { kind: "minor", text: "m" }],
	["min", { kind: "minor", text: "m" }],
	["-", { kind: "minor", text: "m" }],
	["aug", { kind: "augmented", text: "aug" }],
	["+", { kind: "augmented", text: "+" }],
	["dim", { kind: "diminished", text: "dim" }],
	["o", { kind: "diminished", text: "dim" }],
	["\u00b0", { kind: "diminished", text: "dim" }],
	["7", { kind: "dominant", text: "7" }],
	["dom7", { kind: "dominant", text: "7" }],
	["maj7", { kind: "major-seventh", text: "maj7" }],
	["M7", { kind: "major-seventh", text: "maj7" }],
	["^7", { kind: "major-seventh", text: "maj7" }],
	["t7", { kind: "major-seventh", text: "maj7" }],
	["\u03947", { kind: "major-seventh", text: "maj7" }],
	["m7", { kind: "minor-seventh", text: "m7" }],
	["min7", { kind: "minor-seventh", text: "m7" }],
	["-7", { kind: "minor-seventh", text: "m7" }],
	["dim7", { kind: "diminished-seventh", text: "dim7" }],
	["o7", { kind: "diminished-seventh", text: "dim7" }],
	["\u00b07", { kind: "diminished-seventh", text: "dim7" }],
	["aug7", { kind: "augmented-seventh", text: "aug7" }],
	["+7", { kind: "augmented-seventh", text: "+7" }],
	["7#5", { kind: "augmented-seventh", text: "7#5" }],
	["m7b5", { kind: "half-diminished", text: "m7b5" }],
	["0", { kind: "half-diminished", text: "m7b5" }],
	["07", { kind: "half-diminished", text: "m7b5" }],
	["\u00f8", { kind: "half-diminished", text: "m7b5" }],
	["\u00f87", { kind: "half-diminished", text: "m7b5" }],
	["mmaj7", { kind: "major-minor", text: "m(maj7)" }],
	["m(maj7)", { kind: "major-minor", text: "m(maj7)" }],
	["mM7", { kind: "major-minor", text: "m(maj7)" }],
	["6", { kind: "major-sixth", text: "6" }],
	["m6", { kind: "minor-sixth", text: "m6" }],
	["min6", { kind: "minor-sixth", text: "m6" }],
	["9", { kind: "dominant-ninth", text: "9" }],
	["maj9", { kind: "major-ninth", text: "maj9" }],
	["M9", { kind: "major-ninth", text: "maj9" }],
	["^9", { kind: "major-ninth", text: "maj9" }],
	["m9", { kind: "minor-ninth", text: "m9" }],
	["min9", { kind: "minor-ninth", text: "m9" }],
	["-9", { kind: "minor-ninth", text: "m9" }],
	["11", { kind: "dominant-11th", text: "11" }],
	["maj11", { kind: "major-11th", text: "maj11" }],
	["m11", { kind: "minor-11th", text: "m11" }],
	["13", { kind: "dominant-13th", text: "13" }],
	["maj13", { kind: "major-13th", text: "maj13" }],
	["m13", { kind: "minor-13th", text: "m13" }],
	["sus2", { kind: "suspended-second", text: "sus2" }],
	["sus4", { kind: "suspended-fourth", text: "sus4" }],
	["sus", { kind: "suspended-fourth", text: "sus4" }],
	["5", { kind: "power", text: "5" }],
	[
		"add9",
		{
			kind: "major",
			text: "add9",
			degrees: [{ value: 9, alter: 0, type: "add" }],
		},
	],
	[
		"madd9",
		{
			kind: "minor",
			text: "m(add9)",
			degrees: [{ value: 9, alter: 0, type: "add" }],
		},
	],
	[
		"7b9",
		{
			kind: "dominant",
			text: "7b9",
			degrees: [{ value: 9, alter: -1, type: "add" }],
		},
	],
	[
		"7#9",
		{
			kind: "dominant",
			text: "7#9",
			degrees: [{ value: 9, alter: 1, type: "add" }],
		},
	],
	[
		"7b5",
		{
			kind: "dominant",
			text: "7b5",
			degrees: [{ value: 5, alter: -1, type: "alter" }],
		},
	],
	[
		"7sus4",
		{
			kind: "dominant",
			text: "7sus4",
			degrees: [
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			],
		},
	],
]);

const BARLINE_TABLE: Readonly<Record<string, BarlineMapping>> = {
	normal: { barStyle: "regular" },
	double: { barStyle: "light-light" },
	end: { barStyle: "light-heavy" },
	"reverse-end": { barStyle: "heavy-light" },
	heavy: { barStyle: "heavy" },
	dashed: { barStyle: "dashed" },
	dotted: { barStyle: "dotted" },
	tick: { barStyle: "tick" },
	short: { barStyle: "short" },
	"start-repeat": { barStyle: "heavy-light", repeat: "forward" },
	"end-repeat": { barStyle: "light-heavy", repeat: "backward" },
	"end-start-repeat": { barStyle: "light-heavy", repeat: "both" },
};
