import { beforeEach, describe, expect, it } from "bun:test";
import { Dispatcher } from "core/events";
import { schemaErrors } from "../../music-xml-schema";
import type { AlphaTexEvents } from "./alpha-tex-options";
import { AlphaTexParser } from "./alpha-tex-parser";

describe("AlphaTexParser", () => {
	let parser: AlphaTexParser;

	beforeEach(() => {
		parser = new AlphaTexParser();
	});

	it("parses the freshly authored guitar-techniques fixture schema-valid", async () => {
		const text = await Bun.file(
			new URL(
				"../../fixtures/alphatex/guitar-techniques.atex",
				import.meta.url,
			),
		).text();
		const doc = parser.parseFromString(text);

		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.title).toBe("Cedar Ridge Etude");
		expect(
			doc.score.credits.some(
				(credit) =>
					credit.types.includes("subtitle") &&
					credit.words[0]?.text === "Study in E Minor",
			),
		).toBe(true);
		expect(doc.score.creators).toContainEqual({
			type: "artist",
			text: "Clean Room Author",
		});

		const part = doc.score.parts[0]!;
		expect(part.label).toBe("Lead Guitar");
		expect(part.abbreviation).toBe("Gtr.");
		expect(part.program).toBe(28);
		expect(part.measures.length).toBe(5);

		const bar1 = part.measures[0]!;
		expect(bar1.staveCount).toBe(2);
		expect(bar1.getClef("1")?.sign).toBe("G");
		expect(bar1.getClef("2")?.sign).toBe("TAB");
		expect(bar1.getTime()?.beats).toBe("4");
		expect(bar1.getTime()?.beatType).toBe("4");
		expect(bar1.getKey()?.fifths).toBe(1);
		expect(bar1.getKey()?.mode).toBe("minor");
		expect(bar1.getStaffDetails("2")?.capo).toBe(2);
		expect(bar1.getStaffDetails("2")?.staffLines).toBe(6);
		// MusicXML <staff-tuning> orders strings bottom-to-top (E2 up to E4).
		expect(bar1.getStaffTunings("2").map((tuning) => tuning.midi)).toEqual([
			40, 45, 50, 55, 59, 64,
		]);
		expect(bar1.directions.some((dir) => dir.soundTempo === 116)).toBe(true);
		expect(bar1.directions.some((dir) => dir.words.includes("Let ring"))).toBe(
			true,
		);
		expect(
			bar1.directions.some((dir) =>
				dir.dynamics.some((dyn) => dyn.marks.includes("mf")),
			),
		).toBe(true);
		expect(bar1.harmonies[0]?.root?.step).toBe("E");
		expect(bar1.harmonies[0]?.kind?.value).toBe("minor");

		const tabBar1Notes = bar1.notes.filter((note) => note.staff === "2");
		expect(tabBar1Notes[0]!.isLetRing).toBe(true);
		expect(tabBar1Notes[0]!.string).toBe(6);
		expect(tabBar1Notes[0]!.fret).toBe(0);
		// Open E2 (40) + capo 2 = F#2 (42).
		expect(tabBar1Notes[0]!.pitch).toMatchObject({
			step: "F",
			alter: 1,
			octave: 2,
		});
		expect(tabBar1Notes[1]!.hammerOns.length).toBe(1);
		expect(tabBar1Notes[2]!.pullOffs.length).toBe(1);
		expect(tabBar1Notes[4]!.isPalmMuted).toBe(true);
		expect(tabBar1Notes[6]!.wavyLines.length).toBeGreaterThan(0);

		const scoreBar1Notes = bar1.notes.filter((note) => note.staff === "1");
		expect(scoreBar1Notes[0]!.lyrics[0]?.syllable).toBe("Ce");
		expect(scoreBar1Notes[0]!.lyrics[0]?.syllabic).toBe("begin");
		expect(scoreBar1Notes[1]!.lyrics[0]?.syllable).toBe("dar");
		expect(scoreBar1Notes[1]!.lyrics[0]?.syllabic).toBe("end");

		const tabBar2Notes = part.measures[1]!.notes.filter(
			(note) => note.staff === "2",
		);
		expect(tabBar2Notes[0]!.bend).toMatchObject({
			semitones: 2,
			release: true,
		});
		expect(tabBar2Notes[1]!.slides.length).toBe(1);
		expect(tabBar2Notes[1]!.slurs.length).toBe(1);
		expect(tabBar2Notes[3]!.harmonic).toMatchObject({ kind: "natural" });

		const tabBar3Notes = part.measures[2]!.notes.filter(
			(note) => note.staff === "2",
		);
		expect(tabBar3Notes[0]!.timeModification).toMatchObject({
			actual: 3,
			normal: 2,
		});
		expect(tabBar3Notes[0]!.tuplets[0]?.tupletType).toBe("start");
		expect(tabBar3Notes[2]!.tuplets[0]?.tupletType).toBe("stop");
		expect(tabBar3Notes[3]!.harmonic).toMatchObject({ kind: "artificial" });

		const tabBar4Notes = part.measures[3]!.notes.filter(
			(note) => note.staff === "2",
		);
		expect(tabBar4Notes[0]!.notehead?.value).toBe("x");
		expect(tabBar4Notes[1]!.slides.length).toBe(1);
		expect(tabBar4Notes[2]!.ties.length).toBeGreaterThan(0);
		expect(tabBar4Notes[3]!.fermata).toBe("upright");
		expect(
			part.measures[3]!.barlines.some(
				(barline) => barline.repeat === "backward",
			),
		).toBe(true);
	});

	it("parses the freshly authored pitched-notation grand-staff fixture schema-valid", async () => {
		const text = await Bun.file(
			new URL("../../fixtures/alphatex/pitched-notation.atex", import.meta.url),
		).text();
		const doc = parser.parseFromString(text);

		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.title).toBe("Autumn Waltz");
		expect(doc.score.rights).toContainEqual({
			type: null,
			text: "2026 Clean Room",
		});

		const part = doc.score.parts[0]!;
		expect(part.measures.length).toBe(3);
		const bar1 = part.measures[0]!;
		expect(bar1.staveCount).toBe(2);
		expect(bar1.getClef("1")?.sign).toBe("G");
		expect(bar1.getClef("2")?.sign).toBe("F");
		expect(bar1.getKey()?.fifths).toBe(-3);
		expect(bar1.getTime()?.beats).toBe("3");
		expect(bar1.getTime()?.beatType).toBe("4");

		const staff1Notes = bar1.notes.filter((note) => note.staff === "1");
		expect(staff1Notes[0]!.pitch).toMatchObject({
			step: "E",
			alter: -1,
			octave: 4,
		});
		expect(staff1Notes[2]!.lyrics[0]?.syllable).toBe("leaves fall");

		const bar3 = part.measures[2]!;
		expect(bar3.harmonies[0]?.root).toMatchObject({ step: "E", alter: -1 });
		expect(bar3.harmonies[0]?.bass).toMatchObject({ step: "G" });
		const chordNotes = bar3.notes.filter((note) => note.staff === "1");
		expect(chordNotes.length).toBe(3);
		expect(chordNotes[0]!.dots).toBe(1);
	});

	it("parses the freshly authored multi-track Drop D guitar and bass fixture schema-valid", async () => {
		const bytes = new Uint8Array(
			await Bun.file(
				new URL(
					"../../fixtures/alphatex/drop-d-bass-and-guitar.atex",
					import.meta.url,
				),
			).arrayBuffer(),
		);
		const doc = parser.parseFromBytes(bytes);

		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.parts.length).toBe(2);

		const [guitar, bass] = doc.score.parts;
		expect(guitar!.label).toBe("Rhythm Guitar");
		expect(bass!.label).toBe("Electric Bass");
		// Drop D low string is D2 (MIDI 38).
		expect(guitar!.measures[0]!.getStaffTunings()[0]?.midi).toBe(38);
		expect(
			bass!.measures[0]!.getStaffTunings().map((tuning) => tuning.midi),
		).toEqual([28, 33, 38, 43]);
		// 0.6*4 produces 4 eighth notes + 3-note chord = 7 notes in bar 1.
		expect(guitar!.measures[0]!.notes.length).toBe(7);
		expect(guitar!.measures[1]!.getTime()?.beats).toBe("3");
		expect(guitar!.measures[1]!.notes[2]!.isRest).toBe(true);
	});

	it("supports parseFromBytes with UTF-8 BOM and parseFromBlob", async () => {
		const source = '\uFEFF\\title "BOM Test" . :4 0.6 2.6 3.6 5.6 |';
		const bytes = new TextEncoder().encode(source);
		const fromBytes = parser.parseFromBytes(bytes);
		const fromBlob = await parser.parseFromBlob(new Blob([bytes]));

		expect(schemaErrors(fromBytes)).toEqual([]);
		expect(schemaErrors(fromBlob)).toEqual([]);
		expect(fromBytes.score.title).toBe("BOM Test");
		expect(fromBlob.score.title).toBe("BOM Test");
	});

	it("supports chord fretboard frames, multiple voices, and lyrics with bar offset", () => {
		const source = `
			\\title "Voiced Chords"
			\\ts 4 4
			.
			\\track "Guitar"
			\\chord "Am" 0 1 2 2 0 x
			\\staff { tabs }
			\\lyrics 1 "Sec-ond bar"
			:2 (0.1 1.2 2.3 2.4 0.5){ch "Am"} r |
			:4 0.1 1.2 2.3 r |
			\\voice
			:1 0.5 |
			:1 0.6 |
		`;
		const doc = parser.parseFromString(source);

		expect(schemaErrors(doc)).toEqual([]);
		const part = doc.score.parts[0]!;
		const bar1 = part.measures[0]!;
		expect(bar1.harmonies[0]?.frame?.strings).toBe(6);
		expect(bar1.harmonies[0]?.frame?.frameNotes.length).toBe(5);
		expect(bar1.voices.length).toBe(2);

		const bar2Voice1 = part.measures[1]!.notes.filter(
			(note) => note.voice === "1",
		);
		expect(bar2Voice1[0]!.lyrics[0]?.syllable).toBe("Sec");
		expect(bar2Voice1[1]!.lyrics[0]?.syllable).toBe("ond");
		expect(bar2Voice1[2]!.lyrics[0]?.syllable).toBe("bar");
	});

	it("rejects unsupported directives and effects by default", () => {
		expect(() =>
			parser.parseFromString('\\unknownDirective "x" . 0.6 2.6 |'),
		).toThrow('Unsupported alphaTex directive "\\unknownDirective"');

		expect(() => parser.parseFromString("0.6{unknownFx} 2.6 |")).toThrow(
			'Unsupported alphaTex effect "unknownFx"',
		);
	});

	it("omits unsupported directives and effects and dispatches events when unsupported is omit", () => {
		const events = new Dispatcher<AlphaTexEvents>();
		const dropped: string[] = [];
		events.on("unsupported", (detail) => dropped.push(detail));

		const doc = parser.parseFromString(
			'\\customMeta "ignored" . :4 0.6{weirdFx (1 2) dy f} 2.6{otherFx} |',
			{ unsupported: "omit", events },
		);

		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.parts[0]!.measures[0]!.notes.length).toBe(2);
		expect(dropped.length).toBe(3);
		expect(dropped[0]).toContain("\\customMeta");
		expect(dropped[1]).toContain("weirdFx");
		expect(dropped[2]).toContain("otherFx");
	});

	it("handles comments, tuplets with explicit ratios, pre-bends, and slide articulations", () => {
		const source = `
			/* block comment
			   spanning two lines */
			\\title "Articulations" // line comment
			.
			:8 3.3{tu (5 4) sib} 5.3{tu 5 4 sia} 7.3{tu 5 4 sou} 8.3{tu 5 4 sod} 10.3{tu 5 4 b (4 4)} |
			:4 5.2{g t st ac hac ten tp 16} 7.2{ph} 9.2{th} r{fermata long} |
		`;
		const doc = parser.parseFromString(source);

		expect(schemaErrors(doc)).toEqual([]);
		const bar1Notes = doc.score.parts[0]!.measures[0]!.notes;
		expect(bar1Notes[0]!.articulations).toContain("scoop");
		expect(bar1Notes[1]!.articulations).toContain("plop");
		expect(bar1Notes[2]!.articulations).toContain("doit");
		expect(bar1Notes[3]!.articulations).toContain("falloff");
		expect(bar1Notes[4]!.bend).toMatchObject({ semitones: 2, preBend: true });
		expect(bar1Notes[0]!.timeModification).toMatchObject({
			actual: 5,
			normal: 4,
		});

		const bar2Notes = doc.score.parts[0]!.measures[1]!.notes;
		expect(bar2Notes[0]!.notehead?.parentheses).toBe(true);
		expect(bar2Notes[0]!.tap).not.toBeNull();
		expect(bar2Notes[0]!.ornaments.some((orn) => orn.tag === "tremolo")).toBe(
			true,
		);
		expect(bar2Notes[1]!.harmonic).toMatchObject({ kind: "artificial" });
		expect(bar2Notes[2]!.tap).not.toBeNull();
		expect(bar2Notes[3]!.fermataShape).toBe("square");
	});
});
