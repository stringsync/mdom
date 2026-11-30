import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";

// A grand staff with a mid-measure clef change on the LOWER staff, written the
// only way MusicXML can write it: upper notes, <backup>, then an <attributes>
// carrying <clef number="2">, then the lower notes. That block belongs at beat 0,
// not at the measure's end, which is exactly what the next note's own
// measureBeat says (it has already rewound the backup). A second block trails the
// last note: that one is the courtesy clef before the barline.
const GRAND_STAFF = `<score-partwise><part id="P1"><measure number="1">
  <attributes><divisions>4</divisions><staves>2</staves>
    <clef number="1"><sign>G</sign><line>2</line></clef>
    <clef number="2"><sign>F</sign><line>4</line></clef>
  </attributes>
  <note><pitch><step>C</step><octave>5</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
  <note><pitch><step>D</step><octave>5</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
  <backup><duration>16</duration></backup>
  <attributes><clef number="2"><sign>C</sign><line>3</line></clef></attributes>
  <note><pitch><step>C</step><octave>3</octave></pitch><duration>8</duration><voice>2</voice><staff>2</staff></note>
  <note><pitch><step>E</step><octave>3</octave></pitch><duration>8</duration><voice>2</voice><staff>2</staff></note>
  <attributes><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
</measure></part></score-partwise>`;

describe("measure, mid-measure clef changes with onsets", () => {
	const measure = new MDOMParser()
		.parseFromString(GRAND_STAFF)
		.score.getPart("P1")!
		.getMeasure("1")!;

	it("places a change after a <backup> at the beat it sounds, not at the measure end", () => {
		expect(
			measure.clefChanges("2").map((change) => [change.beat, change.clef.sign]),
		).toEqual([
			[0, "C"],
			[4, "F"], // trailing block: the courtesy clef at the measure's end beat
		]);
	});

	it("excludes the measure own leading <attributes>, that is what getClef reads", () => {
		expect(measure.clefChanges("1")).toEqual([]);
		expect(measure.getClef("1")?.sign).toBe("G");
		expect(measure.getClef("2")?.sign).toBe("F");
	});

	it("reports the clef in effect at the end for the next measure to compare against", () => {
		expect(measure.clefAtEnd("2")?.sign).toBe("F");
		expect(measure.clefAtEnd("1")?.sign).toBe("G"); // never changed: the one it opened with
	});

	it("measures the beat its content runs out to, across voices", () => {
		expect(measure.endBeat).toBe(4);
	});
});

describe("measure, post-backup beat-0 opening clef", () => {
	it("returns a post-backup beat-0 clef from getClef when the leading block omits that staff", () => {
		const xml = `<score-partwise><part id="P1">
      <measure number="1">
        <attributes><divisions>4</divisions><staves>2</staves>
          <clef number="1"><sign>G</sign><line>2</line></clef>
        </attributes>
        <note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>16</duration></backup>
        <attributes><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
        <note><pitch><step>C</step><octave>3</octave></pitch><duration>16</duration><voice>2</voice><staff>2</staff></note>
      </measure>
      <measure number="2">
        <note><pitch><step>D</step><octave>5</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>16</duration></backup>
        <attributes><clef number="2"><sign>G</sign><line>2</line></clef></attributes>
        <note><pitch><step>D</step><octave>4</octave></pitch><duration>16</duration><voice>2</voice><staff>2</staff></note>
      </measure>
    </part></score-partwise>`;
		const part = new MDOMParser().parseFromString(xml).score.getPart("P1")!;
		const [first, second] = part.measures;
		expect(first!.getClef("1")?.sign).toBe("G");
		expect(first!.getClef("2")?.sign).toBe("F");
		expect(second!.getClef("1")?.sign).toBe("G");
		expect(second!.getClef("2")?.sign).toBe("G");
	});
});

describe("measure, mid-measure key, time, and staff-details changes", () => {
	const xml = `<score-partwise><part id="P1"><measure number="1">
    <attributes><divisions>4</divisions><staves>2</staves>
      <key><fifths>0</fifths></key>
      <time><beats>4</beats><beat-type>4</beat-type></time>
      <staff-details number="1"><staff-lines>5</staff-lines></staff-details>
    </attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
    <attributes>
      <key><fifths>2</fifths></key>
      <key number="2"><fifths>-1</fifths></key>
      <time><beats>3</beats><beat-type>4</beat-type></time>
      <time number="2"><beats>6</beats><beat-type>8</beat-type></time>
      <staff-details number="1"><staff-lines>3</staff-lines></staff-details>
      <staff-details><staff-size>80</staff-size></staff-details>
    </attributes>
    <note><pitch><step>D</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
    <attributes>
      <key><fifths>3</fifths></key>
      <time><beats>2</beats><beat-type>4</beat-type></time>
      <staff-details number="2"><staff-lines>1</staff-lines></staff-details>
    </attributes>
  </measure></part></score-partwise>`;
	const measure = new MDOMParser()
		.parseFromString(xml)
		.score.getPart("P1")!
		.getMeasure("1")!;

	it("reports mid-measure keyChanges with beats, honoring staff numbers and numberless keys", () => {
		expect(measure.getKey("1")?.fifths).toBe(0);
		expect(
			measure.keyChanges("1").map((change) => [change.beat, change.key.fifths]),
		).toEqual([
			[2, 2],
			[4, 3],
		]);
		expect(
			measure.keyChanges("2").map((change) => [change.beat, change.key.fifths]),
		).toEqual([
			[2, 2],
			[2, -1],
			[4, 3],
		]);
	});

	it("reports mid-measure timeChanges with beats, honoring staff numbers and numberless times", () => {
		expect(measure.getTime("1")?.beats).toBe("4");
		expect(
			measure
				.timeChanges("1")
				.map((change) => [
					change.beat,
					change.time.beats,
					change.time.beatType,
				]),
		).toEqual([
			[2, "3", "4"],
			[4, "2", "4"],
		]);
		expect(
			measure
				.timeChanges("2")
				.map((change) => [
					change.beat,
					change.time.beats,
					change.time.beatType,
				]),
		).toEqual([
			[2, "3", "4"],
			[2, "6", "8"],
			[4, "2", "4"],
		]);
	});

	it("reports mid-measure staffDetailsChanges with beats, honoring staff numbers and numberless blocks", () => {
		expect(measure.getStaffDetails("1")?.staffLines).toBe(5);
		expect(
			measure
				.staffDetailsChanges("1")
				.map((change) => [
					change.beat,
					change.staffDetails.staffLines,
					change.staffDetails.staffSize,
				]),
		).toEqual([
			[2, 3, null],
			[2, null, 80],
		]);
		expect(
			measure
				.staffDetailsChanges("2")
				.map((change) => [
					change.beat,
					change.staffDetails.staffLines,
					change.staffDetails.staffSize,
				]),
		).toEqual([
			[2, null, 80],
			[4, 1, null],
		]);
	});

	it("returns empty arrays for measures with no notes", () => {
		const empty = new MDOMParser()
			.parseFromString(
				`<score-partwise><part id="P1"><measure number="1">
          <attributes><key><fifths>1</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time><staff-details><staff-lines>4</staff-lines></staff-details></attributes>
        </measure></part></score-partwise>`,
			)
			.score.getPart("P1")!
			.getMeasure("1")!;
		expect(empty.keyChanges()).toEqual([]);
		expect(empty.timeChanges()).toEqual([]);
		expect(empty.staffDetailsChanges()).toEqual([]);
	});
});

describe("measure, post-backup beat-0 opening key and time", () => {
	it("returns numbered key and time after <backup> at beat 0 and carries them forward (43c shape)", () => {
		const xml = `<score-partwise><part id="P1">
      <measure number="1">
        <attributes><divisions>4</divisions><staves>2</staves>
          <key number="1"><fifths>0</fifths></key>
          <time><beats>4</beats><beat-type>4</beat-type></time>
          <clef number="1"><sign>G</sign><line>2</line></clef>
        </attributes>
        <note><pitch><step>F</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>16</duration></backup>
        <attributes>
          <key number="2"><fifths>2</fifths></key>
          <time number="2"><beats>3</beats><beat-type>4</beat-type></time>
          <clef number="2"><sign>F</sign><line>4</line></clef>
        </attributes>
        <note><pitch><step>B</step><octave>2</octave></pitch><duration>16</duration><voice>2</voice><staff>2</staff></note>
      </measure>
      <measure number="2">
        <note><pitch><step>G</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>16</duration></backup>
        <note><pitch><step>C</step><octave>3</octave></pitch><duration>16</duration><voice>2</voice><staff>2</staff></note>
      </measure>
    </part></score-partwise>`;
		const [first, second] = new MDOMParser()
			.parseFromString(xml)
			.score.getPart("P1")!.measures;
		expect(first!.getKey("1")?.fifths).toBe(0);
		expect(first!.getKey("2")?.fifths).toBe(2);
		expect(first!.getTime("1")?.beats).toBe("4");
		expect(first!.getTime("1")?.beatType).toBe("4");
		expect(first!.getTime("2")?.beats).toBe("3");
		expect(first!.getTime("2")?.beatType).toBe("4");
		expect(second!.getKey("1")?.fifths).toBe(0);
		expect(second!.getKey("2")?.fifths).toBe(2);
		expect(second!.getTime("1")?.beats).toBe("4");
		expect(second!.getTime("2")?.beats).toBe("3");
	});

	it("returns unnumbered key and time after <backup> at beat 0 for all staves and carries them forward (43j shape)", () => {
		const xml = `<score-partwise><part id="P1">
      <measure number="1">
        <attributes><divisions>1</divisions><staves>2</staves></attributes>
        <note><pitch><step>D</step><octave>4</octave></pitch><duration>3</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>3</duration></backup>
        <attributes>
          <key><fifths>2</fifths></key>
          <time><beats>3</beats><beat-type>4</beat-type></time>
          <clef><sign>F</sign><line>4</line></clef>
        </attributes>
        <note><pitch><step>B</step><octave>3</octave></pitch><duration>3</duration><voice>2</voice><staff>2</staff></note>
      </measure>
      <measure number="2">
        <note><pitch><step>E</step><octave>4</octave></pitch><duration>3</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>3</duration></backup>
        <note><pitch><step>A</step><octave>3</octave></pitch><duration>3</duration><voice>2</voice><staff>2</staff></note>
      </measure>
    </part></score-partwise>`;
		const [first, second] = new MDOMParser()
			.parseFromString(xml)
			.score.getPart("P1")!.measures;
		expect(first!.getKey("1")?.fifths).toBe(2);
		expect(first!.getKey("2")?.fifths).toBe(2);
		expect(first!.getTime("1")?.beats).toBe("3");
		expect(first!.getTime("1")?.beatType).toBe("4");
		expect(first!.getTime("2")?.beats).toBe("3");
		expect(first!.getTime("2")?.beatType).toBe("4");
		expect(first!.getClef("1")?.sign).toBe("F");
		expect(first!.getClef("2")).toBeNull();
		expect(second!.getKey("1")?.fifths).toBe(2);
		expect(second!.getKey("2")?.fifths).toBe(2);
		expect(second!.getTime("1")?.beats).toBe("3");
		expect(second!.getTime("2")?.beats).toBe("3");
	});

	it("lets a later beat-0 key or time override an earlier beat-0 declaration for that staff", () => {
		const xml = `<score-partwise><part id="P1">
      <measure number="1">
        <attributes><divisions>4</divisions><staves>2</staves>
          <key><fifths>0</fifths></key>
          <time><beats>4</beats><beat-type>4</beat-type></time>
        </attributes>
        <note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
        <backup><duration>16</duration></backup>
        <attributes>
          <key number="2"><fifths>-2</fifths></key>
          <time number="2"><beats>6</beats><beat-type>8</beat-type></time>
        </attributes>
        <note><pitch><step>C</step><octave>3</octave></pitch><duration>16</duration><voice>2</voice><staff>2</staff></note>
      </measure>
    </part></score-partwise>`;
		const measure = new MDOMParser()
			.parseFromString(xml)
			.score.getPart("P1")!
			.getMeasure("1")!;
		expect(measure.getKey("1")?.fifths).toBe(0);
		expect(measure.getKey("2")?.fifths).toBe(-2);
		expect(measure.getTime("1")?.beats).toBe("4");
		expect(measure.getTime("1")?.beatType).toBe("4");
		expect(measure.getTime("2")?.beats).toBe("6");
		expect(measure.getTime("2")?.beatType).toBe("8");
	});
});
