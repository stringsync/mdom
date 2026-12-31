import type { Note, PitchSpec } from "../../note";
import type {
	AlphaTexBeat,
	AlphaTexNote,
	AlphaTexStaff,
	AlphaTexTupletRatio,
} from "./alpha-tex-ast";

/** Pending note-to-note spanner waiting for the next note on the matching string or voice. */
export interface PendingNoteLink {
	readonly note: Note;
	readonly midi: number;
	readonly string: number | null;
	readonly kind: "hammer" | "pull" | "slide-legato" | "slide-shift";
}

/** Last fretted note recorded on one string so `-.string` ties inherit its fret and pitch. */
export interface PreviousStringState {
	readonly note: Note;
	readonly fret: number;
	readonly pitch: PitchSpec;
}

/** Cross-measure state for ties, hammer-ons, pull-offs, slides, slurs, and lyric targets in one voice. */
export interface VoiceRenderState {
	readonly lastByString: Map<number, PreviousStringState>;
	lastLead: { note: Note; pitch: PitchSpec } | null;
	pendingLinks: PendingNoteLink[];
	readonly openSlurs: Map<string, Note>;
	readonly lyricTargetsByBar: Map<number, Note[]>;
	/** Deferred spanner writes flushed after all notes in the track exist so span-number indexing scans the part once. */
	readonly pendingSpans: Array<() => void>;
}

/** Applies alphaTex guitar techniques, spanners, tuplet brackets, and lyrics to mdom {@link Note}s. */
export class AlphaTexTechniqueApplier {
	/** Create empty cross-measure state for one rendered voice. */
	createVoiceState(): VoiceRenderState {
		return {
			lastByString: new Map(),
			lastLead: null,
			pendingLinks: [],
			openSlurs: new Map(),
			lyricTargetsByBar: new Map(),
			pendingSpans: [],
		};
	}

	/** Apply note-level and beat-level techniques, updating `nextPending` for outgoing note links. */
	applyNoteAndBeatEffects(
		mNote: Note,
		astNote: AlphaTexNote,
		beat: AlphaTexBeat,
		midi: number,
		stringNum: number | null,
		state: VoiceRenderState,
		nextPending: PendingNoteLink[],
	): void {
		const ne = astNote.effects;
		const be = beat.effects;

		if (astNote.isTiedFromPrevious || ne.tie) {
			const prev =
				stringNum !== null
					? state.lastByString.get(stringNum)?.note
					: state.lastLead?.note;
			if (prev) {
				state.pendingSpans.push(() => prev.addTie(mNote));
			}
		}

		for (const link of state.pendingLinks) {
			const matchesString =
				link.string === null || stringNum === null || link.string === stringNum;
			if (!matchesString) {
				continue;
			}
			const origin = link.note;
			if (link.kind === "hammer") {
				// alphaTex `{h}` denotes either hammer-on or pull-off depending on pitch direction.
				const isPull = midi < link.midi;
				state.pendingSpans.push(() => {
					if (isPull) {
						origin.addPullOff(mNote);
					} else {
						origin.addHammerOn(mNote);
					}
				});
			} else if (link.kind === "pull") {
				state.pendingSpans.push(() => origin.addPullOff(mNote));
			} else if (link.kind === "slide-legato") {
				state.pendingSpans.push(() => {
					origin.addSlide(mNote);
					origin.addSlur(mNote);
				});
			} else if (link.kind === "slide-shift") {
				state.pendingSpans.push(() => origin.addSlide(mNote));
			}
		}

		if (ne.hammerOn) {
			nextPending.push({
				note: mNote,
				midi,
				string: stringNum,
				kind: "hammer",
			});
		}
		if (ne.pullOff) {
			nextPending.push({
				note: mNote,
				midi,
				string: stringNum,
				kind: "pull",
			});
		}
		if (ne.slide === "legato") {
			nextPending.push({
				note: mNote,
				midi,
				string: stringNum,
				kind: "slide-legato",
			});
		} else if (ne.slide === "shift") {
			nextPending.push({
				note: mNote,
				midi,
				string: stringNum,
				kind: "slide-shift",
			});
		} else if (ne.slide === "into-below") {
			mNote.addArticulation("scoop");
		} else if (ne.slide === "into-above") {
			mNote.addArticulation("plop");
		} else if (ne.slide === "out-up") {
			mNote.addArticulation("doit");
		} else if (ne.slide === "out-down") {
			mNote.addArticulation("falloff");
		}

		if (ne.slurId !== null) {
			const open = state.openSlurs.get(ne.slurId);
			if (open) {
				state.pendingSpans.push(() => open.addSlur(mNote));
				state.openSlurs.delete(ne.slurId);
			} else {
				state.openSlurs.set(ne.slurId, mNote);
			}
		}

		if (ne.bend) {
			const peak = Math.max(...ne.bend.points);
			if (peak > 0) {
				// alphaTex bend coordinates are quarter-tones (2 quarter-tones per semitone).
				const semitones = peak / 2;
				const preBend = ne.bend.points[0]! > 0;
				const release =
					ne.bend.points.length >= 2 && ne.bend.points.at(-1)! < peak;
				mNote.setBend({
					semitones,
					...(preBend ? { preBend: true } : {}),
					...(release ? { release: true } : {}),
				});
			}
		}

		if (ne.harmonic === "natural") {
			mNote.setHarmonic({ kind: "natural" });
		} else if (
			ne.harmonic === "artificial" ||
			ne.harmonic === "pinch" ||
			ne.harmonic === "semi"
		) {
			mNote.setHarmonic({ kind: "artificial" });
		} else if (ne.harmonic === "tap") {
			mNote.setHarmonic({ kind: "artificial" });
			mNote.setTap({});
		}

		if (ne.dead || ne.ghost) {
			mNote.setNotehead({
				value: ne.dead ? "x" : "normal",
				...(ne.ghost ? { parentheses: true } : {}),
			});
		}

		if (ne.tap) {
			mNote.setTap({});
		}
		if (ne.palmMute || be.palmMute) {
			mNote.setPalmMuted(true);
		}
		if (ne.letRing || be.letRing) {
			mNote.setLetRing(true);
		}
		if (ne.vibrato || be.vibrato) {
			state.pendingSpans.push(() => mNote.addVibrato(mNote));
		}
		if (ne.staccato || be.staccato) {
			mNote.addArticulation("staccato");
		}
		if (ne.accent || be.accent) {
			mNote.addArticulation("accent");
		}
		if (ne.heavyAccent || be.heavyAccent) {
			mNote.addArticulation("strong-accent");
		}
		if (ne.tenuto || be.tenuto) {
			mNote.addArticulation("tenuto");
		}
		if (be.fermata) {
			mNote.setFermata("upright", be.fermata);
		}
		if (be.arpeggiate) {
			mNote.setArpeggiate({ direction: be.arpeggiate });
		}
		if (be.tremoloMarks !== null) {
			mNote.setTremolo(be.tremoloMarks);
		}
		if (be.stem !== null) {
			mNote.setStem(be.stem);
		}
	}

	/** Group consecutive tuplet beats within one measure and queue paired `<tuplet>` brackets. */
	applyTupletBrackets(
		entries: Array<{ note: Note; ratio: AlphaTexTupletRatio | null }>,
		state: VoiceRenderState,
	): void {
		let index = 0;
		while (index < entries.length) {
			const ratio = entries[index]!.ratio;
			if (!ratio) {
				index++;
				continue;
			}
			const start = index;
			let count = 1;
			while (
				index + 1 < entries.length &&
				count < ratio.actualNotes &&
				sameTupletRatio(entries[index + 1]!.ratio, ratio)
			) {
				index++;
				count++;
			}
			const first = entries[start]!.note;
			const last = entries[index]!.note;
			state.pendingSpans.push(() => {
				first.addTuplet(last, {
					bracket: true,
					showNumber: "actual",
				});
			});
			index++;
		}
	}

	/** Distribute staff-level `\lyrics` lines across non-rest, non-tied lead notes starting at each line's bar offset. */
	applyStaffLyrics(
		staff: AlphaTexStaff,
		state: VoiceRenderState,
		maxBars: number,
	): void {
		for (let lineIndex = 0; lineIndex < staff.lyrics.length; lineIndex++) {
			const line = staff.lyrics[lineIndex]!;
			const verse = String(lineIndex + 1);
			const targets: Note[] = [];
			for (let barIndex = line.startBar; barIndex < maxBars; barIndex++) {
				const barNotes = state.lyricTargetsByBar.get(barIndex);
				if (barNotes) {
					targets.push(...barNotes);
				}
			}
			const count = Math.min(line.syllables.length, targets.length);
			for (let index = 0; index < count; index++) {
				const syllable = line.syllables[index]!;
				targets[index]!.setLyric({
					verse,
					text: syllable.text,
					syllabic: syllable.syllabic,
				});
			}
		}
	}
}

function sameTupletRatio(
	left: AlphaTexTupletRatio | null,
	right: AlphaTexTupletRatio,
): boolean {
	return (
		left !== null &&
		left.actualNotes === right.actualNotes &&
		left.normalNotes === right.normalNotes
	);
}
