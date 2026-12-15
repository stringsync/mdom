import type { BarlineSpec } from "../../barline";
import { Direction } from "../../direction";
import type { HarmonySpec } from "../../harmony";
import type { Syllabic } from "../../lyric";
import { MElement } from "../../m-element";
import type { Measure } from "../../measure";
import type { Note, NoteType } from "../../note";
import type { Part } from "../../part";
import { Rehearsal } from "../../rehearsal";
import type { ChordProTempo, ChordProTimeSignature } from "./chord-pro-chord";
import type { ChordProLimits } from "./chord-pro-options";
import type { ChordProBarlineToken } from "./chord-pro-scanner";

/**
 * Emits slash-notation measures, signatures, rehearsal/words directions, barlines,
 * and bounded harmonies onto a {@link Part} using only `MDocument` public APIs.
 */
export class ChordProMeasureWriter {
	currentTime: ChordProTimeSignature = { beats: 4, beatType: 4 };
	pendingKey: {
		readonly fifths: number;
		readonly mode: "major" | "minor";
	} | null = null;
	pendingTime: ChordProTimeSignature | null = null;
	pendingTempo: ChordProTempo | null = null;
	pendingCapo: number | null = null;
	private pendingMarkers: ChordProMarker[] = [];
	private slashActive = false;
	private measureRepeatActive = false;
	private emittedMeasures = 0;
	private emittedHarmonies = 0;

	constructor(
		private readonly part: Part,
		private readonly limits: ChordProLimits,
	) {}

	get measureCount(): number {
		return this.emittedMeasures;
	}

	queueMarker(marker: ChordProMarker): void {
		this.pendingMarkers.push(marker);
	}

	finalize(): void {
		if (this.emittedMeasures === 0) {
			const measure = this.openMeasure("slash");
			this.fillBeatSlashes(measure);
		} else if (this.pendingMarkers.length > 0) {
			this.flushPendingMarkers(this.part.measures.at(-1)!);
		}
	}

	openMeasure(mode: "slash" | "repeat"): Measure {
		this.emittedMeasures += 1;
		if (this.emittedMeasures > this.limits.maxMeasures) {
			throw new Error(
				`ChordPro input exceeds maximum measure count of ${this.limits.maxMeasures}`,
			);
		}
		const measure = this.part.addMeasure();
		if (this.emittedMeasures === 1) {
			measure.setDivisions(divisionsForBeatType(this.currentTime.beatType));
			measure.setClef({ sign: "G", line: 2 });
			measure.setTime(this.currentTime);
			this.pendingTime = null;
		} else if (this.pendingTime !== null) {
			measure.setTime(this.pendingTime);
			this.pendingTime = null;
		}
		if (this.pendingKey !== null) {
			measure.setKey(this.pendingKey);
			this.pendingKey = null;
		}
		if (this.pendingCapo !== null) {
			measure.getOrCreateStaffDetails().setCapo(this.pendingCapo);
			this.pendingCapo = null;
		}
		this.syncMeasureStyle(measure, mode);
		if (this.pendingTempo !== null) {
			measure.addDirection({
				metronome: {
					beatUnit: this.pendingTempo.beatUnit,
					dots: this.pendingTempo.dots,
					perMinute: String(this.pendingTempo.perMinute),
				},
				tempo: this.pendingTempo.soundTempo,
				placement: "above",
				directive: true,
			});
			this.pendingTempo = null;
		}
		this.flushPendingMarkers(measure);
		return measure;
	}

	fillBeatSlashes(
		measure: Measure,
		chordsByBeat?: ReadonlyMap<number, HarmonySpec>,
		lyricsByBeat?: ReadonlyMap<
			number,
			{ readonly text: string; readonly syllabic: Syllabic }
		>,
		annotationsByBeat?: ReadonlyMap<number, string>,
	): Note[] {
		const voice = measure.getOrCreateVoice("1");
		const noteType = noteTypeForBeatType(this.currentTime.beatType);
		const notes: Note[] = [];
		for (let beat = 0; beat < this.currentTime.beats; beat++) {
			const annotation = annotationsByBeat?.get(beat);
			if (annotation !== undefined) {
				measure.addDirection({ words: annotation, placement: "above" });
			}
			const harmony = chordsByBeat?.get(beat);
			if (harmony !== undefined) {
				this.addHarmony(measure, harmony);
			}
			const note = voice.addUnpitched({
				step: "B",
				octave: 4,
				type: noteType,
			});
			note.setNotehead({ value: "slash" });
			const lyric = lyricsByBeat?.get(beat);
			if (lyric !== undefined) {
				note.setLyric({ text: lyric.text, syllabic: lyric.syllabic });
			}
			notes.push(note);
		}
		return notes;
	}

	addHarmony(measure: Measure, spec: HarmonySpec): void {
		this.emittedHarmonies += 1;
		if (this.emittedHarmonies > this.limits.maxHarmonies) {
			throw new Error(
				`ChordPro input exceeds maximum harmony count of ${this.limits.maxHarmonies}`,
			);
		}
		measure.addHarmony(spec);
	}

	applyOpenBarline(measure: Measure, token: ChordProBarlineToken | null): void {
		if (token === null || token === "|") {
			return;
		}
		const spec: BarlineSpec | null =
			token === "|:"
				? {
						location: "left",
						barStyle: "heavy-light",
						repeat: { direction: "forward" },
					}
				: token === "||"
					? { location: "left", barStyle: "light-light" }
					: null;
		if (spec !== null) {
			measure.addBarline(spec);
		}
	}

	applyCloseBarline(
		measure: Measure,
		token: ChordProBarlineToken | null,
	): void {
		if (token === null || token === "|") {
			return;
		}
		const spec: BarlineSpec | null =
			token === ":|"
				? {
						location: "right",
						barStyle: "light-heavy",
						repeat: { direction: "backward" },
					}
				: token === "||"
					? { location: "right", barStyle: "light-light" }
					: token === "|."
						? { location: "right", barStyle: "light-heavy" }
						: null;
		if (spec !== null) {
			measure.addBarline(spec);
		}
	}

	barBeats(): number {
		return (this.currentTime.beats * 4) / this.currentTime.beatType;
	}

	divisionsForSlots(slots: number): number {
		return divisionsForBeatType(this.currentTime.beatType) * slots;
	}

	attachLyric(note: Note, text: string, syllabic: Syllabic): void {
		const existing = note.lyrics.find((lyric) => lyric.verse === "1");
		if (existing) {
			note.setLyric({
				text: `${existing.syllable} ${text}`,
				syllabic: "single",
			});
			return;
		}
		note.setLyric({ text, syllabic });
	}

	private syncMeasureStyle(measure: Measure, mode: "slash" | "repeat"): void {
		if (mode === "slash") {
			if (this.measureRepeatActive) {
				measure.addMeasureStyle({ kind: "measure-repeat", type: "stop" });
				this.measureRepeatActive = false;
			}
			if (!this.slashActive) {
				measure.addMeasureStyle({
					kind: "slash",
					type: "start",
					useStems: false,
				});
				this.slashActive = true;
			}
			return;
		}
		if (this.slashActive) {
			measure.addMeasureStyle({ kind: "slash", type: "stop" });
			this.slashActive = false;
		}
		if (!this.measureRepeatActive) {
			measure.addMeasureStyle({
				kind: "measure-repeat",
				type: "start",
				count: 1,
			});
			this.measureRepeatActive = true;
		}
	}

	private flushPendingMarkers(measure: Measure): void {
		for (const marker of this.pendingMarkers) {
			if (marker.kind === "rehearsal") {
				appendRehearsal(measure, marker.text);
			} else {
				measure.addDirection({
					words: marker.italic
						? { text: marker.text, fontStyle: "italic" }
						: marker.text,
					placement: "above",
				});
			}
		}
		this.pendingMarkers = [];
	}
}

/** Pending rehearsal or text direction attached to the next measure. */
export type ChordProMarker =
	| { readonly kind: "rehearsal"; readonly text: string }
	| {
			readonly kind: "words";
			readonly text: string;
			readonly italic?: boolean;
	  };

function appendRehearsal(measure: Measure, text: string): Direction {
	const direction = new Direction();
	direction.setPlacement("above");
	const type = new MElement("direction-type");
	const rehearsal = new Rehearsal();
	rehearsal.setAttribute("enclosure", "rectangle");
	rehearsal.setText(text);
	type.append(rehearsal);
	direction.append(type);
	measure.append(direction);
	return direction;
}

function noteTypeForBeatType(beatType: number): NoteType {
	switch (beatType) {
		case 1:
			return "whole";
		case 2:
			return "half";
		case 4:
			return "quarter";
		case 8:
			return "eighth";
		case 16:
			return "16th";
		case 32:
			return "32nd";
		default:
			return "quarter";
	}
}

function divisionsForBeatType(beatType: number): number {
	return Math.max(1, beatType / 4);
}
