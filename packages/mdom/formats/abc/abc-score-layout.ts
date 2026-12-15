import type { AbcScoreLayout, AbcScorePartLayout } from "./abc-ast";

/**
 * Parse ABC `%%score` / `%%staves` grouping syntax into part and staff buckets
 * while bounding group nesting depth.
 */
export function parseScoreLayout(
	raw: string,
	maxNestingDepth: number,
): AbcScoreLayout | null {
	const parts: AbcScorePartLayout[] = [];
	let pos = 0;
	let depth = 0;

	const skipSpaces = () => {
		while (pos < raw.length && (raw[pos] === " " || raw[pos] === "\t")) {
			pos++;
		}
	};

	const readVoiceId = (): string | null => {
		skipSpaces();
		const start = pos;
		while (pos < raw.length) {
			const ch = raw[pos]!;
			if (
				ch === " " ||
				ch === "\t" ||
				ch === "{" ||
				ch === "}" ||
				ch === "(" ||
				ch === ")" ||
				ch === "[" ||
				ch === "]" ||
				ch === "|"
			) {
				break;
			}
			pos++;
		}
		if (pos === start) {
			return null;
		}
		// ABC 2.1 marks floating voices with a leading `*`; strip it to match the `V:` id.
		const id = raw.slice(start, pos).replace(/^\*/, "");
		return id.length > 0 ? id : null;
	};

	const readParenStaff = (): string[] => {
		const voices: string[] = [];
		depth++;
		if (depth > maxNestingDepth) {
			throw new Error(
				`ABC %%score nesting exceeds maximum depth (${maxNestingDepth})`,
			);
		}
		pos++;
		while (pos < raw.length) {
			skipSpaces();
			if (pos >= raw.length) {
				break;
			}
			if (raw[pos] === ")") {
				pos++;
				break;
			}
			if (raw[pos] === "(") {
				voices.push(...readParenStaff());
				continue;
			}
			if (raw[pos] === "|") {
				pos++;
				continue;
			}
			const id = readVoiceId();
			if (id) {
				voices.push(id);
			} else {
				pos++;
			}
		}
		depth--;
		return voices;
	};

	const readBracePart = (): AbcScorePartLayout => {
		const staves: string[][] = [];
		depth++;
		if (depth > maxNestingDepth) {
			throw new Error(
				`ABC %%score nesting exceeds maximum depth (${maxNestingDepth})`,
			);
		}
		pos++;
		while (pos < raw.length) {
			skipSpaces();
			if (pos >= raw.length) {
				break;
			}
			const ch = raw[pos]!;
			if (ch === "}") {
				pos++;
				break;
			}
			if (ch === "|") {
				pos++;
				continue;
			}
			if (ch === "{") {
				staves.push(...readBracePart().staves);
				continue;
			}
			if (ch === "(") {
				const voices = readParenStaff();
				if (voices.length > 0) {
					staves.push(voices);
				}
				continue;
			}
			const id = readVoiceId();
			if (id) {
				staves.push([id]);
			} else {
				pos++;
			}
		}
		depth--;
		return { staves };
	};

	while (pos < raw.length) {
		skipSpaces();
		if (pos >= raw.length) {
			break;
		}
		const ch = raw[pos]!;
		if (ch === "[" || ch === "]" || ch === "|") {
			if (ch === "[") {
				depth++;
				if (depth > maxNestingDepth) {
					throw new Error(
						`ABC %%score nesting exceeds maximum depth (${maxNestingDepth})`,
					);
				}
			} else if (ch === "]" && depth > 0) {
				depth--;
			}
			pos++;
			continue;
		}
		if (ch === "{") {
			const part = readBracePart();
			if (part.staves.length > 0) {
				parts.push(part);
			}
			continue;
		}
		if (ch === "(") {
			const voices = readParenStaff();
			if (voices.length > 0) {
				parts.push({ staves: [voices] });
			}
			continue;
		}
		const id = readVoiceId();
		if (id) {
			parts.push({ staves: [[id]] });
		} else {
			pos++;
		}
	}

	return parts.length > 0 ? { parts } : null;
}
