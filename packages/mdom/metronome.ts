import { MElement } from "./m-element";
import { appendValue } from "./measure";
import { MetronomeNote, type MetronomeNoteSpec } from "./metronome-note";
import type { NoteType } from "./note";
import {
	type Position,
	type PositionSpec,
	positionOf,
	setPositionOf,
} from "./print-style";
import { buildTimeModification, validateDots } from "./time-modification";

/**
 * A `<metronome>` under `<direction-type>`: the tempo mark. It comes in two
 * forms, and this class reads both. The `<beat-unit>` form states a rate
 * ("quarter = 120") or, with two units, a metric modulation ("dotted quarter =
 * half"). The `<metronome-note>` form draws both sides as notation, split by
 * `<metronome-relation>`, how a swing marking is written.
 */
export class Metronome extends MElement {
	constructor() {
		super("metronome");
	}

	/** Where this mark is drawn, in tenths. Layout only: it never moves the onset. */
	get position(): Position {
		return positionOf(this);
	}

	/** Replace the position attributes; null removes them all. */
	setPosition(spec: PositionSpec | null): void {
		setPositionOf(this, spec);
	}

	/**
	 * `<beat-unit>` values in document order, each with the `<beat-unit-dot/>`
	 * count that trails it. Two entries = a metric modulation. MusicXML puts the
	 * dots AFTER the unit they modify, so only this positional walk tells
	 * "dotted quarter = half" from "quarter = dotted half".
	 */
	get beatUnits(): Array<{ type: NoteType; dots: number }> {
		const units: Array<{ type: NoteType; dots: number }> = [];
		for (const child of this.children) {
			if (!(child instanceof MElement)) {
				continue;
			}
			if (child.tag === "beat-unit") {
				units.push({
					type: (child.text?.trim() || "quarter") as NoteType,
					dots: 0,
				});
			} else if (child.tag === "beat-unit-dot") {
				const last = units[units.length - 1];
				if (last) {
					last.dots++;
				}
			}
		}
		return units;
	}

	/** Each root beat unit with any following tied units, preserving the two sides. */
	get beatUnitGroups(): Array<{
		type: NoteType;
		dots: number;
		tied: { type: NoteType; dots: number }[];
	}> {
		const groups: Array<{
			type: NoteType;
			dots: number;
			tied: { type: NoteType; dots: number }[];
		}> = [];
		for (const child of this.children) {
			if (!(child instanceof MElement)) {
				continue;
			}
			if (child.tag === "beat-unit") {
				groups.push({
					type: child.text?.trim() as NoteType,
					dots: 0,
					tied: [],
				});
			}
			const last = groups.at(-1);
			if (!last) {
				continue;
			}
			if (child.tag === "beat-unit-dot") {
				last.dots++;
			}
			if (child.tag === "beat-unit-tied") {
				last.tied.push({
					type: child.child("beat-unit")?.text?.trim() as NoteType,
					dots: child.childrenNamed("beat-unit-dot").length,
				});
			}
		}
		return groups;
	}

	get relationOperator(): string | null {
		return (
			this.child("metronome-relation")?.text?.trim() ??
			(this.child("metronome-relation") ? "" : null)
		);
	}
	get arrows(): boolean {
		return this.child("metronome-arrows") !== null;
	}

	/** `<per-minute>`, kept as a string (MusicXML allows "ca. 120"); null when absent. */
	get perMinute(): string | null {
		return this.child("per-minute")?.text ?? null;
	}

	/** The `parentheses="yes"` attribute, the mark is printed in brackets. */
	get parentheses(): boolean {
		return this.getAttribute("parentheses") === "yes";
	}

	/**
	 * The `<metronome-note>` form, split at `<metronome-relation>`: the notes drawn
	 * left of the equals sign and the notes drawn right of it. Null when this
	 * metronome is written in the `<beat-unit>` form instead.
	 */
	get relation(): { left: MetronomeNote[]; right: MetronomeNote[] } | null {
		const left: MetronomeNote[] = [];
		const right: MetronomeNote[] = [];
		let side = left;
		for (const child of this.children) {
			if (!(child instanceof MElement)) {
				continue;
			}
			if (child.tag === "metronome-relation") {
				side = right;
			} else if (child instanceof MetronomeNote) {
				side.push(child);
			}
		}
		return left.length === 0 && right.length === 0 ? null : { left, right };
	}
}

export function buildMetronome(spec: MetronomeSpec): Metronome {
	const node = new Metronome();
	if (spec.parentheses != null) {
		node.setAttribute("parentheses", spec.parentheses ? "yes" : "no");
	}
	if ("beatUnit" in spec) {
		writeUnit(node, { type: spec.beatUnit, dots: spec.dots, tied: spec.tied });
		if (spec.equivalent) {
			writeUnit(node, spec.equivalent);
		} else {
			appendValue(node, "per-minute", String(spec.perMinute));
		}
	} else {
		if (spec.arrows) {
			node.append(new MElement("metronome-arrows"));
		}
		writeNotes(node, spec.left);
		if (spec.relation) {
			appendValue(node, "metronome-relation", spec.relation.operator);
			writeNotes(node, spec.relation.right);
		}
	}
	return node;
}

export interface BeatUnitSpec {
	type: NoteType;
	dots?: number;
	tied?: { type: NoteType; dots?: number }[];
}

/** Rate, beat-unit modulation, or a notated metric relationship. */
export type MetronomeSpec = (
	| ({
			beatUnit: NoteType;
			dots?: number;
			tied?: BeatUnitSpec["tied"];
	  } & (
			| { perMinute: string | number; equivalent?: never }
			| { equivalent: BeatUnitSpec; perMinute?: never }
	  ))
	| {
			left: MetronomeNoteSpec[];
			relation?: { operator: string; right: MetronomeNoteSpec[] };
			arrows?: boolean;
	  }
) & { parentheses?: boolean };

function writeUnit(node: MElement, spec: BeatUnitSpec): void {
	validateDots(spec.dots);
	appendValue(node, "beat-unit", spec.type);
	for (let i = 0; i < (spec.dots ?? 0); i++) {
		node.append(new MElement("beat-unit-dot"));
	}
	for (const tied of spec.tied ?? []) {
		const block = new MElement("beat-unit-tied");
		writeUnit(block, tied);
		node.append(block);
	}
}

function writeNotes(node: MElement, specs: MetronomeNoteSpec[]): void {
	if (specs.length === 0) {
		throw new Error("metronome relationship needs notes on each stated side");
	}
	for (const spec of specs) {
		validateDots(spec.dots);
		const note = new MetronomeNote();
		appendValue(note, "metronome-type", spec.type);
		for (let i = 0; i < (spec.dots ?? 0); i++) {
			note.append(new MElement("metronome-dot"));
		}
		for (const beamSpec of spec.beams ?? []) {
			const beam = appendValue(
				note,
				"metronome-beam",
				typeof beamSpec === "string" ? beamSpec : beamSpec.value,
			);
			if (typeof beamSpec !== "string" && beamSpec.number != null) {
				beam.setAttribute("number", String(beamSpec.number));
			}
		}
		if (spec.tied) {
			const tied = new MElement("metronome-tied");
			tied.setAttribute("type", spec.tied);
			note.append(tied);
		}
		if (spec.tuplet) {
			const tuplet = buildTimeModification(spec.tuplet, "metronome-tuplet");
			tuplet.setAttribute("type", spec.tuplet.type);
			if (spec.tuplet.bracket != null) {
				tuplet.setAttribute("bracket", spec.tuplet.bracket ? "yes" : "no");
			}
			if (spec.tuplet.showNumber != null) {
				tuplet.setAttribute("show-number", spec.tuplet.showNumber);
			}
			note.append(tuplet);
		}
		node.append(note);
	}
}
