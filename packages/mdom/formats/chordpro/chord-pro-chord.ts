import type {
	HarmonyBassSpec,
	HarmonyDegreeSpec,
	HarmonyKindValue,
	HarmonySpec,
	HarmonyStepSpec,
} from "../../harmony";
import type { NoteType } from "../../note";

/**
 * Parses a ChordPro chord name such as `G`, `F#m7b5/C#`, `Cadd9`, or `N.C.` into
 * a {@link HarmonySpec} in O(n) time without backtracking regexes.
 */
export function parseChordSymbol(raw: string): HarmonySpec | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return null;
	}
	const upper = trimmed.toUpperCase();
	if (upper === "N.C." || upper === "NC") {
		return {
			root: { step: "C", text: "" },
			kind: { value: "none", text: "N.C." },
		};
	}

	const rootParsed = readStepAt(trimmed, 0);
	if (rootParsed === null) {
		return null;
	}

	let body = trimmed.slice(rootParsed.nextIndex);
	let bass: HarmonyBassSpec | undefined;
	const slashIndex = body.lastIndexOf("/");
	if (slashIndex !== -1) {
		const bassCandidate = body.slice(slashIndex + 1);
		const bassParsed = readExactStep(bassCandidate);
		if (bassParsed !== null) {
			bass = bassParsed;
			body = body.slice(0, slashIndex);
		}
	}

	const exact = EXACT_SUFFIXES.get(body);
	if (exact !== undefined) {
		return {
			root: rootParsed.step,
			kind:
				exact.text !== undefined
					? { value: exact.kind, text: exact.text }
					: exact.kind,
			...(exact.degrees ? { degrees: [...exact.degrees] } : {}),
			...(bass ? { bass } : {}),
		};
	}

	const compound = parseCompoundSuffix(body);
	if (compound === null) {
		return null;
	}
	return {
		root: rootParsed.step,
		kind: { value: compound.kind, text: body },
		...(compound.degrees.length > 0 ? { degrees: compound.degrees } : {}),
		...(bass ? { bass } : {}),
	};
}

/** Parses a ChordPro `{key}` value into circle-of-fifths and mode. */
export function parseKeySignature(
	raw: string,
): { readonly fifths: number; readonly mode: "major" | "minor" } | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return null;
	}
	const step = readStepAt(trimmed, 0);
	if (step === null) {
		return null;
	}
	const alter = step.step.alter ?? 0;
	if (alter < -1 || alter > 1) {
		return null;
	}
	const tonic = `${step.step.step}${alter === 1 ? "#" : alter === -1 ? "b" : ""}`;
	const rest = trimmed.slice(step.nextIndex).trim().toLowerCase();
	let mode: "major" | "minor";
	if (rest === "" || rest === "maj" || rest === "major") {
		mode = "major";
	} else if (rest === "m" || rest === "min" || rest === "minor") {
		mode = "minor";
	} else {
		return null;
	}
	const fifths = (mode === "minor" ? MINOR_KEY_FIFTHS : MAJOR_KEY_FIFTHS).get(
		tonic,
	);
	if (fifths === undefined) {
		return null;
	}
	return { fifths, mode };
}

/** Parses a ChordPro `{time}` value such as `4/4`, `6/8`, `C`, or `C|`. */
export function parseTimeSignature(raw: string): ChordProTimeSignature | null {
	const trimmed = raw.trim();
	if (trimmed === "C" || trimmed === "c") {
		return { beats: 4, beatType: 4, symbol: "common" };
	}
	if (trimmed === "C|" || trimmed === "c|") {
		return { beats: 2, beatType: 2, symbol: "cut" };
	}
	const slash = trimmed.indexOf("/");
	if (slash === -1 || trimmed.indexOf("/", slash + 1) !== -1) {
		return null;
	}
	const beats = parseStrictPositiveInt(trimmed.slice(0, slash).trim());
	const beatType = parseStrictPositiveInt(trimmed.slice(slash + 1).trim());
	if (
		beats === null ||
		beatType === null ||
		beats > MAX_TIME_BEATS ||
		!VALID_BEAT_TYPES.has(beatType)
	) {
		return null;
	}
	return { beats, beatType };
}

/** Parses a ChordPro `{tempo}` value such as `120` or `3/8=90`. */
export function parseTempoDirective(raw: string): ChordProTempo | null {
	const trimmed = raw.trim();
	if (trimmed.length === 0) {
		return null;
	}
	const equals = trimmed.indexOf("=");
	if (equals === -1) {
		const bpm = parseStrictPositiveNumber(trimmed);
		if (bpm === null || bpm > 999) {
			return null;
		}
		return {
			beatUnit: "quarter",
			dots: 0,
			perMinute: bpm,
			soundTempo: bpm,
		};
	}
	const unitKey = trimmed.slice(0, equals).trim();
	const bpm = parseStrictPositiveNumber(trimmed.slice(equals + 1).trim());
	const unit = TEMPO_UNITS.get(unitKey);
	if (unit === undefined || bpm === null || bpm > 999) {
		return null;
	}
	return {
		beatUnit: unit.beatUnit,
		dots: unit.dots,
		perMinute: bpm,
		soundTempo: Math.round(bpm * unit.quarters * 100) / 100,
	};
}

/** Parsed time signature ready for {@link Measure.setTime} and slash beat math. */
export interface ChordProTimeSignature {
	readonly beats: number;
	readonly beatType: number;
	readonly symbol?: "common" | "cut";
}

/** Parsed tempo mark ready for {@link Measure.addDirection}. */
export interface ChordProTempo {
	readonly beatUnit: NoteType;
	readonly dots: number;
	readonly perMinute: number;
	readonly soundTempo: number;
}

const MAX_TIME_BEATS = 32;
const VALID_BEAT_TYPES = new Set([1, 2, 4, 8, 16, 32]);

interface ExactKindEntry {
	readonly kind: HarmonyKindValue;
	readonly degrees?: readonly HarmonyDegreeSpec[];
	readonly text?: string;
}

const EXACT_SUFFIXES = new Map<string, ExactKindEntry>([
	["", { kind: "major" }],
	["maj", { kind: "major", text: "maj" }],
	["M", { kind: "major", text: "M" }],
	["Δ", { kind: "major", text: "Δ" }],
	["m", { kind: "minor" }],
	["min", { kind: "minor", text: "min" }],
	["-", { kind: "minor", text: "-" }],
	["aug", { kind: "augmented" }],
	["+", { kind: "augmented", text: "+" }],
	["dim", { kind: "diminished" }],
	["°", { kind: "diminished", text: "°" }],
	["o", { kind: "diminished", text: "o" }],
	["7", { kind: "dominant" }],
	["maj7", { kind: "major-seventh" }],
	["M7", { kind: "major-seventh", text: "M7" }],
	["Δ7", { kind: "major-seventh", text: "Δ7" }],
	["^7", { kind: "major-seventh", text: "^7" }],
	["m7", { kind: "minor-seventh" }],
	["min7", { kind: "minor-seventh", text: "min7" }],
	["-7", { kind: "minor-seventh", text: "-7" }],
	["dim7", { kind: "diminished-seventh" }],
	["°7", { kind: "diminished-seventh", text: "°7" }],
	["o7", { kind: "diminished-seventh", text: "o7" }],
	["aug7", { kind: "augmented-seventh" }],
	["+7", { kind: "augmented-seventh", text: "+7" }],
	["7#5", { kind: "augmented-seventh", text: "7#5" }],
	["7+5", { kind: "augmented-seventh", text: "7+5" }],
	["m7b5", { kind: "half-diminished" }],
	["min7b5", { kind: "half-diminished", text: "min7b5" }],
	["-7b5", { kind: "half-diminished", text: "-7b5" }],
	["m7-5", { kind: "half-diminished", text: "m7-5" }],
	["ø", { kind: "half-diminished", text: "ø" }],
	["ø7", { kind: "half-diminished", text: "ø7" }],
	["mmaj7", { kind: "major-minor", text: "mmaj7" }],
	["m(maj7)", { kind: "major-minor", text: "m(maj7)" }],
	["mM7", { kind: "major-minor", text: "mM7" }],
	["min(maj7)", { kind: "major-minor", text: "min(maj7)" }],
	["minmaj7", { kind: "major-minor", text: "minmaj7" }],
	["-maj7", { kind: "major-minor", text: "-maj7" }],
	["6", { kind: "major-sixth" }],
	["m6", { kind: "minor-sixth" }],
	["min6", { kind: "minor-sixth", text: "min6" }],
	["-6", { kind: "minor-sixth", text: "-6" }],
	[
		"6/9",
		{
			kind: "major-sixth",
			degrees: [{ value: 9, alter: 0, type: "add" }],
			text: "6/9",
		},
	],
	[
		"69",
		{
			kind: "major-sixth",
			degrees: [{ value: 9, alter: 0, type: "add" }],
			text: "6/9",
		},
	],
	[
		"m6/9",
		{
			kind: "minor-sixth",
			degrees: [{ value: 9, alter: 0, type: "add" }],
			text: "m6/9",
		},
	],
	["9", { kind: "dominant-ninth" }],
	["maj9", { kind: "major-ninth" }],
	["M9", { kind: "major-ninth", text: "M9" }],
	["Δ9", { kind: "major-ninth", text: "Δ9" }],
	["m9", { kind: "minor-ninth" }],
	["min9", { kind: "minor-ninth", text: "min9" }],
	["-9", { kind: "minor-ninth", text: "-9" }],
	["11", { kind: "dominant-11th" }],
	["maj11", { kind: "major-11th" }],
	["M11", { kind: "major-11th", text: "M11" }],
	["m11", { kind: "minor-11th" }],
	["min11", { kind: "minor-11th", text: "min11" }],
	["-11", { kind: "minor-11th", text: "-11" }],
	["13", { kind: "dominant-13th" }],
	["maj13", { kind: "major-13th" }],
	["M13", { kind: "major-13th", text: "M13" }],
	["m13", { kind: "minor-13th" }],
	["min13", { kind: "minor-13th", text: "min13" }],
	["-13", { kind: "minor-13th", text: "-13" }],
	["sus2", { kind: "suspended-second" }],
	["sus4", { kind: "suspended-fourth" }],
	["sus", { kind: "suspended-fourth", text: "sus" }],
	[
		"7sus4",
		{
			kind: "dominant",
			degrees: [
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			],
			text: "7sus4",
		},
	],
	[
		"7sus",
		{
			kind: "dominant",
			degrees: [
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			],
			text: "7sus",
		},
	],
	[
		"9sus4",
		{
			kind: "dominant-ninth",
			degrees: [
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			],
			text: "9sus4",
		},
	],
	[
		"9sus",
		{
			kind: "dominant-ninth",
			degrees: [
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			],
			text: "9sus",
		},
	],
	["5", { kind: "power" }],
]);

/** Ordered longest-first so compound prefixes match before shorter ones. */
const BASE_PREFIXES: ReadonlyArray<readonly [string, HarmonyKindValue]> = [
	["maj13", "major-13th"],
	["maj11", "major-11th"],
	["maj9", "major-ninth"],
	["maj7", "major-seventh"],
	["min13", "minor-13th"],
	["min11", "minor-11th"],
	["min9", "minor-ninth"],
	["min7", "minor-seventh"],
	["min6", "minor-sixth"],
	["min", "minor"],
	["m13", "minor-13th"],
	["m11", "minor-11th"],
	["m9", "minor-ninth"],
	["m7", "minor-seventh"],
	["m6", "minor-sixth"],
	["dim7", "diminished-seventh"],
	["dim", "diminished"],
	["aug7", "augmented-seventh"],
	["aug", "augmented"],
	["sus4", "suspended-fourth"],
	["sus2", "suspended-second"],
	["sus", "suspended-fourth"],
	["M13", "major-13th"],
	["M11", "major-11th"],
	["M9", "major-ninth"],
	["M7", "major-seventh"],
	["13", "dominant-13th"],
	["11", "dominant-11th"],
	["9", "dominant-ninth"],
	["7", "dominant"],
	["6", "major-sixth"],
	["m", "minor"],
	["+", "augmented"],
	["-", "minor"],
];

const MAJOR_KEY_FIFTHS = new Map<string, number>([
	["Cb", -7],
	["Gb", -6],
	["Db", -5],
	["Ab", -4],
	["Eb", -3],
	["Bb", -2],
	["F", -1],
	["C", 0],
	["G", 1],
	["D", 2],
	["A", 3],
	["E", 4],
	["B", 5],
	["F#", 6],
	["C#", 7],
	["G#", -4],
	["D#", -3],
	["A#", -2],
]);

const MINOR_KEY_FIFTHS = new Map<string, number>([
	["Ab", -7],
	["Eb", -6],
	["Bb", -5],
	["F", -4],
	["C", -3],
	["G", -2],
	["D", -1],
	["A", 0],
	["E", 1],
	["B", 2],
	["F#", 3],
	["C#", 4],
	["G#", 5],
	["D#", 6],
	["A#", 7],
	["Db", 4],
	["Gb", 3],
]);

const TEMPO_UNITS = new Map<
	string,
	{
		readonly beatUnit: NoteType;
		readonly dots: number;
		readonly quarters: number;
	}
>([
	["1/1", { beatUnit: "whole", dots: 0, quarters: 4 }],
	["1/2", { beatUnit: "half", dots: 0, quarters: 2 }],
	["3/4", { beatUnit: "half", dots: 1, quarters: 3 }],
	["1/4", { beatUnit: "quarter", dots: 0, quarters: 1 }],
	["3/8", { beatUnit: "quarter", dots: 1, quarters: 1.5 }],
	["1/8", { beatUnit: "eighth", dots: 0, quarters: 0.5 }],
	["3/16", { beatUnit: "eighth", dots: 1, quarters: 0.75 }],
	["1/16", { beatUnit: "16th", dots: 0, quarters: 0.25 }],
]);

function readStepAt(
	text: string,
	start: number,
): { readonly step: HarmonyStepSpec; readonly nextIndex: number } | null {
	if (start >= text.length) {
		return null;
	}
	const letter = text[start]!;
	if (letter < "A" || letter > "G") {
		return null;
	}
	let index = start + 1;
	let alter = 0;
	const two = text.slice(index, index + 2);
	if (two === "##") {
		alter = 2;
		index += 2;
	} else if (two === "bb") {
		alter = -2;
		index += 2;
	} else if (index < text.length) {
		const ch = text[index]!;
		if (ch === "#" || ch === "♯") {
			alter = 1;
			index += 1;
		} else if (ch === "b" || ch === "♭") {
			alter = -1;
			index += 1;
		} else if (ch === "x") {
			alter = 2;
			index += 1;
		}
	}
	const step: HarmonyStepSpec =
		alter === 0 ? { step: letter } : { step: letter, alter };
	return { step, nextIndex: index };
}

function readExactStep(text: string): HarmonyStepSpec | null {
	const parsed = readStepAt(text, 0);
	if (parsed === null || parsed.nextIndex !== text.length) {
		return null;
	}
	return parsed.step;
}

function parseCompoundSuffix(suffix: string): {
	readonly kind: HarmonyKindValue;
	readonly degrees: HarmonyDegreeSpec[];
} | null {
	let kind: HarmonyKindValue = "major";
	let index = 0;
	for (const [prefix, mapped] of BASE_PREFIXES) {
		if (suffix.startsWith(prefix)) {
			kind = mapped;
			index = prefix.length;
			break;
		}
	}
	const degrees: HarmonyDegreeSpec[] = [];
	while (index < suffix.length) {
		const ch = suffix[index]!;
		if (ch === "(" || ch === ")" || ch === "," || ch === " ") {
			index += 1;
			continue;
		}
		if (suffix.startsWith("alt", index)) {
			degrees.push(
				{ value: 5, alter: -1, type: "alter" },
				{ value: 9, alter: -1, type: "add" },
			);
			index += 3;
			continue;
		}
		if (suffix.startsWith("sus4", index)) {
			degrees.push(
				{ value: 4, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			);
			index += 4;
			continue;
		}
		if (suffix.startsWith("sus2", index)) {
			degrees.push(
				{ value: 2, alter: 0, type: "add" },
				{ value: 3, alter: 0, type: "subtract" },
			);
			index += 4;
			continue;
		}
		if (suffix.startsWith("add", index)) {
			const degree = readDegreeNumberAt(suffix, index + 3);
			if (degree === null) {
				return null;
			}
			degrees.push({
				value: degree.value,
				alter: degree.alter,
				type: "add",
			});
			index = degree.nextIndex;
			continue;
		}
		if (suffix.startsWith("no", index) || suffix.startsWith("omit", index)) {
			const offset = suffix.startsWith("omit", index) ? 4 : 2;
			const degree = readDegreeNumberAt(suffix, index + offset);
			if (degree === null) {
				return null;
			}
			degrees.push({
				value: degree.value,
				alter: 0,
				type: "subtract",
			});
			index = degree.nextIndex;
			continue;
		}
		if (
			ch === "#" ||
			ch === "+" ||
			ch === "♯" ||
			ch === "b" ||
			ch === "-" ||
			ch === "♭"
		) {
			const degree = readDegreeNumberAt(suffix, index);
			if (degree === null || degree.alter === 0) {
				return null;
			}
			degrees.push({
				value: degree.value,
				alter: degree.alter,
				type: degree.value === 5 ? "alter" : "add",
			});
			index = degree.nextIndex;
			continue;
		}
		return null;
	}
	if (degrees.length === 0) {
		return null;
	}
	return { kind, degrees };
}

function readDegreeNumberAt(
	text: string,
	start: number,
): {
	readonly value: number;
	readonly alter: number;
	readonly nextIndex: number;
} | null {
	let index = start;
	let alter = 0;
	if (index < text.length) {
		const ch = text[index]!;
		if (ch === "#" || ch === "+" || ch === "♯") {
			alter = 1;
			index += 1;
		} else if (ch === "b" || ch === "-" || ch === "♭") {
			alter = -1;
			index += 1;
		}
	}
	const numStart = index;
	while (
		index < text.length &&
		text.charCodeAt(index) >= 0x30 &&
		text.charCodeAt(index) <= 0x39
	) {
		index += 1;
	}
	if (index === numStart) {
		return null;
	}
	const value = Number(text.slice(numStart, index));
	if (value < 2 || value > 13) {
		return null;
	}
	return { value, alter, nextIndex: index };
}

function parseStrictPositiveInt(text: string): number | null {
	if (text.length === 0 || text.length > 6) {
		return null;
	}
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x30 || code > 0x39) {
			return null;
		}
	}
	const value = Number(text);
	return value >= 1 ? value : null;
}

function parseStrictPositiveNumber(text: string): number | null {
	if (text.length === 0 || text.length > 10) {
		return null;
	}
	let dots = 0;
	let digits = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code === 0x2e) {
			dots += 1;
			if (dots > 1) {
				return null;
			}
		} else if (code >= 0x30 && code <= 0x39) {
			digits += 1;
		} else {
			return null;
		}
	}
	if (digits === 0) {
		return null;
	}
	const value = Number(text);
	return Number.isFinite(value) && value > 0 ? value : null;
}
