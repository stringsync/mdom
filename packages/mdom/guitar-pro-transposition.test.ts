import { beforeEach, describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { GuitarProParser } from "./guitar-pro-parser";
import { GuitarProSerializer } from "./guitar-pro-serializer";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import type { MElement } from "./m-element";
import { schemaErrors } from "./music-xml-schema";

describe("Guitar Pro track transpositions", () => {
	let parser: GuitarProParser;
	let serializer: GuitarProSerializer;

	beforeEach(() => {
		parser = new GuitarProParser();
		serializer = new GuitarProSerializer();
	});

	it("round-trips a B-flat trumpet written pitch, key signature, and transpose", async () => {
		const document = MDocument.empty();
		const part = document.score.addPart({ name: "Bb Trumpet" });
		const measure = part.addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setKey({ fifths: 2, mode: "major" });
		measure.setClef({ sign: "G", line: 2 });
		measure.setTranspose({ diatonic: -1, chromatic: -2 });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "D", octave: 5, type: "whole" });

		const bytes = await serializer.serializeToBytes(document);
		const root = await gpif(bytes);
		expect(
			root
				.child("MasterBars")!
				.child("MasterBar")!
				.child("Key")!
				.child("AccidentalCount")!.text,
		).toBe("0");

		const restored = await parser.parseFromBytes(bytes);
		const bar = restored.score.parts[0]!.measures[0]!;
		expect(bar.getTranspose("1")).toMatchObject({
			diatonic: -1,
			chromatic: -2,
			octaveChange: null,
		});
		expect(bar.getKey("1")).toMatchObject({ fifths: 2, mode: "major" });
		expect(bar.notes[0]!.pitch).toMatchObject({
			step: "D",
			alter: 0,
			octave: 5,
		});
		expect(schemaErrors(restored)).toEqual([]);
	});

	it("round-trips chromatic + octave transpositions (tenor sax, alto sax, F horn)", async () => {
		const cases = [
			{
				name: "Tenor Sax",
				transpose: { diatonic: -1, chromatic: -2, octaveChange: -1 },
				writtenFifths: 2,
				writtenNote: { step: "D", alter: 0, octave: 5 },
				concertMidi: 60,
			},
			{
				name: "Alto Sax",
				transpose: { diatonic: -5, chromatic: -9 },
				writtenFifths: 3,
				writtenNote: { step: "A", alter: 0, octave: 4 },
				concertMidi: 60,
			},
			{
				name: "Horn in F",
				transpose: { diatonic: -4, chromatic: -7 },
				writtenFifths: 1,
				writtenNote: { step: "G", alter: 0, octave: 4 },
				concertMidi: 60,
			},
		] as const;

		const results = await Promise.all(
			cases.map(async (item) => {
				const document = MDocument.empty();
				const part = document.score.addPart({ name: item.name });
				const measure = part.addMeasure();
				measure.setTime({ beats: 4, beatType: 4 });
				measure.setKey({ fifths: item.writtenFifths, mode: "major" });
				measure.setClef({ sign: "G", line: 2 });
				measure.setTranspose(item.transpose);
				measure
					.getOrCreateVoice("1")
					.addNote({ ...item.writtenNote, type: "whole" });

				const bytes = await serializer.serializeToBytes(document);
				const root = await gpif(bytes);
				const restored = await parser.parseFromBytes(bytes);
				const bar = restored.score.parts[0]!.measures[0]!;
				return {
					name: item.name,
					concertFifths: root
						.child("MasterBars")!
						.child("MasterBar")!
						.child("Key")!
						.child("AccidentalCount")!.text,
					concertMidi: property(root.child("Notes")!.child("Note")!, "Midi"),
					diatonic: bar.getTranspose("1")?.diatonic,
					chromatic: bar.getTranspose("1")?.chromatic,
					octaveChange: bar.getTranspose("1")?.octaveChange,
					writtenFifths: bar.getKey("1")?.fifths,
					pitch: {
						step: bar.notes[0]!.pitch?.step,
						alter: bar.notes[0]!.pitch?.alter,
						octave: bar.notes[0]!.pitch?.octave,
					},
					errors: schemaErrors(restored),
				};
			}),
		);

		expect(results).toEqual([
			{
				name: "Tenor Sax",
				concertFifths: "0",
				concertMidi: 60,
				diatonic: -1,
				chromatic: -2,
				octaveChange: -1,
				writtenFifths: 2,
				pitch: { step: "D", alter: 0, octave: 5 },
				errors: [],
			},
			{
				name: "Alto Sax",
				concertFifths: "0",
				concertMidi: 60,
				diatonic: -5,
				chromatic: -9,
				octaveChange: null,
				writtenFifths: 3,
				pitch: { step: "A", alter: 0, octave: 4 },
				errors: [],
			},
			{
				name: "Horn in F",
				concertFifths: "0",
				concertMidi: 60,
				diatonic: -4,
				chromatic: -7,
				octaveChange: null,
				writtenFifths: 1,
				pitch: { step: "G", alter: 0, octave: 4 },
				errors: [],
			},
		]);
	});

	it("exports and re-imports mixed concert and transposing parts with one concert MasterBar key", async () => {
		const document = MDocument.empty();

		const piano = document.score.addPart({ name: "Piano" }).addMeasure();
		piano.setTime({ beats: 4, beatType: 4 });
		piano.setKey({ fifths: 0, mode: "major" });
		piano.setClef({ sign: "G", line: 2 });
		piano
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });

		const trumpet = document.score.addPart({ name: "Bb Trumpet" }).addMeasure();
		trumpet.setTime({ beats: 4, beatType: 4 });
		trumpet.setKey({ fifths: 2, mode: "major" });
		trumpet.setClef({ sign: "G", line: 2 });
		trumpet.setTranspose({ diatonic: -1, chromatic: -2 });
		trumpet
			.getOrCreateVoice("1")
			.addNote({ step: "D", octave: 4, type: "whole" });

		const alto = document.score.addPart({ name: "Eb Alto Sax" }).addMeasure();
		alto.setTime({ beats: 4, beatType: 4 });
		alto.setKey({ fifths: 3, mode: "major" });
		alto.setClef({ sign: "G", line: 2 });
		alto.setTranspose({ diatonic: -5, chromatic: -9 });
		alto.getOrCreateVoice("1").addNote({ step: "A", octave: 4, type: "whole" });

		const bytes = await serializer.serializeToBytes(document);
		const restored = await parser.parseFromBytes(bytes);

		expect(
			restored.score.parts.map((part) => {
				const bar = part.measures[0]!;
				return {
					name: part.label,
					fifths: bar.getKey("1")?.fifths,
					chromatic: bar.getTranspose("1")?.chromatic ?? 0,
					pitch: `${bar.notes[0]!.pitch?.step}${bar.notes[0]!.pitch?.octave}`,
				};
			}),
		).toEqual([
			{ name: "Piano", fifths: 0, chromatic: 0, pitch: "C4" },
			{ name: "Bb Trumpet", fifths: 2, chromatic: -2, pitch: "D4" },
			{ name: "Eb Alto Sax", fifths: 3, chromatic: -9, pitch: "A4" },
		]);
		expect(schemaErrors(restored)).toEqual([]);
	});

	it("wraps out-of-range written key signatures and respects TransposeAs on enharmonic ties", async () => {
		const importKey = async (
			concertFifths: number,
			chromatic: number,
			transposeAs: "Sharps" | "Flats",
		) => {
			const bytes = await gpArchive(`<?xml version="1.0" encoding="utf-8"?>
<GPIF>
  <GPVersion>7</GPVersion>
  <Score><Title>Keys</Title></Score>
  <MasterTrack><Tracks>0</Tracks></MasterTrack>
  <Tracks>
    <Track id="0">
      <Name>Horn</Name>
      <Transpose><Chromatic>${chromatic}</Chromatic><Octave>0</Octave></Transpose>
      <Staves><Staff><Properties/></Staff></Staves>
    </Track>
  </Tracks>
  <MasterBars>
    <MasterBar>
      <Key><AccidentalCount>${concertFifths}</AccidentalCount><Mode>Major</Mode><TransposeAs>${transposeAs}</TransposeAs></Key>
      <Time>4/4</Time>
      <Bars>0</Bars>
    </MasterBar>
  </MasterBars>
  <Bars><Bar id="0"><Clef>G2</Clef><Voices>0</Voices></Bar></Bars>
  <Voices><Voice id="0"><Beats>0</Beats></Voice></Voices>
  <Beats><Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat></Beats>
  <Notes><Note id="0"><Properties><Property name="Midi"><Number>60</Number></Property></Properties></Note></Notes>
  <Rhythms><Rhythm id="0"><NoteValue>Whole</NoteValue></Rhythm></Rhythms>
</GPIF>`);
			const doc = await parser.parseFromBytes(bytes);
			const bar = doc.score.parts[0]!.measures[0]!;
			return {
				fifths: bar.getKey("1")?.fifths,
				diatonic: bar.getTranspose("1")?.diatonic,
			};
		};

		expect(await importKey(5, -9, "Sharps")).toEqual({
			fifths: -4,
			diatonic: -5,
		});
		expect(await importKey(5, -2, "Sharps")).toEqual({
			fifths: 7,
			diatonic: -1,
		});
		expect(await importKey(5, -2, "Flats")).toEqual({
			fifths: -5,
			diatonic: -1,
		});
		expect(await importKey(0, -6, "Sharps")).toEqual({
			fifths: 6,
			diatonic: -3,
		});
		expect(await importKey(0, -6, "Flats")).toEqual({
			fifths: -6,
			diatonic: -4,
		});
	});

	it("round-trips a B-flat trumpet in written G-flat major via wrapped concert E major", async () => {
		const document = MDocument.empty();
		const bar = document.score.addPart({ name: "Bb Trumpet" }).addMeasure();
		bar.setTime({ beats: 4, beatType: 4 });
		bar.setKey({ fifths: -6, mode: "major" });
		bar.setClef({ sign: "G", line: 2 });
		bar.setTranspose({ diatonic: -1, chromatic: -2 });
		bar
			.getOrCreateVoice("1")
			.addNote({ step: "G", alter: -1, octave: 4, type: "whole" });

		const bytes = await serializer.serializeToBytes(document);
		const restored = await parser.parseFromBytes(bytes);
		const result = restored.score.parts[0]!.measures[0]!;
		expect(result.getKey("1")?.fifths).toBe(-6);
		expect(result.notes[0]!.pitch).toMatchObject({
			step: "G",
			alter: -1,
			octave: 4,
		});
		expect(schemaErrors(restored)).toEqual([]);
	});

	it("reads GP6 PartSounding transposition, NominalKey, and key signature", async () => {
		const importGpx = async (
			nominalKey: string,
			transpositionPitch: number,
			concertFifths: number,
			midi: number,
		) => {
			const bytes = await gpArchive(`<?xml version="1.0" encoding="utf-8"?>
<GPIF>
  <Score><Title>GP6</Title></Score>
  <MasterTrack><Tracks>0</Tracks></MasterTrack>
  <Tracks>
    <Track id="0">
      <Name>Horn</Name>
      <PartSounding>
        <NominalKey>${nominalKey}</NominalKey>
        <TranspositionPitch>${transpositionPitch}</TranspositionPitch>
      </PartSounding>
      <Properties/>
    </Track>
  </Tracks>
  <MasterBars>
    <MasterBar>
      <Key><AccidentalCount>${concertFifths}</AccidentalCount><Mode>Major</Mode></Key>
      <Time>4/4</Time>
      <Bars>0</Bars>
    </MasterBar>
  </MasterBars>
  <Bars><Bar id="0"><Clef>G2</Clef><Voices>0</Voices></Bar></Bars>
  <Voices><Voice id="0"><Beats>0</Beats></Voice></Voices>
  <Beats><Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat></Beats>
  <Notes><Note id="0"><Properties><Property name="Midi"><Number>${midi}</Number></Property></Properties></Note></Notes>
  <Rhythms><Rhythm id="0"><NoteValue>Whole</NoteValue></Rhythm></Rhythms>
</GPIF>`);
			return parser.parseFromBytes(bytes);
		};

		const bb = await importGpx("Bb", -2, -1, 70);
		const bbBar = bb.score.parts[0]!.measures[0]!;
		expect(bbBar.getTranspose("1")).toMatchObject({
			diatonic: -1,
			chromatic: -2,
			octaveChange: null,
		});
		expect(bbBar.getKey("1")?.fifths).toBe(1);
		expect(bbBar.notes[0]!.pitch).toMatchObject({
			step: "C",
			alter: 0,
			octave: 5,
		});

		const gb = await importGpx("Gb", -6, 0, 60);
		expect(gb.score.parts[0]!.measures[0]!.getTranspose("1")?.diatonic).toBe(
			-3,
		);
		expect(gb.score.parts[0]!.measures[0]!.getKey("1")?.fifths).toBe(6);

		const fSharp = await importGpx("F#", -6, 0, 60);
		expect(
			fSharp.score.parts[0]!.measures[0]!.getTranspose("1")?.diatonic,
		).toBe(-4);
		expect(fSharp.score.parts[0]!.measures[0]!.getKey("1")?.fifths).toBe(-6);
	});

	it("preserves explicit TransposedPitch spelling and ties on transposing tracks", async () => {
		const bytes = await gpArchive(`<?xml version="1.0" encoding="utf-8"?>
<GPIF>
  <GPVersion>7</GPVersion>
  <Score><Title>Ties</Title></Score>
  <MasterTrack><Tracks>0</Tracks></MasterTrack>
  <Tracks>
    <Track id="0">
      <Name>Bb Trumpet</Name>
      <Transpose><Chromatic>-2</Chromatic><Octave>0</Octave></Transpose>
      <Staves><Staff><Properties/></Staff></Staves>
    </Track>
  </Tracks>
  <MasterBars>
    <MasterBar>
      <Key><AccidentalCount>0</AccidentalCount><Mode>Major</Mode><TransposeAs>Sharps</TransposeAs></Key>
      <Time>4/4</Time>
      <Bars>0</Bars>
    </MasterBar>
  </MasterBars>
  <Bars><Bar id="0"><Clef>G2</Clef><Voices>0</Voices></Bar></Bars>
  <Voices><Voice id="0"><Beats>0 1</Beats></Voice></Voices>
  <Beats>
    <Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat>
    <Beat id="1"><Rhythm ref="0"/><Notes>1</Notes></Beat>
  </Beats>
  <Notes>
    <Note id="0">
      <Tie origin="true" destination="false"/>
      <Properties>
        <Property name="Midi"><Number>75</Number></Property>
        <Property name="ConcertPitch"><Pitch><Step>D</Step><Accidental>#</Accidental><Octave>6</Octave></Pitch></Property>
        <Property name="TransposedPitch"><Pitch><Step>E</Step><Accidental>#</Accidental><Octave>6</Octave></Pitch></Property>
      </Properties>
    </Note>
    <Note id="1">
      <Tie origin="false" destination="true"/>
      <Properties>
        <Property name="Midi"><Number>75</Number></Property>
        <Property name="ConcertPitch"><Pitch><Step>D</Step><Accidental>#</Accidental><Octave>6</Octave></Pitch></Property>
        <Property name="TransposedPitch"><Pitch><Step>E</Step><Accidental>#</Accidental><Octave>6</Octave></Pitch></Property>
      </Properties>
    </Note>
  </Notes>
  <Rhythms><Rhythm id="0"><NoteValue>Half</NoteValue></Rhythm></Rhythms>
</GPIF>`);

		const doc = await parser.parseFromBytes(bytes);
		const notes = doc.score.parts[0]!.measures[0]!.notes;
		expect(notes[0]!.pitch).toMatchObject({ step: "E", alter: 1, octave: 5 });
		expect(notes[0]!.ties[0]?.partner?.note).toBe(notes[1]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("round-trips guitar octave-change -1 tablature and matches GP3-8 fixtures", async () => {
		const files = [
			"notes.gp",
			"notes.gpx",
			"notes.gp5",
			"notes.gp4",
			"notes.gp3",
		];
		const parsed = await Promise.all(
			files.map(async (file) => {
				const doc = await parser.parseFromBlob(
					Bun.file(new URL(`./fixtures/guitar-pro/${file}`, import.meta.url)),
					{ unsupported: "omit" },
				);
				const bar = doc.score.parts[0]!.measures[0]!;
				return {
					file,
					diatonic: bar.getTranspose("1")?.diatonic,
					chromatic: bar.getTranspose("1")?.chromatic,
					octaveChange: bar.getTranspose("1")?.octaveChange,
					pitch: {
						step: bar.notes[0]!.pitch?.step,
						alter: bar.notes[0]!.pitch?.alter,
						octave: bar.notes[0]!.pitch?.octave,
					},
					string: bar.notes[0]!.string,
					fret: bar.notes[0]!.fret,
					errors: schemaErrors(doc),
				};
			}),
		);
		expect(parsed).toEqual(
			files.map((file) => ({
				file,
				diatonic: null,
				chromatic: 0,
				octaveChange: -1,
				pitch: { step: "F", alter: 0, octave: 3 },
				string: 6,
				fret: 1,
				errors: [],
			})),
		);

		const original = await parser.parseFromBlob(
			Bun.file(new URL("./fixtures/guitar-pro/notes.gp", import.meta.url)),
		);
		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(original),
		);
		const bar = roundTripped.score.parts[0]!.measures[0]!;
		expect(bar.getTranspose("1")).toMatchObject({
			chromatic: 0,
			octaveChange: -1,
		});
		expect(bar.notes[0]!.pitch).toMatchObject({
			step: "F",
			alter: 0,
			octave: 3,
		});

		const violin = await parser.parseFromBlob(
			Bun.file(
				new URL("./fixtures/guitar-pro/beat-text-lyrics.gp5", import.meta.url),
			),
			{ unsupported: "omit" },
		);
		expect(violin.score.parts[0]!.measures[0]!.getTranspose("1")).toBeNull();
	});
});

async function gpArchive(gpifXml: string): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("VERSION", "7.0");
	zip.file("Content/score.gpif", gpifXml);
	return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
}

async function gpif(bytes: Uint8Array): Promise<MElement> {
	const zip = await JSZip.loadAsync(bytes);
	return new MDOMParser().parseFromString(
		await zip.file("Content/score.gpif")!.async("string"),
	).root;
}

function property(note: MElement, name: string): number {
	const found = note
		.child("Properties")!
		.childrenNamed("Property")
		.find((mElement) => mElement.getAttribute("name") === name)!;
	return Number(
		found.childrenNamed(name)[0]?.text ?? found.child("Number")?.text,
	);
}
