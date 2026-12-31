import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";
import { MusicXMLSerializer } from "./music-xml-serializer";
import type { Note } from "./note";

function noteWith(inner: string): Note {
	return new MDOMParser()
		.parseFromString(
			`<score-partwise><part id="P1"><measure number="1">
       <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration>${inner}</note>
     </measure></part></score-partwise>`,
		)
		.score.getPart("P1")!
		.getMeasure("1")!.notes[0]!;
}

describe("Lyric", () => {
	it("reads verse, syllabic, and syllable through Note.lyrics", () => {
		const [lyric] = noteWith(
			`<lyric number="2"><syllabic>begin</syllabic><text>love</text></lyric>`,
		).lyrics;
		expect(lyric!.verse).toBe("2");
		expect(lyric!.syllabic).toBe("begin");
		expect(lyric!.syllable).toBe("love");
	});

	it("joins elided runs into one syllable", () => {
		const [lyric] = noteWith(
			`<lyric><text>look</text><elision/><text>it</text></lyric>`,
		).lyrics;
		expect(lyric!.syllable).toBe("lookit");
	});

	it.each<[string, string, string | null, string]>([
		["space", "<elision> </elision>", " ", " "],
		["no-break space", "<elision>\u00A0</elision>", "\u00A0", "\u00A0"],
		["underscore", "<elision>_</elision>", "_", "_"],
		["empty", "<elision/>", null, ""],
		["pretty-printed", "<elision>\n  </elision>", null, ""],
	])(
		"reads %s elision as expected",
		(_label, elisionXml, expectedText, expectedRunText) => {
			const [lyric] = noteWith(
				`<lyric number="1"><syllabic>single</syllabic><text>V</text>${elisionXml}<syllabic>single</syllabic><text>Bo</text></lyric>`,
			).lyrics;
			expect(lyric!.child("elision")?.text).toBe(expectedText);
			expect(lyric!.runs.map((run) => [run.kind, run.text])).toEqual([
				["text", "V"],
				["elision", expectedRunText],
				["text", "Bo"],
			]);
		},
	);

	it("round-trips space, no-break space, underscore, empty, and pretty-printed elisions", () => {
		const parser = new MDOMParser();
		const serializer = new MusicXMLSerializer();
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list>
    <score-part id="P1"><part-name>Voice</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>2</duration><lyric number="1"><text>V</text><elision> </elision><text>Bo</text></lyric></note>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>2</duration><lyric number="1"><text>V</text><elision>\u00A0</elision><text>Bo</text></lyric></note>
      <note><pitch><step>B</step><octave>4</octave></pitch><duration>2</duration><lyric number="1"><text>V</text><elision>_</elision><text>Bo</text></lyric></note>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration><lyric number="1"><text>V</text><elision/><text>Bo</text></lyric></note>
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><lyric number="1"><text>V</text><elision>
      </elision><text>Bo</text></lyric></note>
    </measure>
  </part>
</score-partwise>`;

		const once = serializer.serializeToString(parser.parseFromString(xml));
		const reparsed = parser.parseFromString(once);
		const twice = serializer.serializeToString(reparsed);

		expect(twice).toBe(once);
		expect(
			reparsed.score
				.getPart("P1")!
				.getMeasure("1")!
				.notes.map((note) => note.lyrics[0]!.child("elision")!.text),
		).toEqual([" ", "\u00A0", "_", null, null]);
	});

	it("exposes every verse attached to the note", () => {
		const note = noteWith(
			`<lyric number="1"><text>one</text></lyric><lyric number="2"><text>two</text></lyric>`,
		);
		expect(note.lyrics.map((lyric) => lyric.verse)).toEqual(["1", "2"]);
	});

	it("defaults verse to 1 and syllabic to null when omitted", () => {
		const [lyric] = noteWith(`<lyric><text>la</text></lyric>`).lyrics;
		expect(lyric!.verse).toBe("1");
		expect(lyric!.syllabic).toBeNull();
		expect(lyric!.extend).toBe(false);
	});
});
