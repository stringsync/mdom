import type { DirectionSpec, NavigationSpec } from "../../direction";
import type { Measure } from "../../measure";
import type { Note } from "../../note";
import { parseChordSymbol } from "./abc-chord-symbols";
import { type AbcOptions, reportUnsupported } from "./abc-options";
import type { ParsedTempoField } from "./abc-theory";

/** Emit a tempo direction (`Q:`) onto `measure`. */
export function emitTempoDirection(
	measure: Measure,
	tempo: ParsedTempoField,
	onset?: number,
): void {
	const spec: DirectionSpec = {
		placement: "above",
		directive: onset === undefined,
		onset,
	};
	if (tempo.text) {
		spec.words = tempo.text;
	}
	if (tempo.beatUnit && tempo.perMinute !== null) {
		spec.metronome = {
			beatUnit: tempo.beatUnit,
			dots: tempo.dots > 0 ? tempo.dots : undefined,
			perMinute: tempo.perMinute,
		};
	}
	if (tempo.quarterBpm !== null) {
		spec.tempo = tempo.quarterBpm;
	}
	if (spec.words || spec.metronome) {
		measure.addDirection(spec);
	}
}

/** Emit quoted ABC chord symbols (`Harmony`) and text annotations (`Direction`) onto `measure`. */
export function emitAbcAnnotations(
	measure: Measure,
	annotations: readonly string[],
	staff?: string,
	onset?: number,
): void {
	for (const raw of annotations) {
		if (raw.length === 0) {
			continue;
		}
		const first = raw[0]!;
		if (
			first === "^" ||
			first === "_" ||
			first === "<" ||
			first === ">" ||
			first === "@"
		) {
			const text =
				first === "@"
					? stripAtOffsetPrefix(raw.slice(1)).trim()
					: raw.slice(1).trim();
			if (text.length > 0) {
				measure.addDirection({
					words: text,
					placement: first === "_" ? "below" : "above",
					staff,
					onset,
				});
			}
			continue;
		}

		const harmony = parseChordSymbol(raw);
		if (harmony) {
			measure.addHarmony({
				...harmony,
				staff,
				onset,
			});
		} else {
			measure.addDirection({
				words: raw,
				placement: "above",
				staff,
				onset,
			});
		}
	}
}

/** Emit dynamics and navigation marks that precede a note onto `measure`. */
export function emitPreNoteDecorations(
	measure: Measure,
	decorations: readonly string[],
	staff?: string,
	onset?: number,
): void {
	for (const raw of decorations) {
		const lowered = raw.toLowerCase();
		if (DYNAMIC_DECORATIONS.has(lowered)) {
			measure.addDirection({
				dynamics: lowered,
				placement: "below",
				staff,
				onset,
			});
			continue;
		}
		const nav = NAVIGATION_DECORATIONS.get(lowered);
		if (nav) {
			measure.addNavigation({ ...nav, onset });
		}
	}
}

/** Apply note-attached ABC decorations (articulations, fermata, bowing, arpeggio, vibrato). */
export function applyNoteDecorations(
	note: Note,
	decorations: readonly string[],
	opts: AbcOptions,
): void {
	for (const raw of decorations) {
		const lowered = raw.toLowerCase();
		if (
			DYNAMIC_DECORATIONS.has(lowered) ||
			NAVIGATION_DECORATIONS.has(lowered)
		) {
			continue;
		}
		const articulation = ARTICULATION_DECORATIONS.get(lowered);
		if (articulation) {
			note.addArticulation(articulation);
			continue;
		}
		if (lowered === "fermata") {
			note.setFermata("upright");
			continue;
		}
		if (lowered === "invertedfermata") {
			note.setFermata("inverted");
			continue;
		}
		if (lowered === "upbow") {
			note.setBowing("up");
			continue;
		}
		if (lowered === "downbow") {
			note.setBowing("down");
			continue;
		}
		if (lowered === "arpeggio") {
			note.setArpeggiate({ direction: null });
			continue;
		}
		if (lowered === "trill" || lowered === "roll") {
			note.addVibrato(note);
			continue;
		}
		reportUnsupported(`decoration "!${raw}!"`, opts);
	}
}

const DYNAMIC_DECORATIONS = new Set([
	"pppp",
	"ppp",
	"pp",
	"p",
	"mp",
	"mf",
	"f",
	"ff",
	"fff",
	"ffff",
	"sfz",
	"sf",
	"fp",
	"fz",
	"rfz",
	"rf",
]);

const ARTICULATION_DECORATIONS: ReadonlyMap<string, string> = new Map([
	["staccato", "staccato"],
	["accent", "accent"],
	["emphasis", "accent"],
	[">", "accent"],
	["tenuto", "tenuto"],
	["marcato", "strong-accent"],
	["^", "strong-accent"],
	["breath", "breath-mark"],
]);

const NAVIGATION_DECORATIONS: ReadonlyMap<string, NavigationSpec> = new Map([
	["segno", { kind: "segno" }],
	["coda", { kind: "coda" }],
	["fine", { kind: "fine" }],
	["d.c.", { kind: "da-capo" }],
	["d.c.alfine", { kind: "da-capo", until: "fine" }],
	["d.c.alcoda", { kind: "da-capo", until: "coda" }],
	["d.s.", { kind: "dal-segno" }],
	["d.s.alfine", { kind: "dal-segno", until: "fine" }],
	["d.s.alcoda", { kind: "dal-segno", until: "coda" }],
	["dacoda", { kind: "to-coda" }],
]);

function stripAtOffsetPrefix(raw: string): string {
	let pos = 0;
	while (pos < raw.length && raw[pos] !== " " && raw[pos] !== "\t") {
		pos++;
	}
	return pos < raw.length ? raw.slice(pos) : raw;
}
