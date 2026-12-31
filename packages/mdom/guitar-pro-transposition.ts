import { GuitarProValues } from "./guitar-pro-values";
import type { MElement } from "./m-element";
import { diatonicSteps } from "./pitch";

/** Track-level written-to-sounding transposition parsed from GPIF (GP6–8). */
export interface GuitarProTrackTransposition {
	chromatic: number;
	diatonic: number;
	octave: number;
	/** Total semitones added to written pitch to get sounding pitch. */
	shift: number;
	/** Enharmonic flat/sharp hint from GP7 `<TransposeAs>` or GP6 `<NominalKey>`; null when neutral. */
	preferFlats: boolean | null;
}

export const ZERO_TRANSPOSITION: GuitarProTrackTransposition = {
	chromatic: 0,
	diatonic: 0,
	octave: 0,
	shift: 0,
	preferFlats: null,
};

const STEP_SEMITONES: Record<string, number> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

const STEP_INDEX: Record<string, number> = {
	C: 0,
	D: 1,
	E: 2,
	F: 3,
	G: 4,
	A: 5,
	B: 6,
};

/**
 * Reads a GPIF track's transposition from GP7/8 `<Transpose>` or GP6
 * `<PartSounding>`, returning zero when absent.
 */
export function readTrackTransposition(
	track: MElement,
	firstMaster: MElement | undefined,
): GuitarProTrackTransposition {
	const transpose = track.child("Transpose");
	if (transpose) {
		const chromatic = GuitarProValues.integer(
			Number(transpose.child("Chromatic")?.text ?? 0),
			"transpose chromatic",
			-11,
			11,
		);
		const octave = GuitarProValues.integer(
			Number(transpose.child("Octave")?.text ?? 0),
			"transpose octave",
			-4,
			4,
		);
		const transposeAs = firstMaster?.child("Key")?.child("TransposeAs")?.text;
		const preferFlats =
			transposeAs === "Flats" ? true : transposeAs === "Sharps" ? false : null;
		const diatonic =
			chromatic === 0 ? 0 : inferDiatonic(chromatic, preferFlats === true);
		return {
			chromatic,
			diatonic,
			octave,
			shift: chromatic + 12 * octave,
			preferFlats,
		};
	}

	const sounding = track.child("PartSounding");
	if (sounding) {
		const total = GuitarProValues.integer(
			Number(sounding.child("TranspositionPitch")?.text ?? 0),
			"transposition pitch",
			-48,
			48,
		);
		const octave = Math.trunc(total / 12) || 0;
		const chromatic = total - octave * 12 || 0;
		const nominal = parseNominalKey(sounding.child("NominalKey")?.text?.trim());
		if (nominal && mod12(60 + total) === mod12(nominal.semitone)) {
			const soundingOctave = (60 + total - nominal.semitone) / 12 - 1;
			const totalDiatonic = soundingOctave * 7 + nominal.stepIndex - 28;
			const diatonic = chromatic === 0 ? 0 : totalDiatonic - octave * 7 || 0;
			return {
				chromatic,
				diatonic,
				octave,
				shift: total,
				preferFlats: null,
			};
		}
		const diatonic = chromatic === 0 ? 0 : inferDiatonic(chromatic, false);
		return {
			chromatic,
			diatonic,
			octave,
			shift: total,
			preferFlats: null,
		};
	}

	return ZERO_TRANSPOSITION;
}

/**
 * Converts a Guitar Pro concert `<MasterBar><Key>` fifths value into a part's
 * MusicXML written fifths, wrapping out-of-range keys by ±12 and breaking
 * enharmonic ties (±6, ±7) via `<TransposeAs>` or GP6 `<NominalKey>`.
 */
export function writtenKeyFifths(
	concertFifths: number,
	transposition: GuitarProTrackTransposition,
	transposeAs?: string | null,
): number {
	if (transposition.chromatic === 0) {
		return concertFifths;
	}
	const delta = -(7 * transposition.chromatic - 12 * transposition.diatonic);
	let fifths = wrapFifths(concertFifths + delta);
	const preferFlats =
		transposeAs === "Flats"
			? true
			: transposeAs === "Sharps"
				? false
				: transposition.preferFlats;
	if (preferFlats === true && (fifths === 6 || fifths === 7)) {
		fifths -= 12;
	} else if (preferFlats === false && (fifths === -6 || fifths === -7)) {
		fifths += 12;
	}
	return fifths;
}

/**
 * Converts a MusicXML part's written key fifths into the shared Guitar Pro
 * concert `<MasterBar><Key>` fifths, wrapping outside `-7..7` by ±12.
 */
export function concertKeyFifths(
	writtenFifths: number,
	transposition: { chromatic: number; diatonic: number },
): number {
	if (transposition.chromatic === 0) {
		return writtenFifths;
	}
	const delta = 7 * transposition.chromatic - 12 * transposition.diatonic;
	return wrapFifths(writtenFifths + delta);
}

/**
 * Whether a part's concert fifths match the measure's shared concert fifths,
 * allowing enharmonic equivalence (e.g. B major `+5` vs C♭ major `-7`) when a
 * transposing part is involved.
 */
export function sameConcertKey(
	sharedFifths: number,
	candidateFifths: number,
	allowEnharmonic: boolean,
): boolean {
	if (sharedFifths === candidateFifths) {
		return true;
	}
	return allowEnharmonic && mod12(sharedFifths - candidateFifths) === 0;
}

/**
 * Whether a GP3–5 General MIDI program (0-indexed) represents a guitar, bass,
 * or contrabass that Guitar Pro displays an octave above sounding pitch.
 */
export function isOctaveTransposedLegacyProgram(program: number): boolean {
	return (program >= 24 && program <= 39) || program === 43;
}

/**
 * Infers the within-octave diatonic step count for `chromatic` semitones,
 * breaking tritone (`±6`) ambiguity using `preferFlats`.
 */
export function inferDiatonic(chromatic: number, preferFlats: boolean): number {
	if (chromatic === -6) {
		return preferFlats ? -4 : -3;
	}
	if (chromatic === 6) {
		return preferFlats ? 3 : 4;
	}
	return diatonicSteps({ chromatic }) || 0;
}

function wrapFifths(fifths: number): number {
	let wrapped = fifths;
	while (wrapped > 7) {
		wrapped -= 12;
	}
	while (wrapped < -7) {
		wrapped += 12;
	}
	return wrapped;
}

function mod12(value: number): number {
	return ((value % 12) + 12) % 12;
}

function parseNominalKey(
	text: string | undefined,
): { stepIndex: number; alter: number; semitone: number } | null {
	if (!text) {
		return null;
	}
	const match = /^([A-G])(#|b|x|bb)?$/.exec(text);
	if (!match) {
		return null;
	}
	const step = match[1]!;
	const accidental = match[2] ?? "";
	const alter =
		({ "": 0, "#": 1, b: -1, x: 2, bb: -2 } as Record<string, number>)[
			accidental
		] ?? 0;
	return {
		stepIndex: STEP_INDEX[step]!,
		alter,
		semitone: STEP_SEMITONES[step]! + alter,
	};
}
