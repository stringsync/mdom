import type { AbcBarline, AbcMeasure, AbcVolta } from "./abc-ast";
import {
	type AbcClefSpec,
	defaultTupletParams,
	parseClefValue,
	type Rational,
	reduceRational,
} from "./abc-theory";

/** Scan an ABC barline token (`|`, `||`, `|]`, `[|`, `|:`, `:|`, `::`, `.|`) and any attached volta. */
export function scanBarline(
	text: string,
	startPos: number,
): ParsedBarlineToken {
	let pos = startPos;
	let dotted = false;
	if (text[pos] === "." && text[pos + 1] === "|") {
		dotted = true;
		pos++;
	}
	const barStart = pos;
	while (
		pos < text.length &&
		(text[pos] === "|" ||
			text[pos] === ":" ||
			text[pos] === "[" ||
			text[pos] === "]")
	) {
		// Stop before `[1` volta, `[K:` inline field, or `[C` chord following a barline.
		if (text[pos] === "[" && pos > barStart && text[pos + 1] !== "|") {
			break;
		}
		pos++;
	}
	const raw = text.slice(barStart, pos);

	let leftBarline: AbcBarline | null = null;
	let rightBarline: AbcBarline | null = null;

	const startsWithColon = raw.startsWith(":");
	const endsWithColon = raw.endsWith(":");
	const isDoubleRepeat =
		raw === "::" ||
		raw === ":|:" ||
		raw === ":||:" ||
		(startsWithColon && endsWithColon && raw.length >= 2);

	if (isDoubleRepeat) {
		rightBarline = { barStyle: "light-heavy", repeat: "backward" };
		leftBarline = { barStyle: "heavy-light", repeat: "forward" };
	} else if (startsWithColon) {
		rightBarline = { barStyle: "light-heavy", repeat: "backward" };
	} else if (endsWithColon) {
		leftBarline = { barStyle: "heavy-light", repeat: "forward" };
	} else if (raw === "|]" || raw === "||]") {
		rightBarline = { barStyle: "light-heavy" };
	} else if (raw === "||") {
		rightBarline = { barStyle: "light-light" };
	} else if (raw === "[|") {
		leftBarline = { barStyle: "heavy-light" };
	} else if (dotted) {
		rightBarline = { barStyle: "dotted" };
	}

	let volta: AbcVolta | null = null;
	if (pos < text.length && isDigit(text[pos]!)) {
		const scanned = scanVolta(text, pos);
		if (scanned) {
			volta = scanned.volta;
			pos = scanned.nextPos;
		}
	} else if (
		pos + 1 < text.length &&
		text[pos] === "[" &&
		isDigit(text[pos + 1]!)
	) {
		const scanned = scanVolta(text, pos + 1);
		if (scanned) {
			volta = scanned.volta;
			pos = scanned.nextPos;
		}
	}

	return { leftBarline, rightBarline, volta, nextPos: pos };
}

/** Scan a volta pass list (`1`, `1,3`, `1-3`) starting at the first digit. */
export function scanVolta(
	text: string,
	startPos: number,
): { volta: AbcVolta; nextPos: number } | null {
	let pos = startPos;
	while (
		pos < text.length &&
		(isDigit(text[pos]!) || text[pos] === "," || text[pos] === "-")
	) {
		pos++;
	}
	const raw = text.slice(startPos, pos);
	if (raw.length === 0) {
		return null;
	}
	const numbers: number[] = [];
	for (const part of raw.split(",")) {
		if (part.includes("-")) {
			const [startStr, endStr] = part.split("-");
			const rangeStart = Number.parseInt(startStr ?? "", 10);
			const rangeEnd = Number.parseInt(endStr ?? "", 10);
			if (
				Number.isInteger(rangeStart) &&
				Number.isInteger(rangeEnd) &&
				rangeStart > 0 &&
				rangeEnd >= rangeStart &&
				rangeEnd - rangeStart <= 32
			) {
				for (let pass = rangeStart; pass <= rangeEnd; pass++) {
					numbers.push(pass);
				}
			}
		} else {
			const pass = Number.parseInt(part, 10);
			if (Number.isInteger(pass) && pass > 0 && pass <= 32) {
				numbers.push(pass);
			}
		}
	}
	if (numbers.length === 0) {
		return null;
	}
	return {
		volta: { numbers, text: raw },
		nextPos: pos,
	};
}

/** Parse `(p`, `(p:q`, or `(p:q:r` starting right after `(`. */
export function parseTupletSpec(
	text: string,
	startPos: number,
	isCompoundMeter: boolean,
	lineNumber: number,
): { actual: number; normal: number; count: number; nextPos: number } {
	let pos = startPos;
	const actualRes = readOptionalInt(text, pos);
	if (actualRes.value === null || actualRes.value < 2 || actualRes.value > 16) {
		throw new Error(`Invalid ABC tuplet count at line ${lineNumber}`);
	}
	const actual = actualRes.value;
	pos = actualRes.nextPos;

	let normal: number | null = null;
	let count: number | null = null;
	if (pos < text.length && text[pos] === ":") {
		pos++;
		const normalRes = readOptionalInt(text, pos);
		normal = normalRes.value;
		pos = normalRes.nextPos;
		if (pos < text.length && text[pos] === ":") {
			pos++;
			const countRes = readOptionalInt(text, pos);
			count = countRes.value;
			pos = countRes.nextPos;
		}
	}
	if (normal !== null && (normal < 1 || normal > 32)) {
		throw new Error(
			`Invalid ABC tuplet ratio denominator at line ${lineNumber}`,
		);
	}
	if (count !== null && (count < 1 || count > 64)) {
		throw new Error(`Invalid ABC tuplet note count at line ${lineNumber}`);
	}
	const resolved = defaultTupletParams(actual, normal, count, isCompoundMeter);
	return { ...resolved, nextPos: pos };
}

/** Scan an optional ABC duration multiplier (`2`, `/`, `//`, `/2`, `3/2`, `3/`). */
export function scanDurationMultiplier(
	text: string,
	startPos: number,
): { factor: Rational; nextPos: number } {
	let pos = startPos;
	const numRes = readOptionalInt(text, pos);
	const num = numRes.value ?? 1;
	pos = numRes.nextPos;

	let den = 1;
	if (pos < text.length && text[pos] === "/") {
		let slashes = 0;
		while (pos < text.length && text[pos] === "/") {
			slashes++;
			pos++;
		}
		if (slashes === 1 && pos < text.length && isDigit(text[pos]!)) {
			const denRes = readOptionalInt(text, pos);
			den = denRes.value ?? 2;
			pos = denRes.nextPos;
		} else {
			den = 1 << Math.min(slashes, 10);
		}
	}

	if (num <= 0 || num > 256 || den <= 0 || den > 256) {
		throw new Error(`ABC note duration multiplier ${num}/${den} out of range`);
	}
	return {
		factor: reduceRational(num, den),
		nextPos: pos,
	};
}

/** Parse a `V:` voice header line (`V:1 name="Piano" snm="Pno" clef=bass octave=-1`). */
export function parseVoiceHeader(raw: string): {
	id: string;
	name?: string;
	shortName?: string;
	clef?: AbcClefSpec;
	octaveShift?: number;
	transpose?: number;
} {
	const tokens = tokenizeHeaderAttributes(raw.trim());
	const id = tokens[0] ?? "1";
	let name: string | undefined;
	let shortName: string | undefined;
	let clef: AbcClefSpec | undefined;
	let octaveShift: number | undefined;
	let transpose: number | undefined;

	for (let i = 1; i < tokens.length; i++) {
		const token = tokens[i]!;
		const eq = token.indexOf("=");
		if (eq > 0) {
			const attrKey = token.slice(0, eq).toLowerCase();
			const attrVal = unquote(token.slice(eq + 1));
			if (attrKey === "name" || attrKey === "nm") {
				name = attrVal;
			} else if (
				attrKey === "sname" ||
				attrKey === "snm" ||
				attrKey === "subname"
			) {
				shortName = attrVal;
			} else if (attrKey === "clef") {
				clef = parseClefValue(attrVal) ?? clef;
			} else if (attrKey === "octave") {
				const parsedOctave = Number.parseInt(attrVal, 10);
				if (
					Number.isInteger(parsedOctave) &&
					parsedOctave >= -4 &&
					parsedOctave <= 4
				) {
					octaveShift = parsedOctave;
				}
			} else if (attrKey === "transpose" || attrKey === "t") {
				const parsedTranspose = Number.parseInt(attrVal, 10);
				if (
					Number.isInteger(parsedTranspose) &&
					parsedTranspose >= -48 &&
					parsedTranspose <= 48
				) {
					transpose = parsedTranspose;
				}
			}
			continue;
		}
		const bareClef = parseClefValue(token);
		if (bareClef) {
			clef = bareClef;
		}
	}

	return { id, name, shortName, clef, octaveShift, transpose };
}

/** Return true when `measure` already holds events or a multi-measure rest. */
export function hasMeasureEvents(measure: AbcMeasure): boolean {
	return (
		measure.multiMeasureRest !== null ||
		measure.overlays.some((overlay) => overlay.events.length > 0)
	);
}

/** Find the closing unescaped `"` index starting at `startPos`, or -1. */
export function findClosingQuote(text: string, startPos: number): number {
	for (let i = startPos; i < text.length; i++) {
		if (text[i] === '"' && text[i - 1] !== "\\") {
			return i;
		}
	}
	return -1;
}

/** Read consecutive ASCII digits starting at `startPos`. */
export function readOptionalInt(
	text: string,
	startPos: number,
): { value: number | null; nextPos: number } {
	let pos = startPos;
	while (pos < text.length && isDigit(text[pos]!)) {
		pos++;
	}
	if (pos === startPos) {
		return { value: null, nextPos: pos };
	}
	return {
		value: Number.parseInt(text.slice(startPos, pos), 10),
		nextPos: pos,
	};
}

/** Extract the first whitespace-delimited token from `text`. */
export function firstToken(text: string): string {
	let i = 0;
	while (i < text.length && text[i] !== " " && text[i] !== "\t") {
		i++;
	}
	return text.slice(0, i);
}

/** Check whether `ch` is an ASCII digit. */
export function isDigit(ch: string): boolean {
	const code = ch.charCodeAt(0);
	return code >= 48 && code <= 57;
}

/** Check whether `ch` is an ASCII letter. */
export function isAsciiLetter(ch: string): boolean {
	const code = ch.charCodeAt(0);
	return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/** Check whether `ch` is an ABC pitch letter (`A`-`G` or `a`-`g`). */
export function isNoteLetter(ch: string): boolean {
	return (ch >= "A" && ch <= "G") || (ch >= "a" && ch <= "g");
}

/** Check whether `ch` starts an ABC pitch or accidental. */
export function isPitchStart(ch: string): boolean {
	return isNoteLetter(ch) || ch === "^" || ch === "_" || ch === "=";
}

/** Parsed barline token including optional left/right edges and trailing volta. */
export interface ParsedBarlineToken {
	leftBarline: AbcBarline | null;
	rightBarline: AbcBarline | null;
	volta: AbcVolta | null;
	nextPos: number;
}

function tokenizeHeaderAttributes(input: string): string[] {
	const tokens: string[] = [];
	let pos = 0;
	while (pos < input.length) {
		while (pos < input.length && (input[pos] === " " || input[pos] === "\t")) {
			pos++;
		}
		if (pos >= input.length) {
			break;
		}
		const start = pos;
		let inQuote = false;
		while (pos < input.length) {
			const ch = input[pos]!;
			if (ch === '"' && (pos === start || input[pos - 1] !== "\\")) {
				inQuote = !inQuote;
				pos++;
				continue;
			}
			if (!inQuote && (ch === " " || ch === "\t")) {
				break;
			}
			pos++;
		}
		tokens.push(input.slice(start, pos));
	}
	return tokens;
}

function unquote(value: string): string {
	if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
		return value.slice(1, -1).replaceAll('\\"', '"');
	}
	return value;
}
