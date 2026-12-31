import type { FermataShape } from "../../note";
import type {
	AlphaTexBeatEffects,
	AlphaTexLyricSyllable,
	AlphaTexNoteEffects,
	AlphaTexTupletRatio,
} from "./alpha-tex-ast";
import type { AlphaTexToken } from "./alpha-tex-lexer";

/** Callback for reading tokens from the parser stream. */
export interface AlphaTexTokenCursor {
	peek(offset?: number): AlphaTexToken;
	next(): AlphaTexToken;
	reportUnsupported(feature: string, token: AlphaTexToken): void;
}

/** Parses alphaTex `{ ... }` beat/note effect blocks, lyric lines, and GM instrument names. */
export class AlphaTexEffectParser {
	/** Create a fresh empty beat-effects record. */
	emptyBeatEffects(): AlphaTexBeatEffects {
		return {
			dots: 0,
			tuplet: null,
			dynamics: null,
			chordName: null,
			text: null,
			lyric: null,
			palmMute: false,
			letRing: false,
			vibrato: false,
			staccato: false,
			accent: false,
			heavyAccent: false,
			tenuto: false,
			fermata: null,
			arpeggiate: null,
			tremoloMarks: null,
			stem: null,
			tempo: null,
		};
	}

	/** Create a fresh empty note-effects record. */
	emptyNoteEffects(): AlphaTexNoteEffects {
		return {
			hammerOn: false,
			pullOff: false,
			bend: null,
			slide: null,
			harmonic: null,
			vibrato: false,
			palmMute: false,
			letRing: false,
			dead: false,
			ghost: false,
			tap: false,
			tie: false,
			slurId: null,
			staccato: false,
			accent: false,
			heavyAccent: false,
			tenuto: false,
		};
	}

	/** Clone a beat-effects record so multiplier repeats do not alias mutable objects. */
	cloneBeatEffects(effects: AlphaTexBeatEffects): AlphaTexBeatEffects {
		return {
			...effects,
			tuplet: effects.tuplet ? { ...effects.tuplet } : null,
			tempo: effects.tempo ? { ...effects.tempo } : null,
		};
	}

	/** Clone a note-effects record so multiplier repeats do not alias mutable objects. */
	cloneNoteEffects(effects: AlphaTexNoteEffects): AlphaTexNoteEffects {
		return {
			...effects,
			bend: effects.bend ? { points: [...effects.bend.points] } : null,
		};
	}

	/**
	 * Parse a `{ ... }` effect block from `cursor`, writing note and/or beat effects.
	 * Pass `noteEffects = null` for beat-only blocks (such as after a chord or rest).
	 */
	parseEffectBlock(
		cursor: AlphaTexTokenCursor,
		beatEffects: AlphaTexBeatEffects | null,
		noteEffects: AlphaTexNoteEffects | null,
	): void {
		const open = cursor.next();
		if (open.kind !== "lbrace") {
			throw new Error(
				`alphaTex: expected '{' at line ${open.line}, column ${open.column}`,
			);
		}
		while (cursor.peek().kind !== "rbrace") {
			const token = cursor.peek();
			if (token.kind === "eof") {
				throw new Error(
					`alphaTex: unterminated '{' opened at line ${open.line}, column ${open.column}`,
				);
			}
			if (token.kind !== "word") {
				throw new Error(
					`alphaTex: expected effect name inside '{ ... }', got '${token.value}' at line ${token.line}, column ${token.column}`,
				);
			}
			cursor.next();
			const name = token.value.toLowerCase();
			this.applyEffect(name, token, cursor, beatEffects, noteEffects);
		}
		cursor.next();
	}

	/** Resolve a General MIDI instrument name or 0-127 program number, or null when unknown. */
	resolveInstrumentProgram(value: string): number | null {
		if (/^\d+$/.test(value)) {
			const program = Number(value);
			return program >= 0 && program <= 127 ? program : null;
		}
		const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");
		return Object.hasOwn(GM_INSTRUMENTS, normalized)
			? (GM_INSTRUMENTS[normalized] ?? null)
			: null;
	}

	/** Split an alphaTex `\lyrics` string into individual beat syllables (`-` splits, `+` joins). */
	parseLyricsText(text: string): AlphaTexLyricSyllable[] {
		const rawTokens = splitLyricTokens(text);
		const syllables: AlphaTexLyricSyllable[] = [];
		for (const raw of rawTokens) {
			if (raw.quoted) {
				syllables.push({ text: raw.value, syllabic: "single" });
				continue;
			}
			const parts = raw.value.split("-");
			if (parts.length === 1) {
				syllables.push({
					text: parts[0]!.replaceAll("+", " "),
					syllabic: "single",
				});
				continue;
			}
			for (let index = 0; index < parts.length; index++) {
				const part = parts[index]!.replaceAll("+", " ");
				if (part.length === 0) {
					continue;
				}
				const syllabic =
					index === 0 ? "begin" : index === parts.length - 1 ? "end" : "middle";
				syllables.push({ text: part, syllabic });
			}
		}
		return syllables;
	}

	private applyEffect(
		name: string,
		token: AlphaTexToken,
		cursor: AlphaTexTokenCursor,
		beat: AlphaTexBeatEffects | null,
		note: AlphaTexNoteEffects | null,
	): void {
		if (note) {
			if (name === "h") {
				note.hammerOn = true;
				return;
			}
			if (name === "p") {
				note.pullOff = true;
				return;
			}
			if (name === "b" || name === "be") {
				note.bend = { points: this.readNumberList(cursor, token, "bend") };
				return;
			}
			if (name === "sl") {
				note.slide = "legato";
				return;
			}
			if (name === "ss") {
				note.slide = "shift";
				return;
			}
			if (name === "sib") {
				note.slide = "into-below";
				return;
			}
			if (name === "sia") {
				note.slide = "into-above";
				return;
			}
			if (name === "sou") {
				note.slide = "out-up";
				return;
			}
			if (name === "sod") {
				note.slide = "out-down";
				return;
			}
			if (name === "nh") {
				note.harmonic = "natural";
				return;
			}
			if (name === "ah") {
				note.harmonic = "artificial";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "ph") {
				note.harmonic = "pinch";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "th") {
				note.harmonic = "tap";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "sh") {
				note.harmonic = "semi";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "x" || name === "dead") {
				note.dead = true;
				return;
			}
			if (name === "g" || name === "ghost") {
				note.ghost = true;
				return;
			}
			if (name === "t" || name === "tap") {
				note.tap = true;
				return;
			}
			if (name === "tie") {
				note.tie = true;
				return;
			}
			if (name === "slur") {
				note.slurId = this.readStringOrWord(cursor, token, "slur");
				return;
			}
		}

		if (name === "v" || name === "vw" || name === "vibrato") {
			if (note) {
				note.vibrato = true;
			} else if (beat) {
				beat.vibrato = true;
			}
			return;
		}
		if (name === "pm" || name === "palmmute") {
			if (note) {
				note.palmMute = true;
			} else if (beat) {
				beat.palmMute = true;
			}
			return;
		}
		if (name === "lr" || name === "letring") {
			if (note) {
				note.letRing = true;
			} else if (beat) {
				beat.letRing = true;
			}
			return;
		}
		if (name === "st" || name === "staccato") {
			if (note) {
				note.staccato = true;
			} else if (beat) {
				beat.staccato = true;
			}
			return;
		}
		if (name === "ac" || name === "accent") {
			if (note) {
				note.accent = true;
			} else if (beat) {
				beat.accent = true;
			}
			return;
		}
		if (name === "hac" || name === "heavyaccent") {
			if (note) {
				note.heavyAccent = true;
			} else if (beat) {
				beat.heavyAccent = true;
			}
			return;
		}
		if (name === "ten" || name === "tenuto") {
			if (note) {
				note.tenuto = true;
			} else if (beat) {
				beat.tenuto = true;
			}
			return;
		}

		if (beat) {
			if (name === "d") {
				beat.dots = Math.max(beat.dots, 1);
				return;
			}
			if (name === "dd") {
				beat.dots = 2;
				return;
			}
			if (name === "tu") {
				beat.tuplet = this.readTupletRatio(cursor, token);
				return;
			}
			if (name === "dy") {
				const mark = this.readStringOrWord(cursor, token, "dy").toLowerCase();
				if (!VALID_DYNAMICS.has(mark)) {
					cursor.reportUnsupported(`dynamic "${mark}"`, token);
					return;
				}
				beat.dynamics = mark;
				return;
			}
			if (name === "ch") {
				beat.chordName = this.readStringOrWord(cursor, token, "ch");
				return;
			}
			if (name === "txt") {
				beat.text = this.readStringOrWord(cursor, token, "txt");
				return;
			}
			if (name === "lyrics") {
				beat.lyric = this.readStringOrWord(cursor, token, "lyrics");
				return;
			}
			if (name === "fermata") {
				beat.fermata = this.readFermataShape(cursor);
				return;
			}
			if (name === "ad" || name === "bd") {
				beat.arpeggiate = "down";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "au" || name === "bu") {
				beat.arpeggiate = "up";
				this.consumeOptionalInteger(cursor);
				return;
			}
			if (name === "tp") {
				beat.tremoloMarks = this.readTremoloMarks(cursor, token);
				return;
			}
			if (name === "su") {
				beat.stem = "up";
				return;
			}
			if (name === "sd") {
				beat.stem = "down";
				return;
			}
			if (name === "tempo") {
				const bpm = this.readPositiveNumber(cursor, token, "tempo");
				const label =
					cursor.peek().kind === "string" ? cursor.next().value : null;
				beat.tempo = { bpm, label };
				return;
			}
		}

		cursor.reportUnsupported(`effect "${token.value}"`, token);
		this.skipUnknownEffectArgs(cursor);
	}

	private readNumberList(
		cursor: AlphaTexTokenCursor,
		origin: AlphaTexToken,
		name: string,
	): number[] {
		const values: number[] = [];
		if (cursor.peek().kind === "lparen") {
			cursor.next();
			while (cursor.peek().kind !== "rparen") {
				const next = cursor.peek();
				if (next.kind === "eof") {
					throw new Error(
						`alphaTex: unterminated '(' in ${name} at line ${origin.line}, column ${origin.column}`,
					);
				}
				values.push(parseNumberToken(cursor.next(), name));
			}
			cursor.next();
		} else {
			values.push(parseNumberToken(cursor.next(), name));
		}
		if (values.length === 0) {
			throw new Error(
				`alphaTex: ${name} requires at least one value at line ${origin.line}, column ${origin.column}`,
			);
		}
		return values;
	}

	private readTupletRatio(
		cursor: AlphaTexTokenCursor,
		origin: AlphaTexToken,
	): AlphaTexTupletRatio {
		let actual: number;
		let normal: number | null = null;
		if (cursor.peek().kind === "lparen") {
			cursor.next();
			actual = readPositiveInt(cursor.next(), "tuplet actual");
			if (cursor.peek().kind !== "rparen") {
				normal = readPositiveInt(cursor.next(), "tuplet normal");
			}
			if (cursor.peek().kind !== "rparen") {
				throw new Error(
					`alphaTex: expected ')' closing tuplet at line ${origin.line}, column ${origin.column}`,
				);
			}
			cursor.next();
		} else {
			actual = readPositiveInt(cursor.next(), "tuplet actual");
			if (cursor.peek().kind === "word" && /^\d+$/.test(cursor.peek().value)) {
				normal = readPositiveInt(cursor.next(), "tuplet normal");
			}
		}
		if (actual < 2 || actual > 64) {
			throw new Error(
				`alphaTex: tuplet actual count ${actual} out of range 2..64 at line ${origin.line}, column ${origin.column}`,
			);
		}
		const resolvedNormal = normal ?? defaultTupletNormal(actual);
		if (resolvedNormal < 1 || resolvedNormal > 64) {
			throw new Error(
				`alphaTex: tuplet normal count ${resolvedNormal} out of range 1..64 at line ${origin.line}, column ${origin.column}`,
			);
		}
		return { actualNotes: actual, normalNotes: resolvedNormal };
	}

	private readFermataShape(cursor: AlphaTexTokenCursor): FermataShape {
		const next = cursor.peek();
		if (next.kind === "word") {
			const lowered = next.value.toLowerCase();
			if (lowered === "short") {
				cursor.next();
				return "angled";
			}
			if (lowered === "long") {
				cursor.next();
				return "square";
			}
			if (lowered === "medium") {
				cursor.next();
				return "normal";
			}
		}
		return "normal";
	}

	private readTremoloMarks(
		cursor: AlphaTexTokenCursor,
		origin: AlphaTexToken,
	): number {
		const next = cursor.peek();
		if (next.kind !== "word" || !/^\d+$/.test(next.value)) {
			throw new Error(
				`alphaTex: tremolo 'tp' requires duration 8, 16, or 32 at line ${origin.line}, column ${origin.column}`,
			);
		}
		cursor.next();
		const value = Number(next.value);
		if (value === 8) {
			return 1;
		}
		if (value === 16) {
			return 2;
		}
		if (value === 32) {
			return 3;
		}
		throw new Error(
			`alphaTex: unsupported tremolo duration ${value} at line ${next.line}, column ${next.column}`,
		);
	}

	private readStringOrWord(
		cursor: AlphaTexTokenCursor,
		origin: AlphaTexToken,
		name: string,
	): string {
		const next = cursor.peek();
		if (next.kind === "string" || next.kind === "word") {
			return cursor.next().value;
		}
		throw new Error(
			`alphaTex: effect '${name}' requires a value at line ${origin.line}, column ${origin.column}`,
		);
	}

	private readPositiveNumber(
		cursor: AlphaTexTokenCursor,
		origin: AlphaTexToken,
		name: string,
	): number {
		const num = parseNumberToken(cursor.next(), name);
		if (num <= 0) {
			throw new Error(
				`alphaTex: ${name} must be positive at line ${origin.line}, column ${origin.column}`,
			);
		}
		return num;
	}

	private consumeOptionalInteger(cursor: AlphaTexTokenCursor): void {
		const next = cursor.peek();
		if (next.kind === "word" && /^-?\d+$/.test(next.value)) {
			cursor.next();
		}
	}

	private skipUnknownEffectArgs(cursor: AlphaTexTokenCursor): void {
		if (cursor.peek().kind === "lparen") {
			let depth = 0;
			do {
				const token = cursor.next();
				if (token.kind === "lparen") {
					depth++;
				} else if (token.kind === "rparen") {
					depth--;
				} else if (token.kind === "eof") {
					break;
				}
			} while (depth > 0);
			return;
		}
		while (
			cursor.peek().kind === "string" ||
			(cursor.peek().kind === "word" &&
				/^-?\d+(\.\d+)?$/.test(cursor.peek().value))
		) {
			cursor.next();
		}
	}
}

const VALID_DYNAMICS = new Set([
	"pppppp",
	"ppppp",
	"pppp",
	"ppp",
	"pp",
	"p",
	"mp",
	"mf",
	"f",
	"ff",
	"fff",
	"ffff",
	"fffff",
	"ffffff",
	"fp",
	"pf",
	"sf",
	"sfp",
	"sfpp",
	"sfz",
	"sffz",
	"sfzp",
	"fz",
	"rf",
	"rfz",
	"n",
]);

const GM_INSTRUMENTS: Readonly<Record<string, number>> = {
	acousticgrandpiano: 0,
	piano: 0,
	brightacousticpiano: 1,
	electricgrandpiano: 2,
	electricpiano1: 4,
	electricpiano2: 5,
	harpsichord: 6,
	acousticguitarnylon: 24,
	nylonguitar: 24,
	acousticguitarsteel: 25,
	acousticguitar: 25,
	steelguitar: 25,
	guitar: 25,
	electricguitarjazz: 26,
	jazzguitar: 26,
	electricguitarclean: 27,
	cleanguitar: 27,
	electricguitar: 27,
	electricguitarmuted: 28,
	overdrivenguitar: 29,
	distortionguitar: 30,
	guitarharmonics: 31,
	acousticbass: 32,
	electricbassfinger: 33,
	bass: 33,
	electricbasspick: 34,
	fretlessbass: 35,
	slapbass1: 36,
	slapbass2: 37,
	synthbass1: 38,
	synthbass2: 39,
	violin: 40,
	viola: 41,
	cello: 42,
	contrabass: 43,
	stringensemble1: 48,
	strings: 48,
	trumpet: 56,
	trombone: 57,
	tuba: 58,
	frenchhorn: 60,
	altosax: 65,
	tenorsax: 66,
	flute: 73,
	clarinet: 71,
	oboe: 68,
	bassoon: 70,
};

function parseNumberToken(token: AlphaTexToken, name: string): number {
	if (token.kind !== "word" || !/^-?\d+(\.\d+)?$/.test(token.value)) {
		throw new Error(
			`alphaTex: expected number for ${name}, got '${token.value}' at line ${token.line}, column ${token.column}`,
		);
	}
	const value = Number(token.value);
	if (!Number.isFinite(value)) {
		throw new Error(
			`alphaTex: non-finite number for ${name} at line ${token.line}, column ${token.column}`,
		);
	}
	return value;
}

function readPositiveInt(token: AlphaTexToken, name: string): number {
	if (token.kind !== "word" || !/^\d+$/.test(token.value)) {
		throw new Error(
			`alphaTex: expected positive integer for ${name}, got '${token.value}' at line ${token.line}, column ${token.column}`,
		);
	}
	const value = Number(token.value);
	if (!Number.isInteger(value) || value < 1) {
		throw new Error(
			`alphaTex: ${name} must be a positive integer at line ${token.line}, column ${token.column}`,
		);
	}
	return value;
}

function defaultTupletNormal(actual: number): number {
	if (actual === 2) {
		return 3;
	}
	let power = 1;
	while (power * 2 < actual) {
		power *= 2;
	}
	return power;
}

function splitLyricTokens(
	text: string,
): Array<{ value: string; quoted: boolean }> {
	const result: Array<{ value: string; quoted: boolean }> = [];
	let index = 0;
	while (index < text.length) {
		while (index < text.length && isSpace(text.charCodeAt(index))) {
			index++;
		}
		if (index >= text.length) {
			break;
		}
		if (text.charCodeAt(index) === 34) {
			index++;
			const start = index;
			while (index < text.length && text.charCodeAt(index) !== 34) {
				index++;
			}
			result.push({ value: text.slice(start, index), quoted: true });
			if (index < text.length) {
				index++;
			}
			continue;
		}
		const start = index;
		while (index < text.length && !isSpace(text.charCodeAt(index))) {
			index++;
		}
		result.push({ value: text.slice(start, index), quoted: false });
	}
	return result;
}

function isSpace(code: number): boolean {
	return code === 32 || code === 9 || code === 10 || code === 13;
}
