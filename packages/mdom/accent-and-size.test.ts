import { describe, expect, it } from "bun:test";
import { MDOMParser } from "./m-dom-parser";
import type { Note, SymbolSize } from "./note";

function noteWith(inner: string): Note {
	return new MDOMParser()
		.parseFromString(
			`<score-partwise><part id="P1"><measure number="1">
       <note><pitch><step>F</step><octave>5</octave></pitch><duration>4</duration>${inner}</note>
     </measure></part></score-partwise>`,
		)
		.score.getPart("P1")!
		.getMeasure("1")!.notes[0]!;
}

function marks(inner: string) {
	return noteWith(
		`<notations><articulations>${inner}</articulations></notations>`,
	).articulationMarks;
}

describe("Accidental.size", () => {
	it("reads each symbol size and is null when unstated or unknown", () => {
		const sizes: SymbolSize[] = ["full", "cue", "grace-cue", "large"];
		expect(
			sizes.map(
				(size) =>
					noteWith(`<accidental size="${size}">flat</accidental>`).accidental!
						.size,
			),
		).toEqual(sizes);
		expect(
			noteWith("<accidental>flat</accidental>").accidental!.size,
		).toBeNull();
		expect(
			noteWith(`<accidental size="75">flat</accidental>`).accidental!.size,
		).toBeNull();
	});

	it("sets and removes the size", () => {
		const accidental = noteWith("<accidental>sharp</accidental>").accidental!;
		accidental.setSize("cue");
		expect(accidental.getAttribute("size")).toBe("cue");
		accidental.setSize(null);
		expect(accidental.getAttribute("size")).toBeNull();
	});
});

describe("Articulation.strongAccentType", () => {
	it("reads a marcato's direction, null when unstated or on another mark", () => {
		const [down, plain, accent] = marks(
			`<strong-accent type="down"/><strong-accent/><accent/>`,
		);
		expect(down!.strongAccentType).toBe("down");
		expect(plain!.strongAccentType).toBeNull();
		expect(accent!.strongAccentType).toBeNull();
	});

	it("sets and removes the direction, refusing other marks", () => {
		const [marcato, accent] = marks(`<strong-accent/><accent/>`);
		marcato!.setStrongAccentType("up");
		expect(marcato!.strongAccentType).toBe("up");
		marcato!.setStrongAccentType(null);
		expect(marcato!.getAttribute("type")).toBeNull();
		expect(() => accent!.setStrongAccentType("down")).toThrow(
			"no strong-accent type",
		);
	});
});
