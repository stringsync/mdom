import type { PitchSpec } from "../../note";
import type {
	AlphaTexKeySignature,
	AlphaTexTuningPitch,
} from "./alpha-tex-ast";

/** Resolves alphaTex pitch tokens, string tunings, key signatures, and MIDI-to-pitch spelling. */
export class AlphaTexPitchResolver {
	/** Default standard 6-string guitar tuning ordered string 1 (E4) to string 6 (E2). */
	standardGuitarTuning(): AlphaTexTuningPitch[] {
		return STANDARD_GUITAR_STRINGS.map((token) => {
			const parsed = this.parseTuningPitch(token);
			if (!parsed) {
				throw new Error(`alphaTex: invalid built-in tuning pitch ${token}`);
			}
			return parsed;
		});
	}

	/** Parse a pitch name like `C4`, `F#3`, `Bb2`, `E-1`, or `C##4` into a {@link PitchSpec}, or null. */
	parsePitch(token: string): PitchSpec | null {
		if (token.length < 2) {
			return null;
		}
		const step = token[0]!.toUpperCase();
		if (STEP_SEMITONES[step] === undefined) {
			return null;
		}
		let index = 1;
		let alter = 0;
		while (index < token.length) {
			const ch = token[index]!;
			if (ch === "#") {
				alter += 1;
				index++;
			} else if (ch === "b") {
				alter -= 1;
				index++;
			} else {
				break;
			}
		}
		if (alter < -2 || alter > 2 || index >= token.length) {
			return null;
		}
		let negative = false;
		if (token[index] === "-") {
			negative = true;
			index++;
		}
		if (index >= token.length) {
			return null;
		}
		let octave = 0;
		for (; index < token.length; index++) {
			const code = token.charCodeAt(index);
			if (code < 48 || code > 57) {
				return null;
			}
			octave = octave * 10 + (code - 48);
		}
		if (negative) {
			octave = -octave;
		}
		if (octave < -1 || octave > 9) {
			return null;
		}
		return alter === 0 ? { step, octave } : { step, alter, octave };
	}

	/** Parse an open-string tuning token like `E4` or `Bb2` with its MIDI number, or null. */
	parseTuningPitch(token: string): AlphaTexTuningPitch | null {
		const pitch = this.parsePitch(token);
		if (!pitch) {
			return null;
		}
		const alter = pitch.alter ?? 0;
		const midi = this.pitchToMidi(pitch);
		if (midi < 0 || midi > 127) {
			return null;
		}
		return {
			step: pitch.step,
			alter,
			octave: pitch.octave,
			midi,
		};
	}

	/** Parse an alphaTex key signature value such as `C`, `Am`, `F#m`, `Bb`, `Gmajor`, or `-2`. */
	parseKeySignature(token: string): AlphaTexKeySignature | null {
		const lowered = token.toLowerCase();
		const named = Object.hasOwn(KEY_SIGNATURES, lowered)
			? KEY_SIGNATURES[lowered]
			: undefined;
		if (named) {
			return named;
		}
		if (/^-?[0-7]$/.test(token)) {
			return { fifths: Number(token), mode: "major" };
		}
		return null;
	}

	/** Convert a {@link PitchSpec} into its MIDI note number (`C4` = 60). */
	pitchToMidi(pitch: PitchSpec): number {
		const base = STEP_SEMITONES[pitch.step.toUpperCase()] ?? 0;
		return (pitch.octave + 1) * 12 + base + (pitch.alter ?? 0);
	}

	/** Spell a MIDI note number as a {@link PitchSpec}, preferring flats for flat key signatures. */
	midiToPitch(midi: number, fifths: number): PitchSpec {
		const clamped = Math.max(0, Math.min(127, Math.round(midi)));
		const pitchClass = ((clamped % 12) + 12) % 12;
		const octave = Math.floor(clamped / 12) - 1;
		const spelling =
			fifths < 0 ? FLAT_SPELLINGS[pitchClass]! : SHARP_SPELLINGS[pitchClass]!;
		return spelling.alter === 0
			? { step: spelling.step, octave }
			: { step: spelling.step, alter: spelling.alter, octave };
	}
}

const STEP_SEMITONES: Readonly<Record<string, number>> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const SHARP_SPELLINGS: readonly { step: string; alter: number }[] = [
	{ step: "C", alter: 0 },
	{ step: "C", alter: 1 },
	{ step: "D", alter: 0 },
	{ step: "D", alter: 1 },
	{ step: "E", alter: 0 },
	{ step: "F", alter: 0 },
	{ step: "F", alter: 1 },
	{ step: "G", alter: 0 },
	{ step: "G", alter: 1 },
	{ step: "A", alter: 0 },
	{ step: "A", alter: 1 },
	{ step: "B", alter: 0 },
];

const FLAT_SPELLINGS: readonly { step: string; alter: number }[] = [
	{ step: "C", alter: 0 },
	{ step: "D", alter: -1 },
	{ step: "D", alter: 0 },
	{ step: "E", alter: -1 },
	{ step: "E", alter: 0 },
	{ step: "F", alter: 0 },
	{ step: "G", alter: -1 },
	{ step: "G", alter: 0 },
	{ step: "A", alter: -1 },
	{ step: "A", alter: 0 },
	{ step: "B", alter: -1 },
	{ step: "B", alter: 0 },
];

const KEY_SIGNATURES: Readonly<Record<string, AlphaTexKeySignature>> = {
	cb: { fifths: -7, mode: "major" },
	cbmajor: { fifths: -7, mode: "major" },
	gb: { fifths: -6, mode: "major" },
	gbmajor: { fifths: -6, mode: "major" },
	db: { fifths: -5, mode: "major" },
	dbmajor: { fifths: -5, mode: "major" },
	ab: { fifths: -4, mode: "major" },
	abmajor: { fifths: -4, mode: "major" },
	eb: { fifths: -3, mode: "major" },
	ebmajor: { fifths: -3, mode: "major" },
	bb: { fifths: -2, mode: "major" },
	bbmajor: { fifths: -2, mode: "major" },
	f: { fifths: -1, mode: "major" },
	fmajor: { fifths: -1, mode: "major" },
	c: { fifths: 0, mode: "major" },
	cmajor: { fifths: 0, mode: "major" },
	g: { fifths: 1, mode: "major" },
	gmajor: { fifths: 1, mode: "major" },
	d: { fifths: 2, mode: "major" },
	dmajor: { fifths: 2, mode: "major" },
	a: { fifths: 3, mode: "major" },
	amajor: { fifths: 3, mode: "major" },
	e: { fifths: 4, mode: "major" },
	emajor: { fifths: 4, mode: "major" },
	b: { fifths: 5, mode: "major" },
	bmajor: { fifths: 5, mode: "major" },
	"f#": { fifths: 6, mode: "major" },
	"f#major": { fifths: 6, mode: "major" },
	"c#": { fifths: 7, mode: "major" },
	"c#major": { fifths: 7, mode: "major" },
	abm: { fifths: -7, mode: "minor" },
	abminor: { fifths: -7, mode: "minor" },
	ebm: { fifths: -6, mode: "minor" },
	ebminor: { fifths: -6, mode: "minor" },
	bbm: { fifths: -5, mode: "minor" },
	bbminor: { fifths: -5, mode: "minor" },
	fm: { fifths: -4, mode: "minor" },
	fminor: { fifths: -4, mode: "minor" },
	cm: { fifths: -3, mode: "minor" },
	cminor: { fifths: -3, mode: "minor" },
	gm: { fifths: -2, mode: "minor" },
	gminor: { fifths: -2, mode: "minor" },
	dm: { fifths: -1, mode: "minor" },
	dminor: { fifths: -1, mode: "minor" },
	am: { fifths: 0, mode: "minor" },
	aminor: { fifths: 0, mode: "minor" },
	em: { fifths: 1, mode: "minor" },
	eminor: { fifths: 1, mode: "minor" },
	bm: { fifths: 2, mode: "minor" },
	bminor: { fifths: 2, mode: "minor" },
	"f#m": { fifths: 3, mode: "minor" },
	"f#minor": { fifths: 3, mode: "minor" },
	"c#m": { fifths: 4, mode: "minor" },
	"c#minor": { fifths: 4, mode: "minor" },
	"g#m": { fifths: 5, mode: "minor" },
	"g#minor": { fifths: 5, mode: "minor" },
	"d#m": { fifths: 6, mode: "minor" },
	"d#minor": { fifths: 6, mode: "minor" },
	"a#m": { fifths: 7, mode: "minor" },
	"a#minor": { fifths: 7, mode: "minor" },
};

const STANDARD_GUITAR_STRINGS = ["E4", "B3", "G3", "D3", "A2", "E2"] as const;
