import type { ChordProLimits } from "./chord-pro-options";

/**
 * Counts UTF-8 bytes in a string in linear time without allocating an encoded buffer.
 */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code <= 0x7f) {
			bytes += 1;
		} else if (code <= 0x7ff) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff) {
			// A surrogate pair encodes one 4-byte UTF-8 scalar value.
			const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				index += 1;
			} else {
				bytes += 3;
			}
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

/**
 * Splits a ChordPro source string into lines in a single linear pass while enforcing
 * `maxBytes`, `maxLineLength`, and XML 1.0 character safety.
 */
export function scanChordProLines(
	source: string,
	limits: ChordProLimits,
): ChordProSourceLine[] {
	const byteLength = utf8ByteLength(source);
	if (byteLength > limits.maxBytes) {
		throw new Error(
			`ChordPro input exceeds maximum size of ${limits.maxBytes} bytes (got ${byteLength})`,
		);
	}
	const start = source.charCodeAt(0) === 0xfeff ? 1 : 0;
	const lines: ChordProSourceLine[] = [];
	let lineNumber = 1;
	let pos = start;
	while (pos <= source.length) {
		let end = pos;
		while (end < source.length) {
			const code = source.charCodeAt(end);
			if (code === 0x0a || code === 0x0d) {
				break;
			}
			// XML 1.0 forbids NUL and C0 control characters other than tab, LF, and CR.
			if (code < 0x20 && code !== 0x09) {
				throw new Error(
					`ChordPro input contains invalid control character 0x${code.toString(16).padStart(2, "0")} on line ${lineNumber}`,
				);
			}
			end += 1;
			if (end - pos > limits.maxLineLength) {
				throw new Error(
					`ChordPro line ${lineNumber} exceeds maximum length of ${limits.maxLineLength} characters`,
				);
			}
		}
		lines.push({ lineNumber, text: source.slice(pos, end) });
		if (end >= source.length) {
			break;
		}
		if (
			source.charCodeAt(end) === 0x0d &&
			end + 1 < source.length &&
			source.charCodeAt(end + 1) === 0x0a
		) {
			pos = end + 2;
		} else {
			pos = end + 1;
		}
		lineNumber += 1;
	}
	return lines;
}

/**
 * Parses a directive line of the form `{name}`, `{name: value}`, or `{name value}`.
 * Returns null when the line is not a directive line.
 */
export function parseDirectiveLine(
	line: string,
	lineNumber: number,
): ChordProDirective | null {
	const trimmed = line.trim();
	if (trimmed.length < 2 || trimmed.charCodeAt(0) !== 0x7b) {
		return null;
	}
	if (trimmed.charCodeAt(trimmed.length - 1) !== 0x7d) {
		return null;
	}
	const inner = trimmed.slice(1, -1).trim();
	if (inner.length === 0) {
		throw new Error(`Empty ChordPro directive on line ${lineNumber}`);
	}
	let split = 0;
	while (split < inner.length) {
		const ch = inner.charCodeAt(split);
		if (ch === 0x3a || ch === 0x20 || ch === 0x09) {
			break;
		}
		split += 1;
	}
	const rawName = inner.slice(0, split).toLowerCase();
	if (rawName.length === 0) {
		throw new Error(`Malformed ChordPro directive on line ${lineNumber}`);
	}
	let restStart = split;
	while (
		restStart < inner.length &&
		(inner.charCodeAt(restStart) === 0x20 ||
			inner.charCodeAt(restStart) === 0x09)
	) {
		restStart += 1;
	}
	if (restStart < inner.length && inner.charCodeAt(restStart) === 0x3a) {
		restStart += 1;
	}
	const value = inner.slice(restStart).trim();
	const name = stripDirectiveSelector(rawName);
	return { name, rawName, value, lineNumber };
}

/**
 * Scans inline `[Chord]` / `[*Annotation]` brackets and trailing lyrics in one O(n) pass.
 */
export function scanInlineSegments(
	text: string,
	lineNumber: number,
): ChordProInlineSegment[] {
	const raw: Array<{
		bracket: string | null;
		isAnnotation: boolean;
		lyric: string;
	}> = [];
	let pos = 0;
	let currentBracket: string | null = null;
	let currentAnnotation = false;
	let lyricStart = 0;

	while (pos < text.length) {
		if (text.charCodeAt(pos) === 0x5b) {
			const preceding = text.slice(lyricStart, pos);
			if (currentBracket !== null || preceding.length > 0) {
				raw.push({
					bracket: currentBracket,
					isAnnotation: currentAnnotation,
					lyric: preceding,
				});
			}
			const close = text.indexOf("]", pos + 1);
			if (close === -1) {
				throw new Error(
					`Unclosed '[' chord bracket on ChordPro line ${lineNumber}`,
				);
			}
			const inside = text.slice(pos + 1, close).trim();
			if (inside.length === 0) {
				throw new Error(
					`Empty '[]' chord bracket on ChordPro line ${lineNumber}`,
				);
			}
			if (inside.charCodeAt(0) === 0x2a) {
				currentBracket = inside.slice(1).trim();
				currentAnnotation = true;
			} else {
				currentBracket = inside;
				currentAnnotation = false;
			}
			pos = close + 1;
			lyricStart = pos;
		} else {
			pos += 1;
		}
	}
	const tail = text.slice(lyricStart);
	if (currentBracket !== null || tail.length > 0) {
		raw.push({
			bracket: currentBracket,
			isAnnotation: currentAnnotation,
			lyric: tail,
		});
	}

	const segments: ChordProInlineSegment[] = [];
	for (let index = 0; index < raw.length; index++) {
		const item = raw[index]!;
		const prev = index > 0 ? raw[index - 1]! : null;
		const next = index + 1 < raw.length ? raw[index + 1]! : null;
		const joinsPreviousWord =
			prev !== null &&
			item.lyric.length > 0 &&
			prev.lyric.length > 0 &&
			!endsWithWordBreak(prev.lyric) &&
			!startsWithWordBreak(item.lyric);
		const joinsNextWord =
			next !== null &&
			item.lyric.length > 0 &&
			next.lyric.length > 0 &&
			!endsWithWordBreak(item.lyric) &&
			!startsWithWordBreak(next.lyric);
		segments.push({
			bracket: item.bracket,
			isAnnotation: item.isAnnotation,
			lyric: item.lyric,
			joinsPreviousWord,
			joinsNextWord,
		});
	}
	return segments;
}

/**
 * Splits a song line containing explicit `|` barlines (outside `[...]`) into bars.
 * Returns null when the line contains no unbracketed `|` barline.
 */
export function scanBarredLine(
	line: string,
	lineNumber: number,
): ChordProBarredBar[] | null {
	const tokens = splitUnbracketedBars(line);
	if (tokens === null) {
		return null;
	}
	const bars: ChordProBarredBar[] = [];
	let pendingOpen: ChordProBarlineToken | null = null;
	for (const token of tokens) {
		if (token.kind === "barline") {
			if (bars.length > 0 && bars.at(-1)!.closeBarline === null) {
				if (token.value === ":|:") {
					bars[bars.length - 1] = {
						...bars.at(-1)!,
						closeBarline: ":|",
					};
					pendingOpen = "|:";
				} else if (
					token.value === ":|" ||
					token.value === "||" ||
					token.value === "|." ||
					token.value === "|"
				) {
					bars[bars.length - 1] = {
						...bars.at(-1)!,
						closeBarline: token.value,
					};
					pendingOpen = null;
				} else {
					pendingOpen = token.value;
				}
			} else {
				pendingOpen = token.value === ":|:" ? "|:" : token.value;
			}
		} else {
			const trimmed = token.value.trim();
			if (trimmed.length === 0) {
				continue;
			}
			bars.push({
				openBarline: pendingOpen,
				closeBarline: null,
				segments: scanInlineSegments(trimmed, lineNumber),
			});
			pendingOpen = null;
		}
	}
	return bars;
}

/**
 * Parses one line inside `{start_of_grid}` into barline-delimited chord cells plus
 * optional leading/trailing margin labels.
 */
export function scanGridLine(line: string): ChordProGridLine | null {
	const trimmed = line.trim();
	if (trimmed.length === 0) {
		return null;
	}
	const words = tokenizeGridWords(trimmed);
	const firstBar = words.findIndex(isBarlineToken);
	if (firstBar === -1) {
		return {
			leadingLabel: trimmed,
			trailingLabel: null,
			bars: [],
		};
	}
	let lastBar = words.length - 1;
	while (lastBar >= 0 && !isBarlineToken(words[lastBar]!)) {
		lastBar -= 1;
	}
	const leadingLabel = firstBar > 0 ? words.slice(0, firstBar).join(" ") : null;
	const trailingLabel =
		lastBar + 1 < words.length ? words.slice(lastBar + 1).join(" ") : null;

	const bars: ChordProGridBar[] = [];
	let openBarline: ChordProBarlineToken | null = null;
	let cells: string[] = [];

	for (let index = firstBar; index <= lastBar; index++) {
		const word = words[index]!;
		if (isBarlineToken(word)) {
			if (cells.length > 0) {
				const closeBarline: ChordProBarlineToken = word === ":|:" ? ":|" : word;
				bars.push({ openBarline, closeBarline, cells });
				cells = [];
				openBarline = word === ":|:" ? "|:" : word === "|:" ? "|:" : null;
			} else {
				openBarline = word === ":|:" ? "|:" : word;
			}
		} else {
			cells.push(word);
		}
	}
	if (cells.length > 0) {
		bars.push({ openBarline, closeBarline: null, cells });
	}
	return { leadingLabel, trailingLabel, bars };
}

/** One parsed ChordPro `{directive: value}` instruction. */
export interface ChordProDirective {
	/** Lowercased base directive name with any `-selector` suffix stripped. */
	readonly name: string;
	/** Full lowercased directive name before stripping a selector suffix. */
	readonly rawName: string;
	/** Trimmed argument text after `:` or whitespace; empty string when none. */
	readonly value: string;
	/** 1-based source line number. */
	readonly lineNumber: number;
}

/** One inline `[Chord]` or `[*Annotation]` token paired with its trailing lyric text. */
export interface ChordProInlineSegment {
	/** Raw bracket contents when opened by `[...]`, or null for leading lyrics before any bracket. */
	readonly bracket: string | null;
	/** True when `bracket` opened with `*` (a ChordPro v6 annotation rather than a chord). */
	readonly isAnnotation: boolean;
	/** Lyric text following this bracket up to the next bracket or barline. */
	readonly lyric: string;
	/** True when the previous segment ended mid-word with no space before this bracket. */
	readonly joinsPreviousWord: boolean;
	/** True when the next segment begins mid-word with no space after this segment's lyric. */
	readonly joinsNextWord: boolean;
}

/** One barline marker in a chord grid or barred lyric line. */
export type ChordProBarlineToken = "|" | "||" | "|." | "|:" | ":|" | ":|:";

/** One bar parsed from a barred lyric line. */
export interface ChordProBarredBar {
	readonly openBarline: ChordProBarlineToken | null;
	readonly closeBarline: ChordProBarlineToken | null;
	readonly segments: readonly ChordProInlineSegment[];
}

/** One bar parsed from a `{start_of_grid}` line. */
export interface ChordProGridBar {
	readonly openBarline: ChordProBarlineToken | null;
	readonly closeBarline: ChordProBarlineToken | null;
	readonly cells: readonly string[];
}

/** One line inside a `{start_of_grid}` block. */
export interface ChordProGridLine {
	readonly leadingLabel: string | null;
	readonly trailingLabel: string | null;
	readonly bars: readonly ChordProGridBar[];
}

/** One physical source line with its 1-based line number. */
export interface ChordProSourceLine {
	readonly lineNumber: number;
	readonly text: string;
}

/**
 * Strips a ChordPro v6 conditional selector suffix (`name-selector` or `name-selector!`)
 * while preserving canonical names that use underscores.
 */
function stripDirectiveSelector(rawName: string): string {
	const dash = rawName.indexOf("-");
	return dash === -1 ? rawName : rawName.slice(0, dash);
}

/** Tokenizes a grid line into barlines and whitespace-separated cell words in O(n). */
function tokenizeGridWords(text: string): string[] {
	const tokens: string[] = [];
	let index = 0;
	let wordStart = -1;
	while (index < text.length) {
		const code = text.charCodeAt(index);
		if (code === 0x20 || code === 0x09) {
			if (wordStart !== -1) {
				tokens.push(text.slice(wordStart, index));
				wordStart = -1;
			}
			index += 1;
			continue;
		}
		const bar = matchBarlineAt(text, index);
		if (bar !== null) {
			if (wordStart !== -1) {
				tokens.push(text.slice(wordStart, index));
				wordStart = -1;
			}
			tokens.push(bar);
			index += bar.length;
			continue;
		}
		if (wordStart === -1) {
			wordStart = index;
		}
		index += 1;
	}
	if (wordStart !== -1) {
		tokens.push(text.slice(wordStart));
	}
	return tokens;
}

function isBarlineToken(word: string): word is ChordProBarlineToken {
	return (
		word === "|" ||
		word === "||" ||
		word === "|." ||
		word === "|:" ||
		word === ":|" ||
		word === ":|:"
	);
}

function splitUnbracketedBars(
	line: string,
): Array<
	| { kind: "barline"; value: ChordProBarlineToken }
	| { kind: "text"; value: string }
> | null {
	let inBracket = false;
	let hasBar = false;
	for (let index = 0; index < line.length; index++) {
		const ch = line.charCodeAt(index);
		if (ch === 0x5b) {
			inBracket = true;
		} else if (ch === 0x5d) {
			inBracket = false;
		} else if (ch === 0x7c && !inBracket) {
			hasBar = true;
			break;
		}
	}
	if (!hasBar) {
		return null;
	}
	const out: Array<
		| { kind: "barline"; value: ChordProBarlineToken }
		| { kind: "text"; value: string }
	> = [];
	let textStart = 0;
	let index = 0;
	inBracket = false;
	while (index < line.length) {
		const ch = line.charCodeAt(index);
		if (ch === 0x5b) {
			inBracket = true;
			index += 1;
			continue;
		}
		if (ch === 0x5d) {
			inBracket = false;
			index += 1;
			continue;
		}
		if (!inBracket) {
			const bar = matchBarlineAt(line, index);
			if (bar !== null) {
				if (index > textStart) {
					out.push({ kind: "text", value: line.slice(textStart, index) });
				}
				out.push({ kind: "barline", value: bar });
				index += bar.length;
				textStart = index;
				continue;
			}
		}
		index += 1;
	}
	if (textStart < line.length) {
		out.push({ kind: "text", value: line.slice(textStart) });
	}
	return out;
}

function matchBarlineAt(
	line: string,
	index: number,
): ChordProBarlineToken | null {
	const three = line.slice(index, index + 3);
	if (three === ":|:") {
		return ":|:";
	}
	const two = line.slice(index, index + 2);
	if (two === "||" || two === "|." || two === "|:" || two === ":|") {
		return two;
	}
	if (line.charCodeAt(index) === 0x7c) {
		return "|";
	}
	return null;
}

function startsWithWordBreak(text: string): boolean {
	const ch = text.charCodeAt(0);
	return ch === 0x20 || ch === 0x09 || ch === 0x2d;
}

function endsWithWordBreak(text: string): boolean {
	const ch = text.charCodeAt(text.length - 1);
	return ch === 0x20 || ch === 0x09 || ch === 0x2d;
}
