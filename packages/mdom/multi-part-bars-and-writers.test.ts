import { describe, expect, it } from "bun:test";
import { Barline } from "./barline";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import { schemaErrors } from "./music-xml-schema";
import { MusicXMLSerializer } from "./music-xml-serializer";
import { Note } from "./note";

describe("Score multi-part and multi-staff bar operations", () => {
	it("inserts and removes synchronized bars across a multi-part score", () => {
		const { doc, violin, cello } = makeDuoScore();

		const inserted = doc.score.insertMeasureAfter(0);
		expect(inserted).toHaveLength(2);
		expect(violin.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
		]);
		expect(cello.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
		]);
		expect(inserted[0]!.childrenNamed("attributes")).toEqual([]);
		expect(inserted[1]!.childrenNamed("attributes")).toEqual([]);
		expect(inserted[0]!.getClef()?.sign).toBe("G");
		expect(inserted[1]!.getClef()?.sign).toBe("F");
		expect(inserted[0]!.notes[0]!.isMeasureRest).toBe(true);
		expect(inserted[0]!.notes[0]!.beats).toBe(3);
		expect(inserted[1]!.notes[0]!.isMeasureRest).toBe(true);
		expect(inserted[1]!.notes[0]!.beats).toBe(3);
		expect(schemaErrors(doc)).toEqual([]);

		// Insert at index 0 copies signatures from original bar 1 and renumbers
		const prepended = doc.score.insertMeasureAt(0);
		expect(prepended).toHaveLength(2);
		expect(violin.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
			"4",
		]);
		expect(cello.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
			"4",
		]);
		expect(prepended[0]!.getClef()?.sign).toBe("G");
		expect(prepended[0]!.getKey()?.fifths).toBe(2);
		expect(prepended[0]!.getTime()?.beats).toBe("3");
		expect(prepended[1]!.getClef()?.sign).toBe("F");
		expect(schemaErrors(doc)).toEqual([]);

		// Remove index 0 preserves signatures on the surviving first measure
		doc.score.removeMeasure(0);
		expect(violin.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
		]);
		expect(cello.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
		]);
		expect(violin.measures[0]!.getClef()?.sign).toBe("G");
		expect(cello.measures[0]!.getClef()?.sign).toBe("F");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("keeps at least one bar and rejects out-of-range indexes without mutating", () => {
		const doc = MDocument.empty();
		const p1 = doc.score.addPart({ id: "P1", name: "P1" });
		const p2 = doc.score.addPart({ id: "P2", name: "P2" });
		p1.addMeasure({ number: "1" }).setDivisions(4);
		p2.addMeasure({ number: "1" }).setDivisions(4);

		doc.score.removeMeasure(0);
		expect(p1.measures).toHaveLength(1);
		expect(p2.measures).toHaveLength(1);

		expect(() => doc.score.insertMeasureAt(-1)).toThrow(RangeError);
		expect(() => doc.score.insertMeasureAt(2)).toThrow(RangeError);
		expect(() => doc.score.insertMeasureAfter(1)).toThrow(RangeError);
		expect(() => doc.score.removeMeasure(1)).toThrow(RangeError);
	});

	it("preserves final barline and unlinks cross-bar spans across all parts on removal", () => {
		const { doc, violin, cello } = makeDuoScore();
		violin.measures[0]!.notes[0]!.addSlur(violin.measures[1]!.notes[0]!);
		cello.measures[0]!.notes[0]!.addTie(cello.measures[1]!.notes[0]!);
		violin.measures[1]!.addBarline({
			location: "right",
			barStyle: "light-heavy",
		});
		cello.measures[1]!.addBarline({
			location: "right",
			barStyle: "light-heavy",
		});

		doc.score.removeMeasure(1);
		expect(violin.measures).toHaveLength(1);
		expect(cello.measures).toHaveLength(1);
		expect(violin.measures[0]!.notes[0]!.slurs).toEqual([]);
		expect(cello.measures[0]!.notes[0]!.ties).toEqual([]);
		expect(violin.measures[0]!.barlines[0]!.barStyle).toBe("light-heavy");
		expect(cello.measures[0]!.barlines[0]!.barStyle).toBe("light-heavy");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("fills every staff of a grand-staff piano score with beat-0 whole-measure rests", () => {
		const { doc, piano } = makeGrandStaffPianoScore();

		const [inserted] = doc.score.insertMeasureAfter(0);
		expect(inserted!.staveCount).toBe(2);
		expect(inserted!.getClef("1")?.sign).toBe("G");
		expect(inserted!.getClef("2")?.sign).toBe("F");
		expect(inserted!.notes).toHaveLength(2);

		const [rest1, rest2] = inserted!.notes;
		expect(rest1!.isMeasureRest).toBe(true);
		expect(rest1!.staff).toBe("1");
		expect(rest1!.voice).toBe("1");
		expect(rest1!.measureBeat).toBe(0);
		expect(rest1!.beats).toBe(4);

		expect(rest2!.isMeasureRest).toBe(true);
		expect(rest2!.staff).toBe("2");
		expect(rest2!.voice).toBe("5");
		expect(rest2!.measureBeat).toBe(0);
		expect(rest2!.beats).toBe(4);
		expect(piano.measures.map((measure) => measure.number)).toEqual([
			"1",
			"2",
			"3",
		]);
		expect(schemaErrors(doc)).toEqual([]);

		// Removing bar 1 materializes both staves' signatures onto bar 2
		doc.score.removeMeasure(0);
		expect(piano.measures).toHaveLength(2);
		expect(piano.measures[0]!.staveCount).toBe(2);
		expect(piano.measures[0]!.getClef("1")?.sign).toBe("G");
		expect(piano.measures[0]!.getClef("2")?.sign).toBe("F");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("propagates bar 1 key signature changes across an inserted bar without explicit overrides", () => {
		const { doc, piano } = makeGrandStaffPianoScore();

		const [inserted] = doc.score.insertMeasureAfter(0);
		expect(inserted!.childrenNamed("attributes")).toEqual([]);
		expect(inserted!.getKey()?.fifths).toBe(-1);
		expect(inserted!.getTime()?.beats).toBe("4");
		expect(inserted!.getClef("1")?.sign).toBe("G");
		expect(inserted!.getClef("2")?.sign).toBe("F");

		piano.measures[0]!.setKey({ fifths: 2 });
		expect(inserted!.getKey()?.fifths).toBe(2);
		expect(piano.measures[2]!.getKey()?.fifths).toBe(2);
		expect(inserted!.childrenNamed("attributes")).toEqual([]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("fills both notation and tab staves on a guitar notation+tab score", () => {
		const { doc, guitar } = makeGuitarNotationTabScore();

		const [inserted] = doc.score.insertMeasureAfter(0);
		expect(inserted!.staveCount).toBe(2);
		expect(inserted!.getClef("1")?.sign).toBe("G");
		expect(inserted!.getClef("2")?.sign).toBe("TAB");
		expect(inserted!.getStaffTunings("2")).toHaveLength(6);
		expect(inserted!.notes).toHaveLength(2);
		expect(inserted!.notes[0]!.staff).toBe("1");
		expect(inserted!.notes[0]!.isMeasureRest).toBe(true);
		expect(inserted!.notes[0]!.measureBeat).toBe(0);
		expect(inserted!.notes[1]!.staff).toBe("2");
		expect(inserted!.notes[1]!.isMeasureRest).toBe(true);
		expect(inserted!.notes[1]!.measureBeat).toBe(0);
		expect(schemaErrors(doc)).toEqual([]);

		// Removing bar 1 keeps TAB tuning and clefs on the remaining bar
		doc.score.removeMeasure(0);
		expect(guitar.measures).toHaveLength(1);
		expect(guitar.measures[0]!.getClef("2")?.sign).toBe("TAB");
		expect(guitar.measures[0]!.getStaffTunings("2")).toHaveLength(6);
		expect(schemaErrors(doc)).toEqual([]);
	});
});

describe("Slur.unlink, Note.removeSlur, Note.removeArticulation, Note.setAccidental", () => {
	it("unlinks slurs cleanly in either direction and prunes empty notations", () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ id: "P1", name: "Flute" });
		const m1 = part.addMeasure({ number: "1" });
		m1.setDivisions(4);
		const v1 = m1.getOrCreateVoice("1");
		const n1 = v1.addNote({ step: "C", octave: 5, type: "half" });
		const n2 = v1.addNote({ step: "D", octave: 5, type: "half" });
		const m2 = part.addMeasure({ number: "2" });
		const n3 = m2
			.getOrCreateVoice("1")
			.addNote({ step: "E", octave: 5, type: "whole" });

		const slur1 = n1.addSlur(n2);
		slur1.unlink();
		expect(n1.slurs).toEqual([]);
		expect(n2.slurs).toEqual([]);
		expect(n1.childrenNamed("notations")).toEqual([]);
		expect(n2.childrenNamed("notations")).toEqual([]);

		// Cross-measure removeSlur works in reverse direction too
		n1.addSlur(n3);
		n3.removeSlur(n1);
		expect(n1.slurs).toEqual([]);
		expect(n3.slurs).toEqual([]);
		expect(n1.childrenNamed("notations")).toEqual([]);
		expect(n3.childrenNamed("notations")).toEqual([]);

		// No-op when notes are not slurred
		n1.removeSlur(n2);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("removes articulations by name and prunes empty wrappers", () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ id: "P1", name: "Violin" });
		const m1 = part.addMeasure({ number: "1" });
		m1.setDivisions(4);
		const note = m1
			.getOrCreateVoice("1")
			.addNote({ step: "G", octave: 4, type: "whole" });

		note.addArticulation("staccato");
		note.addArticulation("accent", { placement: "above" });
		expect(note.articulations).toEqual(["staccato", "accent"]);

		note.removeArticulation("staccato");
		expect(note.articulations).toEqual(["accent"]);
		expect(note.childrenNamed("notations")).toHaveLength(1);

		note.removeArticulation("accent");
		expect(note.articulations).toEqual([]);
		expect(note.childrenNamed("notations")).toEqual([]);

		// No-op when absent
		note.removeArticulation("tenuto");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("sets, updates, and clears printed accidentals in schema order", () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ id: "P1", name: "Clarinet" });
		const m1 = part.addMeasure({ number: "1" });
		m1.setDivisions(4);
		const note = m1
			.getOrCreateVoice("1")
			.addNote({ step: "F", alter: 1, octave: 4, type: "half", dots: 1 });
		note.setStem("up");
		note.addArticulation("tenuto");

		const acc = note.setAccidental("sharp", {
			cautionary: true,
			parentheses: true,
		});
		expect(acc?.value).toBe("sharp");
		expect(note.accidental?.value).toBe("sharp");
		expect(note.accidental?.cautionary).toBe(true);
		expect(note.accidental?.parentheses).toBe(true);
		expect(note.accidental?.bracket).toBe(false);
		expect(schemaErrors(doc)).toEqual([]);

		// Update in place with different flags
		note.setAccidental("natural", {
			bracket: true,
			editorial: true,
			size: "cue",
		});
		expect(note.accidental?.value).toBe("natural");
		expect(note.accidental?.cautionary).toBe(false);
		expect(note.accidental?.parentheses).toBe(false);
		expect(note.accidental?.bracket).toBe(true);
		expect(note.accidental?.editorial).toBe(true);
		expect(note.accidental?.size).toBe("cue");
		expect(schemaErrors(doc)).toEqual([]);

		// Clear with null
		expect(note.setAccidental(null)).toBeNull();
		expect(note.accidental).toBeNull();
		expect(schemaErrors(doc)).toEqual([]);
	});
});

describe("Beat-placed directions and Direction in-place mutators", () => {
	it("places directions at fractional beat onsets and mutates them in place", () => {
		const { doc, piano } = makeGrandStaffPianoScore();
		const m1 = piano.measures[0]!;

		const dir = m1.addDirection({
			dynamics: "mf",
			onset: 1.5,
			placement: "below",
			staff: "2",
			voice: "5",
		});
		expect(dir.measureBeat).toBe(1.5);
		expect(dir.dynamics[0]!.marks).toEqual(["mf"]);
		expect(dir.placement).toBe("below");
		expect(dir.staff).toBe("2");
		expect(dir.voice).toBe("5");
		expect(schemaErrors(doc)).toEqual([]);

		// Mutate dynamics, words, metronome, tempo, placement, staff, voice in place
		dir.setDynamics(["sfz"]);
		expect(dir.dynamics[0]!.marks).toEqual(["sfz"]);

		dir.setWords({ text: "espressivo", fontStyle: "italic" });
		expect(dir.words).toEqual(["espressivo"]);
		expect(dir.wordsElements[0]!.font.style).toBe("italic");

		dir.setMetronome({ beatUnit: "quarter", perMinute: 108 });
		dir.setTempo(108);
		expect(dir.metronome).toEqual({
			beatUnit: "quarter",
			dots: 0,
			perMinute: "108",
		});
		expect(dir.soundTempo).toBe(108);

		dir.setPlacement("above");
		dir.setStaff("1");
		dir.setVoice("1");
		expect(dir.placement).toBe("above");
		expect(dir.staff).toBe("1");
		expect(dir.voice).toBe("1");
		expect(schemaErrors(doc)).toEqual([]);

		// Clear optional sub-contents cleanly
		dir.setDynamics(null);
		dir.setMetronome(null);
		dir.setTempo(null);
		dir.setVoice(null);
		dir.setStaff(null);
		expect(dir.dynamics).toEqual([]);
		expect(dir.metronomes).toEqual([]);
		expect(dir.sound).toBeNull();
		expect(dir.voice).toBeNull();
		expect(dir.staff).toBe("1");
		expect(dir.words).toEqual(["espressivo"]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("rejects negative direction onsets", () => {
		const { piano } = makeGrandStaffPianoScore();
		expect(() =>
			piano.measures[0]!.addDirection({ dynamics: "p", onset: -1 }),
		).toThrow(RangeError);
	});
});

describe("Note.setVoice, Note.setStaff, Measure.addVoice, and Measure.removeVoice", () => {
	it("adds a measure rest with consecutive closing barlines and preserves onsets", () => {
		const { doc, measure } = makeThreeNoteMeasure();
		measure.addBarline({ location: "right", barStyle: "light-light" });
		measure.addBarline({ location: "right", barStyle: "light-heavy" });

		measure.addVoice("2");

		expect(serializedOrder(doc)).toEqual([
			["C", "1", 0],
			["D", "1", 1],
			["E", "1", 2],
			["rest", "2", 0],
			"light-light",
			"light-heavy",
		]);
	});

	it("moves a note into an empty voice with consecutive closing barlines and preserves onsets", () => {
		const { doc, measure, middle } = makeThreeNoteMeasure();
		measure.addBarline({ location: "right", barStyle: "light-light" });
		measure.addBarline({ location: "right", barStyle: "light-heavy" });

		middle.setVoice("2");

		expect(serializedOrder(doc)).toEqual([
			["C", "1", 0],
			["E", "1", 2],
			["D", "2", 1],
			"light-light",
			"light-heavy",
		]);
	});

	it("adds a measure rest with an omitted barline location and preserves onsets", () => {
		const { doc, measure } = makeThreeNoteMeasure();
		measure.addBarline({ barStyle: "regular" });

		measure.addVoice("2");

		expect(serializedOrder(doc)).toEqual([
			["C", "1", 0],
			["D", "1", 1],
			["E", "1", 2],
			["rest", "2", 0],
			"regular",
		]);
	});

	it("moves a note into an empty voice with an omitted barline location and preserves onsets", () => {
		const { doc, measure, middle } = makeThreeNoteMeasure();
		measure.addBarline({ barStyle: "regular" });

		middle.setVoice("2");

		expect(serializedOrder(doc)).toEqual([
			["C", "1", 0],
			["E", "1", 2],
			["D", "2", 1],
			"regular",
		]);
	});

	it("adds a measure rest with only a left barline and preserves onsets", () => {
		const { doc, measure } = makeThreeNoteMeasure();
		measure.addBarline({ location: "left", barStyle: "heavy-light" });

		measure.addVoice("2");

		expect(serializedOrder(doc)).toEqual([
			"heavy-light",
			["C", "1", 0],
			["D", "1", 1],
			["E", "1", 2],
			["rest", "2", 0],
		]);
	});

	it("moves a note into an empty voice with only a left barline and preserves onsets", () => {
		const { doc, measure, middle } = makeThreeNoteMeasure();
		measure.addBarline({ location: "left", barStyle: "heavy-light" });

		middle.setVoice("2");

		expect(serializedOrder(doc)).toEqual([
			"heavy-light",
			["C", "1", 0],
			["E", "1", 2],
			["D", "2", 1],
		]);
	});

	it("adds and removes voices on single-staff and grand-staff measures preserving timeline", () => {
		const { doc, piano } = makeGrandStaffPianoScore();
		const m1 = piano.measures[0]!;
		const dyn = m1.addDirection({ dynamics: "f", onset: 2, staff: "1" });

		// Add a second voice on staff 1
		const v2 = m1.addVoice("2", "1");
		expect(v2.id).toBe("2");
		expect(v2.staff).toBe("1");
		expect(v2.notes).toHaveLength(1);
		expect(v2.notes[0]!.isMeasureRest).toBe(true);
		expect(v2.notes[0]!.measureBeat).toBe(0);
		expect(v2.notes[0]!.staff).toBe("1");
		expect(dyn.measureBeat).toBe(2);
		expect(schemaErrors(doc)).toEqual([]);

		// Idempotent addVoice returns existing voice without duplicating
		const v2Again = m1.addVoice("2", "1");
		expect(v2Again.notes).toHaveLength(1);

		// Remove voice "5" (left hand) while keeping voice "1", voice "2", and direction aligned
		m1.removeVoice("5");
		expect(m1.voices.map((voice) => voice.id)).toEqual(["1", "2"]);
		expect(m1.notes.every((note) => note.voice !== "5")).toBe(true);
		expect(dyn.measureBeat).toBe(2);
		expect(schemaErrors(doc)).toEqual([]);

		// No-op when removing absent voice
		m1.removeVoice("99");
		expect(m1.voices.map((voice) => voice.id)).toEqual(["1", "2"]);
	});

	it("reassigns notes and chords across voices and staves while preserving onsets and breaking beams", () => {
		const doc = MDocument.empty();
		const piano = doc.score.addPart({ id: "P1", name: "Piano" });
		const m1 = piano.addMeasure({ number: "1" });
		m1.setDivisions(4);
		m1.setTime({ beats: 4, beatType: 4 });
		m1.setStaveCount(2);
		m1.setClef({ sign: "G", line: 2, staff: "1" });
		m1.setClef({ sign: "F", line: 4, staff: "2" });

		const v1 = m1.getOrCreateVoice("1", { staff: "1" });
		const n1 = v1.addNote({ step: "C", octave: 5, type: "eighth" });
		const n2 = v1.addNote({ step: "D", octave: 5, type: "eighth" });
		const chord = v1.addChord(
			[
				{ step: "E", octave: 4 },
				{ step: "G", octave: 4 },
			],
			{ type: "quarter" },
		);
		const n4 = v1.addNote({ step: "A", octave: 4, type: "half" });

		// Add a beam across n1 and n2
		const b1 = new MElement("beam");
		b1.setAttribute("number", "1");
		b1.setText("begin");
		n1.append(b1);
		const b2 = new MElement("beam");
		b2.setAttribute("number", "1");
		b2.setText("end");
		n2.append(b2);

		n2.setVoice("2", { staff: "2" });
		expect(n2.voice).toBe("2");
		expect(n2.staff).toBe("2");
		expect(n1.beams).toEqual([]);
		expect(n2.beams).toEqual([]);
		expect(n1.measureBeat).toBe(0);
		expect(n2.measureBeat).toBe(0.5);
		expect(chord.notes[0]!.measureBeat).toBe(1);
		expect(n4.measureBeat).toBe(2);
		expect(schemaErrors(doc)).toEqual([]);

		// Move entire chord to voice "2" on staff "2"
		chord.notes[0]!.setVoice("2", { staff: "2" });
		expect(chord.notes.map((note) => note.voice)).toEqual(["2", "2"]);
		expect(chord.notes.map((note) => note.staff)).toEqual(["2", "2"]);
		expect(chord.notes[0]!.measureBeat).toBe(1);
		expect(chord.notes[1]!.measureBeat).toBe(1);
		expect(n1.measureBeat).toBe(0);
		expect(n4.measureBeat).toBe(2);
		expect(schemaErrors(doc)).toEqual([]);

		// Single-note setStaff moves just that chord member back to staff 1
		chord.notes[1]!.setStaff("1");
		expect(chord.notes[0]!.staff).toBe("2");
		expect(chord.notes[1]!.staff).toBe("1");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("works on guitar notation+tab scores when adding and removing voices", () => {
		const { doc, guitar } = makeGuitarNotationTabScore();
		const m1 = guitar.measures[0]!;
		const m2 = doc.score.insertMeasureAfter(0)[0]!;

		// Tie voice 2 across bars, then remove voice 2 in bar 1
		m1.notes[1]!.addSlur(m2.notes[1]!);
		m1.removeVoice("2");
		expect(m2.notes[1]!.slurs).toEqual([]);
		expect(m1.voices.map((voice) => voice.id)).toEqual(["1"]);

		const reAdded = m1.addVoice("2", "2");
		expect(reAdded.notes[0]!.staff).toBe("2");
		expect(reAdded.notes[0]!.isMeasureRest).toBe(true);
		expect(schemaErrors(doc)).toEqual([]);
	});
});

function makeThreeNoteMeasure() {
	const doc = MDocument.empty();
	const measure = doc.score.addPart({ id: "P1", name: "Violin" }).addMeasure();
	measure.setDivisions(4);
	measure.setTime({ beats: 3, beatType: 4 });
	const voice = measure.getOrCreateVoice("1");
	voice.addNote({ step: "C", octave: 5, type: "quarter" });
	const middle = voice.addNote({ step: "D", octave: 5, type: "quarter" });
	voice.addNote({ step: "E", octave: 5, type: "quarter" });
	return { doc, measure, middle };
}

function serializedOrder(doc: MDocument) {
	const xml = new MusicXMLSerializer().serializeToString(doc);
	const saved = new MDOMParser().parseFromString(xml).score.parts[0]!
		.measures[0]!;
	return saved.children
		.filter((child) => child instanceof Note || child instanceof Barline)
		.map((child) =>
			child instanceof Barline
				? child.barStyle
				: [
						child.isMeasureRest ? "rest" : child.pitch?.step,
						child.voice,
						child.measureBeat,
					],
		);
}

function makeDuoScore() {
	const doc = MDocument.empty();
	const violin = doc.score.addPart({ id: "P1", name: "Violin" });
	const cello = doc.score.addPart({ id: "P2", name: "Cello" });

	const v1 = violin.addMeasure({ number: "1" });
	v1.setDivisions(4);
	v1.setKey({ fifths: 2 });
	v1.setTime({ beats: 3, beatType: 4 });
	v1.setClef({ sign: "G", line: 2 });
	v1.getOrCreateVoice("1").addNote({
		step: "D",
		octave: 5,
		type: "half",
		dots: 1,
	});

	const v2 = violin.addMeasure({ number: "2" });
	v2.getOrCreateVoice("1").addNote({
		step: "A",
		octave: 4,
		type: "half",
		dots: 1,
	});

	const c1 = cello.addMeasure({ number: "1" });
	c1.setDivisions(4);
	c1.setKey({ fifths: 2 });
	c1.setTime({ beats: 3, beatType: 4 });
	c1.setClef({ sign: "F", line: 4 });
	c1.getOrCreateVoice("1").addNote({
		step: "D",
		octave: 3,
		type: "half",
		dots: 1,
	});

	const c2 = cello.addMeasure({ number: "2" });
	c2.getOrCreateVoice("1").addNote({
		step: "A",
		octave: 2,
		type: "half",
		dots: 1,
	});

	return { doc, violin, cello };
}

function makeGrandStaffPianoScore() {
	const doc = MDocument.empty();
	const piano = doc.score.addPart({ id: "P1", name: "Piano" });
	const m1 = piano.addMeasure({ number: "1" });
	m1.setDivisions(4);
	m1.setKey({ fifths: -1 });
	m1.setTime({ beats: 4, beatType: 4 });
	m1.setStaveCount(2);
	m1.setClef({ sign: "G", line: 2, staff: "1" });
	m1.setClef({ sign: "F", line: 4, staff: "2" });
	const rh = m1.getOrCreateVoice("1", { staff: "1" });
	rh.addNote({ step: "F", octave: 4, type: "whole" });
	const lh = m1.getOrCreateVoice("5", { staff: "2" });
	lh.addNote({ step: "F", octave: 2, type: "whole" });

	const m2 = piano.addMeasure({ number: "2" });
	m2.getOrCreateVoice("1", { staff: "1" }).addNote({
		step: "C",
		octave: 5,
		type: "whole",
	});
	m2.getOrCreateVoice("5", { staff: "2" }).addNote({
		step: "C",
		octave: 3,
		type: "whole",
	});

	return { doc, piano };
}

function makeGuitarNotationTabScore() {
	const doc = MDocument.empty();
	const guitar = doc.score.addPart({ id: "P1", name: "Guitar" });
	const m1 = guitar.addMeasure({ number: "1" });
	m1.setDivisions(4);
	m1.setKey({ fifths: 0 });
	m1.setTime({ beats: 4, beatType: 4 });
	m1.setStaveCount(2);
	m1.setClef({ sign: "G", line: 2, octaveChange: -1, staff: "1" });
	m1.setClef({ sign: "TAB", line: 5, staff: "2" });
	const tabDetails = m1.getOrCreateStaffDetails("2");
	tabDetails.setStaffLines(6);
	tabDetails.setStaffTunings([
		{ step: "E", octave: 2 },
		{ step: "A", octave: 2 },
		{ step: "D", octave: 3 },
		{ step: "G", octave: 3 },
		{ step: "B", octave: 3 },
		{ step: "E", octave: 4 },
	]);
	m1.getOrCreateVoice("1", { staff: "1" }).addNote({
		step: "E",
		octave: 4,
		type: "whole",
	});
	const tabNote = m1.getOrCreateVoice("2", { staff: "2" }).addNote({
		step: "E",
		octave: 4,
		type: "whole",
	});
	tabNote.setStringFret({ string: 1, fret: 0 });

	return { doc, guitar };
}
