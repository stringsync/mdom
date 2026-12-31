import type { FrameSpec } from "../../frame";
import { MDocument } from "../../m-document";
import type { Measure } from "../../measure";
import type { DurationSpec, Note, PitchSpec } from "../../note";
import type {
	AlphaTexBar,
	AlphaTexBeat,
	AlphaTexChordDef,
	AlphaTexClef,
	AlphaTexNote,
	AlphaTexScore,
	AlphaTexStaff,
	AlphaTexTempo,
	AlphaTexTimeSignature,
	AlphaTexTrack,
	AlphaTexTuningPitch,
	AlphaTexTupletRatio,
	AlphaTexVoice,
} from "./alpha-tex-ast";
import { AlphaTexHarmonyParser } from "./alpha-tex-harmony-parser";
import { AlphaTexPitchResolver } from "./alpha-tex-pitch-resolver";
import {
	AlphaTexTechniqueApplier,
	type PendingNoteLink,
	type VoiceRenderState,
} from "./alpha-tex-technique-applier";

/** Converts a parsed {@link AlphaTexScore} AST into a schema-valid {@link MDocument} using public CRUD APIs. */
export class AlphaTexDocumentBuilder {
	private readonly pitchResolver = new AlphaTexPitchResolver();
	private readonly harmonyParser = new AlphaTexHarmonyParser();
	private readonly techniqueApplier = new AlphaTexTechniqueApplier();

	/** Build an {@link MDocument} representing `ast`. */
	build(ast: AlphaTexScore): MDocument {
		const doc = MDocument.empty();
		this.writeScoreMetadata(doc, ast);

		const maxBars = computeMaxBars(ast);
		for (let trackIndex = 0; trackIndex < ast.tracks.length; trackIndex++) {
			const track = ast.tracks[trackIndex]!;
			this.buildTrack(doc, ast, track, trackIndex, maxBars);
		}
		return doc;
	}

	private writeScoreMetadata(doc: MDocument, ast: AlphaTexScore): void {
		const score = doc.score;
		if (ast.title !== null) {
			score.setWorkTitle(ast.title);
		}
		if (ast.subtitle !== null) {
			score.addCredit({
				types: ["subtitle"],
				words: [{ text: ast.subtitle }],
			});
		}
		if (ast.artist !== null) {
			score.addCreator({ type: "artist", text: ast.artist });
		}
		if (ast.music !== null) {
			score.addCreator({ type: "composer", text: ast.music });
		}
		if (ast.words !== null) {
			score.addCreator({ type: "lyricist", text: ast.words });
		}
		if (ast.tab !== null) {
			score.addCreator({ type: "arranger", text: ast.tab });
		}
		if (ast.copyright !== null) {
			score.addRights({ text: ast.copyright });
		}
		if (ast.album !== null) {
			score.addMiscellaneousField("album", ast.album);
		}
	}

	private buildTrack(
		doc: MDocument,
		ast: AlphaTexScore,
		track: AlphaTexTrack,
		trackIndex: number,
		maxBars: number,
	): void {
		const part = doc.score.addPart(
			track.name !== null ? { name: track.name } : undefined,
		);
		if (track.shortName !== null) {
			part.setAbbreviation(track.shortName);
		}
		if (track.instrumentProgram !== null) {
			const instrument = part.addInstrument({
				name: track.name ?? `Track ${trackIndex + 1}`,
			});
			if (instrument.id !== null) {
				part.setMidiInstrument(instrument.id, {
					program: track.instrumentProgram + 1,
				});
			}
		}

		const staves = this.resolveConcreteStaves(track);
		const totalStaves = staves.length;
		const measures: Measure[] = [];
		for (let barIndex = 0; barIndex < maxBars; barIndex++) {
			measures.push(part.addMeasure());
		}

		const firstMeasure = measures[0]!;
		// Declare base divisions upfront so beat-level directions and harmonies always have divisions in scope.
		firstMeasure.setDivisions(24);
		if (totalStaves > 1) {
			firstMeasure.setStaveCount(totalStaves);
		}

		const initialBar = track.staves[0]?.voices[0]?.bars[0] ?? null;
		const initialTime = initialBar?.timeSignature ??
			ast.timeSignature ?? { beats: 4, beatType: 4, symbol: null };
		writeTime(firstMeasure, initialTime);

		const initialKey = initialBar?.keySignature ?? ast.keySignature;
		if (initialKey) {
			firstMeasure.setKey({ fifths: initialKey.fifths, mode: initialKey.mode });
		}

		for (const staff of staves) {
			this.writeStaffInitialAttributes(firstMeasure, staff, totalStaves);
		}

		const initialTempo = initialBar?.tempo ?? ast.tempo;
		if (initialTempo && trackIndex === 0) {
			writeTempoDirection(
				firstMeasure,
				initialTempo,
				totalStaves > 1 ? "1" : undefined,
			);
		}

		// MusicXML requires distinct voice ids across staves of the same part.
		let nextVoiceNumber = 1;
		const staffVoices: Array<{
			staff: ConcreteStaff;
			voiceIndex: number;
			voiceId: string;
			sourceVoice: AlphaTexVoice;
			state: VoiceRenderState;
		}> = [];
		for (const staff of staves) {
			for (
				let voiceIndex = 0;
				voiceIndex < staff.source.voices.length;
				voiceIndex++
			) {
				staffVoices.push({
					staff,
					voiceIndex,
					voiceId: String(nextVoiceNumber++),
					sourceVoice: staff.source.voices[voiceIndex]!,
					state: this.techniqueApplier.createVoiceState(),
				});
			}
		}

		let activeKeyFifths = initialKey?.fifths ?? 0;

		for (let barIndex = 0; barIndex < maxBars; barIndex++) {
			const measure = measures[barIndex]!;
			const primaryBar = track.staves[0]?.voices[0]?.bars[barIndex] ?? null;

			if (barIndex > 0 && primaryBar?.timeSignature) {
				writeTime(measure, primaryBar.timeSignature);
			}
			if (barIndex > 0 && primaryBar?.keySignature) {
				measure.setKey({
					fifths: primaryBar.keySignature.fifths,
					mode: primaryBar.keySignature.mode,
				});
				activeKeyFifths = primaryBar.keySignature.fifths;
			}
			if (primaryBar?.anacrusis) {
				measure.setAttribute("implicit", "yes");
			}
			if (primaryBar?.repeatStart) {
				measure.addBarline({
					location: "left",
					barStyle: "heavy-light",
					repeat: { direction: "forward" },
				});
			}
			if (primaryBar?.alternateEndings) {
				measure.addEnding({
					type: "start",
					number: primaryBar.alternateEndings,
				});
			}
			if (barIndex > 0 && primaryBar?.tempo && trackIndex === 0) {
				writeTempoDirection(
					measure,
					primaryBar.tempo,
					totalStaves > 1 ? "1" : undefined,
				);
			}
			if (primaryBar?.sectionMarker && trackIndex === 0) {
				measure.addDirection({
					words: primaryBar.sectionMarker,
					placement: "above",
					directive: true,
					staff: totalStaves > 1 ? "1" : undefined,
				});
			}

			if (barIndex > 0) {
				for (const staff of staves) {
					const barForStaff = staff.source.voices[0]?.bars[barIndex];
					if (barForStaff?.clef && !staff.isTab) {
						measure.setClef({
							sign: barForStaff.clef.sign,
							line: barForStaff.clef.line,
							...(barForStaff.clef.octaveChange !== null
								? { octaveChange: barForStaff.clef.octaveChange }
								: {}),
							...(totalStaves > 1 ? { staff: staff.staffId } : {}),
						});
					}
				}
			}

			for (const entry of staffVoices) {
				const bar = entry.sourceVoice.bars[barIndex] ?? null;
				this.writeVoiceBar(
					measure,
					track,
					entry.staff,
					entry.voiceId,
					entry.voiceIndex === 0 && entry.staff.isPrimaryView,
					bar,
					barIndex,
					activeKeyFifths,
					totalStaves,
					entry.state,
				);
			}

			if (primaryBar?.repeatEndCount != null) {
				measure.addBarline({
					location: "right",
					barStyle: "light-heavy",
					repeat: {
						direction: "backward",
						times: primaryBar.repeatEndCount,
					},
				});
			} else if (primaryBar?.doubleBar) {
				measure.addBarline({
					location: "right",
					barStyle: "light-light",
				});
			}
			if (primaryBar?.alternateEndings) {
				measure.addEnding({
					type: primaryBar.repeatEndCount != null ? "stop" : "discontinue",
					number: primaryBar.alternateEndings,
				});
			}
		}

		for (const entry of staffVoices) {
			if (entry.voiceIndex !== 0 || !entry.staff.isPrimaryView) {
				continue;
			}
			this.techniqueApplier.applyStaffLyrics(
				entry.staff.source,
				entry.state,
				maxBars,
			);
		}

		// Flush spanners after all notes and lyrics exist so span-number allocation indexes the part once.
		for (const entry of staffVoices) {
			for (const addSpan of entry.state.pendingSpans) {
				addSpan();
			}
			entry.state.pendingSpans.length = 0;
		}
	}

	private resolveConcreteStaves(track: AlphaTexTrack): ConcreteStaff[] {
		const logicalStaves =
			track.staves.length > 0
				? track.staves
				: [
						{
							mode: "auto" as const,
							clef: null,
							tuning: null,
							hasExplicitTuning: false,
							capo: 0,
							lyrics: [],
							voices: [{ bars: [] }],
						},
					];

		const concrete: ConcreteStaff[] = [];
		let staffNumber = 1;

		for (const staff of logicalStaves) {
			const hasTabNotes = staffHasTabNotes(staff);
			const effectiveTuning = staff.hasExplicitTuning
				? staff.tuning
				: hasTabNotes || staff.mode === "tabs" || staff.mode === "score-tabs"
					? this.pitchResolver.standardGuitarTuning()
					: null;
			const notationClef: AlphaTexClef =
				staff.clef && staff.clef.sign !== "TAB"
					? staff.clef
					: { sign: "G", line: 2, octaveChange: null };
			const tabClef: AlphaTexClef = {
				sign: "TAB",
				line: 5,
				octaveChange: null,
			};

			if (staff.mode === "score-tabs") {
				concrete.push({
					staffId: String(staffNumber++),
					source: staff,
					isTab: false,
					clef: notationClef,
					tuning: effectiveTuning,
					capo: staff.capo,
					includeStringFret: false,
					isPrimaryView: true,
				});
				concrete.push({
					staffId: String(staffNumber++),
					source: staff,
					isTab: true,
					clef: tabClef,
					tuning: effectiveTuning ?? this.pitchResolver.standardGuitarTuning(),
					capo: staff.capo,
					includeStringFret: true,
					isPrimaryView: false,
				});
			} else if (staff.mode === "tabs") {
				concrete.push({
					staffId: String(staffNumber++),
					source: staff,
					isTab: true,
					clef: tabClef,
					tuning: effectiveTuning ?? this.pitchResolver.standardGuitarTuning(),
					capo: staff.capo,
					includeStringFret: true,
					isPrimaryView: true,
				});
			} else if (staff.mode === "score") {
				concrete.push({
					staffId: String(staffNumber++),
					source: staff,
					isTab: false,
					clef: notationClef,
					tuning: effectiveTuning,
					capo: staff.capo,
					includeStringFret: hasTabNotes,
					isPrimaryView: true,
				});
			} else {
				const explicitNonTabClef =
					staff.clef !== null && staff.clef.sign !== "TAB";
				const useTab =
					!explicitNonTabClef &&
					(hasTabNotes ||
						staff.clef?.sign === "TAB" ||
						(staff.hasExplicitTuning && staff.tuning !== null));
				concrete.push({
					staffId: String(staffNumber++),
					source: staff,
					isTab: useTab,
					clef: useTab ? tabClef : notationClef,
					tuning: effectiveTuning,
					capo: staff.capo,
					includeStringFret: hasTabNotes || useTab,
					isPrimaryView: true,
				});
			}
		}

		return concrete;
	}

	private writeStaffInitialAttributes(
		measure: Measure,
		staff: ConcreteStaff,
		totalStaves: number,
	): void {
		const staffOpt = totalStaves > 1 ? staff.staffId : undefined;
		measure.setClef({
			sign: staff.clef.sign,
			line: staff.clef.line,
			...(staff.clef.octaveChange !== null
				? { octaveChange: staff.clef.octaveChange }
				: {}),
			...(staffOpt ? { staff: staffOpt } : {}),
		});

		if (staff.isTab && staff.tuning) {
			const details = measure.getOrCreateStaffDetails(staffOpt);
			details.setStaffLines(staff.tuning.length);
			// MusicXML numbers <staff-tuning> from the bottom line (lowest string) upward.
			details.setStaffTunings(
				[...staff.tuning]
					.reverse()
					.map((pitch) =>
						pitch.alter !== 0
							? { step: pitch.step, alter: pitch.alter, octave: pitch.octave }
							: { step: pitch.step, octave: pitch.octave },
					),
			);
			if (staff.capo > 0) {
				details.setCapo(staff.capo);
			}
		} else if (!staff.isTab && staff.capo > 0) {
			const details = measure.getOrCreateStaffDetails(staffOpt);
			details.setCapo(staff.capo);
		}
	}

	private writeVoiceBar(
		measure: Measure,
		track: AlphaTexTrack,
		staff: ConcreteStaff,
		voiceId: string,
		emitBeatDirections: boolean,
		bar: AlphaTexBar | null,
		barIndex: number,
		keyFifths: number,
		totalStaves: number,
		state: VoiceRenderState,
	): void {
		if (!bar || bar.beats.length === 0) {
			measure.addVoice(voiceId, staff.staffId);
			return;
		}

		const voice = measure.getOrCreateVoice(voiceId, { staff: staff.staffId });
		const staffOpt = totalStaves > 1 ? staff.staffId : undefined;
		const tupletBeats: Array<{
			note: Note;
			ratio: AlphaTexTupletRatio | null;
		}> = [];
		const lyricTargets: Note[] = [];
		const useOnsetAlignment = voiceId !== "1";
		let onsetBeats = 0;

		for (const beat of bar.beats) {
			if (emitBeatDirections) {
				this.writeBeatDirections(
					measure,
					track,
					beat,
					staffOpt,
					useOnsetAlignment ? onsetBeats : undefined,
				);
			}

			const durationSpec: DurationSpec = {
				type: beat.duration,
				...(beat.effects.dots > 0 ? { dots: beat.effects.dots } : {}),
				...(beat.effects.tuplet
					? {
							timeModification: {
								actual: beat.effects.tuplet.actualNotes,
								normal: beat.effects.tuplet.normalNotes,
							},
						}
					: {}),
			};

			let leadNote: Note;
			if (beat.isRest) {
				leadNote = voice.addRest(durationSpec);
				if (beat.effects.fermata) {
					leadNote.setFermata("upright", beat.effects.fermata);
				}
				// Silence interrupts any outgoing hammer-on, pull-off, or slide chain.
				state.pendingLinks = [];
			} else {
				const resolved = beat.notes.map((astNote) =>
					this.resolveNotePitchAndFret(astNote, staff, keyFifths, state),
				);
				const pitches = resolved.map((item) => item.pitch);
				const createdNotes =
					pitches.length === 1
						? [voice.addNote({ ...pitches[0]!, ...durationSpec })]
						: voice.addChord(pitches, durationSpec).notes;
				leadNote = createdNotes[0]!;

				const nextPending: PendingNoteLink[] = [];
				let allTiedContinuation = true;

				for (let index = 0; index < createdNotes.length; index++) {
					const mNote = createdNotes[index]!;
					const astNote = beat.notes[index]!;
					const info = resolved[index]!;

					if (!astNote.isTiedFromPrevious && !astNote.effects.tie) {
						allTiedContinuation = false;
					}

					if (
						staff.includeStringFret &&
						info.string !== null &&
						info.fret !== null
					) {
						mNote.setStringFret({ string: info.string, fret: info.fret });
					}

					this.techniqueApplier.applyNoteAndBeatEffects(
						mNote,
						astNote,
						beat,
						info.midi,
						info.string,
						state,
						nextPending,
					);

					if (info.string !== null && info.fret !== null) {
						state.lastByString.set(info.string, {
							note: mNote,
							fret: info.fret,
							pitch: info.pitch,
						});
					}
				}

				state.lastLead = { note: leadNote, pitch: resolved[0]!.pitch };
				state.pendingLinks = nextPending;

				if (!allTiedContinuation) {
					lyricTargets.push(leadNote);
				}
				if (beat.effects.lyric !== null && emitBeatDirections) {
					leadNote.setLyric({
						verse: "1",
						text: beat.effects.lyric,
						syllabic: "single",
					});
				}
			}

			tupletBeats.push({ note: leadNote, ratio: beat.effects.tuplet });
			onsetBeats += beatDurationQuarterNotes(beat);
		}

		state.lyricTargetsByBar.set(barIndex, lyricTargets);
		this.techniqueApplier.applyTupletBrackets(tupletBeats, state);
	}

	private writeBeatDirections(
		measure: Measure,
		track: AlphaTexTrack,
		beat: AlphaTexBeat,
		staffOpt: string | undefined,
		onset: number | undefined,
	): void {
		if (beat.effects.chordName !== null) {
			const harmonySpec = this.harmonyParser.parse(
				beat.effects.chordName,
				staffOpt,
			);
			if (harmonySpec) {
				const harmony = measure.addHarmony({
					...harmonySpec,
					...(onset !== undefined ? { onset } : {}),
				});
				const chordDef = track.chords.get(beat.effects.chordName);
				if (chordDef) {
					harmony.setFrame(buildChordFrame(chordDef));
				}
			}
		}
		if (beat.effects.text !== null) {
			measure.addDirection({
				words: beat.effects.text,
				placement: "above",
				...(staffOpt ? { staff: staffOpt } : {}),
				...(onset !== undefined ? { onset } : {}),
			});
		}
		if (beat.effects.dynamics !== null) {
			measure.addDirection({
				dynamics: [beat.effects.dynamics],
				placement: "below",
				...(staffOpt ? { staff: staffOpt } : {}),
				...(onset !== undefined ? { onset } : {}),
			});
		}
		if (beat.effects.tempo !== null) {
			writeTempoDirection(measure, beat.effects.tempo, staffOpt, onset);
		}
	}

	private resolveNotePitchAndFret(
		astNote: AlphaTexNote,
		staff: ConcreteStaff,
		keyFifths: number,
		state: VoiceRenderState,
	): {
		pitch: PitchSpec;
		midi: number;
		string: number | null;
		fret: number | null;
	} {
		if (astNote.kind === "pitched" && astNote.pitch) {
			const midi = this.pitchResolver.pitchToMidi(astNote.pitch);
			return { pitch: astNote.pitch, midi, string: null, fret: null };
		}

		const tuning = staff.tuning ?? this.pitchResolver.standardGuitarTuning();
		const stringNum = astNote.string ?? 1;
		const openString = tuning[stringNum - 1];
		if (!openString) {
			throw new Error(
				`alphaTex: string ${stringNum} exceeds tuning length (${tuning.length})`,
			);
		}

		if (astNote.isTiedFromPrevious) {
			const prev = state.lastByString.get(stringNum);
			if (prev) {
				return {
					pitch: prev.pitch,
					midi: this.pitchResolver.pitchToMidi(prev.pitch),
					string: stringNum,
					fret: prev.fret,
				};
			}
		}

		const fret = astNote.fret ?? 0;
		const midi = openString.midi + staff.capo + fret;
		const pitch = this.pitchResolver.midiToPitch(midi, keyFifths);
		return { pitch, midi, string: stringNum, fret };
	}
}

interface ConcreteStaff {
	readonly staffId: string;
	readonly source: AlphaTexStaff;
	readonly isTab: boolean;
	readonly clef: AlphaTexClef;
	readonly tuning: AlphaTexTuningPitch[] | null;
	readonly capo: number;
	readonly includeStringFret: boolean;
	/** Only the primary MusicXML staff of a logical staff carries score-level lyrics/chords/directions. */
	readonly isPrimaryView: boolean;
}

function computeMaxBars(ast: AlphaTexScore): number {
	let maxBars = 1;
	for (const track of ast.tracks) {
		for (const staff of track.staves) {
			for (const voice of staff.voices) {
				if (voice.bars.length > maxBars) {
					maxBars = voice.bars.length;
				}
			}
		}
	}
	return maxBars;
}

function staffHasTabNotes(staff: AlphaTexStaff): boolean {
	for (const voice of staff.voices) {
		for (const bar of voice.bars) {
			for (const beat of bar.beats) {
				if (beat.notes.some((note) => note.kind === "tab")) {
					return true;
				}
			}
		}
	}
	return false;
}

function writeTime(measure: Measure, ts: AlphaTexTimeSignature): void {
	measure.setTime({
		beats: ts.beats,
		beatType: ts.beatType,
		...(ts.symbol ? { symbol: ts.symbol } : {}),
	});
}

function writeTempoDirection(
	measure: Measure,
	tempo: AlphaTexTempo,
	staff?: string,
	onset?: number,
): void {
	measure.addDirection({
		metronome: { beatUnit: "quarter", perMinute: tempo.bpm },
		tempo: tempo.bpm,
		...(tempo.label !== null ? { words: tempo.label } : {}),
		placement: "above",
		...(staff ? { staff } : {}),
		...(onset !== undefined ? { onset } : {}),
	});
}

function beatDurationQuarterNotes(beat: AlphaTexBeat): number {
	const baseByType: Readonly<Record<string, number>> = {
		whole: 4,
		half: 2,
		quarter: 1,
		eighth: 0.5,
		"16th": 0.25,
		"32nd": 0.125,
		"64th": 0.0625,
	};
	let value = baseByType[beat.duration] ?? 1;
	if (beat.effects.dots === 1) {
		value *= 1.5;
	} else if (beat.effects.dots === 2) {
		value *= 1.75;
	}
	if (beat.effects.tuplet) {
		value *= beat.effects.tuplet.normalNotes / beat.effects.tuplet.actualNotes;
	}
	return value;
}

function buildChordFrame(def: AlphaTexChordDef): FrameSpec {
	const fretted = def.frets.filter(
		(fret): fret is number => fret !== null && fret > 0,
	);
	const minFret = fretted.length > 0 ? Math.min(...fretted) : 1;
	const maxFret = fretted.length > 0 ? Math.max(...fretted) : 4;
	const firstFret = maxFret > 4 ? minFret : undefined;
	const fretSpan = Math.max(4, maxFret - (firstFret ?? 1) + 1);
	const notes = def.frets.flatMap((fret, index) =>
		fret === null ? [] : [{ string: index + 1, fret }],
	);
	return {
		strings: def.frets.length,
		frets: fretSpan,
		...(firstFret !== undefined ? { firstFret } : {}),
		notes,
	};
}
