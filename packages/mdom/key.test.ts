import { describe, expect, it } from "bun:test";
import { buildKey } from "./key";
import { MDOMParser } from "./m-dom-parser";

// Eb major (3 flats), declared once in m1. m2 never restates it.
const SAMPLE = `<score-partwise>
  <part id="P1">
    <measure number="1">
      <attributes><key><fifths>-3</fifths><mode>major</mode></key></attributes>
      <note><pitch><step>E</step><alter>-1</alter><octave>4</octave></pitch><duration>4</duration></note>
    </measure>
    <measure number="2">
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration></note>
    </measure>
  </part>
</score-partwise>`;

describe("Key", () => {
	const part = new MDOMParser().parseFromString(SAMPLE).score.getPart("P1")!;

	it("reads fifths and mode, and derives the tonic", () => {
		const key = part.getMeasure("1")!.getKey()!;
		expect(key.fifths).toBe(-3);
		expect(key.mode).toBe("major");
		expect(key.rootNote).toBe("Eb");
	});

	it("carries the key into a later measure that never declares one", () => {
		// m2 has no <key> of its own; key() returns the one still in effect, so the
		// caller never walks backwards through earlier measures itself.
		const key = part.getMeasure("2")!.getKey()!;
		expect(key.fifths).toBe(-3);
		expect(key.rootNote).toBe("Eb");
	});

	it("derives the true tonic for all seven church modes with no sharps or flats", () => {
		expect(buildKey({ fifths: 0, mode: "ionian" }).rootNote).toBe("C");
		expect(buildKey({ fifths: 0, mode: "dorian" }).rootNote).toBe("D");
		expect(buildKey({ fifths: 0, mode: "phrygian" }).rootNote).toBe("E");
		expect(buildKey({ fifths: 0, mode: "lydian" }).rootNote).toBe("F");
		expect(buildKey({ fifths: 0, mode: "mixolydian" }).rootNote).toBe("G");
		expect(buildKey({ fifths: 0, mode: "aeolian" }).rootNote).toBe("A");
		expect(buildKey({ fifths: 0, mode: "locrian" }).rootNote).toBe("B");
	});

	it("derives church mode tonics across sharp and flat signatures including extremes", () => {
		expect(buildKey({ fifths: 2, mode: "dorian" }).rootNote).toBe("E");
		expect(buildKey({ fifths: 2, mode: "phrygian" }).rootNote).toBe("F#");
		expect(buildKey({ fifths: 2, mode: "lydian" }).rootNote).toBe("G");
		expect(buildKey({ fifths: 2, mode: "mixolydian" }).rootNote).toBe("A");
		expect(buildKey({ fifths: 2, mode: "aeolian" }).rootNote).toBe("B");
		expect(buildKey({ fifths: 2, mode: "locrian" }).rootNote).toBe("C#");

		expect(buildKey({ fifths: -1, mode: "ionian" }).rootNote).toBe("F");
		expect(buildKey({ fifths: -1, mode: "dorian" }).rootNote).toBe("G");
		expect(buildKey({ fifths: -1, mode: "phrygian" }).rootNote).toBe("A");
		expect(buildKey({ fifths: -1, mode: "lydian" }).rootNote).toBe("Bb");
		expect(buildKey({ fifths: -1, mode: "mixolydian" }).rootNote).toBe("C");
		expect(buildKey({ fifths: -1, mode: "aeolian" }).rootNote).toBe("D");
		expect(buildKey({ fifths: -1, mode: "locrian" }).rootNote).toBe("E");

		expect(buildKey({ fifths: -7, mode: "lydian" }).rootNote).toBe("Fb");
		expect(buildKey({ fifths: -7, mode: "locrian" }).rootNote).toBe("Bb");
		expect(buildKey({ fifths: 7, mode: "mixolydian" }).rootNote).toBe("G#");
		expect(buildKey({ fifths: 7, mode: "dorian" }).rootNote).toBe("D#");
		expect(buildKey({ fifths: 7, mode: "minor" }).rootNote).toBe("A#");
		expect(buildKey({ fifths: 7, mode: "phrygian" }).rootNote).toBe("E#");
		expect(buildKey({ fifths: 7, mode: "locrian" }).rootNote).toBe("B#");
	});

	it("preserves major fallback for omitted, none, or unknown modes and null out of range", () => {
		expect(buildKey({ fifths: 1 }).rootNote).toBe("G");
		expect(buildKey({ fifths: -2, mode: "none" }).rootNote).toBe("Bb");
		expect(buildKey({ fifths: 3, mode: "custom" }).rootNote).toBe("A");
		expect(buildKey({ fifths: -8, mode: "major" }).rootNote).toBeNull();
		expect(buildKey({ fifths: 8, mode: "dorian" }).rootNote).toBeNull();
	});
});
