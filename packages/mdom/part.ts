import {
	type MidiDevice,
	type MidiDeviceSpec,
	type MidiInstrument,
	type MidiInstrumentSpec,
	readMidiDevice,
	readMidiInstrument,
	readScoreInstrument,
	type ScoreInstrument,
	type ScoreInstrumentSpec,
	writeMidiDevice,
	writeMidiInstrument,
	writeScoreInstrument,
} from "./instrument";
import { MElement } from "./m-element";
import { required } from "./m-node";
import { appendValue, Measure } from "./measure";
import { Note, WRITE_DIVISIONS } from "./note";
import { memo, stampOf } from "./read-cache";
import { Score } from "./score";
import {
	insertMetadata,
	type NameDisplay,
	type NameDisplaySpec,
	nameDisplay,
	partMetadataOrder,
	setMetadataText,
	setNameDisplay,
} from "./score-metadata";
import {
	appliesToStaff,
	attributeBackFrom,
	divisionsBackFrom,
} from "./signature";
import type { StaffTuning } from "./staff-tuning";
import { Time } from "./time";
import { alignCursor } from "./timeline";

/** A `<part>`: a sequence of measures, keyed to a `<score-part>` by id. */
export class Part extends MElement {
	constructor() {
		super("part");
	}

	/**
	 * The part's id (IDREF to its `<score-part>`). Always present in valid
	 * MusicXML, and addPart sets one; absence is a malformed document.
	 */
	get id(): string {
		return required(this.getAttribute("id"), "id on <part>");
	}

	/** The score this part belongs to. An attached part always has one. */
	get score(): Score {
		return required(this.closest(Score), "<score-partwise> ancestor of <part>");
	}

	/**
	 * The part's measures, frozen and shared until its child list changes, so
	 * indexing it per measure is O(1). Copy it before sorting or splicing.
	 */
	get measures(): readonly Measure[] {
		return measuresOf(this);
	}

	/** The measure with this `number`, or null. */
	getMeasure(number: string): Measure | null {
		return (
			measuresOf(this).find((measure) => measure.number === number) ?? null
		);
	}

	/**
	 * Display name, resolved from this part's `<score-part><part-name>` in the
	 * `<part-list>` (a sibling cross-reference, joined by this part's id).
	 */
	get label(): string | null {
		return scorePartOf(this)?.child("part-name")?.text ?? null;
	}

	get abbreviation(): string | null {
		return scorePartOf(this)?.child("part-abbreviation")?.text ?? null;
	}
	get nameDisplay(): NameDisplay | null {
		return nameDisplay(scorePartOf(this)?.child("part-name-display") ?? null);
	}
	get abbreviationDisplay(): NameDisplay | null {
		return nameDisplay(
			scorePartOf(this)?.child("part-abbreviation-display") ?? null,
		);
	}
	/** Set the plain name without changing a separately specified display name. */
	setLabel(value: string): void {
		setMetadataText(
			required(scorePartOf(this), "<score-part> for part"),
			"part-name",
			value,
			partMetadataOrder,
		);
	}
	setAbbreviation(value: string | null): void {
		setMetadataText(
			required(scorePartOf(this), "<score-part> for part"),
			"part-abbreviation",
			value,
			partMetadataOrder,
		);
	}
	setNameDisplay(spec: NameDisplaySpec | null): void {
		this.setDisplay("part-name-display", spec);
	}
	setAbbreviationDisplay(spec: NameDisplaySpec | null): void {
		this.setDisplay("part-abbreviation-display", spec);
	}
	private setDisplay(tag: string, spec: NameDisplaySpec | null): void {
		setNameDisplay(
			required(scorePartOf(this), "<score-part> for part"),
			tag,
			spec,
			partMetadataOrder,
		);
	}

	/**
	 * MIDI program the part plays on, 1 to 128 as MusicXML numbers it (General
	 * MIDI's 0-based program plus one), resolved like {@link label} from this
	 * part's `<score-part><midi-instrument><midi-program>`. The first
	 * `<midi-instrument>` wins when the part declares several; read
	 * {@link getMidiInstrument} for a particular instrument's. Null when there is
	 * no `<score-part>`, `<midi-instrument>`, or `<midi-program>`, or its text is
	 * not an integer from 1 to 128.
	 */
	get program(): number | null {
		const text = scorePartOf(this)
			?.child("midi-instrument")
			?.child("midi-program")
			?.text?.trim();
		if (text == null || !/^\d+$/.test(text)) {
			return null;
		}
		const program = Number(text);
		return program >= 1 && program <= 128 ? program : null;
	}

	/**
	 * Every `<score-instrument>` the part declares, in document order. A part
	 * may declare several (divisi, percussion kits, doublings); a note picks
	 * among them with {@link Note.instrumentIds}.
	 */
	get instruments(): ScoreInstrument[] {
		return (scorePartOf(this)?.childrenNamed("score-instrument") ?? []).map(
			readScoreInstrument,
		);
	}

	/** The `<score-instrument>` with this id, or null. */
	getInstrument(id: string): ScoreInstrument | null {
		const node = instrumentNode(this, id);
		return node ? readScoreInstrument(node) : null;
	}

	/**
	 * Every `<midi-instrument>` in the part's `<score-part>`, in document order,
	 * including any whose id names no declared instrument.
	 */
	get midiInstruments(): MidiInstrument[] {
		return (scorePartOf(this)?.childrenNamed("midi-instrument") ?? []).map(
			readMidiInstrument,
		);
	}

	/** The `<midi-instrument>` assigned to the instrument with this id, or null. */
	getMidiInstrument(instrumentId: string): MidiInstrument | null {
		const node = midiNode(this, "midi-instrument", instrumentId);
		return node ? readMidiInstrument(node) : null;
	}

	/** Every `<midi-device>` in the part's `<score-part>`, in document order. */
	get midiDevices(): MidiDevice[] {
		return (scorePartOf(this)?.childrenNamed("midi-device") ?? []).map(
			readMidiDevice,
		);
	}

	/**
	 * The `<midi-device>` the instrument with this id plays through: one naming
	 * it, else one with no id (which applies to the whole part), else null.
	 */
	getMidiDevice(instrumentId: string): MidiDevice | null {
		const node =
			midiNode(this, "midi-device", instrumentId) ??
			midiNode(this, "midi-device", null);
		return node ? readMidiDevice(node) : null;
	}

	/**
	 * Declare a `<score-instrument>`, after any the part already declares. The
	 * id defaults to the first free `<part id>-I<n>`; an id already used in the
	 * document throws.
	 */
	addInstrument(spec: ScoreInstrumentSpec): ScoreInstrument {
		const scorePart = required(scorePartOf(this), "<score-part> for part");
		const id = spec.id ?? freeInstrumentId(this);
		if (documentIds(this).has(id)) {
			throw new Error(`id "${id}" is already used in the document`);
		}
		const node = new MElement("score-instrument");
		node.setAttribute("id", id);
		writeScoreInstrument(node, spec);
		insertMetadata(scorePart, node, partMetadataOrder);
		return readScoreInstrument(node);
	}

	/** Replace the identity of the instrument with this id; its MIDI fields stay. */
	setInstrument(id: string, spec: Omit<ScoreInstrumentSpec, "id">): void {
		writeScoreInstrument(requiredInstrument(this, id), spec);
	}

	/**
	 * Remove the instrument with this id, with the `<midi-instrument>` and
	 * `<midi-device>` assigned to it. Throws while a note still names it, since
	 * that note's `<instrument>` would dangle; reassign those notes first.
	 */
	removeInstrument(id: string): void {
		const node = requiredInstrument(this, id);
		if (
			this.measures.some((measure) =>
				measure.notes.some((note) => note.instrumentIds.includes(id)),
			)
		) {
			throw new Error(`notes still play instrument "${id}"`);
		}
		midiNode(this, "midi-instrument", id)?.remove();
		midiNode(this, "midi-device", id)?.remove();
		node.remove();
	}

	/**
	 * Set the MIDI playback of the instrument with this id, replacing every
	 * field of any existing assignment; null removes it.
	 */
	setMidiInstrument(
		instrumentId: string,
		spec: MidiInstrumentSpec | null,
	): void {
		requiredInstrument(this, instrumentId);
		const existing = midiNode(this, "midi-instrument", instrumentId);
		if (spec === null) {
			existing?.remove();
			return;
		}
		const node = existing ?? new MElement("midi-instrument");
		writeMidiInstrument(node, spec);
		if (!existing) {
			node.setAttribute("id", instrumentId);
			// Right after its own device, so each device/instrument pair stays together.
			const device = midiNode(this, "midi-device", instrumentId);
			const scorePart = required(scorePartOf(this), "<score-part> for part");
			scorePart.insertBefore(node, device ? nextSibling(device) : null);
		}
	}

	/**
	 * Set the MIDI device the instrument with this id plays through, or with a
	 * null id the device for the whole part; a null spec removes it.
	 */
	setMidiDevice(
		instrumentId: string | null,
		spec: MidiDeviceSpec | null,
	): void {
		if (instrumentId !== null) {
			requiredInstrument(this, instrumentId);
		}
		const existing = midiNode(this, "midi-device", instrumentId);
		if (spec === null) {
			existing?.remove();
			return;
		}
		if (existing) {
			writeMidiDevice(existing, spec);
			return;
		}
		const node = new MElement("midi-device");
		if (instrumentId !== null) {
			node.setAttribute("id", instrumentId);
		}
		writeMidiDevice(node, spec);
		const scorePart = required(scorePartOf(this), "<score-part> for part");
		// A part-wide device leads the MIDI sequence; an instrument's own device
		// sits just before its <midi-instrument>, or last until one is added.
		const before =
			instrumentId === null
				? (scorePart.children.find(
						(child) =>
							child instanceof MElement &&
							(child.tag === "midi-device" || child.tag === "midi-instrument"),
					) ?? null)
				: midiNode(this, "midi-instrument", instrumentId);
		scorePart.insertBefore(node, before);
	}

	/** Append a `<measure>`, numbered after the last one when `number` is omitted. */
	addMeasure(opts?: MeasureNumberOptions): Measure {
		const measure = new Measure();
		measure.setAttribute(
			"number",
			opts?.number ?? String(measuresOf(this).length + 1),
		);
		this.append(measure);
		return measure;
	}

	/**
	 * Insert a new `<measure>` at `index` (appending when `index` is the measure
	 * count). Numbering is the caller's to set, a non-musical spacer measure
	 * legitimately wants none, so unlike {@link addMeasure} this assigns one only
	 * when asked. Pair it with {@link Measure.copySignaturesFrom} when the new
	 * measure lands before the declarations it needs.
	 */
	insertMeasureAt(index: number, opts?: MeasureNumberOptions): Measure {
		const measure = new Measure();
		if (opts?.number != null) {
			measure.setAttribute("number", opts.number);
		}
		this.insertBefore(measure, measuresOf(this)[index] ?? null);
		return measure;
	}

	/**
	 * Insert a complete measure after `measure`, with the signatures in effect at
	 * its end and one whole-measure rest per staff. Ordinary consecutive numeric
	 * measure runs are renumbered; pickup, nonnumeric, suffixed, and unset numbers
	 * are preserved. With no time signature, each rest uses 4/4.
	 */
	insertMeasureAfter(measure: Measure): Measure {
		const index = measureIndexIn(this, measure);
		if (index < 0) {
			throw new Error("mdom: measure to insert after is not in this part");
		}
		return insertCompleteMeasureAt(this, index + 1);
	}

	/**
	 * Remove `measure`, unlinking any span endpoint outside it, materializing
	 * carried signatures on the next measure when removing the first bar, and
	 * preserving a final or repeat-end right barline on the preceding measure.
	 * Ordinary consecutive numeric runs are renumbered as after insertion.
	 * Removing the only measure is a no-op.
	 */
	removeMeasure(measure: Measure): void {
		const index = measureIndexIn(this, measure);
		if (index < 0) {
			throw new Error("mdom: measure to remove is not in this part");
		}
		const measures = measuresOf(this);
		if (measures.length === 1) {
			return;
		}
		const numbering = numberingRuns(this);
		if (index === 0) {
			measures[1]?.materializeSignatures();
		}
		unlinkCrossingSpans(measure);
		const previous = measures[index - 1];
		if (previous) {
			preserveRightBarline(measure, previous);
		}
		measure.remove();
		renumberMeasures(this, numbering);
	}

	/**
	 * The `<staff-tuning>` declarations for `staff` (default '1'): the first
	 * `<staff-details>` anywhere in the part that carries them. Tuning is
	 * effectively a per-part constant, like {@link partSymbol}, use
	 * {@link Measure.getStaffTunings} when a mid-score retuning matters.
	 */
	getStaffTunings(staff = "1"): StaffTuning[] {
		for (const measure of measuresOf(this)) {
			const tunings = measure.getStaffTunings(staff);
			if (tunings.length > 0) {
				return tunings;
			}
		}
		return [];
	}

	/**
	 * `<staves>` count (first declaration in any measure's attributes); when never
	 * declared, the highest staff number a `<clef number>` or note `<staff>` uses
	 * (1 for a single staff).
	 */
	get staveCount(): number {
		for (const measure of measuresOf(this)) {
			for (const attrs of measure.childrenNamed("attributes")) {
				const staves = attrs.child("staves")?.text;
				if (staves != null) {
					return Number(staves);
				}
			}
		}
		return this.highestStaffNumber();
	}

	/**
	 * The highest staff number the part uses, from its numbered `<clef>`s and its
	 * notes' `<staff>`s (1 when none): what some exporters write instead of a
	 * `<staves>` declaration.
	 */
	private highestStaffNumber(): number {
		if (loneClefStaffOf(this) !== null) {
			return 1;
		}
		let highest = 1;
		const take = (text: string | null | undefined) => {
			const number = Number(text);
			if (Number.isInteger(number) && number > highest) {
				highest = number;
			}
		};
		for (const measure of measuresOf(this)) {
			for (const attrs of measure.childrenNamed("attributes")) {
				for (const clef of attrs.childrenNamed("clef")) {
					take(clef.getAttribute("number"));
				}
			}
			for (const note of measure.childrenNamed("note")) {
				take(note.child("staff")?.text);
			}
		}
		return highest;
	}

	/**
	 * The `<part-symbol>` connector joining a multi-staff part's staves (first
	 * declaration in any measure's attributes); null when never declared. It is
	 * effectively a per-part constant, so it lives here rather than per-measure.
	 */
	get partSymbol(): "none" | "line" | "bracket" | "brace" | "square" | null {
		for (const measure of measuresOf(this)) {
			for (const attrs of measure.childrenNamed("attributes")) {
				const symbol = attrs.child("part-symbol")?.text?.trim();
				if (symbol != null) {
					return symbol as "none" | "line" | "bracket" | "brace" | "square";
				}
			}
		}
		return null;
	}
}

/** The part's measures, cached until its child list changes. Never mutate it. */
export function measuresOf(part: Part): readonly Measure[] {
	return memo(part, "measures", stampOf(part, "children"), () =>
		Object.freeze(part.childrenOfType(Measure)),
	);
}

/**
 * When a part has no `<staves>`, no clef for staff 1 (numbered 1 or
 * unnumbered), no note with `<staff>`, and every `<clef>` shares one integer
 * staff number > 1 (as Sibelius writes when exporting one hand of a piano
 * part), return that staff number so single-staff reads map staff "1" to it.
 */
export function loneClefStaffOf(part: Part): string | null {
	return memo(part, "lone-clef-staff", stampOf(part, "subtree"), () => {
		let loneStaff: string | null = null;
		let hasNote = false;
		for (const measure of measuresOf(part)) {
			for (const attrs of measure.childrenNamed("attributes")) {
				if (attrs.child("staves") != null) {
					return null;
				}
				for (const clef of attrs.childrenNamed("clef")) {
					const raw = clef.getAttribute("number");
					if (raw == null || raw === "1") {
						return null;
					}
					const number = Number(raw);
					if (!Number.isInteger(number) || number <= 1) {
						return null;
					}
					const normalized = String(number);
					if (loneStaff === null) {
						loneStaff = normalized;
					} else if (loneStaff !== normalized) {
						return null;
					}
				}
			}
			for (const note of measure.childrenNamed("note")) {
				hasNote = true;
				if (note.child("staff") != null) {
					return null;
				}
			}
		}
		return hasNote ? loneStaff : null;
	});
}

/**
 * Map a caller's staff number for clef and `<staff-details>` reads when the
 * part uses a lone numbered clef as its single staff: staff "1" reads from
 * that clef's number, and that number itself is absent (returns null).
 */
export function resolveReadStaff(
	part: Part | null,
	staff: string,
): string | null {
	const lone = part ? loneClefStaffOf(part) : null;
	if (lone === null) {
		return staff;
	}
	if (staff === "1") {
		return lone;
	}
	if (staff === lone) {
		return null;
	}
	return staff;
}

/** `measure`'s position among `part`'s measures; -1 when it isn't one of them. */
export function measureIndexIn(part: Part, measure: Measure): number {
	const indexes = memo(
		part,
		"measure-indexes",
		stampOf(part, "children"),
		() =>
			new Map(measuresOf(part).map((each, index) => [each, index] as const)),
	);
	return indexes.get(measure) ?? -1;
}

/**
 * Insert a complete, balanced measure into `part` at `index`, carrying active
 * signatures, seeding a whole-measure rest on every staff, and renumbering
 * ordinary consecutive numeric runs.
 */
export function insertCompleteMeasureAt(part: Part, index: number): Measure {
	const measures = measuresOf(part);
	if (!Number.isInteger(index) || index < 0 || index > measures.length) {
		throw new RangeError(
			`mdom: measure index ${index} out of range 0..${measures.length}`,
		);
	}
	const previous = index > 0 ? measures[index - 1] : undefined;
	const next = measures[index];
	const reference = previous ?? next;
	const divisions =
		(reference
			? divisionsBackFrom(reference, reference.children.length)
			: null) ?? WRITE_DIVISIONS;
	const staveCount = Math.max(
		1,
		reference
			? Math.max(reference.staveCount, part.staveCount)
			: part.staveCount,
	);
	const staffDurations: Array<{ staff: string; duration: number }> = [];
	for (let staffNumber = 1; staffNumber <= staveCount; staffNumber++) {
		const staff = String(staffNumber);
		const time = previous
			? attributeBackFrom(
					previous,
					previous.children.length,
					`time-at-end:${staff}`,
					(attrs) =>
						attrs
							.childrenOfType(Time)
							.find((candidate) => appliesToStaff(candidate, staff)),
				)
			: next
				? next.getTime(staff)
				: null;
		staffDurations.push({
			staff,
			duration: measureRestDuration(time, divisions),
		});
	}
	const numbering = numberingRuns(part);
	const inserted = part.insertMeasureAt(index);
	// Inserting at index > 0 relies on MusicXML carry-forward from `previous` so
	// subsequent edits to earlier bars' key/time/clef signatures propagate cleanly.
	// Only index 0 needs explicit signatures copied from the displaced first bar.
	if (!previous && next) {
		inserted.copySignaturesFrom(next);
	}
	if (divisionsBackFrom(inserted, inserted.children.length) === null) {
		inserted.setDivisions(divisions);
	}
	if (staveCount === 1) {
		inserted.append(buildMeasureRest(staffDurations[0]!.duration, "1"));
	} else {
		const usedVoices = new Set<string>();
		for (let i = 0; i < staffDurations.length; i++) {
			const { staff, duration } = staffDurations[i]!;
			const voice = pickStaffVoice(reference, staff, i + 1, usedVoices);
			usedVoices.add(voice);
			if (i > 0) {
				alignCursor(inserted, 0);
			}
			inserted.append(buildMeasureRest(duration, voice, staff));
		}
	}
	renumberMeasures(part, numbering, inserted);
	if (inserted.getAttribute("number") === null) {
		inserted.setAttribute("number", String(index + 1));
	}
	return inserted;
}

function pickStaffVoice(
	reference: Measure | undefined,
	staff: string,
	staffNumber: number,
	usedVoices: ReadonlySet<string>,
): string {
	const existing = reference?.notes.find((note) => note.staff === staff)?.voice;
	if (existing && !usedVoices.has(existing)) {
		return existing;
	}
	let candidate = staffNumber;
	while (usedVoices.has(String(candidate))) {
		candidate++;
	}
	return String(candidate);
}

function buildMeasureRest(duration: number, voice = "1", staff?: string): Note {
	const note = new Note();
	const rest = new MElement("rest");
	rest.setAttribute("measure", "yes");
	note.append(rest);
	appendValue(note, "duration", String(duration));
	appendValue(note, "voice", voice);
	if (staff != null) {
		appendValue(note, "staff", staff);
	}
	return note;
}

export function measureRestDuration(
	time: Time | null,
	divisions: number,
): number {
	if (!time) {
		return 4 * divisions;
	}
	if (time.isSenzaMisura) {
		throw new Error("mdom: cannot fill a complete unmetered measure");
	}
	let duration = 0;
	for (const component of time.components) {
		const pieces = component.beats.split("+");
		const beatType = Number(component.beatType);
		if (
			pieces.some((piece) => !/^\d+$/.test(piece)) ||
			!Number.isFinite(beatType) ||
			beatType <= 0
		) {
			throw new Error(
				"mdom: cannot fill a measure with an invalid time signature",
			);
		}
		const beats = pieces.reduce((sum, piece) => sum + Number(piece), 0);
		duration += (beats * 4 * divisions) / beatType;
	}
	if (!Number.isInteger(duration) || duration <= 0) {
		throw new Error("mdom: measure duration is not representable in divisions");
	}
	return duration;
}

interface NumberingRun {
	start: number;
}

function numberingRuns(part: Part): Map<Measure, NumberingRun> {
	const result = new Map<Measure, NumberingRun>();
	let current: Array<{ measure: Measure; number: number }> = [];
	const flush = () => {
		if (
			current.length > 0 &&
			current.every(
				(entry, index) =>
					index === 0 || entry.number === current[index - 1]!.number + 1,
			)
		) {
			const run = { start: current[0]!.number };
			for (const entry of current) {
				result.set(entry.measure, run);
			}
		}
		current = [];
	};
	for (const measure of measuresOf(part)) {
		const number = ordinaryMeasureNumber(measure);
		if (number === null) {
			flush();
		} else {
			current.push({ measure, number });
		}
	}
	flush();
	return result;
}

function ordinaryMeasureNumber(measure: Measure): number | null {
	const raw = measure.getAttribute("number");
	if (measure.isImplicit || raw === null || !/^\d+$/.test(raw)) {
		return null;
	}
	const number = Number(raw);
	return Number.isSafeInteger(number) ? number : null;
}

function renumberMeasures(
	part: Part,
	numbering: ReadonlyMap<Measure, NumberingRun>,
	inserted?: Measure,
): void {
	let current: Measure[] = [];
	const flush = () => {
		const existing = current.filter((measure) => measure !== inserted);
		const first = existing[0];
		const run = first ? numbering.get(first) : undefined;
		if (run && existing.every((measure) => numbering.get(measure) === run)) {
			current.forEach((measure, index) => {
				measure.setAttribute("number", String(run.start + index));
			});
		}
		current = [];
	};
	for (const measure of measuresOf(part)) {
		if (measure === inserted || ordinaryMeasureNumber(measure) !== null) {
			current.push(measure);
		} else {
			flush();
		}
	}
	flush();
}

type SpanMarker = MElement & { readonly partner: MElement | null };

function spanMarkers(measure: Measure): SpanMarker[] {
	return [
		...measure.notes.flatMap((note) => [
			...note.slurs,
			...note.ties,
			...note.tuplets,
			...note.wavyLines,
			...note.hammerOns,
			...note.pullOffs,
			...note.slides,
			...note.glissandos,
		]),
		...measure.directions.flatMap((direction) => [
			...direction.wedges,
			...direction.pedals,
			...direction.octaveShifts,
			...direction.brackets,
			...direction.dashes,
		]),
	] as SpanMarker[];
}

function unlinkCrossingSpans(measure: Measure): void {
	const crossings = spanMarkers(measure).flatMap((marker) => {
		const partner = marker.partner;
		return partner && partner.closest(Measure) !== measure
			? [{ marker, partner }]
			: [];
	});
	for (const { marker, partner } of crossings) {
		const tiedEnds =
			marker.tag === "tied"
				? [marker, partner].flatMap((end) => {
						const note = end.closest(Note);
						const type = end.getAttribute("type");
						return note && (type === "start" || type === "stop")
							? [{ note, type: type as "start" | "stop" }]
							: [];
					})
				: [];
		marker.remove();
		partner.remove();
		for (const { note, type } of tiedEnds) {
			if (!note.ties.some((tie) => tie.getAttribute("type") === type)) {
				note.setPlaybackTie(type, false);
			}
		}
	}
}

function preserveRightBarline(removed: Measure, previous: Measure): void {
	const isBoundary = (barline: (typeof removed.barlines)[number]) =>
		barline.location === "right" &&
		(barline.barStyle === "light-heavy" || barline.repeat === "backward");
	if (previous.barlines.some(isBoundary)) {
		return;
	}
	for (const barline of removed.barlines.filter(isBoundary)) {
		previous.append(barline);
	}
}

/** `part`'s `<score-part>` in the `<part-list>`, joined by id; null when absent. */
function scorePartOf(part: Part): MElement | null {
	return (
		part
			.closest(Score)
			?.child("part-list")
			?.childrenNamed("score-part")
			.find((entry) => entry.getAttribute("id") === part.id) ?? null
	);
}

function instrumentNode(part: Part, id: string): MElement | null {
	return (
		scorePartOf(part)
			?.childrenNamed("score-instrument")
			.find((node) => node.getAttribute("id") === id) ?? null
	);
}

function requiredInstrument(part: Part, id: string): MElement {
	const node = instrumentNode(part, id);
	if (!node) {
		throw new Error(`part "${part.id}" declares no instrument "${id}"`);
	}
	return node;
}

/** The `<tag>` in `part`'s `<score-part>` whose id is `id` (null: has no id). */
function midiNode(
	part: Part,
	tag: "midi-instrument" | "midi-device",
	id: string | null,
): MElement | null {
	return (
		scorePartOf(part)
			?.childrenNamed(tag)
			.find((node) => node.getAttribute("id") === id) ?? null
	);
}

function nextSibling(node: MElement): MElement | null {
	const siblings = node.parent?.children ?? [];
	return (
		siblings
			.slice(siblings.indexOf(node) + 1)
			.find((sibling) => sibling instanceof MElement) ?? null
	);
}

/** Tags whose `id` is an IDREF to another element, not an ID of its own. */
const idReferenceTags = new Set([
	"part",
	"instrument",
	"midi-instrument",
	"midi-device",
]);

/** Every XML ID in the document, which score-instrument ids must not repeat. */
function documentIds(part: Part): Set<string> {
	const ids = new Set<string>();
	const visit = (node: MElement) => {
		const id = node.getAttribute("id");
		if (id !== null && !idReferenceTags.has(node.tag)) {
			ids.add(id);
		}
		for (const child of node.childrenOfType(MElement)) {
			visit(child);
		}
	};
	visit(part.score);
	return ids;
}

function freeInstrumentId(part: Part): string {
	const used = documentIds(part);
	let index = 1;
	while (used.has(`${part.id}-I${index}`)) {
		index++;
	}
	return `${part.id}-I${index}`;
}

interface MeasureNumberOptions {
	number?: string;
}
