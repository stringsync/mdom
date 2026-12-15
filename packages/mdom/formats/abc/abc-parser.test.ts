import { describe, expect, it } from "bun:test";
import { Dispatcher } from "core/events";
import { schemaErrors } from "../../music-xml-schema";
import { MusicXMLSerializer } from "../../music-xml-serializer";
import type { AbcEvents } from "./abc-options";
import { AbcParser } from "./abc-parser";

describe("AbcParser", () => {
	const parser = new AbcParser();

	it("parses core headers, pitches, octaves, durations, and validates against MusicXML XSD", () => {
		const abc = [
			"X:1",
			"T:Scale Study",
			"T:Alternate Subtitle",
			"C:Traditional",
			"S:Field Recording",
			"Z:Public Domain",
			"M:4/4",
			"L:1/4",
			'Q:"Moderato" 1/4=108',
			"K:G",
			"G, A, B, C | D E F G | A B c d | e f g a' |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);

		expect(doc.score.title).toBe("Scale Study");
		expect(doc.score.movementNumber).toBe("1");
		expect(doc.score.creators).toEqual([
			{ text: "Traditional", type: "composer" },
		]);
		expect(doc.score.source).toBe("Field Recording");
		expect(doc.score.rights).toEqual([{ text: "Public Domain", type: null }]);

		const part = doc.score.parts[0]!;
		expect(part.measures.length).toBe(4);
		const m1 = part.measures[0]!;
		expect(m1.getKey()?.fifths).toBe(1);
		expect(m1.getKey()?.mode).toBe("major");
		expect(m1.getTime()?.beats).toBe("4");
		expect(m1.getTime()?.beatType).toBe("4");
		expect(m1.getClef()?.sign).toBe("G");
		expect(m1.directions[0]?.words).toEqual(["Moderato"]);
		expect(m1.directions[0]?.soundTempo).toBe(108);

		expect(
			m1.notes.map((note) => [
				note.pitch?.step,
				note.pitch?.octave,
				note.pitch?.alter,
			]),
		).toEqual([
			["G", 3, 0],
			["A", 3, 0],
			["B", 3, 0],
			["C", 4, 0],
		]);
		expect(part.measures[1]!.notes[2]!.pitch).toMatchObject({
			step: "F",
			octave: 4,
			alter: 1,
		});
		expect(part.measures[3]!.notes[3]!.pitch).toMatchObject({
			step: "A",
			octave: 6,
			alter: 0,
		});
	});

	it("handles modes, explicit key accidentals, clefs, and octave/transpose modifiers in K:", () => {
		const dorian = parser.parseFromString(
			"X:1\nM:4/4\nL:1/4\nK:D dorian bass\nD, E, F, G, |",
		);
		expect(schemaErrors(dorian)).toEqual([]);
		const dorianMeasure = dorian.score.parts[0]!.measures[0]!;
		expect(dorianMeasure.getKey()?.fifths).toBe(0);
		expect(dorianMeasure.getKey()?.mode).toBe("dorian");
		expect(dorianMeasure.getClef()?.sign).toBe("F");
		expect(dorianMeasure.getClef()?.line).toBe(4);

		const mixolydian = parser.parseFromString(
			"X:1\nM:4/4\nL:1/4\nK:A mixolydian treble-8\nA B c d |",
		);
		expect(schemaErrors(mixolydian)).toEqual([]);
		const mixM = mixolydian.score.parts[0]!.measures[0]!;
		expect(mixM.getKey()?.fifths).toBe(2);
		expect(mixM.getKey()?.mode).toBe("mixolydian");
		expect(mixM.getClef()?.octaveChange).toBe(-1);

		const explicitKey = parser.parseFromString(
			"X:1\nM:4/4\nL:1/4\nK:C ^f _b\nF B f b |",
		);
		expect(schemaErrors(explicitKey)).toEqual([]);
		const expM = explicitKey.score.parts[0]!.measures[0]!;
		expect(expM.notes.map((note) => note.pitch?.alter)).toEqual([1, -1, 1, -1]);
	});

	it("scopes explicit accidentals to the measure and carries tied accidentals across barlines", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/4",
			"K:C",
			"^F F f ^F- | F F _B =B |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2] = doc.score.parts[0]!.measures;

		expect(
			m1!.notes.map((note) => [
				note.pitch?.step,
				note.pitch?.octave,
				note.pitch?.alter,
				note.accidental?.value ?? null,
			]),
		).toEqual([
			["F", 4, 1, "sharp"],
			["F", 4, 1, null],
			["F", 5, 0, null],
			["F", 4, 1, "sharp"],
		]);
		expect(m1!.notes[3]!.ties.length).toBe(1);
		expect(m2!.notes[0]!.pitch?.alter).toBe(1);
		expect(m2!.notes[2]!.pitch?.alter).toBe(-1);
		expect(m2!.notes[2]!.accidental?.value).toBe("flat");
		expect(m2!.notes[3]!.pitch?.alter).toBe(0);
		expect(m2!.notes[3]!.accidental?.value).toBe("natural");
	});

	it("parses durations, compound durations, broken rhythms, rests, and multi-measure rests", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/8",
			"K:C",
			"C2 D/2 E/2 F3 G | A>B c<d z2 x2 | C5 D3 | Z2 |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const measures = doc.score.parts[0]!.measures;
		expect(measures.length).toBe(5);

		expect(measures[0]!.notes.map((note) => [note.type, note.dots])).toEqual([
			["quarter", 0],
			["16th", 0],
			["16th", 0],
			["quarter", 1],
			["eighth", 0],
		]);

		expect(
			measures[1]!.notes.map((note) => [note.type, note.dots, note.isRest]),
		).toEqual([
			["eighth", 1, false],
			["16th", 0, false],
			["16th", 0, false],
			["eighth", 1, false],
			["quarter", 0, true],
			["quarter", 0, true],
		]);
		expect(measures[1]!.notes[5]!.getAttribute("print-object")).toBe("no");

		expect(measures[2]!.notes.map((note) => [note.type, note.dots])).toEqual([
			["half", 0],
			["eighth", 0],
			["quarter", 1],
		]);
		expect(measures[2]!.notes[0]!.ties.length).toBe(1);

		expect(measures[3]!.notes[0]!.isRest).toBe(true);
		expect(measures[4]!.notes[0]!.isRest).toBe(true);
	});

	it("parses chords, tuplets, ties, and slurs", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/4",
			"K:C",
			"[CEG]2 (3ABC (D E) | [C-E-G-]2 [CEG]2 |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2] = doc.score.parts[0]!.measures;

		expect(m1!.chords[0]!.notes.map((note) => note.pitch?.step)).toEqual([
			"C",
			"E",
			"G",
		]);
		expect(m1!.chords[0]!.notes[0]!.type).toBe("half");

		const tripletNotes = m1!.notes.slice(3, 6);
		expect(tripletNotes.map((note) => note.timeModification)).toEqual([
			{ actual: 3, normal: 2, normalType: null, normalDots: 0 },
			{ actual: 3, normal: 2, normalType: null, normalDots: 0 },
			{ actual: 3, normal: 2, normalType: null, normalDots: 0 },
		]);
		expect(tripletNotes[0]!.tuplets.length).toBe(1);
		expect(tripletNotes[2]!.tuplets.length).toBe(1);

		const slurStart = m1!.notes[6]!;
		const slurEnd = m1!.notes[7]!;
		expect(slurStart.slurs.length).toBe(1);
		expect(slurEnd.slurs.length).toBe(1);

		expect(m2!.chords[0]!.notes.every((note) => note.ties.length === 1)).toBe(
			true,
		);
	});

	it("parses repeats, double/final barlines, and volta endings", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/4",
			"K:C",
			"|: C D E F |1 G A B c :|2 G F E C |]",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2, m3] = doc.score.parts[0]!.measures;

		expect(m1!.barlines.find((bar) => bar.location === "left")?.repeat).toBe(
			"forward",
		);
		expect(
			m2!.barlines.find((bar) => bar.location === "left")?.ending,
		).toMatchObject({
			type: "start",
			numbers: [1],
		});
		const m2Right = m2!.barlines.find((bar) => bar.location === "right");
		expect(m2Right?.repeat).toBe("backward");
		expect(m2Right?.ending?.type).toBe("stop");

		expect(
			m3!.barlines.find((bar) => bar.location === "left")?.ending,
		).toMatchObject({
			type: "start",
			numbers: [2],
		});
		const m3Right = m3!.barlines.find((bar) => bar.location === "right");
		expect(m3Right?.barStyle).toBe("light-heavy");
		expect(m3Right?.ending?.type).toBe("discontinue");
	});

	it("parses chord symbols into Harmony and text annotations into Direction", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/2",
			"K:C",
			'"^Intro" "Am7" A "G/B" B | "F#m7b5" c "D7sus4" d | "Cmaj7" e "Cadd9" g |',
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2, m3] = doc.score.parts[0]!.measures;

		expect(m1!.directions[0]?.words).toEqual(["Intro"]);
		expect(
			m1!.harmonies.map((harmony) => [
				harmony.root?.step,
				harmony.kind?.value,
				harmony.bass?.step,
			]),
		).toEqual([
			["A", "minor-seventh", undefined],
			["G", "major", "B"],
		]);
		expect(
			m2!.harmonies.map((harmony) => [
				harmony.root?.step,
				harmony.root?.alter,
				harmony.kind?.value,
			]),
		).toEqual([
			["F", 1, "half-diminished"],
			["D", null, "suspended-fourth"],
		]);
		expect(m3!.harmonies[0]?.kind?.value).toBe("major-seventh");
		expect(m3!.harmonies[1]?.degrees).toContainEqual(
			expect.objectContaining({ value: 9, alter: 0, type: "add" }),
		);
	});

	it("aligns single- and multi-verse w: lyrics with hyphens, melismas, skips, and barlines", () => {
		const abc = [
			"X:1",
			"M:4/4",
			"L:1/4",
			"K:C",
			"C D E F | G A B c |",
			"w: A-maz-ing grace | how_ * sound",
			"w: Sec-ond verse line | of~the song |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2] = doc.score.parts[0]!.measures;

		expect(
			m1!.notes.map((note) => [
				note.getLyric("1")?.syllable,
				note.getLyric("1")?.syllabic,
			]),
		).toEqual([
			["A", "begin"],
			["maz", "middle"],
			["ing", "end"],
			["grace", "single"],
		]);
		expect(m2!.notes[0]!.getLyric("1")?.syllable).toBe("how");
		expect(m2!.notes[0]!.getLyric("1")?.extendType).toBe("start");
		expect(m2!.notes[1]!.getLyric("1")?.extendType).toBe("stop");
		expect(m2!.notes[2]!.getLyric("1")).toBeNull();
		expect(m2!.notes[3]!.getLyric("1")?.syllable).toBe("sound");

		// Verse 2 includes non-breaking space `of~the` -> "of the".
		expect(m2!.notes[0]!.getLyric("2")?.syllable).toBe("of the");
		expect(m2!.notes[1]!.getLyric("2")?.syllable).toBe("song");
	});

	it("supports multi-voice parts, %%score grand staff grouping, and & measure overlays", () => {
		const abc = [
			"X:1",
			"T:Piano & Melody",
			"M:4/4",
			"L:1/4",
			"%%score Melody {RH LH}",
			'V:Melody name="Voice" snm="Voc" clef=treble',
			'V:RH name="Piano" snm="Pno" clef=treble',
			"V:LH clef=bass",
			"K:C",
			"[V:Melody] c d e f | g4 |",
			"[V:RH] E F G A & C4 | B4 |",
			"[V:LH] C,2 G,,2 | C,4 |",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.parts.length).toBe(2);
		expect(doc.score.parts[0]!.label).toBe("Voice");
		expect(doc.score.parts[0]!.abbreviation).toBe("Voc");
		expect(doc.score.parts[1]!.label).toBe("Piano");
		expect(doc.score.parts[1]!.staveCount).toBe(2);

		const pianoM1 = doc.score.parts[1]!.measures[0]!;
		expect(pianoM1.getClef("1")?.sign).toBe("G");
		expect(pianoM1.getClef("2")?.sign).toBe("F");
		// RH overlay created two voices on staff 1, plus LH on staff 2.
		expect(pianoM1.voices.length).toBe(3);
	});

	it("imports grace notes, decorations, inline changes, and pickup measures", () => {
		const abc = [
			"X:1",
			"T:Cooley's (excerpt)",
			"R:Reel",
			"M:4/4",
			"L:1/8",
			"K:Edor",
			"D2 |: !mf! {g}EBBA B2 EB | .B2 AB dBAG | [K:G] HF4 [M:3/4] !accent! G2 A2 B2 :|",
		].join("\n");

		const doc = parser.parseFromString(abc);
		expect(schemaErrors(doc)).toEqual([]);
		const measures = doc.score.parts[0]!.measures;
		expect(measures[0]!.number).toBe("0");
		expect(measures[0]!.isImplicit).toBe(true);
		expect(measures[1]!.number).toBe("1");
		expect(measures[1]!.notes[0]!.isGrace).toBe(true);
		expect(measures[1]!.directions[0]?.dynamics[0]?.marks).toEqual(["mf"]);
		expect(measures[2]!.notes[0]!.articulations).toContain("staccato");
		expect(measures[3]!.getKey()?.fifths).toBe(1);
		expect(measures[3]!.notes[0]!.fermata).toBe("upright");
	});

	it("imports the first tune of a multi-tune file by default and supports tune / referenceNumber selection", () => {
		const tunebook = [
			"X:10",
			"T:First Jig",
			"M:6/8",
			"K:D",
			"D2E F2G | A3 A3 |",
			"",
			"X:20",
			"T:Second Reel",
			"M:4/4",
			"K:G",
			"G2 A2 B2 c2 |",
		].join("\n");

		const first = parser.parseFromString(tunebook);
		expect(first.score.title).toBe("First Jig");
		expect(schemaErrors(first)).toEqual([]);

		const byIndex = parser.parseFromString(tunebook, { tune: 1 });
		expect(byIndex.score.title).toBe("Second Reel");
		expect(schemaErrors(byIndex)).toEqual([]);

		const byRef = parser.parseFromString(tunebook, { referenceNumber: "20" });
		expect(byRef.score.title).toBe("Second Reel");
		expect(schemaErrors(byRef)).toEqual([]);

		expect(() =>
			parser.parseFromString(tunebook, { tune: 0, referenceNumber: "10" }),
		).toThrow(/both/);
		expect(() => parser.parseFromString(tunebook, { tune: 5 })).toThrow(
			/out of range/,
		);
		expect(() =>
			parser.parseFromString(tunebook, { referenceNumber: "999" }),
		).toThrow(/not found/);
	});

	it("handles unsupported features according to unsupported: error | omit and dispatches events", () => {
		const abc = "X:1\nM:4/4\nL:1/4\nK:C\n!customdeco! ^/C D E F |";

		expect(() => parser.parseFromString(abc)).toThrow(
			/Unsupported ABC feature/,
		);

		const events = new Dispatcher<AbcEvents>();
		const dropped: string[] = [];
		events.on("unsupported", (feature) => dropped.push(feature));

		const doc = parser.parseFromString(abc, { unsupported: "omit", events });
		expect(schemaErrors(doc)).toEqual([]);
		expect(dropped.some((feature) => feature.includes("microtonal"))).toBe(
			true,
		);
		expect(dropped.some((feature) => feature.includes("customdeco"))).toBe(
			true,
		);
	});

	it("supports parseFromBytes with UTF-8 BOM and parseFromBlob, rejecting invalid UTF-8", async () => {
		const abc = "\uFEFFX:1\nT:Café Waltz\nM:3/4\nL:1/4\nK:F\nF G A |";
		const bytes = new TextEncoder().encode(abc);

		const fromBytes = parser.parseFromBytes(bytes);
		expect(fromBytes.score.title).toBe("Café Waltz");
		expect(schemaErrors(fromBytes)).toEqual([]);

		const fromBlob = await parser.parseFromBlob(new Blob([bytes]));
		expect(fromBlob.score.title).toBe("Café Waltz");
		expect(new MusicXMLSerializer().serializeToString(fromBlob)).toContain(
			"<movement-title>Café Waltz</movement-title>",
		);

		expect(() =>
			parser.parseFromBytes(new Uint8Array([0xff, 0xfe, 0x00])),
		).toThrow();
	});

	it("preserves key signature on clef-only [K:bass] changes and handles C, C|, compound, and free meters", () => {
		const clefOnly = [
			"X:1",
			"M:C",
			"K:D",
			"D2 F2 A2 d2 | [K:clef=bass] D,2 F,2 A,2 D2 |",
		].join("\n");
		const doc = parser.parseFromString(clefOnly);
		expect(schemaErrors(doc)).toEqual([]);
		const [m1, m2] = doc.score.parts[0]!.measures;
		expect(m1!.getTime()?.symbol).toBe("common");
		// F, in bar 2 must still inherit F# from K:D after clef-only [K:clef=bass].
		expect(m2!.getClef()?.sign).toBe("F");
		expect(m2!.notes[1]!.pitch).toMatchObject({
			step: "F",
			octave: 3,
			alter: 1,
		});

		const cutAndCompound = parser.parseFromString(
			"X:1\nM:C|\nK:C\nC4 D4 | [M:2+3/8] C D E F G | [M:none] A2 |",
		);
		expect(schemaErrors(cutAndCompound)).toEqual([]);
		const ms = cutAndCompound.score.parts[0]!.measures;
		expect(ms[0]!.getTime()?.symbol).toBe("cut");
		expect(ms[1]!.getTime()?.beats).toBe("2+3");
		expect(ms[1]!.getTime()?.beatType).toBe("8");
		expect(ms[2]!.getTime()?.isSenzaMisura).toBe(true);
	});

	it("imports standard corpus tunes (lead sheet with chords+lyrics, grand-staff Bach minuet, and folk reel) XSD-cleanly", () => {
		const greensleeves = [
			"X:1",
			"T:Greensleeves",
			"C:Traditional",
			"M:6/8",
			"L:1/8",
			"Q:3/8=60",
			"K:Am",
			'A | "Am" c2 d e>fe | "G" d2 B G>AB | "Am" c2 A A>^GA | "E7" B2 ^G E2 A |',
			"w: A- | las, my love, you | do me wrong to | cast me off dis- | cour-teous-ly. And |",
		].join("\r\n");

		const gsDoc = parser.parseFromString(greensleeves);
		expect(schemaErrors(gsDoc)).toEqual([]);
		expect(gsDoc.score.title).toBe("Greensleeves");
		const gsMeasures = gsDoc.score.parts[0]!.measures;
		expect(gsMeasures[0]!.isImplicit).toBe(true);
		expect(gsMeasures[1]!.harmonies[0]).toMatchObject({
			root: { step: "A" },
			kind: { value: "minor" },
		});
		// Dotted-quarter tempo Q:3/8=60 equals 90 quarter notes per minute.
		expect(gsMeasures[0]!.directions[0]?.soundTempo).toBe(90);
		expect(gsMeasures[1]!.notes[0]!.getLyric("1")?.syllable).toBe("las,");

		const minuet = [
			"X:2",
			"T:Minuet in G",
			"C:Christian Petzold",
			"M:3/4",
			"L:1/8",
			"%%score {RH LH}",
			'V:RH name="Harpsichord" clef=treble',
			"V:LH clef=bass",
			"K:G",
			"V:RH",
			"|: d2 GABc | d2 G2 G2 | e2 cdef | g2 G2 G2 ::",
			"V:LH",
			"|: [G,4B,4] A,2 | B,6 | C6 | B,6 ::",
		].join("\n");

		const minuetDoc = parser.parseFromString(minuet);
		expect(schemaErrors(minuetDoc)).toEqual([]);
		expect(minuetDoc.score.parts.length).toBe(1);
		expect(minuetDoc.score.parts[0]!.staveCount).toBe(2);
		expect(minuetDoc.score.parts[0]!.measures.length).toBe(4);
		expect(
			minuetDoc.score.parts[0]!.measures[3]!.barlines.find(
				(bar) => bar.location === "right",
			)?.repeat,
		).toBe("backward");

		// Bare snippet without X: header and with % comments and quoted "%" text.
		const snippet = [
			"M:2/4 % implicit L:1/16 because 2/4 < 3/4",
			"K:C",
			'"^100%" C2 D2 E2 F2 | % end bar',
		].join("\n");
		const snippetDoc = parser.parseFromString(snippet);
		expect(schemaErrors(snippetDoc)).toEqual([]);
		const sM1 = snippetDoc.score.parts[0]!.measures[0]!;
		expect(sM1.directions[0]?.words).toEqual(["100%"]);
		// With M:2/4 and omitted L:, default L is 1/16, so C2 is an eighth note.
		expect(sM1.notes.map((note) => note.type)).toEqual([
			"eighth",
			"eighth",
			"eighth",
			"eighth",
		]);
	});
});
