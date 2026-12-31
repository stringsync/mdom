import { beforeEach, describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { GuitarProConfiguration } from "./guitar-pro-configuration";
import { GuitarProParser } from "./guitar-pro-parser";
import { GuitarProSerializer } from "./guitar-pro-serializer";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import type { Measure } from "./measure";
import { schemaErrors } from "./music-xml-schema";

describe("Guitar Pro round trips", () => {
	let parser: GuitarProParser;
	let serializer: GuitarProSerializer;
	let document: MDocument;
	let measure: Measure;

	beforeEach(() => {
		parser = new GuitarProParser();
		serializer = new GuitarProSerializer();
		document = MDocument.empty();
		measure = document.score.addPart({ name: "Piano" }).addMeasure();
		measure.setTime({ beats: 4, beatType: 4 });
		measure.setClef({ sign: "G", line: 2 });
	});

	it("keeps separate voices aligned with rests filling explicit gaps", async () => {
		measure
			.getOrCreateVoice("high")
			.addNote({ step: "C", octave: 5, type: "half", onset: 2 });
		measure
			.getOrCreateVoice("low")
			.addNote({ step: "C", octave: 3, type: "whole" });
		const result = await parser.parseFromBytes(
			await serializer.serializeToBytes(document),
		);

		expect(
			result.score.parts[0]!.measures[0]!.notes.map((note) => [
				note.voice,
				note.measureBeat,
				note.beats,
				note.isRest,
			]),
		).toEqual([
			["1", 0, 2, true],
			["1", 2, 2, false],
			["2", 0, 4, false],
		]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps treble and bass staves in one part", async () => {
		measure.setStaveCount(2);
		measure.setClef({ sign: "F", line: 4, staff: "2" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 5, type: "whole" });
		measure
			.getOrCreateVoice("2", { staff: "2" })
			.addNote({ step: "C", octave: 3, type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const restored = result.score.parts[0]!.measures[0]!;

		expect(result.score.parts).toHaveLength(1);
		expect(restored.staveCount).toBe(2);
		expect(restored.getClef("2")).toMatchObject({ sign: "F", line: 4 });
		expect(
			restored.notes.map((note) => [
				note.staff,
				note.pitch?.octave,
				note.measureBeat,
			]),
		).toEqual([
			["1", 5, 0],
			["2", 3, 0],
		]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("splits a part of more than two staves into tracks of up to two", async () => {
		measure.setStaveCount(3);
		measure.setClef({ sign: "F", line: 4, staff: "3" });
		measure
			.getOrCreateVoice("1", { staff: "1" })
			.addNote({ step: "C", octave: 5, type: "whole" });
		measure
			.getOrCreateVoice("2", { staff: "2" })
			.addNote({ step: "C", octave: 4, type: "whole" });
		measure
			.getOrCreateVoice("3", { staff: "3" })
			.addNote({ step: "C", octave: 2, type: "whole" });
		const result = await parser.parseFromBytes(
			await serializer.serializeToBytes(document),
		);

		expect(
			result.score.parts.map((part) => [
				part.label,
				part.measures[0]!.staveCount,
				part.measures[0]!.notes.map((note) => [note.staff, note.pitch?.octave]),
			]),
		).toEqual([
			[
				"Piano",
				2,
				[
					["1", 5],
					["2", 4],
				],
			],
			["Piano", 1, [["1", 2]]],
		]);
		expect(result.score.parts[1]!.measures[0]!.getClef("1")).toMatchObject({
			sign: "F",
			line: 4,
		});
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps tied notes connected across measures", async () => {
		const first = measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		const next = document.score.parts[0]!.addMeasure()
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		first.addTie(next);
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const measures = result.score.parts[0]!.measures;

		expect(measures[0]!.notes[0]!.ties[0]!.partner?.note).toBe(
			measures[1]!.notes[0],
		);
		expect(measures[1]!.notes[0]!.ties[0]!.tieType).toBe("stop");
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps grace notes off the measured timeline", async () => {
		const grace = measure
			.getOrCreateVoice("1")
			.addNote({ step: "D", octave: 4, type: "eighth" });
		grace.convertToGrace();
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const notes = result.score.parts[0]!.measures[0]!.notes;

		expect(
			notes.map((note) => [note.isGrace, note.duration, note.measureBeat]),
		).toEqual([
			[true, null, 0],
			[false, 1024, 0],
		]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps tuplet timing through an independent fixture round trip", async () => {
		const source = await parser.parseFromBlob(
			Bun.file(new URL("./fixtures/guitar-pro/tuplets.gp", import.meta.url)),
		);
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(source),
		);

		expect(
			result.score.parts[0]!.measures[0]!.notes.map((note) => [
				note.measureBeat,
				note.beats,
			]),
		).toEqual([
			[0, 2 / 3],
			[2 / 3, 2 / 3],
			[4 / 3, 2 / 3],
			[2, 2],
		]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps whole-measure rests in three-four time", async () => {
		const source =
			new MDOMParser().parseFromString(`<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>3</duration></note></measure></part></score-partwise>`);
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(source),
		);

		expect(result.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			isRest: true,
			beats: 3,
		});
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps a mid-measure gradual tempo change", async () => {
		const voice = measure.getOrCreateVoice("1");
		voice.addNote({ step: "C", octave: 4, type: "half" });
		measure.addDirection({ words: "accel." });
		measure.addDirection({
			metronome: { beatUnit: "quarter", perMinute: 100 },
			tempo: 100,
		});
		voice.addNote({ step: "D", octave: 4, type: "half" });
		const next = document.score.parts[0]!.addMeasure();
		next.addDirection({
			metronome: { beatUnit: "quarter", perMinute: 140 },
			tempo: 140,
		});
		next.getOrCreateVoice("1").addNote({ step: "E", octave: 4, type: "whole" });
		const result = await parser.parseFromBytes(
			await serializer.serializeToBytes(document),
		);
		const [first, second] = result.score.parts[0]!.measures;

		expect(
			first!.directions
				.filter(
					(direction) =>
						direction.sound?.tempo != null || direction.words.length,
				)
				.map((direction) => [
					direction.measureBeat,
					direction.words,
					direction.sound?.tempo ?? null,
				]),
		).toEqual([
			[2, ["accel."], null],
			[2, [], 100],
		]);
		expect(second!.sounds.map((sound) => sound.tempo)).toEqual([140]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("keeps tempo, dynamics and simple articulations", async () => {
		measure.addDirection({
			tempo: 84,
			metronome: { beatUnit: "quarter", perMinute: 84 },
			dynamics: "p",
		});
		const note = measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		note.addArticulation("staccato");
		note.addArticulation("accent");
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const restored = result.score.parts[0]!.measures[0]!;

		expect(restored.sounds.map((sound) => sound.tempo)).toContain(84);
		expect(
			restored.directions.flatMap((direction) =>
				direction.dynamics.flatMap((dynamic) => dynamic.marks),
			),
		).toContain("p");
		expect(restored.notes[0]!.articulations).toEqual(["staccato", "accent"]);
	});

	it("does not retain tracks or notes between conversions", async () => {
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });
		const first = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const second = MDocument.empty();
		second.score
			.addPart({ name: "Solo" })
			.addMeasure()
			.getOrCreateVoice("1")
			.addRest({ type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(second),
		);

		expect(first.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step).toBe("C");
		expect(result.score.parts.map((part) => part.label)).toEqual(["Solo"]);
		expect(
			result.score.parts[0]!.measures[0]!.notes.map((note) => note.isRest),
		).toEqual([true]);
	});

	it("carries dynamics across notes and barlines", async () => {
		measure.addDirection({ dynamics: "p" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "half" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "D", octave: 4, type: "half" });
		document.score.parts[0]!.addMeasure()
			.getOrCreateVoice("1")
			.addNote({ step: "E", octave: 4, type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);

		expect(
			result.score.parts[0]!.measures.flatMap((bar) =>
				bar.directions.flatMap((direction) =>
					direction.dynamics.flatMap((mark) => mark.marks),
				),
			),
		).toEqual(["p", "p", "p"]);
	});

	it("keeps text at its original beat without repeating it later", async () => {
		measure.addDirection({ words: "With feeling" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "half" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "D", octave: 4, type: "half" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);

		expect(
			result.score.parts[0]!.measures[0]!.directions.flatMap(
				(direction) => direction.words,
			),
		).toEqual(["With feeling"]);
	});

	it("converts a dotted metronome beat to quarter-note tempo without a sound element", async () => {
		measure.addDirection({
			metronome: { beatUnit: "quarter", dots: 1, perMinute: 80 },
		});
		measure.getOrCreateVoice("1").addRest({ type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);

		expect(
			result.score.parts[0]!.measures[0]!.sounds.map((sound) => sound.tempo),
		).toEqual([120]);
	});

	it("keeps a voice assigned to the same slot when another voice is silent", async () => {
		measure
			.getOrCreateVoice("upper")
			.addNote({ step: "C", octave: 5, type: "whole" });
		measure
			.getOrCreateVoice("lower")
			.addNote({ step: "C", octave: 3, type: "whole" });
		document.score.parts[0]!.addMeasure()
			.getOrCreateVoice("lower")
			.addNote({ step: "D", octave: 3, type: "whole" });
		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);

		expect(
			result.score.parts[0]!.measures[1]!.notes.map((note) => [
				note.voice,
				note.isRest,
				note.measureBeat,
			]),
		).toEqual([
			["1", true, 0],
			["2", false, 0],
		]);
	});

	it("compacts more than four score-wide voices per measure while keeping active voices sticky across bars", async () => {
		const part = document.score.parts[0]!;
		const bar1 = measure;
		bar1
			.getOrCreateVoice("v1")
			.addNote({ step: "C", octave: 5, type: "whole" });
		const slurStart = bar1
			.getOrCreateVoice("v2")
			.addNote({ step: "G", octave: 4, type: "whole" });
		bar1
			.getOrCreateVoice("v3")
			.addNote({ step: "E", octave: 4, type: "whole" });
		bar1
			.getOrCreateVoice("v4")
			.addNote({ step: "C", octave: 4, type: "whole" });

		const bar2 = part.addMeasure();
		const slurEnd = bar2
			.getOrCreateVoice("v2")
			.addNote({ step: "A", octave: 4, type: "whole" });
		bar2
			.getOrCreateVoice("v5")
			.addNote({ step: "D", octave: 4, type: "whole" });
		bar2
			.getOrCreateVoice("v6")
			.addNote({ step: "B", octave: 3, type: "whole" });
		slurStart.addSlur(slurEnd);

		const bar3 = part.addMeasure();
		bar3
			.getOrCreateVoice("v1")
			.addNote({ step: "D", octave: 5, type: "whole" });
		bar3
			.getOrCreateVoice("v2")
			.addNote({ step: "B", octave: 4, type: "whole" });

		const result = await parser.parseFromBlob(
			await serializer.serializeToBlob(document),
		);
		const [out1, out2, out3] = result.score.parts[0]!.measures;

		expect(
			out1!.notes.map((note) => [
				note.voice,
				note.pitch?.step,
				note.pitch?.octave,
			]),
		).toEqual([
			["1", "C", 5],
			["2", "G", 4],
			["3", "E", 4],
			["4", "C", 4],
		]);
		expect(
			out2!.notes.map((note) => [
				note.voice,
				note.isRest,
				note.pitch?.step ?? null,
			]),
		).toEqual([
			["1", true, null],
			["2", false, "A"],
			["3", false, "D"],
			["4", false, "B"],
		]);
		expect(
			out3!.notes.map((note) => [
				note.voice,
				note.pitch?.step,
				note.pitch?.octave,
			]),
		).toEqual([
			["1", "D", 5],
			["2", "B", 4],
		]);

		const outSlurStart = out1!.notes.find((note) => note.voice === "2")!;
		const outSlurEnd = out2!.notes.find((note) => note.voice === "2")!;
		expect(outSlurStart.slurs.map((slur) => slur.getAttribute("type"))).toEqual(
			["start"],
		);
		expect(outSlurEnd.slurs.map((slur) => slur.getAttribute("type"))).toEqual([
			"stop",
		]);
	});

	it("matches PartConfiguration and LayoutConfiguration track counts when a 3-staff part splits", async () => {
		measure.setStaveCount(3);
		measure.setClef({ sign: "F", line: 4, staff: "3" });
		measure
			.getOrCreateVoice("1", { staff: "1" })
			.addNote({ step: "C", octave: 5, type: "whole" });
		measure
			.getOrCreateVoice("2", { staff: "2" })
			.addNote({ step: "C", octave: 4, type: "whole" });
		measure
			.getOrCreateVoice("3", { staff: "3" })
			.addNote({ step: "C", octave: 2, type: "whole" });
		const bytes = await serializer.serializeToBytes(document);
		const zip = await JSZip.loadAsync(bytes);
		const partConfig = new Uint8Array(
			await zip.file("Content/PartConfiguration")!.async("uint8array"),
		);
		const layoutConfig = new Uint8Array(
			await zip.file("Content/LayoutConfiguration")!.async("uint8array"),
		);
		const tablature = new GuitarProConfiguration().readTablature(partConfig);

		expect(tablature).toEqual([false, false]);
		expect(layoutConfig.length).toBe(6 + 2 * 2);

		const result = await parser.parseFromBytes(bytes);
		expect(result.score.parts[0]!.measures[0]!.getStaffTunings("1")).toEqual(
			[],
		);
		expect(result.score.parts[1]!.measures[0]!.getStaffTunings("1")).toEqual(
			[],
		);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("checks every staff in each split track for tablature flags in PartConfiguration", async () => {
		const source = new MDOMParser().parseFromString(`<score-partwise>
			<part-list><score-part id="P1"><part-name>Organ+Tab</part-name></score-part></part-list>
			<part id="P1"><measure number="1">
				<attributes>
					<divisions>1</divisions>
					<time><beats>4</beats><beat-type>4</beat-type></time>
					<staves>3</staves>
					<clef number="1"><sign>G</sign><line>2</line></clef>
					<clef number="2"><sign>F</sign><line>4</line></clef>
					<clef number="3"><sign>TAB</sign><line>5</line></clef>
					<staff-details number="3">
						<staff-lines>2</staff-lines>
						<staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
						<staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>
					</staff-details>
				</attributes>
				<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
				<backup><duration>4</duration></backup>
				<note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
				<backup><duration>4</duration></backup>
				<note><pitch><step>E</step><octave>2</octave></pitch><duration>4</duration><voice>3</voice><type>whole</type><staff>3</staff><notations><technical><string>2</string><fret>0</fret></technical></notations></note>
			</measure></part>
		</score-partwise>`);
		const bytes = await serializer.serializeToBytes(source);
		const zip = await JSZip.loadAsync(bytes);
		const partConfig = new Uint8Array(
			await zip.file("Content/PartConfiguration")!.async("uint8array"),
		);

		expect(new GuitarProConfiguration().readTablature(partConfig)).toEqual([
			false,
			true,
		]);
		const result = await parser.parseFromBytes(bytes);
		expect(result.score.parts[0]!.measures[0]!.getStaffTunings("1")).toEqual(
			[],
		);
		expect(
			result.score.parts[1]!.measures[0]!.getStaffTunings("1").map(
				(tuning) => tuning.midi,
			),
		).toEqual([40, 45]);
		expect(schemaErrors(result)).toEqual([]);
	});

	it("preserves per-track volume and pan across multi-track round trips", async () => {
		const piano = document.score.parts[0]!;
		piano.addInstrument({ id: "P1-I1", name: "Piano" });
		piano.setMidiInstrument("P1-I1", {
			channel: 1,
			program: 1,
			volume: 60,
			pan: -90,
		});
		const bass = document.score.addPart({ name: "Bass" });
		bass.addInstrument({ id: "P2-I1", name: "Bass" });
		bass.setMidiInstrument("P2-I1", {
			channel: 2,
			program: 34,
			volume: 100,
			pan: 90,
		});
		const bassMeasure = bass.addMeasure();
		bassMeasure.setTime({ beats: 4, beatType: 4 });
		bassMeasure.setClef({ sign: "F", line: 4 });
		bassMeasure
			.getOrCreateVoice("1")
			.addNote({ step: "E", octave: 2, type: "whole" });
		measure
			.getOrCreateVoice("1")
			.addNote({ step: "C", octave: 4, type: "whole" });

		const result = await parser.parseFromBytes(
			await serializer.serializeToBytes(document),
		);

		expect(result.score.parts[0]!.midiInstruments[0]).toMatchObject({
			volume: 60,
			pan: -90,
		});
		expect(result.score.parts[1]!.midiInstruments[0]).toMatchObject({
			volume: 100,
			pan: 90,
		});
		expect(schemaErrors(result)).toEqual([]);
	});
});
