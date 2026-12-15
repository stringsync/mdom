import type { KeyAlterationSpec, KeySpec } from "../../key";
import type { NoteType } from "../../note";
import type { TimeSpec } from "../../time";

/** Reduce a positive rational fraction to lowest terms. */
export function reduceRational(num: number, den: number): Rational {
	if (den <= 0 || num < 0 || !Number.isFinite(num) || !Number.isFinite(den)) {
		throw new RangeError(`Invalid rational duration ${num}/${den}`);
	}
	if (num === 0) {
		return { num: 0, den: 1 };
	}
	const divisor = gcd(num, den);
	return { num: num / divisor, den: den / divisor };
}

/** Multiply two rational fractions and reduce to lowest terms. */
export function multiplyRational(left: Rational, right: Rational): Rational {
	return reduceRational(left.num * right.num, left.den * right.den);
}

/** Compute the ABC 2.1 default unit note length `L:` from the active meter. */
export function defaultUnitLength(meter: ParsedMeterField | null): Rational {
	if (!meter || meter.measureFraction === null) {
		return { num: 1, den: 8 };
	}
	// ABC 2.1 section 4.6: meters strictly shorter than 3/4 default to 1/16, others to 1/8.
	return meter.measureFraction.num * 4 < meter.measureFraction.den * 3
		? { num: 1, den: 16 }
		: { num: 1, den: 8 };
}

/** Compute ABC 2.1 default `(p:q:r` tuplet parameters when `q` or `r` is omitted. */
export function defaultTupletParams(
	actual: number,
	normal: number | null,
	count: number | null,
	isCompoundMeter: boolean,
): { actual: number; normal: number; count: number } {
	let resolvedNormal = normal;
	if (resolvedNormal === null) {
		if (actual === 2 || actual === 4 || actual === 8) {
			resolvedNormal = 3;
		} else if (actual === 3 || actual === 6) {
			resolvedNormal = 2;
		} else {
			resolvedNormal = isCompoundMeter ? 3 : 2;
		}
	}
	return { actual, normal: resolvedNormal, count: count ?? actual };
}

/** Parse an ABC `M:` field value (such as `4/4`, `C`, `C|`, `6/8`, `2+3/8`, or `none`). */
export function parseMeterField(raw: string): ParsedMeterField {
	const text = raw.trim();
	if (text === "" || text.toLowerCase() === "none") {
		return {
			timeSpec: { senzaMisura: true },
			measureFraction: null,
			isCompound: false,
		};
	}
	if (text === "C") {
		return {
			timeSpec: { beats: "4", beatType: "4", symbol: "common" },
			measureFraction: { num: 1, den: 1 },
			isCompound: false,
		};
	}
	if (text === "C|") {
		return {
			timeSpec: { beats: "2", beatType: "2", symbol: "cut" },
			measureFraction: { num: 1, den: 1 },
			isCompound: false,
		};
	}
	const slashIndex = text.indexOf("/");
	if (slashIndex <= 0 || slashIndex !== text.lastIndexOf("/")) {
		throw new Error(`Invalid ABC meter: M:${text}`);
	}
	const beatText = text.slice(0, slashIndex).replaceAll(" ", "");
	const denText = text.slice(slashIndex + 1).trim();
	const beatType = parsePositiveInt(denText);
	if (beatType === null || !isPowerOfTwo(beatType) || beatType > 128) {
		throw new Error(`Invalid ABC meter denominator: M:${text}`);
	}
	const cleanedBeats = beatText.replace(/^\((.+)\)$/, "$1");
	const parts = cleanedBeats.split("+");
	let beatSum = 0;
	for (const part of parts) {
		const value = parsePositiveInt(part);
		if (value === null || value > 128) {
			throw new Error(`Invalid ABC meter numerator: M:${text}`);
		}
		beatSum += value;
	}
	const measureFraction = reduceRational(beatSum, beatType);
	const isCompound =
		parts.length === 1 && beatSum > 3 && beatSum % 3 === 0 && beatType >= 8;
	return {
		timeSpec: {
			beats: parts.length > 1 ? parts.join("+") : String(beatSum),
			beatType: String(beatType),
		},
		measureFraction,
		isCompound,
	};
}

/** Parse an ABC `L:` unit note length (such as `1/8`, `1/4`, `1/16`). */
export function parseUnitLengthField(raw: string): Rational {
	const text = raw.trim();
	const slash = text.indexOf("/");
	if (slash <= 0 || slash !== text.lastIndexOf("/")) {
		throw new Error(`Invalid ABC unit note length: L:${text}`);
	}
	const num = parsePositiveInt(text.slice(0, slash).trim());
	const den = parsePositiveInt(text.slice(slash + 1).trim());
	if (num === null || den === null || num > 64 || den > 256) {
		throw new Error(`Invalid ABC unit note length: L:${text}`);
	}
	return reduceRational(num, den);
}

/** Parse an ABC `Q:` tempo header (such as `1/4=120`, `3/8=60`, `"Allegro" 1/4=132`, or `120`). */
export function parseTempoField(
	raw: string,
	unitLength: Rational,
): ParsedTempoField {
	const extracted = extractQuotedText(raw.trim());
	const text = extracted.quoted;
	const rest = extracted.remaining.trim();

	if (rest === "") {
		return {
			text,
			beatUnit: null,
			dots: 0,
			perMinute: null,
			quarterBpm: null,
		};
	}

	const eqIndex = rest.indexOf("=");
	if (eqIndex < 0) {
		const bareBpm = parsePositiveNumber(rest);
		if (bareBpm === null) {
			throw new Error(`Invalid ABC tempo: Q:${raw.trim()}`);
		}
		const written = singleWrittenDuration(unitLength);
		const quarterBpm = Math.round(
			(bareBpm * (unitLength.num * 4)) / unitLength.den,
		);
		return {
			text,
			beatUnit: written?.type ?? "quarter",
			dots: written?.dots ?? 0,
			perMinute: bareBpm,
			quarterBpm: Math.max(1, quarterBpm),
		};
	}

	const leftSide = rest.slice(0, eqIndex).trim();
	const rightSide = rest.slice(eqIndex + 1).trim();
	const bpm = parsePositiveNumber(rightSide);
	if (bpm === null) {
		throw new Error(`Invalid ABC tempo BPM: Q:${raw.trim()}`);
	}

	const tokens = leftSide.split(/\s+/).filter((token) => token.length > 0);
	let totalNum = 0;
	let totalDen = 1;
	for (const token of tokens) {
		const frac = parseSimpleFraction(token);
		if (frac === null) {
			throw new Error(`Invalid ABC tempo beat unit: Q:${raw.trim()}`);
		}
		const commonDen = lcm(totalDen, frac.den);
		totalNum =
			totalNum * (commonDen / totalDen) + frac.num * (commonDen / frac.den);
		totalDen = commonDen;
	}
	if (totalNum <= 0) {
		throw new Error(`Invalid ABC tempo beat unit: Q:${raw.trim()}`);
	}
	const beatFraction = reduceRational(totalNum, totalDen);
	const written = singleWrittenDuration(beatFraction);
	const quarterBpm = Math.round(
		(bpm * (beatFraction.num * 4)) / beatFraction.den,
	);
	return {
		text,
		beatUnit: written?.type ?? "quarter",
		dots: written?.dots ?? 0,
		perMinute: bpm,
		quarterBpm: Math.max(1, quarterBpm),
	};
}

/** Parse an ABC clef token (`treble`, `bass`, `alto`, `tenor`, `treble-8`, `perc`, `none`, etc.). */
export function parseClefValue(raw: string): AbcClefSpec | null {
	const lowered = raw.trim().toLowerCase();
	if (lowered === "") {
		return null;
	}
	let octaveChange: number | undefined;
	let base = lowered;
	if (base.endsWith("+8")) {
		octaveChange = 1;
		base = base.slice(0, -2);
	} else if (base.endsWith("-8")) {
		octaveChange = -1;
		base = base.slice(0, -2);
	} else if (base.endsWith("+15")) {
		octaveChange = 2;
		base = base.slice(0, -3);
	} else if (base.endsWith("-15")) {
		octaveChange = -2;
		base = base.slice(0, -3);
	}

	let sign: string;
	let line: number | undefined;
	switch (base) {
		case "treble":
		case "g":
		case "g2":
			sign = "G";
			line = 2;
			break;
		case "g1":
		case "french":
			sign = "G";
			line = 1;
			break;
		case "bass":
		case "f":
		case "f4":
			sign = "F";
			line = 4;
			break;
		case "bass3":
		case "baritone":
		case "f3":
			sign = "F";
			line = 3;
			break;
		case "subbass":
		case "f5":
			sign = "F";
			line = 5;
			break;
		case "alto":
		case "c3":
			sign = "C";
			line = 3;
			break;
		case "tenor":
		case "c4":
			sign = "C";
			line = 4;
			break;
		case "soprano":
		case "c1":
			sign = "C";
			line = 1;
			break;
		case "mezzosoprano":
		case "mezzo-soprano":
		case "c2":
			sign = "C";
			line = 2;
			break;
		case "varbaritone":
		case "c5":
			sign = "C";
			line = 5;
			break;
		case "perc":
		case "percussion":
			sign = "percussion";
			break;
		case "none":
			sign = "none";
			break;
		default:
			return null;
	}
	return { sign, line, octaveChange };
}

/** Parse an ABC `K:` field value including tonic, mode, explicit accidentals, and clef/voice modifiers. */
export function parseKeyField(raw: string): ParsedKeyField {
	const tokens = splitKeyTokens(raw.trim());
	let index = 0;

	let fifths = 0;
	let mode: string | undefined = "major";
	let explicitMode = false;
	const explicitAlters: KeyAlterationSpec[] = [];
	const stepAlters: Record<string, number> = {
		A: 0,
		B: 0,
		C: 0,
		D: 0,
		E: 0,
		F: 0,
		G: 0,
	};

	if (tokens.length === 0) {
		return {
			hasKey: true,
			keySpec: { fifths: 0 },
			stepAlters,
			unknownModifiers: [],
		};
	}

	let hasKey = false;
	const first = tokens[0]!;
	const firstLower = first.toLowerCase();
	if (firstLower === "none") {
		hasKey = true;
		mode = "none";
		index = 1;
	} else if (first === "HP") {
		hasKey = true;
		fifths = 0;
		mode = undefined;
		stepAlters.F = 1;
		stepAlters.C = 1;
		index = 1;
	} else if (first === "Hp") {
		hasKey = true;
		fifths = 2;
		mode = undefined;
		applyFifthsToSteps(stepAlters, 2);
		index = 1;
	} else if (!first.includes("=") && !isStandaloneClefKeyword(firstLower)) {
		const tonicParsed = parseTonicAndModeToken(first);
		if (tonicParsed !== null) {
			hasKey = true;
			index = 1;
			let modeName = tonicParsed.mode;
			if (
				modeName === null &&
				index < tokens.length &&
				!tokens[index]!.includes("=")
			) {
				const nextMode = matchModeName(tokens[index]!);
				if (nextMode !== null) {
					modeName = nextMode;
					index++;
				}
			}
			const resolvedMode = modeName ?? "major";
			mode = resolvedMode;
			const modeOffset = MODE_FIFTHS_OFFSET[resolvedMode] ?? 0;
			fifths = tonicParsed.majorFifths + modeOffset;
			if (fifths < -7 || fifths > 7) {
				// Wrap theoretical enharmonic keys (such as G# major -> Ab major) to valid MusicXML fifths.
				fifths = fifths > 7 ? fifths - 12 : fifths + 12;
			}
			applyFifthsToSteps(stepAlters, fifths);
		}
	}

	let clef: AbcClefSpec | undefined;
	let octaveShift: number | undefined;
	let transpose: number | undefined;
	let middle: { step: string; octave: number } | undefined;
	let stafflines: number | undefined;
	const unknownModifiers: string[] = [];

	while (index < tokens.length) {
		const token = tokens[index]!;
		index++;
		const lower = token.toLowerCase();

		if (lower === "exp") {
			explicitMode = true;
			for (const step of ["A", "B", "C", "D", "E", "F", "G"]) {
				stepAlters[step] = 0;
			}
			continue;
		}

		const explicitAcc = parseKeyAccidentalToken(token);
		if (explicitAcc !== null) {
			stepAlters[explicitAcc.step] = explicitAcc.alter;
			explicitAlters.push(explicitAcc);
			continue;
		}

		const eq = token.indexOf("=");
		if (eq > 0) {
			const key = token.slice(0, eq).toLowerCase();
			const value = token.slice(eq + 1);
			if (key === "clef") {
				const parsedClef = parseClefValue(value);
				if (parsedClef) {
					clef = parsedClef;
				} else {
					unknownModifiers.push(token);
				}
			} else if (key === "octave") {
				const parsed = Number.parseInt(value, 10);
				if (Number.isInteger(parsed) && parsed >= -4 && parsed <= 4) {
					octaveShift = parsed;
				} else {
					unknownModifiers.push(token);
				}
			} else if (key === "transpose" || key === "t") {
				const parsed = Number.parseInt(value, 10);
				if (Number.isInteger(parsed) && parsed >= -48 && parsed <= 48) {
					transpose = parsed;
				} else {
					unknownModifiers.push(token);
				}
			} else if (key === "middle" || key === "m") {
				const parsedPitch = parseSimplePitchToken(value);
				if (parsedPitch) {
					middle = parsedPitch;
				} else {
					unknownModifiers.push(token);
				}
			} else if (key === "stafflines") {
				const parsed = Number.parseInt(value, 10);
				if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 16) {
					stafflines = parsed;
				} else {
					unknownModifiers.push(token);
				}
			} else {
				unknownModifiers.push(token);
			}
			continue;
		}

		const standaloneClef = parseClefValue(lower);
		if (standaloneClef) {
			clef = standaloneClef;
			continue;
		}

		unknownModifiers.push(token);
	}

	let keySpec: KeySpec;
	if (explicitMode || explicitAlters.length > 0) {
		const combined: KeyAlterationSpec[] = [];
		const orderedSteps: Array<"A" | "B" | "C" | "D" | "E" | "F" | "G"> = [
			"F",
			"C",
			"G",
			"D",
			"A",
			"E",
			"B",
		];
		for (const step of orderedSteps) {
			const alter = stepAlters[step]!;
			if (alter !== 0) {
				combined.push({
					step,
					alter,
					accidental: accidentalNameForAlter(alter) ?? undefined,
				});
			}
		}
		keySpec = combined.length > 0 ? { alterations: combined } : { fifths: 0 };
	} else {
		keySpec = mode !== undefined ? { fifths, mode } : { fifths };
	}

	return {
		hasKey: hasKey || explicitMode || explicitAlters.length > 0,
		keySpec,
		stepAlters,
		clef,
		octaveShift,
		transpose,
		middle,
		stafflines,
		unknownModifiers,
	};
}

/** Map an integer semitone alteration (-2..+2) to its MusicXML `<accidental>` name. */
export function accidentalNameForAlter(alter: number): string | null {
	switch (alter) {
		case -2:
			return "flat-flat";
		case -1:
			return "flat";
		case 0:
			return "natural";
		case 1:
			return "sharp";
		case 2:
			return "double-sharp";
		default:
			return null;
	}
}

/**
 * Decompose any positive rational duration (whose denominator is a power of 2 up to 256)
 * into one or more largest standard MusicXML `(type, dots)` segments so compound ABC
 * durations (such as `C5` = half + tied eighth) serialize cleanly.
 */
export function decomposeDuration(
	fraction: Rational,
): WrittenDuration[] | null {
	const reduced = reduceRational(fraction.num, fraction.den);
	if (reduced.num === 0) {
		return null;
	}
	const single = singleWrittenDuration(reduced);
	if (single) {
		return [single];
	}
	if (!isPowerOfTwo(reduced.den) || reduced.den > 256) {
		return null;
	}
	let remaining = (reduced.num * 256) / reduced.den;
	const parts: WrittenDuration[] = [];
	const maxParts = 16;
	while (remaining > 0 && parts.length < maxParts) {
		let matched = false;
		for (const entry of GREEDY_DURATION_TABLE) {
			if (entry.ticks <= remaining) {
				parts.push({ type: entry.type, dots: entry.dots });
				remaining -= entry.ticks;
				matched = true;
				break;
			}
		}
		if (!matched) {
			return null;
		}
	}
	return remaining === 0 ? parts : null;
}

/** Rational fraction representing musical duration in whole notes or scale ratios. */
export interface Rational {
	num: number;
	den: number;
}

/** Parsed clef specification derived from ABC `K:` or `V:` modifiers. */
export interface AbcClefSpec {
	sign: string;
	line?: number;
	octaveChange?: number;
}

/** Parsed `K:` key signature, active pitch alterations, and optional inline voice modifiers. */
export interface ParsedKeyField {
	/** False when `K:` carried only clef/octave/transpose modifiers without changing the key signature. */
	hasKey: boolean;
	keySpec: KeySpec;
	/** Semitone alteration per uppercase pitch step (`A`-`G`) implied by this key signature. */
	stepAlters: Readonly<Record<string, number>>;
	clef?: AbcClefSpec;
	octaveShift?: number;
	transpose?: number;
	middle?: { step: string; octave: number };
	stafflines?: number;
	unknownModifiers: string[];
}

/** Parsed `M:` meter specification with its MusicXML representation and whole-note measure value. */
export interface ParsedMeterField {
	timeSpec: TimeSpec;
	/** Measure length as a fraction of a whole note; null for free meter (`M:none`). */
	measureFraction: Rational | null;
	/** True for compound meters (numerator > 3 and divisible by 3, such as 6/8, 9/8, 12/8). */
	isCompound: boolean;
}

/** Parsed `Q:` tempo marking. */
export interface ParsedTempoField {
	text: string | null;
	beatUnit: NoteType | null;
	dots: number;
	perMinute: number | null;
	quarterBpm: number | null;
}

/** Single representable written duration (one notehead plus 0 to 3 dots). */
export interface WrittenDuration {
	type: NoteType;
	dots: number;
}

const MODE_FIFTHS_OFFSET: Readonly<Record<string, number>> = {
	major: 0,
	ionian: 0,
	minor: -3,
	aeolian: -3,
	mixolydian: -1,
	dorian: -2,
	phrygian: -4,
	lydian: 1,
	locrian: -5,
};

const MAJOR_KEY_FIFTHS: Readonly<Record<string, number>> = {
	Cb: -7,
	Gb: -6,
	Db: -5,
	Ab: -4,
	Eb: -3,
	Bb: -2,
	F: -1,
	C: 0,
	G: 1,
	D: 2,
	A: 3,
	E: 4,
	B: 5,
	"F#": 6,
	"C#": 7,
	// Enharmonic tonics that appear with minor/modal keys (such as D#m, G#m, A#m).
	"G#": 8,
	"D#": 9,
	"A#": 10,
	Fb: -8,
};

const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"] as const;
const FLAT_ORDER = ["B", "E", "A", "D", "G", "C", "F"] as const;

const NOTE_BASE_TICKS: ReadonlyArray<{ type: NoteType; ticks: number }> = [
	{ type: "whole", ticks: 256 },
	{ type: "half", ticks: 128 },
	{ type: "quarter", ticks: 64 },
	{ type: "eighth", ticks: 32 },
	{ type: "16th", ticks: 16 },
	{ type: "32nd", ticks: 8 },
	{ type: "64th", ticks: 4 },
	{ type: "128th", ticks: 2 },
	{ type: "256th", ticks: 1 },
];

const SINGLE_DURATION_TABLE = buildDurationTable();

// Prefer dotted single notes over extra tied segments when greedily decomposing.
const GREEDY_DURATION_TABLE = [...SINGLE_DURATION_TABLE].sort(
	(left, right) => right.ticks - left.ticks || left.dots - right.dots,
);

function singleWrittenDuration(fraction: Rational): WrittenDuration | null {
	const reduced = reduceRational(fraction.num, fraction.den);
	for (const entry of SINGLE_DURATION_TABLE) {
		if (entry.num === reduced.num && entry.den === reduced.den) {
			return { type: entry.type, dots: entry.dots };
		}
	}
	return null;
}

function buildDurationTable() {
	const entries: Array<{
		num: number;
		den: number;
		type: NoteType;
		dots: number;
		ticks: number;
	}> = [];
	for (const base of NOTE_BASE_TICKS) {
		for (let dots = 0; dots <= 3; dots++) {
			const multNum = (1 << (dots + 1)) - 1;
			const multDen = 1 << dots;
			const ticks = (base.ticks * multNum) / multDen;
			if (!Number.isInteger(ticks)) {
				continue;
			}
			const reduced = reduceRational(ticks, 256);
			entries.push({
				num: reduced.num,
				den: reduced.den,
				type: base.type,
				dots,
				ticks,
			});
		}
	}
	return entries;
}

function applyFifthsToSteps(
	stepAlters: Record<string, number>,
	fifths: number,
): void {
	if (fifths > 0) {
		for (let i = 0; i < Math.min(fifths, 7); i++) {
			stepAlters[SHARP_ORDER[i]!] = 1;
		}
	} else if (fifths < 0) {
		for (let i = 0; i < Math.min(-fifths, 7); i++) {
			stepAlters[FLAT_ORDER[i]!] = -1;
		}
	}
}

function splitKeyTokens(input: string): string[] {
	const tokens: string[] = [];
	let pos = 0;
	while (pos < input.length) {
		while (pos < input.length && isSpace(input[pos]!)) {
			pos++;
		}
		if (pos >= input.length) {
			break;
		}
		const start = pos;
		while (pos < input.length && !isSpace(input[pos]!)) {
			pos++;
		}
		tokens.push(input.slice(start, pos));
	}
	return tokens;
}

function parseTonicAndModeToken(
	token: string,
): { majorFifths: number; mode: string | null } | null {
	if (token.length === 0) {
		return null;
	}
	const letter = token[0]!;
	if (letter < "A" || letter > "G") {
		return null;
	}
	let pos = 1;
	let tonic = letter;
	if (pos < token.length && (token[pos] === "#" || token[pos] === "b")) {
		tonic += token[pos]!;
		pos++;
	}
	const majorFifths = MAJOR_KEY_FIFTHS[tonic];
	if (majorFifths === undefined) {
		return null;
	}
	const rest = token.slice(pos);
	if (rest === "") {
		return { majorFifths, mode: null };
	}
	const mode = matchModeName(rest);
	if (mode === null) {
		return null;
	}
	return { majorFifths, mode };
}

function matchModeName(raw: string): string | null {
	const lowered = raw.toLowerCase();
	if (lowered === "m") {
		return "minor";
	}
	if (lowered.length < 3) {
		return null;
	}
	switch (lowered.slice(0, 3)) {
		case "maj":
			return "major";
		case "ion":
			return "ionian";
		case "min":
			return "minor";
		case "aeo":
			return "aeolian";
		case "mix":
			return "mixolydian";
		case "dor":
			return "dorian";
		case "phr":
			return "phrygian";
		case "lyd":
			return "lydian";
		case "loc":
			return "locrian";
		default:
			return null;
	}
}

function isStandaloneClefKeyword(lowered: string): boolean {
	// Single-letter "g" and "f" in K: are key tonics (K:G, K:F), not standalone clefs.
	if (lowered === "g" || lowered === "f") {
		return false;
	}
	return parseClefValue(lowered) !== null;
}

function parseKeyAccidentalToken(token: string): KeyAlterationSpec | null {
	let alter: number;
	let rest: string;
	if (token.startsWith("^^")) {
		alter = 2;
		rest = token.slice(2);
	} else if (token.startsWith("^")) {
		alter = 1;
		rest = token.slice(1);
	} else if (token.startsWith("__")) {
		alter = -2;
		rest = token.slice(2);
	} else if (token.startsWith("_")) {
		alter = -1;
		rest = token.slice(1);
	} else if (token.startsWith("=")) {
		alter = 0;
		rest = token.slice(1);
	} else {
		return null;
	}
	if (rest.length !== 1) {
		return null;
	}
	const step = rest.toUpperCase();
	if (step < "A" || step > "G") {
		return null;
	}
	return {
		step: step as KeyAlterationSpec["step"],
		alter,
		accidental: accidentalNameForAlter(alter) ?? undefined,
	};
}

function parseSimplePitchToken(
	token: string,
): { step: string; octave: number } | null {
	if (token.length === 0) {
		return null;
	}
	const ch = token[0]!;
	let step: string;
	let octave: number;
	if (ch >= "A" && ch <= "G") {
		step = ch;
		octave = 4;
	} else if (ch >= "a" && ch <= "g") {
		step = ch.toUpperCase();
		octave = 5;
	} else {
		return null;
	}
	for (let i = 1; i < token.length; i++) {
		if (token[i] === ",") {
			octave--;
		} else if (token[i] === "'") {
			octave++;
		} else {
			return null;
		}
	}
	return { step, octave };
}

function extractQuotedText(input: string): {
	quoted: string | null;
	remaining: string;
} {
	const firstQuote = input.indexOf('"');
	if (firstQuote < 0) {
		return { quoted: null, remaining: input };
	}
	const secondQuote = input.indexOf('"', firstQuote + 1);
	if (secondQuote < 0) {
		return { quoted: null, remaining: input };
	}
	const quoted = input.slice(firstQuote + 1, secondQuote).trim();
	const remaining =
		`${input.slice(0, firstQuote)} ${input.slice(secondQuote + 1)}`.trim();
	return { quoted: quoted.length > 0 ? quoted : null, remaining };
}

function parseSimpleFraction(token: string): Rational | null {
	const slash = token.indexOf("/");
	if (slash <= 0 || slash !== token.lastIndexOf("/")) {
		return null;
	}
	const num = parsePositiveInt(token.slice(0, slash));
	const den = parsePositiveInt(token.slice(slash + 1));
	if (num === null || den === null) {
		return null;
	}
	return reduceRational(num, den);
}

function parsePositiveInt(text: string): number | null {
	if (text.length === 0) {
		return null;
	}
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code < 48 || code > 57) {
			return null;
		}
	}
	const value = Number.parseInt(text, 10);
	return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function parsePositiveNumber(text: string): number | null {
	if (text.length === 0) {
		return null;
	}
	let dots = 0;
	for (let i = 0; i < text.length; i++) {
		const ch = text[i]!;
		if (ch === ".") {
			dots++;
			if (dots > 1) {
				return null;
			}
		} else {
			const code = text.charCodeAt(i);
			if (code < 48 || code > 57) {
				return null;
			}
		}
	}
	const value = Number.parseFloat(text);
	return Number.isFinite(value) && value > 0 ? value : null;
}

function isPowerOfTwo(value: number): boolean {
	return value > 0 && (value & (value - 1)) === 0;
}

function isSpace(ch: string): boolean {
	return ch === " " || ch === "\t";
}

function gcd(first: number, second: number): number {
	let left = Math.abs(first);
	let right = Math.abs(second);
	while (right !== 0) {
		const next = left % right;
		left = right;
		right = next;
	}
	return left;
}

function lcm(first: number, second: number): number {
	return (first / gcd(first, second)) * second;
}
