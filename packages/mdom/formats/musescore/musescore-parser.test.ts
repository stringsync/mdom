import { describe, expect, it } from "bun:test";
import { Dispatcher } from "core/events";
import JSZip from "jszip";
import { MDOMParser, type MuseScoreEvents, MuseScoreParser } from "../../index";
import { schemaErrors } from "../../music-xml-schema";

describe("MuseScoreParser", () => {
	const parser = new MuseScoreParser();
	const xmlParser = new MDOMParser();

	it("imports real MuseScore 4 .mscz matching official MuseScore CLI MusicXML export and XSD", async () => {
		const msczBytes = await readFixtureBytes("v4-score.mscz");
		const referenceXml = await readFixtureText("v4-score.reference.musicxml");
		const imported = await parser.parseFromBytes(msczBytes);
		const reference = xmlParser.parseFromString(referenceXml);

		expect(schemaErrors(imported)).toEqual([]);
		expect(imported.archive).toBeNull();

		expect(imported.score.workTitle).toBe(reference.score.workTitle);
		expect(imported.score.creators).toEqual(reference.score.creators);
		expect(imported.score.rights).toEqual(reference.score.rights);
		expect(imported.score.parts.length).toBe(reference.score.parts.length);

		const piano = imported.score.parts[0]!;
		const refPiano = reference.score.parts[0]!;
		expect(piano.label).toBe("Piano");
		expect(piano.abbreviation).toBe("Pno.");
		expect(piano.measures.length).toBe(refPiano.measures.length);

		const m1 = piano.measures[0]!;
		const refM1 = refPiano.measures[0]!;
		expect(m1.staveCount).toBe(2);
		expect(m1.getClef("1")?.sign).toBe(refM1.getClef("1")?.sign);
		expect(m1.getClef("2")?.sign).toBe(refM1.getClef("2")?.sign);
		expect(m1.getKey()?.fifths).toBe(refM1.getKey()?.fifths);
		expect(m1.getTime()?.beats).toBe(refM1.getTime()?.beats);
		expect(m1.getTime()?.beatType).toBe(refM1.getTime()?.beatType);

		expect(m1.harmonies.length).toBe(1);
		expect(m1.harmonies[0]!.root).toMatchObject(refM1.harmonies[0]!.root!);
		expect(m1.harmonies[0]!.kind?.value).toBe(refM1.harmonies[0]!.kind?.value);
		expect(m1.harmonies[0]!.bass).toMatchObject({
			step: refM1.harmonies[0]!.bass!.step,
			alter: refM1.harmonies[0]!.bass!.alter,
		});

		expect(
			m1.directions.flatMap((dir) => dir.dynamics.flatMap((dyn) => dyn.marks)),
		).toContain("mf");
		expect(m1.sounds.map((sound) => sound.tempo)).toContain(120);

		const graceNotes = m1.notes.filter((note) => note.isGrace);
		expect(graceNotes.length).toBe(1);
		expect(graceNotes[0]!.graceSlash).toBe(true);
		expect(graceNotes[0]!.pitch).toMatchObject({
			step: "C",
			alter: 1,
			octave: 5,
		});

		const v1Notes = m1.notes.filter(
			(note) => note.voice === "1" && !note.isGrace && !note.isRest,
		);
		expect(
			v1Notes.some((note) => note.ties.some((tie) => tie.tieType === "start")),
		).toBe(true);
		expect(
			v1Notes.some((note) => note.ties.some((tie) => tie.tieType === "stop")),
		).toBe(true);
		expect(
			v1Notes.some((note) =>
				note.slurs.some((slur) => slur.slurType === "start"),
			),
		).toBe(true);
		expect(
			v1Notes.some((note) =>
				note.slurs.some((slur) => slur.slurType === "stop"),
			),
		).toBe(true);
		expect(v1Notes.flatMap((note) => note.articulations)).toEqual(
			expect.arrayContaining(["staccato", "accent"]),
		);
		expect(
			v1Notes.flatMap((note) => note.lyrics.map((lyric) => lyric.syllable)),
		).toEqual(["Hel", "lo"]);
		expect(
			v1Notes.filter(
				(note) =>
					note.timeModification?.actual === 3 &&
					note.timeModification?.normal === 2,
			).length,
		).toBe(3);

		expect(
			m1.notes.some((note) => note.voice === "2" && note.pitch?.step === "A"),
		).toBe(true);
		expect(
			m1.notes.some(
				(note) =>
					note.staff === "2" &&
					note.pitch?.step === "D" &&
					note.pitch?.octave === 3,
			),
		).toBe(true);

		const m2Endings = piano.measures[1]!.barlines.flatMap((barline) =>
			barline.ending ? [barline.ending] : [],
		);
		expect(m2Endings.map((ending) => [ending.type, ending.number])).toEqual([
			["start", "1"],
			["stop", "1"],
		]);
		const m3Endings = piano.measures[2]!.barlines.flatMap((barline) =>
			barline.ending ? [barline.ending] : [],
		);
		expect(m3Endings.map((ending) => [ending.type, ending.number])).toEqual([
			["start", "2"],
			["discontinue", "2"],
		]);

		const clarinet = imported.score.parts[1]!;
		const refClarinet = reference.score.parts[1]!;
		const clM1 = clarinet.measures[0]!;
		const refClM1 = refClarinet.measures[0]!;
		expect(clM1.getTranspose()?.diatonic).toBe(
			refClM1.getTranspose()?.diatonic,
		);
		expect(clM1.getTranspose()?.chromatic).toBe(
			refClM1.getTranspose()?.chromatic,
		);
		expect(clM1.getKey()?.fifths).toBe(refClM1.getKey()?.fifths);
		expect(clM1.notes[0]!.pitch).toMatchObject({
			step: refClM1.notes[0]!.pitch!.step,
			octave: refClM1.notes[0]!.pitch!.octave,
		});
		expect(clM1.notes[0]!.soundingPitch).toMatchObject({
			step: "D",
			octave: 4,
			alter: 0,
		});

		const guitar = imported.score.parts[2]!;
		const refGuitar = reference.score.parts[2]!;
		expect(guitar.measures[0]!.getClef()?.sign).toBe("TAB");
		expect(guitar.measures[0]!.getStaveLines()).toBe(6);
		expect(
			guitar.measures[0]!.getStaffTunings().map((tuning) => [
				tuning.step,
				tuning.octave,
			]),
		).toEqual(
			refGuitar.measures[0]!.getStaffTunings().map((tuning) => [
				tuning.step,
				tuning.octave,
			]),
		);
		expect(
			guitar.measures[0]!.notes.map((note) => [note.string, note.fret]),
		).toEqual(
			refGuitar.measures[0]!.notes.map((note) => [note.string, note.fret]),
		);

		const drums = imported.score.parts[3]!;
		const refDrums = reference.score.parts[3]!;
		expect(drums.measures[0]!.getClef()?.sign).toBe("percussion");
		expect(drums.measures[0]!.notes.map((note) => note.unpitched)).toEqual(
			refDrums.measures[0]!.notes.map((note) => note.unpitched),
		);
		expect(drums.measures[0]!.notes[1]!.notehead?.value).toBe("x");
		expect(
			drums.midiInstruments.map((midi) => [midi.channel, midi.unpitched]),
		).toEqual([
			[10, 36],
			[10, 43],
			[10, 39],
		]);
	});

	it("imports real MuseScore 4 .mscx via parseFromString and parseFromBlob", async () => {
		const mscxText = await readFixtureText("v4-score.mscx");
		const fromString = parser.parseFromString(mscxText);
		const fromBlob = await parser.parseFromBlob(new Blob([mscxText]));

		expect(schemaErrors(fromString)).toEqual([]);
		expect(schemaErrors(fromBlob)).toEqual([]);
		expect(fromString.score.workTitle).toBe("Clean Room Sample");
		expect(fromBlob.score.parts.length).toBe(4);
	});

	it("imports MuseScore 4 repeats, pickup measures, hairpins, mid-measure clefs, and <location> jumps matching CLI export", async () => {
		const msczBytes = await readFixtureBytes("v4-features.mscz");
		const referenceXml = await readFixtureText(
			"v4-features.reference.musicxml",
		);
		const imported = await parser.parseFromBytes(msczBytes);
		const reference = xmlParser.parseFromString(referenceXml);

		expect(schemaErrors(imported)).toEqual([]);

		const part = imported.score.parts[0]!;
		const refPart = reference.score.parts[0]!;

		const m0 = part.measures[0]!;
		const refM0 = refPart.measures[0]!;
		expect(m0.isImplicit).toBe(true);
		expect(m0.number).toBe("0");
		expect(m0.getKey()?.fifths).toBe(refM0.getKey()?.fifths);
		expect(m0.getTime()?.symbol).toBe("common");
		expect(m0.directions.flatMap((dir) => dir.words)).toContain("Allegro");

		const m1 = part.measures[1]!;
		const refM1 = refPart.measures[1]!;
		expect(
			m1.barlines.find((barline) => barline.location === "left")?.repeat,
		).toBe("forward");
		const rightBar = m1.barlines.find(
			(barline) => barline.location === "right",
		);
		expect(rightBar?.repeat).toBe("backward");
		expect(rightBar?.repeatTimes).toBe(3);

		const firstNote = m1.notes[0]!;
		expect(firstNote.dots).toBe(1);
		expect(firstNote.fermata).toBe("upright");
		expect(firstNote.articulations).toEqual(
			expect.arrayContaining(["tenuto", "staccatissimo", "strong-accent"]),
		);

		const wedges = m1.directions.flatMap((dir) => dir.wedges);
		expect(wedges.map((wedge) => wedge.wedgeType)).toEqual([
			"crescendo",
			"stop",
		]);

		const clefChanges = m1.clefChanges("1");
		expect(clefChanges.length).toBe(1);
		expect(clefChanges[0]!.clef.sign).toBe(
			refM1.clefChanges("1")[0]!.clef.sign,
		);
		expect(clefChanges[0]!.clef.line).toBe(
			refM1.clefChanges("1")[0]!.clef.line,
		);
		expect(clefChanges[0]!.beat).toBe(2);

		const voice2Note = m1.notes.find((note) => note.voice === "2");
		expect(voice2Note?.measureBeat).toBe(2);
		expect(voice2Note?.pitch).toMatchObject({ step: "C", octave: 4 });
	});

	it("imports MuseScore 3 .mscx and compressed .mscz matching official MuseScore CLI export and XSD", async () => {
		const mscxText = await readFixtureText("v3-score.mscx");
		const referenceXml = await readFixtureText("v3-score.reference.musicxml");
		const reference = xmlParser.parseFromString(referenceXml);

		const zip = new JSZip();
		zip.file(
			"META-INF/container.xml",
			`<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="v3-score.mscx"/></rootfiles></container>`,
		);
		zip.file("v3-score.mscx", mscxText);
		const msczBytes = await zip.generateAsync({ type: "uint8array" });

		const imported = await parser.parseFromBytes(msczBytes);
		expect(schemaErrors(imported)).toEqual([]);
		expect(imported.score.workTitle).toBe("Clean Room V3 Fixture");
		expect(imported.score.parts.length).toBe(reference.score.parts.length);

		const piano = imported.score.parts[0]!;
		const m1 = piano.measures[0]!;
		expect(m1.getKey()?.fifths).toBe(1);
		expect(
			m1.barlines.find((barline) => barline.location === "left")?.repeat,
		).toBe("forward");
		expect(m1.harmonies[0]!.root).toMatchObject({ step: "G" });
		expect(m1.harmonies[0]!.kind?.value).toBe("major-seventh");
		expect(m1.harmonies[0]!.bass).toMatchObject({ step: "B" });
		expect(m1.directions.flatMap((dir) => dir.words)).toContain("Allegro");

		const syllables = m1.notes.flatMap((note) =>
			note.lyrics.map((lyric) => lyric.syllable),
		);
		expect(syllables).toEqual(["Mu", "sic"]);

		const v2 = m1.notes.find((note) => note.voice === "2");
		expect(v2?.measureBeat).toBe(2);
		expect(v2?.pitch).toMatchObject({ step: "D", octave: 4 });

		const clarinet = imported.score.parts[1]!;
		expect(clarinet.measures[0]!.getKey()?.fifths).toBe(3);
		expect(clarinet.measures[0]!.notes[0]!.pitch).toMatchObject({
			step: "E",
			octave: 4,
		});
		expect(clarinet.measures[0]!.notes[0]!.soundingPitch).toMatchObject({
			step: "D",
			octave: 4,
			alter: 0,
		});

		const guitar = imported.score.parts[2]!;
		expect(
			guitar.measures[0]!.notes.map((note) => [note.string, note.fret]),
		).toEqual([
			[6, 0],
			[3, 2],
		]);
		const drums = imported.score.parts[3]!;
		expect(drums.measures[0]!.notes.map((note) => note.unpitched)).toEqual([
			{ step: "F", octave: 4 },
			{ step: "G", octave: 5 },
			{ step: "C", octave: 5 },
		]);
	});

	it("supports legacy MuseScore 3 id-based Tie and Slur spanners", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="3.01">
  <Score>
    <Part>
      <Staff id="1"><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
      <trackName>Flute</trackName>
      <Instrument><longName>Flute</longName></Instrument>
    </Part>
    <Staff id="1">
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <Slur id="2"/>
          <Chord>
            <durationType>half</durationType>
            <Note><Tie id="3"/><pitch>72</pitch><tpc>14</tpc></Note>
          </Chord>
          <endSpanner id="2"/>
          <Chord>
            <durationType>half</durationType>
            <Note><endSpanner id="3"/><pitch>72</pitch><tpc>14</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;

		const doc = parser.parseFromString(xml);
		expect(schemaErrors(doc)).toEqual([]);
		const notes = doc.score.parts[0]!.measures[0]!.notes;
		expect(notes[0]!.ties[0]?.tieType).toBe("start");
		expect(notes[1]!.ties[0]?.tieType).toBe("stop");
		expect(notes[0]!.slurs[0]?.slurType).toBe("start");
		expect(notes[1]!.slurs[0]?.slurType).toBe("stop");
	});

	it("rejects unsupported features by default and omits with events when configured", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.40">
  <Score>
    <Part>
      <Staff><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
      <trackName>Piano</trackName>
      <Instrument><longName>Piano</longName></Instrument>
    </Part>
    <Staff id="1">
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <FiguredBass><ticks>480</ticks></FiguredBass>
          <Chord>
            <durationType>whole</durationType>
            <Note><pitch>60</pitch><tpc>14</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;

		expect(() => parser.parseFromString(xml)).toThrow("<FiguredBass>");

		const events = new Dispatcher<MuseScoreEvents>();
		const omitted: string[] = [];
		events.on("unsupported", (feature) => {
			omitted.push(feature);
		});

		const doc = parser.parseFromString(xml, { unsupported: "omit", events });
		expect(schemaErrors(doc)).toEqual([]);
		expect(omitted).toEqual(["<FiguredBass>"]);
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step).toBe("C");
	});

	it("rejects MuseScore 2 and non-museScore XML documents", () => {
		expect(() =>
			parser.parseFromString(`<museScore version="2.06"><Score/></museScore>`),
		).toThrow('Unsupported MuseScore version "2.06"');

		expect(() => parser.parseFromString(`<score-partwise/>`)).toThrow(
			"Expected a <museScore> root element",
		);
	});
});

function fixtureUrl(name: string): URL {
	return new URL(`./fixtures/${name}`, import.meta.url);
}

async function readFixtureText(name: string): Promise<string> {
	return Bun.file(fixtureUrl(name)).text();
}

async function readFixtureBytes(name: string): Promise<Uint8Array> {
	return new Uint8Array(await Bun.file(fixtureUrl(name)).arrayBuffer());
}
