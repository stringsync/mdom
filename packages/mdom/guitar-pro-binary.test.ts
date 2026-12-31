import { describe, expect, it } from "bun:test";
import { GuitarProBinaryCursor } from "./guitar-pro-binary-cursor";
import { GuitarProBinaryReader } from "./guitar-pro-binary-reader";
import {
	GuitarProParser,
	GuitarProSerializer,
	MusicXMLSerializer,
} from "./index";

const fixture = (name: string) =>
	Bun.file(new URL(`./fixtures/guitar-pro/${name}`, import.meta.url))
		.arrayBuffer()
		.then((buffer) => new Uint8Array(buffer));

const musicXml = async (name: string, opts = {}) =>
	new MusicXMLSerializer().serializeToString(
		await new GuitarProParser().parseFromBytes(await fixture(name), opts),
	);

// GP3-5 MIDI channel volumes (0-16) and GP7 RSE ChannelStrip fader levels differ on the same corpus scores.
const musicXmlWithoutVolume = async (name: string, opts = {}) =>
	(await musicXml(name, opts)).replace(/\s*<volume>[^<]*<\/volume>/g, "");

const omit = { unsupported: "omit" } as const;

const versionHeader = (version: string) => {
	const header = new Uint8Array(31);
	header[0] = version.length;
	header.set(new TextEncoder().encode(version), 1);
	return header;
};

describe("Guitar Pro 3, 4 and 5 binary import", () => {
	// alphaTab's guitarpro5 corpus holds the same scores as its guitarpro7 corpus.
	it("reads key-signatures.gp5 as the same score as key-signatures.gp", async () => {
		expect(await musicXmlWithoutVolume("key-signatures.gp5")).toBe(
			await musicXmlWithoutVolume("key-signatures.gp"),
		);
	});

	it("reads notes.gp5 as the same score as notes.gp", async () => {
		expect(await musicXmlWithoutVolume("notes.gp5")).toBe(
			await musicXmlWithoutVolume("notes.gp"),
		);
	});

	it("reads repeat-close.gp5 as the same score as repeat-close.gp", async () => {
		expect(await musicXmlWithoutVolume("repeat-close.gp5")).toBe(
			await musicXmlWithoutVolume("repeat-close.gp"),
		);
	});

	it("reads strings.gp5 as the same score as strings.gp", async () => {
		expect(await musicXmlWithoutVolume("strings.gp5")).toBe(
			await musicXmlWithoutVolume("strings.gp"),
		);
	});

	it("reads tuplets.gp5 as the same score as tuplets.gp", async () => {
		expect(await musicXmlWithoutVolume("tuplets.gp5")).toBe(
			await musicXmlWithoutVolume("tuplets.gp"),
		);
	});

	it("reads the meters of time-signatures.gp5", async () => {
		const meters = (xml: string) =>
			xml.match(/<beats>\d+<\/beats>\s*<beat-type>\d+<\/beat-type>/g);

		expect(meters(await musicXml("time-signatures.gp5"))).toEqual(
			meters(await musicXml("time-signatures.gp")),
		);
	});

	it("reads the score information of score-info.gp5", async () => {
		const xml = await musicXml("score-info.gp5");
		const expected = await musicXml("score-info.gp");

		expect(xml).toContain("<movement-title>");
		expect(xml.match(/<creator[^>]*>[^<]*<\/creator>/g)).toEqual(
			expected.match(/<creator[^>]*>[^<]*<\/creator>/g),
		);
	});

	it("reads the lyric lines of score-info.gp5 with their start bars", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			await fixture("score-info.gp5"),
		);

		expect(
			[...gpif.matchAll(/<Text>([^<]*)<\/Text><Offset>(\d+)<\/Offset>/g)].map(
				([, text, offset]) => [text, offset],
			),
		).toEqual([
			["Line1", "0"],
			["Line2", "1"],
			["Line3", "2"],
			["Line4", "3"],
			["Line5", "4"],
		]);
	});

	it("reads grace notes with their effects as the GP7 score does", async () => {
		expect(await musicXmlWithoutVolume("grace.gp5")).toBe(
			await musicXmlWithoutVolume("grace.gp"),
		);
	});

	// GP5 and its GP7 re-save differ only in a bar's trailing rest and its default dynamic.
	it("reads bends.gp5 as the same score as bends.gp", async () => {
		expect(
			await musicXmlWithoutVolume("bends.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("bends.gp", { unsupported: "omit" }));
	});

	it("reads dead.gp5 as the same score as dead.gp", async () => {
		expect(
			await musicXmlWithoutVolume("dead.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("dead.gp", { unsupported: "omit" }));
	});

	it("reads hammer.gp5 as the same score as hammer.gp", async () => {
		expect(
			await musicXmlWithoutVolume("hammer.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("hammer.gp", { unsupported: "omit" }));
	});

	it("reads slides.gp5 as the same score as slides.gp", async () => {
		expect(
			await musicXmlWithoutVolume("slides.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("slides.gp", { unsupported: "omit" }));
	});

	it("reads strokes.gp5 as the same score as strokes.gp", async () => {
		expect(
			await musicXmlWithoutVolume("strokes.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("strokes.gp", { unsupported: "omit" }));
	});

	it("reads tremolo.gp5 as the same score as tremolo.gp", async () => {
		expect(
			await musicXmlWithoutVolume("tremolo.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("tremolo.gp", { unsupported: "omit" }));
	});

	it("reads vibrato.gp5 as the same score as vibrato.gp", async () => {
		expect(
			await musicXmlWithoutVolume("vibrato.gp5", { unsupported: "omit" }),
		).toBe(await musicXmlWithoutVolume("vibrato.gp", { unsupported: "omit" }));
	});

	/** The `pattern` matches of both scores, in order. */
	const marks = async (name: string, pattern: RegExp) => {
		const found = async (file: string) =>
			(await musicXml(file, { unsupported: "omit" })).match(pattern) ?? [];

		return { gp5: await found(`${name}.gp5`), gp7: await found(`${name}.gp`) };
	};

	it("reads the harmonics of harmonics.gp5", async () => {
		const { gp5, gp7 } = await marks(
			"harmonics",
			/<harmonic>.*?<\/harmonic>/gs,
		);

		expect(gp5.length).toBeGreaterThan(0);
		expect(gp5).toEqual(gp7);
	});

	it("reads the chord diagrams of chords.gp5", async () => {
		const { gp5, gp7 } = await marks("chords", /<harmony.*?<\/harmony>/gs);

		expect(gp5.length).toBe(8);
		expect(gp5).toEqual(gp7);
	});

	it("reads the alternate endings and repeats of repeat-close-alternate-endings.gp5", async () => {
		const { gp5, gp7 } = await marks(
			"repeat-close-alternate-endings",
			/<barline.*?<\/barline>/gs,
		);

		expect(gp5.join()).toContain("<ending");
		expect(gp5).toEqual(gp7);
	});

	it("reads the jumps and landmarks of directions.gp5", async () => {
		const { gp5, gp7 } = await marks(
			"directions",
			/<(?:segno|coda|sound)[^>]*>|<words[^>]*>[^<]*<\/words>/g,
		);

		expect(gp5.length).toBeGreaterThan(10);
		expect(gp5.toSorted()).toEqual(gp7.toSorted());
	});

	it("reads the ottavas of ottavia.gp5", async () => {
		const { gp5, gp7 } = await marks("ottavia", /<octave-shift[^>]*>/g);

		expect(gp5.length).toBe(8);
		expect(gp7.slice(0, 8)).toEqual(gp5);
	});

	it("reads the beat effects of effects.gp5", async () => {
		const xml = await musicXml("effects.gp5", { unsupported: "omit" });

		expect(xml).toContain('<tremolo type="single">');
		expect(xml).toContain('<tap hand="right"/>');
		expect(xml).toContain("<arpeggiate");
		expect(xml).toContain("<wavy-line");
		expect(xml).toContain("<bend-alter>");
	});

	it("reads the tempo changes of effects.gp5 as the GP7 score does", async () => {
		const { gp5, gp7 } = await marks("effects", /<sound tempo="[^"]*"\/>/g);

		expect(gp5.length).toBeGreaterThan(0);
		expect(gp5).toEqual(gp7);
	});

	it("applies the unsupported option to effects with no MusicXML equivalent", async () => {
		await expect(musicXml("harmonics.gp5")).rejects.toThrow("Semi harmonics");
		expect(await musicXml("harmonics.gp5", { unsupported: "omit" })).toContain(
			"<harmonic>",
		);
	});

	it("rejects Guitar Pro 2 files by version", async () => {
		await expect(
			new GuitarProParser().parseFromBytes(
				versionHeader("FICHIER GUITAR PRO v2.21"),
			),
		).rejects.toThrow("2.21 files are not supported");
	});

	it("gives each track the MIDI channel score-info.gp gives it", async () => {
		const { gp5, gp7 } = await marks("score-info", /<midi-channel>\d+/g);

		expect(gp5).toEqual(["<midi-channel>1", "<midi-channel>3"]);
		expect(gp5).toEqual(gp7);
	});

	it("throws a clear error for a truncated file", async () => {
		const bytes = await fixture("notes.gp5");

		await expect(
			new GuitarProParser().parseFromBytes(bytes.subarray(0, 400)),
		).rejects.toThrow("ends unexpectedly");
	});

	// alphaTab's guitarpro3 and guitarpro4 corpora hold the scores of its guitarpro7 one.
	it("reads notes.gp3 as the same score as notes.gp", async () => {
		expect(await musicXmlWithoutVolume("notes.gp3", omit)).toBe(
			await musicXmlWithoutVolume("notes.gp", omit),
		);
	});

	it("reads notes.gp4 as the same score as notes.gp", async () => {
		expect(await musicXmlWithoutVolume("notes.gp4", omit)).toBe(
			await musicXmlWithoutVolume("notes.gp", omit),
		);
	});

	it("reads strings.gp3 as the same score as strings.gp", async () => {
		expect(await musicXmlWithoutVolume("strings.gp3", omit)).toBe(
			await musicXmlWithoutVolume("strings.gp", omit),
		);
	});

	it("reads strings.gp4 as the same score as strings.gp", async () => {
		expect(await musicXmlWithoutVolume("strings.gp4", omit)).toBe(
			await musicXmlWithoutVolume("strings.gp", omit),
		);
	});

	it("reads dead.gp3 as the same score as dead.gp", async () => {
		expect(await musicXmlWithoutVolume("dead.gp3", omit)).toBe(
			await musicXmlWithoutVolume("dead.gp", omit),
		);
	});

	it("reads dead.gp4 as the same score as dead.gp", async () => {
		expect(await musicXmlWithoutVolume("dead.gp4", omit)).toBe(
			await musicXmlWithoutVolume("dead.gp", omit),
		);
	});

	it("reads grace.gp3 as the same score as grace.gp", async () => {
		expect(await musicXmlWithoutVolume("grace.gp3", omit)).toBe(
			await musicXmlWithoutVolume("grace.gp", omit),
		);
	});

	it("reads grace.gp4 as the same score as grace.gp", async () => {
		expect(await musicXmlWithoutVolume("grace.gp4", omit)).toBe(
			await musicXmlWithoutVolume("grace.gp", omit),
		);
	});

	it("reads tuplets.gp4 as the same score as tuplets.gp", async () => {
		expect(await musicXmlWithoutVolume("tuplets.gp4", omit)).toBe(
			await musicXmlWithoutVolume("tuplets.gp", omit),
		);
	});

	it("reads hammer.gp4 as the same score as hammer.gp", async () => {
		expect(await musicXmlWithoutVolume("hammer.gp4", omit)).toBe(
			await musicXmlWithoutVolume("hammer.gp", omit),
		);
	});

	it("reads slides.gp4 as the same score as slides.gp", async () => {
		expect(await musicXmlWithoutVolume("slides.gp4", omit)).toBe(
			await musicXmlWithoutVolume("slides.gp", omit),
		);
	});

	it("reads strokes.gp4 as the same score as strokes.gp", async () => {
		expect(await musicXmlWithoutVolume("strokes.gp4", omit)).toBe(
			await musicXmlWithoutVolume("strokes.gp", omit),
		);
	});

	it("reads bends.gp4 as the same score as bends.gp", async () => {
		expect(await musicXmlWithoutVolume("bends.gp4", omit)).toBe(
			await musicXmlWithoutVolume("bends.gp", omit),
		);
	});

	it("reads tremolo.gp4 as the same score as tremolo.gp", async () => {
		expect(await musicXmlWithoutVolume("tremolo.gp4", omit)).toBe(
			await musicXmlWithoutVolume("tremolo.gp", omit),
		);
	});

	// These GP7 re-saves differ from GP3-5 in a bar's trailing rest and its default dynamic.
	it("reads time-signatures.gp3 as the same score as time-signatures.gp5", async () => {
		expect(await musicXml("time-signatures.gp3", omit)).toBe(
			await musicXml("time-signatures.gp5", omit),
		);
	});

	it("reads time-signatures.gp4 as the same score as time-signatures.gp5", async () => {
		expect(await musicXml("time-signatures.gp4", omit)).toBe(
			await musicXml("time-signatures.gp5", omit),
		);
	});

	it("reads harmonics.gp4 as the same score as harmonics.gp5", async () => {
		expect(await musicXml("harmonics.gp4", omit)).toBe(
			await musicXml("harmonics.gp5", omit),
		);
	});

	it("reads vibrato.gp4 as the same score as vibrato.gp5", async () => {
		expect(await musicXml("vibrato.gp4", omit)).toBe(
			await musicXml("vibrato.gp5", omit),
		);
	});

	it("reads the beat vibrato of vibrato.gp3 as vibrato on its notes", async () => {
		const xml = await musicXml("vibrato.gp3");

		expect(xml.match(/<wavy-line type="start"/g)).toHaveLength(4);
	});

	it("reads effects.gp3 bar 16 slight and wide tremolo-bar vibrato", async () => {
		const doc = await new GuitarProParser().parseFromBytes(
			await fixture("effects.gp3"),
			omit,
		);
		const notes = doc.score.parts[0]!.measures[15]!.notes;

		expect(notes.map((note) => note.wavyLines.length)).toEqual([2, 2, 2, 2]);
		expect(
			notes.map((note) => note.wavyLines[0]!.getAttribute("smufl")),
		).toEqual([null, null, "wiggleVibratoWide", "wiggleVibratoWide"]);
	});

	it("reads the one author of score-info.gp3 as the composer", async () => {
		const creators = (await musicXml("score-info.gp3")).match(
			/<creator[^>]*>[^<]*<\/creator>/g,
		);

		expect(creators).toEqual([
			'<creator type="composer">Music</creator>',
			'<creator type="artist">Artist</creator>',
		]);
	});

	it("reads the one author of score-info.gp4 as the composer", async () => {
		const creators = (await musicXml("score-info.gp4")).match(
			/<creator[^>]*>[^<]*<\/creator>/g,
		);

		expect(creators).toEqual([
			'<creator type="composer">Music</creator>',
			'<creator type="artist">Artist</creator>',
		]);
	});

	it("reads the lyric lines of score-info.gp4", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			await fixture("score-info.gp4"),
		);

		expect(
			[...gpif.matchAll(/<Text>([^<]*)<\/Text>/g)].map(([, text]) => text),
		).toEqual(["Line1", "Line2", "Line3", "Line4", "Line5"]);
	});

	it("reads the chord diagrams and harmonics of effects.gp3", async () => {
		const xml = await musicXml("effects.gp3", omit);
		const gp5 = await musicXml("effects.gp5", omit);

		expect(xml.match(/<harmony.*?<\/harmony>/gs)).toEqual(
			gp5.match(/<harmony.*?<\/harmony>/gs),
		);
		expect(xml).toContain("<harmonic>");
		expect(xml).toContain('<tap hand="right"/>');
	});

	it("reads the chord diagrams and harmonics of effects.gp4", async () => {
		const xml = await musicXml("effects.gp4", omit);
		const gp5 = await musicXml("effects.gp5", omit);

		expect(xml.match(/<harmony.*?<\/harmony>/gs)).toEqual(
			gp5.match(/<harmony.*?<\/harmony>/gs),
		);
		expect(xml).toContain("<harmonic>");
		expect(xml).toContain('<tap hand="right"/>');
	});

	it("reads a Guitar Pro 4 file whose version starts with L", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			legacyFile({ version: "FICHIER GUITAR PRO L4.06", bars: [{}] }),
		);

		expect(gpif).toContain("<Fret>5</Fret>");
	});

	it("reads the repeats and alternate endings of a 3.00 file", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			legacyFile({
				version: "FICHIER GUITAR PRO v3.00",
				bars: [
					{ repeatStart: true },
					{ ending: 1, repeatClose: 1 },
					{ ending: 2, repeatClose: 1 },
					{ ending: 3 },
				],
			}),
		);

		expect(
			[...gpif.matchAll(/<MasterBar>(.*?)<Bars>/g)].map(([, master]) =>
				master!.replace(/<Time>.*?<\/Key>/, ""),
			),
		).toEqual([
			'<Repeat start="true" end="false" count="1"/>',
			'<Repeat start="false" end="true" count="2"/><AlternateEndings>1</AlternateEndings>',
			'<Repeat start="false" end="true" count="2"/><AlternateEndings>2</AlternateEndings>',
			"<AlternateEndings>3</AlternateEndings>",
		]);
	});

	it("reads the repeats and alternate endings of a 4.06 file", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			legacyFile({
				version: "FICHIER GUITAR PRO v4.06",
				bars: [
					{ repeatStart: true },
					{ ending: 1, repeatClose: 1 },
					{ ending: 2, repeatClose: 1 },
					{ ending: 3 },
				],
			}),
		);

		expect(
			[...gpif.matchAll(/<MasterBar>(.*?)<Bars>/g)].map(([, master]) =>
				master!.replace(/<Time>.*?<\/Key>/, ""),
			),
		).toEqual([
			'<Repeat start="true" end="false" count="1"/>',
			'<Repeat start="false" end="true" count="2"/><AlternateEndings>1</AlternateEndings>',
			'<Repeat start="false" end="true" count="2"/><AlternateEndings>2</AlternateEndings>',
			"<AlternateEndings>3</AlternateEndings>",
		]);
	});

	it("reads the triplet feel of a Guitar Pro 4 file on every bar", async () => {
		const { gpif } = new GuitarProBinaryReader().read(
			legacyFile({
				version: "FICHIER GUITAR PRO v4.06",
				tripletFeel: true,
				bars: [{}, {}],
			}),
		);

		expect(gpif.match(/<TripletFeel>Triplet8th<\/TripletFeel>/g)).toHaveLength(
			2,
		);
	});

	it("reads effects.gp3 tremolo bar dips as the whammy of effects.gp4", async () => {
		const dips = async (name: string) =>
			new GuitarProBinaryReader({ unsupported: "omit" }).read(
				await fixture(name),
			).gpif;

		expect(await dips("effects.gp3")).toContain(
			'<Whammy originValue="0" originOffset="0" middleValue="-100" middleOffset1="0" middleOffset2="100" destinationValue="0" destinationOffset="100"/>',
		);
	});

	it("emits a percussion clef for GP4 drum tracks and round-trips through GuitarProSerializer", async () => {
		const bytes = legacyFile({
			version: "FICHIER GUITAR PRO v4.06",
			percussion: true,
			fret: 38,
			bars: [{}],
		});
		const { gpif } = new GuitarProBinaryReader().read(bytes);
		expect(gpif).toContain("<Clef>Neutral</Clef>");

		const doc = await new GuitarProParser().parseFromBytes(bytes);
		const xml = new MusicXMLSerializer().serializeToString(doc);
		expect(xml).toContain("<sign>percussion</sign>");

		const roundTripped = await new GuitarProSerializer().serializeToBytes(doc);
		expect(roundTripped.length).toBeGreaterThan(0);
	});

	it.each(["FICHIER GUITAR PRO v3.00", "FICHIER GUITAR PRO v4.06"])(
		"preserves multi-bar alternate endings across repeat closes in %s",
		async (version) => {
			const bytes = legacyFile({
				version,
				bars: [
					{ repeatStart: true },
					{ ending: 3 },
					{ repeatClose: 1 },
					{ ending: 4 },
					{},
				],
			});
			const { gpif } = new GuitarProBinaryReader().read(bytes);
			expect(
				[...gpif.matchAll(/<MasterBar>(.*?)<Bars>/g)].map(([, master]) =>
					master!.replace(/<Time>.*?<\/Key>/, ""),
				),
			).toEqual([
				'<Repeat start="true" end="false" count="1"/>',
				"<AlternateEndings>1 2 3</AlternateEndings>",
				'<Repeat start="false" end="true" count="2"/><AlternateEndings>1 2 3</AlternateEndings>',
				"<AlternateEndings>4</AlternateEndings>",
				"",
			]);

			const xml = new MusicXMLSerializer().serializeToString(
				await new GuitarProParser().parseFromBytes(bytes),
			);
			expect(xml).toContain(
				'<ending number="1,2,3" type="start">1,2,3</ending>',
			);
			expect(xml).toContain(
				'<ending number="1,2,3" type="stop">1,2,3</ending>',
			);
			expect(xml).not.toContain(
				'<ending number="1,2,3" type="discontinue">1,2,3</ending>',
			);
			expect(xml).toContain('<ending number="4" type="start">4</ending>');
			expect(xml).toContain('<ending number="4" type="discontinue">4</ending>');
		},
	);

	it("stays synchronized on padded, long, and zero-size binary strings", () => {
		const encoded = (value: string) => [...new TextEncoder().encode(value)];
		const int32 = (value: number) => [
			value & 0xff,
			(value >> 8) & 0xff,
			(value >> 16) & 0xff,
			(value >> 24) & 0xff,
		];

		const padded = new GuitarProBinaryCursor(
			new Uint8Array([...int32(10), 4, ...encoded("Test"), 0, 0, 0, 0, 0, 99]),
		);
		expect(padded.unusedIntString()).toBe("Test");
		expect(padded.byte()).toBe(99);

		const longText = "a".repeat(300);
		const longCursor = new GuitarProBinaryCursor(
			new Uint8Array([...int32(301), 255, ...encoded(longText), 77]),
		);
		expect(longCursor.unusedIntString()).toBe(longText);
		expect(longCursor.byte()).toBe(77);

		const zeroIntByte = new GuitarProBinaryCursor(
			new Uint8Array([...int32(0), 0, 55]),
		);
		expect(zeroIntByte.intByteString()).toBe("");
		expect(zeroIntByte.byte()).toBe(55);

		const zeroUnused = new GuitarProBinaryCursor(
			new Uint8Array([...int32(0), 4, ...encoded("Test"), 44]),
		);
		expect(zeroUnused.unusedIntString()).toBe("Test");
		expect(zeroUnused.byte()).toBe(44);
	});

	it("imports a GP4 file with a padded score title without desynchronizing", () => {
		const { gpif } = new GuitarProBinaryReader().read(
			legacyFile({
				version: "FICHIER GUITAR PRO v4.06",
				title: { text: "Padded", paddedSize: 16 },
				bars: [{}],
			}),
		);

		expect(gpif).toContain("<Title>Padded</Title>");
		expect(gpif).toContain("<Fret>5</Fret>");
	});

	it("imports GP3-5 channel volume and balance into MusicXML midi-instrument", async () => {
		const parsedGp5 = await new GuitarProParser().parseFromBytes(
			await fixture("notes.gp5"),
		);
		expect(parsedGp5.score.parts[0]!.midiInstruments[0]).toMatchObject({
			volume: 81.25,
			pan: 0,
		});

		const parsedGp4 = await new GuitarProParser().parseFromBytes(
			legacyFile({
				version: "FICHIER GUITAR PRO v4.06",
				volume: 10,
				balance: 4,
				bars: [{}],
			}),
		);
		expect(parsedGp4.score.parts[0]!.midiInstruments[0]).toMatchObject({
			volume: 62.5,
			pan: -45,
		});
	});

	it("decodes GP3-GP5 strings with GuitarProOptions.encoding and keeps UTF-8/windows-1252 fallback by default", async () => {
		const cp1251File = legacyFile({
			version: "FICHIER GUITAR PRO v4.06",
			titleBytes: [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2],
			trackNameBytes: [0xd0, 0xb8],
			bars: [{}],
		});
		const shiftJisFile = legacyFile({
			version: "FICHIER GUITAR PRO v4.06",
			titleBytes: [0x83, 0x4d, 0x83, 0x5e, 0x81, 0x5b],
			bars: [{}],
		});
		const defaultFallbackFile = legacyFile({
			version: "FICHIER GUITAR PRO v4.06",
			titleBytes: [0x43, 0x61, 0x66, 0xe9],
			bars: [{}],
		});

		const cp1251Doc = await new GuitarProParser().parseFromBytes(cp1251File, {
			encoding: "windows-1251",
		});
		expect(cp1251Doc.score.title).toBe("Привет");
		expect(cp1251Doc.score.parts[0]!.label).toBe("Рё");

		const shiftJisDoc = await new GuitarProParser().parseFromBytes(
			shiftJisFile,
			{ encoding: "shift_jis" },
		);
		expect(shiftJisDoc.score.title).toBe("ギター");

		const fallbackDoc = await new GuitarProParser().parseFromBytes(
			defaultFallbackFile,
		);
		expect(fallbackDoc.score.title).toBe("Café");

		await expect(
			new GuitarProParser().parseFromBytes(cp1251File, {
				encoding: "not-a-valid-encoding",
			}),
		).rejects.toThrow(RangeError);
	});
});

interface LegacyBar {
	repeatStart?: boolean;
	repeatClose?: number;
	ending?: number;
}

interface LegacyFileOptions {
	version: string;
	tripletFeel?: boolean;
	percussion?: boolean;
	fret?: number;
	volume?: number;
	balance?: number;
	title?: { text: string; paddedSize: number };
	titleBytes?: number[];
	trackNameBytes?: number[];
	bars: LegacyBar[];
}

/** A one-track Guitar Pro 3 or 4 file whose 4/4 bars each hold a whole note at fret 5. */
function legacyFile(opts: LegacyFileOptions): Uint8Array {
	const bytes: number[] = [];
	const byte = (value: number) => bytes.push(value & 0xff);
	const int32 = (value: number) => {
		for (let shift = 0; shift < 32; shift += 8) {
			byte(value >> shift);
		}
	};
	const text = (value: string) => [...new TextEncoder().encode(value)];
	const fixedBytes = (raw: number[], width: number) => {
		byte(raw.length);
		bytes.push(...raw, ...new Array(Math.max(0, width - raw.length)).fill(0));
	};
	const fixed = (value: string, width: number) => {
		fixedBytes(text(value), width);
	};
	const gp4 = !opts.version.endsWith("3.00");
	fixed(opts.version, 30);
	for (let field = 0; field < 8; field++) {
		if (field === 0 && opts.titleBytes) {
			int32(opts.titleBytes.length + 1);
			byte(opts.titleBytes.length);
			bytes.push(...opts.titleBytes);
		} else if (field === 0 && opts.title) {
			const raw = text(opts.title.text);
			int32(opts.title.paddedSize + 1);
			byte(raw.length);
			bytes.push(...raw);
			bytes.push(...new Array(opts.title.paddedSize - raw.length).fill(0));
		} else {
			int32(1);
			byte(0);
		}
	}
	int32(0);
	byte(opts.tripletFeel ? 1 : 0);
	if (gp4) {
		int32(0);
		for (let line = 0; line < 5; line++) {
			int32(1);
			int32(0);
		}
	}
	int32(120);
	int32(0);
	if (gp4) {
		byte(0);
	}
	for (let slot = 0; slot < 64; slot++) {
		int32(25);
		byte(opts.volume ?? 12);
		byte(opts.balance ?? 8);
		bytes.push(...new Array(6).fill(0));
	}
	int32(opts.bars.length);
	int32(1);
	for (const [index, bar] of opts.bars.entries()) {
		byte(
			(index === 0 ? 0x03 : 0) |
				(bar.repeatStart ? 0x04 : 0) |
				(bar.repeatClose ? 0x08 : 0) |
				(bar.ending ? 0x10 : 0),
		);
		if (index === 0) {
			byte(4);
			byte(4);
		}
		if (bar.repeatClose) {
			byte(bar.repeatClose);
		}
		if (bar.ending) {
			byte(bar.ending);
		}
	}
	byte(opts.percussion ? 0x01 : 0);
	if (opts.trackNameBytes) {
		fixedBytes(opts.trackNameBytes, 40);
	} else {
		fixed(opts.percussion ? "Drums" : "Guitar", 40);
	}
	int32(6);
	const tuning = opts.percussion
		? [0, 0, 0, 0, 0, 0, 0]
		: [64, 59, 55, 50, 45, 40, 0];
	for (const pitch of tuning) {
		int32(pitch);
	}
	int32(1);
	int32(opts.percussion ? 10 : 1);
	int32(opts.percussion ? 10 : 2);
	int32(24);
	int32(0);
	int32(0);
	for (const _ of opts.bars) {
		int32(1);
		byte(0);
		byte(-2);
		byte(0x40);
		byte(0x20);
		byte(1);
		byte(opts.fret ?? 5);
	}
	return new Uint8Array(bytes);
}
