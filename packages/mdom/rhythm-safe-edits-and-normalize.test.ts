import { describe, expect, it } from "bun:test";
import { Beam } from "./beam";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import { schemaErrors } from "./music-xml-schema";
import { MusicXMLSerializer } from "./music-xml-serializer";
import type { Note } from "./note";

describe("safe rhythm edits on beamed, tied, and slurred notes", () => {
	it("repairs neighbor beams when removing notes from a beam group", () => {
		const { doc, voice } = score();
		const notes = ["C", "D", "E", "F"].map((step) =>
			voice.addNote({ step, octave: 4, type: "eighth" }),
		);
		addBeam(notes[0]!, "1", "begin");
		addBeam(notes[1]!, "1", "continue");
		addBeam(notes[2]!, "1", "continue");
		addBeam(notes[3]!, "1", "end");

		// Remove the first beamed note -> remaining 3 become begin, continue, end.
		voice.removeEntry(notes[0]!);
		expect(notes[1]!.beams.map((beam) => beam.beamValue)).toEqual(["begin"]);
		expect(notes[2]!.beams.map((beam) => beam.beamValue)).toEqual(["continue"]);
		expect(notes[3]!.beams.map((beam) => beam.beamValue)).toEqual(["end"]);

		// Remove the middle note -> remaining 2 lone notes lose level-1 beams.
		voice.removeEntry(notes[2]!);
		expect(notes[1]!.beams).toEqual([]);
		expect(notes[3]!.beams).toEqual([]);
		expectRoundTrip(doc);
	});

	it("cleans up beams when resizing a beamed eighth to a quarter note", () => {
		const { doc, voice } = score();
		const notes = ["C", "D", "E", "F"].map((step) =>
			voice.addNote({ step, octave: 4, type: "eighth" }),
		);
		addBeam(notes[0]!, "1", "begin");
		addBeam(notes[1]!, "1", "continue");
		addBeam(notes[2]!, "1", "continue");
		addBeam(notes[3]!, "1", "end");

		voice.resize(notes[0]!, { type: "quarter" });
		expect(notes[0]!.beats).toBe(1);
		expect(notes[0]!.beams).toEqual([]);
		expect(notes[2]!.beams.map((beam) => beam.beamValue)).toEqual(["begin"]);
		expect(notes[3]!.beams.map((beam) => beam.beamValue)).toEqual(["end"]);
		expectRoundTrip(doc);
	});

	it("preserves incoming ties when resizing the second note and unlinks outgoing ties on shorten", () => {
		const { doc, voice } = score();
		const first = voice.addNote({ step: "C", octave: 4, type: "half" });
		const second = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const third = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		first.addTie(second);
		second.addTie(third);

		// Shortening `second` breaks outgoing tie to `third` but keeps incoming tie from `first`.
		voice.resize(second, { type: "eighth" });
		expect(first.ties.map((tie) => tie.tieType)).toEqual(["start"]);
		expect(second.ties.map((tie) => tie.tieType)).toEqual(["stop"]);
		expect(third.ties).toEqual([]);
		expect(third.playbackTies).toEqual([]);
		expectRoundTrip(doc);
	});

	it("re-anchors a multi-note slur when an endpoint is removed and removes a two-note slur", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const n2 = voice.addNote({ step: "D", octave: 4, type: "quarter" });
		const n3 = voice.addNote({ step: "E", octave: 4, type: "quarter" });
		const n4 = voice.addNote({ step: "F", octave: 4, type: "quarter" });
		n1.addSlur(n4);

		// Removing n1 re-anchors slur start to n2.
		voice.removeEntry(n1);
		expect(n2.slurs.map((slur) => slur.slurType)).toEqual(["start"]);
		expect(n2.slurs[0]!.partner?.note).toBe(n4);

		// Removing n4 re-anchors slur stop to n3.
		voice.removeEntry(n4);
		expect(n2.slurs[0]!.partner?.note).toBe(n3);
		expect(n3.slurs.map((slur) => slur.slurType)).toEqual(["stop"]);

		// Now only 2 notes remain in the slur; removing n3 removes the whole slur.
		voice.removeEntry(n3);
		expect(n2.slurs).toEqual([]);
		expectRoundTrip(doc);
	});
});

describe("automatic divisions rebasing", () => {
	it("rescales durations, movers, and offsets in low-divisions measures while preserving following measures", () => {
		const { doc, part, measure, voice } = score(1);
		const q1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		voice.addNote({ step: "D", octave: 4, type: "quarter" });
		voice.addNote({ step: "E", octave: 4, type: "quarter" });
		voice.addNote({ step: "F", octave: 4, type: "quarter" });
		const dir = measure.addDirection({ words: "poco", offset: { beats: -1 } });
		const bass = measure
			.getOrCreateVoice("2", { staff: "2" })
			.addNote({ step: "C", octave: 3, type: "whole" });

		// Measure 2 inherits divisions=1 without declaring its own.
		const m2 = part.addMeasure();
		const m2Voice = m2.getOrCreateVoice("1");
		const m2Note = m2Voice.addNote({ step: "G", octave: 4, type: "whole" });

		// Resize q1 to 16th in measure 1 -> rebases measure 1 from divisions=1 to 4.
		voice.resize(q1, { type: "16th" });
		expect(q1.divisions).toBe(4);
		expect(q1.beats).toBe(0.25);
		expect(bass.measureBeat).toBe(0);
		expect(bass.beats).toBe(4);
		expect(dir.offset?.beats).toBe(-1);

		// Measure 2 kept its original divisions=1 and whole-note duration!
		expect(m2Note.divisions).toBe(1);
		expect(m2Note.duration).toBe(4);
		expect(m2Note.beats).toBe(4);
		expectRoundTrip(doc);
	});

	it("rebases automatically on Voice.addNote with finer duration on low-divisions score", () => {
		const { doc, measure, voice } = score(2);
		voice.addNote({ step: "C", octave: 4, type: "eighth" });
		const sixteenth = voice.addNote({
			step: "D",
			octave: 4,
			type: "16th",
			dots: 1,
		});
		expect(sixteenth.divisions).toBe(8);
		expect(sixteenth.beats).toBe(0.375);
		expect(measure.endBeat).toBe(0.875);
		expectRoundTrip(doc);
	});
});

describe("adjacent rest consumption, tied remainder splits, overwrite, and multi-voice movers", () => {
	it("consumes adjacent rests in replaceRest and works on whole-measure rests", () => {
		const { doc, measure, voice } = score();
		const r1 = voice.addRest({ type: "quarter" });
		voice.addRest({ type: "quarter" });
		const note = voice.addNote({ step: "E", octave: 4, type: "half" });

		const next = voice.replaceRest(r1, {
			step: "C",
			octave: 4,
			type: "quarter",
			dots: 1,
		});
		expect(next).toBe(1.5);
		expect(voice.notes.map((each) => each.measureBeat)).toEqual([0, 1.5, 2]);
		expect(voice.notes[1]!.isRest).toBe(true);
		expect(voice.notes[1]!.type).toBe("eighth");
		expect(voice.notes[2]).toBe(note);
		expect(measure.endBeat).toBe(4);

		// Whole-measure rest replacement
		const m2 = doc.score.parts[0]!.addMeasure();
		m2.normalize();
		const wholeRest = m2.voices[0]!.notes[0]!;
		expect(wholeRest.isMeasureRest).toBe(true);
		expect(
			m2.voices[0]!.replaceRest(wholeRest, {
				step: "G",
				octave: 4,
				type: "quarter",
			}),
		).toBe(1);
		expect(m2.voices[0]!.notes.map((each) => each.measureBeat)).toEqual([
			0, 1, 2,
		]);
		expect(m2.voices[0]!.notes.map((each) => each.type)).toEqual([
			"quarter",
			"quarter",
			"half",
		]);
		expectRoundTrip(doc);
	});

	it("splits non-single-glyph note remainders into tied notes", () => {
		const { doc, measure, voice } = score(4);
		const first = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const second = voice.addNote({
			step: "D",
			octave: 4,
			type: "half",
			dots: 1,
		});

		// Lengthening C4 to dotted-quarter (0..1.5) leaves D4 with 2.5 beats (1.5..4) -> eighth tied to half.
		voice.resize(first, { type: "quarter", dots: 1 });
		expect(voice.notes.map((each) => each.measureBeat)).toEqual([0, 1.5, 2]);
		expect(voice.notes.map((each) => each.type)).toEqual([
			"quarter",
			"eighth",
			"half",
		]);
		expect(voice.notes[1]).toBe(second);
		expect(second.ties.map((tie) => tie.tieType)).toEqual(["start"]);
		expect(second.ties[0]!.partner?.note).toBe(voice.notes[2]);
		expect(measure.endBeat).toBe(4);
		expectRoundTrip(doc);
	});

	it("supports onset-based overwrite including splitting a straddling note", () => {
		const { doc, measure, voice } = score();
		voice.addNote({ step: "C", octave: 4, type: "whole" });

		// Overwrite beat 1..2 with D4 quarter -> C4 quarter (0..1), D4 quarter (1..2), C4 half (2..4).
		const next = voice.overwrite(1, { step: "D", octave: 4, type: "quarter" });
		expect(next).toBe(2);
		expect(voice.notes.map((each) => each.pitch?.step)).toEqual([
			"C",
			"D",
			"C",
		]);
		expect(voice.notes.map((each) => each.measureBeat)).toEqual([0, 1, 2]);
		expect(voice.notes.map((each) => each.type)).toEqual([
			"quarter",
			"quarter",
			"half",
		]);
		expect(measure.endBeat).toBe(4);
		expectRoundTrip(doc);
	});

	it("edits safely across interleaved multi-voice backup/forward movers", () => {
		const raw = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
      </attributes>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>half</type></note>
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
      <backup><duration>4</duration></backup>
      <note><pitch><step>G</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>half</type></note>
    </measure>
  </part>
</score-partwise>`;
		const doc = new MDOMParser().parseFromString(raw);
		const measure = doc.score.parts[0]!.measures[0]!;
		const v1 = measure.getOrCreateVoice("1");
		const v2 = measure.getOrCreateVoice("2");

		// Lengthening v1's first half note to dotted-half crosses v2 and <backup> movers!
		v1.resize(v1.notes[0]!, { type: "half", dots: 1 });
		expect(v1.notes.map((each) => each.measureBeat)).toEqual([0, 3]);
		expect(v1.notes.map((each) => each.beats)).toEqual([3, 1]);
		expect(v2.notes.map((each) => each.measureBeat)).toEqual([0, 2]);
		expect(v2.notes.map((each) => each.beats)).toEqual([2, 2]);
		expect(measure.validate().valid).toBe(true);
		expectRoundTrip(doc);
	});
});

describe("voice and measure validate() and normalize()", () => {
	it("detects underfull, overfull, ok, implicit, and unmetered measures", () => {
		const { measure, voice } = score();
		expect(measure.validate()).toMatchObject({
			valid: false,
			status: "underfull",
			expectedBeats: 4,
		});

		voice.addNote({ step: "C", octave: 4, type: "half" });
		expect(voice.validate()).toMatchObject({
			valid: false,
			status: "underfull",
			actualBeats: 2,
			expectedBeats: 4,
			deltaBeats: -2,
		});

		voice.addNote({ step: "D", octave: 4, type: "half" });
		expect(voice.validate()).toMatchObject({
			valid: true,
			status: "ok",
			actualBeats: 4,
			deltaBeats: 0,
		});

		voice.addNote({ step: "E", octave: 4, type: "quarter" });
		expect(measure.validate()).toMatchObject({
			valid: false,
			status: "overfull",
		});

		// Implicit pickup bar is valid when shorter than full measure.
		const pickup = score();
		pickup.measure.setAttribute("implicit", "yes");
		pickup.voice.addNote({ step: "C", octave: 4, type: "quarter" });
		expect(pickup.measure.validate()).toMatchObject({
			valid: true,
			status: "ok",
			isImplicit: true,
		});

		// Senza misura is unmetered.
		const free = score();
		free.measure.setTime({ senzaMisura: true });
		free.voice.addNote({ step: "C", octave: 4, type: "half" });
		expect(free.measure.validate()).toMatchObject({
			valid: true,
			status: "unmetered",
			expectedBeats: null,
		});
	});

	it("normalizes empty, underfull, fragmented-rest, and overfull measures", () => {
		// Empty measure -> whole-measure rest.
		const empty = score();
		empty.measure.normalize();
		expect(empty.measure.validate().valid).toBe(true);
		expect(empty.measure.notes).toHaveLength(1);
		expect(empty.measure.notes[0]!.isMeasureRest).toBe(true);
		expect(empty.measure.notes[0]!.beats).toBe(4);
		expectRoundTrip(empty.doc);

		// Underfull + fragmented rests -> padded and merged into metric groups.
		const under = score();
		under.voice.addNote({ step: "C", octave: 4, type: "quarter" });
		under.voice.addRest({ type: "eighth" });
		under.voice.addRest({ type: "eighth" });
		under.measure.normalize();
		expect(under.measure.validate().valid).toBe(true);
		expect(under.voice.notes.map((each) => each.type)).toEqual([
			"quarter",
			"quarter",
			"half",
		]);
		expect(under.voice.notes.map((each) => each.measureBeat)).toEqual([
			0, 1, 2,
		]);
		expectRoundTrip(under.doc);

		// All-rest bar -> collapsed to whole-measure rest.
		const allRests = score();
		allRests.measure.setTime({ beats: 3, beatType: 4 });
		allRests.voice.addRest({ type: "quarter" });
		allRests.voice.addRest({ type: "half" });
		allRests.voice.normalize();
		expect(allRests.voice.notes).toHaveLength(1);
		expect(allRests.voice.notes[0]!.isMeasureRest).toBe(true);
		expect(allRests.voice.notes[0]!.beats).toBe(3);
		expect(allRests.measure.validate().valid).toBe(true);
		expectRoundTrip(allRests.doc);

		// Overfull bar -> trimmed cleanly at the barline.
		const over = score();
		over.voice.addNote({ step: "C", octave: 4, type: "half" });
		over.voice.addNote({ step: "D", octave: 4, type: "half", dots: 1 });
		over.voice.addNote({ step: "E", octave: 4, type: "quarter" });
		over.measure.normalize();
		expect(over.measure.validate().valid).toBe(true);
		expect(over.voice.notes.map((each) => each.pitch?.step)).toEqual([
			"C",
			"D",
		]);
		expect(over.voice.notes.map((each) => each.beats)).toEqual([2, 2]);
		expectRoundTrip(over.doc);
	});
});

function score(divisions?: number) {
	const doc = MDocument.empty();
	const part = doc.score.addPart({ id: "P1", name: "Test" });
	const measure = part.addMeasure();
	measure.setTime({ beats: 4, beatType: 4 });
	if (divisions != null) {
		measure.setDivisions(divisions);
	}
	return { doc, part, measure, voice: measure.getOrCreateVoice("1") };
}

function xml(doc: MDocument): string {
	return new MusicXMLSerializer().serializeToString(doc);
}

function expectRoundTrip(doc: MDocument) {
	expect(schemaErrors(doc)).toEqual([]);
	const parsed = new MDOMParser().parseFromString(xml(doc));
	expect(xml(parsed)).toBe(xml(doc));
	return parsed;
}

function addBeam(note: Note, level: string, value: string): void {
	const beam = new Beam();
	beam.setAttribute("number", level);
	beam.setText(value);
	const after =
		note.children.find(
			(child) =>
				child instanceof MElement &&
				(child.tag === "notations" || child.tag === "lyric"),
		) ?? null;
	note.insertBefore(beam, after);
}
