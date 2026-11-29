import { describe, expect, it } from "bun:test";
import { type Barline, buildBarline } from "./barline";
import { MDOMParser } from "./m-dom-parser";
import type { Measure } from "./measure";

function measureWith(inner: string): Measure {
	return new MDOMParser()
		.parseFromString(
			`<score-partwise><part id="P1"><measure number="1">
       <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>${inner}</measure></part></score-partwise>`,
		)
		.score.getPart("P1")!
		.getMeasure("1")!;
}

describe("Barline", () => {
	it("reads bar style and repeat direction through Measure.barlines", () => {
		const [barline] = measureWith(
			`<barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>`,
		).barlines;
		expect(barline!.location).toBe("right");
		expect(barline!.barStyle).toBe("light-heavy");
		expect(barline!.repeat).toBe("backward");
	});

	it("defaults location to right and leaves a plain barline repeatless", () => {
		const [barline] = measureWith(
			`<barline><bar-style>regular</bar-style></barline>`,
		).barlines;
		expect(barline!.location).toBe("right");
		expect(barline!.repeat).toBeNull();
	});

	it("exposes both edges when a measure opens and closes a repeat", () => {
		const measure = measureWith(
			`<barline location="left"><repeat direction="forward"/></barline>` +
				`<barline location="right"><repeat direction="backward"/></barline>`,
		);
		expect(measure.barlines.map((barline) => barline.location)).toEqual([
			"left",
			"right",
		]);
		expect(measure.barlines.map((barline) => barline.repeat)).toEqual([
			"forward",
			"backward",
		]);
	});

	it("reads a volta ending, keeping its number a raw list string, null when absent", () => {
		const [voltaStart] = measureWith(
			`<barline location="left"><ending number="1,2" type="start"/></barline>`,
		).barlines;
		expect(voltaStart!.ending).toEqual({
			type: "start",
			number: "1,2",
			numbers: [1, 2],
			text: "1,2",
			system: null,
		});
		const [plain] = measureWith(
			`<barline location="right"><repeat direction="backward"/></barline>`,
		).barlines;
		expect(plain!.ending).toBeNull();
	});

	it("reads ending system attribute and custom inner label text", () => {
		const [onlyTop] = measureWith(
			`<barline location="left"><ending number="1, 2" type="start" system="only-top">1st &amp; 2nd time</ending></barline>`,
		).barlines;
		expect(onlyTop!.ending).toEqual({
			type: "start",
			number: "1, 2",
			numbers: [1, 2],
			text: "1st & 2nd time",
			system: "only-top",
		});

		const [alsoTop] = measureWith(
			`<barline location="left"><ending number="2" type="start" system="also-top"/></barline>`,
		).barlines;
		expect(alsoTop!.ending?.system).toBe("also-top");

		const [none] = measureWith(
			`<barline location="left"><ending number="3" type="start" system="none"/></barline>`,
		).barlines;
		expect(none!.ending?.system).toBe("none");
	});

	it("reads the repeat times count as a number, null without a times attribute", () => {
		const [thrice] = measureWith(
			`<barline location="right"><repeat direction="backward" times="3"/></barline>`,
		).barlines;
		expect(thrice!.repeatTimes).toBe(3);
		const [untimed] = measureWith(
			`<barline location="right"><repeat direction="backward"/></barline>`,
		).barlines;
		expect(untimed!.repeatTimes).toBeNull();
	});

	it("reads after-jump as true only for yes, false when no, absent, or without a repeat", () => {
		const afterJump = (xml: string) => measureWith(xml).barlines[0]!.afterJump;
		expect(
			afterJump(
				`<barline><repeat direction="backward" after-jump="yes"/></barline>`,
			),
		).toBe(true);
		expect(
			afterJump(
				`<barline><repeat direction="backward" after-jump="no"/></barline>`,
			),
		).toBe(false);
		expect(afterJump(`<barline><repeat direction="backward"/></barline>`)).toBe(
			false,
		);
		expect(
			afterJump(`<barline><bar-style>light-light</bar-style></barline>`),
		).toBe(false);
	});

	it("writes after-jump on a repeat only when the spec sets it", () => {
		const repeatOf = (barline: Barline) => barline.child("repeat")!;
		const yes = buildBarline({
			repeat: { direction: "backward", afterJump: true },
		});
		expect(repeatOf(yes).getAttribute("after-jump")).toBe("yes");
		expect(yes.afterJump).toBe(true);
		const no = buildBarline({
			repeat: { direction: "backward", afterJump: false },
		});
		expect(repeatOf(no).getAttribute("after-jump")).toBe("no");
		const unset = buildBarline({ repeat: { direction: "backward" } });
		expect(repeatOf(unset).getAttribute("after-jump")).toBeNull();
	});
});
