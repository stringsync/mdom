import { describe, expect, it } from "bun:test";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import { MusicXMLSerializer } from "./music-xml-serializer";
import type { Print } from "./print";

function printOf(inner: string): Print {
	return new MDOMParser()
		.parseFromString(
			`<score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
       <part id="P1"><measure number="1"><print>${inner}</print></measure></part></score-partwise>`,
		)
		.score.getPart("P1")!
		.getMeasure("1")!.print!;
}

function tags(print: Print): string[] {
	return print.childrenOfType(MElement).map((child) => child.tag);
}

describe("print layout children", () => {
	it("reads the measure distance and the mid-score part name displays", () => {
		const print = printOf(`
      <measure-layout><measure-distance>42.5</measure-distance></measure-layout>
      <part-name-display print-object="yes"><display-text>Flute </display-text><accidental-text>flat</accidental-text></part-name-display>
      <part-abbreviation-display><display-text font-style="italic">Fl.</display-text></part-abbreviation-display>`);
		expect(print.measureDistance).toBe(42.5);
		expect(print.partNameDisplay).toEqual({
			printObject: "yes",
			runs: [
				{ kind: "display-text", text: "Flute ", format: {} },
				{ kind: "accidental-text", text: "flat", format: {} },
			],
		});
		expect(print.partAbbreviationDisplay).toEqual({
			printObject: null,
			runs: [
				{
					kind: "display-text",
					text: "Fl.",
					format: { "font-style": "italic" },
				},
			],
		});
	});

	it("is null when the children are absent or the distance is not a number", () => {
		expect(printOf("").measureDistance).toBeNull();
		expect(printOf("").partNameDisplay).toBeNull();
		expect(printOf("").partAbbreviationDisplay).toBeNull();
		expect(
			printOf(
				"<measure-layout><measure-distance>wide</measure-distance></measure-layout>",
			).measureDistance,
		).toBeNull();
	});

	it("writes them in schema order and round-trips", () => {
		const document = MDocument.empty();
		const measure = document.score.addPart({ id: "P1" }).addMeasure();
		const print = measure.getOrCreatePrint();
		print.setPartAbbreviationDisplay({
			runs: [{ kind: "display-text", text: "Ob." }],
		});
		print.setMeasureNumbering({ value: "system" });
		print.setPartNameDisplay({
			printObject: "no",
			runs: [{ kind: "display-text", text: "Oboe" }],
		});
		print.setMeasureDistance(30);
		print.getOrCreateSystemLayout();
		expect(tags(print)).toEqual([
			"system-layout",
			"measure-layout",
			"measure-numbering",
			"part-name-display",
			"part-abbreviation-display",
		]);

		const xml = new MusicXMLSerializer().serializeToString(document);
		const reread = new MDOMParser().parseFromString(xml).score.getPart("P1")!
			.measures[0]!.print!;
		expect(reread.measureDistance).toBe(30);
		expect(reread.partNameDisplay).toEqual({
			printObject: "no",
			runs: [{ kind: "display-text", text: "Oboe", format: {} }],
		});
		expect(reread.partAbbreviationDisplay?.runs[0]?.text).toBe("Ob.");
	});

	it("replaces and removes them, dropping an emptied measure-layout", () => {
		const print = printOf(`
      <measure-layout><measure-distance>10</measure-distance></measure-layout>
      <part-name-display><display-text>Old</display-text></part-name-display>`);
		print.setMeasureDistance(20);
		expect(print.measureDistance).toBe(20);
		print.setPartNameDisplay({ runs: [{ kind: "display-text", text: "New" }] });
		expect(print.partNameDisplay?.runs.map((run) => run.text)).toEqual(["New"]);

		print.setMeasureDistance(null);
		print.setPartNameDisplay(null);
		print.setPartAbbreviationDisplay(null);
		expect(tags(print)).toEqual([]);
		expect(() => print.setMeasureDistance(Number.NaN)).toThrow("finite");
	});
});
