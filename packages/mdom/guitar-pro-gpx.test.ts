import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { GuitarProGpxFileSystem } from "./guitar-pro-gpx-file-system";
import { GuitarProParser, MusicXMLSerializer } from "./index";

const fixture = (name: string) =>
	Bun.file(new URL(`./fixtures/guitar-pro/${name}`, import.meta.url))
		.arrayBuffer()
		.then((buffer) => new Uint8Array(buffer));

const musicXml = async (name: string, opts = {}) =>
	new MusicXMLSerializer().serializeToString(
		await new GuitarProParser().parseFromBytes(await fixture(name), opts),
	);

describe("Guitar Pro 6 .gpx import", () => {
	// alphaTab's guitarpro6 corpus holds the same scores as its guitarpro7 corpus.
	it("reads key-signatures.gpx as the same score as key-signatures.gp", async () => {
		expect(await musicXml("key-signatures.gpx")).toBe(
			await musicXml("key-signatures.gp"),
		);
	});

	it("reads repeat-close.gpx as the same score as repeat-close.gp", async () => {
		expect(await musicXml("repeat-close.gpx")).toBe(
			await musicXml("repeat-close.gp"),
		);
	});

	it("reads score-info.gpx as the same score as score-info.gp", async () => {
		expect(await musicXml("score-info.gpx")).toBe(
			await musicXml("score-info.gp"),
		);
	});

	it("reads strings.gpx as the same score as strings.gp", async () => {
		expect(await musicXml("strings.gpx")).toBe(await musicXml("strings.gp"));
	});

	it("reads time-signatures.gpx as the same score as time-signatures.gp", async () => {
		expect(await musicXml("time-signatures.gpx")).toBe(
			await musicXml("time-signatures.gp"),
		);
	});

	it("reads tuplets.gpx as the same score as tuplets.gp", async () => {
		expect(await musicXml("tuplets.gpx")).toBe(await musicXml("tuplets.gp"));
	});

	it("reads notes.gpx", async () => {
		const xml = await musicXml("notes.gpx");
		expect(xml).toContain("<score-partwise");
		expect(xml).toContain("<note");
	});

	it("reads the grace-note slide in grace.gpx", async () => {
		const xml = await musicXml("grace.gpx");
		expect(xml).toContain("<grace");
		expect(xml).toContain('<slide type="start"');
	});

	it("reads GP6 WhammyBar beat properties as bends with the bar", async () => {
		const gpif = `<GPIF><MasterTrack><Tracks>0</Tracks></MasterTrack>
<Tracks><Track id="0"><Name>Guitar</Name><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track></Tracks>
<MasterBars><MasterBar><Time>2/4</Time><Bars>0</Bars></MasterBar></MasterBars>
<Bars><Bar id="0"><Clef>G2</Clef><Voices>0</Voices></Bar></Bars>
<Voices><Voice id="0"><Beats>0 1</Beats></Voice></Voices>
<Beats>
  <Beat id="0"><Rhythm ref="0"/><Notes>0</Notes><Properties>
    <Property name="WhammyBar"><Enable/></Property>
    <Property name="WhammyBarOriginValue"><Float>0</Float></Property>
    <Property name="WhammyBarMiddleValue"><Float>-100</Float></Property>
    <Property name="WhammyBarDestinationValue"><Float>0</Float></Property>
  </Properties></Beat>
  <Beat id="1"><Rhythm ref="0"/><Notes>1</Notes><Properties>
    <Property name="WhammyBar"><Enable/></Property>
    <Property name="WhammyBarOriginValue"><Float>0</Float></Property>
    <Property name="WhammyBarMiddleValue"><Float>50</Float></Property>
    <Property name="WhammyBarDestinationValue"><Float>50</Float></Property>
  </Properties></Beat>
</Beats>
<Notes>
  <Note id="0"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>5</Fret></Property></Properties></Note>
  <Note id="1"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>7</Fret></Property></Properties></Note>
</Notes>
<Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>`;
		const document = await new GuitarProParser().parseFromBytes(
			await archive(gpif),
		);
		const [dip, scoop] = document.score.parts[0]!.measures[0]!.notes;

		expect(dip!.bend).toMatchObject({
			semitones: -2,
			preBend: false,
			release: true,
			withBar: "dip",
		});
		expect(scoop!.bend).toMatchObject({
			semitones: 1,
			preBend: false,
			release: false,
			withBar: "scoop",
		});
	});

	it("imports -1 bar refs in MasterBar/Bars as full-measure rests", async () => {
		const gpif = `<GPIF><MasterTrack><Tracks>0 1</Tracks></MasterTrack>
<Tracks>
  <Track id="0"><Name>Guitar</Name><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Track>
  <Track id="1"><Name>Bass</Name><Properties><Property name="Tuning"><Pitches>28 33 38 43</Pitches></Property></Properties></Track>
</Tracks>
<MasterBars>
  <MasterBar><Time>4/4</Time><Bars>0 1</Bars></MasterBar>
  <MasterBar><Time>4/4</Time><Bars>2 -1</Bars></MasterBar>
</MasterBars>
<Bars>
  <Bar id="0"><Clef>G2</Clef><Voices>0</Voices></Bar>
  <Bar id="1"><Clef>F4</Clef><Voices>1</Voices></Bar>
  <Bar id="2"><Clef>G2</Clef><Voices>0</Voices></Bar>
</Bars>
<Voices>
  <Voice id="0"><Beats>0</Beats></Voice>
  <Voice id="1"><Beats>1</Beats></Voice>
</Voices>
<Beats>
  <Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat>
  <Beat id="1"><Rhythm ref="0"/><Notes>1</Notes></Beat>
</Beats>
<Notes>
  <Note id="0"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>0</Fret></Property></Properties></Note>
  <Note id="1"><Properties><Property name="String"><String>0</String></Property><Property name="Fret"><Fret>0</Fret></Property></Properties></Note>
</Notes>
<Rhythms><Rhythm id="0"><NoteValue>Whole</NoteValue></Rhythm></Rhythms></GPIF>`;
		const document = await new GuitarProParser().parseFromBytes(
			await archive(gpif),
		);
		const bassMeasure2 = document.score.parts[1]!.measures[1]!;

		expect(bassMeasure2.notes).toHaveLength(1);
		expect(bassMeasure2.notes[0]!.isRest).toBe(true);
		expect(bassMeasure2.notes[0]!.child("rest")?.getAttribute("measure")).toBe(
			"yes",
		);
		expect(bassMeasure2.getClef("1")?.sign).toBe("F");
		expect(bassMeasure2.getClef("1")?.line).toBe(4);
	});

	it("throws once a container inflates past maxUncompressedBytes", async () => {
		await expect(
			new GuitarProParser().parseFromBytes(await fixture("notes.gpx"), {
				maxUncompressedBytes: 1024,
			}),
		).rejects.toThrow("maxUncompressedBytes");
	});

	it("rejects a container with no score.gpif", async () => {
		const bytes = new Uint8Array(0x2000);
		bytes.set(new TextEncoder().encode("BCFS"));
		await expect(new GuitarProParser().parseFromBytes(bytes)).rejects.toThrow(
			"score.gpif",
		);
	});

	it("rejects a backward sector pointer with size 0 instead of looping", () => {
		const bytes = buildBcfs(3, (view, blocks) => {
			writeEntry(view, blocks, 2, "score.gpif", 0, [1]);
		});
		expect(() => GuitarProGpxFileSystem.load(bytes)).toThrow(
			"Corrupt Guitar Pro 6 container",
		);
	});

	it("rejects a self-referencing sector pointer", () => {
		const bytes = buildBcfs(3, (view, blocks) => {
			writeEntry(view, blocks, 1, "score.gpif", 4, [1]);
		});
		expect(() => GuitarProGpxFileSystem.load(bytes)).toThrow(
			"Corrupt Guitar Pro 6 container",
		);
	});

	it("rejects duplicate cyclic sector pointers in one entry", () => {
		const bytes = buildBcfs(4, (view, blocks) => {
			writeEntry(view, blocks, 1, "score.gpif", 8, [2, 2]);
		});
		expect(() => GuitarProGpxFileSystem.load(bytes)).toThrow(
			"Corrupt Guitar Pro 6 container",
		);
	});

	it("stops reading sector pointers at the entry sector boundary", () => {
		const maxPointers = (0x1000 - 0x94) / 4;
		const sectors = Array.from({ length: maxPointers }, (_, i) => i + 2);
		const bytes = buildBcfs(maxPointers + 2, (view, blocks) => {
			writeEntry(view, blocks, 1, "note.txt", 4, sectors);
			blocks.set(new TextEncoder().encode("ABCD"), 2 * 0x1000);
		});
		const fs = GuitarProGpxFileSystem.load(bytes);
		expect(fs.text("note.txt")).toBe("ABCD");
	});
});

async function archive(gpif: string): Promise<Uint8Array> {
	const zip = new JSZip();
	zip.file("Content/score.gpif", gpif);
	return zip.generateAsync({ type: "uint8array" });
}

function buildBcfs(
	sectorCount: number,
	populate: (view: DataView, blocks: Uint8Array) => void,
): Uint8Array {
	const bytes = new Uint8Array(4 + sectorCount * 0x1000);
	bytes.set(new TextEncoder().encode("BCFS"));
	const blocks = bytes.subarray(4);
	const view = new DataView(
		blocks.buffer,
		blocks.byteOffset,
		blocks.byteLength,
	);
	populate(view, blocks);
	return bytes;
}

function writeEntry(
	view: DataView,
	blocks: Uint8Array,
	entrySector: number,
	name: string,
	size: number,
	sectors: number[],
): void {
	const offset = entrySector * 0x1000;
	view.setInt32(offset, 2, true);
	blocks.set(new TextEncoder().encode(name), offset + 0x04);
	view.setInt32(offset + 0x8c, size, true);
	for (let index = 0; index < sectors.length; index++) {
		view.setInt32(offset + 0x94 + 4 * index, sectors[index] ?? 0, true);
	}
}
