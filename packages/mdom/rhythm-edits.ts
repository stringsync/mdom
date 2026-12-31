import type { Chord } from "./chord";
import {
	ensureMeasureDivisions,
	lcm,
	requiredDivisionsForBeat,
	requiredDivisionsForDuration,
} from "./divisions";
import { MElement } from "./m-element";
import { type MNode, required } from "./m-node";
import { appendValue } from "./measure";
import {
	type DurationSpec,
	durationDivisions,
	Note,
	type NoteSpec,
	type NoteType,
	type PitchSpec,
} from "./note";
import { divisionsBackFrom } from "./signature";
import {
	cleanupSpansForChordMemberRemoval,
	cleanupSpansForRemoval,
	cleanupSpansForResize,
	cleanupSpansForTrimStart,
	pruneEmptyNotations,
} from "./span-cleanup";
import type { TimeModificationSpec } from "./time-modification";
import { onsetOf, onsetsIn, rebuildMovers } from "./timeline";
import type { Voice } from "./voice";

export type RhythmBuild = (
	spec: DurationSpec,
	duration: number,
	pitch: PitchSpec | null,
	isChord: boolean,
) => Note;

export interface Entry {
	chord: Chord;
	onset: number;
	duration: number;
	end: number;
}

const NOTE_TYPES: NoteType[] = [
	"whole",
	"half",
	"quarter",
	"eighth",
	"16th",
	"32nd",
	"64th",
	"128th",
	"256th",
];

export function replaceRest(
	voice: Voice,
	rest: Note,
	specOrPitches: NoteSpec | DurationSpec | PitchSpec[],
	chordSpec: DurationSpec | undefined,
	build: RhythmBuild,
): number {
	const initialEntries = entriesIn(voice);
	const initialTarget = locate(voice, rest, initialEntries);
	if (
		!initialTarget.chord.lead.isRest ||
		initialTarget.chord.notes.length !== 1
	) {
		throw new Error("replaceRest target must be a single rest");
	}
	const isChord = Array.isArray(specOrPitches);
	const spec = (isChord ? chordSpec : specOrPitches) as DurationSpec;
	if (!spec || (isChord && specOrPitches.length === 0)) {
		throw new Error("rest replacement needs a duration and at least one pitch");
	}

	const timeMod = initialTarget.chord.lead.timeModification ?? undefined;
	const effectiveSpec: DurationSpec =
		(spec.timeModification ?? !timeMod)
			? spec
			: { ...spec, timeModification: timeMod };

	// Validate duration fits before mutating divisions or DOM.
	const currentDivisions = noteDivisions(rest);
	const requiredFactor = lcm(
		requiredDivisionsForDuration(effectiveSpec),
		requiredDivisionsForTime(voice),
	);
	const previewDivisions = lcm(currentDivisions, requiredFactor);
	const scale = previewDivisions / currentDivisions;
	const previewDuration = durationDivisions(effectiveSpec, previewDivisions);
	if (previewDuration <= 0) {
		throw new Error("replacement duration must fit within the rest");
	}
	const initialIndex = initialEntries.indexOf(initialTarget);
	let available = initialTarget.duration * scale;
	let probe = initialIndex + 1;
	let probeEnd = initialTarget.end;
	while (available < previewDuration && probe < initialEntries.length) {
		const candidate = initialEntries[probe]!;
		if (!isCompatibleRest(candidate, probeEnd, false, timeMod)) {
			break;
		}
		available += candidate.duration * scale;
		probeEnd = candidate.end;
		probe++;
	}
	if (previewDuration > available) {
		throw new Error("replacement duration must fit within the rest");
	}

	// All preconditions passed: rebase divisions if needed and execute.
	const divisions = ensureMeasureDivisions(voice.measure, requiredFactor);
	const entries = entriesIn(voice);
	const target = locate(voice, rest, entries);
	const targetIndex = entries.indexOf(target);
	const savedOnsets = new Map(onsetsIn(voice.measure));
	const duration = durationDivisions(effectiveSpec, divisions);
	const newEnd = target.onset + duration;

	// Collect rests to consume (at least enough to cover `duration`, plus any
	// trailing compatible rests so leftover rest space merges cleanly).
	const consumed: Entry[] = [target];
	let consumedEnd = target.end;
	let next = targetIndex + 1;
	while (next < entries.length) {
		const candidate = entries[next]!;
		if (!isCompatibleRest(candidate, consumedEnd, false, timeMod)) {
			break;
		}
		// Consume if we still need space to fit `duration`, or if we have
		// leftover rest space after `newEnd` to merge with adjacent rests.
		if (consumedEnd < newEnd || consumedEnd > newEnd) {
			consumed.push(candidate);
			consumedEnd = candidate.end;
			next++;
		} else {
			break;
		}
	}

	const replacementIsRest = !isChord && !("step" in specOrPitches);
	const replacements: Array<{ notes: Note[]; onset: number }> = [];
	if (replacementIsRest) {
		replacements.push({
			notes: [build(effectiveSpec, duration, null, false)],
			onset: target.onset,
		});
	} else {
		const pitches = isChord ? specOrPitches : [specOrPitches as NoteSpec];
		const notes = pitches.map((pitch, index) =>
			build(effectiveSpec, duration, pitch, index > 0),
		);
		replacements.push({ notes, onset: target.onset });
	}

	const gapSpecs = restSpecs(
		newEnd,
		consumedEnd,
		divisions,
		timeMod,
		metricGroups(voice, divisions),
	);
	let at = newEnd;
	for (const restSpec of gapSpecs) {
		const restDur = durationDivisions(restSpec, divisions);
		replacements.push({
			notes: [build(restSpec, restDur, null, false)],
			onset: at,
		});
		at += restDur;
	}

	cleanupSpansForRemoval(
		voice,
		consumed.flatMap((entry) => entry.chord.notes),
	);
	const anchor = insertReferenceFor(voice.measure, consumed[0]!.chord.lead);
	for (const chunk of replacements) {
		savedOnsets.set(chunk.notes[0]!, chunk.onset);
		for (const note of chunk.notes) {
			voice.measure.insertBefore(note, anchor);
		}
	}
	for (const entry of consumed) {
		removeEntry(entry);
	}
	rebuildMovers(voice.measure, savedOnsets);
	return newEnd / divisions;
}

export function resize(
	voice: Voice,
	target: Note | Chord,
	spec: { type: NoteType; dots?: number },
	build: RhythmBuild,
): void {
	const initialEntries = entriesIn(voice);
	const initialEntry = locate(voice, target, initialEntries);
	if (initialEntry.chord.lead.isRest || initialEntry.chord.lead.isGrace) {
		throw new Error("resize target must be a timed note or chord");
	}
	const timeModification =
		initialEntry.chord.lead.timeModification ?? undefined;
	const fullSpec: DurationSpec = { ...spec, timeModification };
	const currentDivisions = noteDivisions(initialEntry.chord.lead);
	const requiredFactor = lcm(
		requiredDivisionsForDuration(fullSpec),
		requiredDivisionsForTime(voice),
	);
	const previewDivisions = lcm(currentDivisions, requiredFactor);
	const scale = previewDivisions / currentDivisions;
	const previewAfter = durationDivisions(fullSpec, previewDivisions);
	if (previewAfter <= 0) {
		throw new Error("resize duration must be positive");
	}
	const previewOnset = initialEntry.onset * scale;
	const previewEnd = previewOnset + previewAfter;
	const previewLimit = measureLimitAt(
		voice,
		initialEntry,
		initialEntries,
		previewDivisions,
		scale,
	);
	if (previewEnd > previewLimit) {
		throw new Error("resize cannot overrun the measure");
	}

	// Preconditions passed: rebase divisions if needed.
	const divisions = ensureMeasureDivisions(voice.measure, requiredFactor);
	const entries = entriesIn(voice);
	const entry = locate(voice, target, entries);
	const after = durationDivisions(fullSpec, divisions);
	if (after === entry.duration) {
		for (const note of entry.chord.notes) {
			writeDuration(note, spec, after);
		}
		return;
	}

	const savedOnsets = new Map(onsetsIn(voice.measure));
	const index = entries.indexOf(entry);
	const newEnd = entry.onset + after;
	const groups = metricGroups(voice, divisions);

	cleanupSpansForResize(voice, entry.chord.notes);

	if (after < entry.duration) {
		// Shortening: write new duration and fill [newEnd, mergedEnd) with rests.
		for (const note of entry.chord.notes) {
			writeDuration(note, spec, after);
		}
		const trailingRests: Entry[] = [];
		let mergedEnd = entry.end;
		let next = index + 1;
		while (next < entries.length) {
			const candidate = entries[next]!;
			if (!isCompatibleRest(candidate, mergedEnd, false, timeModification)) {
				break;
			}
			trailingRests.push(candidate);
			mergedEnd = candidate.end;
			next++;
		}
		const anchor = afterNode(voice.measure, entry.chord.notes.at(-1)!);
		const specs = restSpecs(
			newEnd,
			mergedEnd,
			divisions,
			timeModification,
			groups,
		);
		let at = newEnd;
		for (const restSpec of specs) {
			const dur = durationDivisions(restSpec, divisions);
			const restNote = build(restSpec, dur, null, false);
			savedOnsets.set(restNote, at);
			voice.measure.insertBefore(restNote, anchor);
			at += dur;
		}
		for (const restEntry of trailingRests) {
			removeEntry(restEntry);
		}
		rebuildMovers(voice.measure, savedOnsets);
		return;
	}

	// Lengthening: overwrite overlapped entries and trim any partially overlapped last entry.
	const overlapped = entries
		.slice(index + 1)
		.filter((candidate) => candidate.onset < newEnd);
	const partial = overlapped.at(-1);
	const remainder = partial ? partial.end - newEnd : 0;
	const removals = remainder > 0 ? overlapped.slice(0, -1) : overlapped;

	const removedNotes = removals.flatMap((candidate) => candidate.chord.notes);
	cleanupSpansForRemoval(voice, removedNotes);

	for (const note of entry.chord.notes) {
		writeDuration(note, spec, after);
	}
	for (const candidate of removals) {
		removeEntry(candidate);
	}

	if (partial && remainder > 0) {
		const partialTimeMod = partial.chord.lead.timeModification ?? undefined;
		if (partial.chord.lead.isRest) {
			const restRemovals: Entry[] = [partial];
			let mergedEnd = partial.end;
			let next = entries.indexOf(partial) + 1;
			while (next < entries.length) {
				const candidate = entries[next]!;
				if (!isCompatibleRest(candidate, mergedEnd, false, partialTimeMod)) {
					break;
				}
				restRemovals.push(candidate);
				mergedEnd = candidate.end;
				next++;
			}
			const anchor = insertReferenceFor(voice.measure, partial.chord.lead);
			const specs = restSpecs(
				newEnd,
				mergedEnd,
				divisions,
				partialTimeMod,
				groups,
			);
			let at = newEnd;
			for (const restSpec of specs) {
				const dur = durationDivisions(restSpec, divisions);
				const restNote = build(restSpec, dur, null, false);
				savedOnsets.set(restNote, at);
				voice.measure.insertBefore(restNote, anchor);
				at += dur;
			}
			for (const restEntry of restRemovals) {
				removeEntry(restEntry);
			}
		} else {
			cleanupSpansForTrimStart(voice, partial.chord.notes);
			rewriteChordIntoSpan(
				voice,
				partial.chord,
				newEnd,
				partial.end,
				divisions,
				groups,
				build,
				savedOnsets,
			);
		}
	}

	rebuildMovers(voice.measure, savedOnsets);
}

export function removeRhythmEntry(
	voice: Voice,
	target: Note | Chord,
	build: RhythmBuild,
): void {
	const entries = entriesIn(voice);
	const entry = locate(voice, target, entries);
	if (target instanceof Note && entry.chord.notes.length > 1) {
		const members = entry.chord.notes;
		const index = members.indexOf(target);
		if (index < 0) {
			throw new Error("removeEntry target must belong to the chord");
		}
		cleanupSpansForChordMemberRemoval(target);
		if (index === 0) {
			const nextLead = members[1]!;
			nextLead.child("chord")?.remove();
			// Transfer beams from removed lead to promoted lead so beaming stays intact.
			for (const beam of [...target.beams]) {
				beam.remove();
				insertBeam(nextLead, beam);
			}
		}
		target.remove();
		return;
	}

	cleanupSpansForRemoval(voice, entry.chord.notes);
	const divisions = ensureMeasureDivisions(
		voice.measure,
		requiredDivisionsForTime(voice),
	);
	const freshEntries = entriesIn(voice);
	const freshEntry = locate(voice, target, freshEntries);
	const savedOnsets = new Map(onsetsIn(voice.measure));
	const timeMod = freshEntry.chord.lead.timeModification ?? undefined;

	const idx = freshEntries.indexOf(freshEntry);
	let first = idx;
	let last = idx;
	let start = freshEntry.onset;
	let end = freshEntry.end;
	const removals: Entry[] = [freshEntry];

	while (first > 0) {
		const candidate = freshEntries[first - 1]!;
		if (!isCompatibleRest(candidate, start, true, timeMod)) {
			break;
		}
		removals.unshift(candidate);
		start = candidate.onset;
		first--;
	}
	while (last + 1 < freshEntries.length) {
		const candidate = freshEntries[last + 1]!;
		if (!isCompatibleRest(candidate, end, false, timeMod)) {
			break;
		}
		removals.push(candidate);
		end = candidate.end;
		last++;
	}

	const specs = restSpecs(
		start,
		end,
		divisions,
		timeMod,
		metricGroups(voice, divisions),
	);
	const anchor = insertReferenceFor(voice.measure, removals[0]!.chord.lead);
	let at = start;
	for (const restSpec of specs) {
		const dur = durationDivisions(restSpec, divisions);
		const restNote = build(restSpec, dur, null, false);
		savedOnsets.set(restNote, at);
		voice.measure.insertBefore(restNote, anchor);
		at += dur;
	}
	for (const candidate of removals) {
		removeEntry(candidate);
	}
	rebuildMovers(voice.measure, savedOnsets);
}

/**
 * Write a note, rest, or chord at `onset` (in quarter-note beats), overwriting
 * any overlapping entries in `voice`, trimming partially overlapped entries
 * (splitting into tied notes when needed), and filling any preceding gap with
 * rests. Returns the end beat (`onset + durationBeats`).
 */
export function overwriteAt(
	voice: Voice,
	onset: number,
	specOrPitches: NoteSpec | DurationSpec | PitchSpec[],
	chordSpec: DurationSpec | undefined,
	build: RhythmBuild,
): number {
	const isChord = Array.isArray(specOrPitches);
	const spec = (isChord ? chordSpec : specOrPitches) as DurationSpec;
	if (!spec || (isChord && specOrPitches.length === 0)) {
		throw new Error("overwrite needs a duration and at least one pitch");
	}

	const onsetFactor = requiredDivisionsForBeat(onset);
	const specFactor = requiredDivisionsForDuration(spec);
	const timeFactor = requiredDivisionsForTime(voice);
	const requiredFactor = lcm(lcm(onsetFactor, specFactor), timeFactor);

	// Validate bar limit before mutating anything.
	const existingDivisions =
		divisionsBackFrom(voice.measure, voice.measure.children.length) ?? 1;
	const previewDivisions = lcm(existingDivisions, requiredFactor);
	const previewStart = Math.round(onset * previewDivisions);
	const previewDuration = durationDivisions(spec, previewDivisions);
	if (previewDuration <= 0) {
		throw new Error("overwrite duration must be positive");
	}
	const previewEnd = previewStart + previewDuration;
	const previewBarEnd = measureBarEnd(voice, previewDivisions);
	if (previewBarEnd != null && previewEnd > previewBarEnd) {
		throw new Error("overwrite cannot overrun the measure");
	}

	const divisions = ensureMeasureDivisions(voice.measure, requiredFactor);
	const entries = entriesIn(voice);
	const savedOnsets = new Map(onsetsIn(voice.measure));
	const start = Math.round(onset * divisions);
	const duration = durationDivisions(spec, divisions);
	const end = start + duration;
	const groups = metricGroups(voice, divisions);

	const overlapping = entries.filter(
		(entry) => entry.onset < end && entry.end > start,
	);

	// Determine insertion anchor before removing overlapped nodes.
	const firstAfterOrOverlap =
		overlapping[0] ?? entries.find((entry) => entry.onset >= start) ?? null;
	const baseAnchor = firstAfterOrOverlap
		? insertReferenceFor(voice.measure, firstAfterOrOverlap.chord.lead)
		: null;

	// Build replacement notes for [start, end).
	const replacementIsRest = !isChord && !("step" in specOrPitches);
	const newNotes: Note[] = [];
	if (replacementIsRest) {
		newNotes.push(build(spec, duration, null, false));
	} else {
		const pitches = isChord ? specOrPitches : [specOrPitches as NoteSpec];
		pitches.forEach((pitch, index) => {
			newNotes.push(build(spec, duration, pitch, index > 0));
		});
	}
	savedOnsets.set(newNotes[0]!, start);

	// Clean up spans for completely covered entries first while everything is attached.
	const completelyCovered = overlapping.filter(
		(entry) => entry.onset >= start && entry.end <= end,
	);
	cleanupSpansForRemoval(
		voice,
		completelyCovered.flatMap((entry) => entry.chord.notes),
	);

	// Handle entry straddling BOTH start and end.
	const straddlingBoth = overlapping.find(
		(entry) => entry.onset < start && entry.end > end,
	);
	if (straddlingBoth) {
		const entryTimeMod =
			straddlingBoth.chord.lead.timeModification ?? undefined;
		if (straddlingBoth.chord.lead.isRest) {
			cleanupSpansForRemoval(voice, straddlingBoth.chord.notes);
			const anchor = insertReferenceFor(
				voice.measure,
				straddlingBoth.chord.lead,
			);
			insertRestRange(
				voice,
				straddlingBoth.onset,
				start,
				divisions,
				entryTimeMod,
				groups,
				build,
				savedOnsets,
				anchor,
			);
			for (const note of newNotes) {
				voice.measure.insertBefore(note, anchor);
			}
			insertRestRange(
				voice,
				end,
				straddlingBoth.end,
				divisions,
				entryTimeMod,
				groups,
				build,
				savedOnsets,
				anchor,
			);
			removeEntry(straddlingBoth);
		} else {
			// Split the straddling note/chord into prefix [entry.onset, start), newNotes, and suffix [end, entry.end).
			const suffixAnchor = afterNode(
				voice.measure,
				straddlingBoth.chord.notes.at(-1)!,
			);
			const outgoingTies = extractOutgoingTies(straddlingBoth.chord.notes);
			cleanupSpansForResize(voice, straddlingBoth.chord.notes);
			const prefixEndNode = rewriteChordIntoSpan(
				voice,
				straddlingBoth.chord,
				straddlingBoth.onset,
				start,
				divisions,
				groups,
				build,
				savedOnsets,
			);
			const insertAt = afterNode(voice.measure, prefixEndNode);
			for (const note of newNotes) {
				voice.measure.insertBefore(note, insertAt);
			}
			const suffixChunks = buildClonedChordSpan(
				voice,
				straddlingBoth.chord,
				end,
				straddlingBoth.end,
				divisions,
				groups,
				build,
				savedOnsets,
				suffixAnchor,
			);
			if (suffixChunks.length > 0) {
				restoreOutgoingTies(suffixChunks.at(-1)!, outgoingTies);
			}
		}
		rebuildMovers(voice.measure, savedOnsets);
		return end / divisions;
	}

	// Fill any gap before `start` if the voice ends before `start`.
	const prevEntry = entries.filter((entry) => entry.end <= start).at(-1);
	const straddlingStart = overlapping.find(
		(entry) => entry.onset < start && entry.end > start,
	);
	const straddlingEnd = overlapping.find(
		(entry) => entry.onset >= start && entry.onset < end && entry.end > end,
	);

	let insertPoint: MNode | null = baseAnchor;
	if (!straddlingStart) {
		const gapStart = prevEntry ? prevEntry.end : 0;
		if (gapStart < start) {
			insertRestRange(
				voice,
				gapStart,
				start,
				divisions,
				undefined,
				groups,
				build,
				savedOnsets,
				insertPoint,
			);
		}
	} else {
		const entryTimeMod =
			straddlingStart.chord.lead.timeModification ?? undefined;
		if (straddlingStart.chord.lead.isRest) {
			cleanupSpansForRemoval(voice, straddlingStart.chord.notes);
			const anchor = insertReferenceFor(
				voice.measure,
				straddlingStart.chord.lead,
			);
			insertRestRange(
				voice,
				straddlingStart.onset,
				start,
				divisions,
				entryTimeMod,
				groups,
				build,
				savedOnsets,
				anchor,
			);
			insertPoint = afterNode(
				voice.measure,
				straddlingStart.chord.notes.at(-1)!,
			);
			removeEntry(straddlingStart);
		} else {
			cleanupSpansForResize(voice, straddlingStart.chord.notes);
			const lastPrefix = rewriteChordIntoSpan(
				voice,
				straddlingStart.chord,
				straddlingStart.onset,
				start,
				divisions,
				groups,
				build,
				savedOnsets,
			);
			insertPoint = afterNode(voice.measure, lastPrefix);
		}
	}

	for (const note of newNotes) {
		voice.measure.insertBefore(note, insertPoint);
	}

	for (const candidate of completelyCovered) {
		removeEntry(candidate);
	}

	if (straddlingEnd) {
		const entryTimeMod = straddlingEnd.chord.lead.timeModification ?? undefined;
		if (straddlingEnd.chord.lead.isRest) {
			cleanupSpansForRemoval(voice, straddlingEnd.chord.notes);
			const anchor = insertReferenceFor(
				voice.measure,
				straddlingEnd.chord.lead,
			);
			insertRestRange(
				voice,
				end,
				straddlingEnd.end,
				divisions,
				entryTimeMod,
				groups,
				build,
				savedOnsets,
				anchor,
			);
			removeEntry(straddlingEnd);
		} else {
			cleanupSpansForTrimStart(voice, straddlingEnd.chord.notes);
			rewriteChordIntoSpan(
				voice,
				straddlingEnd.chord,
				end,
				straddlingEnd.end,
				divisions,
				groups,
				build,
				savedOnsets,
			);
		}
	}

	rebuildMovers(voice.measure, savedOnsets);
	return end / divisions;
}

export function entriesIn(voice: Voice): Entry[] {
	const entries: Entry[] = [];
	for (const chord of voice.chords) {
		const lead = chord.lead;
		if (lead.isGrace) {
			continue;
		}
		const onset = onsetOf(voice.measure, lead);
		const duration = lead.duration;
		if (onset == null || duration == null) {
			continue;
		}
		entries.push({ chord, onset, duration, end: onset + duration });
	}
	return entries.sort((left, right) => left.onset - right.onset);
}

export function buildMeasureRest(voice: Voice, duration: number): Note {
	const note = new Note();
	const rest = new MElement("rest");
	rest.setAttribute("measure", "yes");
	note.append(rest);
	appendValue(note, "duration", String(duration));
	appendValue(note, "voice", voice.id);
	if (voice.staff !== "1") {
		appendValue(note, "staff", voice.staff);
	}
	return note;
}

export function rewriteChordIntoSpan(
	voice: Voice,
	chord: Chord,
	start: number,
	end: number,
	divisions: number,
	groups: Array<{ start: number; end: number }>,
	build: RhythmBuild,
	savedOnsets: Map<MElement, number>,
): Note {
	const timeMod = chord.lead.timeModification ?? undefined;
	const specs = noteSpecs(start, end, divisions, timeMod, groups);
	const firstDur = durationDivisions(specs[0]!, divisions);
	for (const note of chord.notes) {
		writeDuration(note, specs[0]!, firstDur);
	}
	savedOnsets.set(chord.lead, start);
	if (specs.length === 1) {
		return chord.notes.at(-1)!;
	}

	// Multiple tied chunks needed: move outgoing ties to the last chunk and tie chunks together.
	const outgoingTies = extractOutgoingTies(chord.notes);
	const anchor = afterNode(voice.measure, chord.notes.at(-1)!);
	const chunks: Note[][] = [chord.notes];
	let at = start + firstDur;
	for (let chunkIndex = 1; chunkIndex < specs.length; chunkIndex++) {
		const chunkSpec = specs[chunkIndex]!;
		const chunkDur = durationDivisions(chunkSpec, divisions);
		const chunkNotes = chord.notes.map((source, idx) =>
			build(chunkSpec, chunkDur, pitchSpecOf(source), idx > 0),
		);
		savedOnsets.set(chunkNotes[0]!, at);
		for (const note of chunkNotes) {
			voice.measure.insertBefore(note, anchor);
		}
		chunks.push(chunkNotes);
		at += chunkDur;
	}
	for (let chunkIndex = 0; chunkIndex < chunks.length - 1; chunkIndex++) {
		for (let i = 0; i < chord.notes.length; i++) {
			chunks[chunkIndex]![i]!.addTie(chunks[chunkIndex + 1]![i]!);
		}
	}
	restoreOutgoingTies(chunks.at(-1)!, outgoingTies);
	return chunks.at(-1)!.at(-1)!;
}

function buildClonedChordSpan(
	voice: Voice,
	sourceChord: Chord,
	start: number,
	end: number,
	divisions: number,
	groups: Array<{ start: number; end: number }>,
	build: RhythmBuild,
	savedOnsets: Map<MElement, number>,
	anchor: MNode | null,
): Note[][] {
	const timeMod = sourceChord.lead.timeModification ?? undefined;
	const specs = noteSpecs(start, end, divisions, timeMod, groups);
	const chunks: Note[][] = [];
	let at = start;
	for (const chunkSpec of specs) {
		const chunkDur = durationDivisions(chunkSpec, divisions);
		const chunkNotes = sourceChord.notes.map((source, idx) =>
			build(chunkSpec, chunkDur, pitchSpecOf(source), idx > 0),
		);
		savedOnsets.set(chunkNotes[0]!, at);
		for (const note of chunkNotes) {
			voice.measure.insertBefore(note, anchor);
		}
		chunks.push(chunkNotes);
		at += chunkDur;
	}
	for (let chunkIndex = 0; chunkIndex < chunks.length - 1; chunkIndex++) {
		for (let i = 0; i < sourceChord.notes.length; i++) {
			chunks[chunkIndex]![i]!.addTie(chunks[chunkIndex + 1]![i]!);
		}
	}
	return chunks;
}

function extractOutgoingTies(
	notes: readonly Note[],
): Array<{ ties: MElement[]; hadPlayback: boolean }> {
	return notes.map((note) => {
		const ties: MElement[] = [];
		for (const tie of [...note.ties]) {
			if (tie.getAttribute("type") === "start") {
				tie.remove();
				ties.push(tie);
			}
		}
		const hadPlayback = note.playbackTies.includes("start");
		if (hadPlayback) {
			note.setPlaybackTie("start", false);
		}
		pruneEmptyNotations(note);
		return { ties, hadPlayback };
	});
}

function restoreOutgoingTies(
	notes: readonly Note[],
	extracted: ReadonlyArray<{ ties: MElement[]; hadPlayback: boolean }>,
): void {
	notes.forEach((note, index) => {
		const item = extracted[index];
		if (!item) {
			return;
		}
		if (item.ties.length > 0) {
			let notations = note.child("notations");
			if (!notations) {
				notations = new MElement("notations");
				note.append(notations);
			}
			for (const tie of item.ties) {
				notations.append(tie);
			}
		}
		if (item.hadPlayback) {
			note.setPlaybackTie("start", true);
		}
	});
}

function pitchSpecOf(note: Note): PitchSpec | null {
	const pitch = note.pitch;
	if (!pitch) {
		return null;
	}
	return {
		step: pitch.step,
		octave: pitch.octave,
		...(pitch.alter != null ? { alter: pitch.alter } : {}),
	};
}

function insertRestRange(
	voice: Voice,
	start: number,
	end: number,
	divisions: number,
	timeModification: TimeModificationSpec | undefined,
	groups: Array<{ start: number; end: number }>,
	build: RhythmBuild,
	savedOnsets: Map<MElement, number>,
	anchor: MNode | null,
): void {
	if (end <= start) {
		return;
	}
	const specs = restSpecs(start, end, divisions, timeModification, groups);
	let at = start;
	for (const spec of specs) {
		const dur = durationDivisions(spec, divisions);
		const restNote = build(spec, dur, null, false);
		savedOnsets.set(restNote, at);
		voice.measure.insertBefore(restNote, anchor);
		at += dur;
	}
}

function insertBeam(note: Note, beam: MElement): void {
	const after =
		note.children.find(
			(child) =>
				child instanceof MElement &&
				(child.tag === "notations" ||
					child.tag === "lyric" ||
					child.tag === "play" ||
					child.tag === "listen"),
		) ?? null;
	note.insertBefore(beam, after);
}

function locate(voice: Voice, target: Note | Chord, entries: Entry[]): Entry {
	const lead = target instanceof Note ? target : target.lead;
	if (!lead || lead.parent !== voice.measure || lead.voice !== voice.id) {
		throw new Error("rhythm edit target must belong to this voice and measure");
	}
	const entry = entries.find((candidate) =>
		target instanceof Note
			? candidate.chord.notes.includes(target)
			: candidate.chord.lead === lead,
	);
	if (!entry || entry.chord.lead.isGrace || entry.duration <= 0) {
		throw new Error("rhythm edits require a timed, non-grace entry");
	}
	return entry;
}

function noteDivisions(note: Note): number {
	return required(note.divisions, "divisions for rhythm edit");
}

function isCompatibleRest(
	entry: Entry,
	boundary: number,
	before: boolean,
	timeModification?: TimeModificationSpec,
): boolean {
	return (
		entry.chord.notes.length === 1 &&
		entry.chord.lead.isRest &&
		(before ? entry.end : entry.onset) === boundary &&
		sameRatio(entry.chord.lead.timeModification, timeModification)
	);
}

export function sameRatio(
	left: TimeModificationSpec | null,
	right?: TimeModificationSpec,
): boolean {
	return (
		(left == null && right == null) ||
		(left?.actual === right?.actual && left?.normal === right?.normal)
	);
}

function insertReferenceFor(measure: MElement, node: MNode): MNode | null {
	return measure.children.includes(node) ? node : null;
}

function afterNode(measure: MElement, node: MNode): MNode | null {
	const index = measure.children.indexOf(node);
	return index >= 0 ? (measure.children[index + 1] ?? null) : null;
}

export function removeEntry(entry: Entry): void {
	for (const note of entry.chord.notes) {
		note.remove();
	}
}

export function writeDuration(
	note: Note,
	spec: { type: NoteType; dots?: number },
	duration: number,
): void {
	const durationNode = required(
		note.child("duration"),
		"<duration> on resized note",
	);
	let type = note.child("type");
	if (!type) {
		type = new MElement("type");
		const afterVoice = note.child("voice") ?? note.child("duration") ?? null;
		const ref = afterVoice ? afterNode(note, afterVoice) : null;
		note.insertBefore(type, ref);
	}
	type.setText(spec.type);
	for (const dot of note.childrenNamed("dot")) {
		dot.remove();
	}
	const afterType = note.children[note.children.indexOf(type) + 1] ?? null;
	for (let index = 0; index < (spec.dots ?? 0); index++) {
		note.insertBefore(new MElement("dot"), afterType);
	}
	durationNode.setText(String(duration));
}

export function noteSpecs(
	start: number,
	end: number,
	divisions: number,
	timeModification: TimeModificationSpec | undefined,
	groups: Array<{ start: number; end: number }>,
): DurationSpec[] {
	const duration = end - start;
	const single = durationCandidates(divisions, timeModification).find(
		(each) => each.duration === duration,
	);
	if (single) {
		return [single.spec];
	}
	return restSpecs(start, end, divisions, timeModification, groups);
}

export function restSpecs(
	start: number,
	end: number,
	divisions: number,
	timeModification: TimeModificationSpec | undefined,
	groups: Array<{ start: number; end: number }>,
): DurationSpec[] {
	const specs: DurationSpec[] = [];
	const candidates = durationCandidates(divisions, timeModification);
	let at = start;
	while (at < end) {
		const group = groups.find(
			(candidate) => at >= candidate.start && at < candidate.end,
		) ?? { start, end };
		const limit = Math.min(end, group.end);
		const best = candidates.find(
			(candidate) => candidate.duration <= limit - at,
		);
		if (!best) {
			throw new Error(
				`cannot represent rest gap of ${end - start} divisions at ${start}`,
			);
		}
		specs.push(best.spec);
		at += best.duration;
	}
	return specs;
}

function durationCandidates(
	divisions: number,
	timeModification?: TimeModificationSpec,
): Array<{ spec: DurationSpec; duration: number }> {
	const candidates: Array<{ spec: DurationSpec; duration: number }> = [];
	for (const type of NOTE_TYPES) {
		for (let dots = 0; dots <= 3; dots++) {
			const spec = { type, dots, timeModification };
			try {
				const duration = durationDivisions(spec, divisions);
				candidates.push({ spec, duration });
			} catch {
				// Fractional durations at these divisions are not candidates.
			}
		}
	}
	return candidates.sort((left, right) => right.duration - left.duration);
}

export function requiredDivisionsForTime(voice: Voice): number {
	const time = voice.measure.getTime(voice.staff);
	if (!time || time.isSenzaMisura) {
		return 1;
	}
	let factor = 1;
	for (const component of time.components) {
		const beatType = Number(component.beatType);
		if (Number.isSafeInteger(beatType) && beatType > 4) {
			factor = lcm(factor, beatType / 4);
		}
	}
	return factor;
}

export function measureBarEnd(voice: Voice, divisions: number): number | null {
	const groups = metricGroups(voice, divisions);
	return groups.at(-1)?.end ?? null;
}

export function metricGroups(
	voice: Voice,
	divisions: number,
): Array<{ start: number; end: number }> {
	const time = voice.measure.getTime(voice.staff);
	if (!time || time.isSenzaMisura) {
		return [];
	}
	const groups: Array<{ start: number; end: number }> = [];
	let at = 0;
	for (const component of time.components) {
		const beatType = Number(component.beatType);
		const unit = (divisions * 4) / beatType;
		if (!Number.isSafeInteger(unit) || unit <= 0) {
			return [];
		}
		for (const numerator of component.beats.split("+")) {
			const beats = Number(numerator);
			if (!Number.isSafeInteger(beats) || beats <= 0) {
				return [];
			}
			let groupSize = 1;
			if (beatType >= 8 && beats % 3 === 0) {
				groupSize = 3;
			} else if (beatType === 4 && (beats === 4 || beats === 2)) {
				groupSize = 2;
			}
			for (let beat = 0; beat < beats; beat += groupSize) {
				const duration = unit * Math.min(groupSize, beats - beat);
				groups.push({ start: at, end: at + duration });
				at += duration;
			}
		}
	}
	return groups;
}

function measureLimitAt(
	voice: Voice,
	target: Entry,
	entries: Entry[],
	previewDivisions: number,
	scale: number,
): number {
	const voiceEnd = (entries.at(-1)?.end ?? target.end) * scale;
	const barEnd = measureBarEnd(voice, previewDivisions);
	if (barEnd == null) {
		return voiceEnd;
	}
	return voice.measure.isImplicit ? Math.min(voiceEnd, barEnd) : barEnd;
}
