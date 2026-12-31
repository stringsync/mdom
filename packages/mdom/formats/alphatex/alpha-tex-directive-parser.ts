import type {
	AlphaTexBar,
	AlphaTexChordDef,
	AlphaTexClef,
	AlphaTexScore,
	AlphaTexStaff,
	AlphaTexStaffMode,
	AlphaTexTimeSignature,
	AlphaTexTrack,
	AlphaTexTuningPitch,
} from "./alpha-tex-ast";
import type {
	AlphaTexEffectParser,
	AlphaTexTokenCursor,
} from "./alpha-tex-effect-parser";
import type { AlphaTexToken } from "./alpha-tex-lexer";
import type { ResolvedAlphaTexLimits } from "./alpha-tex-options";
import type { AlphaTexPitchResolver } from "./alpha-tex-pitch-resolver";

/** Host state exposed by {@link AlphaTexSyntaxParser} to {@link AlphaTexDirectiveParser}. */
export interface AlphaTexDirectiveContext extends AlphaTexTokenCursor {
	readonly inHeader: boolean;
	readonly hasActiveBar: boolean;
	ensureTrack(score: AlphaTexScore): AlphaTexTrack;
	ensureStaff(score: AlphaTexScore): AlphaTexStaff;
	ensureBar(score: AlphaTexScore): AlphaTexBar;
	markBarContent(): void;
	openTrack(
		score: AlphaTexScore,
		name: string | null,
		shortName: string | null,
	): void;
	openStaff(score: AlphaTexScore, mode: AlphaTexStaffMode): void;
	openVoice(score: AlphaTexScore): void;
}

/** Parses `\tag` metadata, track, staff, voice, and bar directives while rejecting forbidden includes. */
export class AlphaTexDirectiveParser {
	constructor(
		private readonly pitchResolver: AlphaTexPitchResolver,
		private readonly effectParser: AlphaTexEffectParser,
		private readonly limits: ResolvedAlphaTexLimits,
	) {}

	/** Consume one `\tag` directive and apply it to `score` via `ctx`. */
	parseDirective(score: AlphaTexScore, ctx: AlphaTexDirectiveContext): void {
		const tag = ctx.next();
		const name = tag.value.toLowerCase();

		if (FORBIDDEN_INCLUDE_DIRECTIVES.has(name)) {
			throw new Error(
				`alphaTex: external include directive '\\${tag.value}' is forbidden at line ${tag.line}, column ${tag.column}`,
			);
		}

		switch (name) {
			case "title":
				score.title = this.readTextValue(ctx, tag);
				return;
			case "subtitle":
				score.subtitle = this.readTextValue(ctx, tag);
				return;
			case "artist":
				score.artist = this.readTextValue(ctx, tag);
				return;
			case "album":
				score.album = this.readTextValue(ctx, tag);
				return;
			case "words":
				score.words = this.readTextValue(ctx, tag);
				return;
			case "music":
				score.music = this.readTextValue(ctx, tag);
				return;
			case "copyright":
				score.copyright = this.readTextValue(ctx, tag);
				return;
			case "tab":
				score.tab = this.readTextValue(ctx, tag);
				return;
			case "tempo":
				this.parseTempo(score, ctx, tag);
				return;
			case "ts":
				this.parseTimeSignature(score, ctx, tag);
				return;
			case "ks":
				this.parseKeySignature(score, ctx, tag);
				return;
			case "clef":
				this.parseClef(score, ctx, tag);
				return;
			case "tuning":
				this.parseTuning(score, ctx, tag);
				return;
			case "capo":
				this.parseCapo(score, ctx, tag);
				return;
			case "instrument":
				this.parseInstrument(score, ctx, tag);
				return;
			case "track":
				this.parseTrack(score, ctx, tag);
				return;
			case "staff":
				this.parseStaff(score, ctx, tag);
				return;
			case "voice":
				ctx.openVoice(score);
				return;
			case "lyrics":
				this.parseLyrics(score, ctx, tag);
				return;
			case "chord":
				this.parseChordDef(score, ctx, tag);
				return;
			case "ro": {
				const bar = ctx.ensureBar(score);
				bar.repeatStart = true;
				ctx.markBarContent();
				return;
			}
			case "rc": {
				const bar = ctx.ensureBar(score);
				const count = this.readPositiveInt(ctx, tag, "repeat count");
				if (count > this.limits.maxMultiplier) {
					throw new Error(
						`alphaTex: repeat count ${count} exceeds maxMultiplier (${this.limits.maxMultiplier}) at line ${tag.line}, column ${tag.column}`,
					);
				}
				bar.repeatEndCount = count;
				ctx.markBarContent();
				return;
			}
			case "ae": {
				const bar = ctx.ensureBar(score);
				bar.alternateEndings = this.readEndingNumbers(ctx, tag);
				ctx.markBarContent();
				return;
			}
			case "section": {
				const bar = ctx.ensureBar(score);
				const marker = this.readTextValue(ctx, tag);
				// `\section "A" "Intro"` carries an optional second subtitle string.
				const extra = ctx.peek().kind === "string" ? ctx.next().value : null;
				bar.sectionMarker = extra ? `${marker} ${extra}` : marker;
				ctx.markBarContent();
				return;
			}
			case "ac": {
				const bar = ctx.ensureBar(score);
				bar.anacrusis = true;
				ctx.markBarContent();
				return;
			}
			case "doublebar": {
				const bar = ctx.ensureBar(score);
				bar.doubleBar = true;
				ctx.markBarContent();
				return;
			}
			default:
				ctx.reportUnsupported(`directive "\\${tag.value}"`, tag);
				this.skipUnsupportedDirectiveArgs(ctx);
		}
	}

	private parseTempo(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const bpm = this.readPositiveNumber(ctx, tag, "tempo");
		if (bpm > 1000) {
			throw new Error(
				`alphaTex: tempo ${bpm} out of range at line ${tag.line}, column ${tag.column}`,
			);
		}
		const label = ctx.peek().kind === "string" ? ctx.next().value : null;
		const tempo = { bpm, label };
		if (ctx.inHeader && !ctx.hasActiveBar) {
			score.tempo = tempo;
			return;
		}
		const bar = ctx.ensureBar(score);
		bar.tempo = tempo;
		ctx.markBarContent();
	}

	private parseTimeSignature(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const ts = this.readTimeSignature(ctx, tag);
		if (ctx.inHeader && !ctx.hasActiveBar) {
			score.timeSignature = ts;
			return;
		}
		const bar = ctx.ensureBar(score);
		bar.timeSignature = ts;
		ctx.markBarContent();
	}

	private readTimeSignature(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): AlphaTexTimeSignature {
		const first = ctx.peek();
		if (first.kind === "word") {
			const lowered = first.value.toLowerCase();
			if (lowered === "common") {
				ctx.next();
				return { beats: 4, beatType: 4, symbol: "common" };
			}
			if (lowered === "cut") {
				ctx.next();
				return { beats: 2, beatType: 2, symbol: "cut" };
			}
			if (/^\d+\/\d+$/.test(first.value)) {
				ctx.next();
				const [numStr, denStr] = first.value.split("/");
				return validateTimeSignature(Number(numStr), Number(denStr), first);
			}
		}
		let parenthesized = false;
		if (ctx.peek().kind === "lparen") {
			ctx.next();
			parenthesized = true;
		}
		const beats = this.readPositiveInt(ctx, tag, "time signature numerator");
		const beatType = this.readPositiveInt(
			ctx,
			tag,
			"time signature denominator",
		);
		if (parenthesized) {
			if (ctx.peek().kind !== "rparen") {
				throw new Error(
					`alphaTex: expected ')' closing \\ts at line ${tag.line}, column ${tag.column}`,
				);
			}
			ctx.next();
		}
		return validateTimeSignature(beats, beatType, tag);
	}

	private parseKeySignature(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const raw = this.readTextValue(ctx, tag);
		const ks = this.pitchResolver.parseKeySignature(raw);
		if (!ks) {
			throw new Error(
				`alphaTex: invalid key signature '${raw}' at line ${tag.line}, column ${tag.column}`,
			);
		}
		if (ctx.inHeader && !ctx.hasActiveBar) {
			score.keySignature = ks;
			return;
		}
		const bar = ctx.ensureBar(score);
		bar.keySignature = ks;
		ctx.markBarContent();
	}

	private parseClef(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const raw = this.readTextValue(ctx, tag);
		const key = raw.toLowerCase();
		const clef = Object.hasOwn(CLEF_MAP, key) ? CLEF_MAP[key] : undefined;
		if (!clef) {
			throw new Error(
				`alphaTex: invalid clef '${raw}' at line ${tag.line}, column ${tag.column}`,
			);
		}
		const copy: AlphaTexClef = { ...clef };
		const staff = ctx.ensureStaff(score);
		if (!ctx.hasActiveBar && staff.voices[0]!.bars.length === 0) {
			staff.clef = copy;
			return;
		}
		const bar = ctx.ensureBar(score);
		bar.clef = copy;
		ctx.markBarContent();
	}

	private parseTuning(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const staff = ctx.ensureStaff(score);
		if (ctx.peek().kind === "word") {
			const lowered = ctx.peek().value.toLowerCase();
			if (lowered === "piano" || lowered === "none") {
				ctx.next();
				staff.tuning = null;
				staff.hasExplicitTuning = true;
				return;
			}
		}

		const pitches: AlphaTexTuningPitch[] = [];
		const parenthesized = ctx.peek().kind === "lparen";
		if (parenthesized) {
			ctx.next();
		}

		while (ctx.peek().kind === "word") {
			// Do not consume a pitched note followed immediately by `.duration` when unparenthesized.
			if (
				!parenthesized &&
				ctx.peek(1).kind === "dot" &&
				ctx.peek(1).adjacent
			) {
				break;
			}
			const parsed = this.pitchResolver.parseTuningPitch(ctx.peek().value);
			if (!parsed) {
				if (parenthesized) {
					const bad = ctx.peek();
					throw new Error(
						`alphaTex: invalid tuning pitch '${bad.value}' at line ${bad.line}, column ${bad.column}`,
					);
				}
				break;
			}
			ctx.next();
			pitches.push(parsed);
			if (pitches.length > 12) {
				throw new Error(
					`alphaTex: tuning exceeds maximum of 12 strings at line ${tag.line}, column ${tag.column}`,
				);
			}
		}

		if (parenthesized) {
			if (ctx.peek().kind !== "rparen") {
				throw new Error(
					`alphaTex: expected ')' closing \\tuning at line ${tag.line}, column ${tag.column}`,
				);
			}
			ctx.next();
		}
		if (pitches.length === 0) {
			throw new Error(
				`alphaTex: \\tuning requires at least one string pitch (or 'piano'/'none') at line ${tag.line}, column ${tag.column}`,
			);
		}
		staff.tuning = pitches;
		staff.hasExplicitTuning = true;
	}

	private parseCapo(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const token = ctx.next();
		if (token.kind !== "word" || !/^\d+$/.test(token.value)) {
			throw new Error(
				`alphaTex: \\capo requires a non-negative integer at line ${tag.line}, column ${tag.column}`,
			);
		}
		const capo = Number(token.value);
		if (capo > 24) {
			throw new Error(
				`alphaTex: \\capo ${capo} out of range 0..24 at line ${tag.line}, column ${tag.column}`,
			);
		}
		const staff = ctx.ensureStaff(score);
		staff.capo = capo;
	}

	private parseInstrument(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const value = this.readTextValue(ctx, tag);
		const program = this.effectParser.resolveInstrumentProgram(value);
		if (program === null) {
			ctx.reportUnsupported(`instrument "${value}"`, tag);
			return;
		}
		const track = ctx.ensureTrack(score);
		track.instrumentProgram = program;
	}

	private parseTrack(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const name =
			ctx.peek().kind === "string" || ctx.peek().kind === "word"
				? ctx.next().value
				: null;
		const shortName = ctx.peek().kind === "string" ? ctx.next().value : null;
		ctx.openTrack(score, name, shortName);

		// Track display blocks such as `{ color "#ff0000" }` carry layout only and are skipped.
		if (ctx.peek().kind === "lbrace") {
			this.skipBraceBlock(ctx, tag, "\\track");
		}
	}

	private parseStaff(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		let mode: AlphaTexStaffMode = "auto";
		if (ctx.peek().kind === "lbrace") {
			mode = this.readStaffMode(ctx, tag);
		}
		ctx.openStaff(score, mode);
	}

	private readStaffMode(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): AlphaTexStaffMode {
		ctx.next();
		let hasScore = false;
		let hasTabs = false;
		while (ctx.peek().kind !== "rbrace") {
			const token = ctx.peek();
			if (token.kind === "eof") {
				throw new Error(
					`alphaTex: unterminated '{' in \\staff at line ${tag.line}, column ${tag.column}`,
				);
			}
			ctx.next();
			const lowered = token.value.toLowerCase();
			if (lowered === "score") {
				hasScore = true;
			} else if (lowered === "tabs" || lowered === "tab") {
				hasTabs = true;
			} else if (lowered === "slash" || lowered === "numbered") {
				ctx.reportUnsupported(`staff mode "${token.value}"`, token);
			} else {
				ctx.reportUnsupported(`staff option "${token.value}"`, token);
			}
		}
		ctx.next();
		if (hasScore && hasTabs) {
			return "score-tabs";
		}
		if (hasScore) {
			return "score";
		}
		if (hasTabs) {
			return "tabs";
		}
		return "auto";
	}

	private parseLyrics(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const staff = ctx.ensureStaff(score);
		let startBar = 0;
		if (ctx.peek().kind === "word" && /^\d+$/.test(ctx.peek().value)) {
			startBar = Number(ctx.next().value);
		}
		const text = this.readTextValue(ctx, tag);
		const syllables = this.effectParser.parseLyricsText(text);
		staff.lyrics.push({ startBar, syllables });
	}

	private parseChordDef(
		score: AlphaTexScore,
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): void {
		const track = ctx.ensureTrack(score);
		const name = this.readTextValue(ctx, tag);
		const frets: Array<number | null> = [];
		while (ctx.peek().kind === "word") {
			const val = ctx.peek().value.toLowerCase();
			if (val === "x") {
				ctx.next();
				frets.push(null);
			} else if (/^\d+$/.test(val)) {
				ctx.next();
				frets.push(Number(val));
			} else {
				break;
			}
			if (frets.length > 12) {
				break;
			}
		}
		if (frets.length > 0) {
			const def: AlphaTexChordDef = { name, frets };
			track.chords.set(name, def);
		}
	}

	private readEndingNumbers(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): number[] {
		const numbers: number[] = [];
		if (ctx.peek().kind === "lparen") {
			ctx.next();
			while (ctx.peek().kind !== "rparen") {
				if (ctx.peek().kind === "eof") {
					throw new Error(
						`alphaTex: unterminated '(' in \\ae at line ${tag.line}, column ${tag.column}`,
					);
				}
				numbers.push(this.readPositiveInt(ctx, tag, "alternate ending"));
			}
			ctx.next();
		} else {
			numbers.push(this.readPositiveInt(ctx, tag, "alternate ending"));
		}
		if (numbers.length === 0) {
			throw new Error(
				`alphaTex: \\ae requires at least one ending number at line ${tag.line}, column ${tag.column}`,
			);
		}
		return numbers;
	}

	private skipBraceBlock(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
		contextName: string,
	): void {
		ctx.next();
		let depth = 1;
		while (depth > 0) {
			const token = ctx.peek();
			if (token.kind === "eof") {
				throw new Error(
					`alphaTex: unterminated '{' in ${contextName} at line ${tag.line}, column ${tag.column}`,
				);
			}
			ctx.next();
			if (token.kind === "lbrace") {
				depth++;
			} else if (token.kind === "rbrace") {
				depth--;
			}
		}
	}

	private skipUnsupportedDirectiveArgs(ctx: AlphaTexDirectiveContext): void {
		while (
			ctx.peek().kind === "string" ||
			ctx.peek().kind === "lparen" ||
			ctx.peek().kind === "lbrace"
		) {
			const token = ctx.peek();
			if (token.kind === "string") {
				ctx.next();
			} else if (token.kind === "lparen" || token.kind === "lbrace") {
				const openKind = token.kind;
				const closeKind = openKind === "lparen" ? "rparen" : "rbrace";
				let depth = 0;
				do {
					const cur = ctx.next();
					if (cur.kind === openKind) {
						depth++;
					} else if (cur.kind === closeKind) {
						depth--;
					} else if (cur.kind === "eof") {
						break;
					}
				} while (depth > 0);
			}
		}
	}

	private readTextValue(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
	): string {
		const next = ctx.peek();
		if (next.kind === "string" || next.kind === "word") {
			return ctx.next().value;
		}
		throw new Error(
			`alphaTex: directive '\\${tag.value}' requires a value at line ${tag.line}, column ${tag.column}`,
		);
	}

	private readPositiveInt(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
		label: string,
	): number {
		const token = ctx.next();
		if (token.kind !== "word" || !/^\d+$/.test(token.value)) {
			throw new Error(
				`alphaTex: expected positive integer for ${label} at line ${tag.line}, column ${tag.column}`,
			);
		}
		const value = Number(token.value);
		if (!Number.isInteger(value) || value < 1) {
			throw new Error(
				`alphaTex: ${label} must be positive at line ${tag.line}, column ${tag.column}`,
			);
		}
		return value;
	}

	private readPositiveNumber(
		ctx: AlphaTexDirectiveContext,
		tag: AlphaTexToken,
		label: string,
	): number {
		const token = ctx.next();
		if (token.kind !== "word" || !/^\d+(\.\d+)?$/.test(token.value)) {
			throw new Error(
				`alphaTex: expected positive number for ${label} at line ${tag.line}, column ${tag.column}`,
			);
		}
		const value = Number(token.value);
		if (!Number.isFinite(value) || value <= 0) {
			throw new Error(
				`alphaTex: ${label} must be positive at line ${tag.line}, column ${tag.column}`,
			);
		}
		return value;
	}
}

/** Directives that attempt to load external files or URLs are always rejected regardless of `unsupported` mode. */
const FORBIDDEN_INCLUDE_DIRECTIVES = new Set([
	"include",
	"import",
	"require",
	"load",
	"fetch",
	"use",
	"extern",
	"external",
	"file",
	"url",
	"source",
	"embed",
	"link",
]);

const CLEF_MAP: Readonly<Record<string, AlphaTexClef>> = {
	g2: { sign: "G", line: 2, octaveChange: null },
	treble: { sign: "G", line: 2, octaveChange: null },
	f4: { sign: "F", line: 4, octaveChange: null },
	bass: { sign: "F", line: 4, octaveChange: null },
	c3: { sign: "C", line: 3, octaveChange: null },
	alto: { sign: "C", line: 3, octaveChange: null },
	c4: { sign: "C", line: 4, octaveChange: null },
	tenor: { sign: "C", line: 4, octaveChange: null },
	n: { sign: "percussion", line: 2, octaveChange: null },
	neutral: { sign: "percussion", line: 2, octaveChange: null },
	percussion: { sign: "percussion", line: 2, octaveChange: null },
	tab: { sign: "TAB", line: 5, octaveChange: null },
};

function validateTimeSignature(
	beats: number,
	beatType: number,
	token: AlphaTexToken,
): AlphaTexTimeSignature {
	if (beats < 1 || beats > 64) {
		throw new Error(
			`alphaTex: time signature numerator ${beats} out of range 1..64 at line ${token.line}, column ${token.column}`,
		);
	}
	if (beatType < 1 || beatType > 64 || (beatType & (beatType - 1)) !== 0) {
		throw new Error(
			`alphaTex: time signature denominator ${beatType} must be a power of 2 in 1..64 at line ${token.line}, column ${token.column}`,
		);
	}
	return { beats, beatType, symbol: null };
}
