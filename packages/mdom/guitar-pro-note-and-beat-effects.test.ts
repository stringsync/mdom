import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { Direction } from "./direction";
import { GuitarProConfiguration } from "./guitar-pro-configuration";
import { GuitarProParser } from "./guitar-pro-parser";
import { GuitarProSerializer } from "./guitar-pro-serializer";
import { collectUnsupported } from "./guitar-pro-test-events";
import { MDocument } from "./m-document";
import { MElement } from "./m-element";
import { schemaErrors } from "./music-xml-schema";
import type { Note } from "./note";
import { Ornament, type OrnamentType } from "./ornament";
import { Pedal, type PedalType } from "./pedal";
import { Technical } from "./technical";

const parser = new GuitarProParser();
const serializer = new GuitarProSerializer();
const fixture = (name: string) =>
	Bun.file(new URL(`./fixtures/guitar-pro/${name}`, import.meta.url));

describe("Guitar Pro note and beat effects", () => {
	it("imports and round-trips tenuto from GPIF Accent bit 16", async () => {
		const bytes = await gpBytes(
			minimalGpif({ noteBody: "<Accent>17</Accent>" }),
		);
		const doc = await parser.parseFromBytes(bytes);
		const note = doc.score.parts[0]!.measures[0]!.notes[0]!;
		expect(note.articulations).toEqual(["staccato", "tenuto"]);
		expect(schemaErrors(doc)).toEqual([]);

		const reimported = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(
			reimported.score.parts[0]!.measures[0]!.notes[0]!.articulations,
		).toEqual(["staccato", "tenuto"]);
	});

	it("imports and round-trips baroque ornaments (turn, inverted-turn, mordent, inverted-mordent)", async () => {
		const gpNames = ["Turn", "InvertedTurn", "UpperMordent", "LowerMordent"];
		const results = await Promise.all(
			gpNames.map(async (gpName) => {
				const doc = await parser.parseFromBytes(
					await gpBytes(
						minimalGpif({ noteBody: `<Ornament>${gpName}</Ornament>` }),
					),
				);
				const roundTripped = await parser.parseFromBytes(
					await serializer.serializeToBytes(doc),
				);
				return {
					imported: doc.score.parts[0]!.measures[0]!.notes[0]!.ornaments.map(
						(ornament) => ornament.ornamentType,
					),
					roundTripped:
						roundTripped.score.parts[0]!.measures[0]!.notes[0]!.ornaments.map(
							(ornament) => ornament.ornamentType,
						),
					errors: schemaErrors(doc),
				};
			}),
		);
		expect(results).toEqual([
			{ imported: ["turn"], roundTripped: ["turn"], errors: [] },
			{
				imported: ["inverted-turn"],
				roundTripped: ["inverted-turn"],
				errors: [],
			},
			{
				imported: ["inverted-mordent"],
				roundTripped: ["inverted-mordent"],
				errors: [],
			},
			{ imported: ["mordent"], roundTripped: ["mordent"], errors: [] },
		]);
	});

	it("imports trills from GPIF and GP5 fixtures and round-trips trill-mark", async () => {
		const gp7 = await parser.parseFromBlob(fixture("effects.gp"), {
			unsupported: "omit",
		});
		const gp5 = await parser.parseFromBlob(fixture("effects.gp5"), {
			unsupported: "omit",
		});
		const trillCount = (doc: MDocument) =>
			doc.score.parts[0]!.measures.flatMap((measure) =>
				measure.notes.flatMap((note) =>
					note.ornaments.filter(
						(ornament) => ornament.ornamentType === "trill-mark",
					),
				),
			).length;
		expect(trillCount(gp7)).toBeGreaterThan(0);
		expect(trillCount(gp5)).toBe(trillCount(gp7));

		const syntheticTrill = await parser.parseFromBytes(
			await gpBytes(minimalGpif({ noteBody: "<Trill>62</Trill>" })),
		);
		expect(
			syntheticTrill.score.parts[0]!.measures[0]!.notes[0]!.ornaments.map(
				(ornament) => ornament.ornamentType,
			),
		).toEqual(["trill-mark"]);
		expect(schemaErrors(syntheticTrill)).toEqual([]);

		const doc = MDocument.empty();
		const measure = doc.score.addPart({ name: "Guitar" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const note = measure
			.getOrCreateVoice("1")
			.addNote({ step: "E", octave: 4, type: "whole" });
		addOrnament(note, "trill-mark");

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(
			roundTripped.score.parts[0]!.measures[0]!.notes[0]!.ornaments.map(
				(ornament) => ornament.ornamentType,
			),
		).toEqual(["trill-mark"]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("imports and round-trips beat golpe as technical golpe", async () => {
		const importedHands = await Promise.all(
			["Finger", "Thumb"].map(async (hand) => {
				const doc = await parser.parseFromBytes(
					await gpBytes(minimalGpif({ beatBody: `<Golpe>${hand}</Golpe>` })),
				);
				const roundTripped = await parser.parseFromBytes(
					await serializer.serializeToBytes(doc),
				);
				return {
					imported: doc.score.parts[0]!.measures[0]!.notes[0]!.technicals.map(
						(technical) => technical.technicalType,
					),
					roundTripped:
						roundTripped.score.parts[0]!.measures[0]!.notes[0]!.technicals.map(
							(technical) => technical.technicalType,
						),
					errors: schemaErrors(doc),
				};
			}),
		);
		expect(importedHands).toEqual([
			{ imported: ["golpe"], roundTripped: ["golpe"], errors: [] },
			{ imported: ["golpe"], roundTripped: ["golpe"], errors: [] },
		]);

		const doc = MDocument.empty();
		const measure = doc.score.addPart({ name: "Guitar" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		const note = measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		addGolpe(note);

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(
			roundTripped.score.parts[0]!.measures[0]!.notes[0]!.technicals.map(
				(technical) => technical.technicalType,
			),
		).toContain("golpe");
	});

	it("imports and round-trips sustain pedal start, change, and stop automations", async () => {
		const automations = `
			<Automation><Type>SustainPedal</Type><Linear>false</Linear><Bar>0</Bar><Position>0</Position><Visible>true</Visible><Value>0 1</Value></Automation>
			<Automation><Type>SustainPedal</Type><Linear>false</Linear><Bar>0</Bar><Position>0.5</Position><Visible>true</Visible><Value>0 3</Value></Automation>
			<Automation><Type>SustainPedal</Type><Linear>false</Linear><Bar>0</Bar><Position>0.5</Position><Visible>true</Visible><Value>0 1</Value></Automation>
			<Automation><Type>SustainPedal</Type><Linear>false</Linear><Bar>1</Bar><Position>0.5</Position><Visible>true</Visible><Value>0 3</Value></Automation>
		`;
		const doc = await parser.parseFromBytes(
			await gpBytes(
				minimalGpif({ barCount: 2, trackAutomations: automations }),
			),
		);
		const readPedals = (target: MDocument) =>
			target.score.parts[0]!.measures.flatMap((measure) =>
				measure.directions.flatMap((direction) =>
					direction.pedals.map((pedal) => [
						measure.index,
						pedal.measureBeat,
						pedal.pedalType,
					]),
				),
			);
		expect(readPedals(doc)).toEqual([
			[0, 0, "start"],
			[0, 2, "change"],
			[1, 2, "stop"],
		]);
		expect(schemaErrors(doc)).toEqual([]);

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(readPedals(roundTripped)).toEqual([
			[0, 0, "start"],
			[0, 2, "change"],
			[1, 2, "stop"],
		]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("rejects sostenuto pedal on Guitar Pro export unless omitted", async () => {
		const doc = MDocument.empty();
		const measure = doc.score.addPart({ name: "Piano" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
		measure.append(buildPedal("sostenuto"));
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });

		await expect(serializer.serializeToBytes(doc)).rejects.toThrow("sostenuto");
		const omitted: string[] = [];
		await serializer.serializeToBytes(doc, {
			unsupported: "omit",
			events: collectUnsupported(omitted),
		});
		expect(omitted).toContain("sostenuto pedal");
	});

	it("imports and round-trips multi-bar rests via PartConfiguration", async () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ name: "Guitar" });
		const m1 = part.addMeasure();
		m1.setTime({ beats: 4, beatType: 4 });
		m1.setClef({ sign: "G", line: 2 });
		m1.getOrCreateVoice("1").addNote({ step: "C", octave: 4, type: "whole" });
		const m2 = part.addMeasure();
		m2.addMeasureStyle({ kind: "multiple-rest", count: 3 });
		m2.getOrCreateVoice("1").addRest({ type: "whole" });
		const m3 = part.addMeasure();
		m3.getOrCreateVoice("1").addRest({ type: "whole" });
		const m4 = part.addMeasure();
		m4.getOrCreateVoice("1").addRest({ type: "whole" });
		const m5 = part.addMeasure();
		m5.getOrCreateVoice("1").addNote({ step: "D", octave: 4, type: "whole" });

		const bytes = await serializer.serializeToBytes(doc);
		const zip = await JSZip.loadAsync(bytes);
		const config = new GuitarProConfiguration().read(
			await zip.file("Content/PartConfiguration")!.async("uint8array"),
		);
		expect(config.multiTrackMultiBarRest).toBe(true);
		expect(config.perTrackMultiBarRest).toEqual([true]);

		const roundTripped = await parser.parseFromBytes(bytes);
		expect(
			roundTripped.score.parts[0]!.measures.map((measure) =>
				measure.getMultiRestCount(),
			),
		).toEqual([null, 3, null, null, null]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("splits multi-bar rests at time signature and double-barline boundaries", async () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ name: "Guitar" });
		const m1 = part.addMeasure();
		m1.setTime({ beats: 4, beatType: 4 });
		m1.setClef({ sign: "G", line: 2 });
		m1.addMeasureStyle({ kind: "multiple-rest", count: 2 });
		m1.getOrCreateVoice("1").addRest({ type: "whole" });
		const m2 = part.addMeasure();
		m2.getOrCreateVoice("1").addRest({ type: "whole" });
		m2.addBarline({ location: "right", barStyle: "light-light" });
		const m3 = part.addMeasure();
		m3.setTime({ beats: 3, beatType: 4 });
		m3.getOrCreateVoice("1").addRest({ type: "half", dots: 1 });
		const m4 = part.addMeasure();
		m4.getOrCreateVoice("1").addRest({ type: "half", dots: 1 });

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(
			roundTripped.score.parts[0]!.measures.map((measure) =>
				measure.getMultiRestCount(),
			),
		).toEqual([2, null, 2, null]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("keeps per-track multi-bar rests independent across multi-track parts", async () => {
		const doc = MDocument.empty();
		const guitar = doc.score.addPart({ name: "Guitar" });
		const bass = doc.score.addPart({ name: "Bass" });
		for (let i = 0; i < 3; i++) {
			const gm = guitar.addMeasure();
			const bm = bass.addMeasure();
			if (i === 0) {
				gm.setTime({ beats: 4, beatType: 4 });
				gm.setClef({ sign: "G", line: 2 });
				bm.setTime({ beats: 4, beatType: 4 });
				bm.setClef({ sign: "F", line: 4 });
				gm.addMeasureStyle({ kind: "multiple-rest", count: 3 });
			}
			gm.getOrCreateVoice("1").addRest({ type: "whole" });
			bm.getOrCreateVoice("1").addNote({
				step: "E",
				octave: 2,
				type: "whole",
			});
		}

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		expect(
			roundTripped.score.parts[0]!.measures.map((measure) =>
				measure.getMultiRestCount(),
			),
		).toEqual([3, null, null]);
		expect(
			roundTripped.score.parts[1]!.measures.map((measure) =>
				measure.getMultiRestCount(),
			),
		).toEqual([null, null, null]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("places sustain pedal stop at end of measure and on grand-staff bottom staff", async () => {
		const doc = MDocument.empty();
		const part = doc.score.addPart({ name: "Piano" });
		const m1 = part.addMeasure();
		m1.setStaveCount(2);
		m1.setTime({ beats: 4, beatType: 4 });
		m1.setClef({ sign: "G", line: 2, staff: "1" });
		m1.setClef({ sign: "F", line: 4, staff: "2" });
		m1.append(buildPedal("start", "2"));
		m1.getOrCreateVoice("1", { staff: "1" }).addNote({
			step: "C",
			octave: 5,
			type: "whole",
		});
		const v2 = m1.getOrCreateVoice("5", { staff: "2" });
		v2.addNote({ step: "C", octave: 3, type: "half" });
		v2.addNote({ step: "G", octave: 2, type: "half" });
		m1.append(buildPedal("stop", "2"));

		const roundTripped = await parser.parseFromBytes(
			await serializer.serializeToBytes(doc),
		);
		const pedals = roundTripped.score.parts[0]!.measures[0]!.directions.flatMap(
			(direction) =>
				direction.pedals.map((pedal) => [
					direction.staff,
					pedal.measureBeat,
					pedal.pedalType,
				]),
		);
		expect(pedals).toEqual([
			["2", 0, "start"],
			["2", 4, "stop"],
		]);
		expect(schemaErrors(roundTripped)).toEqual([]);
	});

	it("rejects excluded markings (wah, ShowStringNumber, rasgueado, dead-slapped) unless omitted", async () => {
		const specs: MinimalGpifOptions[] = [
			{ beatBody: "<Wah>Open</Wah>" },
			{
				noteProps: '<Property name="ShowStringNumber"><Enable/></Property>',
			},
			{ beatBody: "<DeadSlapped/>" },
			{
				beatProps:
					'<Property name="Rasgueado"><Rasgueado>ii_1</Rasgueado></Property>',
			},
		];
		const outcomes = await Promise.all(
			specs.map(async (spec) => {
				const bytes = await gpBytes(minimalGpif(spec));
				let rejected = false;
				try {
					await parser.parseFromBytes(bytes);
				} catch (error) {
					rejected =
						error instanceof Error &&
						error.message.includes("does not support");
				}
				const lost: string[] = [];
				const doc = await parser.parseFromBytes(bytes, {
					unsupported: "omit",
					events: collectUnsupported(lost),
				});
				return {
					rejected,
					omittedCount: lost.length,
					errors: schemaErrors(doc),
				};
			}),
		);
		expect(outcomes).toEqual([
			{ rejected: true, omittedCount: 1, errors: [] },
			{ rejected: true, omittedCount: 1, errors: [] },
			{ rejected: true, omittedCount: 1, errors: [] },
			{ rejected: true, omittedCount: 1, errors: [] },
		]);
	});
});

async function gpBytes(
	gpif: string,
	partConfiguration?: Uint8Array,
): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("VERSION", "7.0");
	zip.file("Content/score.gpif", gpif);
	if (partConfiguration) {
		zip.file("Content/PartConfiguration", partConfiguration);
	}
	return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
}

function minimalGpif(opts: MinimalGpifOptions): string {
	const barCount = opts.barCount ?? 1;
	const emptyBars = new Set(opts.emptyBars ?? []);
	const masterBars: string[] = [];
	const bars: string[] = [];
	const voices: string[] = [];
	const beats: string[] = [];
	const notes: string[] = [];
	for (let i = 0; i < barCount; i++) {
		masterBars.push(
			`<MasterBar><Key><AccidentalCount>0</AccidentalCount><Mode>Major</Mode></Key><Time>4/4</Time><Bars>${i}</Bars></MasterBar>`,
		);
		if (emptyBars.has(i)) {
			bars.push(`<Bar id="${i}"><Clef>G2</Clef><Voices>-1</Voices></Bar>`);
		} else {
			const voiceId = voices.length;
			const beatId = beats.length;
			const noteId = notes.length;
			bars.push(
				`<Bar id="${i}"><Clef>G2</Clef><Voices>${voiceId}</Voices></Bar>`,
			);
			voices.push(`<Voice id="${voiceId}"><Beats>${beatId}</Beats></Voice>`);
			beats.push(
				`<Beat id="${beatId}"><Rhythm ref="0"/><Dynamic>F</Dynamic>${opts.beatBody ?? ""}${
					opts.beatProps ? `<Properties>${opts.beatProps}</Properties>` : ""
				}<Notes>${noteId}</Notes></Beat>`,
			);
			notes.push(
				`<Note id="${noteId}">${opts.noteBody ?? ""}<Properties><Property name="ConcertPitch"><Pitch><Step>C</Step><Accidental></Accidental><Octave>5</Octave></Pitch></Property><Property name="Midi"><Number>60</Number></Property>${opts.noteProps ?? ""}</Properties></Note>`,
			);
		}
	}
	return `<GPIF>
		<Score><Title>Test</Title></Score>
		<MasterTrack><Tracks>0</Tracks></MasterTrack>
		<Tracks>
			<Track id="0">
				<Name>Guitar</Name>
				<GeneralMidi table="GM"><Program>24</Program><PrimaryChannel>0</PrimaryChannel></GeneralMidi>
				<Staves><Staff><Properties></Properties></Staff></Staves>
				${opts.trackAutomations ? `<Automations>${opts.trackAutomations}</Automations>` : ""}
			</Track>
		</Tracks>
		<MasterBars>${masterBars.join("")}</MasterBars>
		<Bars>${bars.join("")}</Bars>
		<Voices>${voices.join("")}</Voices>
		<Beats>${beats.join("")}</Beats>
		<Notes>${notes.join("")}</Notes>
		<Rhythms><Rhythm id="0"><NoteValue>Whole</NoteValue></Rhythm></Rhythms>
	</GPIF>`;
}

interface MinimalGpifOptions {
	noteBody?: string;
	noteProps?: string;
	beatBody?: string;
	beatProps?: string;
	trackAutomations?: string;
	barCount?: number;
	emptyBars?: number[];
}

function addOrnament(note: Note, type: OrnamentType): void {
	let notations = note.childrenNamed("notations")[0];
	if (!notations) {
		notations = new MElement("notations");
		note.append(notations);
	}
	let ornaments = notations.childrenNamed("ornaments")[0];
	if (!ornaments) {
		ornaments = new MElement("ornaments");
		notations.append(ornaments);
	}
	ornaments.append(new Ornament(type));
}

function addGolpe(note: Note): void {
	let notations = note.childrenNamed("notations")[0];
	if (!notations) {
		notations = new MElement("notations");
		note.append(notations);
	}
	let technical = notations.childrenNamed("technical")[0];
	if (!technical) {
		technical = new MElement("technical");
		notations.append(technical);
	}
	technical.append(new Technical("golpe"));
}

function buildPedal(type: PedalType, staff = "1"): Direction {
	const direction = new Direction();
	direction.setAttribute("placement", "below");
	const directionType = new MElement("direction-type");
	const pedal = new Pedal();
	pedal.setAttribute("type", type);
	directionType.append(pedal);
	direction.append(directionType);
	const staffEl = new MElement("staff");
	staffEl.setText(staff);
	direction.append(staffEl);
	return direction;
}
