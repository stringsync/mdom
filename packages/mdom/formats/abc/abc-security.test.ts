import { describe, expect, it } from "bun:test";
import { schemaErrors } from "../../music-xml-schema";
import { AbcParser } from "./abc-parser";

describe("AbcParser security and DoS guards", () => {
	const parser = new AbcParser();

	it("enforces maxInputBytes across parseFromString, parseFromBytes, and parseFromBlob", async () => {
		const abc = `X:1\nM:4/4\nK:C\n${"CDEF | ".repeat(30)}`;

		expect(() => parser.parseFromString(abc, { maxInputBytes: 64 })).toThrow(
			/maximum allowed size/,
		);

		// Bytes check runs before UTF-8 decoding even on invalid bytes.
		const oversizedInvalidBytes = new Uint8Array(128).fill(0xff);
		expect(() =>
			parser.parseFromBytes(oversizedInvalidBytes, { maxInputBytes: 64 }),
		).toThrow(/maximum allowed size/);

		await expect(
			parser.parseFromBlob(new Blob([abc]), { maxInputBytes: 64 }),
		).rejects.toThrow(/maximum allowed size/);
	});

	it("enforces maxLineLength on raw and continued lines", () => {
		const longLine = `X:1\nK:C\n${"C".repeat(200)} |`;
		expect(() =>
			parser.parseFromString(longLine, { maxLineLength: 100 }),
		).toThrow(/exceeds maximum length/);

		const continuedLine = [
			"X:1",
			"K:C",
			`${"C".repeat(60)}\\`,
			`${"D".repeat(60)} |`,
		].join("\n");
		expect(() =>
			parser.parseFromString(continuedLine, { maxLineLength: 100 }),
		).toThrow(/exceeds maximum length/);
	});

	it.each([
		"%%abc-include /etc/passwd\nX:1\nK:C\nCDEF |",
		"%%ABC-INCLUDE https://evil.example/payload.abc\nX:1\nK:C\nCDEF |",
		"X:1\nI:abc-include ../secret.abc\nK:C\nCDEF |",
		"X:1\nK:C\nCDEF [I:abc-include /etc/hosts] |",
	])("forbids abc-include even when unsupported is omit (%s)", (input) => {
		expect(() =>
			parser.parseFromString(input, { unsupported: "omit" }),
		).toThrow(/abc-include.*forbidden/i);
	});

	it("forbids recursive and chained m: / U: macros and caps macro definitions and expanded chars", () => {
		const selfRecursive = ["X:1", "m: ~g2 = ~g2 ~g2", "K:C", "~g2 |"].join(
			"\n",
		);
		expect(() => parser.parseFromString(selfRecursive)).toThrow(/Recursive/i);

		const chained = [
			"X:1",
			"m: ~a = CDEF",
			"m: ~b = ~a ~a",
			"K:C",
			"~b |",
		].join("\n");
		expect(() => parser.parseFromString(chained)).toThrow(/Recursive/i);

		const recursiveUserSymbol = ["X:1", "U: H = HH", "K:C", "HC |"].join("\n");
		expect(() => parser.parseFromString(recursiveUserSymbol)).toThrow(
			/Recursive/i,
		);

		const manyMacros = [
			"X:1",
			"m: ~a = C",
			"m: ~b = D",
			"m: ~c = E",
			"K:C",
			"C |",
		].join("\n");
		expect(() =>
			parser.parseFromString(manyMacros, { maxMacroDefinitions: 2 }),
		).toThrow(/macro definition limit/i);

		// Amplification cap: non-recursive macro invoked repeatedly exceeds maxMacroExpandedChars.
		const amplified = [
			"X:1",
			"m: ~x = CDEFGABc",
			"K:C",
			`${"~x".repeat(20)} |`,
		].join("\n");
		expect(() =>
			parser.parseFromString(amplified, { maxMacroExpandedChars: 64 }),
		).toThrow(/macro expansion exceeded limit/i);

		// Legitimate bounded non-recursive U: and m: still parse cleanly.
		const validMacro = [
			"X:1",
			"M:4/4",
			"L:1/4",
			"U: T = !staccato!",
			"m: ~g2 = {a}g2",
			"K:C",
			"TC ~g2 D |",
		].join("\n");
		const doc = parser.parseFromString(validMacro);
		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.articulations).toContain(
			"staccato",
		);
	});

	it("enforces maxNestingDepth on slurs, %%score groups, and nested chords/grace groups", () => {
		const deepSlurs = `X:1\nK:C\n${"(".repeat(20)}C${")".repeat(20)} |`;
		expect(() =>
			parser.parseFromString(deepSlurs, { maxNestingDepth: 8 }),
		).toThrow(/nesting depth/i);

		const deepScore = `X:1\n%%score ${"{".repeat(12)}V1${"}".repeat(12)}\nK:C\nC |`;
		expect(() =>
			parser.parseFromString(deepScore, { maxNestingDepth: 8 }),
		).toThrow(/nesting/i);

		expect(() => parser.parseFromString("X:1\nK:C\n[[CE]] |")).toThrow(
			/Nested chord/i,
		);

		expect(() => parser.parseFromString("X:1\nK:C\n{{a}b}C |")).toThrow(
			/Nested grace/i,
		);
	});

	it("enforces maxMeasures and maxNotes including multi-measure rest bombs", () => {
		const manyMeasures = `X:1\nM:4/4\nL:1/1\nK:C\n${"C | ".repeat(30)}`;
		expect(() =>
			parser.parseFromString(manyMeasures, { maxMeasures: 10 }),
		).toThrow(/measure count exceeds/i);

		// Multi-measure rest bomb (`Z99999`) is stopped immediately before expanding.
		const restBomb = "X:1\nM:4/4\nK:C\nZ99999 |";
		expect(() =>
			parser.parseFromString(restBomb, { maxMeasures: 100 }),
		).toThrow(/measure count exceeds/i);

		const manyNotes = `X:1\nM:4/4\nL:1/8\nK:C\n${"CDEFGABc | ".repeat(10)}`;
		expect(() => parser.parseFromString(manyNotes, { maxNotes: 20 })).toThrow(
			/note count exceeds/i,
		);
	});

	it("scans pathological inputs in linear time without backtracking", () => {
		const tricky = [
			"X:1",
			"M:4/4",
			"L:1/8",
			"K:C",
			`${'"Am7" CDEFGABc | '.repeat(400)}`,
		].join("\n");
		const start = performance.now();
		const doc = parser.parseFromString(tricky);
		const elapsedMs = performance.now() - start;

		expect(doc.score.parts[0]!.measures.length).toBe(400);
		expect(elapsedMs).toBeLessThan(2000);
	});
});
