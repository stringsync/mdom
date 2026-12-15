import { Direction } from "../../direction";
import { MElement } from "../../m-element";
import type { Measure } from "../../measure";
import type { Note } from "../../note";
import type { Part } from "../../part";
import { Wedge } from "../../wedge";
import {
	addFraction,
	type Fraction,
	fraction,
	fractionToNumber,
	mulFraction,
	parseFraction,
	ZERO_FRACTION,
} from "./musescore-tables";

/**
 * Collects MuseScore spanner endpoints while reading voices and resolves
 * ties, slurs, voltas, and hairpins onto the constructed `MDocument` once all
 * measures and notes exist.
 */
export class MuseScoreSpanners {
	private readonly notes: RecordedNote[] = [];
	private readonly ties: PendingTie[] = [];
	private readonly slurs: PendingSlur[] = [];
	private readonly legacyTieEnds = new Map<string, RecordedNote>();
	private readonly legacySlurEnds = new Map<string, RecordedNote>();
	private readonly voltas: PendingVolta[] = [];
	private readonly hairpins: PendingHairpin[] = [];
	private nextWedgeNumber = 1;

	recordNote(entry: RecordedNote): void {
		this.notes.push(entry);
	}

	addTie(tie: PendingTie): void {
		this.ties.push(tie);
	}

	addLegacyTieEnd(id: string, entry: RecordedNote): void {
		this.legacyTieEnds.set(id, entry);
	}

	addSlur(slur: PendingSlur): void {
		this.slurs.push(slur);
	}

	addLegacySlurEnd(id: string, entry: RecordedNote): void {
		this.legacySlurEnds.set(id, entry);
	}

	addVolta(volta: PendingVolta): void {
		this.voltas.push(volta);
	}

	addHairpin(hairpin: PendingHairpin): void {
		this.hairpins.push(hairpin);
	}

	/** Applies all collected ties, slurs, hairpins, and voltas onto `parts`. */
	resolve(parts: readonly Part[], measureLengths: readonly Fraction[]): void {
		this.resolveTies();
		this.resolveSlurs();
		this.resolveHairpins(parts, measureLengths);
		this.resolveVoltas(parts);
	}

	private resolveTies(): void {
		const matchedEnds = new Set<Note>();
		for (const tie of this.ties) {
			const end = this.findTieEnd(tie, matchedEnds);
			if (end && end.note !== tie.start.note) {
				matchedEnds.add(end.note);
				tie.start.note.addTie(end.note);
			}
		}
	}

	private findTieEnd(
		tie: PendingTie,
		matchedEnds: ReadonlySet<Note>,
	): RecordedNote | null {
		if (tie.legacyId !== null) {
			return this.legacyTieEnds.get(tie.legacyId) ?? null;
		}
		if (tie.next !== null) {
			const targetMeasure = tie.start.measureIndex + tie.next.measures;
			const targetStaff = tie.start.globalStaffId + tie.next.staves;
			const targetVoice = tie.start.voiceIndex + tie.next.voices;
			const targetBeat = addFraction(
				tie.start.onset,
				mulFraction(tie.next.fractions, fraction(4, 1)),
			);
			const exact = this.notes.find(
				(candidate) =>
					!matchedEnds.has(candidate.note) &&
					candidate.globalStaffId === targetStaff &&
					candidate.measureIndex === targetMeasure &&
					candidate.voiceIndex === targetVoice &&
					sameFraction(candidate.onset, targetBeat) &&
					(tie.start.midiPitch === null ||
						candidate.midiPitch === tie.start.midiPitch),
			);
			if (exact) {
				return exact;
			}
		}
		// Fallback when <location> is omitted or shifted across a bar boundary.
		return (
			this.notes.find(
				(candidate) =>
					!matchedEnds.has(candidate.note) &&
					candidate.globalStaffId === tie.start.globalStaffId &&
					candidate.voiceIndex === tie.start.voiceIndex &&
					isAfter(candidate, tie.start) &&
					tie.start.midiPitch !== null &&
					candidate.midiPitch === tie.start.midiPitch &&
					candidate.hasTiePrev,
			) ??
			this.notes.find(
				(candidate) =>
					!matchedEnds.has(candidate.note) &&
					candidate.globalStaffId === tie.start.globalStaffId &&
					candidate.voiceIndex === tie.start.voiceIndex &&
					isAfter(candidate, tie.start) &&
					tie.start.midiPitch !== null &&
					candidate.midiPitch === tie.start.midiPitch,
			) ??
			null
		);
	}

	private resolveSlurs(): void {
		for (const slur of this.slurs) {
			const end = this.findSlurEnd(slur);
			if (end && end.note !== slur.start.note) {
				slur.start.note.addSlur(end.note);
			}
		}
	}

	private findSlurEnd(slur: PendingSlur): RecordedNote | null {
		if (slur.legacyId !== null) {
			return this.legacySlurEnds.get(slur.legacyId) ?? null;
		}
		if (slur.next !== null) {
			const targetMeasure = slur.start.measureIndex + slur.next.measures;
			const targetStaff = slur.start.globalStaffId + slur.next.staves;
			const targetVoice = slur.start.voiceIndex + slur.next.voices;
			const targetBeat = addFraction(
				slur.start.onset,
				mulFraction(slur.next.fractions, fraction(4, 1)),
			);
			const exact = this.notes.find(
				(candidate) =>
					candidate.isChordLead &&
					candidate.globalStaffId === targetStaff &&
					candidate.measureIndex === targetMeasure &&
					candidate.voiceIndex === targetVoice &&
					sameFraction(candidate.onset, targetBeat),
			);
			if (exact) {
				return exact;
			}
			// Cross-voice or grace-shifted slur ends still share measure and onset on the target staff.
			const sameStaff = this.notes.find(
				(candidate) =>
					candidate.isChordLead &&
					candidate.globalStaffId === targetStaff &&
					candidate.measureIndex === targetMeasure &&
					sameFraction(candidate.onset, targetBeat),
			);
			if (sameStaff) {
				return sameStaff;
			}
		}
		return (
			this.notes.find(
				(candidate) =>
					candidate.isChordLead &&
					candidate.globalStaffId === slur.start.globalStaffId &&
					candidate.voiceIndex === slur.start.voiceIndex &&
					isAfter(candidate, slur.start) &&
					candidate.hasSlurPrev,
			) ?? null
		);
	}

	private resolveHairpins(
		parts: readonly Part[],
		measureLengths: readonly Fraction[],
	): void {
		for (const hairpin of this.hairpins) {
			const part = parts[hairpin.partIndex];
			if (!part) {
				continue;
			}
			const startMeasure = part.measures[hairpin.startMeasureIndex];
			if (!startMeasure) {
				continue;
			}
			const wedgeNum = String(this.nextWedgeNumber++);
			const staff = String(hairpin.localStaff);
			insertWedge(
				startMeasure,
				hairpin.kind,
				wedgeNum,
				fractionToNumber(hairpin.startOnset),
				staff,
				hairpin.placement,
			);
			const endPos = resolveMeasurePosition(
				hairpin.startMeasureIndex,
				hairpin.startOnset,
				hairpin.next,
				measureLengths,
			);
			const endMeasure = part.measures[endPos.measureIndex] ?? startMeasure;
			insertWedge(
				endMeasure,
				"stop",
				wedgeNum,
				fractionToNumber(endPos.onset),
				staff,
				hairpin.placement,
			);
		}
	}

	private resolveVoltas(parts: readonly Part[]): void {
		for (const volta of this.voltas) {
			let endMeasureIndex = volta.startMeasureIndex;
			if (volta.next !== null && volta.next.measures > 0) {
				const extraFraction = fractionToNumber(volta.next.fractions);
				endMeasureIndex =
					extraFraction > 0
						? volta.startMeasureIndex + volta.next.measures
						: volta.startMeasureIndex + volta.next.measures - 1;
			}
			for (const part of parts) {
				const startMeasure = part.measures[volta.startMeasureIndex];
				const clampedEnd = Math.min(
					Math.max(endMeasureIndex, volta.startMeasureIndex),
					part.measures.length - 1,
				);
				const endMeasure = part.measures[clampedEnd];
				if (!startMeasure || !endMeasure) {
					continue;
				}
				startMeasure.addEnding({
					type: "start",
					number: volta.endings,
					text: volta.text || undefined,
				});
				endMeasure.addEnding({
					type: volta.endHook ? "stop" : "discontinue",
					number: volta.endings,
				});
			}
		}
	}
}

/** Reads a MuseScore `<location>` element into a relative offset. */
export function readRelativeLocation(
	location: MElement | null | undefined,
): RelativeLocation | null {
	if (!location) {
		return null;
	}
	const measures = parseIntOrZero(location.child("measures")?.text);
	const staves = parseIntOrZero(location.child("staves")?.text);
	const voices = parseIntOrZero(location.child("voices")?.text);
	const notes = parseIntOrZero(location.child("notes")?.text);
	const fracText = location.child("fractions")?.text;
	const fractions = fracText ? parseFraction(fracText) : ZERO_FRACTION;
	return { measures, staves, voices, fractions, notes };
}

export interface RelativeLocation {
	measures: number;
	staves: number;
	voices: number;
	fractions: Fraction;
	notes: number;
}

export interface RecordedNote {
	readonly note: Note;
	readonly partIndex: number;
	readonly localStaff: number;
	readonly globalStaffId: number;
	readonly measureIndex: number;
	readonly voiceIndex: number;
	readonly onset: Fraction;
	readonly noteIndexInChord: number;
	readonly midiPitch: number | null;
	readonly isChordLead: boolean;
	readonly hasTiePrev: boolean;
	readonly hasSlurPrev: boolean;
}

export interface PendingTie {
	readonly start: RecordedNote;
	readonly next: RelativeLocation | null;
	readonly legacyId: string | null;
}

export interface PendingSlur {
	readonly start: RecordedNote;
	readonly next: RelativeLocation | null;
	readonly legacyId: string | null;
}

export interface PendingVolta {
	readonly startMeasureIndex: number;
	readonly next: RelativeLocation | null;
	readonly endings: number[] | string;
	readonly text: string;
	readonly endHook: boolean;
}

export interface PendingHairpin {
	readonly partIndex: number;
	readonly localStaff: number;
	readonly globalStaffId: number;
	readonly startMeasureIndex: number;
	readonly startOnset: Fraction;
	readonly kind: "crescendo" | "diminuendo";
	readonly placement?: "above" | "below";
	readonly next: RelativeLocation | null;
}

function parseIntOrZero(text: string | null | undefined): number {
	if (text == null || text.trim() === "") {
		return 0;
	}
	const parsed = Number.parseInt(text.trim(), 10);
	return Number.isNaN(parsed) ? 0 : parsed;
}

function sameFraction(left: Fraction, right: Fraction): boolean {
	return left.num * right.den === right.num * left.den;
}

function isAfter(candidate: RecordedNote, origin: RecordedNote): boolean {
	if (candidate.measureIndex !== origin.measureIndex) {
		return candidate.measureIndex > origin.measureIndex;
	}
	return fractionToNumber(candidate.onset) > fractionToNumber(origin.onset);
}

function resolveMeasurePosition(
	startMeasureIndex: number,
	startOnset: Fraction,
	next: RelativeLocation | null,
	measureLengths: readonly Fraction[],
): { measureIndex: number; onset: Fraction } {
	if (!next) {
		return { measureIndex: startMeasureIndex, onset: startOnset };
	}
	let measureIndex = startMeasureIndex + next.measures;
	let onset = addFraction(
		startOnset,
		mulFraction(next.fractions, fraction(4, 1)),
	);
	if (measureIndex < 0) {
		measureIndex = 0;
	}
	if (onset.num < 0) {
		onset = ZERO_FRACTION;
	}
	const maxIndex = Math.max(0, measureLengths.length - 1);
	if (measureIndex > maxIndex) {
		measureIndex = maxIndex;
		onset = measureLengths[maxIndex] ?? onset;
	}
	return { measureIndex, onset };
}

function insertWedge(
	measure: Measure,
	type: "crescendo" | "diminuendo" | "stop",
	number: string,
	onset: number,
	staff: string,
	placement?: "above" | "below",
): void {
	const direction = new Direction();
	if (placement) {
		direction.setPlacement(placement);
	}
	const directionType = new MElement("direction-type");
	const wedge = new Wedge();
	wedge.setAttribute("type", type);
	wedge.setAttribute("number", number);
	directionType.append(wedge);
	direction.append(directionType);
	if (measure.staveCount > 1 || staff !== "1") {
		direction.setStaff(staff);
	}
	const anchor = findInsertAnchor(measure, onset, staff);
	measure.insertBefore(direction, anchor);
}

function findInsertAnchor(
	measure: Measure,
	onset: number,
	staff: string,
): MElement | null {
	const notes = measure.notes;
	for (const note of notes) {
		if (note.staff === staff && (note.measureBeat ?? 0) >= onset - 1e-6) {
			return note;
		}
	}
	for (const note of notes) {
		if ((note.measureBeat ?? 0) >= onset - 1e-6) {
			return note;
		}
	}
	return (
		measure.barlines.find((barline) => barline.location === "right") ?? null
	);
}
