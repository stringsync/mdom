import { MElement } from "./m-element";
import { appendValue } from "./measure";

/**
 * Circle-of-fifths pitch names from Fb (-8) through B# (+12), covering every
 * church-mode tonic for traditional key signatures in the -7..+7 fifths range.
 */
const FIFTHS_LINE = [
	"Fb",
	"Cb",
	"Gb",
	"Db",
	"Ab",
	"Eb",
	"Bb",
	"F",
	"C",
	"G",
	"D",
	"A",
	"E",
	"B",
	"F#",
	"C#",
	"G#",
	"D#",
	"A#",
	"E#",
	"B#",
] as const;

const FIFTHS_LINE_OFFSET = 8;

const MODE_TONIC_SHIFT = new Map<string, number>([
	["major", 0],
	["ionian", 0],
	["lydian", -1],
	["mixolydian", 1],
	["dorian", 2],
	["minor", 3],
	["aeolian", 3],
	["phrygian", 4],
	["locrian", 5],
]);

/**
 * A `<key>` inside `<attributes>`. Traditional signatures use `<fifths>` (sharps
 * when positive, flats when negative) plus `<mode>`; the tonic is derived from
 * both.
 */
export class Key extends MElement {
	constructor() {
		super("key");
	}

	/** Staff this key applies to; '1' when omitted (a numberless key spans all staves). */
	get staff(): string {
		return this.getAttribute("number") ?? "1";
	}

	/** Circle-of-fifths position: +n = n sharps, -n = n flats. */
	get fifths(): number | null {
		const fifths = this.child("fifths")?.text;
		return fifths == null ? null : Number(fifths);
	}

	/** `<mode>` (major, minor, ...), or null. */
	get mode(): string | null {
		return this.child("mode")?.text?.trim() ?? null;
	}

	/** Explicit cancellation of a traditional signature, or null. */
	get cancel(): {
		fifths: number;
		location: "left" | "right" | "before-barline" | null;
	} | null {
		const node = this.child("cancel");
		return node == null
			? null
			: {
					fifths: Number(node.text),
					location: node.getAttribute("location") as
						| "left"
						| "right"
						| "before-barline"
						| null,
				};
	}

	get octaves(): Array<{
		number: number;
		octave: number;
		cancel: boolean | null;
	}> {
		return this.childrenNamed("key-octave").map((node) => ({
			number: Number(node.getAttribute("number")),
			octave: Number(node.text),
			cancel:
				node.getAttribute("cancel") == null
					? null
					: node.getAttribute("cancel") === "yes",
		}));
	}

	/**
	 * Tonic implied by fifths + mode, e.g. -3 major -> 'Eb', 0 dorian -> 'D'.
	 * Supports major, minor, and all seven church modes; defaults to major when
	 * no mode or an unrecognized mode is given, and returns null outside -7..+7.
	 */
	get rootNote(): string | null {
		const fifths = this.fifths;
		if (fifths == null || fifths < -7 || fifths > 7) {
			return null;
		}
		const shift =
			this.mode == null ? 0 : (MODE_TONIC_SHIFT.get(this.mode) ?? 0);
		return FIFTHS_LINE[fifths + shift + FIFTHS_LINE_OFFSET] ?? null;
	}

	/**
	 * The `<key-step>`/`<key-alter>` alterations of a non-traditional key, in the
	 * order given, NOT circle-of-fifths order, which is the whole point of the
	 * form. Empty for an ordinary `<fifths>` key.
	 *
	 * MusicXML writes these as interleaved sibling runs read positionally: a
	 * `<key-step>` opens an alteration, and the `<key-alter>` and (optional)
	 * `<key-accidental>` that TRAIL it belong to it. Only the trailing rule is
	 * right, pairing by count breaks the moment one alteration carries an
	 * accidental and another doesn't. `<key-octave number="n">` indexes the nth
	 * alteration, 1-based.
	 */
	get alterations(): Array<{
		step: string;
		alter: number;
		accidental: string | null;
		octave: number | null;
	}> {
		const alterations: Array<{
			step: string;
			alter: number;
			accidental: string | null;
			octave: number | null;
		}> = [];
		const octaves = new Map<number, number>();
		for (const child of this.children) {
			if (!(child instanceof MElement)) {
				continue;
			}
			const current = alterations[alterations.length - 1];
			if (child.tag === "key-step") {
				alterations.push({
					step: child.text?.trim() ?? "",
					alter: 0,
					accidental: null,
					octave: null,
				});
			} else if (child.tag === "key-alter" && current) {
				current.alter = Number(child.text ?? 0);
			} else if (child.tag === "key-accidental" && current) {
				current.accidental = child.text?.trim() ?? "";
			} else if (
				child.tag === "key-octave" &&
				child.text != null &&
				child.getAttribute("cancel") !== "yes"
			) {
				octaves.set(
					Number(child.getAttribute("number") ?? 0),
					Number(child.text),
				);
			}
		}
		for (const [index, octave] of octaves) {
			const alteration = alterations[index - 1];
			if (alteration) {
				alteration.octave = octave;
			}
		}
		return alterations;
	}
}

export interface KeyAlterationSpec {
	step: "A" | "B" | "C" | "D" | "E" | "F" | "G";
	alter: number;
	accidental?: string;
	octave?: number;
}
export interface KeyOctaveSpec {
	number: number;
	octave: number;
	cancel?: boolean;
}
export type KeySpec = (
	| {
			fifths: number;
			mode?: string;
			cancel?: {
				fifths: number;
				location?: "left" | "right" | "before-barline";
			};
			alterations?: never;
	  }
	| {
			alterations: KeyAlterationSpec[];
			fifths?: never;
			mode?: never;
			cancel?: never;
	  }
) & { staff?: string; onset?: number; octaves?: KeyOctaveSpec[] };

export function buildKey(spec: KeySpec): Key {
	const key = new Key();
	if (spec.staff != null) {
		key.setAttribute("number", spec.staff);
	}
	if (spec.alterations != null) {
		for (const alteration of spec.alterations) {
			appendValue(key, "key-step", alteration.step);
			appendValue(key, "key-alter", String(alteration.alter));
			if (alteration.accidental != null) {
				appendValue(key, "key-accidental", alteration.accidental);
			}
		}
	} else {
		if (spec.cancel) {
			const cancel = appendValue(key, "cancel", String(spec.cancel.fifths));
			if (spec.cancel.location) {
				cancel.setAttribute("location", spec.cancel.location);
			}
		}
		appendValue(key, "fifths", String(spec.fifths));
		if (spec.mode != null) {
			appendValue(key, "mode", spec.mode);
		}
	}
	const octaves =
		spec.octaves ??
		spec.alterations?.flatMap((alteration, index) =>
			alteration.octave == null
				? []
				: [{ number: index + 1, octave: alteration.octave }],
		) ??
		[];
	for (const spec of octaves) {
		const octave = appendValue(key, "key-octave", String(spec.octave));
		octave.setAttribute("number", String(spec.number));
		if ("cancel" in spec && spec.cancel != null) {
			octave.setAttribute("cancel", spec.cancel ? "yes" : "no");
		}
	}
	return key;
}
