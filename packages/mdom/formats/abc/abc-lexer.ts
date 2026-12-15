import type { AbcScoreLayout } from "./abc-ast";
import {
	type AbcLimits,
	type AbcOptions,
	reportUnsupported,
} from "./abc-options";
import { parseScoreLayout } from "./abc-score-layout";

/**
 * Linear-time ABC preprocessor and line classifier.
 *
 * Enforces input byte size, line length, `%%abc-include` / `I:abc-include` rejection,
 * multi-tune selection, line continuation joining, and non-recursive bounded `m:` / `U:`
 * macro expansion before the tune parser scans musical tokens.
 */
export class AbcLexer {
	constructor(
		private readonly limits: AbcLimits,
		private readonly opts: AbcOptions,
	) {}

	/** Preprocess raw ABC text and return the selected tune's classified lines. */
	lex(input: string): AbcLexedTune {
		const byteLength = utf8ByteLength(input);
		if (byteLength > this.limits.maxInputBytes) {
			throw new Error(
				`ABC input exceeds maximum allowed size (${byteLength} > ${this.limits.maxInputBytes} bytes)`,
			);
		}
		if (
			this.opts.tune !== undefined &&
			this.opts.referenceNumber !== undefined
		) {
			throw new Error(
				"ABC options cannot specify both `tune` and `referenceNumber`",
			);
		}
		if (
			this.opts.tune !== undefined &&
			(!Number.isSafeInteger(this.opts.tune) || this.opts.tune < 0)
		) {
			throw new RangeError(
				`ABC option tune must be a non-negative integer, got ${this.opts.tune}`,
			);
		}

		const rawLines = this.splitAndValidateLines(input);
		const { fileHeader, tunes } = this.splitTunes(rawLines);
		if (tunes.length === 0) {
			throw new Error("ABC input contains no tune");
		}

		const selected = this.selectTune(tunes);
		const macros: MacroTable = {
			userSymbols: new Map(),
			macros: new Map(),
			definitionCount: 0,
			expandedChars: 0,
		};

		const headerClassified = this.classifyLines(fileHeader, macros, false);
		const tuneClassified = this.classifyLines(selected.lines, macros, true);

		return {
			referenceNumber: selected.referenceNumber,
			fileHeaderLines: headerClassified.lines,
			tuneLines: tuneClassified.lines,
			scoreLayout: tuneClassified.scoreLayout ?? headerClassified.scoreLayout,
		};
	}

	private splitAndValidateLines(input: string): RawLine[] {
		const lines: RawLine[] = [];
		let lineStart = 0;
		let lineNumber = 1;
		const len = input.length;

		for (let i = 0; i <= len; i++) {
			const isEnd = i === len;
			const ch = isEnd ? "" : input[i]!;
			if (isEnd || ch === "\n" || ch === "\r") {
				const raw = input.slice(lineStart, i);
				if (raw.length > this.limits.maxLineLength) {
					throw new Error(
						`ABC line ${lineNumber} exceeds maximum length (${raw.length} > ${this.limits.maxLineLength} characters)`,
					);
				}
				const cleaned = stripCommentPreservingDirective(raw);
				this.assertNoInclude(cleaned, lineNumber);
				lines.push({ text: cleaned, lineNumber });

				if (ch === "\r" && i + 1 < len && input[i + 1] === "\n") {
					i++;
				}
				lineStart = i + 1;
				lineNumber++;
			}
		}

		return lines;
	}

	/** Reject `%%abc-include` and `I:abc-include` everywhere, even under `unsupported: "omit"`. */
	private assertNoInclude(line: string, lineNumber: number): void {
		const trimmed = line.trimStart();
		if (trimmed.startsWith("%%")) {
			const directive = firstWord(trimmed.slice(2).trimStart()).toLowerCase();
			if (directive === "abc-include") {
				throw new Error(
					`ABC file/URL includes (%%abc-include) are forbidden (line ${lineNumber})`,
				);
			}
			return;
		}
		if (trimmed.length >= 2 && trimmed[0] === "I" && trimmed[1] === ":") {
			const directive = firstWord(trimmed.slice(2).trimStart()).toLowerCase();
			if (directive === "abc-include") {
				throw new Error(
					`ABC file/URL includes (I:abc-include) are forbidden (line ${lineNumber})`,
				);
			}
		}
	}

	private splitTunes(rawLines: RawLine[]): {
		fileHeader: RawLine[];
		tunes: Array<{ referenceNumber: string; lines: RawLine[] }>;
	} {
		const fileHeader: RawLine[] = [];
		const tunes: Array<{ referenceNumber: string; lines: RawLine[] }> = [];
		let current: { referenceNumber: string; lines: RawLine[] } | null = null;
		let sawX = false;

		for (const line of rawLines) {
			const trimmed = line.text.trim();
			if (isFieldLine(trimmed, "X")) {
				sawX = true;
				if (current) {
					tunes.push(current);
				}
				current = {
					referenceNumber: trimmed.slice(2).trim(),
					lines: [line],
				};
				continue;
			}
			if (trimmed === "") {
				if (current) {
					tunes.push(current);
					current = null;
				}
				continue;
			}
			if (current) {
				current.lines.push(line);
			} else if (!sawX) {
				fileHeader.push(line);
			}
		}

		if (current) {
			tunes.push(current);
		}

		// Allow bare single-tune ABC snippets that omit `X:` while containing headers or music.
		if (!sawX && fileHeader.length > 0) {
			return {
				fileHeader: [],
				tunes: [{ referenceNumber: "1", lines: fileHeader }],
			};
		}

		return { fileHeader, tunes };
	}

	private selectTune(
		tunes: Array<{ referenceNumber: string; lines: RawLine[] }>,
	): { referenceNumber: string; lines: RawLine[] } {
		if (this.opts.referenceNumber !== undefined) {
			const target = this.opts.referenceNumber.trim();
			const match = tunes.find((tune) => tune.referenceNumber === target);
			if (!match) {
				throw new Error(`ABC tune with reference number X:${target} not found`);
			}
			return match;
		}
		const index = this.opts.tune ?? 0;
		if (index >= tunes.length) {
			throw new Error(
				`ABC tune index ${index} out of range (file contains ${tunes.length} tune${tunes.length === 1 ? "" : "s"})`,
			);
		}
		return tunes[index]!;
	}

	private classifyLines(
		rawLines: RawLine[],
		macros: MacroTable,
		allowMusic: boolean,
	): { lines: AbcSourceLine[]; scoreLayout: AbcScoreLayout | null } {
		const out: AbcSourceLine[] = [];
		let scoreLayout: AbcScoreLayout | null = null;
		let pendingMusic: { text: string; lineNumber: number } | null = null;
		let inBody = false;

		const flushMusic = () => {
			if (!pendingMusic) {
				return;
			}
			const expanded = this.expandMacros(
				pendingMusic.text,
				macros,
				pendingMusic.lineNumber,
			);
			out.push({
				kind: "music",
				text: expanded,
				lineNumber: pendingMusic.lineNumber,
			});
			pendingMusic = null;
		};

		for (const raw of rawLines) {
			const trimmed = raw.text.trim();
			if (trimmed === "") {
				flushMusic();
				continue;
			}

			if (trimmed.startsWith("%%")) {
				flushMusic();
				const body = trimmed.slice(2).trim();
				const spaceIdx = findFirstSpace(body);
				const name = (
					spaceIdx < 0 ? body : body.slice(0, spaceIdx)
				).toLowerCase();
				const value = spaceIdx < 0 ? "" : body.slice(spaceIdx + 1).trim();
				if (name === "score" || name === "staves") {
					const parsed = parseScoreLayout(value, this.limits.maxNestingDepth);
					if (parsed) {
						scoreLayout = parsed;
					}
				}
				out.push({
					kind: "directive",
					name,
					value,
					lineNumber: raw.lineNumber,
				});
				continue;
			}

			if (trimmed.startsWith("+:")) {
				const continuation = trimmed.slice(2).trimStart();
				const prev = out.at(-1);
				if (prev && prev.kind === "field") {
					prev.value = prev.value
						? `${prev.value} ${continuation}`
						: continuation;
					if (prev.value.length > this.limits.maxLineLength) {
						throw new Error(
							`ABC continued field exceeds maximum length at line ${raw.lineNumber}`,
						);
					}
				}
				continue;
			}

			if (isAnyFieldLine(trimmed)) {
				flushMusic();
				const key = trimmed[0]!;
				const value = trimmed.slice(2).trim();
				if (key === "U") {
					this.registerUserSymbol(value, macros, raw.lineNumber);
					continue;
				}
				if (key === "m") {
					this.registerMacro(value, macros, raw.lineNumber);
					continue;
				}
				if (key === "I") {
					const spaceIdx = findFirstSpace(value);
					const name = (
						spaceIdx < 0 ? value : value.slice(0, spaceIdx)
					).toLowerCase();
					const directiveValue =
						spaceIdx < 0 ? "" : value.slice(spaceIdx + 1).trim();
					if (name === "score" || name === "staves") {
						const parsed = parseScoreLayout(
							directiveValue,
							this.limits.maxNestingDepth,
						);
						if (parsed) {
							scoreLayout = parsed;
						}
					}
					out.push({
						kind: "directive",
						name,
						value: directiveValue,
						lineNumber: raw.lineNumber,
					});
					continue;
				}
				if (key === "K") {
					inBody = true;
				}
				out.push({
					kind: "field",
					key,
					value,
					lineNumber: raw.lineNumber,
				});
				continue;
			}

			if (!allowMusic) {
				continue;
			}
			if (!inBody) {
				inBody = true;
			}

			const continues = endsWithUnescapedBackslash(trimmed);
			const segment = continues ? trimmed.slice(0, -1).trimEnd() : trimmed;
			if (pendingMusic) {
				const joined = `${pendingMusic.text} ${segment}`;
				if (joined.length > this.limits.maxLineLength) {
					throw new Error(
						`ABC continued music line exceeds maximum length at line ${raw.lineNumber}`,
					);
				}
				pendingMusic.text = joined;
			} else {
				pendingMusic = { text: segment, lineNumber: raw.lineNumber };
			}
			if (!continues) {
				flushMusic();
			}
		}

		flushMusic();
		return { lines: out, scoreLayout };
	}

	private registerUserSymbol(
		value: string,
		macros: MacroTable,
		lineNumber: number,
	): void {
		const eqIndex = value.indexOf("=");
		if (eqIndex <= 0) {
			reportUnsupported(`malformed U: symbol at line ${lineNumber}`, this.opts);
			return;
		}
		const symbol = value.slice(0, eqIndex).trim();
		const replacement = value.slice(eqIndex + 1).trim();
		if (symbol.length !== 1 || !VALID_USER_SYMBOL_CHARS.has(symbol)) {
			reportUnsupported(
				`invalid U: symbol "${symbol}" at line ${lineNumber}`,
				this.opts,
			);
			return;
		}
		if (
			!macros.userSymbols.has(symbol) &&
			macros.definitionCount >= this.limits.maxMacroDefinitions
		) {
			throw new Error(
				`ABC macro definition limit exceeded (max ${this.limits.maxMacroDefinitions})`,
			);
		}
		// Forbid self-referential or chained definitions to prevent exponential amplification.
		if (
			replacement.includes(symbol) ||
			referencesDefinedMacro(replacement, macros)
		) {
			throw new Error(
				`Recursive ABC U: symbol definition "${symbol}" is forbidden (line ${lineNumber})`,
			);
		}
		if (!macros.userSymbols.has(symbol)) {
			macros.definitionCount++;
		}
		macros.userSymbols.set(symbol, replacement);
	}

	private registerMacro(
		value: string,
		macros: MacroTable,
		lineNumber: number,
	): void {
		const eqIndex = value.indexOf("=");
		if (eqIndex <= 0) {
			reportUnsupported(`malformed m: macro at line ${lineNumber}`, this.opts);
			return;
		}
		const target = value.slice(0, eqIndex).trim();
		const replacement = value.slice(eqIndex + 1).trim();
		if (target.length === 0) {
			reportUnsupported(`empty m: macro at line ${lineNumber}`, this.opts);
			return;
		}
		if (
			!macros.macros.has(target) &&
			macros.definitionCount >= this.limits.maxMacroDefinitions
		) {
			throw new Error(
				`ABC macro definition limit exceeded (max ${this.limits.maxMacroDefinitions})`,
			);
		}
		// Forbid self-referential or chained definitions to prevent exponential amplification.
		if (
			replacement.includes(target) ||
			referencesDefinedMacro(replacement, macros)
		) {
			throw new Error(
				`Recursive ABC m: macro definition "${target}" is forbidden (line ${lineNumber})`,
			);
		}
		if (!macros.macros.has(target)) {
			macros.definitionCount++;
		}
		macros.macros.set(target, replacement);
	}

	private expandMacros(
		line: string,
		macros: MacroTable,
		lineNumber: number,
	): string {
		if (macros.userSymbols.size === 0 && macros.macros.size === 0) {
			return line;
		}
		// Longest triggers match first so prefix triggers cannot shadow longer ones.
		const macroEntries = [...macros.macros.entries()].sort(
			([left], [right]) => right.length - left.length,
		);
		let out = "";
		let pos = 0;
		let inQuotes = false;
		let inDecoration = false;
		let inInlineField = false;

		while (pos < line.length) {
			const ch = line[pos]!;
			if (ch === '"' && !inDecoration && !inInlineField) {
				inQuotes = !inQuotes;
				out += ch;
				pos++;
				continue;
			}
			if (inQuotes) {
				out += ch;
				pos++;
				continue;
			}
			if (ch === "!" && !inInlineField) {
				inDecoration = !inDecoration;
				out += ch;
				pos++;
				continue;
			}
			if (inDecoration) {
				out += ch;
				pos++;
				continue;
			}
			// Keep inline info fields like `[K:G]` or `[V:1]` untouched by macro expansion.
			if (
				ch === "[" &&
				pos + 2 < line.length &&
				isAsciiLetter(line[pos + 1]!) &&
				line[pos + 2] === ":"
			) {
				inInlineField = true;
				out += ch;
				pos++;
				continue;
			}
			if (inInlineField) {
				if (ch === "]") {
					inInlineField = false;
				}
				out += ch;
				pos++;
				continue;
			}

			let matched = false;
			for (const [target, replacement] of macroEntries) {
				if (line.startsWith(target, pos)) {
					macros.expandedChars += replacement.length;
					if (macros.expandedChars > this.limits.maxMacroExpandedChars) {
						throw new Error(
							`ABC macro expansion exceeded limit (${this.limits.maxMacroExpandedChars} characters) at line ${lineNumber}`,
						);
					}
					out += replacement;
					pos += target.length;
					matched = true;
					break;
				}
			}
			if (matched) {
				if (out.length > this.limits.maxLineLength) {
					throw new Error(
						`ABC expanded line exceeds maximum length at line ${lineNumber}`,
					);
				}
				continue;
			}

			const userReplacement = macros.userSymbols.get(ch);
			if (userReplacement !== undefined) {
				macros.expandedChars += userReplacement.length;
				if (macros.expandedChars > this.limits.maxMacroExpandedChars) {
					throw new Error(
						`ABC macro expansion exceeded limit (${this.limits.maxMacroExpandedChars} characters) at line ${lineNumber}`,
					);
				}
				out += userReplacement;
				pos++;
				if (out.length > this.limits.maxLineLength) {
					throw new Error(
						`ABC expanded line exceeds maximum length at line ${lineNumber}`,
					);
				}
				continue;
			}

			out += ch;
			pos++;
		}

		return out;
	}
}

/** Classified line in a selected ABC tune after preprocessing, comment stripping, and bounded macro expansion. */
export type AbcSourceLine =
	| { kind: "field"; key: string; value: string; lineNumber: number }
	| { kind: "directive"; name: string; value: string; lineNumber: number }
	| { kind: "music"; text: string; lineNumber: number };

/** Output of {@link AbcLexer}: the selected tune's header, body lines, and `%%score` layout. */
export interface AbcLexedTune {
	referenceNumber: string;
	fileHeaderLines: AbcSourceLine[];
	tuneLines: AbcSourceLine[];
	scoreLayout: AbcScoreLayout | null;
}

interface RawLine {
	text: string;
	lineNumber: number;
}

interface MacroTable {
	userSymbols: Map<string, string>;
	macros: Map<string, string>;
	definitionCount: number;
	expandedChars: number;
}

const VALID_USER_SYMBOL_CHARS = new Set([
	"H",
	"I",
	"J",
	"K",
	"L",
	"M",
	"N",
	"O",
	"P",
	"Q",
	"R",
	"S",
	"T",
	"U",
	"V",
	"W",
	"h",
	"i",
	"j",
	"k",
	"l",
	"m",
	"n",
	"o",
	"p",
	"q",
	"r",
	"s",
	"t",
	"u",
	"v",
	"w",
	"~",
]);

function referencesDefinedMacro(text: string, macros: MacroTable): boolean {
	for (const target of macros.macros.keys()) {
		if (text.includes(target)) {
			return true;
		}
	}
	for (const sym of macros.userSymbols.keys()) {
		// Ignore user symbols that only appear inside `!decoration!` text.
		let inDeco = false;
		let inQuote = false;
		for (let i = 0; i < text.length; i++) {
			const ch = text[i]!;
			if (ch === '"' && !inDeco) {
				inQuote = !inQuote;
				continue;
			}
			if (ch === "!" && !inQuote) {
				inDeco = !inDeco;
				continue;
			}
			if (!inDeco && !inQuote && ch === sym) {
				return true;
			}
		}
	}
	return false;
}

function stripCommentPreservingDirective(line: string): string {
	const trimmedStart = line.trimStart();
	if (trimmedStart.startsWith("%%")) {
		return line;
	}
	let inQuotes = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i]!;
		if (ch === '"' && (i === 0 || line[i - 1] !== "\\")) {
			inQuotes = !inQuotes;
			continue;
		}
		if (!inQuotes && ch === "%") {
			if (i > 0 && line[i - 1] === "\\") {
				continue;
			}
			return line.slice(0, i);
		}
	}
	return line;
}

function isFieldLine(trimmed: string, key: string): boolean {
	return trimmed.length >= 2 && trimmed[0] === key && trimmed[1] === ":";
}

function isAnyFieldLine(trimmed: string): boolean {
	return (
		trimmed.length >= 2 && isAsciiLetter(trimmed[0]!) && trimmed[1] === ":"
	);
}

function isAsciiLetter(ch: string): boolean {
	const code = ch.charCodeAt(0);
	return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function findFirstSpace(text: string): number {
	for (let i = 0; i < text.length; i++) {
		if (text[i] === " " || text[i] === "\t") {
			return i;
		}
	}
	return -1;
}

function firstWord(text: string): string {
	const idx = findFirstSpace(text);
	return idx < 0 ? text : text.slice(0, idx);
}

function endsWithUnescapedBackslash(text: string): boolean {
	if (!text.endsWith("\\")) {
		return false;
	}
	let count = 0;
	for (let i = text.length - 1; i >= 0 && text[i] === "\\"; i--) {
		count++;
	}
	return count % 2 === 1;
}

function utf8ByteLength(input: string): number {
	let bytes = 0;
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i);
		if (code <= 0x7f) {
			bytes += 1;
		} else if (code <= 0x7ff) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff) {
			bytes += 4;
			i++;
		} else {
			bytes += 3;
		}
	}
	return bytes;
}
