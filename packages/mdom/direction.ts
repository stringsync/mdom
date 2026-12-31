import { Bracket } from "./bracket";
import { Dashes } from "./dashes";
import { Dynamics } from "./dynamics";
import { MElement } from "./m-element";
import { required } from "./m-node";
import { appendValue, Measure } from "./measure";
import { buildMetronome, Metronome, type MetronomeSpec } from "./metronome";

export type { MetronomeSpec } from "./metronome";

import { adjacentNote, type Note, type NoteType } from "./note";
import { OctaveShift } from "./octave-shift";
import { type Offset, type OffsetSpec, offsetOf, writeOffset } from "./offset";
import { Pedal } from "./pedal";
import {
	colorOf,
	placementOf,
	setPlacementOf,
	setYesNo,
	yesNoOf,
} from "./print-style";
import { Rehearsal } from "./rehearsal";
import { childIndexIn, divisionsBackFrom } from "./signature";
import { Sound, type SoundSpec, writeSound } from "./sound";
import type { FontSize, TextAlign, TextVerticalAlign } from "./text-format";
import { onsetOf } from "./timeline";
import { Wedge } from "./wedge";
import { Words } from "./words";

/**
 * A `<direction>`: an instruction attached to a point in the timeline, with no
 * `<duration>` of its own. Everything printable it carries hangs off a
 * `<direction-type>` block, often several, side by side (a tempo rate in one and
 * a note-group relation in the next), so the collectors here read across all of
 * them and the caller never walks the nesting.
 */
export class Direction extends MElement {
	constructor() {
		super("direction");
	}

	/** `<wedge>` (hairpin) markers under this direction. */
	get wedges(): Wedge[] {
		return this.markers(Wedge);
	}

	/** `<pedal>` markers under this direction. */
	get pedals(): Pedal[] {
		return this.markers(Pedal);
	}

	/** `<octave-shift>` markers under this direction. */
	get octaveShifts(): OctaveShift[] {
		return this.markers(OctaveShift);
	}

	/** `<bracket>` (phrase/analysis bracket) markers under this direction. */
	get brackets(): Bracket[] {
		return this.markers(Bracket);
	}

	/** `<dashes>` (the dashed line trailing a "cresc." or "rit.") markers under this direction. */
	get dashes(): Dashes[] {
		return this.markers(Dashes);
	}

	/**
	 * Every `<direction-type><metronome>`, document order. A direction routinely
	 * carries two, the rate in one `<direction-type>` and a note-group relation in
	 * the next, printed side by side.
	 */
	get metronomes(): Metronome[] {
		return this.markers(Metronome);
	}

	/** The `<direction-type><dynamics>` blocks under this direction, document order. */
	get dynamics(): Dynamics[] {
		return this.markers(Dynamics);
	}

	/** The `<direction-type><rehearsal>` marks under this direction, document order. */
	get rehearsals(): Rehearsal[] {
		return this.markers(Rehearsal);
	}

	/**
	 * The `<direction-type><words>` elements, document order, the typed form of
	 * {@link words}, carrying the font attributes a renderer measures with.
	 */
	get wordsElements(): Words[] {
		return this.markers(Words);
	}

	/**
	 * Every `<direction-type><other-direction>`, document order: a direction
	 * MusicXML has no element for. `text` is its free text, kept apart from
	 * `smufl`, the glyph name that says how it draws.
	 */
	get otherDirections(): Array<{ text: string; smufl: string | null }> {
		return this.directionTypeElements()
			.filter((element) => element.tag === "other-direction")
			.map((element) => ({
				text: element.text ?? "",
				smufl: element.getAttribute("smufl"),
			}));
	}

	/**
	 * `<segno/>` and `<coda/>` markers under this direction, document order, the
	 * landmarks a D.S./D.C. jumps to.
	 */
	get navigations(): Array<"segno" | "coda"> {
		return this.directionTypeElements()
			.filter((element) => element.tag === "segno" || element.tag === "coda")
			.map((element) => element.tag as "segno" | "coda");
	}

	/**
	 * The first `<direction-type><metronome>`, flattened to its leading beat unit.
	 * Kept for compatibility; {@link metronomes} is what a consumer should reach for
	 *, this one drops the second beat unit of a metric modulation, the
	 * `parentheses` attribute, and the `<metronome-note>` form entirely.
	 */
	get metronome(): {
		beatUnit: NoteType;
		dots: number;
		perMinute: string | null;
	} | null {
		const metronome = this.metronomes[0];
		const beatUnit = metronome?.beatUnits[0];
		if (!metronome || !beatUnit) {
			return null;
		}
		return {
			beatUnit: beatUnit.type,
			dots: beatUnit.dots,
			perMinute: metronome.perMinute,
		};
	}

	/** This direction's `<sound>` child (playback instructions), or null. */
	get sound(): Sound | null {
		return this.childrenOfType(Sound)[0] ?? null;
	}

	/**
	 * The `tempo` attribute of this direction's `<sound>` child, in quarter notes
	 * per minute; null when there is no `<sound>` or no `tempo`.
	 */
	get soundTempo(): number | null {
		return this.sound?.tempo ?? null;
	}

	/** Text of each `<direction-type><words>` (e.g. `ritardando`), document order. */
	get words(): string[] {
		return this.wordsElements.map((node) => node.text);
	}

	/**
	 * The staff this direction prints over; '1' when omitted, matching
	 * {@link Note.staff}. Without it every directive in a multi-staff part piles
	 * onto the top staff.
	 */
	get staff(): string {
		return this.child("staff")?.text?.trim() ?? "1";
	}

	/** Set or clear the `<staff>` child in schema order; null removes it. */
	setStaff(staff: string | null): void {
		const existing = this.child("staff");
		if (staff === null) {
			existing?.remove();
			return;
		}
		if (existing) {
			existing.setText(staff);
			return;
		}
		const node = new MElement("staff");
		node.setText(staff);
		this.insertBefore(
			node,
			this.children.find(
				(child): child is MElement =>
					child instanceof MElement && AFTER_STAFF.has(child.tag),
			) ?? null,
		);
	}

	/** The `<voice>` this direction applies to, or null when unscoped. */
	get voice(): string | null {
		return this.child("voice")?.text?.trim() ?? null;
	}

	/** Set or clear the `<voice>` child in schema order; null removes it. */
	setVoice(voice: string | null): void {
		const existing = this.child("voice");
		if (voice === null) {
			existing?.remove();
			return;
		}
		if (existing) {
			existing.setText(voice);
			return;
		}
		const node = new MElement("voice");
		node.setText(voice);
		this.insertBefore(
			node,
			this.children.find(
				(child): child is MElement =>
					child instanceof MElement && AFTER_VOICE.has(child.tag),
			) ?? null,
		);
	}

	/**
	 * Replace the `<dynamics>` inside this direction's `<direction-type>` blocks,
	 * or remove them with `null` (or an empty list). Preserves other direction
	 * contents and schema order.
	 */
	setDynamics(dynamics: string | string[] | null): void {
		const marks =
			dynamics == null
				? []
				: typeof dynamics === "string"
					? [dynamics]
					: dynamics;
		this.replaceDirectionTypeContent(
			Dynamics,
			marks.length > 0 ? buildDynamics(marks) : null,
		);
	}

	/**
	 * Replace the `<words>` inside this direction's `<direction-type>` blocks, or
	 * remove them with `null`. Preserves other direction contents and schema order.
	 */
	setWords(words: string | WordsSpec | null): void {
		this.replaceDirectionTypeContent(
			Words,
			words == null ? null : buildWords(words),
		);
	}

	/**
	 * Replace the `<metronome>` inside this direction's `<direction-type>` blocks,
	 * or remove it with `null`. Preserves other direction contents and schema order.
	 */
	setMetronome(spec: MetronomeSpec | null): void {
		this.replaceDirectionTypeContent(
			Metronome,
			spec == null ? null : buildMetronome(spec),
		);
	}

	/**
	 * Set or clear the `<sound tempo="...">` playback tempo (in quarter notes per
	 * minute) on this direction. Removes `<sound>` when clearing leaves it empty.
	 */
	setTempo(tempo: number | null): void {
		const existing = this.sound;
		if (tempo === null) {
			if (!existing) {
				return;
			}
			existing.removeAttribute("tempo");
			if (
				Object.keys(existing.attributes).length === 0 &&
				existing.children.length === 0
			) {
				existing.remove();
			}
			return;
		}
		if (existing) {
			existing.setAttribute("tempo", String(tempo));
			return;
		}
		const sound = new Sound();
		sound.setAttribute("tempo", String(tempo));
		this.insertBefore(sound, this.child("listening"));
	}

	/** `placement`; null when unstated (the default is the renderer's choice). */
	get placement(): "above" | "below" | null {
		return placementOf(this);
	}

	/** Pin the direction above or below the staff; null restores the default. */
	setPlacement(placement: "above" | "below" | null): void {
		setPlacementOf(this, placement);
	}

	/** The normalized `color`; null when unset. */
	get color(): string | null {
		return colorOf(this);
	}

	/**
	 * `directive`: printed where the system's first-measure attributes go, as a
	 * tempo or style heading is, rather than over the note it starts at. A
	 * layout instruction only; playback is unchanged.
	 */
	get isDirective(): boolean {
		return yesNoOf(this, "directive", false);
	}

	/** Set `directive`, or remove it with null. */
	setDirective(value: boolean | null): void {
		setYesNo(this, "directive", value);
	}

	/**
	 * The `<offset>` from this direction's cursor position, or null when it
	 * applies where it sits. Its `sound` is false unless stated: the print moves
	 * and playback stays at {@link measureBeat}.
	 */
	get offset(): Offset | null {
		return offsetOf(this, false);
	}

	/**
	 * Replace the `<offset>` from a beat count, converted with the divisions in
	 * effect here, or remove it with null. The direction must be in a measure
	 * with `<divisions>` declared.
	 */
	setOffset(offset: OffsetSpec | null): void {
		writeOffset(
			this,
			offset,
			() =>
				this.children.find(
					(child): child is MElement =>
						child instanceof MElement && AFTER_OFFSET.has(child.tag),
				) ?? null,
		);
	}

	/**
	 * Where in the measure playback takes this direction, in quarter-note beats:
	 * {@link measureBeat}, moved by an {@link offset} that says `sound="yes"`.
	 */
	get playbackBeat(): number | null {
		const beat = this.measureBeat;
		const offset = this.offset;
		if (beat == null || !offset?.sound) {
			return beat;
		}
		return offset.beats == null ? null : beat + offset.beats;
	}

	/** The nearest non-chord note after this direction in its measure (a pedal start binds here). */
	get nextNote(): Note | null {
		return adjacentNote(this, 1);
	}

	/** The nearest non-chord note before this direction in its measure (a pedal stop binds here). */
	get previousNote(): Note | null {
		return adjacentNote(this, -1);
	}

	/** The measure this direction sits in. An attached direction always has one. */
	get measure(): Measure {
		return required(this.closest(Measure), "<measure> ancestor of <direction>");
	}

	/**
	 * Onset within the measure, in beats, the cursor position where this
	 * `<direction>` sits in the backup/forward fold, before any {@link offset}.
	 */
	get measureBeat(): number | null {
		const measure = this.closest(Measure);
		if (!measure) {
			return null;
		}
		const divisions = divisionsBackFrom(measure, childIndexIn(measure, this));
		const onset = onsetOf(measure, this);
		if (divisions == null || onset == null) {
			return null;
		}
		return onset / divisions;
	}

	private markers<T extends MElement>(type: new (...args: never[]) => T): T[] {
		return this.childrenNamed("direction-type").flatMap((directionType) =>
			directionType.childrenOfType(type),
		);
	}

	/** Every element across this direction's `<direction-type>` blocks, document order. */
	private directionTypeElements(): MElement[] {
		return this.childrenNamed("direction-type").flatMap((directionType) =>
			directionType.childrenOfType(MElement),
		);
	}

	/**
	 * Replace all `<direction-type>` children matching `Type` with `replacement`
	 * (when non-null), keeping its position in `<direction-type>` order and
	 * pruning any `<direction-type>` blocks emptied by removal.
	 */
	private replaceDirectionTypeContent<T extends MElement>(
		Type: new (...args: never[]) => T,
		replacement: T | null,
	): void {
		let anchor: MElement | null = null;
		for (const block of [...this.childrenNamed("direction-type")]) {
			const matches = block.childrenOfType(Type);
			if (matches.length === 0) {
				continue;
			}
			if (replacement !== null && anchor === null) {
				const first = matches[0]!;
				block.replaceChild(first, replacement);
				for (const extra of matches.slice(1)) {
					extra.remove();
				}
				anchor = block;
				continue;
			}
			for (const match of matches) {
				match.remove();
			}
			if (block.children.length === 0) {
				block.remove();
			}
		}
		if (replacement !== null && anchor === null) {
			const block = new MElement("direction-type");
			block.append(replacement);
			this.insertBefore(
				block,
				this.children.find(
					(child): child is MElement =>
						child instanceof MElement && AFTER_DIRECTION_TYPE.has(child.tag),
				) ?? null,
			);
		}
	}
}

/** Build a detached `<direction>` from a spec, children in schema order. */
export function buildDirection(spec: DirectionSpec): Direction {
	const direction = new Direction();
	if (spec.placement != null) {
		direction.setAttribute("placement", spec.placement);
	}
	if (spec.directive) {
		direction.setDirective(true);
	}
	if (spec.metronome) {
		directionType(direction).append(buildMetronome(spec.metronome));
	}
	if (spec.segno) {
		directionType(direction).append(new MElement("segno"));
	}
	if (spec.coda) {
		directionType(direction).append(new MElement("coda"));
	}
	if (spec.words != null) {
		directionType(direction).append(buildWords(spec.words));
	}
	if (spec.dynamics != null) {
		const marks =
			typeof spec.dynamics === "string" ? [spec.dynamics] : spec.dynamics;
		directionType(direction).append(buildDynamics(marks));
	}
	if (spec.otherDirection != null) {
		const other =
			typeof spec.otherDirection === "string"
				? { text: spec.otherDirection }
				: spec.otherDirection;
		if (other.text == null && other.smufl == null) {
			throw new Error("mdom: an other-direction needs text or a smufl glyph");
		}
		const element = new MElement("other-direction");
		if (other.smufl != null) {
			element.setAttribute("smufl", other.smufl);
		}
		if (other.text != null) {
			element.setText(other.text);
		}
		directionType(direction).append(element);
	}
	if (direction.children.length === 0) {
		throw new Error(
			"mdom: a <direction> needs at least one of metronome, segno, coda, words, dynamics or otherDirection",
		);
	}
	if (spec.voice != null) {
		appendValue(direction, "voice", spec.voice);
	}
	if (spec.staff != null) {
		appendValue(direction, "staff", spec.staff);
	}
	if (spec.tempo != null || spec.sound) {
		const sound = new Sound();
		if (spec.tempo != null) {
			sound.setAttribute("tempo", String(spec.tempo));
		}
		writeSound(sound, spec.sound ?? {});
		direction.append(sound);
	}
	return direction;
}

/** Build a detached `<direction>` for a segno, coda or jump. */
export function buildNavigation(spec: NavigationSpec): Direction {
	const placement = spec.placement ?? "above";
	const staff = spec.staff;
	switch (spec.kind) {
		case "segno": {
			const id = spec.id ?? "segno";
			return buildDirection({
				segno: true,
				sound: { segno: id },
				placement,
				staff,
			});
		}
		case "coda": {
			const id = spec.id ?? "coda";
			return buildDirection({
				coda: true,
				sound: { coda: id },
				placement,
				staff,
			});
		}
		case "to-coda":
			return buildDirection({
				words: spec.text ?? "To Coda",
				sound: { toCoda: spec.id ?? "coda" },
				placement,
				staff,
			});
		case "da-capo":
			return buildDirection({
				words: spec.text ?? `D.C.${jumpUntil(spec.until)}`,
				sound: { daCapo: true },
				placement,
				staff,
			});
		case "dal-segno":
			return buildDirection({
				words: spec.text ?? `D.S.${jumpUntil(spec.until)}`,
				sound: { dalSegno: spec.id ?? "segno" },
				placement,
				staff,
			});
		case "fine":
			return buildDirection({
				words: spec.text ?? "Fine",
				sound: { fine: true },
				placement,
				staff,
			});
	}
}

/** The ` al Fine`/` al Coda` a D.C. or D.S. prints after itself. */
function jumpUntil(until: "fine" | "coda" | undefined): string {
	return until == null ? "" : ` al ${until === "fine" ? "Fine" : "Coda"}`;
}

/** Append a fresh `<direction-type>`, one per printable, which is how they print side by side. */
function directionType(direction: Direction): MElement {
	const block = new MElement("direction-type");
	direction.append(block);
	return block;
}

function buildWords(spec: string | WordsSpec): Words {
	const words = typeof spec === "string" ? { text: spec } : spec;
	const element = new Words();
	element.setText(words.text);
	if (words.fontStyle != null) {
		element.setAttribute("font-style", words.fontStyle);
	}
	if (words.fontWeight != null) {
		element.setAttribute("font-weight", words.fontWeight);
	}
	if (words.fontFamily != null) {
		element.setAttribute("font-family", words.fontFamily);
	}
	if (words.fontSize != null) {
		element.setAttribute("font-size", String(words.fontSize));
	}
	element.setJustify(words.justify ?? null);
	element.setHalign(words.halign ?? null);
	element.setValign(words.valign ?? null);
	return element;
}

function buildDynamics(marks: readonly string[]): Dynamics {
	const dynamics = new Dynamics();
	for (const mark of marks) {
		dynamics.append(new MElement(mark));
	}
	return dynamics;
}

/** `<direction>` children that follow `<direction-type>`. */
const AFTER_DIRECTION_TYPE = new Set([
	"offset",
	"footnote",
	"level",
	"voice",
	"staff",
	"sound",
	"listening",
]);

/** `<direction>` children that follow `<offset>`. */
const AFTER_OFFSET = new Set([
	"footnote",
	"level",
	"voice",
	"staff",
	"sound",
	"listening",
]);

/** `<direction>` children that follow `<voice>`. */
const AFTER_VOICE = new Set(["staff", "sound", "listening"]);

/** `<direction>` children that follow `<staff>`. */
const AFTER_STAFF = new Set(["sound", "listening"]);

/** A `<words>` to write: the text, and the font it is measured and drawn in. */
export interface WordsSpec {
	text: string;
	fontStyle?: string;
	fontWeight?: string;
	/** A comma-separated list of family names, or a generic family (`serif`). */
	fontFamily?: string;
	fontSize?: FontSize;
	justify?: TextAlign;
	halign?: TextAlign;
	valign?: TextVerticalAlign;
}

/**
 * A `<direction>` to write. At least one printable, a metronome, a segno or
 * coda sign, words, dynamics or an other-direction, is required, since that is what a
 * `<direction-type>` holds; each gets its own block, in the order listed here.
 * `tempo` and `sound` add the silent `<sound>` that makes the mark actually play
 * back.
 */
export interface DirectionSpec {
	metronome?: MetronomeSpec;
	/** Print a segno sign. Pair it with `sound.segno` so playback finds it. */
	segno?: boolean;
	/** Print a coda sign. Pair it with `sound.coda` so playback finds it. */
	coda?: boolean;
	words?: string | WordsSpec;
	/**
	 * Dynamic marking names. MusicXML names these by TAG (`<dynamics><sfz/>`), so
	 * a name is written through as a tag, spell it the way MusicXML does.
	 */
	dynamics?: string | string[];
	/**
	 * An `<other-direction>`: a direction MusicXML has no element for. A string
	 * is its text; `smufl` names the glyph that draws it.
	 */
	otherDirection?: string | { text?: string; smufl?: string };
	/** The `<sound>` `tempo` attribute, in quarter notes per minute. */
	tempo?: number;
	/** The repeat-structure playback, segno, coda and jump, on the `<sound>`. */
	sound?: SoundSpec;
	placement?: "above" | "below";
	staff?: string;
	voice?: string;
	/** Where in the measure, in quarter-note beats; the write cursor when omitted. */
	onset?: number;
	/**
	 * Print it where the system's first-measure attributes go, `directive="yes"`,
	 * as a tempo or style heading is, rather than over the note it starts at.
	 */
	directive?: boolean;
	/**
	 * An `<offset>` from the cursor position, in quarter-note beats; `sound`
	 * says whether playback moves with it or only the print does.
	 */
	offset?: OffsetSpec;
}

/**
 * A repeat-structure mark to write, printed and played: a segno or coda sign a
 * jump lands on, or the jump itself. Each prints what a reader expects (`D.S.
 * al Coda`, `To Coda`) unless `text` says otherwise, and carries the `<sound>`
 * attribute that makes playback take it. `id` pairs a jump with its landmark
 * when a score has several; the default pairs the one D.S. with the one segno
 * and the one to-coda with the one coda.
 */
export type NavigationSpec = (
	| { kind: "segno"; id?: string }
	| { kind: "coda"; id?: string }
	| { kind: "to-coda"; id?: string; text?: string }
	| { kind: "da-capo"; until?: "fine" | "coda"; text?: string }
	| {
			kind: "dal-segno";
			id?: string;
			until?: "fine" | "coda";
			text?: string;
	  }
	| { kind: "fine"; text?: string }
) & {
	/** Where in the measure, in quarter-note beats; the write cursor when omitted. */
	onset?: number;
	/** 'above' when omitted, where these marks print. */
	placement?: "above" | "below";
	staff?: string;
};
