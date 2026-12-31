import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { GuitarProParser } from "./guitar-pro-parser";
import { GuitarProSerializer } from "./guitar-pro-serializer";
import { collectUnsupported } from "./guitar-pro-test-events";
import { MDocument } from "./m-document";
import type { Note } from "./note";

const fixture = (name: string) =>
	Bun.file(new URL(`./fixtures/guitar-pro/${name}`, import.meta.url));

describe("Guitar Pro note techniques", () => {
	const parser = new GuitarProParser();

	it("imports bends from a fixture", async () => {
		const doc = await parser.parseFromBlob(fixture("bends.gp"), {
			unsupported: "omit",
		});
		const bends = doc.score.parts[0]!.measures.flatMap((measure) =>
			measure.notes.filter((note) => note.bend),
		);
		expect(bends.length).toBeGreaterThan(0);
	});

	it("imports harmonics and dead notes from fixtures", async () => {
		const harmonics = await parser.parseFromBlob(fixture("harmonics.gp"), {
			unsupported: "omit",
		});
		expect(
			harmonics.score.parts[0]!.measures.flatMap((measure) =>
				measure.notes.filter((note) => note.harmonic),
			).length,
		).toBeGreaterThan(0);
		const dead = await parser.parseFromBlob(fixture("dead.gp"));
		expect(
			dead.score.parts[0]!.measures.flatMap((measure) =>
				measure.notes.filter((note) => note.notehead?.value === "x"),
			).length,
		).toBeGreaterThan(0);
	});

	it("round trips a whammy bar dip through the beat", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Piano" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const voice = measure.getOrCreateVoice("v");
		const dip = voice.addNote({ step: "C", octave: 4, type: "half" });
		dip.setBend({ semitones: -2, release: true, withBar: "dip" });
		voice.addNote({ step: "D", octave: 4, type: "half" });

		const bytes = await new GuitarProSerializer().serializeToBytes(document);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;

		expect(restored[0]!.bend).toMatchObject({
			semitones: -2,
			release: true,
			withBar: "dip",
		});
		expect(restored[1]!.bend).toBeNull();
	});

	it("round trips every technique through GPIF", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Piano" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const voice = measure.getOrCreateVoice("v");
		const notes = ["C", "D", "E", "F"].map((step) =>
			voice.addNote({ step, octave: 4, type: "quarter" }),
		);
		notes[0]!.setBend({ semitones: 2 });
		notes[1]!.setBend({ semitones: 1, release: true });
		notes[2]!.setBend({ semitones: 2, preBend: true });
		notes[3]!.setHarmonic({ kind: "artificial", pitch: "touching" });
		notes[3]!.setPalmMuted(true);
		notes[3]!.setLetRing(true);
		notes[0]!.setNotehead({ value: "x", parentheses: true });

		const bytes = await new GuitarProSerializer().serializeToBytes(document);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;

		expect(restored.map((note) => note.bend)).toMatchObject([
			{ semitones: 2, preBend: false, release: false },
			{ semitones: 1, preBend: false, release: true },
			{ semitones: 2, preBend: true, release: false },
			null,
		]);
		expect(restored[3]!.harmonic).toEqual({
			kind: "artificial",
			pitch: "touching",
		});
		expect(restored[3]!.isPalmMuted).toBe(true);
		expect(restored[3]!.isLetRing).toBe(true);
		expect(restored[0]!.notehead).toMatchObject({
			value: "x",
			parentheses: true,
		});
	});

	it("imports hammer-ons, dropping one with no note after it", async () => {
		const doc = await parser.parseFromBlob(fixture("hammer.gp"));
		const notes = doc.score.parts[0]!.measures.flatMap(
			(measure) => measure.notes,
		);
		const starts = notes
			.flatMap((note) => note.hammerOns)
			.filter((marker) => marker.hammerOnType === "start");
		expect(starts.length).toBe(9);
		expect(
			starts.every((start) => (start.partner?.note.slurs.length ?? 0) > 0),
		).toBe(true);
	});

	it("imports slides into, out of and between notes", async () => {
		const doc = await parser.parseFromBlob(fixture("slides.gp"));
		const notes = doc.score.parts[0]!.measures.flatMap(
			(measure) => measure.notes,
		);
		expect(
			notes.map((note) => note.slides.map((slide) => slide.slideType)),
		).toEqual([
			["start"],
			["start"],
			["stop"],
			["stop"],
			["start"],
			["stop"],
			[],
			[],
			[],
			[],
		]);
		// Flag 2, a legato slide, also slurs; flag 1, a shift slide, does not.
		expect(notes.map((note) => note.slurs.length)).toEqual([
			1, 1, 1, 1, 0, 0, 0, 0, 0, 0,
		]);
		expect(notes.slice(6).map((note) => note.articulations)).toEqual([
			["scoop"],
			["plop"],
			["falloff"],
			["doit"],
		]);
	});

	it("imports note and tremolo-bar vibrato as wavy lines", async () => {
		const doc = await parser.parseFromBlob(fixture("vibrato.gp"));
		const notes = doc.score.parts[0]!.measures.flatMap(
			(measure) => measure.notes,
		);
		const covered = notes.filter((note) => note.wavyLines.length);
		expect(covered.length).toBe(4);
		expect(
			covered.every((note) => note.wavyLines[0]!.partner?.note === note),
		).toBe(true);
	});

	it("imports wide VibratoWTremBar and ignores NoHarmonic or empty HType in GPIF", async () => {
		const zip = await JSZip.loadAsync(
			await fixture("vibrato.gp").arrayBuffer(),
		);
		let gpif = await zip.file("Content/score.gpif")!.async("string");
		gpif = gpif
			.replace(
				'<Property name="VibratoWTremBar">\n<Strength>Slight</Strength>\n</Property>',
				'<Property name="VibratoWTremBar">\n<Strength>Wide</Strength>\n</Property>',
			)
			.replace(
				'<Note id="0">\n<Vibrato>Slight</Vibrato>\n<InstrumentArticulation>0</InstrumentArticulation>\n<Properties>',
				'<Note id="0">\n<Vibrato>Slight</Vibrato>\n<InstrumentArticulation>0</InstrumentArticulation>\n<Properties><Property name="HarmonicType"><HType>NoHarmonic</HType></Property>',
			)
			.replace(
				'<Note id="1">\n<Vibrato>Slight</Vibrato>\n<InstrumentArticulation>0</InstrumentArticulation>\n<Properties>',
				'<Note id="1">\n<Vibrato>Slight</Vibrato>\n<InstrumentArticulation>0</InstrumentArticulation>\n<Properties><Property name="HarmonicType"><HType></HType></Property>',
			);
		zip.file("Content/score.gpif", gpif);

		const doc = await parser.parseFromBlob(
			new Blob([await zip.generateAsync({ type: "arraybuffer" })]),
		);
		const notes = doc.score.parts[0]!.measures[0]!.notes;

		expect(notes[0]!.harmonic).toBeNull();
		expect(notes[1]!.harmonic).toBeNull();
		expect(notes.map((note) => note.wavyLines.length)).toEqual([2, 2, 2, 2]);
		expect(notes[2]!.wavyLines[0]!.getAttribute("smufl")).toBe(
			"wiggleVibratoWide",
		);
		expect(notes[3]!.wavyLines[0]!.getAttribute("smufl")).toBeNull();
	});

	it("round trips legato, slides and vibrato through GPIF", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Guitar" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const voice = measure.getOrCreateVoice("v");
		const notes = ["C", "D", "C", "E", "G", "A", "B", "C"].map((step) =>
			voice.addNote({ step, octave: 4, type: "eighth" }),
		);
		const [noteC, noteD, back, noteE, noteG, noteA, noteB, last] = notes as [
			Note,
			Note,
			Note,
			Note,
			Note,
			Note,
			Note,
			Note,
		];
		noteC.addHammerOn(noteD);
		noteC.addSlur(noteD);
		noteD.addPullOff(back);
		noteD.addSlur(back);
		back.addSlide(noteE);
		noteE.addSlide(noteG);
		noteE.addSlur(noteG);
		noteG.addArticulation("scoop");
		noteA.addArticulation("falloff");
		noteA.addVibrato(noteB);
		last.addVibrato(last).setAttribute("smufl", "wiggleVibratoWide");

		const bytes = await new GuitarProSerializer().serializeToBytes(document);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;

		expect(restored[0]!.hammerOns[0]!.partner?.note).toBe(restored[1]!);
		expect(restored[1]!.pullOffs[0]!.partner?.note).toBe(restored[2]!);
		expect(restored[2]!.slides[0]!.partner?.note).toBe(restored[3]!);
		expect(restored[2]!.slurs.length).toBe(1);
		expect(restored[3]!.slides[1]!.partner?.note).toBe(restored[4]!);
		expect(restored[4]!.slurs.length).toBe(1);
		expect(restored[4]!.articulations).toEqual(["scoop"]);
		expect(restored[5]!.articulations).toEqual(["falloff"]);
		expect(restored.map((note) => note.wavyLines.length)).toEqual([
			0, 0, 0, 0, 0, 2, 2, 2,
		]);
		expect(restored[7]!.wavyLines[0]!.getAttribute("smufl")).toBe(
			"wiggleVibratoWide",
		);
	});

	it("round trips plain slurs through GPIF beat legato", async () => {
		const document = MDocument.empty();
		const part = document.score.addPart({ name: "Guitar" });
		const first = part.addMeasure();
		first.setTime({ beats: 4, beatType: 4 });
		first.setClef({ sign: "G", line: 2 });
		const second = part.addMeasure();
		const notes = [
			...["C", "D", "E", "F"].map((step) =>
				first
					.getOrCreateVoice("1")
					.addNote({ step, octave: 4, type: "quarter" }),
			),
			...["G", "A"].map((step) =>
				second.getOrCreateVoice("1").addNote({ step, octave: 4, type: "half" }),
			),
		];
		notes[0]!.addSlur(notes[1]!);
		// Over three beats and across the barline.
		notes[2]!.addSlur(notes[4]!);

		const bytes = await new GuitarProSerializer().serializeToBytes(document);
		const restored = (
			await parser.parseFromBytes(bytes)
		).score.parts[0]!.measures.flatMap((measure) => measure.notes);

		expect(restored.map((note) => note.slurs.length)).toEqual([
			1, 1, 1, 0, 1, 0,
		]);
		expect(restored[0]!.slurs[0]!.partner?.note).toBe(restored[1]!);
		expect(restored[2]!.slurs[0]!.partner?.note).toBe(restored[4]!);
		expect(restored.flatMap((note) => note.hammerOns)).toEqual([]);
	});

	it("refuses slurs Guitar Pro would merge or cannot join", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Guitar" }).addMeasure();
		const voice = measure.getOrCreateVoice("1");
		const [first, second, third] = ["C", "D", "E"].map((step) =>
			voice.addNote({ step, octave: 4, type: "quarter" }),
		);
		first!.addSlur(second!);
		second!.addSlur(third!);
		const lower = measure.getOrCreateVoice("2");
		first!.addSlur(lower.addNote({ step: "C", octave: 3, type: "whole" }));

		const omitted: string[] = [];
		const bytes = await new GuitarProSerializer().serializeToBytes(document, {
			unsupported: "omit",
			events: collectUnsupported(omitted),
		});
		expect(omitted.sort()).toEqual([
			"slurs that do not join later notes of one voice",
			"slurs that share a note",
		]);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;
		expect(restored[0]!.slurs[0]!.partner?.note).toBe(restored[1]!);
		expect(restored.flatMap((note) => note.slurs).length).toBe(2);
	});

	it("writes slurs between the same two chords as one slur", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Guitar" }).addMeasure();
		const voice = measure.getOrCreateVoice("1");
		const [first, second] = [
			["C", "E"],
			["D", "F"],
		].map((steps) =>
			voice.addChord(
				steps.map((step) => ({ step, octave: 4 })),
				{ type: "half" },
			),
		);
		first!.notes[0]!.addSlur(second!.notes[0]!);
		first!.notes[1]!.addSlur(second!.notes[1]!);

		const omitted: string[] = [];
		const bytes = await new GuitarProSerializer().serializeToBytes(document, {
			unsupported: "omit",
			events: collectUnsupported(omitted),
		});
		expect(omitted).toEqual([]);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;
		const slurs = restored.flatMap((note) => note.slurs);
		expect(slurs.length).toBe(2);
		expect(restored[0]!.slurs[0]!.partner?.note).toBe(restored[2]!);
	});

	it("exports a glissando as the slide it plays as", async () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ name: "Guitar" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const voice = measure.getOrCreateVoice("v");
		const [noteC, noteG, noteE] = ["C", "G", "E"].map((step) =>
			voice.addNote({ step, octave: 4, type: "quarter" }),
		) as [Note, Note, Note];
		noteC.addGlissando(noteG, { lineType: "wavy" });
		noteG.addGlissando(noteE);
		noteG.addSlur(noteE);

		const bytes = await new GuitarProSerializer().serializeToBytes(document);
		const restored = (await parser.parseFromBytes(bytes)).score.parts[0]!
			.measures[0]!.notes;

		expect(restored[0]!.slides[0]!.partner?.note).toBe(restored[1]!);
		expect(restored[0]!.slurs).toEqual([]);
		expect(restored[1]!.slides[1]!.partner?.note).toBe(restored[2]!);
		expect(restored[1]!.slurs.length).toBe(1);
	});
});
