import { beforeEach, describe, expect, it } from "bun:test";
import { Dispatcher } from "core/events";
import { schemaErrors } from "../../music-xml-schema";
import type { ChordProEvents } from "./chord-pro-options";
import { ChordProParser } from "./chord-pro-parser";

describe("ChordProParser", () => {
	let parser: ChordProParser;

	beforeEach(() => {
		parser = new ChordProParser();
	});

	it("maps metadata directives including title, subtitle, creators, key, time, tempo, and capo", () => {
		const doc = parser.parseFromString(`
# Leading comment line ignored
{title: Swing Low, Sweet Chariot}
{subtitle: Traditional Spiritual}
{composer: Wallace Willis}
{artist: Fisk Jubilee Singers}
{lyricist: Traditional}
{arranger: Studio Band}
{copyright: Public Domain}
{album: Classics}
{year: 1865}
{meta: mood uplifting}
{key: G}
{time: 3/4}
{tempo: 96}
{capo: 2}
[G]Swing low, [C]sweet chariot
`);
		const measure = doc.score.parts[0]!.measures[0]!;

		expect(doc.score.title).toBe("Swing Low, Sweet Chariot");
		expect(doc.score.credits).toEqual([
			expect.objectContaining({
				page: 1,
				types: ["subtitle"],
				words: [expect.objectContaining({ text: "Traditional Spiritual" })],
			}),
		]);
		expect(doc.score.creators).toEqual([
			{ type: "composer", text: "Wallace Willis" },
			{ type: "artist", text: "Fisk Jubilee Singers" },
			{ type: "lyricist", text: "Traditional" },
			{ type: "arranger", text: "Studio Band" },
		]);
		expect(doc.score.rights).toEqual([{ type: null, text: "Public Domain" }]);
		expect(doc.score.miscellaneous).toEqual([
			{ name: "album", text: "Classics" },
			{ name: "year", text: "1865" },
			{ name: "mood", text: "uplifting" },
		]);
		expect(measure.getKey()).toMatchObject({ fifths: 1, mode: "major" });
		expect(measure.getTime()).toMatchObject({ beats: "3", beatType: "4" });
		expect(measure.getStaffDetails()?.capo).toBe(2);
		expect(measure.directions[0]!.metronome).toEqual({
			beatUnit: "quarter",
			dots: 0,
			perMinute: "96",
		});
		expect(measure.directions[0]!.soundTempo).toBe(96);
		expect(measure.getActiveMeasureStyle("slash")).toMatchObject({
			kind: "slash",
			type: "start",
			useStems: false,
		});
		expect(measure.notes).toHaveLength(3);
		expect(
			measure.notes.every((note) => note.notehead?.value === "slash"),
		).toBe(true);
		expect(measure.validate().valid).toBe(true);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("supports short directive aliases, dotted beat tempo units, and mid-song signature changes", () => {
		const doc = parser.parseFromString(`
{t: Waltz to Jig}
{st: Short Aliases}
{key: Dm}
{time: C}
{tempo: 3/8=80}
[Dm]First bar
{key: F#m}
{time: 6/8}
{tempo: 1/4=120}
[F#m]Second bar
`);
		const measures = doc.score.parts[0]!.measures;

		expect(doc.score.title).toBe("Waltz to Jig");
		expect(measures).toHaveLength(2);
		expect(measures[0]!.getKey()).toMatchObject({ fifths: -1, mode: "minor" });
		expect(measures[0]!.getTime()).toMatchObject({
			beats: "4",
			beatType: "4",
			symbol: "common",
		});
		expect(measures[0]!.directions[0]!.metronome).toEqual({
			beatUnit: "quarter",
			dots: 1,
			perMinute: "80",
		});
		expect(measures[0]!.directions[0]!.soundTempo).toBe(120);
		expect(measures[1]!.getKey()).toMatchObject({ fifths: 3, mode: "minor" });
		expect(measures[1]!.getTime()).toMatchObject({ beats: "6", beatType: "8" });
		expect(measures[1]!.notes).toHaveLength(6);
		expect(measures[1]!.notes[0]!.type).toBe("eighth");
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("maps {define} fret diagrams with base-fret, open/muted strings, fingers, barres, and copy", () => {
		const doc = parser.parseFromString(`
{define: G base-fret 1 frets 3 2 0 0 0 3 fingers 2 1 0 0 0 3}
{define: Bb base-fret 6 frets 1 3 3 2 1 1 fingers 1 3 4 2 1 1}
{define: Xmute base-fret 1 frets x 0 2 2 1 0}
{define: Am copy Xmute}
[G]Open [Bb]Barre [Am]Copied
`);
		const measures = doc.score.parts[0]!.measures;
		const gFrame = measures[0]!.harmonies[0]!.frame!;
		const bbFrame = measures[1]!.harmonies[0]!.frame!;
		const amFrame = measures[2]!.harmonies[0]!.frame!;

		expect(gFrame.strings).toBe(6);
		expect(gFrame.frets).toBe(4);
		expect(gFrame.firstFret).toBeNull();
		expect(
			gFrame.frameNotes.map((note) => [note.string, note.fret, note.fingering]),
		).toEqual([
			[6, 3, "2"],
			[5, 2, "1"],
			[4, 0, null],
			[3, 0, null],
			[2, 0, null],
			[1, 3, "3"],
		]);
		expect(bbFrame.firstFret).toBe(6);
		expect(
			bbFrame.frameNotes.map((note) => [
				note.string,
				note.fret,
				note.fingering,
				note.barre,
			]),
		).toEqual([
			[6, 6, "1", "start"],
			[5, 8, "3", null],
			[4, 8, "4", null],
			[3, 7, "2", null],
			[2, 6, "1", null],
			[1, 6, "1", "stop"],
		]);
		// String 6 was muted ("x") so only strings 5..1 appear as frame-notes.
		expect(amFrame.frameNotes.map((note) => [note.string, note.fret])).toEqual([
			[5, 0],
			[4, 2],
			[3, 2],
			[2, 1],
			[1, 0],
		]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("maps section environments, comments, and inline annotations to Rehearsal and Words", () => {
		const doc = parser.parseFromString(`
{start_of_verse: label="Verse 1"}
{comment: Strum gently}
[C]Hello world
{end_of_verse}
{soc: Chorus}
{comment_italic: Louder}
[*Build] [F]Lift it up
{eoc}
{start_of_bridge}
{cb: Solo}
[G]Bridge line
{end_of_bridge}
{chorus}
[C]Final chorus
`);
		const measures = doc.score.parts[0]!.measures;

		expect(
			measures[0]!.directions.flatMap((dir) =>
				dir.rehearsals.map((rehearsal) => [
					rehearsal.text,
					rehearsal.enclosure,
				]),
			),
		).toEqual([["Verse 1", "rectangle"]]);
		expect(measures[0]!.directions.flatMap((dir) => dir.words)).toEqual([
			"Strum gently",
		]);
		expect(
			measures[1]!.directions.flatMap((dir) =>
				dir.rehearsals.map((rehearsal) => rehearsal.text),
			),
		).toEqual(["Chorus"]);
		expect(
			measures[1]!.directions.flatMap((dir) =>
				dir.wordsElements.map((words) => [words.text, words.font.style]),
			),
		).toEqual([
			["Louder", "italic"],
			["Build", null],
		]);
		expect(
			measures[2]!.directions.flatMap((dir) =>
				dir.rehearsals.map((rehearsal) => rehearsal.text),
			),
		).toEqual(["Bridge", "Solo"]);
		expect(
			measures[3]!.directions.flatMap((dir) =>
				dir.rehearsals.map((rehearsal) => rehearsal.text),
			),
		).toEqual(["Chorus"]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("parses diverse chord qualities, altered degrees, slash bass, N.C., and mid-word lyrics", () => {
		const doc = parser.parseFromString(`
[C]Sweet [Am7]chari[F#m7b5/C#]ot [G7sus4]comin' [Bb7b9]home [E5]power [Dadd9]add [N.C.]stop
`);
		const measures = doc.score.parts[0]!.measures;

		expect(
			measures.map((measure) => {
				const harmony = measure.harmonies[0]!;
				return {
					root: harmony.root?.step,
					alter: harmony.root?.alter,
					kind: harmony.kind?.value,
					text: harmony.kind?.text,
					bass: harmony.bass
						? `${harmony.bass.step}:${harmony.bass.alter ?? 0}`
						: null,
					degrees: harmony.degrees.map(
						(degree) => `${degree.type}:${degree.value}:${degree.alter}`,
					),
				};
			}),
		).toEqual([
			{
				root: "C",
				alter: null,
				kind: "major",
				text: null,
				bass: null,
				degrees: [],
			},
			{
				root: "A",
				alter: null,
				kind: "minor-seventh",
				text: null,
				bass: null,
				degrees: [],
			},
			{
				root: "F",
				alter: 1,
				kind: "half-diminished",
				text: null,
				bass: "C:1",
				degrees: [],
			},
			{
				root: "G",
				alter: null,
				kind: "dominant",
				text: "7sus4",
				bass: null,
				degrees: ["add:4:0", "subtract:3:0"],
			},
			{
				root: "B",
				alter: -1,
				kind: "dominant",
				text: "7b9",
				bass: null,
				degrees: ["add:9:-1"],
			},
			{
				root: "E",
				alter: null,
				kind: "power",
				text: null,
				bass: null,
				degrees: [],
			},
			{
				root: "D",
				alter: null,
				kind: "major",
				text: "add9",
				bass: null,
				degrees: ["add:9:0"],
			},
			{
				root: "C",
				alter: null,
				kind: "none",
				text: "N.C.",
				bass: null,
				degrees: [],
			},
		]);
		expect(
			measures.slice(1, 3).map((measure) => {
				const lyric = measure.notes[0]!.lyrics[0]!;
				return [lyric.syllable, lyric.syllabic];
			}),
		).toEqual([
			["chari", "begin"],
			["ot", "end"],
		]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("parses {start_of_grid} chord grids with barlines, repeats, beat slots, and measure repeats", () => {
		const doc = parser.parseFromString(`
{time: 4/4}
{start_of_grid: shape="4x4" label="Intro"}
|: G . . . | C . D . | Em . . . | % :|
|| Am D G | C . . . |. 2x
{end_of_grid}
`);
		const measures = doc.score.parts[0]!.measures;

		expect(measures).toHaveLength(6);
		expect(measures[0]!.directions[0]!.rehearsals[0]!.text).toBe("Intro");
		expect(measures[0]!.barlines[0]).toMatchObject({
			location: "left",
			repeat: "forward",
		});
		expect(
			measures[1]!.harmonies.map((harmony) => [
				harmony.root?.step,
				harmony.measureBeat,
			]),
		).toEqual([
			["C", 0],
			["D", 2],
		]);
		// Fourth measure is a "%" measure repeat that pauses slash style and closes the repeat.
		expect(measures[3]!.getActiveMeasureStyle("measure-repeat")).toMatchObject({
			kind: "measure-repeat",
			type: "start",
			count: 1,
		});
		expect(measures[3]!.barlines.at(-1)).toMatchObject({
			location: "right",
			repeat: "backward",
		});
		// Fifth measure has 3 chords in 4/4 time, landing at exact fractional beats 0, 4/3, 8/3.
		expect(
			measures[4]!.harmonies.map((harmony) => [
				harmony.root?.step,
				harmony.measureBeat,
			]),
		).toEqual([
			["A", 0],
			["D", 4 / 3],
			["G", 8 / 3],
		]);
		expect(measures[4]!.getActiveMeasureStyle("slash")).toMatchObject({
			kind: "slash",
			type: "start",
		});
		expect(measures[5]!.barlines.at(-1)).toMatchObject({
			location: "right",
			barStyle: "light-heavy",
		});
		expect(measures[5]!.directions.flatMap((dir) => dir.words)).toEqual(["2x"]);
		expect(measures.every((measure) => measure.validate().valid)).toBe(true);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("handles compact grid barlines, back-to-back repeats, inline {chord}, pickup lyrics, and layout directives", () => {
		const doc = parser.parseFromString(`
{new_song}
{columns: 2}
{textfont: Helvetica}
{chord: D base-fret 1 frets x x 0 2 3 2}
Oh [G]when the saints
{sog}
|:G . . .:|:C . D .:|
{eog}
`);
		const measures = doc.score.parts[0]!.measures;

		expect(measures).toHaveLength(5);
		expect(measures[0]!.harmonies[0]!.root?.step).toBe("D");
		expect(measures[0]!.harmonies[0]!.frame?.frameNotes).toHaveLength(4);
		expect(measures[1]!.harmonies).toHaveLength(0);
		expect(measures[1]!.notes[0]!.lyrics[0]!.syllable).toBe("Oh");
		expect(measures[2]!.harmonies[0]!.root?.step).toBe("G");
		expect(measures[2]!.notes[0]!.lyrics[0]!.syllable).toBe("when the saints");
		expect(
			measures[3]!.barlines.map((barline) => [
				barline.location,
				barline.repeat,
			]),
		).toEqual([
			["left", "forward"],
			["right", "backward"],
		]);
		expect(
			measures[4]!.barlines.map((barline) => [
				barline.location,
				barline.repeat,
			]),
		).toEqual([
			["left", "forward"],
			["right", "backward"],
		]);
		expect(measures.every((measure) => measure.validate().valid)).toBe(true);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("reports second {new_song} and keyboard {define keys} as unsupported", () => {
		const input = `
{define: C keys 0 4 7}
[C]Song one
{new_song}
[G]Song two
`;
		expect(() => parser.parseFromString(input)).toThrow("keyboard");

		const omitted: string[] = [];
		const events = new Dispatcher<ChordProEvents>();
		events.on("unsupported", (feature) => omitted.push(feature));
		const doc = parser.parseFromString(input, { unsupported: "omit", events });

		expect(omitted).toEqual([
			"keyboard chord diagram in {define}",
			"multiple songs ({new_song})",
		]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("parses barred chord+lyric lines and lyric-only lines into valid slash measures", () => {
		const doc = parser.parseFromString(`
| [G]Swing low | [C]sweet [G]chariot |
Just a spoken lyric line
`);
		const measures = doc.score.parts[0]!.measures;

		expect(measures).toHaveLength(3);
		expect(measures[0]!.harmonies[0]!.root?.step).toBe("G");
		expect(measures[0]!.notes[0]!.lyrics[0]!.syllable).toBe("Swing low");
		expect(
			measures[1]!.harmonies.map((harmony) => [
				harmony.root?.step,
				harmony.measureBeat,
			]),
		).toEqual([
			["C", 0],
			["G", 2],
		]);
		expect(measures[1]!.notes[0]!.lyrics[0]!.syllable).toBe("sweet");
		expect(measures[1]!.notes[2]!.lyrics[0]!.syllable).toBe("chariot");
		expect(measures[2]!.harmonies).toHaveLength(0);
		expect(measures[2]!.notes[0]!.lyrics[0]!.syllable).toBe(
			"Just a spoken lyric line",
		);
		expect(schemaErrors(doc)).toEqual([]);
	});

	it("produces an XSD-valid score from bytes and blobs including UTF-8 BOM and metadata-only files", async () => {
		const bytes = new TextEncoder().encode("\uFEFF{title: Empty Chart}\r\n");
		const fromBytes = parser.parseFromBytes(bytes);
		const fromBlob = await parser.parseFromBlob(new Blob([bytes]));

		expect(fromBytes.score.title).toBe("Empty Chart");
		expect(fromBytes.score.parts[0]!.measures).toHaveLength(1);
		expect(schemaErrors(fromBytes)).toEqual([]);
		expect(fromBlob.score.title).toBe("Empty Chart");
		expect(schemaErrors(fromBlob)).toEqual([]);
	});

	it("rejects unsupported features by default and omits them with events when requested", () => {
		const input = `
{title: Feature Check}
{transpose: 2}
{start_of_tab}
e|---0---3---|
{end_of_tab}
{unknown_directive: foo}
[G]Good [NotAChord]line
`;
		expect(() => parser.parseFromString(input)).toThrow("{transpose}");

		const omitted: string[] = [];
		const events = new Dispatcher<ChordProEvents>();
		events.on("unsupported", (feature) => omitted.push(feature));
		const doc = parser.parseFromString(input, {
			unsupported: "omit",
			events,
		});

		expect(omitted).toEqual([
			"directive {transpose}",
			"environment {start_of_tab}",
			"directive {unknown_directive}",
			'chord symbol "NotAChord"',
		]);
		// Tab body was skipped rather than turned into phantom lyrics.
		expect(
			doc.score.parts[0]!.measures.flatMap((measure) =>
				measure.notes.flatMap((note) =>
					note.lyrics.map((lyric) => lyric.syllable),
				),
			),
		).toEqual(["Good", "line"]);
		expect(schemaErrors(doc)).toEqual([]);
	});

	describe("security hardening", () => {
		it("rejects forbidden {include} and {image} directives and selector variants without I/O", () => {
			expect(() =>
				parser.parseFromString("{include: /etc/passwd}\n[C]hi"),
			).toThrow("{include}");
			expect(() =>
				parser.parseFromString("{include-pdf: secret.cho}\n[C]hi"),
			).toThrow("{include-pdf}");
			expect(() =>
				parser.parseFromString("{image: https://example.com/x.png}\n[C]hi"),
			).toThrow("{image}");
			expect(() =>
				parser.parseFromString("{image-screen src=/etc/hosts}\n[C]hi"),
			).toThrow("{image-screen}");

			const omitted: string[] = [];
			const events = new Dispatcher<ChordProEvents>();
			events.on("unsupported", (feature) => omitted.push(feature));
			const doc = parser.parseFromString(
				"{include: /etc/passwd}\n{image: https://example.com/x.png}\n[C]Safe",
				{ unsupported: "omit", events },
			);
			expect(omitted).toEqual([
				"filesystem/URL directive {include}",
				"filesystem/URL directive {image}",
			]);
			expect(doc.score.parts[0]!.measures[0]!.harmonies[0]!.root?.step).toBe(
				"C",
			);
			expect(schemaErrors(doc)).toEqual([]);
		});

		it("enforces maxBytes across string, bytes, and blob entry points", async () => {
			const payload = `[C]${"a".repeat(200)}`;
			const bytes = new TextEncoder().encode(payload);

			expect(() => parser.parseFromString(payload, { maxBytes: 100 })).toThrow(
				"maximum size",
			);
			expect(() => parser.parseFromBytes(bytes, { maxBytes: 100 })).toThrow(
				"maximum size",
			);
			await expect(
				parser.parseFromBlob(new Blob([bytes]), { maxBytes: 100 }),
			).rejects.toThrow("maximum size");
		});

		it("enforces maxLineLength before parsing lines", () => {
			const longLine = `[C]${"x".repeat(120)}`;
			expect(() =>
				parser.parseFromString(longLine, { maxLineLength: 64 }),
			).toThrow("maximum length");
		});

		it("caps emitted measures and harmonies during parsing", () => {
			const manyBars = Array.from({ length: 12 }, () => "[C]a").join(" ");
			expect(() =>
				parser.parseFromString(manyBars, { maxMeasures: 5 }),
			).toThrow("maximum measure count");

			const manyHarmonies = `| ${Array.from({ length: 10 }, () => "[C]").join(" ")} |`;
			expect(() =>
				parser.parseFromString(manyHarmonies, { maxHarmonies: 4 }),
			).toThrow("maximum harmony count");
		});

		it("rejects invalid UTF-8 bytes, XML control characters, and oversized meter or grid bars", () => {
			expect(() =>
				parser.parseFromBytes(new Uint8Array([0xff, 0xfe, 0x00])),
			).toThrow();
			expect(() => parser.parseFromString("[C]bad\u0000byte")).toThrow(
				"control character",
			);
			expect(() => parser.parseFromString("{time: 9999/4}\n[C]a")).toThrow(
				"{time}",
			);
			const hugeGrid = `{sog}\n| ${Array.from({ length: 70 }, () => ".").join(" ")} |\n{eog}`;
			expect(() => parser.parseFromString(hugeGrid)).toThrow("64 cells");
		});

		it("handles ReDoS-bait repeated bracket and modifier sequences in linear time", () => {
			const evil = `[C${"#9".repeat(400)}]\n${"{".repeat(1000)}\n`;
			const started = performance.now();
			const doc = parser.parseFromString(evil, { unsupported: "omit" });
			const elapsedMs = performance.now() - started;

			expect(elapsedMs).toBeLessThan(200);
			expect(doc.score.parts[0]!.measures.length).toBeGreaterThan(0);
		});
	});
});
