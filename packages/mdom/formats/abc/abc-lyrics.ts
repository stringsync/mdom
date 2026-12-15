import type { Syllabic } from "../../lyric";
import type { AbcChordEvent, AbcLyricEntry, AbcNoteEvent } from "./abc-ast";

/** Target note or chord on a single ABC music line, tagged with the measure index it belongs to. */
export interface LyricLineTarget {
	measureIndex: number;
	event: AbcNoteEvent | AbcChordEvent;
}

type LyricToken =
	| { kind: "bar" }
	| { kind: "skip" }
	| { kind: "hold" }
	| { kind: "syllable"; text: string; syllabic: Syllabic; holdAfter: boolean };

/**
 * Align one ABC `w:` lyric line (for a given verse number) onto the pitched notes and chords
 * produced by the immediately preceding music line.
 */
export function alignAbcLyrics(
	rawLine: string,
	verse: string,
	targets: readonly LyricLineTarget[],
): void {
	if (targets.length === 0) {
		return;
	}
	const tokens = tokenizeAbcLyrics(rawLine);
	let targetIndex = 0;
	let lastEntry: AbcLyricEntry | null = null;
	let inExtend = false;

	for (const token of tokens) {
		if (targetIndex >= targets.length) {
			break;
		}
		if (token.kind === "bar") {
			// Advance to the first note of the next measure on this music line.
			if (targetIndex > 0) {
				const prevMeasure = targets[targetIndex - 1]!.measureIndex;
				const currentMeasure = targets[targetIndex]!.measureIndex;
				if (currentMeasure === prevMeasure) {
					while (
						targetIndex < targets.length &&
						targets[targetIndex]!.measureIndex === prevMeasure
					) {
						targetIndex++;
					}
				}
			}
			continue;
		}
		if (token.kind === "skip") {
			finishExtend(lastEntry, inExtend);
			inExtend = false;
			targetIndex++;
			continue;
		}
		if (token.kind === "hold") {
			if (lastEntry && !inExtend) {
				lastEntry.extend = "start";
				inExtend = true;
			}
			const holdEntry: AbcLyricEntry = {
				verse,
				text: null,
				syllabic: null,
				extend: "continue",
			};
			targets[targetIndex]!.event.lyrics.push(holdEntry);
			lastEntry = holdEntry;
			targetIndex++;
			continue;
		}

		finishExtend(lastEntry, inExtend);
		inExtend = false;

		const entry: AbcLyricEntry = {
			verse,
			text: token.text,
			syllabic: token.syllabic,
			extend: token.holdAfter ? "start" : null,
		};
		targets[targetIndex]!.event.lyrics.push(entry);
		lastEntry = entry;
		inExtend = token.holdAfter;
		targetIndex++;
	}

	finishExtend(lastEntry, inExtend);
}

function finishExtend(
	lastEntry: AbcLyricEntry | null,
	inExtend: boolean,
): void {
	if (inExtend && lastEntry && lastEntry.extend === "continue") {
		lastEntry.extend = "stop";
	}
}

/**
 * Linear-time ABC `w:` lyric tokenizer following ABC 2.1 section 5:
 * - whitespace separates words
 * - `-` splits syllables (`begin` / `middle` / `end`)
 * - `_` extends the previous syllable across another note
 * - `*` skips one note
 * - `|` advances to the next barline
 * - `~` becomes a non-breaking space within one syllable
 * - `\-` becomes a literal hyphen inside a syllable
 */
function tokenizeAbcLyrics(rawLine: string): LyricToken[] {
	const tokens: LyricToken[] = [];
	let pos = 0;
	const len = rawLine.length;

	while (pos < len) {
		while (pos < len && (rawLine[pos] === " " || rawLine[pos] === "\t")) {
			pos++;
		}
		if (pos >= len) {
			break;
		}

		const ch = rawLine[pos]!;
		if (ch === "|") {
			tokens.push({ kind: "bar" });
			pos++;
			continue;
		}
		if (ch === "*") {
			tokens.push({ kind: "skip" });
			pos++;
			continue;
		}
		if (ch === "_") {
			tokens.push({ kind: "hold" });
			pos++;
			continue;
		}
		if (ch === "-") {
			// Standalone hyphen between spaces skips one note in ABC 2.1.
			tokens.push({ kind: "skip" });
			pos++;
			continue;
		}

		const wordStart = pos;
		while (pos < len) {
			const cur = rawLine[pos]!;
			if (cur === " " || cur === "\t" || cur === "|") {
				break;
			}
			if (cur === "\\" && pos + 1 < len) {
				pos += 2;
				continue;
			}
			pos++;
		}
		const word = rawLine.slice(wordStart, pos);
		emitWordTokens(word, tokens);
	}

	return tokens;
}

function emitWordTokens(word: string, out: LyricToken[]): void {
	// Parse one word into syllable pieces separated by unescaped `-`, preserving `_` holds.
	const pieces: Array<{ text: string; trailingHolds: number }> = [];
	let current = "";
	let trailingHolds = 0;
	let endedWithHyphen = false;

	for (let i = 0; i < word.length; i++) {
		const ch = word[i]!;
		if (ch === "\\" && i + 1 < word.length) {
			const next = word[i + 1]!;
			current += next === "-" ? "-" : next;
			i++;
			continue;
		}
		if (ch === "~") {
			current += " ";
			continue;
		}
		if (ch === "_") {
			trailingHolds++;
			continue;
		}
		if (ch === "-") {
			if (current.length > 0 || trailingHolds > 0) {
				pieces.push({ text: current, trailingHolds });
				current = "";
				trailingHolds = 0;
				endedWithHyphen = true;
			} else {
				// Consecutive hyphens (`--`) skip an extra note inside a multi-syllable word.
				pieces.push({ text: "", trailingHolds: 0 });
				endedWithHyphen = true;
			}
			continue;
		}
		if (trailingHolds > 0) {
			pieces.push({ text: current, trailingHolds });
			current = "";
			trailingHolds = 0;
		}
		current += ch;
		endedWithHyphen = false;
	}

	if (current.length > 0 || trailingHolds > 0) {
		pieces.push({ text: current, trailingHolds });
	}

	const nonEmptyIndices: number[] = [];
	for (let i = 0; i < pieces.length; i++) {
		if (pieces[i]!.text.length > 0) {
			nonEmptyIndices.push(i);
		}
	}

	const isSplitWord = pieces.length > 1 || endedWithHyphen;
	for (let i = 0; i < pieces.length; i++) {
		const piece = pieces[i]!;
		if (piece.text.length === 0) {
			out.push({ kind: "skip" });
			for (let holdIdx = 0; holdIdx < piece.trailingHolds; holdIdx++) {
				out.push({ kind: "hold" });
			}
			continue;
		}
		let syllabic: Syllabic = "single";
		if (isSplitWord) {
			const isFirst = i === nonEmptyIndices[0];
			const isLast = i === nonEmptyIndices.at(-1) && !endedWithHyphen;
			if (isFirst && !isLast) {
				syllabic = "begin";
			} else if (!isFirst && isLast) {
				syllabic = "end";
			} else if (!isFirst && !isLast) {
				syllabic = "middle";
			} else {
				syllabic = "begin";
			}
		}
		out.push({
			kind: "syllable",
			text: piece.text,
			syllabic,
			holdAfter: false,
		});
		for (let holdIdx = 0; holdIdx < piece.trailingHolds; holdIdx++) {
			out.push({ kind: "hold" });
		}
	}
}
