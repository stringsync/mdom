import type {
	HarmonyBassSpec,
	HarmonyDegreeSpec,
	HarmonyKindValue,
	HarmonySpec,
} from "../../harmony";

/**
 * Parse a quoted ABC chord symbol (such as `"Am7"`, `"G/B"`, `"F#m7b5"`, `"Cmaj7"`, `"D7sus4"`)
 * into a MusicXML {@link HarmonySpec}, or return null when the string is plain text rather than a chord.
 */
export function parseChordSymbol(raw: string): HarmonySpec | null {
	const text = raw.trim();
	if (text.length === 0 || text.length > 64) {
		return null;
	}
	const rootStep = text[0]!;
	if (rootStep < "A" || rootStep > "G") {
		return null;
	}
	let pos = 1;
	let rootAlter: number | undefined;
	if (pos < text.length) {
		const ch = text[pos]!;
		if (ch === "#" || ch === "\u266F") {
			rootAlter = 1;
			pos++;
		} else if (ch === "b" || ch === "\u266D") {
			rootAlter = -1;
			pos++;
		}
	}

	let qualityPart = text.slice(pos);
	let bass: HarmonyBassSpec | undefined;
	const slashIndex = qualityPart.indexOf("/");
	if (slashIndex >= 0) {
		const bassText = qualityPart.slice(slashIndex + 1).trim();
		const parsedBass = parseBassStep(bassText);
		if (!parsedBass) {
			return null;
		}
		bass = parsedBass;
		qualityPart = qualityPart.slice(0, slashIndex);
	}

	const quality = parseChordQuality(qualityPart.trim());
	if (!quality) {
		return null;
	}

	const spec: HarmonySpec = {
		root:
			rootAlter !== undefined
				? { step: rootStep, alter: rootAlter }
				: { step: rootStep },
		kind:
			quality.text !== undefined
				? { value: quality.kind, text: quality.text }
				: quality.kind,
	};
	if (bass) {
		spec.bass = bass;
	}
	if (quality.degrees.length > 0) {
		spec.degrees = quality.degrees;
	}
	return spec;
}

function parseBassStep(raw: string): HarmonyBassSpec | null {
	if (raw.length === 0 || raw.length > 2) {
		return null;
	}
	const step = raw[0]!;
	if (step < "A" || step > "G") {
		return null;
	}
	if (raw.length === 1) {
		return { step };
	}
	const acc = raw[1]!;
	if (acc === "#" || acc === "\u266F") {
		return { step, alter: 1 };
	}
	if (acc === "b" || acc === "\u266D") {
		return { step, alter: -1 };
	}
	return null;
}

function parseChordQuality(raw: string): {
	kind: HarmonyKindValue;
	text?: string;
	degrees: HarmonyDegreeSpec[];
} | null {
	const degrees: HarmonyDegreeSpec[] = [];
	const rest = stripChordAlterations(raw, degrees);

	switch (rest) {
		case "":
		case "M":
		case "maj":
			return { kind: "major", text: raw || undefined, degrees };
		case "m":
		case "min":
		case "-":
			return { kind: "minor", text: raw, degrees };
		case "7":
			return { kind: "dominant", text: raw, degrees };
		case "maj7":
		case "M7":
		case "Maj7":
		case "^7":
		case "\u03947":
		case "\u0394":
			return { kind: "major-seventh", text: raw, degrees };
		case "m7":
		case "min7":
		case "-7":
			return { kind: "minor-seventh", text: raw, degrees };
		case "mMaj7":
		case "m(maj7)":
		case "minMaj7":
		case "mM7":
		case "-Maj7":
			return { kind: "major-minor", text: raw, degrees };
		case "dim":
		case "o":
		case "\u00B0":
			return { kind: "diminished", text: raw, degrees };
		case "dim7":
		case "o7":
		case "\u00B07":
			return { kind: "diminished-seventh", text: raw, degrees };
		case "m7b5":
		case "m7-5":
		case "min7b5":
		case "-7b5":
		case "\u00F8":
		case "\u00F87":
			return { kind: "half-diminished", text: raw, degrees };
		case "aug":
		case "+":
			return { kind: "augmented", text: raw, degrees };
		case "aug7":
		case "+7":
			return { kind: "augmented-seventh", text: raw, degrees };
		case "6":
		case "maj6":
			return { kind: "major-sixth", text: raw, degrees };
		case "m6":
		case "min6":
		case "-6":
			return { kind: "minor-sixth", text: raw, degrees };
		case "9":
			return { kind: "dominant-ninth", text: raw, degrees };
		case "maj9":
		case "M9":
			return { kind: "major-ninth", text: raw, degrees };
		case "m9":
		case "min9":
		case "-9":
			return { kind: "minor-ninth", text: raw, degrees };
		case "11":
			return { kind: "dominant-11th", text: raw, degrees };
		case "maj11":
		case "M11":
			return { kind: "major-11th", text: raw, degrees };
		case "m11":
		case "min11":
		case "-11":
			return { kind: "minor-11th", text: raw, degrees };
		case "13":
			return { kind: "dominant-13th", text: raw, degrees };
		case "maj13":
		case "M13":
			return { kind: "major-13th", text: raw, degrees };
		case "m13":
		case "min13":
		case "-13":
			return { kind: "minor-13th", text: raw, degrees };
		case "sus":
		case "sus4":
			return { kind: "suspended-fourth", text: raw, degrees };
		case "sus2":
			return { kind: "suspended-second", text: raw, degrees };
		case "7sus":
		case "7sus4":
			degrees.push({ value: 7, alter: 0, type: "add" });
			return { kind: "suspended-fourth", text: raw, degrees };
		case "7sus2":
			degrees.push({ value: 7, alter: 0, type: "add" });
			return { kind: "suspended-second", text: raw, degrees };
		case "5":
			return { kind: "power", text: raw, degrees };
		default:
			return null;
	}
}

function stripChordAlterations(
	input: string,
	degrees: HarmonyDegreeSpec[],
): string {
	// Keep half-diminished intact before stripping generic b5 alterations.
	if (
		input === "m7b5" ||
		input === "m7-5" ||
		input === "min7b5" ||
		input === "-7b5"
	) {
		return input;
	}
	let current = input;
	const suffixPatterns: ReadonlyArray<{
		suffix: string;
		degree: HarmonyDegreeSpec;
	}> = [
		{ suffix: "(b5)", degree: { value: 5, alter: -1, type: "alter" } },
		{ suffix: "(#5)", degree: { value: 5, alter: 1, type: "alter" } },
		{ suffix: "(b9)", degree: { value: 9, alter: -1, type: "add" } },
		{ suffix: "(#9)", degree: { value: 9, alter: 1, type: "add" } },
		{ suffix: "(#11)", degree: { value: 11, alter: 1, type: "add" } },
		{ suffix: "(b13)", degree: { value: 13, alter: -1, type: "add" } },
		{ suffix: "add9", degree: { value: 9, alter: 0, type: "add" } },
		{ suffix: "add2", degree: { value: 2, alter: 0, type: "add" } },
		{ suffix: "add4", degree: { value: 4, alter: 0, type: "add" } },
		{ suffix: "add11", degree: { value: 11, alter: 0, type: "add" } },
		{ suffix: "add13", degree: { value: 13, alter: 0, type: "add" } },
		{ suffix: "no3", degree: { value: 3, alter: 0, type: "subtract" } },
		{ suffix: "no5", degree: { value: 5, alter: 0, type: "subtract" } },
		{ suffix: "b13", degree: { value: 13, alter: -1, type: "add" } },
		{ suffix: "#11", degree: { value: 11, alter: 1, type: "add" } },
		{ suffix: "b9", degree: { value: 9, alter: -1, type: "add" } },
		{ suffix: "#9", degree: { value: 9, alter: 1, type: "add" } },
		{ suffix: "b5", degree: { value: 5, alter: -1, type: "alter" } },
		{ suffix: "#5", degree: { value: 5, alter: 1, type: "alter" } },
		{ suffix: "+5", degree: { value: 5, alter: 1, type: "alter" } },
	];

	let changed = true;
	let iterations = 0;
	while (changed && iterations < 8) {
		changed = false;
		iterations++;
		for (const item of suffixPatterns) {
			if (current.endsWith(item.suffix)) {
				degrees.unshift(item.degree);
				current = current.slice(0, current.length - item.suffix.length);
				changed = true;
				break;
			}
		}
	}
	return current;
}
