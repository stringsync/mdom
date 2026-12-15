import type { ResolvedAlphaTexLimits } from "./alpha-tex-options";

/** Discriminant for tokens emitted by {@link AlphaTexLexer}. */
export type AlphaTexTokenKind =
	| "tag"
	| "string"
	| "word"
	| "dot"
	| "pipe"
	| "colon"
	| "star"
	| "lparen"
	| "rparen"
	| "lbrace"
	| "rbrace"
	| "eof";

/** Single lexical token with source position and whitespace-adjacency metadata. */
export interface AlphaTexToken {
	readonly kind: AlphaTexTokenKind;
	readonly value: string;
	readonly line: number;
	readonly column: number;
	/** True when no whitespace or comment separated this token from the previous token. */
	readonly adjacent: boolean;
}

/** Linear-time single-pass lexer for alphaTex source text with line-length and nesting bounds. */
export class AlphaTexLexer {
	constructor(private readonly limits: ResolvedAlphaTexLimits) {}

	/** Tokenize `source` in O(N) time without backtracking regular expressions. */
	tokenize(source: string): AlphaTexToken[] {
		const tokens: AlphaTexToken[] = [];
		const length = source.length;
		let index = 0;
		let line = 1;
		let column = 1;
		let nestingDepth = 0;
		let separated = true;

		if (length > 0 && source.charCodeAt(0) === 0xfeff) {
			index = 1;
		}

		const advanceLine = () => {
			line++;
			column = 1;
		};

		const checkLineLength = () => {
			if (column - 1 > this.limits.maxLineLength) {
				throw new Error(
					`alphaTex: line ${line} exceeds maxLineLength (${this.limits.maxLineLength})`,
				);
			}
		};

		const pushToken = (
			kind: AlphaTexTokenKind,
			value: string,
			startLine: number,
			startColumn: number,
			adjacent: boolean,
		) => {
			tokens.push({
				kind,
				value,
				line: startLine,
				column: startColumn,
				adjacent,
			});
			separated = false;
		};

		while (index < length) {
			const code = source.charCodeAt(index);

			if (code === 32 || code === 9 || code === 12) {
				index++;
				column++;
				checkLineLength();
				separated = true;
				continue;
			}
			if (code === 10) {
				index++;
				advanceLine();
				separated = true;
				continue;
			}
			if (code === 13) {
				index++;
				if (index < length && source.charCodeAt(index) === 10) {
					index++;
				}
				advanceLine();
				separated = true;
				continue;
			}

			if (code === 47 && index + 1 < length) {
				const next = source.charCodeAt(index + 1);
				if (next === 47) {
					index += 2;
					column += 2;
					checkLineLength();
					while (index < length) {
						const charCode = source.charCodeAt(index);
						if (charCode === 10 || charCode === 13) {
							break;
						}
						index++;
						column++;
						checkLineLength();
					}
					separated = true;
					continue;
				}
				if (next === 42) {
					const commentLine = line;
					const commentColumn = column;
					index += 2;
					column += 2;
					checkLineLength();
					let closed = false;
					while (index < length) {
						const charCode = source.charCodeAt(index);
						if (
							charCode === 42 &&
							index + 1 < length &&
							source.charCodeAt(index + 1) === 47
						) {
							index += 2;
							column += 2;
							checkLineLength();
							closed = true;
							break;
						}
						if (charCode === 10) {
							index++;
							advanceLine();
						} else if (charCode === 13) {
							index++;
							if (index < length && source.charCodeAt(index) === 10) {
								index++;
							}
							advanceLine();
						} else {
							index++;
							column++;
							checkLineLength();
						}
					}
					if (!closed) {
						throw new Error(
							`alphaTex: unterminated block comment at line ${commentLine}, column ${commentColumn}`,
						);
					}
					separated = true;
					continue;
				}
			}

			const startLine = line;
			const startColumn = column;
			const adjacent = !separated && tokens.length > 0;

			if (code === 34 || code === 39) {
				const quote = code;
				index++;
				column++;
				checkLineLength();
				let text = "";
				let closed = false;
				while (index < length) {
					const charCode = source.charCodeAt(index);
					if (charCode === quote) {
						index++;
						column++;
						checkLineLength();
						closed = true;
						break;
					}
					if (charCode === 92 && index + 1 < length) {
						index++;
						column++;
						checkLineLength();
						const escaped = source[index]!;
						index++;
						column++;
						checkLineLength();
						if (escaped === "n") {
							text += "\n";
						} else if (escaped === "r") {
							text += "\r";
						} else if (escaped === "t") {
							text += "\t";
						} else {
							text += escaped;
						}
						continue;
					}
					if (charCode === 10) {
						text += "\n";
						index++;
						advanceLine();
					} else if (charCode === 13) {
						text += "\n";
						index++;
						if (index < length && source.charCodeAt(index) === 10) {
							index++;
						}
						advanceLine();
					} else {
						text += source[index]!;
						index++;
						column++;
						checkLineLength();
					}
				}
				if (!closed) {
					throw new Error(
						`alphaTex: unterminated string literal at line ${startLine}, column ${startColumn}`,
					);
				}
				pushToken("string", text, startLine, startColumn, adjacent);
				continue;
			}

			if (code === 92) {
				index++;
				column++;
				checkLineLength();
				const nameStart = index;
				while (index < length && isTagChar(source.charCodeAt(index))) {
					index++;
					column++;
					checkLineLength();
				}
				if (index === nameStart) {
					throw new Error(
						`alphaTex: empty directive '\\' at line ${startLine}, column ${startColumn}`,
					);
				}
				const name = source.slice(nameStart, index);
				pushToken("tag", name, startLine, startColumn, adjacent);
				continue;
			}

			if (code === 46) {
				index++;
				column++;
				checkLineLength();
				pushToken("dot", ".", startLine, startColumn, adjacent);
				continue;
			}
			if (code === 124) {
				index++;
				column++;
				checkLineLength();
				pushToken("pipe", "|", startLine, startColumn, adjacent);
				continue;
			}
			if (code === 58) {
				index++;
				column++;
				checkLineLength();
				pushToken("colon", ":", startLine, startColumn, adjacent);
				continue;
			}
			if (code === 42) {
				index++;
				column++;
				checkLineLength();
				pushToken("star", "*", startLine, startColumn, adjacent);
				continue;
			}
			if (code === 40 || code === 123) {
				nestingDepth++;
				if (nestingDepth > this.limits.maxNestingDepth) {
					throw new Error(
						`alphaTex: nesting depth exceeds maxNestingDepth (${this.limits.maxNestingDepth}) at line ${startLine}, column ${startColumn}`,
					);
				}
				index++;
				column++;
				checkLineLength();
				pushToken(
					code === 40 ? "lparen" : "lbrace",
					source[index - 1]!,
					startLine,
					startColumn,
					adjacent,
				);
				continue;
			}
			if (code === 41 || code === 125) {
				nestingDepth = Math.max(0, nestingDepth - 1);
				index++;
				column++;
				checkLineLength();
				pushToken(
					code === 41 ? "rparen" : "rbrace",
					source[index - 1]!,
					startLine,
					startColumn,
					adjacent,
				);
				continue;
			}

			const wordStart = index;
			while (index < length && !isWordBreak(source.charCodeAt(index))) {
				// Stop before a `//` or `/*` comment embedded directly after an unquoted word.
				if (
					source.charCodeAt(index) === 47 &&
					index + 1 < length &&
					(source.charCodeAt(index + 1) === 47 ||
						source.charCodeAt(index + 1) === 42)
				) {
					break;
				}
				index++;
				column++;
				checkLineLength();
			}
			const value = source.slice(wordStart, index);
			pushToken("word", value, startLine, startColumn, adjacent);
		}

		tokens.push({
			kind: "eof",
			value: "",
			line,
			column,
			adjacent: false,
		});
		return tokens;
	}
}

function isTagChar(code: number): boolean {
	return (
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122) ||
		(code >= 48 && code <= 57) ||
		code === 95 ||
		code === 45
	);
}

const WORD_BREAK_CODES = new Set([
	32, 9, 10, 12, 13, 46, 124, 58, 42, 40, 41, 123, 125, 92, 34, 39,
]);

function isWordBreak(code: number): boolean {
	return WORD_BREAK_CODES.has(code);
}
