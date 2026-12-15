import type { AbcTune, AbcVoiceStream } from "./abc-ast";
import type { AbcLexedTune } from "./abc-lexer";
import { alignAbcLyrics } from "./abc-lyrics";
import {
	AbcMusicLineScanner,
	type AbcVoiceState,
} from "./abc-music-line-scanner";
import {
	type AbcLimits,
	type AbcOptions,
	reportUnsupported,
} from "./abc-options";
import {
	defaultUnitLength,
	type ParsedKeyField,
	type ParsedMeterField,
	type ParsedTempoField,
	parseKeyField,
	parseMeterField,
	parseTempoField,
	parseUnitLengthField,
	type Rational,
} from "./abc-theory";
import { hasMeasureEvents, parseVoiceHeader } from "./abc-tokens";

/**
 * ABC 2.1/2.2 tune parser that lowers classified lines from {@link AbcLexer}
 * into an {@link AbcTune} AST while delegating music-line scanning to {@link AbcMusicLineScanner}.
 */
export class AbcTuneParser {
	constructor(
		private readonly limits: AbcLimits,
		private readonly opts: AbcOptions,
	) {}

	/** Parse one lexed ABC tune into an {@link AbcTune}. */
	parse(lexed: AbcLexedTune): AbcTune {
		const scanner = new AbcMusicLineScanner(this.limits, this.opts);
		const titles: string[] = [];
		const composers: string[] = [];
		const lyricists: string[] = [];
		let source: string | null = null;
		let rights: string | null = null;
		let rhythm: string | null = null;

		let initialMeter: ParsedMeterField | null = null;
		let initialUnitLength: Rational | null = null;
		let initialKey: ParsedKeyField | null = null;
		let initialTempo: ParsedTempoField | null = null;

		const voices = new Map<string, AbcVoiceState>();
		const voiceOrder: string[] = [];
		let currentVoiceId: string | null = null;
		let inBody = false;

		const resolvedInitialUnitLength = () =>
			initialUnitLength ?? defaultUnitLength(initialMeter);

		const getOrCreateVoice = (id: string): AbcVoiceState => {
			let state = voices.get(id);
			if (state) {
				return state;
			}
			const stream: AbcVoiceStream = {
				id,
				name: null,
				shortName: null,
				clef: initialKey?.clef ?? null,
				octaveShift: initialKey?.octaveShift ?? 0,
				transpose: initialKey?.transpose ?? null,
				measures: [],
			};
			state = {
				stream,
				currentMeasure: null,
				currentOverlayIndex: 0,
				meter: initialMeter,
				unitLength: resolvedInitialUnitLength(),
				explicitUnitLength: initialUnitLength !== null,
				key: initialKey ?? parseKeyField("C"),
				pendingLeftBarline: null,
				pendingVolta: null,
				activeVolta: false,
				pendingRehearsal: null,
				pendingKeyChange: null,
				pendingMeterChange: null,
				pendingTempoChange: null,
				pendingClefChange: null,
				lastLineTargets: [],
				nextLyricVerse: 1,
				slurDepth: 0,
			};
			voices.set(id, state);
			voiceOrder.push(id);
			return state;
		};

		const applyVoiceHeader = (raw: string): AbcVoiceState => {
			const parsed = parseVoiceHeader(raw);
			const state = getOrCreateVoice(parsed.id);
			if (parsed.name !== undefined) {
				state.stream.name = parsed.name;
			}
			if (parsed.shortName !== undefined) {
				state.stream.shortName = parsed.shortName;
			}
			if (parsed.clef !== undefined) {
				if (state.stream.measures.length === 0 && !state.currentMeasure) {
					state.stream.clef = parsed.clef;
				} else {
					state.pendingClefChange = parsed.clef;
				}
			}
			if (parsed.octaveShift !== undefined) {
				state.stream.octaveShift = parsed.octaveShift;
			}
			if (parsed.transpose !== undefined) {
				state.stream.transpose = parsed.transpose;
			}
			return state;
		};

		const activeVoice = (): AbcVoiceState => {
			if (currentVoiceId === null) {
				currentVoiceId = voiceOrder[0] ?? "1";
			}
			return getOrCreateVoice(currentVoiceId);
		};

		const handleField = (
			key: string,
			value: string,
			isFileHeader: boolean,
			lineNumber: number,
		) => {
			if (!inBody) {
				switch (key) {
					case "X":
						return;
					case "T":
						if (!isFileHeader && value.length > 0) {
							titles.push(value);
						}
						return;
					case "C":
						if (value.length > 0) {
							composers.push(value);
						}
						return;
					case "S":
						if (value.length > 0) {
							source = value;
						}
						return;
					case "Z":
						if (value.length > 0) {
							rights = rights ? `${rights}; ${value}` : value;
						}
						return;
					case "R":
						if (value.length > 0) {
							rhythm = value;
						}
						return;
					case "M":
						initialMeter = parseMeterField(value);
						for (const state of voices.values()) {
							state.meter = initialMeter;
							if (!state.explicitUnitLength) {
								state.unitLength = defaultUnitLength(initialMeter);
							}
						}
						return;
					case "L":
						initialUnitLength = parseUnitLengthField(value);
						for (const state of voices.values()) {
							state.unitLength = initialUnitLength;
							state.explicitUnitLength = true;
						}
						return;
					case "Q":
						initialTempo = parseTempoField(value, resolvedInitialUnitLength());
						return;
					case "V":
						applyVoiceHeader(value);
						return;
					case "K": {
						const parsedKey = parseKeyField(value);
						for (const unknown of parsedKey.unknownModifiers) {
							reportUnsupported(`K: modifier "${unknown}"`, this.opts);
						}
						initialKey = parsedKey;
						for (const state of voices.values()) {
							state.key = parsedKey;
							if (parsedKey.clef && !state.stream.clef) {
								state.stream.clef = parsedKey.clef;
							}
							if (
								parsedKey.octaveShift !== undefined &&
								state.stream.octaveShift === 0
							) {
								state.stream.octaveShift = parsedKey.octaveShift;
							}
							if (
								parsedKey.transpose !== undefined &&
								state.stream.transpose === null
							) {
								state.stream.transpose = parsedKey.transpose;
							}
						}
						if (!isFileHeader) {
							inBody = true;
						}
						return;
					}
					default:
						return;
				}
			}

			switch (key) {
				case "V": {
					const state = applyVoiceHeader(value);
					currentVoiceId = state.stream.id;
					return;
				}
				case "K": {
					const parsedKey = parseKeyField(value);
					for (const unknown of parsedKey.unknownModifiers) {
						reportUnsupported(`K: modifier "${unknown}"`, this.opts);
					}
					const state = activeVoice();
					if (parsedKey.hasKey) {
						state.key = parsedKey;
					}
					if (parsedKey.octaveShift !== undefined) {
						state.stream.octaveShift = parsedKey.octaveShift;
					}
					if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
						state.currentMeasure.overlays[
							state.currentOverlayIndex
						]!.events.push({
							kind: "inline-change",
							key: parsedKey.hasKey ? parsedKey : undefined,
							clef: parsedKey.clef,
						});
					} else {
						if (parsedKey.hasKey) {
							state.pendingKeyChange = parsedKey;
						}
						if (parsedKey.clef) {
							state.pendingClefChange = parsedKey.clef;
						}
					}
					return;
				}
				case "M": {
					const parsedMeter = parseMeterField(value);
					const state = activeVoice();
					state.meter = parsedMeter;
					if (!state.explicitUnitLength) {
						state.unitLength = defaultUnitLength(parsedMeter);
					}
					if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
						state.currentMeasure.overlays[
							state.currentOverlayIndex
						]!.events.push({
							kind: "inline-change",
							meter: parsedMeter,
						});
					} else {
						state.pendingMeterChange = parsedMeter;
					}
					return;
				}
				case "L": {
					const state = activeVoice();
					state.unitLength = parseUnitLengthField(value);
					state.explicitUnitLength = true;
					return;
				}
				case "Q": {
					const state = activeVoice();
					const parsedTempo = parseTempoField(value, state.unitLength);
					if (state.currentMeasure && hasMeasureEvents(state.currentMeasure)) {
						state.currentMeasure.overlays[
							state.currentOverlayIndex
						]!.events.push({
							kind: "inline-change",
							tempo: parsedTempo,
						});
					} else {
						state.pendingTempoChange = parsedTempo;
					}
					return;
				}
				case "P":
					if (value.length > 0) {
						activeVoice().pendingRehearsal = value;
					}
					return;
				case "w": {
					const state = activeVoice();
					alignAbcLyrics(
						value,
						String(state.nextLyricVerse),
						state.lastLineTargets,
					);
					state.nextLyricVerse++;
					return;
				}
				case "s":
					reportUnsupported(
						`symbol line (s:) at line ${lineNumber}`,
						this.opts,
					);
					return;
				default:
					return;
			}
		};

		for (const line of lexed.fileHeaderLines) {
			if (line.kind === "field") {
				handleField(line.key, line.value, true, line.lineNumber);
			}
		}

		const voiceHost = {
			activeVoice,
			switchVoice: (headerValue: string) => {
				const switched = applyVoiceHeader(headerValue);
				currentVoiceId = switched.stream.id;
				return switched;
			},
		};

		for (const line of lexed.tuneLines) {
			if (line.kind === "directive") {
				continue;
			}
			if (line.kind === "field") {
				handleField(line.key, line.value, false, line.lineNumber);
				continue;
			}
			inBody = true;
			scanner.scanLine(line.text, line.lineNumber, voiceHost);
		}

		for (const state of voices.values()) {
			const lastMeasure = state.stream.measures.at(-1);
			if (state.activeVolta && lastMeasure && !lastMeasure.voltaEnd) {
				lastMeasure.voltaEnd = "discontinue";
				state.activeVolta = false;
			}
		}

		if (voices.size === 0) {
			getOrCreateVoice("1");
		}

		const finalKey = initialKey ?? parseKeyField("C");
		const voiceMap = new Map<string, AbcVoiceStream>();
		for (const id of voiceOrder) {
			voiceMap.set(id, voices.get(id)!.stream);
		}

		return {
			referenceNumber: lexed.referenceNumber,
			titles,
			composers,
			lyricists,
			source,
			rights,
			rhythm,
			initialMeter,
			initialUnitLength: resolvedInitialUnitLength(),
			initialKey: finalKey,
			initialTempo,
			scoreLayout: lexed.scoreLayout,
			voiceOrder,
			voices: voiceMap,
		};
	}
}
