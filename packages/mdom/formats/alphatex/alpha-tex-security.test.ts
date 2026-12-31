import { beforeEach, describe, expect, it } from "bun:test";
import { AlphaTexParser } from "./alpha-tex-parser";

describe("AlphaTexParser security and DoS guards", () => {
	let parser: AlphaTexParser;

	beforeEach(() => {
		parser = new AlphaTexParser();
	});

	it("rejects inputs exceeding maxInputBytes across string, bytes, and blob", async () => {
		const payload = "0.6 ".repeat(30);
		const bytes = new TextEncoder().encode(payload);

		expect(() =>
			parser.parseFromString(payload, { maxInputBytes: 32 }),
		).toThrow("maxInputBytes");
		expect(() => parser.parseFromBytes(bytes, { maxInputBytes: 32 })).toThrow(
			"maxInputBytes",
		);
		await expect(
			parser.parseFromBlob(new Blob([bytes]), { maxInputBytes: 32 }),
		).rejects.toThrow("maxInputBytes");
	});

	it("rejects lines exceeding maxLineLength", () => {
		const longLine = `\\title "${"a".repeat(200)}" . 0.6 |`;
		expect(() =>
			parser.parseFromString(longLine, { maxLineLength: 100 }),
		).toThrow("maxLineLength");
	});

	it("rejects excessive brace or parenthesis nesting", () => {
		const deepParens = `${"(".repeat(12)}0.6${")".repeat(12)}`;
		const deepBraces = `0.6${"{".repeat(12)}${"}".repeat(12)}`;

		expect(() => parser.parseFromString(deepParens)).toThrow("maxNestingDepth");
		expect(() => parser.parseFromString(deepBraces)).toThrow("maxNestingDepth");
	});

	it.each([
		'\\include "/etc/passwd" . 0.6 |',
		'\\import "https://example.com/score.atex" . 0.6 |',
		'\\require "file:///tmp/x.atex" . 0.6 |',
		'\\load "other.atex" . 0.6 |',
		'\\fetch "https://example.com/a" . 0.6 |',
		'\\url "https://example.com/a" . 0.6 |',
		'\\file "/etc/hosts" . 0.6 |',
		'\\source "other.atex" . 0.6 |',
	])("forbids external include directive %s even in omit mode", (input) => {
		expect(() =>
			parser.parseFromString(input, { unsupported: "omit" }),
		).toThrow("forbidden");
	});

	it("caps beat multiplier expansion and repeat counts", () => {
		expect(() => parser.parseFromString("0.6*65 |")).toThrow("maxMultiplier");
		expect(() =>
			parser.parseFromString("0.6*5 |", { maxMultiplier: 4 }),
		).toThrow("maxMultiplier");
		expect(() =>
			parser.parseFromString("\\ro 0.6 \\rc 10 |", { maxMultiplier: 8 }),
		).toThrow("maxMultiplier");
	});

	it("caps total expanded note count against amplification bombs", () => {
		// 10 beats each multiplied by 10 = 100 notes, exceeding maxNotes: 50.
		const bomb = `${"0.6*10 ".repeat(10)}|`;
		expect(() => parser.parseFromString(bomb, { maxNotes: 50 })).toThrow(
			"maxNotes",
		);
	});

	it("caps total measure count", () => {
		const bars = "0.6 | ".repeat(12);
		expect(() => parser.parseFromString(bars, { maxMeasures: 10 })).toThrow(
			"maxMeasures",
		);
	});

	it("rejects invalid limit options", () => {
		expect(() => parser.parseFromString("0.6 |", { maxInputBytes: 0 })).toThrow(
			RangeError,
		);
		expect(() =>
			parser.parseFromString("0.6 |", { maxMultiplier: -2 }),
		).toThrow(RangeError);
	});

	it("rejects malformed UTF-8 bytes and unterminated lexical constructs", () => {
		const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
		expect(() => parser.parseFromBytes(invalidUtf8)).toThrow();
		expect(() => parser.parseFromString('\\title "unterminated')).toThrow(
			"unterminated string",
		);
		expect(() => parser.parseFromString("/* unclosed comment 0.6")).toThrow(
			"unterminated block comment",
		);
		expect(() => parser.parseFromString("(0.6 2.5")).toThrow(
			"unterminated chord",
		);
		expect(() => parser.parseFromString("() |")).toThrow("empty chord");
	});

	it("lexes pathological repeated tokens in linear time without backtracking", () => {
		// Many bars with comments and effects stay under maxLineLength and complete rapidly.
		const chunk = "0.6{v pm} 2.5{h} 3.5{p} 0.4 | /* c */ // line\n";
		const largeInput = chunk.repeat(250);
		const start = performance.now();
		const doc = parser.parseFromString(largeInput);
		const elapsedMs = performance.now() - start;

		const measures = doc.score.parts[0]!.measures;
		expect(measures.length).toBe(250);
		const lastNotes = measures.at(-1)!.notes;
		expect(lastNotes[0]!.wavyLines.length).toBe(2);
		expect(lastNotes[1]!.hammerOns.length).toBe(1);
		expect(lastNotes[2]!.hammerOns.length).toBe(1);
		expect(elapsedMs).toBeLessThan(2000);
	});

	it("scales linearly across repeated spanner bars without quadratic part rescans", () => {
		const chunk = "0.6{v pm} 2.5{h} 3.5{p} 0.4 | /* c */ // line\n";
		const inputs = [chunk.repeat(64), chunk.repeat(256)] as const;
		const timeParse = (input: string) => {
			const start = performance.now();
			parser.parseFromString(input);
			return performance.now() - start;
		};
		for (const input of inputs) {
			timeParse(input);
		}
		const samples: [number[], number[]] = [[], []];
		let small = 0;
		let large = 0;
		for (let round = 0; round < 5; round++) {
			for (let run = 0; run < 3; run++) {
				for (const index of run % 2 ? ([1, 0] as const) : ([0, 1] as const)) {
					samples[index].push(timeParse(inputs[index]));
				}
			}
			small = Math.min(...samples[0]);
			large = Math.min(...samples[1]);
			if (small > 0 && large / small < 6) {
				break;
			}
		}
		expect(large / small).toBeLessThan(6);
	});
});
