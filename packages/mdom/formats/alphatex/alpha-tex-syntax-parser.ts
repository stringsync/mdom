import type { NoteType } from "../../note";
import type {
	AlphaTexBar,
	AlphaTexBeat,
	AlphaTexBeatEffects,
	AlphaTexNote,
	AlphaTexScore,
	AlphaTexStaff,
	AlphaTexStaffMode,
	AlphaTexTrack,
	AlphaTexVoice,
} from "./alpha-tex-ast";
import {
	type AlphaTexDirectiveContext,
	AlphaTexDirectiveParser,
} from "./alpha-tex-directive-parser";
import { AlphaTexEffectParser } from "./alpha-tex-effect-parser";
import type { AlphaTexToken } from "./alpha-tex-lexer";
import type {
	AlphaTexOptions,
	ResolvedAlphaTexLimits,
} from "./alpha-tex-options";
import { AlphaTexPitchResolver } from "./alpha-tex-pitch-resolver";

/** Parses tokenized alphaTex input into an {@link AlphaTexScore} AST with DoS and include guards. */
export class AlphaTexSyntaxParser implements AlphaTexDirectiveContext {
	private readonly pitchResolver = new AlphaTexPitchResolver();
	private readonly effectParser = new AlphaTexEffectParser();
	private readonly directiveParser: AlphaTexDirectiveParser;
	private position = 0;
	private totalMeasures = 0;
	private totalNotes = 0;
	private activeDuration: NoteType = "quarter";
	private stickyDurationEffects: AlphaTexBeatEffects | null = null;
	private activeTrack: AlphaTexTrack | null = null;
	private activeStaff: AlphaTexStaff | null = null;
	private activeVoice: AlphaTexVoice | null = null;
	private activeBar: AlphaTexBar | null = null;
	private barHasContent = false;
	private _inHeader = true;

	constructor(
		private readonly tokens: readonly AlphaTexToken[],
		private readonly limits: ResolvedAlphaTexLimits,
		private readonly opts: AlphaTexOptions = {},
	) {
		this.directiveParser = new AlphaTexDirectiveParser(
			this.pitchResolver,
			this.effectParser,
			this.limits,
		);
	}

	/** Whether the parser is still before the header separator `.` and before any bar content. */
	get inHeader(): boolean {
		return this._inHeader;
	}

	/** Whether a bar is currently open in the active voice. */
	get hasActiveBar(): boolean {
		return this.activeBar !== null;
	}

	/** Parse the full token stream into an {@link AlphaTexScore}. */
	parse(): AlphaTexScore {
		const score: AlphaTexScore = {
			title: null,
			subtitle: null,
			artist: null,
			album: null,
			words: null,
			music: null,
			copyright: null,
			tab: null,
			tempo: null,
			timeSignature: null,
			keySignature: null,
			tracks: [],
		};

		while (this.peek().kind !== "eof") {
			const token = this.peek();

			// Standalone `.` separates score metadata from score content.
			if (token.kind === "dot") {
				this.next();
				this._inHeader = false;
				continue;
			}

			if (token.kind === "tag") {
				this.directiveParser.parseDirective(score, this);
				continue;
			}

			this._inHeader = false;

			if (token.kind === "pipe") {
				this.next();
				this.finishBar(score);
				continue;
			}

			if (token.kind === "colon") {
				this.parseDurationChange();
				continue;
			}

			this.parseBeat(score);
		}

		this.finalizeCurrentBar(score);
		if (score.tracks.length === 0) {
			const track = this.createTrack(score, null, null);
			const staff = this.createStaff(track, "auto");
			const voice = this.createVoice(staff);
			voice.bars.push(this.createBar());
		}

		return score;
	}

	/** Look ahead in the token stream without consuming. */
	peek(offset = 0): AlphaTexToken {
		const index = this.position + offset;
		return this.tokens[index] ?? this.tokens.at(-1)!;
	}

	/** Consume and return the current token. */
	next(): AlphaTexToken {
		const token = this.peek();
		if (this.position < this.tokens.length - 1) {
			this.position++;
		}
		return token;
	}

	/** Report an unsupported feature according to `opts.unsupported` (`"error"` or `"omit"`). */
	reportUnsupported(feature: string, token: AlphaTexToken): void {
		const detail = `Unsupported alphaTex ${feature} at line ${token.line}, column ${token.column}`;
		if (this.opts.unsupported === "omit") {
			this.opts.events?.dispatch("unsupported", detail);
			return;
		}
		throw new Error(detail);
	}

	/** Return the active track, creating an implicit one when none is open yet. */
	ensureTrack(score: AlphaTexScore): AlphaTexTrack {
		if (!this.activeTrack) {
			this.activeTrack = this.createTrack(score, null, null);
		}
		return this.activeTrack;
	}

	/** Return the active staff, creating an implicit track and staff when needed. */
	ensureStaff(score: AlphaTexScore): AlphaTexStaff {
		const track = this.ensureTrack(score);
		if (!this.activeStaff) {
			this.activeStaff = this.createStaff(track, "auto");
			this.activeVoice = this.activeStaff.voices[0]!;
		}
		return this.activeStaff;
	}

	/** Return the active bar, opening one when none is open yet. */
	ensureBar(score: AlphaTexScore): AlphaTexBar {
		this.ensureVoice(score);
		if (!this.activeBar) {
			this.activeBar = this.createBar();
		}
		return this.activeBar;
	}

	/** Mark the active bar as containing directives or beats so it is preserved at EOF. */
	markBarContent(): void {
		this.barHasContent = true;
	}

	/** Start a new track, reusing an empty implicit track seeded only by header directives. */
	openTrack(
		score: AlphaTexScore,
		name: string | null,
		shortName: string | null,
	): void {
		this.finalizeCurrentBar(score);
		this._inHeader = false;
		if (this.activeTrack && this.isUnusedImplicitTrack(this.activeTrack)) {
			this.activeTrack.name = name;
			this.activeTrack.shortName = shortName;
		} else {
			this.activeTrack = this.createTrack(score, name, shortName);
			this.activeStaff = null;
			this.activeVoice = null;
		}
		this.activeBar = null;
		this.barHasContent = false;
		this.activeDuration = "quarter";
		this.stickyDurationEffects = null;
	}

	/** Start a new staff on the active track, reusing an empty implicit staff when applicable. */
	openStaff(score: AlphaTexScore, mode: AlphaTexStaffMode): void {
		this.finalizeCurrentBar(score);
		this._inHeader = false;
		const track = this.ensureTrack(score);
		if (this.activeStaff && this.isUnusedImplicitStaff(this.activeStaff)) {
			this.activeStaff.mode = mode;
			this.activeVoice = this.activeStaff.voices[0]!;
		} else {
			this.activeStaff = this.createStaff(track, mode);
			this.activeVoice = this.activeStaff.voices[0]!;
		}
		this.activeBar = null;
		this.barHasContent = false;
		this.activeDuration = "quarter";
		this.stickyDurationEffects = null;
	}

	/** Start a new voice on the active staff. */
	openVoice(score: AlphaTexScore): void {
		this.finalizeCurrentBar(score);
		this._inHeader = false;
		const staff = this.ensureStaff(score);
		this.activeVoice = this.createVoice(staff);
		this.activeBar = null;
		this.barHasContent = false;
		this.activeDuration = "quarter";
		this.stickyDurationEffects = null;
	}

	private parseDurationChange(): void {
		const colon = this.next();
		const token = this.next();
		const mapped =
			token.kind === "word" && Object.hasOwn(DURATION_MAP, token.value)
				? DURATION_MAP[token.value]
				: undefined;
		if (!mapped) {
			throw new Error(
				`alphaTex: invalid duration ':${token.value}' at line ${colon.line}, column ${colon.column}`,
			);
		}
		this.activeDuration = mapped;
		if (this.peek().kind === "lbrace") {
			const sticky = this.effectParser.emptyBeatEffects();
			this.effectParser.parseEffectBlock(this, sticky, null);
			this.stickyDurationEffects = sticky;
		} else {
			this.stickyDurationEffects = null;
		}
	}

	private parseBeat(score: AlphaTexScore): void {
		const bar = this.ensureBar(score);
		const token = this.peek();
		const effects = this.stickyDurationEffects
			? this.effectParser.cloneBeatEffects(this.stickyDurationEffects)
			: this.effectParser.emptyBeatEffects();

		let duration: NoteType = this.activeDuration;
		let isRest = false;
		let notes: AlphaTexNote[] = [];

		if (token.kind === "lparen") {
			notes = this.parseChordNotes();
			duration = this.readOptionalBeatDuration(duration);
			while (this.peek().kind === "lbrace") {
				this.effectParser.parseEffectBlock(this, effects, null);
			}
		} else if (token.kind === "word" && token.value.toLowerCase() === "r") {
			this.next();
			isRest = true;
			duration = this.readOptionalBeatDuration(duration);
			while (this.peek().kind === "lbrace") {
				this.effectParser.parseEffectBlock(this, effects, null);
			}
		} else if (token.kind === "word") {
			const parsed = this.parseSingleNote(true);
			notes = [parsed.note];
			if (parsed.duration) {
				duration = parsed.duration;
			}
			while (this.peek().kind === "lbrace") {
				this.effectParser.parseEffectBlock(this, effects, parsed.note.effects);
			}
		} else {
			throw new Error(
				`alphaTex: unexpected token '${token.value}' at line ${token.line}, column ${token.column}`,
			);
		}

		const multiplier = this.readOptionalMultiplier();
		const beat: AlphaTexBeat = { isRest, duration, notes, effects };
		for (let copy = 0; copy < multiplier; copy++) {
			this.countNotes(isRest ? 1 : notes.length, token);
			bar.beats.push(copy === 0 ? beat : this.cloneBeat(beat));
		}
		this.barHasContent = true;
	}

	private parseChordNotes(): AlphaTexNote[] {
		const open = this.next();
		const notes: AlphaTexNote[] = [];
		while (this.peek().kind !== "rparen") {
			if (this.peek().kind === "eof") {
				throw new Error(
					`alphaTex: unterminated chord '(' opened at line ${open.line}, column ${open.column}`,
				);
			}
			const parsed = this.parseSingleNote(false);
			while (this.peek().kind === "lbrace") {
				this.effectParser.parseEffectBlock(this, null, parsed.note.effects);
			}
			notes.push(parsed.note);
		}
		this.next();
		if (notes.length === 0) {
			throw new Error(
				`alphaTex: empty chord '()' at line ${open.line}, column ${open.column}`,
			);
		}
		return notes;
	}

	private parseSingleNote(allowDuration: boolean): {
		note: AlphaTexNote;
		duration: NoteType | null;
	} {
		const first = this.next();
		if (first.kind !== "word") {
			throw new Error(
				`alphaTex: expected note at line ${first.line}, column ${first.column}, got '${first.value}'`,
			);
		}
		const noteEffects = this.effectParser.emptyNoteEffects();

		const nextDot = this.peek();
		if (nextDot.kind === "dot" && nextDot.adjacent) {
			const maybePitched = this.pitchResolver.parsePitch(first.value);
			if (!maybePitched) {
				this.next();
				const stringToken = this.next();
				if (stringToken.kind !== "word" || !/^\d+$/.test(stringToken.value)) {
					throw new Error(
						`alphaTex: expected string number after '${first.value}.' at line ${stringToken.line}, column ${stringToken.column}`,
					);
				}
				const stringNum = Number(stringToken.value);
				if (stringNum < 1 || stringNum > 12) {
					throw new Error(
						`alphaTex: string number ${stringNum} out of range 1..12 at line ${stringToken.line}, column ${stringToken.column}`,
					);
				}

				const lowerFret = first.value.toLowerCase();
				let fret: number | null = null;
				let isTiedFromPrevious = false;
				if (lowerFret === "x") {
					noteEffects.dead = true;
				} else if (lowerFret === "-" || lowerFret === "t") {
					isTiedFromPrevious = true;
				} else if (/^\d+$/.test(first.value)) {
					fret = Number(first.value);
					if (fret > 36) {
						throw new Error(
							`alphaTex: fret ${fret} out of range 0..36 at line ${first.line}, column ${first.column}`,
						);
					}
				} else {
					throw new Error(
						`alphaTex: invalid fret '${first.value}' at line ${first.line}, column ${first.column}`,
					);
				}

				const duration = allowDuration
					? this.readOptionalBeatDuration(null)
					: null;
				return {
					note: {
						kind: "tab",
						string: stringNum,
						fret,
						pitch: null,
						isTiedFromPrevious,
						effects: noteEffects,
					},
					duration,
				};
			}
		}

		const pitch = this.pitchResolver.parsePitch(first.value);
		if (pitch) {
			const duration = allowDuration
				? this.readOptionalBeatDuration(null)
				: null;
			return {
				note: {
					kind: "pitched",
					string: null,
					fret: null,
					pitch,
					isTiedFromPrevious: false,
					effects: noteEffects,
				},
				duration,
			};
		}

		throw new Error(
			`alphaTex: invalid note '${first.value}' at line ${first.line}, column ${first.column}`,
		);
	}

	private readOptionalBeatDuration<T extends NoteType | null>(
		fallback: T,
	): NoteType | T {
		if (this.peek().kind !== "dot" || !this.peek().adjacent) {
			return fallback;
		}
		this.next();
		const token = this.next();
		const mapped =
			token.kind === "word" && Object.hasOwn(DURATION_MAP, token.value)
				? DURATION_MAP[token.value]
				: undefined;
		if (!mapped) {
			throw new Error(
				`alphaTex: invalid beat duration '.${token.value}' at line ${token.line}, column ${token.column}`,
			);
		}
		return mapped;
	}

	private readOptionalMultiplier(): number {
		if (this.peek().kind !== "star") {
			return 1;
		}
		const star = this.next();
		const countToken = this.next();
		if (countToken.kind !== "word" || !/^\d+$/.test(countToken.value)) {
			throw new Error(
				`alphaTex: expected positive integer after '*' at line ${star.line}, column ${star.column}`,
			);
		}
		const count = Number(countToken.value);
		if (count < 1) {
			throw new Error(
				`alphaTex: multiplier must be at least 1 at line ${countToken.line}, column ${countToken.column}`,
			);
		}
		if (count > this.limits.maxMultiplier) {
			throw new Error(
				`alphaTex: multiplier '*${count}' exceeds maxMultiplier (${this.limits.maxMultiplier}) at line ${countToken.line}, column ${countToken.column}`,
			);
		}
		return count;
	}

	private ensureVoice(score: AlphaTexScore): AlphaTexVoice {
		const staff = this.ensureStaff(score);
		if (!this.activeVoice) {
			this.activeVoice = staff.voices[0] ?? this.createVoice(staff);
		}
		return this.activeVoice;
	}

	private finishBar(score: AlphaTexScore): void {
		const voice = this.ensureVoice(score);
		const bar = this.activeBar ?? this.createBar();
		this.countMeasure(this.peek());
		voice.bars.push(bar);
		this.activeBar = null;
		this.barHasContent = false;
	}

	private finalizeCurrentBar(score: AlphaTexScore): void {
		if (!this.activeBar) {
			return;
		}
		if (this.barHasContent || this.activeBar.beats.length > 0) {
			const voice = this.ensureVoice(score);
			this.countMeasure(this.peek());
			voice.bars.push(this.activeBar);
		}
		this.activeBar = null;
		this.barHasContent = false;
	}

	private isUnusedImplicitTrack(track: AlphaTexTrack): boolean {
		return (
			track.name === null &&
			track.shortName === null &&
			track.staves.every((staff) => this.isUnusedImplicitStaff(staff))
		);
	}

	private isUnusedImplicitStaff(staff: AlphaTexStaff): boolean {
		return (
			staff.mode === "auto" &&
			staff.voices.length === 1 &&
			staff.voices[0]!.bars.length === 0
		);
	}

	private createTrack(
		score: AlphaTexScore,
		name: string | null,
		shortName: string | null,
	): AlphaTexTrack {
		const track: AlphaTexTrack = {
			name,
			shortName,
			instrumentProgram: null,
			chords: new Map(),
			staves: [],
		};
		score.tracks.push(track);
		return track;
	}

	private createStaff(
		track: AlphaTexTrack,
		mode: AlphaTexStaffMode,
	): AlphaTexStaff {
		const staff: AlphaTexStaff = {
			mode,
			clef: null,
			tuning: null,
			hasExplicitTuning: false,
			capo: 0,
			lyrics: [],
			voices: [],
		};
		staff.voices.push({ bars: [] });
		track.staves.push(staff);
		return staff;
	}

	private createVoice(staff: AlphaTexStaff): AlphaTexVoice {
		const voice: AlphaTexVoice = { bars: [] };
		staff.voices.push(voice);
		return voice;
	}

	private createBar(): AlphaTexBar {
		return {
			timeSignature: null,
			keySignature: null,
			clef: null,
			tempo: null,
			repeatStart: false,
			repeatEndCount: null,
			alternateEndings: null,
			doubleBar: false,
			anacrusis: false,
			sectionMarker: null,
			beats: [],
		};
	}

	private cloneBeat(beat: AlphaTexBeat): AlphaTexBeat {
		return {
			isRest: beat.isRest,
			duration: beat.duration,
			effects: this.effectParser.cloneBeatEffects(beat.effects),
			notes: beat.notes.map((note) => ({
				...note,
				pitch: note.pitch ? { ...note.pitch } : null,
				effects: this.effectParser.cloneNoteEffects(note.effects),
			})),
		};
	}

	private countMeasure(token: AlphaTexToken): void {
		this.totalMeasures++;
		if (this.totalMeasures > this.limits.maxMeasures) {
			throw new Error(
				`alphaTex: measure count exceeds maxMeasures (${this.limits.maxMeasures}) at line ${token.line}, column ${token.column}`,
			);
		}
	}

	private countNotes(delta: number, token: AlphaTexToken): void {
		this.totalNotes += delta;
		if (this.totalNotes > this.limits.maxNotes) {
			throw new Error(
				`alphaTex: note count exceeds maxNotes (${this.limits.maxNotes}) at line ${token.line}, column ${token.column}`,
			);
		}
	}
}

const DURATION_MAP: Readonly<Record<string, NoteType>> = {
	"1": "whole",
	"2": "half",
	"4": "quarter",
	"8": "eighth",
	"16": "16th",
	"32": "32nd",
	"64": "64th",
};
