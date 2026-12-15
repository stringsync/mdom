import type { FrameSpec } from "../../frame";
import type { FrameNoteSpec } from "../../frame-note";

/** Parsed `{define}` or `{chord}` fretboard diagram result. */
export type ChordProDefineResult =
	| {
			readonly kind: "defined";
			readonly name: string;
			readonly frame: FrameSpec;
	  }
	| { readonly kind: "unsupported"; readonly feature: string }
	| null;

/**
 * Parses a ChordPro `{define}` or `{chord}` fretboard definition into a MusicXML
 * {@link FrameSpec}. ChordPro lists strings lowest-pitched to highest-pitched;
 * MusicXML numbers string 1 as the highest-pitched string.
 */
export function parseDefineDirective(
	raw: string,
	existing: ReadonlyMap<string, FrameSpec>,
): ChordProDefineResult {
	const tokens = tokenizeDefine(raw);
	if (tokens.length === 0) {
		return null;
	}
	const name = tokens[0]!;
	let baseFret = 1;
	let frets: Array<number | null> | null = null;
	let fingers: Array<string | null> | null = null;
	let copied: FrameSpec | null = null;

	let index = 1;
	while (index < tokens.length) {
		const keyword = tokens[index]!.toLowerCase();
		if (keyword === "base-fret") {
			const parsed = parseStrictPositiveInt(tokens[index + 1] ?? "");
			if (parsed === null || parsed > MAX_FRET) {
				return null;
			}
			baseFret = parsed;
			index += 2;
		} else if (keyword === "copy") {
			const target = tokens[index + 1];
			if (!target) {
				return null;
			}
			const source = existing.get(target);
			if (!source) {
				return null;
			}
			copied = {
				...source,
				notes: source.notes.map((note) => ({ ...note })),
			};
			index += 2;
		} else if (keyword === "frets") {
			index += 1;
			const list: Array<number | null> = [];
			while (index < tokens.length && !isDefineKeyword(tokens[index]!)) {
				const token = tokens[index]!;
				const lower = token.toLowerCase();
				if (lower === "x" || lower === "-" || lower === "-1" || lower === "n") {
					list.push(null);
				} else {
					const fret = parseStrictNonNegativeInt(token);
					if (fret === null || fret > MAX_FRET) {
						return null;
					}
					list.push(fret);
				}
				index += 1;
			}
			if (list.length === 0 || list.length > MAX_DEFINE_STRINGS) {
				return null;
			}
			frets = list;
		} else if (keyword === "fingers") {
			index += 1;
			const list: Array<string | null> = [];
			while (index < tokens.length && !isDefineKeyword(tokens[index]!)) {
				const token = tokens[index]!;
				const upper = token.toUpperCase();
				if (upper === "0" || upper === "-" || upper === "X" || upper === "N") {
					list.push(null);
				} else if (
					upper === "1" ||
					upper === "2" ||
					upper === "3" ||
					upper === "4" ||
					upper === "T"
				) {
					list.push(upper);
				} else {
					return null;
				}
				index += 1;
			}
			fingers = list;
		} else if (keyword === "keys") {
			return {
				kind: "unsupported",
				feature: "keyboard chord diagram in {define}",
			};
		} else if (keyword === "format" || keyword === "diagram") {
			// Skip print-only formatting arguments until the next keyword.
			index += 2;
		} else {
			return null;
		}
	}

	if (frets === null) {
		if (copied !== null) {
			return { kind: "defined", name, frame: copied };
		}
		return null;
	}
	if (fingers !== null && fingers.length !== frets.length) {
		return null;
	}

	return {
		kind: "defined",
		name,
		frame: buildFrameSpec(baseFret, frets, fingers),
	};
}

const MAX_DEFINE_STRINGS = 12;
const MAX_FRET = 24;

function buildFrameSpec(
	baseFret: number,
	frets: readonly (number | null)[],
	fingers: readonly (string | null)[] | null,
): FrameSpec {
	const strings = frets.length;
	const barres = new Map<string, number[]>();
	let maxRelative = 0;

	for (let pos = 0; pos < strings; pos++) {
		const relative = frets[pos]!;
		if (relative !== null && relative > maxRelative) {
			maxRelative = relative;
		}
		const finger = fingers?.[pos] ?? null;
		if (finger !== null && relative !== null && relative > 0) {
			const key = `${finger}:${relative}`;
			const group = barres.get(key);
			if (group) {
				group.push(pos);
			} else {
				barres.set(key, [pos]);
			}
		}
	}

	const notes: FrameNoteSpec[] = [];
	for (let pos = 0; pos < strings; pos++) {
		const relative = frets[pos]!;
		if (relative === null) {
			continue;
		}
		const note: FrameNoteSpec = {
			string: strings - pos,
			// Fret 0 is always an open string regardless of base-fret.
			fret: relative === 0 ? 0 : baseFret - 1 + relative,
		};
		const finger = fingers?.[pos] ?? null;
		if (finger !== null && relative > 0) {
			note.fingering = finger;
			const group = barres.get(`${finger}:${relative}`);
			if (group && group.length > 1) {
				if (pos === group[0]) {
					note.barre = "start";
				} else if (pos === group.at(-1)) {
					note.barre = "stop";
				}
			}
		}
		notes.push(note);
	}

	return {
		strings,
		frets: Math.max(4, maxRelative),
		...(baseFret > 1 ? { firstFret: baseFret } : {}),
		notes,
	};
}

function tokenizeDefine(raw: string): string[] {
	const tokens: string[] = [];
	let index = 0;
	while (index < raw.length) {
		while (
			index < raw.length &&
			(raw.charCodeAt(index) === 0x20 || raw.charCodeAt(index) === 0x09)
		) {
			index += 1;
		}
		if (index >= raw.length) {
			break;
		}
		if (raw.charCodeAt(index) === 0x22) {
			const close = raw.indexOf('"', index + 1);
			if (close === -1) {
				tokens.push(raw.slice(index + 1));
				break;
			}
			tokens.push(raw.slice(index + 1, close));
			index = close + 1;
			continue;
		}
		const start = index;
		while (
			index < raw.length &&
			raw.charCodeAt(index) !== 0x20 &&
			raw.charCodeAt(index) !== 0x09
		) {
			index += 1;
		}
		tokens.push(raw.slice(start, index));
	}
	return tokens;
}

function isDefineKeyword(token: string): boolean {
	const lower = token.toLowerCase();
	return (
		lower === "base-fret" ||
		lower === "frets" ||
		lower === "fingers" ||
		lower === "copy" ||
		lower === "keys" ||
		lower === "format" ||
		lower === "diagram"
	);
}

function parseStrictPositiveInt(text: string): number | null {
	const value = parseStrictNonNegativeInt(text);
	return value !== null && value >= 1 ? value : null;
}

function parseStrictNonNegativeInt(text: string): number | null {
	if (text.length === 0 || text.length > 6) {
		return null;
	}
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x30 || code > 0x39) {
			return null;
		}
	}
	return Number(text);
}
