import type {
	HarmonyDegreeSpec,
	HarmonyKindValue,
	HarmonySpec,
	HarmonyStepSpec,
} from "../../harmony";

/** Parses chord symbol text (such as `Am7`, `C#m7/G#`, or `Dsus4`) into a MusicXML {@link HarmonySpec}. */
export class AlphaTexHarmonyParser {
	/** Parse a chord label into a {@link HarmonySpec}, or null when the text is empty. */
	parse(raw: string, staff?: string): HarmonySpec | null {
		const trimmed = raw.trim();
		if (trimmed.length === 0) {
			return null;
		}

		// Split slash bass only on the last `/` when what follows parses as a bass note (keeping `6/9` intact).
		let mainPart = trimmed;
		let bass: HarmonyStepSpec | undefined;
		const slashIndex = trimmed.lastIndexOf("/");
		if (slashIndex > 0 && slashIndex < trimmed.length - 1) {
			const candidate = parseRootStep(trimmed.slice(slashIndex + 1));
			if (candidate && candidate.consumed === trimmed.length - slashIndex - 1) {
				bass = candidate.step;
				mainPart = trimmed.slice(0, slashIndex);
			}
		}

		const rootParsed = parseRootStep(mainPart);
		if (!rootParsed) {
			return {
				function: trimmed,
				kind: { value: "other", text: trimmed },
				placement: "above",
				staff,
			};
		}

		const qualityText = mainPart.slice(rootParsed.consumed);
		const matched = Object.hasOwn(QUALITY_TABLE, qualityText)
			? QUALITY_TABLE[qualityText]
			: undefined;
		if (matched) {
			return {
				root: rootParsed.step,
				kind:
					qualityText.length > 0
						? { value: matched.value, text: qualityText }
						: matched.value,
				bass,
				degrees: matched.degrees,
				placement: "above",
				staff,
			};
		}

		return {
			root: rootParsed.step,
			kind: { value: "other", text: qualityText },
			bass,
			placement: "above",
			staff,
		};
	}
}

interface QualityMatch {
	value: HarmonyKindValue;
	degrees?: HarmonyDegreeSpec[];
}

const VALID_STEPS = new Set(["A", "B", "C", "D", "E", "F", "G"]);

const QUALITY_TABLE: Readonly<Record<string, QualityMatch>> = {
	"": { value: "major" },
	maj: { value: "major" },
	M: { value: "major" },
	m: { value: "minor" },
	min: { value: "minor" },
	"-": { value: "minor" },
	dim: { value: "diminished" },
	o: { value: "diminished" },
	aug: { value: "augmented" },
	"+": { value: "augmented" },
	"5": { value: "power" },
	"6": { value: "major-sixth" },
	maj6: { value: "major-sixth" },
	m6: { value: "minor-sixth" },
	min6: { value: "minor-sixth" },
	"7": { value: "dominant" },
	dom7: { value: "dominant" },
	maj7: { value: "major-seventh" },
	M7: { value: "major-seventh" },
	m7: { value: "minor-seventh" },
	min7: { value: "minor-seventh" },
	"-7": { value: "minor-seventh" },
	dim7: { value: "diminished-seventh" },
	o7: { value: "diminished-seventh" },
	aug7: { value: "augmented-seventh" },
	"+7": { value: "augmented-seventh" },
	m7b5: { value: "half-diminished" },
	"m7-5": { value: "half-diminished" },
	mmaj7: { value: "major-minor" },
	mM7: { value: "major-minor" },
	sus2: { value: "suspended-second" },
	sus4: { value: "suspended-fourth" },
	sus: { value: "suspended-fourth" },
	"7sus4": {
		value: "dominant",
		degrees: [
			{ value: 4, alter: 0, type: "add" },
			{ value: 3, alter: 0, type: "subtract" },
		],
	},
	"9": { value: "dominant-ninth" },
	maj9: { value: "major-ninth" },
	M9: { value: "major-ninth" },
	m9: { value: "minor-ninth" },
	min9: { value: "minor-ninth" },
	"11": { value: "dominant-11th" },
	maj11: { value: "major-11th" },
	m11: { value: "minor-11th" },
	"13": { value: "dominant-13th" },
	maj13: { value: "major-13th" },
	m13: { value: "minor-13th" },
	add9: {
		value: "major",
		degrees: [{ value: 9, alter: 0, type: "add" }],
	},
	madd9: {
		value: "minor",
		degrees: [{ value: 9, alter: 0, type: "add" }],
	},
	add2: {
		value: "major",
		degrees: [{ value: 2, alter: 0, type: "add" }],
	},
	add4: {
		value: "major",
		degrees: [{ value: 4, alter: 0, type: "add" }],
	},
	add11: {
		value: "major",
		degrees: [{ value: 11, alter: 0, type: "add" }],
	},
	"6/9": {
		value: "major-sixth",
		degrees: [{ value: 9, alter: 0, type: "add" }],
	},
};

function parseRootStep(
	text: string,
): { step: HarmonyStepSpec; consumed: number } | null {
	if (text.length === 0) {
		return null;
	}
	const letter = text[0]!.toUpperCase();
	if (!VALID_STEPS.has(letter)) {
		return null;
	}
	let index = 1;
	let alter = 0;
	while (index < text.length && index < 3) {
		const ch = text[index]!;
		if (ch === "#") {
			alter += 1;
			index++;
		} else if (ch === "b") {
			alter -= 1;
			index++;
		} else {
			break;
		}
	}
	if (alter < -2 || alter > 2) {
		return null;
	}
	return {
		step: alter === 0 ? { step: letter } : { step: letter, alter },
		consumed: index,
	};
}
