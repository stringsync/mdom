import type { FermataShape, NoteType, PitchSpec } from "../../note";

/** Top-level parsed alphaTex score representation. */
export interface AlphaTexScore {
	title: string | null;
	subtitle: string | null;
	artist: string | null;
	album: string | null;
	words: string | null;
	music: string | null;
	copyright: string | null;
	tab: string | null;
	tempo: AlphaTexTempo | null;
	timeSignature: AlphaTexTimeSignature | null;
	keySignature: AlphaTexKeySignature | null;
	tracks: AlphaTexTrack[];
}

/** Tempo mark with quarter-note BPM and optional label. */
export interface AlphaTexTempo {
	bpm: number;
	label: string | null;
}

/** Time signature declaration. */
export interface AlphaTexTimeSignature {
	beats: number;
	beatType: number;
	symbol: "common" | "cut" | null;
}

/** Key signature declaration. */
export interface AlphaTexKeySignature {
	fifths: number;
	mode: "major" | "minor";
}

/** Clef declaration. */
export interface AlphaTexClef {
	sign: "G" | "F" | "C" | "TAB" | "percussion";
	line: number;
	octaveChange: number | null;
}

/** Single open-string tuning pitch with precomputed MIDI number. */
export interface AlphaTexTuningPitch {
	step: string;
	alter: number;
	octave: number;
	midi: number;
}

/** Chord fretboard diagram declared via `\chord`. */
export interface AlphaTexChordDef {
	name: string;
	frets: Array<number | null>;
}

/** Track-level lyric line declared via `\lyrics`. */
export interface AlphaTexLyricLine {
	startBar: number;
	syllables: AlphaTexLyricSyllable[];
}

/** Single lyric syllable parsed from a `\lyrics` line. */
export interface AlphaTexLyricSyllable {
	text: string;
	syllabic: "single" | "begin" | "middle" | "end";
}

/** One track (MusicXML `<part>`). */
export interface AlphaTexTrack {
	name: string | null;
	shortName: string | null;
	instrumentProgram: number | null;
	chords: Map<string, AlphaTexChordDef>;
	staves: AlphaTexStaff[];
}

/** Staff display configuration requested by `\staff`. */
export type AlphaTexStaffMode = "auto" | "score" | "tabs" | "score-tabs";

/** One logical staff block within a track. */
export interface AlphaTexStaff {
	mode: AlphaTexStaffMode;
	clef: AlphaTexClef | null;
	/** Strings ordered high-to-low (string 1 first), or null for non-stringed tuning. */
	tuning: AlphaTexTuningPitch[] | null;
	hasExplicitTuning: boolean;
	capo: number;
	lyrics: AlphaTexLyricLine[];
	voices: AlphaTexVoice[];
}

/** One voice within a staff. */
export interface AlphaTexVoice {
	bars: AlphaTexBar[];
}

/** One measure within a voice. */
export interface AlphaTexBar {
	timeSignature: AlphaTexTimeSignature | null;
	keySignature: AlphaTexKeySignature | null;
	clef: AlphaTexClef | null;
	tempo: AlphaTexTempo | null;
	repeatStart: boolean;
	repeatEndCount: number | null;
	alternateEndings: number[] | null;
	doubleBar: boolean;
	anacrusis: boolean;
	sectionMarker: string | null;
	beats: AlphaTexBeat[];
}

/** Tuplet ratio attached to a beat. */
export interface AlphaTexTupletRatio {
	actualNotes: number;
	normalNotes: number;
}

/** Beat-level effects shared by all notes in the beat. */
export interface AlphaTexBeatEffects {
	dots: number;
	tuplet: AlphaTexTupletRatio | null;
	dynamics: string | null;
	chordName: string | null;
	text: string | null;
	lyric: string | null;
	palmMute: boolean;
	letRing: boolean;
	vibrato: boolean;
	staccato: boolean;
	accent: boolean;
	heavyAccent: boolean;
	tenuto: boolean;
	fermata: FermataShape | null;
	arpeggiate: "up" | "down" | null;
	tremoloMarks: number | null;
	stem: "up" | "down" | null;
	tempo: AlphaTexTempo | null;
}

/** One rhythmic event (rest, single note, or chord). */
export interface AlphaTexBeat {
	isRest: boolean;
	duration: NoteType;
	notes: AlphaTexNote[];
	effects: AlphaTexBeatEffects;
}

/** Bend curve parsed from `{b (...)}` in quarter-tone units. */
export interface AlphaTexBend {
	points: number[];
}

/** Harmonic style parsed from `{nh}`, `{ah}`, `{ph}`, `{th}`, `{sh}`. */
export type AlphaTexHarmonicKind =
	| "natural"
	| "artificial"
	| "pinch"
	| "tap"
	| "semi";

/** Slide type parsed from `{sl}`, `{ss}`, `{sib}`, `{sia}`, `{sou}`, `{sod}`. */
export type AlphaTexSlideKind =
	| "legato"
	| "shift"
	| "into-below"
	| "into-above"
	| "out-up"
	| "out-down";

/** Note-level effects attached to an individual note. */
export interface AlphaTexNoteEffects {
	hammerOn: boolean;
	pullOff: boolean;
	bend: AlphaTexBend | null;
	slide: AlphaTexSlideKind | null;
	harmonic: AlphaTexHarmonicKind | null;
	vibrato: boolean;
	palmMute: boolean;
	letRing: boolean;
	dead: boolean;
	ghost: boolean;
	tap: boolean;
	tie: boolean;
	slurId: string | null;
	staccato: boolean;
	accent: boolean;
	heavyAccent: boolean;
	tenuto: boolean;
}

/** Single note inside a beat: either tablature (`fret.string`) or pitched (`C#4`). */
export interface AlphaTexNote {
	kind: "tab" | "pitched";
	/** 1-based string index for tablature notes; null for pitched notes. */
	string: number | null;
	/** Fret number (0..36) for tablature notes; null for dead/tied/pitched notes. */
	fret: number | null;
	/** Pitch for pitched notes; null for tablature notes until resolved. */
	pitch: PitchSpec | null;
	/** True when written as `-.string` or `t.string` (tie from previous note on same string). */
	isTiedFromPrevious: boolean;
	effects: AlphaTexNoteEffects;
}
