import { Chord, groupChords } from "./chord";
import {
	ensureMeasureDivisions,
	lcm,
	requiredDivisionsForBeat,
	requiredDivisionsForDuration,
} from "./divisions";
import { MElement } from "./m-element";
import { appendValue, type Measure } from "./measure";
import {
	buildPitch,
	type DurationSpec,
	durationDivisions,
	Note,
	type NoteSpec,
	type NoteType,
	type PitchSpec,
	type UnpitchedNoteSpec,
} from "./note";
import type { Part } from "./part";
import {
	overwriteAt,
	removeRhythmEntry,
	replaceRest,
	resize,
} from "./rhythm-edits";
import {
	normalizeVoice,
	type VoiceValidation,
	validateVoice,
} from "./rhythm-normalize";
import { buildTimeModification } from "./time-modification";
import { alignCursor, onsetOf } from "./timeline";

// The note vocabulary and duration math live in note.ts (Voice builds on Note);
// re-exported here so callers can keep importing them from either place.
export type {
	DisplayPositionSpec,
	DurationSpec,
	NoteSpec,
	NoteType,
	PitchSpec,
	UnpitchedNoteSpec,
} from "./note";

/**
 * A single `<voice>` within a measure, read and write. Reading: `notes` is the
 * live slice for this voice and `chords()` groups its `<chord/>` stacks. Writing:
 * note/rest/chord append or edit at fixed onsets on this voice's staff, and mdom
 * lays out the `<backup>`/`<forward>`, `<duration>`, `<voice>`, and `<staff>` so
 * the caller never does.
 */
export class Voice {
	constructor(
		readonly measure: Measure,
		readonly id: string,
		readonly staff: string = "1",
	) {}

	/** This voice's notes, in document order. */
	get notes(): Note[] {
		return this.measure.notes.filter((note) => note.voice === this.id);
	}

	/** The part this voice's measure belongs to. */
	get part(): Part {
		return this.measure.part;
	}

	/** This voice's notes grouped into chords. */
	get chords(): Chord[] {
		return groupChords(this.notes);
	}

	/** Append a pitched note. Follows this voice's cursor unless `onset` is given. */
	addNote(spec: NoteSpec): Note {
		const duration = this.open(spec);
		const note = this.build(spec, duration, spec, false);
		this.measure.append(note);
		return note;
	}

	/**
	 * Append an unpitched (percussion) note at the staff position `spec`
	 * gives, if any. Follows this voice's cursor unless `onset` is given.
	 */
	addUnpitched(spec: UnpitchedNoteSpec): Note {
		const note = this.addRest(spec);
		note.setUnpitched(
			spec.step != null && spec.octave != null
				? { step: spec.step, octave: spec.octave }
				: null,
		);
		return note;
	}

	/** Append a rest. */
	addRest(spec: DurationSpec): Note {
		const duration = this.open(spec);
		const note = this.build(spec, duration, null, false);
		this.measure.append(note);
		return note;
	}

	/**
	 * Append a chord: several pitches sharing one onset and duration. The first
	 * pitch is the lead; the rest get `<chord/>` so they stack on its onset.
	 */
	addChord(pitches: PitchSpec[], spec: DurationSpec): Chord {
		const duration = this.open(spec);
		const notes = pitches.map((pitch, index) => {
			const note = this.build(spec, duration, pitch, index > 0);
			this.measure.append(note);
			return note;
		});
		return new Chord(notes);
	}

	/** Replace all or part of a rest without moving later entries. */
	replaceRest(rest: Note, spec: NoteSpec | DurationSpec): number;
	replaceRest(rest: Note, pitches: PitchSpec[], spec: DurationSpec): number;
	replaceRest(
		rest: Note,
		specOrPitches: NoteSpec | DurationSpec | PitchSpec[],
		chordSpec?: DurationSpec,
	): number {
		return replaceRest(
			this,
			rest,
			specOrPitches,
			chordSpec,
			(spec, duration, pitch, isChord) =>
				this.build(spec, duration, pitch, isChord),
		);
	}

	/** Resize a note or chord while keeping later entries at their onsets. */
	resize(entry: Note | Chord, spec: { type: NoteType; dots?: number }): void {
		resize(this, entry, spec, (durationSpec, duration, pitch, isChord) =>
			this.build(durationSpec, duration, pitch, isChord),
		);
	}

	/** Remove a note or chord, filling its time with rests; remove one chord tone when given a member. */
	removeEntry(entry: Note | Chord): void {
		removeRhythmEntry(this, entry, (spec, duration, pitch, isChord) =>
			this.build(spec, duration, pitch, isChord),
		);
	}

	/**
	 * Write a note, rest, or chord at `onset` (in quarter-note beats),
	 * overwriting overlapping entries and trimming partial overlaps cleanly.
	 * Returns the end beat of the written entry.
	 */
	overwrite(onset: number, spec: NoteSpec | DurationSpec): number;
	overwrite(onset: number, pitches: PitchSpec[], spec: DurationSpec): number;
	overwrite(
		onset: number,
		specOrPitches: NoteSpec | DurationSpec | PitchSpec[],
		chordSpec?: DurationSpec,
	): number {
		return overwriteAt(
			this,
			onset,
			specOrPitches,
			chordSpec,
			(spec, duration, pitch, isChord) =>
				this.build(spec, duration, pitch, isChord),
		);
	}

	/** Validate this voice's rhythmic duration, gaps, and overlaps against its time signature. */
	validate(): VoiceValidation {
		return validateVoice(this);
	}

	/**
	 * Normalize this voice to a rhythmically valid bar: trim overfull content at
	 * the barline, fill gaps, pad underfull bars, and merge rests (collapsing a
	 * full-bar rest into `<rest measure="yes">`).
	 */
	normalize(): void {
		normalizeVoice(this, (spec, duration, pitch, isChord) =>
			this.build(spec, duration, pitch, isChord),
		);
	}

	/**
	 * Ensure divisions exist (rebasing the measure if needed), compute this
	 * entry's duration, and move the write cursor to its onset. Returns duration.
	 */
	private open(spec: DurationSpec): number {
		let factor = requiredDivisionsForDuration(spec);
		if (spec.onset != null) {
			factor = lcm(factor, requiredDivisionsForBeat(spec.onset));
		}
		const divisions = ensureMeasureDivisions(this.measure, factor);
		const duration = durationDivisions(spec, divisions);
		const target =
			spec.onset != null
				? Math.round(spec.onset * divisions)
				: voiceEnd(this.measure, this.id);
		alignCursor(this.measure, target);
		return duration;
	}

	/**
	 * Build one `<note>` with its children in MusicXML order: chord, pitch/rest,
	 * duration, voice, type, dots, staff.
	 */
	private build(
		spec: DurationSpec,
		duration: number,
		pitch: PitchSpec | null,
		isChord: boolean,
	): Note {
		const note = new Note();
		if (isChord) {
			note.append(new MElement("chord"));
		}
		if (pitch) {
			note.append(buildPitch(pitch));
		} else {
			note.append(new MElement("rest"));
		}
		appendValue(note, "duration", String(duration));
		appendValue(note, "voice", this.id);
		appendValue(note, "type", spec.type);
		for (let dot = 0; dot < (spec.dots ?? 0); dot++) {
			note.append(new MElement("dot"));
		}
		if (spec.timeModification) {
			note.append(buildTimeModification(spec.timeModification));
		}
		if (this.staff !== "1") {
			appendValue(note, "staff", this.staff);
		}
		return note;
	}
}

/**
 * Divisions elapsed at the end of the voice's last non-chord note, where the
 * next note in this voice lands by default (0 for an empty voice).
 */
function voiceEnd(measure: Measure, voiceId: string): number {
	let end = 0;
	for (const note of measure.notes) {
		if (note.voice !== voiceId || note.child("chord") !== null) {
			continue;
		}
		const onset = onsetOf(measure, note);
		if (onset != null) {
			end = onset + (note.duration ?? 0);
		}
	}
	return end;
}
