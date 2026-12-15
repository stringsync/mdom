import type { Syllabic } from "../../lyric";
import type {
	AbcClefSpec,
	ParsedKeyField,
	ParsedMeterField,
	ParsedTempoField,
	Rational,
} from "./abc-theory";

/** Parsed single-tune ABC AST ready to be lowered into an `MDocument`. */
export interface AbcTune {
	referenceNumber: string;
	titles: string[];
	composers: string[];
	lyricists: string[];
	source: string | null;
	rights: string | null;
	rhythm: string | null;
	initialMeter: ParsedMeterField | null;
	initialUnitLength: Rational;
	initialKey: ParsedKeyField;
	initialTempo: ParsedTempoField | null;
	scoreLayout: AbcScoreLayout | null;
	voiceOrder: string[];
	voices: Map<string, AbcVoiceStream>;
}

/** Multi-staff / multi-voice grouping parsed from `%%score` or `%%staves`. */
export interface AbcScoreLayout {
	/** Each part owns one or more staves; each staff holds one or more ABC voice IDs. */
	parts: AbcScorePartLayout[];
}

/** Layout of one part in `%%score` / `%%staves`. */
export interface AbcScorePartLayout {
	staves: string[][];
}

/** One ABC voice stream (`V:`) across all measures in the tune. */
export interface AbcVoiceStream {
	id: string;
	name: string | null;
	shortName: string | null;
	clef: AbcClefSpec | null;
	octaveShift: number;
	transpose: number | null;
	measures: AbcMeasure[];
}

/** One measure inside a voice stream, containing one or more overlays (`&`). */
export interface AbcMeasure {
	leftBarline: AbcBarline | null;
	rightBarline: AbcBarline | null;
	voltaStart: AbcVolta | null;
	voltaEnd: "stop" | "discontinue" | null;
	keyChange: ParsedKeyField | null;
	meterChange: ParsedMeterField | null;
	tempoChange: ParsedTempoField | null;
	clefChange: AbcClefSpec | null;
	rehearsal: string | null;
	/** Positive count for `Z<n>` multi-measure rests; null for normal measures. */
	multiMeasureRest: number | null;
	/** Primary voice is index 0; `&` overlays append additional voices at beat 0. */
	overlays: AbcOverlay[];
}

/** A single voice pass within one measure. */
export interface AbcOverlay {
	events: AbcEvent[];
}

/** Barline style and repeat direction at a measure edge. */
export interface AbcBarline {
	barStyle?: string;
	repeat?: "forward" | "backward";
}

/** Volta bracket passes (`[1`, `[1,3`, `[1-3`). */
export interface AbcVolta {
	numbers: number[];
	text: string;
}

/** Parsed ABC pitch prior to measure/key accidental resolution. */
export interface AbcPitch {
	step: "A" | "B" | "C" | "D" | "E" | "F" | "G";
	octave: number;
	/** Explicit accidental written before the pitch (`-2..+2`), or null to inherit key/measure state. */
	explicitAccidental: number | null;
}

/** Grace note inside `{...}` or `{/...}`. */
export interface AbcGraceNote {
	pitch: AbcPitch;
	slash: boolean;
}

/** One aligned `w:` lyric syllable or melisma extension attached to a note or chord. */
export interface AbcLyricEntry {
	verse: string;
	text: string | null;
	syllabic: Syllabic | null;
	extend: "start" | "continue" | "stop" | boolean | null;
}

/** Tuplet metadata carried by each note/chord/rest inside `(p:q:r`. */
export interface AbcTupletInfo {
	actual: number;
	normal: number;
	start: boolean;
	stop: boolean;
}

/** A pitched note event. */
export interface AbcNoteEvent {
	kind: "note";
	pitch: AbcPitch;
	duration: Rational;
	tuplet: AbcTupletInfo | null;
	tieOut: boolean;
	slursStart: number;
	slursStop: number;
	graces: AbcGraceNote[];
	decorations: string[];
	annotations: string[];
	lyrics: AbcLyricEntry[];
}

/** A simultaneous chord `[CEG]` event. */
export interface AbcChordEvent {
	kind: "chord";
	pitches: AbcPitch[];
	duration: Rational;
	tuplet: AbcTupletInfo | null;
	tieOut: boolean;
	noteTieOuts: boolean[];
	slursStart: number;
	slursStop: number;
	graces: AbcGraceNote[];
	decorations: string[];
	annotations: string[];
	lyrics: AbcLyricEntry[];
}

/** A visible (`z`) or invisible (`x`) rest event. */
export interface AbcRestEvent {
	kind: "rest";
	invisible: boolean;
	duration: Rational;
	tuplet: AbcTupletInfo | null;
	decorations: string[];
	annotations: string[];
}

/** A mid-measure inline change (`[K:...]`, `[M:...]`, `[Q:...]`). */
export interface AbcInlineChangeEvent {
	kind: "inline-change";
	key?: ParsedKeyField;
	meter?: ParsedMeterField;
	tempo?: ParsedTempoField;
	clef?: AbcClefSpec;
}

/** Union of events within a measure overlay. */
export type AbcEvent =
	| AbcNoteEvent
	| AbcChordEvent
	| AbcRestEvent
	| AbcInlineChangeEvent;
