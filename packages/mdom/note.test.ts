import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";

describe("Note", () => {
	const parser = new MDOMParser();
	const notes =
		parser.parseFromString(sampleXml()).score?.getPart("P1")?.getMeasure("1")
			?.notes ?? [];

	it("lists every note in the measure", () => {
		expect(notes.length).toBe(2);
	});

	it("reads a pitched note", () => {
		const note = notes[0];
		expect(note?.isRest).toBe(false);
		expect(note?.pitch?.step).toBe("C");
		expect(note?.pitch?.alter).toBe(1);
		expect(note?.pitch?.octave).toBe(4);
		expect(note?.duration).toBe(4);
		expect(note?.type).toBe("quarter");
	});

	it("reads a rest as a note with no pitch", () => {
		const rest = notes[1];
		expect(rest?.isRest).toBe(true);
		expect(rest?.isMeasureRest).toBe(false);
		expect(rest?.pitch).toBeNull();
	});

	it('distinguishes whole-measure rests (<rest measure="yes">) from ordinary rests and notes', () => {
		const xml = `<score-partwise><part id="P1"><measure number="1">
      <note><rest measure="yes"/><duration>16</duration></note>
      <note><rest measure="no"/><duration>4</duration></note>
      <note><rest/><duration>4</duration></note>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>
    </measure></part></score-partwise>`;
		const [wholeMeasure, explicitNo, plainRest, pitched] = new MDOMParser()
			.parseFromString(xml)
			.score.getPart("P1")!
			.getMeasure("1")!.notes;
		expect(wholeMeasure!.isRest).toBe(true);
		expect(wholeMeasure!.isMeasureRest).toBe(true);
		expect(explicitNo!.isMeasureRest).toBe(false);
		expect(plainRest!.isMeasureRest).toBe(false);
		expect(pitched!.isMeasureRest).toBe(false);
	});

	it("reads articulations, stem, and time-modification (absent → [] / null)", () => {
		const marked = `<score-partwise><part id="P1"><measure number="1">
      <note>
        <pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>eighth</type>
        <stem>up</stem>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
        <notations><articulations><staccato/><accent/></articulations></notations>
      </note>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure></part></score-partwise>`;
		const [fancy, plain] = new MDOMParser()
			.parseFromString(marked)
			.score.getPart("P1")!
			.getMeasure("1")!.notes;
		expect(fancy!.articulations).toEqual(["staccato", "accent"]);
		expect(fancy!.stem).toBe("up");
		expect(fancy!.timeModification).toEqual({
			actual: 3,
			normal: 2,
			normalType: null,
			normalDots: 0,
		});
		expect(plain!.articulations).toEqual([]);
		expect(plain!.stem).toBeNull();
		const noneStem = `<score-partwise><part id="P1"><measure number="1">
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type><stem>none</stem></note>
    </measure></part></score-partwise>`;
		expect(
			new MDOMParser()
				.parseFromString(noneStem)
				.score.getPart("P1")!
				.getMeasure("1")!.notes[0]!.stem,
		).toBe("none");
		expect(plain!.timeModification).toBeNull();
	});

	it("counts augmentation dots, 0 when none", () => {
		const dotted = `<score-partwise><part id="P1"><measure number="1">
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>7</duration><type>quarter</type><dot/><dot/></note>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure></part></score-partwise>`;
		const [doubleDotted, plain] = new MDOMParser()
			.parseFromString(dotted)
			.score.getPart("P1")!
			.getMeasure("1")!.notes;
		expect(doubleDotted!.dots).toBe(2);
		expect(plain!.dots).toBe(0);
	});
});

describe("Note spanner numbers", () => {
	const note = "<note><rest/><duration>4</duration><type>quarter</type></note>";
	const xml = `<score-partwise><part-list><score-part id="P1"><part-name>M</part-name></score-part></part-list><part id="P1"><measure number="1">${note.repeat(41)}</measure></part></score-partwise>`;

	it("reuses numbers across 20 sequential slurs, within 1-16", () => {
		const notes =
			new MDOMParser()
				.parseFromString(xml)
				.score?.getPart("P1")
				?.getMeasure("1")?.notes ?? [];
		Array.from({ length: 20 }, (_unused, index) =>
			notes[index * 2]!.addSlur(notes[index * 2 + 1]!),
		);
		const numbers = notes.flatMap((each) =>
			each.slurs.map((slur) => slur.number),
		);
		expect(new Set(numbers)).toEqual(new Set(["1"]));
	});

	it("gives overlapping slurs distinct numbers", () => {
		const notes =
			new MDOMParser()
				.parseFromString(xml)
				.score?.getPart("P1")
				?.getMeasure("1")?.notes ?? [];
		const outer = notes[0]!.addSlur(notes[5]!);
		const inner = notes[2]!.addSlur(notes[3]!);
		expect(outer.number).not.toBe(inner.number);
	});
});

function sampleXml() {
	return `<score-partwise>
  <part-list>
    <score-part id="P1">
      <part-name>Music</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <note>
        <pitch>
          <step>C</step>
          <alter>1</alter>
          <octave>4</octave>
        </pitch>
        <duration>4</duration>
        <type>quarter</type>
      </note>
      <note>
        <rest/>
        <duration>4</duration>
        <type>quarter</type>
      </note>
    </measure>
  </part>
</score-partwise>`;
}
