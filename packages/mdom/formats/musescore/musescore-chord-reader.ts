import type { LyricSpec, Syllabic } from "../../lyric";
import type { MElement } from "../../m-element";
import type { Measure } from "../../measure";
import type { Note, NoteheadValue, NoteType, PitchSpec } from "../../note";
import type { Part } from "../../part";
import type { StaffTuningSpec } from "../../staff-details";
import { stripMuseScoreMarkup } from "./musescore-archive";
import type { MuseScoreOptions } from "./musescore-options";
import {
	type MuseScoreSpanners,
	type RecordedNote,
	readRelativeLocation,
} from "./musescore-spanners";
import {
	accidentalFromMuseScore,
	articulationFromMuseScore,
	type ClefSpec,
	dotMultiplier,
	durationFromMuseScore,
	type Fraction,
	fraction,
	fractionToNumber,
	mulFraction,
	noteheadFromMuseScore,
	percussionDisplayFromLine,
	writtenPitchFromMuseScore,
	ZERO_FRACTION,
} from "./musescore-tables";

/**
 * Reads MuseScore `<Chord>` and `<Note>` elements into a voice, applying
 * pitches, accidentals, grace flags, tablature strings/frets, percussion
 * drumset mappings, articulations, lyrics, and tie/slur endpoints.
 */
export class MuseScoreChordReader {
	constructor(
		private readonly spanners: MuseScoreSpanners,
		private readonly opts: MuseScoreOptions = {},
	) {}

	readChord(
		voice: ReturnType<Measure["getOrCreateVoice"]>,
		chordEl: MElement,
		part: Part,
		partDef: PartDefinition,
		staffDef: StaffDefinition,
		measureIndex: number,
		voiceIndex: number,
		pos: Fraction,
		tupletStack: ActiveTuplet[],
		pendingFermata: { type: "upright" | "inverted" } | null,
		pendingSlurStarts: ReadonlyArray<{
			next: ReturnType<typeof readRelativeLocation>;
			legacyId: string | null;
		}>,
		pendingLegacySlurEnds: readonly string[],
	): Fraction {
		const noteEls = chordEl.childrenNamed("Note");
		if (noteEls.length === 0) {
			return ZERO_FRACTION;
		}
		const graceInfo = detectGraceNote(chordEl);
		const durType = chordEl.child("durationType")?.text?.trim() ?? "quarter";
		const info =
			durationFromMuseScore(durType) ??
			(graceInfo ? durationFromMuseScore(graceInfo.defaultType) : null);
		if (!info) {
			reportUnsupportedMuseScore(`note duration "${durType}"`, this.opts);
			return ZERO_FRACTION;
		}
		const dots = graceInfo ? 0 : parseIntText(chordEl.child("dots")?.text, 0);
		const timeModification = graceInfo
			? undefined
			: activeTimeModification(tupletStack);

		const isPercussion =
			staffDef.group === "percussion" || partDef.isPercussion;
		const pitches: PitchSpec[] = noteEls.map((noteEl) => {
			if (isPercussion) {
				// Placeholder replaced with <unpitched> immediately after chord creation.
				return { step: "C", octave: 4 };
			}
			const midi = parseIntText(noteEl.child("pitch")?.text, 60);
			const tpcText = noteEl.child("tpc")?.text;
			const tpc2Text = noteEl.child("tpc2")?.text;
			const tpc =
				tpcText !== null && tpcText !== undefined
					? parseIntText(tpcText, 14)
					: null;
			const tpc2 =
				tpc2Text !== null && tpc2Text !== undefined
					? parseIntText(tpc2Text, 14)
					: null;
			return writtenPitchFromMuseScore(
				midi,
				tpc,
				tpc2,
				partDef.transposeChromatic,
			);
		});

		const createdNotes: Note[] =
			pitches.length === 1
				? [
						voice.addNote({
							...pitches[0]!,
							type: info.type,
							dots: dots > 0 ? dots : undefined,
							timeModification,
							onset: fractionToNumber(pos),
						}),
					]
				: voice.addChord(pitches, {
						type: info.type,
						dots: dots > 0 ? dots : undefined,
						timeModification,
						onset: fractionToNumber(pos),
					}).notes;

		if (graceInfo) {
			for (const note of createdNotes) {
				note.convertToGrace();
				if (graceInfo.slash) {
					note.child("grace")?.setAttribute("slash", "yes");
				}
			}
		}

		const leadNote = createdNotes[0]!;
		const stemDir = chordEl.child("StemDirection")?.text?.trim().toLowerCase();
		const hasChordSlurPrev = chordEl
			.childrenNamed("Spanner")
			.some(
				(spanner) =>
					spanner.getAttribute("type") === "Slur" &&
					spanner.child("prev") !== null,
			);

		for (const [noteIdx, note] of createdNotes.entries()) {
			const noteEl = noteEls[noteIdx]!;
			this.applyNoteAttributes(
				note,
				noteEl,
				part,
				partDef,
				staffDef,
				isPercussion,
				stemDir,
			);
			const midi = parseIntText(noteEl.child("pitch")?.text, -1);
			const hasTiePrev = noteEl
				.childrenNamed("Spanner")
				.some(
					(spanner) =>
						spanner.getAttribute("type") === "Tie" &&
						spanner.child("prev") !== null,
				);
			const recorded: RecordedNote = {
				note,
				partIndex: partDef.index,
				localStaff: staffDef.localStaff,
				globalStaffId: staffDef.globalId,
				measureIndex,
				voiceIndex,
				onset: pos,
				noteIndexInChord: noteIdx,
				midiPitch: midi >= 0 ? midi : null,
				isChordLead: noteIdx === 0,
				hasTiePrev,
				hasSlurPrev: noteIdx === 0 && hasChordSlurPrev,
			};
			this.spanners.recordNote(recorded);
			this.collectNoteSpanners(
				recorded,
				noteEl,
				chordEl,
				noteIdx,
				pendingSlurStarts,
				pendingLegacySlurEnds,
			);
		}

		this.readChordArticulations(leadNote, chordEl);
		if (pendingFermata) {
			leadNote.setFermata(pendingFermata.type);
		}
		this.readChordLyrics(leadNote, chordEl);

		if (!graceInfo) {
			recordTupletNote(tupletStack, leadNote);
			return effectiveDuration(info.quarterFraction, dots, tupletStack);
		}
		return ZERO_FRACTION;
	}

	private applyNoteAttributes(
		note: Note,
		noteEl: MElement,
		part: Part,
		partDef: PartDefinition,
		staffDef: StaffDefinition,
		isPercussion: boolean,
		stemDir: string | undefined,
	): void {
		if (partDef.staves.length > 1) {
			note.setStaff(String(staffDef.localStaff));
		}
		if (stemDir === "up" || stemDir === "down") {
			note.setStem(stemDir);
		}
		const midi = parseIntText(noteEl.child("pitch")?.text, -1);
		if (isPercussion && midi >= 0) {
			const drum = partDef.drums.get(midi) ??
				DEFAULT_GM_DRUMS[midi] ?? {
					pitch: midi,
					line: 4,
					head: "normal" as NoteheadValue,
					name: `Drum ${midi}`,
					stem: null,
				};
			const instId = this.ensureDrumInstrument(part, partDef, drum);
			note.setUnpitched(percussionDisplayFromLine(drum.line));
			note.setInstrumentIds([instId]);
			const noteHeadText = noteEl.child("head")?.text;
			const headValue =
				(noteHeadText ? noteheadFromMuseScore(noteHeadText) : null) ??
				drum.head;
			if (headValue !== "normal") {
				note.setNotehead({ value: headValue });
			}
			if (!stemDir && drum.stem) {
				note.setStem(drum.stem);
			}
		} else {
			const headText = noteEl.child("head")?.text;
			const mappedHead = headText ? noteheadFromMuseScore(headText) : null;
			if (mappedHead && mappedHead !== "normal") {
				note.setNotehead({ value: mappedHead });
			}
		}

		const accEl = noteEl.child("Accidental");
		const accSubtype = accEl?.child("subtype")?.text;
		if (accSubtype) {
			const mappedAcc = accidentalFromMuseScore(accSubtype);
			if (mappedAcc) {
				const role = accEl?.child("role")?.text?.trim();
				const bracket = accEl?.child("bracket")?.text?.trim();
				note.setAccidental(mappedAcc, {
					cautionary: role === "1" || undefined,
					parentheses: bracket === "1" || undefined,
				});
			}
		}

		// MuseScore numbers strings 0-based top-down; MusicXML numbers them 1-based.
		const msStringText = noteEl.child("string")?.text;
		const msFretText = noteEl.child("fret")?.text;
		if (
			msStringText !== null &&
			msStringText !== undefined &&
			msFretText !== null &&
			msFretText !== undefined
		) {
			const msString = parseIntText(msStringText, -1);
			const msFret = parseIntText(msFretText, -1);
			if (msString >= 0 && msFret >= 0) {
				note.setStringFret({ string: msString + 1, fret: msFret });
			}
		}
	}

	private collectNoteSpanners(
		recorded: RecordedNote,
		noteEl: MElement,
		chordEl: MElement,
		noteIdx: number,
		pendingSlurStarts: ReadonlyArray<{
			next: ReturnType<typeof readRelativeLocation>;
			legacyId: string | null;
		}>,
		pendingLegacySlurEnds: readonly string[],
	): void {
		for (const spanner of noteEl.childrenNamed("Spanner")) {
			if (
				spanner.getAttribute("type") === "Tie" &&
				spanner.child("Tie") !== null
			) {
				this.spanners.addTie({
					start: recorded,
					next: readRelativeLocation(spanner.child("next")?.child("location")),
					legacyId: null,
				});
			}
		}
		const legacyTie = noteEl.child("Tie");
		if (legacyTie?.getAttribute("id")) {
			this.spanners.addTie({
				start: recorded,
				next: null,
				legacyId: legacyTie.getAttribute("id"),
			});
		}
		for (const endSpanner of noteEl.childrenNamed("endSpanner")) {
			const id = endSpanner.getAttribute("id");
			if (id) {
				this.spanners.addLegacyTieEnd(id, recorded);
			}
		}

		if (noteIdx === 0) {
			for (const pending of pendingSlurStarts) {
				this.spanners.addSlur({
					start: recorded,
					next: pending.next,
					legacyId: pending.legacyId,
				});
			}
			for (const legacyEndId of pendingLegacySlurEnds) {
				this.spanners.addLegacySlurEnd(legacyEndId, recorded);
			}
			for (const spanner of chordEl.childrenNamed("Spanner")) {
				if (
					spanner.getAttribute("type") === "Slur" &&
					spanner.child("Slur") !== null
				) {
					this.spanners.addSlur({
						start: recorded,
						next: readRelativeLocation(
							spanner.child("next")?.child("location"),
						),
						legacyId: null,
					});
				}
			}
		}
	}

	private readChordArticulations(leadNote: Note, chordEl: MElement): void {
		for (const articEl of chordEl.childrenNamed("Articulation")) {
			const subtype = articEl.child("subtype")?.text;
			if (!subtype) {
				continue;
			}
			const mapped = articulationFromMuseScore(subtype);
			if (!mapped) {
				continue;
			}
			if (mapped.kind === "articulation") {
				for (const name of mapped.names) {
					leadNote.addArticulation(name, { placement: mapped.placement });
				}
			} else if (mapped.kind === "bowing") {
				leadNote.setBowing(mapped.names[0] as "up" | "down");
			} else if (mapped.kind === "harmonic") {
				leadNote.setHarmonic({ kind: "natural" });
			}
		}
	}

	private readChordLyrics(leadNote: Note, chordEl: MElement): void {
		for (const lyricEl of chordEl.childrenNamed("Lyrics")) {
			const text = stripMuseScoreMarkup(lyricEl.child("text"));
			if (!text) {
				continue;
			}
			const verseNo = parseIntText(lyricEl.child("no")?.text, 0);
			const verse = String(verseNo + 1);
			const rawSyllabic = lyricEl.child("syllabic")?.text?.trim();
			const syllabic: Syllabic =
				rawSyllabic === "begin" ||
				rawSyllabic === "middle" ||
				rawSyllabic === "end" ||
				rawSyllabic === "single"
					? rawSyllabic
					: "single";
			const hasExtend =
				lyricEl.child("ticks") !== null || lyricEl.child("ticks_f") !== null;
			const spec: LyricSpec = {
				verse,
				text,
				syllabic,
				extend: hasExtend ? "start" : undefined,
			};
			leadNote.setLyric(spec);
		}
	}

	private ensureDrumInstrument(
		part: Part,
		partDef: PartDefinition,
		drum: DrumDefinition,
	): string {
		const id = `${part.id}-I${drum.pitch + 1}`;
		if (!partDef.declaredDrums.has(drum.pitch)) {
			partDef.declaredDrums.add(drum.pitch);
			part.addInstrument({ id, name: drum.name });
			part.setMidiInstrument(id, {
				channel: 10,
				program: 1,
				unpitched: drum.pitch + 1,
			});
		}
		return id;
	}
}

export interface DrumDefinition {
	readonly pitch: number;
	readonly line: number;
	readonly head: NoteheadValue;
	readonly name: string;
	readonly stem: "up" | "down" | null;
}

export interface StaffDefinition {
	readonly globalId: number;
	readonly partIndex: number;
	readonly localStaff: number;
	readonly group: "pitched" | "tablature" | "percussion";
	readonly lines: number | null;
	readonly defaultClef: ClefSpec | null;
}

export interface PartDefinition {
	readonly index: number;
	readonly name: string;
	readonly abbreviation: string | null;
	readonly staves: StaffDefinition[];
	readonly transposeDiatonic: number;
	readonly transposeChromatic: number;
	readonly stringTunings: StaffTuningSpec[];
	readonly isPercussion: boolean;
	readonly drums: ReadonlyMap<number, DrumDefinition>;
	readonly midiProgram: number | null;
	readonly midiChannel: number | null;
	readonly declaredDrums: Set<number>;
}

export interface ActiveTuplet {
	readonly actualNotes: number;
	readonly normalNotes: number;
	readonly normalType: NoteType | null;
	firstNote: Note | null;
	lastNote: Note | null;
}

export function reportUnsupportedMuseScore(
	feature: string,
	opts: MuseScoreOptions,
): void {
	if (opts.unsupported !== "omit") {
		throw new Error(
			`MuseScore import does not support ${feature}. Use { unsupported: 'omit' } to omit it.`,
		);
	}
	opts.events?.dispatch("unsupported", feature);
}

export function activeTimeModification(
	tupletStack: readonly ActiveTuplet[],
): { actual: number; normal: number; normalType?: NoteType } | undefined {
	if (tupletStack.length === 0) {
		return undefined;
	}
	let actual = 1;
	let normal = 1;
	for (const tuplet of tupletStack) {
		actual *= tuplet.actualNotes;
		normal *= tuplet.normalNotes;
	}
	const innermost = tupletStack.at(-1)!;
	return innermost.normalType
		? { actual, normal, normalType: innermost.normalType }
		: { actual, normal };
}

export function effectiveDuration(
	baseQuarterFraction: Fraction,
	dots: number,
	tupletStack: readonly ActiveTuplet[],
): Fraction {
	let result = mulFraction(baseQuarterFraction, dotMultiplier(dots));
	for (const tuplet of tupletStack) {
		result = mulFraction(
			result,
			fraction(tuplet.normalNotes, tuplet.actualNotes),
		);
	}
	return result;
}

export function recordTupletNote(
	tupletStack: ActiveTuplet[],
	note: Note,
): void {
	for (const tuplet of tupletStack) {
		if (tuplet.firstNote === null) {
			tuplet.firstNote = note;
		}
		tuplet.lastNote = note;
	}
}

export function parseIntText(
	text: string | null | undefined,
	fallback: number,
): number {
	if (text == null || text.trim() === "") {
		return fallback;
	}
	const parsed = Number.parseInt(text.trim(), 10);
	return Number.isNaN(parsed) ? fallback : parsed;
}

const DEFAULT_GM_DRUMS: Readonly<Record<number, DrumDefinition>> = {
	35: {
		pitch: 35,
		line: 7,
		head: "normal",
		name: "Acoustic Bass Drum",
		stem: "down",
	},
	36: {
		pitch: 36,
		line: 7,
		head: "normal",
		name: "Bass Drum 1",
		stem: "down",
	},
	38: {
		pitch: 38,
		line: 3,
		head: "normal",
		name: "Acoustic Snare",
		stem: "up",
	},
	40: {
		pitch: 40,
		line: 3,
		head: "normal",
		name: "Electric Snare",
		stem: "up",
	},
	42: { pitch: 42, line: -1, head: "x", name: "Closed Hi-Hat", stem: "up" },
	44: { pitch: 44, line: 9, head: "x", name: "Pedal Hi-Hat", stem: "down" },
	46: { pitch: 46, line: -1, head: "x", name: "Open Hi-Hat", stem: "up" },
	49: { pitch: 49, line: -2, head: "x", name: "Crash Cymbal 1", stem: "up" },
	51: { pitch: 51, line: 0, head: "x", name: "Ride Cymbal 1", stem: "up" },
};

function detectGraceNote(
	chordEl: MElement,
): { slash: boolean; defaultType: string } | null {
	if (chordEl.child("acciaccatura") !== null) {
		return { slash: true, defaultType: "eighth" };
	}
	if (chordEl.child("appoggiatura") !== null) {
		return { slash: false, defaultType: "eighth" };
	}
	if (chordEl.child("grace4") !== null) {
		return { slash: false, defaultType: "quarter" };
	}
	if (chordEl.child("grace8after") !== null) {
		return { slash: false, defaultType: "eighth" };
	}
	if (
		chordEl.child("grace16") !== null ||
		chordEl.child("grace16after") !== null
	) {
		return { slash: false, defaultType: "16th" };
	}
	if (
		chordEl.child("grace32") !== null ||
		chordEl.child("grace32after") !== null
	) {
		return { slash: false, defaultType: "32nd" };
	}
	return null;
}
