import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";
import type { Measure } from "./measure";

describe("staveCount without <staves>", () => {
	const build = (inner: string): Measure =>
		new MDOMParser()
			.parseFromString(
				`<score-partwise><part id="P1"><measure number="1">${inner}</measure></part></score-partwise>`,
			)
			.score.getPart("P1")!.measures[0]!;

	it("counts the highest numbered clef", () => {
		const measure = build(
			`<attributes><clef number="1"><sign>G</sign></clef><clef number="2"><sign>F</sign></clef></attributes>`,
		);
		expect(measure.staveCount).toBe(2);
		expect(measure.part.staveCount).toBe(2);
	});

	it("counts notes on staff 2 with no clef", () => {
		const measure = build(
			`<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><staff>2</staff></note>`,
		);
		expect(measure.part.staveCount).toBe(2);
	});

	it("is 1 for a single staff", () => {
		expect(
			build(`<attributes><clef><sign>G</sign></clef></attributes>`).staveCount,
		).toBe(1);
	});

	it("treats a lone numbered clef with no <staves>, staff 1 clef, or note <staff> as a single staff", () => {
		const doc = new MDOMParser().parseFromString(`<score-partwise>
			<part id="P1">
				<measure number="2">
					<attributes>
						<divisions>256</divisions>
						<key><fifths>0</fifths></key>
						<time><beats>3</beats><beat-type>4</beat-type></time>
						<clef number="2"><sign>F</sign><line>4</line></clef>
						<staff-details number="1" print-object="no" />
						<staff-details number="2" print-object="yes" />
					</attributes>
					<note><pitch><step>C</step><octave>3</octave></pitch><duration>768</duration><voice>1</voice></note>
				</measure>
				<measure number="3">
					<note><pitch><step>E</step><octave>3</octave></pitch><duration>768</duration><voice>1</voice></note>
				</measure>
				<measure number="4">
					<attributes>
						<staff-details number="1" print-object="no" />
						<staff-details number="2" print-object="yes" />
					</attributes>
					<note><pitch><step>G</step><octave>3</octave></pitch><duration>768</duration><voice>1</voice></note>
				</measure>
			</part>
		</score-partwise>`);
		const part = doc.score.getPart("P1")!;
		const [m2, m3, m4] = part.measures;

		expect(part.staveCount).toBe(1);
		expect(m2!.staveCount).toBe(1);
		expect(m3!.staveCount).toBe(1);
		expect(m4!.staveCount).toBe(1);

		expect(m2!.getClef()?.sign).toBe("F");
		expect(m2!.getClef()?.line).toBe(4);
		expect(m2!.getClef("1")?.sign).toBe("F");
		expect(m2!.getClef("2")).toBeNull();
		expect(m3!.getClef("1")?.sign).toBe("F");
		expect(m3!.getClef("2")).toBeNull();
		expect(m2!.notes[0]!.clef?.sign).toBe("F");
		expect(m3!.notes[0]!.clef?.sign).toBe("F");

		expect(m2!.getStaffDetails("1")?.printObject).toBe(true);
		expect(m3!.getStaffDetails("1")?.printObject).toBe(true);
		expect(m4!.getStaffDetails("1")?.printObject).toBe(true);
		expect(m2!.getStaffDetails("2")).toBeNull();

		const rawClef = m2!.child("attributes")!.child("clef")!;
		expect(rawClef.getAttribute("number")).toBe("2");
		expect(
			m2!
				.child("attributes")!
				.childrenNamed("staff-details")
				.map((el) => [
					el.getAttribute("number"),
					el.getAttribute("print-object"),
				]),
		).toEqual([
			["1", "no"],
			["2", "yes"],
		]);
	});

	it("follows mid-measure clef and staff-details changes on the lone numbered staff", () => {
		const measure = build(`
			<attributes>
				<divisions>1</divisions>
				<clef number="2"><sign>F</sign><line>4</line></clef>
				<staff-details number="2"><staff-lines>4</staff-lines></staff-details>
			</attributes>
			<note><pitch><step>C</step><octave>3</octave></pitch><duration>1</duration><voice>1</voice></note>
			<attributes>
				<clef number="2"><sign>G</sign><line>2</line></clef>
				<staff-details number="2" print-object="no" />
			</attributes>
			<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice></note>
		`);
		expect(measure.staveCount).toBe(1);
		expect(measure.getClef("1")?.sign).toBe("F");
		expect(measure.getStaveLines("1")).toBe(4);
		expect(measure.notes[0]!.staveLines).toBe(4);
		expect(measure.clefChanges("1").map((change) => change.clef.sign)).toEqual([
			"G",
		]);
		expect(measure.clefChanges("2")).toEqual([]);
		expect(
			measure
				.staffDetailsChanges("1")
				.map((change) => change.staffDetails.printObject),
		).toEqual([false]);
		expect(measure.staffDetailsChanges("2")).toEqual([]);
		expect(measure.notes[1]!.clef?.sign).toBe("G");
	});

	it("keeps two staves when staff 1 also has an unnumbered clef", () => {
		const measure = build(
			`<attributes><clef><sign>G</sign></clef><clef number="2"><sign>F</sign></clef></attributes>`,
		);
		expect(measure.part.staveCount).toBe(2);
		expect(measure.staveCount).toBe(2);
		expect(measure.getClef("1")?.sign).toBe("G");
		expect(measure.getClef("2")?.sign).toBe("F");
	});

	it("keeps two staves when a note carries <staff> alongside <clef number='2'>", () => {
		const measure = build(
			`<attributes><clef number="2"><sign>F</sign></clef></attributes>
			<note><pitch><step>C</step><octave>3</octave></pitch><duration>1</duration><staff>2</staff></note>`,
		);
		expect(measure.part.staveCount).toBe(2);
		expect(measure.staveCount).toBe(2);
		expect(measure.getClef("1")).toBeNull();
		expect(measure.getClef("2")?.sign).toBe("F");
	});

	it("keeps two staves when <staves>2</staves> is declared with only <clef number='2'>", () => {
		const measure = build(
			`<attributes><staves>2</staves><clef number="2"><sign>F</sign></clef></attributes>`,
		);
		expect(measure.part.staveCount).toBe(2);
		expect(measure.staveCount).toBe(2);
		expect(measure.getClef("1")).toBeNull();
		expect(measure.getClef("2")?.sign).toBe("F");
	});

	it("keeps multi-staff count when multiple distinct clefs > 1 are present", () => {
		const measure = build(
			`<attributes><clef number="2"><sign>F</sign></clef><clef number="3"><sign>C</sign></clef></attributes>`,
		);
		expect(measure.part.staveCount).toBe(3);
		expect(measure.getClef("1")).toBeNull();
		expect(measure.getClef("2")?.sign).toBe("F");
		expect(measure.getClef("3")?.sign).toBe("C");
	});
});
