// SPDX-License-Identifier: MPL-2.0
// GPIF field interpretation adapted from alphaTab's GpifParser and GpifWriter. See THIRD_PARTY.md.
// Copyright © 2025 Daniel Kuschny and Contributors.
import { Direction } from "./direction";
import { FERMATAS, OTTAVAS, TREMOLOS } from "./guitar-pro-beat-effect-tables";
import type { GuitarProValues } from "./guitar-pro-values";
import { GuitarProXml as X } from "./guitar-pro-xml";
import { MElement } from "./m-element";
import { appendValue, type Measure } from "./measure";
import type { Note } from "./note";
import type { Ottava } from "./octave-shift";
import { Pedal, type PedalType } from "./pedal";
import { Technical } from "./technical";

/**
 * Reads GPIF beat effects onto the notes they mark: tremolo picking, brushes
 * and arpeggios, pick strokes, tapping and beat ottavas, plus the MasterBar's
 * fermatas. One per track, since an ottava runs on across bars.
 */
export class GuitarProBeatEffectReader {
	private readonly runs = new Map<string, OttavaRun>();
	constructor(private readonly values: GuitarProValues) {}

	/** Mark one beat's `notes`, its chord with the lead first, in `voice`. */
	read(beat: MElement, notes: Note[], voice: string): void {
		const lead = notes[0]!;
		this.ottava(
			beat.child("Ottavia")?.text ?? null,
			lead,
			notes.at(-1)!,
			voice,
		);
		if (lead.isRest) {
			return;
		}
		const tremolo = beat.child("Tremolo")?.text;
		if (tremolo) {
			const marks = TREMOLOS.get(tremolo);
			if (marks == null) {
				this.values.unsupported(`tremolo picking ${tremolo}`);
			} else {
				lead.setTremolo(marks);
			}
		}
		const stroke =
			X.property(beat, "Brush")?.child("Direction")?.text ??
			beat.child("Arpeggio")?.text;
		if (stroke) {
			const direction = ROLLS.get(stroke);
			if (!direction) {
				this.values.unsupported(`brush ${stroke}`);
			} else {
				for (const note of notes) {
					note.setArpeggiate({ direction });
				}
			}
		}
		const pick = X.property(beat, "PickStroke")?.child("Direction")?.text;
		if (pick === "Up" || pick === "Down") {
			lead.setBowing(pick === "Up" ? "up" : "down");
		} else if (pick && pick !== "None") {
			this.values.unsupported(`pick stroke ${pick}`);
		}
		if (X.property(beat, "Tapped")) {
			lead.setTap({ hand: "right" });
		}
		const golpe = beat.child("Golpe")?.text?.trim();
		if (golpe === "Finger" || golpe === "Thumb") {
			addTechnical(lead, "golpe");
		} else if (golpe && golpe !== "None") {
			this.values.unsupported(`golpe ${golpe}`);
		}
	}

	/**
	 * Read a track's `<Automations>`, returning its sustain pedal events grouped
	 * by bar and rejecting unsupported automation types. Same-position release +
	 * press while the pedal is held collapses into a MusicXML `change`.
	 */
	readSustainPedals(
		track: MElement,
		measureCount: number,
	): Map<number, SustainPedalEvent[]> {
		const raw: RawPedalEvent[] = [];
		for (const automation of track
			.child("Automations")
			?.childrenNamed("Automation") ?? []) {
			const type = automation.child("Type")?.text;
			if (
				type === "Sound" &&
				Number(automation.child("Bar")?.text ?? 0) === 0 &&
				Number(automation.child("Position")?.text ?? 0) <= 0
			) {
				continue;
			}
			if (type !== "SustainPedal") {
				this.values.unsupported("instrument changes or track automation");
				continue;
			}
			const bar = Number(automation.child("Bar")?.text ?? 0);
			const position = Number(automation.child("Position")?.text ?? 0);
			const parts = X.refs(automation.child("Value"));
			const reference = parts.length === 1 ? 1 : Number(parts[1]);
			if (
				!Number.isInteger(bar) ||
				bar < 0 ||
				bar >= measureCount ||
				!Number.isFinite(position) ||
				position < 0 ||
				position > 1 ||
				(reference !== 1 && reference !== 3)
			) {
				this.values.unsupported("sustain pedal automation");
				continue;
			}
			raw.push({ bar, position, kind: reference === 1 ? "down" : "up" });
		}
		raw.sort(
			(left, right) =>
				left.bar - right.bar ||
				left.position - right.position ||
				(left.kind === "up" ? 0 : 1) - (right.kind === "up" ? 0 : 1),
		);
		const byBar = new Map<number, SustainPedalEvent[]>();
		const push = (bar: number, event: SustainPedalEvent) => {
			const list = byBar.get(bar) ?? [];
			list.push(event);
			byBar.set(bar, list);
		};
		let down = false;
		for (let i = 0; i < raw.length; i++) {
			const event = raw[i]!;
			const next = raw[i + 1];
			if (
				down &&
				event.kind === "up" &&
				next &&
				next.bar === event.bar &&
				Math.abs(next.position - event.position) < 1e-8 &&
				next.kind === "down"
			) {
				push(event.bar, { position: event.position, type: "change" });
				i++;
			} else if (event.kind === "down") {
				push(event.bar, { position: event.position, type: "start" });
				down = true;
			} else {
				push(event.bar, { position: event.position, type: "stop" });
				down = false;
			}
		}
		return byBar;
	}

	/** Emit a sustain pedal `<direction>` at `targetDiv`, leaving the cursor at `cursor`. */
	emitPedal(
		measure: Measure,
		type: PedalType,
		staff: string,
		targetDiv: number,
		cursor: number,
		restoreCursor: boolean,
	): number {
		const direction = new Direction();
		direction.setAttribute("placement", "below");
		const directionType = X.add(direction, "direction-type");
		const pedal = new Pedal();
		pedal.setAttribute("type", type);
		directionType.append(pedal);
		appendValue(direction, "staff", staff);
		if (targetDiv < cursor) {
			appendValue(
				X.add(measure, "backup"),
				"duration",
				String(cursor - targetDiv),
			);
			measure.append(direction);
			if (restoreCursor) {
				appendValue(
					X.add(measure, "forward"),
					"duration",
					String(cursor - targetDiv),
				);
				return cursor;
			}
			return targetDiv;
		}
		if (targetDiv > cursor) {
			appendValue(
				X.add(measure, "forward"),
				"duration",
				String(targetDiv - cursor),
			);
		}
		measure.append(direction);
		return targetDiv;
	}

	/** Put the MasterBar's fermatas on the beats of `measure` at their offsets. */
	readFermatas(master: MElement, measure: Measure): void {
		for (const fermata of master.child("Fermatas")?.childrenNamed("Fermata") ??
			[]) {
			const type = fermata.child("Type")?.text ?? "Medium";
			const shape = FERMATAS.get(type);
			const [numerator, denominator = "1"] = (
				fermata.child("Offset")?.text ?? "0/1"
			).split("/");
			const offset = Number(numerator) / Number(denominator);
			const notes = measure.notes.filter(
				(note) => !note.isGrace && note.measureBeat === offset,
			);
			if (!shape) {
				this.values.unsupported(`fermata ${type}`);
			} else if (!Number.isFinite(offset) || !notes.length) {
				this.values.unsupported("fermatas between beats");
			}
			if (!shape || !notes.length) {
				continue;
			}
			for (const note of notes) {
				if (!note.isChordMember) {
					note.setFermata("upright", shape);
				}
			}
		}
	}

	/** Close every ottava still running at the end of the track. */
	finish(): void {
		for (const voice of [...this.runs.keys()]) {
			this.close(voice);
		}
	}

	private ottava(
		text: string | null,
		first: Note,
		last: Note,
		voice: string,
	): void {
		const ottava = OTTAVAS.find((name) => name === text) ?? null;
		if (text && !ottava) {
			this.values.unsupported(`ottava ${text}`);
		}
		const run = this.runs.get(voice);
		if (run && run.ottava === ottava) {
			run.last = last;
			return;
		}
		this.close(voice);
		if (ottava) {
			this.runs.set(voice, { ottava, first, last });
		}
	}

	private close(voice: string): void {
		const run = this.runs.get(voice);
		if (run) {
			run.first.addOctaveShift(run.last, run.ottava);
			this.runs.delete(voice);
		}
	}
}

/**
 * A Guitar Pro stroke names the picking hand's motion: a down stroke strikes the
 * low string first, so the chord rolls up in pitch, and MusicXML's arpeggiate
 * direction names the pitch.
 */
const ROLLS: ReadonlyMap<string, "up" | "down"> = new Map([
	["Down", "up"],
	["Up", "down"],
]);

interface OttavaRun {
	ottava: Ottava;
	first: Note;
	last: Note;
}

export interface SustainPedalEvent {
	position: number;
	type: "start" | "stop" | "change";
}

interface RawPedalEvent {
	bar: number;
	position: number;
	kind: "down" | "up";
}

function addTechnical(note: Note, tag: string): void {
	let notations = note.childrenNamed("notations")[0];
	if (!notations) {
		notations = new MElement("notations");
		note.append(notations);
	}
	let technical = notations.childrenNamed("technical")[0];
	if (!technical) {
		technical = new MElement("technical");
		notations.append(technical);
	}
	technical.append(new Technical(tag));
}
