import { describe, expect, it } from "bun:test";
import { Beam } from "./beam";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import { schemaErrors } from "./music-xml-schema";
import { MusicXMLSerializer } from "./music-xml-serializer";
import type { Note } from "./note";
import { WavyLine } from "./wavy-line";

describe("guitar and line spanner cleanup on rhythm edits", () => {
	it("cleans paired hammer-on, pull-off, slide, glissando, and wavy-line markers on note removal", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "E", octave: 4, type: "eighth" });
		const n2 = voice.addNote({ step: "F", octave: 4, type: "eighth" });
		const n3 = voice.addNote({ step: "E", octave: 4, type: "eighth" });
		const n4 = voice.addNote({ step: "G", octave: 4, type: "eighth" });
		const n5 = voice.addNote({ step: "A", octave: 4, type: "eighth" });
		const n6 = voice.addNote({ step: "B", octave: 4, type: "eighth" });
		const n7 = voice.addNote({ step: "C", octave: 5, type: "eighth" });
		const n8 = voice.addNote({ step: "D", octave: 5, type: "eighth" });

		n1.setStringFret({ string: 1, fret: 0 });
		n2.setStringFret({ string: 1, fret: 1 });
		n1.addHammerOn(n2);
		n2.addPullOff(n3);
		n3.addSlide(n4);
		n4.addGlissando(n5);
		n6.addVibrato(n8);
		addWavyContinue(n7, "1");

		voice.removeEntry(n2);
		expect(n1.hammerOns).toEqual([]);
		expect(n1.string).toBe(1);
		expect(n1.fret).toBe(0);
		expect(n3.pullOffs).toEqual([]);
		expect(n3.child("notations")?.child("technical")).toBeNull();

		voice.removeEntry(n3);
		expect(n4.slides).toEqual([]);

		voice.removeEntry(n5);
		expect(n4.glissandos).toEqual([]);
		expect(n4.child("notations")).toBeNull();

		voice.removeEntry(n6);
		expect(n7.wavyLines).toEqual([]);
		expect(n8.wavyLines).toEqual([]);
		expect(n7.child("notations")).toBeNull();
		expect(n8.child("notations")).toBeNull();
		expectRoundTrip(doc);
	});

	it("removes only the continue marker when deleting a middle note of a multi-note wavy-line", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const n2 = voice.addNote({ step: "D", octave: 4, type: "quarter" });
		const n3 = voice.addNote({ step: "E", octave: 4, type: "quarter" });
		voice.addNote({ step: "F", octave: 4, type: "quarter" });

		n1.addVibrato(n3);
		addWavyContinue(n2, "1");

		voice.removeEntry(n2);
		expect(n1.wavyLines.map((line) => line.wavyLineType)).toEqual(["start"]);
		expect(n3.wavyLines.map((line) => line.wavyLineType)).toEqual(["stop"]);
		expect(n1.wavyLines[0]!.partner).toBe(n3.wavyLines[0]!);
		expectRoundTrip(doc);
	});

	it("unlinks outgoing guitar and line spanners on resize while preserving incoming spanners and single-note vibrato", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const n2 = voice.addNote({ step: "D", octave: 4, type: "quarter" });
		const n3 = voice.addNote({ step: "E", octave: 4, type: "quarter" });
		const n4 = voice.addNote({ step: "F", octave: 4, type: "quarter" });

		n1.addHammerOn(n2);
		n2.addPullOff(n3);
		n2.addSlide(n3);
		n2.addGlissando(n3);
		n2.addVibrato(n2);
		n2.addVibrato(n4);

		voice.resize(n2, { type: "eighth" });

		expect(n1.hammerOns.map((marker) => marker.hammerOnType)).toEqual([
			"start",
		]);
		expect(n2.hammerOns.map((marker) => marker.hammerOnType)).toEqual(["stop"]);
		expect(n2.pullOffs).toEqual([]);
		expect(n3.pullOffs).toEqual([]);
		expect(n2.slides).toEqual([]);
		expect(n3.slides).toEqual([]);
		expect(n2.glissandos).toEqual([]);
		expect(n3.glissandos).toEqual([]);
		expect(n4.wavyLines).toEqual([]);
		expect(n2.wavyLines.map((line) => line.wavyLineType)).toEqual([
			"start",
			"stop",
		]);
		expectRoundTrip(doc);
	});

	it("unlinks incoming guitar and line spanners on trim-start while preserving outgoing spanners", () => {
		const { doc, voice } = score(4);
		const n1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const n2 = voice.addNote({ step: "D", octave: 4, type: "half" });
		const n3 = voice.addNote({ step: "E", octave: 4, type: "quarter" });

		n1.addHammerOn(n2);
		n1.addSlide(n2);
		n1.addGlissando(n2);
		n1.addVibrato(n2);
		n2.addPullOff(n3);

		voice.resize(n1, { type: "quarter", dots: 1 });

		expect(n1.hammerOns).toEqual([]);
		expect(n2.hammerOns).toEqual([]);
		expect(n1.slides).toEqual([]);
		expect(n2.slides).toEqual([]);
		expect(n1.glissandos).toEqual([]);
		expect(n2.glissandos).toEqual([]);
		expect(n1.wavyLines).toEqual([]);
		expect(n2.wavyLines).toEqual([]);
		expect(n2.pullOffs.map((marker) => marker.pullOffType)).toEqual(["start"]);
		expect(n3.pullOffs.map((marker) => marker.pullOffType)).toEqual(["stop"]);
		expectRoundTrip(doc);
	});

	it("cleans guitar and line spanners on overwrite across covered, straddling-start, and straddling-end notes", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "C", octave: 4, type: "half" });
		const n2 = voice.addNote({ step: "D", octave: 4, type: "half" });

		n1.addSlide(n2);
		n1.addVibrato(n2);

		voice.overwrite(1, { step: "G", octave: 4, type: "half" });

		expect(n1.slides).toEqual([]);
		expect(n2.slides).toEqual([]);
		expect(n1.wavyLines).toEqual([]);
		expect(n2.wavyLines).toEqual([]);
		expectRoundTrip(doc);
	});

	it("cleans spanners attached to a rest consumed by replaceRest", () => {
		const { doc, voice } = score();
		const n1 = voice.addNote({ step: "C", octave: 4, type: "quarter" });
		const rest = voice.addRest({ type: "quarter" });
		voice.addNote({ step: "E", octave: 4, type: "half" });

		n1.addVibrato(rest);

		voice.replaceRest(rest, { step: "D", octave: 4, type: "quarter" });

		expect(n1.wavyLines).toEqual([]);
		expect(n1.child("notations")).toBeNull();
		expectRoundTrip(doc);
	});

	it("cleans slurs, tuplets, and guitar/line spanners when removing a single non-lead chord member", () => {
		const { doc, voice } = score();
		const chord = voice.addChord(
			[
				{ step: "C", octave: 4 },
				{ step: "E", octave: 4 },
			],
			{ type: "quarter" },
		);
		const next = voice.addChord(
			[
				{ step: "D", octave: 4 },
				{ step: "F", octave: 4 },
			],
			{ type: "quarter" },
		);
		voice.addNote({ step: "G", octave: 4, type: "half" });

		const [lead, member] = chord.notes;
		const [nextLead, nextMember] = next.notes;

		lead!.addSlide(nextLead!);
		member!.addSlur(nextMember!);
		member!.addHammerOn(nextMember!);
		member!.addPullOff(nextMember!);
		member!.addSlide(nextMember!);
		member!.addGlissando(nextMember!);
		member!.addVibrato(nextMember!);
		member!.addTuplet(nextMember!);

		voice.removeEntry(member!);

		expect(nextMember!.slurs).toEqual([]);
		expect(nextMember!.tuplets).toEqual([]);
		expect(nextMember!.hammerOns).toEqual([]);
		expect(nextMember!.pullOffs).toEqual([]);
		expect(nextMember!.slides).toEqual([]);
		expect(nextMember!.glissandos).toEqual([]);
		expect(nextMember!.wavyLines).toEqual([]);
		expect(nextMember!.child("notations")).toBeNull();

		expect(lead!.slides.map((marker) => marker.slideType)).toEqual(["start"]);
		expect(nextLead!.slides.map((marker) => marker.slideType)).toEqual([
			"stop",
		]);
		expectRoundTrip(doc);
	});

	it("cleans slurs, tuplets, and guitar/line spanners while transferring beams when removing a chord lead", () => {
		const { doc, voice } = score();
		const chord = voice.addChord(
			[
				{ step: "C", octave: 4 },
				{ step: "E", octave: 4 },
			],
			{ type: "eighth" },
		);
		const next = voice.addNote({ step: "D", octave: 4, type: "eighth" });
		voice.addNote({ step: "G", octave: 4, type: "half" });
		voice.addNote({ step: "A", octave: 4, type: "quarter" });

		const [lead, member] = chord.notes;
		addBeam(lead!, "1", "begin");
		addBeam(next, "1", "end");
		lead!.addSlur(next);
		lead!.addTuplet(next);
		lead!.addHammerOn(next);
		lead!.addSlide(next);
		lead!.addVibrato(next);

		voice.removeEntry(lead!);

		expect(member!.isChordMember).toBe(false);
		expect(member!.beams.map((beam) => beam.beamValue)).toEqual(["begin"]);
		expect(next.beams.map((beam) => beam.beamValue)).toEqual(["end"]);
		expect(next.slurs).toEqual([]);
		expect(next.tuplets).toEqual([]);
		expect(next.hammerOns).toEqual([]);
		expect(next.slides).toEqual([]);
		expect(next.wavyLines).toEqual([]);
		expect(next.child("notations")).toBeNull();
		expectRoundTrip(doc);
	});
});

function score(divisions?: number) {
	const doc = MDocument.empty();
	const part = doc.score.addPart({ id: "P1", name: "Guitar" });
	const measure = part.addMeasure();
	measure.setTime({ beats: 4, beatType: 4 });
	if (divisions != null) {
		measure.setDivisions(divisions);
	}
	return { doc, part, measure, voice: measure.getOrCreateVoice("1") };
}

function addWavyContinue(note: Note, number: string): void {
	let notations = note.child("notations");
	if (!notations) {
		notations = new MElement("notations");
		note.append(notations);
	}
	let ornaments = notations.child("ornaments");
	if (!ornaments) {
		ornaments = new MElement("ornaments");
		notations.append(ornaments);
	}
	const wavy = new WavyLine();
	wavy.setAttribute("type", "continue");
	wavy.setAttribute("number", number);
	ornaments.append(wavy);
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

function xml(doc: MDocument): string {
	return new MusicXMLSerializer().serializeToString(doc);
}

function expectRoundTrip(doc: MDocument) {
	expect(schemaErrors(doc)).toEqual([]);
	const parsed = new MDOMParser().parseFromString(xml(doc));
	expect(xml(parsed)).toBe(xml(doc));
	return parsed;
}
