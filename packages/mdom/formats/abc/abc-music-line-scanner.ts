import type {
	AbcBarline,
	AbcChordEvent,
	AbcGraceNote,
	AbcMeasure,
	AbcNoteEvent,
	AbcPitch,
	AbcRestEvent,
	AbcTupletInfo,
	AbcVoiceStream,
	AbcVolta,
} from "./abc-ast";
import type { LyricLineTarget } from "./abc-lyrics";
import {
	type AbcLimits,
	type AbcOptions,
	reportUnsupported,
} from "./abc-options";
import {
	type AbcClefSpec,
	defaultUnitLength,
	multiplyRational,
	type ParsedKeyField,
	type ParsedMeterField,
	type ParsedTempoField,
	parseKeyField,
	parseMeterField,
	parseTempoField,
	parseUnitLengthField,
	type Rational,
} from "./abc-theory";
import {
	findClosingQuote,
	firstToken,
	hasMeasureEvents,
	isAsciiLetter,
	isDigit,
	isNoteLetter,
	isPitchStart,
	type ParsedBarlineToken,
	parseTupletSpec,
	readOptionalInt,
	scanBarline,
	scanDurationMultiplier,
	scanVolta,
} from "./abc-tokens";

/** Linear-time character scanner for ABC music lines with strict nesting, note, and measure caps. */
export class AbcMusicLineScanner {
	private measureCount = 0;
	private noteCount = 0;

	constructor(
		private readonly limits: AbcLimits,
		private readonly opts: AbcOptions,
	) {}

	/** Scan one ABC music line into the active voice stream, switching voices on inline `[V:]`. */
	scanLine(text: string, lineNumber: number, voiceHost: VoiceHost): void {
		let state = voiceHost.activeVoice();
		state.lastLineTargets = [];
		state.nextLyricVerse = 1;

		let pos = 0;
		const len = text.length;
		let pendingSlursStart = 0;
		let pendingGraces: AbcGraceNote[] = [];
		let pendingDecorations: string[] = [];
		let pendingAnnotations: string[] = [];
		let activeTuplet: ActiveTuplet | null = null;
		let pendingBroken: PendingBrokenRhythm | null = null;
		let lastSounding: AbcNoteEvent | AbcChordEvent | AbcRestEvent | null = null;
		let lastPitchEvent: AbcNoteEvent | AbcChordEvent | null = null;
		let nestingDepth = state.slurDepth;

		const bumpNesting = (delta: number) => {
			nestingDepth += delta;
			if (nestingDepth > this.limits.maxNestingDepth) {
				throw new Error(
					`ABC nesting depth exceeds maximum (${this.limits.maxNestingDepth}) at line ${lineNumber}`,
				);
			}
			if (nestingDepth < 0) {
				nestingDepth = 0;
			}
		};

		const ensureMeasure = (): AbcMeasure => {
			if (state.currentMeasure) {
				return state.currentMeasure;
			}
			this.incrementMeasures(1, lineNumber);
			const measure: AbcMeasure = {
				leftBarline: state.pendingLeftBarline,
				rightBarline: null,
				voltaStart: state.pendingVolta,
				voltaEnd: null,
				keyChange: state.pendingKeyChange,
				meterChange: state.pendingMeterChange,
				tempoChange: state.pendingTempoChange,
				clefChange: state.pendingClefChange,
				rehearsal: state.pendingRehearsal,
				multiMeasureRest: null,
				overlays: [{ events: [] }],
			};
			if (state.pendingVolta) {
				state.activeVolta = true;
			}
			state.pendingLeftBarline = null;
			state.pendingVolta = null;
			state.pendingKeyChange = null;
			state.pendingMeterChange = null;
			state.pendingTempoChange = null;
			state.pendingClefChange = null;
			state.pendingRehearsal = null;
			state.currentMeasure = measure;
			state.currentOverlayIndex = 0;
			state.stream.measures.push(measure);
			return measure;
		};

		const closeMeasureWithBarline = (bar: ParsedBarlineToken): void => {
			// A barline before any measure events belongs to the opening edge of the next measure.
			if (!state.currentMeasure) {
				if (bar.leftBarline) {
					state.pendingLeftBarline = bar.leftBarline;
				}
				if (bar.volta) {
					state.pendingVolta = bar.volta;
				}
				return;
			}

			const current = state.currentMeasure;
			if (bar.rightBarline) {
				current.rightBarline = bar.rightBarline;
			}

			if (state.activeVolta) {
				if (bar.rightBarline?.repeat === "backward" || bar.volta) {
					current.voltaEnd = "stop";
					state.activeVolta = false;
				} else if (
					bar.rightBarline?.barStyle === "light-heavy" ||
					bar.rightBarline?.barStyle === "light-light"
				) {
					current.voltaEnd = "discontinue";
					state.activeVolta = false;
				}
			}

			if (bar.leftBarline) {
				state.pendingLeftBarline = bar.leftBarline;
			}
			if (bar.volta) {
				state.pendingVolta = bar.volta;
			}

			state.currentMeasure = null;
			state.currentOverlayIndex = 0;
			pendingBroken = null;
		};

		const consumeTuplet = (): AbcTupletInfo | null => {
			if (!activeTuplet) {
				return null;
			}
			const start = activeTuplet.remaining === activeTuplet.total;
			activeTuplet.remaining--;
			const stop = activeTuplet.remaining === 0;
			const info: AbcTupletInfo = {
				actual: activeTuplet.actual,
				normal: activeTuplet.normal,
				start,
				stop,
			};
			if (stop) {
				activeTuplet = null;
				bumpNesting(-1);
			}
			return info;
		};

		const applyPendingBroken = (
			event: AbcNoteEvent | AbcChordEvent | AbcRestEvent,
		): void => {
			if (!pendingBroken) {
				return;
			}
			const { direction, count, previous } = pendingBroken;
			pendingBroken = null;
			const den = 1 << count;
			const longNum = (1 << (count + 1)) - 1;
			if (direction === ">") {
				previous.duration = multiplyRational(previous.duration, {
					num: longNum,
					den,
				});
				event.duration = multiplyRational(event.duration, { num: 1, den });
			} else {
				previous.duration = multiplyRational(previous.duration, {
					num: 1,
					den,
				});
				event.duration = multiplyRational(event.duration, {
					num: longNum,
					den,
				});
			}
		};

		while (pos < len) {
			const ch = text[pos]!;

			if (ch === " " || ch === "\t" || ch === "y" || ch === "`") {
				pos++;
				continue;
			}

			if (ch === "&") {
				const measure = ensureMeasure();
				measure.overlays.push({ events: [] });
				state.currentOverlayIndex = measure.overlays.length - 1;
				pendingBroken = null;
				lastSounding = null;
				lastPitchEvent = null;
				pos++;
				continue;
			}

			if (ch === ">" || ch === "<") {
				let count = 0;
				while (pos < len && text[pos] === ch && count < 3) {
					count++;
					pos++;
				}
				if (lastSounding) {
					pendingBroken = { direction: ch, count, previous: lastSounding };
				}
				continue;
			}

			if (ch === '"') {
				const end = findClosingQuote(text, pos + 1);
				if (end < 0) {
					throw new Error(
						`Unterminated ABC string literal at line ${lineNumber}`,
					);
				}
				pendingAnnotations.push(
					text.slice(pos + 1, end).replaceAll('\\"', '"'),
				);
				pos = end + 1;
				continue;
			}

			if (ch === "!" || ch === "+") {
				const end = text.indexOf(ch, pos + 1);
				if (end > pos + 1) {
					pendingDecorations.push(text.slice(pos + 1, end).trim());
					pos = end + 1;
					continue;
				}
				pos++;
				continue;
			}

			if (ch === "{") {
				bumpNesting(1);
				const graceResult = this.parseGraceGroup(
					text,
					pos + 1,
					state.stream.octaveShift,
					lineNumber,
				);
				bumpNesting(-1);
				pendingGraces.push(...graceResult.notes);
				pos = graceResult.nextPos;
				continue;
			}

			if (ch === "(") {
				if (pos + 1 < len && isDigit(text[pos + 1]!)) {
					const tupletResult = parseTupletSpec(
						text,
						pos + 1,
						state.meter?.isCompound ?? false,
						lineNumber,
					);
					bumpNesting(1);
					activeTuplet = {
						actual: tupletResult.actual,
						normal: tupletResult.normal,
						remaining: tupletResult.count,
						total: tupletResult.count,
					};
					pos = tupletResult.nextPos;
					continue;
				}
				bumpNesting(1);
				state.slurDepth++;
				pendingSlursStart++;
				pos++;
				continue;
			}

			if (ch === ")") {
				if (state.slurDepth > 0) {
					state.slurDepth--;
					bumpNesting(-1);
				}
				if (lastPitchEvent) {
					lastPitchEvent.slursStop++;
				}
				pos++;
				continue;
			}

			if (ch === "-") {
				if (lastPitchEvent) {
					lastPitchEvent.tieOut = true;
				}
				pos++;
				continue;
			}

			if (ch === "[") {
				if (
					pos + 2 < len &&
					isAsciiLetter(text[pos + 1]!) &&
					text[pos + 2] === ":"
				) {
					bumpNesting(1);
					const close = text.indexOf("]", pos + 3);
					if (close < 0) {
						throw new Error(
							`Unterminated inline ABC field at line ${lineNumber}`,
						);
					}
					const fieldKey = text[pos + 1]!;
					const fieldValue = text.slice(pos + 3, close).trim();
					bumpNesting(-1);
					pos = close + 1;

					if (fieldKey === "I") {
						const dirName = firstToken(fieldValue).toLowerCase();
						if (dirName === "abc-include") {
							throw new Error(
								`ABC file/URL includes ([I:abc-include]) are forbidden (line ${lineNumber})`,
							);
						}
						continue;
					}
					if (fieldKey === "V") {
						state = voiceHost.switchVoice(fieldValue);
						nestingDepth = state.slurDepth;
						continue;
					}
					this.applyInlineField(state, fieldKey, fieldValue);
					continue;
				}

				if (pos + 1 < len && text[pos + 1] === "|") {
					const bar = scanBarline(text, pos);
					closeMeasureWithBarline(bar);
					pos = bar.nextPos;
					continue;
				}

				if (pos + 1 < len && isDigit(text[pos + 1]!)) {
					const volta = scanVolta(text, pos + 1);
					if (volta) {
						if (
							state.currentMeasure &&
							hasMeasureEvents(state.currentMeasure)
						) {
							closeMeasureWithBarline({
								leftBarline: null,
								rightBarline: null,
								volta: volta.volta,
								nextPos: volta.nextPos,
							});
						} else {
							state.pendingVolta = volta.volta;
						}
						pos = volta.nextPos;
						continue;
					}
				}

				bumpNesting(1);
				const chordResult = this.parseChord(
					text,
					pos + 1,
					state.stream.octaveShift,
					state.unitLength,
					lineNumber,
				);
				bumpNesting(-1);
				pos = chordResult.nextPos;

				const measure = ensureMeasure();
				const chordEvent: AbcChordEvent = {
					kind: "chord",
					pitches: chordResult.pitches,
					duration: chordResult.duration,
					tuplet: consumeTuplet(),
					tieOut: chordResult.tieOut,
					noteTieOuts: chordResult.noteTieOuts,
					slursStart: pendingSlursStart,
					slursStop: 0,
					graces: pendingGraces,
					decorations: pendingDecorations,
					annotations: pendingAnnotations,
					lyrics: [],
				};
				pendingSlursStart = 0;
				pendingGraces = [];
				pendingDecorations = [];
				pendingAnnotations = [];

				applyPendingBroken(chordEvent);
				measure.overlays[state.currentOverlayIndex]!.events.push(chordEvent);
				state.lastLineTargets.push({
					measureIndex: state.stream.measures.length - 1,
					event: chordEvent,
				});
				lastSounding = chordEvent;
				lastPitchEvent = chordEvent;
				continue;
			}

			if (
				ch === "|" ||
				ch === ":" ||
				(ch === "." && pos + 1 < len && text[pos + 1] === "|")
			) {
				const bar = scanBarline(text, pos);
				closeMeasureWithBarline(bar);
				pos = bar.nextPos;
				continue;
			}

			if (ch === "." && pos + 1 < len && text[pos + 1] === "(") {
				bumpNesting(1);
				state.slurDepth++;
				pendingSlursStart++;
				pos += 2;
				continue;
			}

			const shorthand = SINGLE_CHAR_DECORATIONS[ch];
			if (shorthand !== undefined) {
				pendingDecorations.push(shorthand);
				pos++;
				continue;
			}

			if (ch === "Z" || ch === "X") {
				pos++;
				const countResult = readOptionalInt(text, pos);
				const count = countResult.value ?? 1;
				pos = countResult.nextPos;
				if (count <= 0) {
					throw new Error(
						`Invalid ABC multi-measure rest count at line ${lineNumber}`,
					);
				}
				this.incrementMeasures(count, lineNumber);
				this.incrementNotes(count, lineNumber);
				const measure: AbcMeasure = {
					leftBarline: state.pendingLeftBarline,
					rightBarline: null,
					voltaStart: state.pendingVolta,
					voltaEnd: null,
					keyChange: state.pendingKeyChange,
					meterChange: state.pendingMeterChange,
					tempoChange: state.pendingTempoChange,
					clefChange: state.pendingClefChange,
					rehearsal: state.pendingRehearsal,
					multiMeasureRest: count,
					overlays: [{ events: [] }],
				};
				if (state.pendingVolta) {
					state.activeVolta = true;
				}
				state.pendingLeftBarline = null;
				state.pendingVolta = null;
				state.pendingKeyChange = null;
				state.pendingMeterChange = null;
				state.pendingTempoChange = null;
				state.pendingClefChange = null;
				state.pendingRehearsal = null;
				state.stream.measures.push(measure);
				state.currentMeasure = measure;
				state.currentOverlayIndex = 0;
				pendingDecorations = [];
				pendingAnnotations = [];
				lastSounding = null;
				lastPitchEvent = null;
				continue;
			}

			if (ch === "z" || ch === "x") {
				const invisible = ch === "x";
				pos++;
				const durMult = scanDurationMultiplier(text, pos);
				pos = durMult.nextPos;
				this.incrementNotes(1, lineNumber);

				const measure = ensureMeasure();
				const restEvent: AbcRestEvent = {
					kind: "rest",
					invisible,
					duration: multiplyRational(state.unitLength, durMult.factor),
					tuplet: consumeTuplet(),
					decorations: pendingDecorations,
					annotations: pendingAnnotations,
				};
				pendingDecorations = [];
				pendingAnnotations = [];

				applyPendingBroken(restEvent);
				measure.overlays[state.currentOverlayIndex]!.events.push(restEvent);
				lastSounding = restEvent;
				continue;
			}

			if (isPitchStart(ch)) {
				const noteParsed = this.parseNote(
					text,
					pos,
					state.stream.octaveShift,
					state.unitLength,
					lineNumber,
				);
				pos = noteParsed.nextPos;

				const measure = ensureMeasure();
				const noteEvent: AbcNoteEvent = {
					kind: "note",
					pitch: noteParsed.pitch,
					duration: noteParsed.duration,
					tuplet: consumeTuplet(),
					tieOut: noteParsed.tieOut,
					slursStart: pendingSlursStart,
					slursStop: 0,
					graces: pendingGraces,
					decorations: pendingDecorations,
					annotations: pendingAnnotations,
					lyrics: [],
				};
				pendingSlursStart = 0;
				pendingGraces = [];
				pendingDecorations = [];
				pendingAnnotations = [];

				applyPendingBroken(noteEvent);
				measure.overlays[state.currentOverlayIndex]!.events.push(noteEvent);
				state.lastLineTargets.push({
					measureIndex: state.stream.measures.length - 1,
					event: noteEvent,
				});
				lastSounding = noteEvent;
				lastPitchEvent = noteEvent;
				continue;
			}

			if (ch === "\\") {
				pos++;
				continue;
			}
			reportUnsupported(
				`unrecognized ABC token "${ch}" at line ${lineNumber}`,
				this.opts,
			);
			pos++;
		}
	}

	private applyInlineField(
		state: AbcVoiceState,
		key: string,
		value: string,
	): void {
		switch (key) {
			case "K": {
				const parsed = parseKeyField(value);
				for (const unknown of parsed.unknownModifiers) {
					reportUnsupported(`K: modifier "${unknown}"`, this.opts);
				}
				if (parsed.hasKey) {
					state.key = parsed;
				}
				if (parsed.octaveShift !== undefined) {
					state.stream.octaveShift = parsed.octaveShift;
				}
				if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
					state.currentMeasure.overlays[state.currentOverlayIndex]!.events.push(
						{
							kind: "inline-change",
							key: parsed.hasKey ? parsed : undefined,
							clef: parsed.clef,
						},
					);
				} else {
					if (parsed.hasKey) {
						state.pendingKeyChange = parsed;
					}
					if (parsed.clef) {
						state.pendingClefChange = parsed.clef;
					}
				}
				return;
			}
			case "M": {
				const parsed = parseMeterField(value);
				state.meter = parsed;
				if (!state.explicitUnitLength) {
					state.unitLength = defaultUnitLength(parsed);
				}
				if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
					state.currentMeasure.overlays[state.currentOverlayIndex]!.events.push(
						{
							kind: "inline-change",
							meter: parsed,
						},
					);
				} else {
					state.pendingMeterChange = parsed;
				}
				return;
			}
			case "L":
				state.unitLength = parseUnitLengthField(value);
				state.explicitUnitLength = true;
				return;
			case "Q": {
				const parsed = parseTempoField(value, state.unitLength);
				if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
					state.currentMeasure.overlays[state.currentOverlayIndex]!.events.push(
						{
							kind: "inline-change",
							tempo: parsed,
						},
					);
				} else {
					state.pendingTempoChange = parsed;
				}
				return;
			}
			case "P":
				if (value.length > 0) {
					state.pendingRehearsal = value;
				}
				return;
			default:
				return;
		}
	}

	private parseNote(
		text: string,
		startPos: number,
		octaveShift: number,
		unitLength: Rational,
		lineNumber: number,
	): { pitch: AbcPitch; duration: Rational; tieOut: boolean; nextPos: number } {
		let pos = startPos;
		const acc = this.scanAccidental(text, pos, lineNumber);
		pos = acc.nextPos;

		if (pos >= text.length || !isNoteLetter(text[pos]!)) {
			throw new Error(
				`Expected ABC note letter after accidental at line ${lineNumber}`,
			);
		}
		const letter = text[pos]!;
		pos++;
		let step: AbcPitch["step"];
		let octave: number;
		if (letter >= "A" && letter <= "G") {
			step = letter as AbcPitch["step"];
			octave = 4;
		} else {
			step = letter.toUpperCase() as AbcPitch["step"];
			octave = 5;
		}
		while (pos < text.length && (text[pos] === "," || text[pos] === "'")) {
			octave += text[pos] === "'" ? 1 : -1;
			pos++;
		}
		octave += octaveShift;
		if (octave < -2 || octave > 10) {
			throw new Error(
				`ABC pitch octave ${octave} out of range at line ${lineNumber}`,
			);
		}

		const dur = scanDurationMultiplier(text, pos);
		pos = dur.nextPos;

		let tieOut = false;
		if (pos < text.length && text[pos] === "-") {
			tieOut = true;
			pos++;
		}

		this.incrementNotes(1, lineNumber);

		return {
			pitch: { step, octave, explicitAccidental: acc.alter },
			duration: multiplyRational(unitLength, dur.factor),
			tieOut,
			nextPos: pos,
		};
	}

	private parseChord(
		text: string,
		startPos: number,
		octaveShift: number,
		unitLength: Rational,
		lineNumber: number,
	): {
		pitches: AbcPitch[];
		duration: Rational;
		tieOut: boolean;
		noteTieOuts: boolean[];
		nextPos: number;
	} {
		let pos = startPos;
		const pitches: AbcPitch[] = [];
		const noteTieOuts: boolean[] = [];
		let firstNoteFactor: Rational | null = null;

		while (pos < text.length && text[pos] !== "]") {
			const ch = text[pos]!;
			if (ch === " " || ch === "\t") {
				pos++;
				continue;
			}
			if (ch === "[") {
				throw new Error(
					`Nested chord bracket inside chord at line ${lineNumber}`,
				);
			}
			if (isPitchStart(ch)) {
				const note = this.parseNote(
					text,
					pos,
					octaveShift,
					{ num: 1, den: 1 },
					lineNumber,
				);
				pitches.push(note.pitch);
				noteTieOuts.push(note.tieOut);
				if (firstNoteFactor === null) {
					firstNoteFactor = note.duration;
				}
				pos = note.nextPos;
				continue;
			}
			if (ch === "!" || ch === "+") {
				const end = text.indexOf(ch, pos + 1);
				pos = end > pos ? end + 1 : pos + 1;
				continue;
			}
			pos++;
		}

		if (pos >= text.length || text[pos] !== "]") {
			throw new Error(`Unterminated ABC chord at line ${lineNumber}`);
		}
		pos++;

		if (pitches.length === 0) {
			throw new Error(`Empty ABC chord [] at line ${lineNumber}`);
		}

		const outerDur = scanDurationMultiplier(text, pos);
		pos = outerDur.nextPos;

		let tieOut = false;
		if (pos < text.length && text[pos] === "-") {
			tieOut = true;
			pos++;
		}

		const combinedFactor = multiplyRational(
			firstNoteFactor ?? { num: 1, den: 1 },
			outerDur.factor,
		);

		return {
			pitches,
			duration: multiplyRational(unitLength, combinedFactor),
			tieOut,
			noteTieOuts,
			nextPos: pos,
		};
	}

	private parseGraceGroup(
		text: string,
		startPos: number,
		octaveShift: number,
		lineNumber: number,
	): { notes: AbcGraceNote[]; nextPos: number } {
		let pos = startPos;
		let slash = false;
		if (pos < text.length && text[pos] === "/") {
			slash = true;
			pos++;
		}
		const notes: AbcGraceNote[] = [];
		const maxGraceInGroup = 32;

		while (pos < text.length && text[pos] !== "}") {
			const ch = text[pos]!;
			if (ch === " " || ch === "\t") {
				pos++;
				continue;
			}
			if (ch === "{") {
				throw new Error(`Nested grace note group at line ${lineNumber}`);
			}
			if (isPitchStart(ch)) {
				if (notes.length >= maxGraceInGroup) {
					throw new Error(
						`ABC grace note group exceeds ${maxGraceInGroup} notes at line ${lineNumber}`,
					);
				}
				const parsed = this.parseNote(
					text,
					pos,
					octaveShift,
					{ num: 1, den: 1 },
					lineNumber,
				);
				notes.push({ pitch: parsed.pitch, slash });
				pos = parsed.nextPos;
				continue;
			}
			pos++;
		}
		if (pos >= text.length || text[pos] !== "}") {
			throw new Error(`Unterminated ABC grace group at line ${lineNumber}`);
		}
		return { notes, nextPos: pos + 1 };
	}

	private scanAccidental(
		text: string,
		startPos: number,
		lineNumber: number,
	): { alter: number | null; nextPos: number } {
		let pos = startPos;
		const ch = text[pos];
		if (ch !== "^" && ch !== "_" && ch !== "=") {
			return { alter: null, nextPos: pos };
		}
		let alter = 0;
		if (ch === "^") {
			pos++;
			if (text[pos] === "^") {
				alter = 2;
				pos++;
			} else {
				alter = 1;
			}
		} else if (ch === "_") {
			pos++;
			if (text[pos] === "_") {
				alter = -2;
				pos++;
			} else {
				alter = -1;
			}
		} else {
			alter = 0;
			pos++;
		}

		if (pos < text.length && (text[pos] === "/" || isDigit(text[pos]!))) {
			while (pos < text.length && (text[pos] === "/" || isDigit(text[pos]!))) {
				pos++;
			}
			reportUnsupported(
				`microtonal accidental "${text.slice(startPos, pos)}" at line ${lineNumber}`,
				this.opts,
			);
		}
		return { alter, nextPos: pos };
	}

	private incrementMeasures(delta: number, lineNumber: number): void {
		this.measureCount += delta;
		if (this.measureCount > this.limits.maxMeasures) {
			throw new Error(
				`ABC measure count exceeds maximum (${this.limits.maxMeasures}) at line ${lineNumber}`,
			);
		}
	}

	private incrementNotes(delta: number, lineNumber: number): void {
		this.noteCount += delta;
		if (this.noteCount > this.limits.maxNotes) {
			throw new Error(
				`ABC note count exceeds maximum (${this.limits.maxNotes}) at line ${lineNumber}`,
			);
		}
	}
}

/** Mutable per-voice parsing state shared between {@link AbcTuneParser} and {@link AbcMusicLineScanner}. */
export interface AbcVoiceState {
	stream: AbcVoiceStream;
	currentMeasure: AbcMeasure | null;
	currentOverlayIndex: number;
	meter: ParsedMeterField | null;
	unitLength: Rational;
	explicitUnitLength: boolean;
	key: ParsedKeyField;
	pendingLeftBarline: AbcBarline | null;
	pendingVolta: AbcVolta | null;
	activeVolta: boolean;
	pendingRehearsal: string | null;
	pendingKeyChange: ParsedKeyField | null;
	pendingMeterChange: ParsedMeterField | null;
	pendingTempoChange: ParsedTempoField | null;
	pendingClefChange: AbcClefSpec | null;
	lastLineTargets: LyricLineTarget[];
	nextLyricVerse: number;
	slurDepth: number;
}

/** Voice lookup interface passed to {@link AbcMusicLineScanner.scanLine}. */
export interface VoiceHost {
	activeVoice: () => AbcVoiceState;
	switchVoice: (headerValue: string) => AbcVoiceState;
}

interface ActiveTuplet {
	actual: number;
	normal: number;
	remaining: number;
	total: number;
}

interface PendingBrokenRhythm {
	direction: ">" | "<";
	count: number;
	previous: AbcNoteEvent | AbcChordEvent | AbcRestEvent;
}

const SINGLE_CHAR_DECORATIONS: Readonly<Record<string, string>> = {
	".": "staccato",
	"~": "roll",
	H: "fermata",
	L: "accent",
	M: "lowermordent",
	O: "coda",
	P: "uppermordent",
	S: "segno",
	T: "trill",
	u: "upbow",
	v: "downbow",
};
