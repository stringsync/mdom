import { MElement } from "./m-element";
import type { Measure } from "./measure";
import {
	type DurationSpec,
	Note,
	type NoteType,
	WRITE_DIVISIONS,
} from "./note";
import { Part } from "./part";
import { divisionsBackFrom } from "./signature";
import { validateDots, validateTimeModification } from "./time-modification";

const BASE_RATIONAL: Record<NoteType, readonly [num: number, den: number]> = {
	whole: [4, 1],
	half: [2, 1],
	quarter: [1, 1],
	eighth: [1, 2],
	"16th": [1, 4],
	"32nd": [1, 8],
	"64th": [1, 16],
	"128th": [1, 32],
	"256th": [1, 64],
};

const BEAT_DENOMINATORS = [
	1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 15, 16, 20, 24, 28, 30, 32, 48, 60, 64,
	96, 120, 128, 192, 240, 256, 384, 480, 512, 768, 1024,
];

/** Greatest common divisor of two non-negative integers. */
export function gcd(first: number, second: number): number {
	let left = Math.abs(first);
	let right = Math.abs(second);
	while (right !== 0) {
		const next = left % right;
		left = right;
		right = next;
	}
	return left;
}

/** Least common multiple of two positive integers. */
export function lcm(first: number, second: number): number {
	if (first <= 0 || second <= 0) {
		throw new Error("lcm requires positive integers");
	}
	const result = (first / gcd(first, second)) * second;
	if (!Number.isSafeInteger(result)) {
		throw new Error(`divisions overflow while scaling ${first} and ${second}`);
	}
	return result;
}

/** Minimum `<divisions>` factor required to represent `spec` as an integer `<duration>`. */
export function requiredDivisionsForDuration(spec: DurationSpec): number {
	validateDots(spec.dots);
	let [num, den] = BASE_RATIONAL[spec.type];
	const dots = spec.dots ?? 0;
	if (dots > 0) {
		num *= (1 << (dots + 1)) - 1;
		den *= 1 << dots;
	}
	if (spec.timeModification) {
		validateTimeModification(spec.timeModification);
		num *= spec.timeModification.normal;
		den *= spec.timeModification.actual;
	}
	return den / gcd(num, den);
}

/** Minimum `<divisions>` factor required to represent `beat` (in quarter notes) as an integer onset. */
export function requiredDivisionsForBeat(beat: number): number {
	if (!Number.isFinite(beat) || beat < 0) {
		throw new Error(`onset must be a finite non-negative beat, got ${beat}`);
	}
	if (Number.isInteger(beat)) {
		return 1;
	}
	for (const den of BEAT_DENOMINATORS) {
		const scaled = beat * den;
		const rounded = Math.round(scaled);
		if (Math.abs(scaled - rounded) < 1e-9) {
			return den / gcd(rounded, den);
		}
	}
	throw new Error(
		`cannot represent onset ${beat} beats as an integer division`,
	);
}

/**
 * Ensure `measure` has a uniform `<divisions>` divisible by `requiredFactor`.
 * When rescaling is needed, scales all `<duration>` (`<note>`, `<backup>`,
 * `<forward>`) and `<offset>` (`<direction>`, `<harmony>`, `<sound>`) values
 * inside `measure` and preserves the previous `<divisions>` on the next measure
 * if it inherited it.
 */
export function ensureMeasureDivisions(
	measure: Measure,
	requiredFactor: number,
): number {
	if (!Number.isSafeInteger(requiredFactor) || requiredFactor <= 0) {
		throw new Error(`invalid required divisions factor: ${requiredFactor}`);
	}
	const firstNote = measure.notes[0];
	const leadingLimit = firstNote
		? measure.children.indexOf(firstNote)
		: measure.children.length;
	const opening = divisionsBackFrom(measure, leadingLimit);
	if (opening == null) {
		measure.setDivisions(WRITE_DIVISIONS);
		return WRITE_DIVISIONS;
	}

	const midMeasureDivisions = collectMidMeasureDivisions(measure, leadingLimit);
	let target = lcm(opening, requiredFactor);
	for (const div of midMeasureDivisions) {
		target = lcm(target, div);
	}
	if (target === opening && midMeasureDivisions.length === 0) {
		return opening;
	}

	const endDivisions =
		divisionsBackFrom(measure, measure.children.length) ?? opening;
	preserveNextMeasureDivisions(measure, endDivisions);

	let currentDiv = opening;
	const emptyMidAttrs: MElement[] = [];
	for (let index = 0; index < measure.children.length; index++) {
		const node = measure.children[index];
		if (!(node instanceof MElement)) {
			continue;
		}
		if (node.tag === "attributes") {
			const divNode = node.child("divisions");
			if (divNode?.text != null) {
				const parsed = Number(divNode.text);
				if (Number.isFinite(parsed) && parsed > 0) {
					currentDiv = parsed;
				}
				if (index >= leadingLimit) {
					divNode.remove();
					if (node.children.length === 0) {
						emptyMidAttrs.push(node);
					}
				}
			}
			continue;
		}
		const scale = target / currentDiv;
		if (scale === 1) {
			continue;
		}
		if (
			node instanceof Note ||
			node.tag === "backup" ||
			node.tag === "forward"
		) {
			scaleChildValue(node, "duration", scale);
		} else if (
			node.tag === "direction" ||
			node.tag === "harmony" ||
			node.tag === "sound"
		) {
			scaleChildValue(node, "offset", scale);
			if (node.tag === "direction") {
				const sound = node.child("sound");
				if (sound) {
					scaleChildValue(sound, "offset", scale);
				}
			}
		}
	}
	for (const attrs of emptyMidAttrs) {
		attrs.remove();
	}
	measure.setDivisions(target);
	return target;
}

function collectMidMeasureDivisions(
	measure: Measure,
	leadingLimit: number,
): number[] {
	const result: number[] = [];
	for (let index = leadingLimit; index < measure.children.length; index++) {
		const node = measure.children[index];
		if (node instanceof MElement && node.tag === "attributes") {
			const text = node.child("divisions")?.text;
			if (text != null) {
				const value = Number(text);
				if (Number.isSafeInteger(value) && value > 0) {
					result.push(value);
				}
			}
		}
	}
	return result;
}

function preserveNextMeasureDivisions(
	measure: Measure,
	endDivisions: number,
): void {
	const part = measure.closest(Part);
	if (!part) {
		return;
	}
	const next = part.measures[measure.index + 1];
	if (!next) {
		return;
	}
	const firstNote = next.notes[0];
	const limit = firstNote
		? next.children.indexOf(firstNote)
		: next.children.length;
	for (let index = 0; index < limit; index++) {
		const node = next.children[index];
		if (
			node instanceof MElement &&
			node.tag === "attributes" &&
			node.child("divisions") != null
		) {
			return;
		}
	}
	next.setDivisions(endDivisions);
}

function scaleChildValue(parent: MElement, tag: string, scale: number): void {
	const child = parent.child(tag);
	const text = child?.text;
	if (!child || text == null || text.trim() === "") {
		return;
	}
	const value = Number(text);
	if (!Number.isFinite(value)) {
		return;
	}
	const scaled = value * scale;
	if (!Number.isSafeInteger(scaled)) {
		throw new Error(`cannot scale <${tag}> value ${value} by ${scale}`);
	}
	child.setText(String(scaled));
}
