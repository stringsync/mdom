import { MElement } from "./m-element";
import { Note } from "./note";
import { Part } from "./part";
import type { Slur } from "./slur";
import { onsetOf } from "./timeline";
import type { Voice } from "./voice";

/**
 * Clean up beams, ties, slurs, tuplets, and guitar/line spanners before
 * removing or overwriting `notes` in `voice`. Must be called while `notes` are
 * still attached to the document so partner lookups and voice ordering resolve
 * accurately.
 */
export function cleanupSpansForRemoval(
	voice: Voice,
	notes: readonly Note[],
): void {
	if (notes.length === 0) {
		return;
	}
	const removed = new Set(notes);
	cleanupBeams(voice, removed);
	cleanupSlursForRemoval(removed);
	for (const note of removed) {
		unlinkAllTies(note);
		unlinkAllTuplets(note);
		unlinkAllGuitarLineSpanners(note);
	}
}

/**
 * Clean up ties, slurs, tuplets, and guitar/line spanners attached to a single
 * chord member being removed while the rest of the chord survives.
 */
export function cleanupSpansForChordMemberRemoval(note: Note): void {
	cleanupSlursForRemoval(new Set([note]));
	unlinkAllTies(note);
	unlinkAllTuplets(note);
	unlinkAllGuitarLineSpanners(note);
}

/**
 * Clean up beams, outgoing ties, and outgoing guitar/line spanners before
 * resizing `notes` (a note or chord) in place. Incoming ties, incoming
 * guitar/line spanners, single-note vibrato, and slurs stay intact because the
 * onset is unchanged.
 */
export function cleanupSpansForResize(
	voice: Voice,
	notes: readonly Note[],
): void {
	if (notes.length === 0) {
		return;
	}
	cleanupBeams(voice, new Set(notes));
	for (const note of notes) {
		unlinkOutgoingTies(note);
		unlinkOutgoingGuitarLineSpanners(note);
	}
}

/**
 * Clean up beams, incoming ties, and incoming guitar/line spanners before
 * trimming the start of `notes` (when a preceding edit partially overlaps them
 * and shifts their onset later). Outgoing ties and spanners stay intact because
 * the end of the note does not move.
 */
export function cleanupSpansForTrimStart(
	voice: Voice,
	notes: readonly Note[],
): void {
	if (notes.length === 0) {
		return;
	}
	cleanupBeams(voice, new Set(notes));
	for (const note of notes) {
		unlinkIncomingTies(note);
		unlinkIncomingGuitarLineSpanners(note);
	}
}

/** Unlink every tie (both `<tied>` and playback `<tie>`) attached to `note`. */
export function unlinkAllTies(note: Note): void {
	for (const tie of [...note.ties]) {
		if (tie.parent) {
			tie.unlink();
		}
	}
	note.setPlaybackTie("start", false);
	note.setPlaybackTie("stop", false);
	pruneEmptyNotations(note);
}

/** Unlink outgoing (`start`) ties on `note`, preserving incoming (`stop`) ties. */
export function unlinkOutgoingTies(note: Note): void {
	for (const tie of [...note.ties]) {
		if (tie.parent && tie.getAttribute("type") === "start") {
			tie.unlink();
		}
	}
	if (!note.ties.some((tie) => tie.getAttribute("type") === "start")) {
		note.setPlaybackTie("start", false);
	}
	pruneEmptyNotations(note);
}

/** Unlink incoming (`stop`) ties on `note`, preserving outgoing (`start`) ties. */
export function unlinkIncomingTies(note: Note): void {
	for (const tie of [...note.ties]) {
		if (tie.parent && tie.getAttribute("type") === "stop") {
			tie.unlink();
		}
	}
	if (!note.ties.some((tie) => tie.getAttribute("type") === "stop")) {
		note.setPlaybackTie("stop", false);
	}
	pruneEmptyNotations(note);
}

/**
 * Strip `<beam>` elements from `unbeamed` notes and repair surviving neighbor
 * beam markers at every beam level in `voice`.
 */
export function cleanupBeams(voice: Voice, unbeamed: ReadonlySet<Note>): void {
	const leads = voice.notes.filter((note) => !note.isChordMember);
	const levels = new Set<string>();
	for (const note of leads) {
		for (const beam of note.beams) {
			levels.add(beam.number);
		}
	}
	for (const note of unbeamed) {
		for (const beam of [...note.beams]) {
			beam.remove();
		}
	}
	if (levels.size === 0) {
		return;
	}
	const sortedLevels = [...levels].sort(
		(left, right) => Number(left) - Number(right),
	);
	for (const level of sortedLevels) {
		repairBeamLevel(leads, unbeamed, level);
	}
}

function repairBeamLevel(
	leads: readonly Note[],
	unbeamed: ReadonlySet<Note>,
	level: string,
): void {
	// Partition surviving beamed notes into contiguous runs, breaking whenever
	// a note is in `unbeamed` or lacks a beam at this level (non-rest).
	const runs: Note[][] = [];
	let current: Note[] = [];
	const flush = () => {
		if (current.length > 0) {
			runs.push(current);
			current = [];
		}
	};

	for (const note of leads) {
		if (unbeamed.has(note)) {
			flush();
			continue;
		}
		const beam = note.beams.find((each) => each.number === level);
		if (!beam) {
			if (!note.isRest) {
				flush();
			}
			continue;
		}
		const value = beam.text?.trim();
		if (value === "begin") {
			flush();
			current.push(note);
		} else if (value === "continue") {
			current.push(note);
		} else if (value === "end") {
			current.push(note);
			flush();
		} else {
			// forward hook / backward hook: stays valid only if level 1 still exists
			flush();
			if (level !== "1" && !note.beams.some((each) => each.number === "1")) {
				beam.remove();
			}
		}
	}
	flush();

	for (const run of runs) {
		if (run.length === 1) {
			const lone = run[0]!;
			const beam = lone.beams.find((each) => each.number === level);
			if (!beam) {
				continue;
			}
			if (level === "1") {
				beam.remove();
			} else {
				const primary = lone.beams
					.find((each) => each.number === "1")
					?.text?.trim();
				if (!primary) {
					beam.remove();
				} else if (primary === "begin") {
					beam.setText("forward hook");
				} else {
					beam.setText("backward hook");
				}
			}
			continue;
		}
		const firstBeam = run[0]!.beams.find((each) => each.number === level);
		const lastBeam = run.at(-1)!.beams.find((each) => each.number === level);
		if (firstBeam && firstBeam.text?.trim() !== "begin") {
			firstBeam.setText("begin");
		}
		if (lastBeam && lastBeam.text?.trim() !== "end") {
			lastBeam.setText("end");
		}
	}
}

/**
 * Handle slurs whose start or stop note is in `removed`:
 * - Multi-note slurs (with at least one surviving sounding note strictly inside
 *   the span) re-anchor the removed endpoint onto the adjacent surviving note.
 * - Two-note slurs (or slurs where both ends are removed) are removed cleanly.
 */
function cleanupSlursForRemoval(removed: ReadonlySet<Note>): void {
	const handled = new Set<Slur>();
	for (const note of removed) {
		for (const slur of [...note.slurs]) {
			if (handled.has(slur) || !slur.parent) {
				continue;
			}
			handled.add(slur);
			const type = slur.getAttribute("type");
			if (type !== "start" && type !== "stop") {
				slur.remove();
				pruneEmptyNotations(note);
				continue;
			}
			const partner = slur.partner;
			if (!partner?.parent) {
				slur.remove();
				pruneEmptyNotations(note);
				continue;
			}
			const partnerNote = partner.note;
			if (removed.has(partnerNote)) {
				handled.add(partner);
				slur.remove();
				partner.remove();
				pruneEmptyNotations(note);
				pruneEmptyNotations(partnerNote);
				continue;
			}
			const candidate = findReanchorNote(note, partnerNote, type, removed);
			if (candidate) {
				const notations = getOrCreateNotations(candidate);
				slur.remove();
				notations.append(slur);
				pruneEmptyNotations(note);
			} else {
				handled.add(partner);
				slur.remove();
				partner.remove();
				pruneEmptyNotations(note);
				pruneEmptyNotations(partnerNote);
			}
		}
	}
}

function findReanchorNote(
	removedEnd: Note,
	survivingEnd: Note,
	removedType: "start" | "stop",
	removed: ReadonlySet<Note>,
): Note | null {
	const part = removedEnd.closest(Part);
	if (!part) {
		return null;
	}
	const voiceId = removedEnd.voice;
	const candidates = part.measures.flatMap((measure) => {
		const notes = measure.notes.filter(
			(note) => !note.isChordMember && !note.isGrace && note.voice === voiceId,
		);
		return notes.map((note) => ({
			note,
			pos: measure.index * 1_000_000 + (onsetOf(measure, note) ?? 0),
		}));
	});
	candidates.sort((left, right) => left.pos - right.pos);

	const removedIdx = candidates.findIndex(
		(candidate) => candidate.note === removedEnd,
	);
	const partnerIdx = candidates.findIndex(
		(candidate) => candidate.note === survivingEnd,
	);
	if (removedIdx < 0 || partnerIdx < 0) {
		return null;
	}

	if (removedType === "start" && removedIdx < partnerIdx) {
		for (let i = removedIdx + 1; i < partnerIdx; i++) {
			const note = candidates[i]!.note;
			if (!note.isRest && !removed.has(note)) {
				return note;
			}
		}
	} else if (removedType === "stop" && partnerIdx < removedIdx) {
		for (let i = removedIdx - 1; i > partnerIdx; i--) {
			const note = candidates[i]!.note;
			if (!note.isRest && !removed.has(note)) {
				return note;
			}
		}
	}
	return null;
}

function unlinkAllTuplets(note: Note): void {
	for (const tuplet of [...note.tuplets]) {
		if (!tuplet.parent) {
			continue;
		}
		const partner = tuplet.partner;
		const partnerNote = partner?.closest(Note);
		tuplet.remove();
		partner?.remove();
		if (partnerNote) {
			pruneEmptyNotations(partnerNote);
		}
	}
	pruneEmptyNotations(note);
}

type PairedSpanner = MElement & {
	readonly partner: PairedSpanner | null;
};

function pairedSpannersOf(note: Note): PairedSpanner[] {
	return [
		...note.hammerOns,
		...note.pullOffs,
		...note.slides,
		...note.glissandos,
	];
}

function unlinkAllGuitarLineSpanners(note: Note): void {
	unlinkPairedSpanners(note, "all");
	unlinkWavyLines(note, "all");
}

function unlinkOutgoingGuitarLineSpanners(note: Note): void {
	unlinkPairedSpanners(note, "start");
	unlinkWavyLines(note, "start");
}

function unlinkIncomingGuitarLineSpanners(note: Note): void {
	unlinkPairedSpanners(note, "stop");
	unlinkWavyLines(note, "stop");
}

function unlinkPairedSpanners(
	note: Note,
	direction: "all" | "start" | "stop",
): void {
	const affectedNotes = new Set<Note>();
	for (const marker of pairedSpannersOf(note)) {
		if (!marker.parent) {
			continue;
		}
		if (direction !== "all" && marker.getAttribute("type") !== direction) {
			continue;
		}
		const partner = marker.partner;
		const partnerNote = partner?.closest(Note) ?? null;
		marker.remove();
		affectedNotes.add(note);
		if (partner?.parent) {
			partner.remove();
			if (partnerNote) {
				affectedNotes.add(partnerNote);
			}
		}
	}
	for (const affected of affectedNotes) {
		pruneEmptyNotations(affected);
	}
}

function unlinkWavyLines(
	note: Note,
	direction: "all" | "start" | "stop",
): void {
	const affectedNotes = new Set<Note>();
	for (const marker of [...note.wavyLines]) {
		if (!marker.parent) {
			continue;
		}
		const type = marker.getAttribute("type");
		if (direction !== "all" && type !== direction) {
			continue;
		}
		if (type === "continue") {
			marker.remove();
			affectedNotes.add(note);
			continue;
		}
		const partner = marker.partner;
		const partnerNote = partner?.closest(Note) ?? null;
		if (direction !== "all" && partnerNote === note) {
			continue;
		}
		if (partner?.parent) {
			for (const member of marker.members) {
				if (
					member.parent &&
					member.getAttribute("type") === "continue" &&
					member.closest(Note)?.voice === note.voice
				) {
					const memberNote = member.closest(Note);
					if (memberNote) {
						affectedNotes.add(memberNote);
					}
					member.remove();
				}
			}
			partner.remove();
			if (partnerNote) {
				affectedNotes.add(partnerNote);
			}
		}
		marker.remove();
		affectedNotes.add(note);
	}
	for (const affected of affectedNotes) {
		pruneEmptyNotations(affected);
	}
}

function getOrCreateNotations(note: Note): MElement {
	const existing = note.child("notations");
	if (existing) {
		return existing;
	}
	const notations = new MElement("notations");
	const after =
		note.children.find(
			(child) =>
				child instanceof MElement &&
				(child.tag === "lyric" ||
					child.tag === "play" ||
					child.tag === "listen"),
		) ?? null;
	note.insertBefore(notations, after);
	return notations;
}

export function pruneEmptyNotations(note: Note): void {
	for (const notations of [...note.childrenNamed("notations")]) {
		for (const block of [
			...notations.childrenNamed("technical"),
			...notations.childrenNamed("ornaments"),
		]) {
			if (block.children.length === 0) {
				block.remove();
			}
		}
		if (notations.children.length === 0) {
			notations.remove();
		}
	}
}
