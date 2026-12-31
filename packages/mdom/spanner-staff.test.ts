import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";

describe("spanner, same-staff preference between voice and recency", () => {
	it("pairs a voice-changing slur on its own staff when the other staff reuses the number", () => {
		const xml = `<score-partwise><part id="P1">
  <measure number="1">
    <attributes><divisions>4</divisions><staves>2</staves></attributes>
    <note><pitch><step>G</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff>
      <notations><slur type="start" number="1"/></notations></note>
    <note><pitch><step>A</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
    <backup><duration>16</duration></backup>
    <note><pitch><step>C</step><octave>3</octave></pitch><duration>16</duration><voice>5</voice><staff>2</staff></note>
  </measure>
  <measure number="2">
    <note><pitch><step>G</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff></note>
    <backup><duration>16</duration></backup>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration><voice>2</voice><staff>1</staff></note>
    <note><pitch><step>D</step><octave>4</octave></pitch><duration>8</duration><voice>2</voice><staff>1</staff>
      <notations><slur type="stop" number="1"/></notations></note>
    <backup><duration>16</duration></backup>
    <note><pitch><step>C</step><octave>3</octave></pitch><duration>8</duration><voice>5</voice><staff>2</staff>
      <notations><slur type="start" number="1"/></notations></note>
    <note><pitch><step>E</step><octave>3</octave></pitch><duration>8</duration><voice>5</voice><staff>2</staff>
      <notations><slur type="stop" number="1"/></notations></note>
  </measure>
</part></score-partwise>`;

		const part = new MDOMParser().parseFromString(xml).score.getPart("P1")!;
		const rhStart = part.getMeasure("1")!.notes[0]!.slurs[0]!;
		const [, , rhStopNote, lhStartNote, lhStopNote] =
			part.getMeasure("2")!.notes;
		const rhStop = rhStopNote!.slurs[0]!;
		const lhStart = lhStartNote!.slurs[0]!;
		const lhStop = lhStopNote!.slurs[0]!;

		expect(rhStart.partner).toBe(rhStop);
		expect(rhStop.partner).toBe(rhStart);
		expect(lhStart.partner).toBe(lhStop);
		expect(lhStop.partner).toBe(lhStart);
	});

	it("still pairs a real cross-staff slur when no opener shares the closer's staff", () => {
		const xml = `<score-partwise><part id="P1">
  <measure number="1">
    <attributes><divisions>4</divisions><staves>2</staves></attributes>
    <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff></note>
    <note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff>
      <notations><slur type="stop" number="1"/></notations></note>
    <backup><duration>8</duration></backup>
    <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>2</voice><staff>2</staff>
      <notations><slur type="start" number="1"/></notations></note>
  </measure>
</part></score-partwise>`;

		const part = new MDOMParser().parseFromString(xml).score.getPart("P1")!;
		const [, upperStopNote, lowerStartNote] = part.getMeasure("1")!.notes;
		const start = lowerStartNote!.slurs[0]!;
		const stop = upperStopNote!.slurs[0]!;

		expect(start.partner).toBe(stop);
		expect(stop.partner).toBe(start);
	});

	it("prefers a same-voice cross-staff opener over a different-voice same-staff opener", () => {
		const xml = `<score-partwise><part id="P1">
  <measure number="1">
    <attributes><divisions>4</divisions><staves>2</staves></attributes>
    <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><staff>2</staff>
      <notations><slur type="start" number="1"/></notations></note>
    <note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><staff>1</staff>
      <notations><slur type="stop" number="1"/></notations></note>
    <backup><duration>8</duration></backup>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>2</voice><staff>1</staff>
      <notations><slur type="start" number="1"/></notations></note>
    <note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>2</voice><staff>1</staff>
      <notations><slur type="stop" number="1"/></notations></note>
  </measure>
</part></score-partwise>`;

		const part = new MDOMParser().parseFromString(xml).score.getPart("P1")!;
		const [v1StartNote, v1StopNote, v2StartNote, v2StopNote] =
			part.getMeasure("1")!.notes;

		expect(v1StartNote!.slurs[0]!.partner).toBe(v1StopNote!.slurs[0]!);
		expect(v2StartNote!.slurs[0]!.partner).toBe(v2StopNote!.slurs[0]!);
	});

	it("still lets a more recent opener on the same staff supersede a stale unclosed start", () => {
		const xml = `<score-partwise><part id="P1">
  <measure number="1">
    <attributes><divisions>4</divisions><staves>2</staves></attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><staff>1</staff>
      <notations><slur type="start" number="1"/></notations></note>
  </measure>
  <measure number="2">
    <note><pitch><step>E</step><octave>4</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff>
      <notations><slur type="start" number="1"/></notations></note>
    <note><pitch><step>F</step><octave>4</octave></pitch><duration>8</duration><voice>2</voice><staff>1</staff>
      <notations><slur type="stop" number="1"/></notations></note>
  </measure>
</part></score-partwise>`;

		const part = new MDOMParser().parseFromString(xml).score.getPart("P1")!;
		const staleStart = part.getMeasure("1")!.notes[0]!.slurs[0]!;
		const [recentStartNote, stopNote] = part.getMeasure("2")!.notes;

		expect(recentStartNote!.slurs[0]!.partner).toBe(stopNote!.slurs[0]!);
		expect(stopNote!.slurs[0]!.partner).toBe(recentStartNote!.slurs[0]!);
		expect(staleStart.partner).toBeNull();
	});
});
