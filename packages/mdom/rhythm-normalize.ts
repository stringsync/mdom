import { ensureMeasureDivisions } from "./divisions";
import type { MElement } from "./m-element";
import type { MNode } from "./m-node";
import type { Measure } from "./measure";
import { durationDivisions } from "./note";
import {
	buildMeasureRest,
	type Entry,
	entriesIn,
	measureBarEnd,
	metricGroups,
	type RhythmBuild,
	removeEntry,
	requiredDivisionsForTime,
	restSpecs,
	rewriteChordIntoSpan,
	sameRatio,
} from "./rhythm-edits";
import { divisionsBackFrom } from "./signature";
import { cleanupSpansForRemoval, cleanupSpansForResize } from "./span-cleanup";
import type { Time } from "./time";
import { onsetsIn, rebuildMovers } from "./timeline";
import type { Voice } from "./voice";

export type RhythmStatus = "ok" | "underfull" | "overfull" | "unmetered";

export interface VoiceValidation {
	voiceId: string;
	staff: string;
	valid: boolean;
	status: RhythmStatus;
	/** Expected bar length in quarter-note beats, or null when unmetered. */
	expectedBeats: number | null;
	/** Actual end of this voice's content in quarter-note beats. */
	actualBeats: number;
	/** Difference `actualBeats - expectedBeats` (0 when ok or unmetered). */
	deltaBeats: number;
	/** True when this voice has unfilled time gaps between entries. */
	hasGaps: boolean;
	/** True when an entry starts before the previous entry ends. */
	hasOverlaps: boolean;
}

export interface MeasureValidation {
	valid: boolean;
	status: RhythmStatus;
	expectedBeats: number | null;
	isImplicit: boolean;
	voices: VoiceValidation[];
}

const EPSILON = 1e-9;

export function validateVoice(voice: Voice): VoiceValidation {
	const time = voice.measure.getTime(voice.staff);
	const expectedBeats = expectedBeatsOf(time);
	const divisions = divisionsBackFrom(
		voice.measure,
		voice.measure.children.length,
	);
	const entries = entriesIn(voice);
	let actualDivisions = 0;
	let hasGaps = false;
	let hasOverlaps = false;
	let cursor = 0;
	for (const entry of entries) {
		if (entry.onset > cursor) {
			hasGaps = true;
		} else if (entry.onset < cursor) {
			hasOverlaps = true;
		}
		cursor = Math.max(cursor, entry.end);
		actualDivisions = Math.max(actualDivisions, entry.end);
	}
	const actualBeats =
		divisions != null && divisions > 0 ? actualDivisions / divisions : 0;

	if (expectedBeats == null) {
		return {
			voiceId: voice.id,
			staff: voice.staff,
			valid: !hasGaps && !hasOverlaps,
			status: "unmetered",
			expectedBeats: null,
			actualBeats,
			deltaBeats: 0,
			hasGaps,
			hasOverlaps,
		};
	}

	const rawDelta = actualBeats - expectedBeats;
	if (rawDelta > EPSILON) {
		return {
			voiceId: voice.id,
			staff: voice.staff,
			valid: false,
			status: "overfull",
			expectedBeats,
			actualBeats,
			deltaBeats: rawDelta,
			hasGaps,
			hasOverlaps,
		};
	}
	if (rawDelta < -EPSILON) {
		if (voice.measure.isImplicit) {
			return {
				voiceId: voice.id,
				staff: voice.staff,
				valid: !hasGaps && !hasOverlaps,
				status: "ok",
				expectedBeats,
				actualBeats,
				deltaBeats: rawDelta,
				hasGaps,
				hasOverlaps,
			};
		}
		return {
			voiceId: voice.id,
			staff: voice.staff,
			valid: false,
			status: "underfull",
			expectedBeats,
			actualBeats,
			deltaBeats: rawDelta,
			hasGaps,
			hasOverlaps,
		};
	}
	return {
		voiceId: voice.id,
		staff: voice.staff,
		valid: !hasGaps && !hasOverlaps,
		status: "ok",
		expectedBeats,
		actualBeats,
		deltaBeats: 0,
		hasGaps,
		hasOverlaps,
	};
}

export function validateMeasure(measure: Measure): MeasureValidation {
	const voices = measure.voices.map((voice) => validateVoice(voice));
	const expectedBeats = expectedBeatsOf(measure.getTime("1"));
	const isImplicit = measure.isImplicit;
	if (expectedBeats == null) {
		return {
			valid: voices.every((voice) => voice.valid),
			status: "unmetered",
			expectedBeats: null,
			isImplicit,
			voices,
		};
	}
	if (voices.length === 0) {
		return {
			valid: isImplicit,
			status: isImplicit ? "ok" : "underfull",
			expectedBeats,
			isImplicit,
			voices,
		};
	}
	if (voices.some((voice) => voice.status === "overfull")) {
		return {
			valid: false,
			status: "overfull",
			expectedBeats,
			isImplicit,
			voices,
		};
	}
	if (voices.some((voice) => voice.status === "underfull")) {
		return {
			valid: false,
			status: "underfull",
			expectedBeats,
			isImplicit,
			voices,
		};
	}
	return {
		valid: voices.every((voice) => voice.valid),
		status: "ok",
		expectedBeats,
		isImplicit,
		voices,
	};
}

export function normalizeVoice(voice: Voice, build: RhythmBuild): void {
	const divisions = ensureMeasureDivisions(
		voice.measure,
		requiredDivisionsForTime(voice),
	);
	const barEnd = measureBarEnd(voice, divisions);
	const groups = metricGroups(voice, divisions);

	// Step 1: trim overfull content at the barline.
	if (barEnd != null) {
		const entries = entriesIn(voice);
		const savedOnsets = new Map(onsetsIn(voice.measure));
		const beyond = entries.filter((entry) => entry.onset >= barEnd);
		const straddling = entries.find(
			(entry) => entry.onset < barEnd && entry.end > barEnd,
		);
		let trimmed = false;
		if (beyond.length > 0) {
			cleanupSpansForRemoval(
				voice,
				beyond.flatMap((entry) => entry.chord.notes),
			);
			for (const entry of beyond) {
				removeEntry(entry);
			}
			trimmed = true;
		}
		if (straddling) {
			if (straddling.chord.lead.isRest) {
				const anchor = insertReferenceFor(voice.measure, straddling.chord.lead);
				const timeMod = straddling.chord.lead.timeModification ?? undefined;
				insertRests(
					voice,
					straddling.onset,
					barEnd,
					divisions,
					timeMod,
					groups,
					build,
					savedOnsets,
					anchor,
				);
				removeEntry(straddling);
			} else {
				cleanupSpansForResize(voice, straddling.chord.notes);
				rewriteChordIntoSpan(
					voice,
					straddling.chord,
					straddling.onset,
					barEnd,
					divisions,
					groups,
					build,
					savedOnsets,
				);
			}
			trimmed = true;
		}
		if (trimmed) {
			rebuildMovers(voice.measure, savedOnsets);
		}
	}

	// Step 2: fill internal gaps and pad underfull bar.
	{
		const entries = entriesIn(voice);
		const savedOnsets = new Map(onsetsIn(voice.measure));
		let changed = false;
		let cursor = 0;
		for (const entry of entries) {
			if (entry.onset > cursor) {
				const anchor = insertReferenceFor(voice.measure, entry.chord.lead);
				insertRests(
					voice,
					cursor,
					entry.onset,
					divisions,
					undefined,
					groups,
					build,
					savedOnsets,
					anchor,
				);
				changed = true;
			}
			cursor = Math.max(cursor, entry.end);
		}
		if (!voice.measure.isImplicit && barEnd != null && cursor < barEnd) {
			const lastNote = entries.at(-1)?.chord.notes.at(-1);
			const anchor = lastNote ? afterNode(voice.measure, lastNote) : null;
			insertRests(
				voice,
				cursor,
				barEnd,
				divisions,
				undefined,
				groups,
				build,
				savedOnsets,
				anchor,
			);
			changed = true;
		}
		if (changed) {
			rebuildMovers(voice.measure, savedOnsets);
		}
	}

	// Step 3: collapse full-bar rests into a whole-measure rest, or merge adjacent rests.
	{
		const entries = entriesIn(voice);
		if (entries.length === 0) {
			return;
		}
		const savedOnsets = new Map(onsetsIn(voice.measure));
		const allPlainRests = entries.every(
			(entry) =>
				entry.chord.notes.length === 1 &&
				entry.chord.lead.isRest &&
				entry.chord.lead.timeModification == null,
		);
		if (
			!voice.measure.isImplicit &&
			barEnd != null &&
			allPlainRests &&
			entries[0]!.onset === 0 &&
			entries.at(-1)!.end === barEnd
		) {
			const alreadyCanonical =
				entries.length === 1 &&
				entries[0]!.chord.lead.isMeasureRest &&
				entries[0]!.duration === barEnd;
			if (!alreadyCanonical) {
				const anchor = insertReferenceFor(
					voice.measure,
					entries[0]!.chord.lead,
				);
				const wholeRest = buildMeasureRest(voice, barEnd);
				savedOnsets.set(wholeRest, 0);
				voice.measure.insertBefore(wholeRest, anchor);
				for (const entry of entries) {
					removeEntry(entry);
				}
				rebuildMovers(voice.measure, savedOnsets);
			}
			return;
		}

		let merged = false;
		let index = 0;
		while (index < entries.length) {
			const first = entries[index]!;
			if (first.chord.notes.length !== 1 || !first.chord.lead.isRest) {
				index++;
				continue;
			}
			const timeMod = first.chord.lead.timeModification ?? undefined;
			const run: Entry[] = [first];
			let runEnd = first.end;
			index++;
			while (index < entries.length) {
				const next = entries[index]!;
				if (
					next.chord.notes.length !== 1 ||
					!next.chord.lead.isRest ||
					next.onset !== runEnd ||
					!sameRatio(next.chord.lead.timeModification, timeMod)
				) {
					break;
				}
				run.push(next);
				runEnd = next.end;
				index++;
			}
			const desired = restSpecs(
				first.onset,
				runEnd,
				divisions,
				timeMod,
				groups,
			);
			const needsRewrite =
				run.length !== desired.length ||
				run.some(
					(entry, idx) =>
						entry.chord.lead.isMeasureRest ||
						entry.chord.lead.type !== desired[idx]!.type ||
						entry.chord.lead.dots !== (desired[idx]!.dots ?? 0),
				);
			if (needsRewrite) {
				const anchor = insertReferenceFor(voice.measure, run[0]!.chord.lead);
				let at = first.onset;
				for (const spec of desired) {
					const dur = durationDivisions(spec, divisions);
					const restNote = build(spec, dur, null, false);
					savedOnsets.set(restNote, at);
					voice.measure.insertBefore(restNote, anchor);
					at += dur;
				}
				for (const entry of run) {
					removeEntry(entry);
				}
				merged = true;
			}
		}
		if (merged) {
			rebuildMovers(voice.measure, savedOnsets);
		}
	}
}

export function normalizeMeasure(measure: Measure): void {
	const voices = measure.voices;
	if (voices.length === 0) {
		if (!measure.isImplicit && expectedBeatsOf(measure.getTime("1")) != null) {
			const staves = measure.staveCount;
			for (let staff = 1; staff <= staves; staff++) {
				const staffId = String(staff);
				measure.getOrCreateVoice(staffId, { staff: staffId }).normalize();
			}
		}
		return;
	}
	for (const voice of voices) {
		voice.normalize();
	}
}

function expectedBeatsOf(time: Time | null): number | null {
	if (!time || time.isSenzaMisura) {
		return null;
	}
	let total = 0;
	for (const component of time.components) {
		const beatType = Number(component.beatType);
		if (!Number.isSafeInteger(beatType) || beatType <= 0) {
			return null;
		}
		for (const numerator of component.beats.split("+")) {
			const beats = Number(numerator);
			if (!Number.isSafeInteger(beats) || beats <= 0) {
				return null;
			}
			total += (beats * 4) / beatType;
		}
	}
	return total > 0 ? total : null;
}

function insertRests(
	voice: Voice,
	start: number,
	end: number,
	divisions: number,
	timeModification: Entry["chord"]["lead"]["timeModification"] | undefined,
	groups: Array<{ start: number; end: number }>,
	build: RhythmBuild,
	savedOnsets: Map<MElement, number>,
	anchor: MNode | null,
): void {
	if (end <= start) {
		return;
	}
	const specs = restSpecs(
		start,
		end,
		divisions,
		timeModification ?? undefined,
		groups,
	);
	let at = start;
	for (const spec of specs) {
		const dur = durationDivisions(spec, divisions);
		const restNote = build(spec, dur, null, false);
		savedOnsets.set(restNote, at);
		voice.measure.insertBefore(restNote, anchor);
		at += dur;
	}
}

function insertReferenceFor(measure: MElement, node: MNode): MNode | null {
	return measure.children.includes(node) ? node : null;
}

function afterNode(measure: MElement, node: MNode): MNode | null {
	const index = measure.children.indexOf(node);
	return index >= 0 ? (measure.children[index + 1] ?? null) : null;
}
