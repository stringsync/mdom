// SPDX-License-Identifier: MPL-2.0
// GPIF field interpretation adapted from alphaTab's GpifParser. See THIRD_PARTY.md.
// Copyright © 2025 Daniel Kuschny and Contributors.
import type { NavigationSpec } from "./direction";
import { GuitarProBeatEffectReader } from "./guitar-pro-beat-effect-reader";
import { BAROQUE_ORNAMENTS } from "./guitar-pro-beat-effect-tables";
import type { GuitarProPartConfiguration } from "./guitar-pro-configuration";
import { readDiagram } from "./guitar-pro-diagrams";
import {
	displayOfStaffLine,
	drumGlyph,
	type GuitarProDrumArticulation,
	gp6ArticulationId,
	guitarProDrumKit,
	noteheadOfGlyph,
	readDrumKit,
} from "./guitar-pro-drum-kit";
import { GuitarProLyrics } from "./guitar-pro-lyrics";
import type { GuitarProOptions } from "./guitar-pro-options";
import { GuitarProPlayback } from "./guitar-pro-playback";
import {
	type GuitarProTrackTransposition,
	readTrackTransposition,
	writtenKeyFifths,
	ZERO_TRANSPOSITION,
} from "./guitar-pro-transposition";
import { GuitarProValues } from "./guitar-pro-values";
import { GuitarProXml as X } from "./guitar-pro-xml";
import type { HarmonySpec } from "./harmony";
import { MDocument } from "./m-document";
import { MElement } from "./m-element";
import { required } from "./m-node";
import { appendValue, type Measure, placeInAttributes } from "./measure";
import { buildPitch, Note, type PitchSpec } from "./note";
import { Ornament, type OrnamentType } from "./ornament";
import type { Part } from "./part";
import { transposePitch } from "./pitch";
import { StaffDetails } from "./staff-details";
import { StaffTuning } from "./staff-tuning";
import type { WavyLine } from "./wavy-line";

/** Resolves GPIF tables straight into the MusicXML-backed mdom tree. */
export class GuitarProDocumentReader {
	private readonly values: GuitarProValues;
	/** The parsed tempo automations of each bar, in order; null until first read. */
	private tempoChanges: Map<number, TempoChange[]> | null = null;
	private effects: GuitarProBeatEffectReader;
	/** Notes that start a hammer-on, pull-off or slide, by their GPIF source, until the next note on their string arrives. */
	private readonly legatoOrigins = new Map<Note, MElement>();
	/** Each voice's open slur, from the first note of a run of GPIF Legato origin beats to the latest note in it. */
	private readonly slurChains = new Map<string, { first: Note; last: Note }>();
	/**
	 * The part's ties, legato marks and vibratos, added once its notes are all in
	 * place: each add then extends the part's spanner number index rather than
	 * rescanning a part that grew since the last one.
	 */
	private spans: (() => void)[] = [];
	/** Wide vibratos among `spans`, marked after them so no add sees a write between. */
	private wideVibratos: WavyLine[] = [];
	constructor(
		private readonly xml: X,
		opts: GuitarProOptions = {},
	) {
		this.values = new GuitarProValues(opts);
		this.effects = new GuitarProBeatEffectReader(this.values);
	}
	read(config: boolean[] | GuitarProPartConfiguration = []): MDocument {
		const tablature = Array.isArray(config) ? config : config.tablature;
		const multiTrackMultiBarRest = Array.isArray(config)
			? false
			: config.multiTrackMultiBarRest;
		const perTrackMultiBarRest = Array.isArray(config)
			? []
			: config.perTrackMultiBarRest;
		const root = this.xml.root;
		const trackIds = X.refs(root.child("MasterTrack")?.child("Tracks"));
		const tracks = trackIds.map((id) => this.xml.get("Tracks", id));
		const masters = required(
			root.child("MasterBars"),
			"GPIF MasterBars",
		).childrenNamed("MasterBar");
		if (!tracks.length || !masters.length) {
			throw new Error(
				"Guitar Pro score must have at least one track and measure",
			);
		}
		if (
			root.child("AudioTracks")?.childrenOfType(MElement).length ||
			root.child("BackingTrack")
		) {
			this.values.unsupported("embedded audio");
		}
		const doc = MDocument.empty();
		const info = root.child("Score");
		if (info?.child("Title")?.text) {
			appendValue(doc.score, "movement-title", info.child("Title")!.text!);
		}
		const identification = new MElement("identification");
		for (const [tag, type] of [
			["Music", "composer"],
			["Words", "lyricist"],
			["Artist", "artist"],
		]) {
			const text = info?.child(tag!)?.text;
			if (text) {
				appendValue(identification, "creator", text).setAttribute(
					"type",
					type!,
				);
			}
		}
		if (info?.child("Copyright")?.text) {
			appendValue(identification, "rights", info.child("Copyright")!.text!);
		}
		doc.score.append(identification);
		let barOffset = 0;
		const totalStaves = tracks.reduce(
			(count, mElement) =>
				count + (mElement.child("Staves")?.childrenNamed("Staff").length || 1),
			0,
		);
		for (const [index, track] of tracks.entries()) {
			this.effects = new GuitarProBeatEffectReader(this.values);
			const sustainPedals = this.effects.readSustainPedals(
				track,
				masters.length,
			);
			const sound =
				track.child("Sounds")?.child("Sound")?.child("MIDI") ??
				track.child("GeneralMidi");
			const program = GuitarProValues.integer(
				Number(sound?.child("Program")?.text ?? 0),
				"MIDI program",
				0,
				127,
			);
			const connection =
				track.child("MidiConnection") ?? track.child("GeneralMidi");
			const channel = GuitarProValues.integer(
				Number(connection?.child("PrimaryChannel")?.text ?? 0),
				"MIDI channel",
				0,
				15,
			);
			const staffNodes = track.child("Staves")?.childrenNamed("Staff") ?? [
				track,
			];
			if (!staffNodes.length) {
				throw new Error("Guitar Pro track has no staves");
			}
			const instrumentRef =
				track.child("Instrument")?.getAttribute("ref") ?? "";
			const hasNeutralClef =
				channel === 9 &&
				masters.some((master) => {
					const barIds = X.refs(master.child("Bars"));
					for (let i = 0; i < staffNodes.length; i++) {
						const barId = barIds[barOffset + i];
						if (
							barId &&
							barId !== "-1" &&
							this.xml.get("Bars", barId).child("Clef")?.text === "Neutral"
						) {
							return true;
						}
					}
					return false;
				});
			const percussion =
				/drum|percussion/i.test(
					track.child("InstrumentSet")?.child("Type")?.text ?? "",
				) ||
				track
					.child("InstrumentSet")
					?.child("Elements")
					?.childrenNamed("Element")
					.some((mElement) => mElement.child("Type")?.text === "percussion") ||
				track.child("GeneralMidi")?.getAttribute("table") === "Percussion" ||
				/drum|percussion/i.test(instrumentRef) ||
				hasNeutralClef;
			const mix = GuitarProPlayback.readChannelStrip(track);
			const part = doc.score.addPart({ name: track.child("Name")?.text ?? "" });
			let drums: Drums | null = null;
			if (percussion) {
				// Each drum becomes its own score-instrument, declared as notes use it.
				const fileKit = readDrumKit(
					track.child("InstrumentSet") ?? new MElement("InstrumentSet"),
				);
				drums = {
					kit: fileKit.length ? fileKit : [...guitarProDrumKit],
					indexed: fileKit.length > 0,
					part,
					channel: channel + 1,
					program: program + 1,
					volume: mix.volume,
					pan: mix.pan,
					declared: new Set(),
				};
			} else {
				const scorePart = doc.score
					.child("part-list")!
					.childrenNamed("score-part")
					.at(-1)!;
				const instrument = new MElement("score-instrument");
				instrument.setAttribute("id", `${part.id}-I1`);
				appendValue(instrument, "instrument-name", part.label || "Instrument");
				scorePart.append(instrument);
				const midi = new MElement("midi-instrument");
				midi.setAttribute("id", `${part.id}-I1`);
				appendValue(midi, "midi-channel", String(channel + 1));
				appendValue(midi, "midi-program", String(program + 1));
				if (mix.volume !== null) {
					appendValue(midi, "volume", String(mix.volume));
				}
				if (mix.pan !== null) {
					appendValue(midi, "pan", String(mix.pan));
				}
				scorePart.append(midi);
			}
			const transposition = drums
				? ZERO_TRANSPOSITION
				: readTrackTransposition(track, masters[0]);
			const staves = staffNodes.map((node, i) =>
				this.staff(
					node,
					track,
					String(i + 1),
					drums,
					transposition,
					tablature[index],
				),
			);
			// Tie destinations identify their predecessor by string, or pitch for notation-only data.
			const previousNotes = new Map<string, Note>();
			for (const [measureIndex, master] of masters.entries()) {
				const measure = part.addMeasure();
				const tempos = this.readMaster(master, measure);
				const passes = this.endingPasses(master);
				if (
					passes.length &&
					String(passes) !==
						String(this.endingPasses(masters[measureIndex - 1]))
				) {
					measure.addEnding({ type: "start", number: passes });
				}
				const directions = this.directions(master);
				for (const spec of directions.targets) {
					measure.addNavigation(spec);
				}
				this.readFeel(master, masters[measureIndex - 1], measure);
				measure.setStaveCount(staves.length);
				const barIds = X.refs(master.child("Bars"));
				if (barIds.length !== totalStaves) {
					throw new Error(
						`Invalid GPIF bar count in measure ${measure.number}`,
					);
				}
				const bars = staves.map((_, i) => {
					const id = barIds[barOffset + i]!;
					return id === "-1" ? null : this.xml.get("Bars", id);
				});
				const divisions = this.divisions(bars);
				measure.setDivisions(divisions);
				const barBeats =
					(Number(measure.getTime()!.beats) * 4) /
					Number(measure.getTime()!.beatType);
				const pedals = [...(sustainPedals.get(measureIndex) ?? [])];
				let cursor = 0;
				for (const [staffIndex, staff] of staves.entries()) {
					const bar = bars[staffIndex] ?? null;
					this.readStaff(staff, bar, master, measure);
					const voices = bar ? X.refs(bar.child("Voices")) : ["-1"];
					if (voices.length > 4) {
						throw new Error(
							"Guitar Pro supports at most four voices per staff",
						);
					}
					if (!voices.length) {
						voices.push("-1");
					}
					for (const [slot, id] of voices.entries()) {
						if (id === "-1" && slot !== 0) {
							continue;
						}
						const beats =
							id === "-1"
								? []
								: X.refs(this.xml.get("Voices", id).child("Beats")).map((ref) =>
										this.xml.get("Beats", ref),
									);
						if (!beats.length && slot !== 0) {
							continue;
						}
						if (cursor > 0) {
							appendValue(X.add(measure, "backup"), "duration", String(cursor));
						}
						cursor = 0;
						const voice = String(staffIndex * 4 + slot + 1);
						const pedalTrack = staffIndex === staves.length - 1 && slot === 0;
						const emitPedalsUpTo = () => {
							while (
								pedalTrack &&
								pedals.length &&
								Math.round(pedals[0]!.position * barBeats * divisions) <= cursor
							) {
								const pedal = pedals.shift()!;
								cursor = this.effects.emitPedal(
									measure,
									pedal.type,
									staff.id,
									Math.round(pedal.position * barBeats * divisions),
									cursor,
									true,
								);
							}
						};
						if (!beats.length) {
							if (staffIndex === 0 && slot === 0) {
								this.addTempos(measure, tempos, 0, barBeats);
							}
							emitPedalsUpTo();
							cursor = this.readBeat(
								null,
								measure,
								staff,
								voice,
								true,
								previousNotes,
							);
						}
						for (const beat of beats) {
							if (staffIndex === 0 && slot === 0) {
								this.addTempos(measure, tempos, cursor / divisions, barBeats);
							}
							emitPedalsUpTo();
							const fullRest =
								beats.length === 1 &&
								!X.refs(beat.child("Notes")).length &&
								this.rhythm(beat).type === "whole";
							cursor += this.readBeat(
								beat,
								measure,
								staff,
								voice,
								fullRest,
								previousNotes,
							);
						}
						if (pedalTrack && pedals.length) {
							for (const pedal of pedals) {
								cursor = this.effects.emitPedal(
									measure,
									pedal.type,
									staff.id,
									Math.round(pedal.position * barBeats * divisions),
									cursor,
									false,
								);
							}
							pedals.length = 0;
						}
					}
				}
				if (tempos.length) {
					this.values.unsupported("mid-measure or gradual tempo changes");
				}
				for (const spec of directions.jumps) {
					measure.addNavigation({ ...spec, onset: barBeats });
				}
				this.effects.readFermatas(master, measure);
				const repeat = master.child("Repeat");
				if (
					repeat?.getAttribute("end") === "true" ||
					master.child("DoubleBar")
				) {
					const times =
						repeat?.getAttribute("end") === "true"
							? GuitarProValues.integer(
									Number(repeat.getAttribute("count") ?? 2),
									"repeat count",
									2,
									100,
								)
							: undefined;
					measure.addBarline({
						barStyle: times ? "light-heavy" : "light-light",
						repeat: times ? { direction: "backward", times } : undefined,
					});
				}
				const nextPasses = this.endingPasses(masters[measureIndex + 1]);
				if (passes.length && String(passes) !== String(nextPasses)) {
					measure.addEnding({
						type:
							repeat?.getAttribute("end") === "true" || nextPasses.length
								? "stop"
								: "discontinue",
						number: passes,
					});
				}
				if (
					measureIndex === 0 &&
					root.child("MasterTrack")?.child("Anacrusis")
				) {
					measure.setAttribute("implicit", "yes");
				}
			}
			for (const voice of [...this.slurChains.keys()]) {
				this.closeSlur(voice);
			}
			for (const add of this.spans) {
				add();
			}
			this.spans = [];
			for (const line of this.wideVibratos) {
				line.setAttribute("smufl", GuitarProValues.wideVibrato);
			}
			this.wideVibratos = [];
			// A hammer-on with nothing after it on its string joins nothing; a slide still draws.
			const slides = [...this.legatoOrigins.values()].filter(
				(source) =>
					Number(X.property(source, "Slide")?.child("Flags")?.text ?? 0) & 3,
			);
			this.legatoOrigins.clear();
			if (slides.length) {
				this.values.unsupported("slides with no following note");
			}
			this.effects.finish();
			GuitarProLyrics.read(track, part);

			if (drums) {
				this.sortDrums(part);
			}
			barOffset += staves.length;
		}
		if (multiTrackMultiBarRest || perTrackMultiBarRest.some(Boolean)) {
			applyMultiBarRests(doc, multiTrackMultiBarRest, perTrackMultiBarRest);
		}
		return doc;
	}
	private staff(
		node: MElement,
		track: MElement,
		id: string,
		drums: Drums | null,
		transposition: GuitarProTrackTransposition,
		show?: boolean,
	): StaffContext {
		const tuning = X.refs(X.property(node, "Tuning")?.child("Pitches")).map(
			(count) => GuitarProValues.integer(Number(count), "tuning pitch", 0, 127),
		);
		const capo = GuitarProValues.integer(
			Number(X.property(node, "CapoFret")?.child("Fret")?.text ?? 0),
			"capo",
			0,
			36,
		);
		if (
			Number(X.property(node, "PartialCapoFret")?.child("Fret")?.text ?? 0) !==
			0
		) {
			this.values.unsupported("partial capo");
		}
		// Guitar Pro 7+ keeps diagrams per staff, Guitar Pro 6 per track.
		const collection =
			X.property(node, "DiagramCollection") ??
			X.property(track, "DiagramCollection");
		const diagrams = new Map(
			(collection?.child("Items")?.childrenNamed("Item") ?? []).map((item) => [
				required(item.getAttribute("id"), "GPIF diagram id"),
				item,
			]),
		);
		// Drum tabs have no strings to number, so percussion stays on its staff.
		return {
			id,
			tuning,
			capo,
			tablature: !drums && (show ?? tuning.length > 0),
			transposition,
			diagrams,
			chords: new Map(),
			drums,
		};
	}
	private readMaster(master: MElement, measure: Measure): TempoChange[] {
		const time = required(
			master.child("Time")?.text,
			"GPIF time signature",
		).split("/");
		if (time.length !== 2) {
			throw new Error("Invalid GPIF time signature");
		}
		const beats = GuitarProValues.integer(
			Number(time[0]),
			"time numerator",
			1,
			64,
		);
		const beatType = GuitarProValues.integer(
			Number(time[1]),
			"time denominator",
			1,
			128,
		);
		if ((beatType & (beatType - 1)) !== 0) {
			throw new Error("Guitar Pro time denominator must be a power of two");
		}
		measure.setTime({ beats, beatType });
		if (master.child("Repeat")?.getAttribute("start") === "true") {
			measure.addBarline({
				location: "left",
				repeat: { direction: "forward" },
			});
		}
		if (master.child("FreeTime")) {
			this.values.unsupported("free time");
		}
		return [...(this.tempoTable().get(measure.index) ?? [])];
	}
	/** A swing `<sound>` where the bar's triplet feel differs from the bar before. */
	private readFeel(
		master: MElement,
		previous: MElement | undefined,
		measure: Measure,
	): void {
		const feel = this.feel(master);
		const before = previous ? this.feel(previous) : null;
		if (feel === before || (feel == null && !previous)) {
			return;
		}
		measure.addSound({ swing: feel ?? { first: 1, second: 1 } });
	}
	/** A bar's `TripletFeel` as a swing; null when straight or unknown. */
	private feel(
		master: MElement,
	): { first: number; second: number; unit: number } | null {
		const text = master.child("TripletFeel")?.text ?? "NoTripletFeel";
		if (text === "NoTripletFeel") {
			return null;
		}
		const feel = TRIPLET_FEELS.get(text);
		if (!feel) {
			this.values.unsupported(`triplet feel ${text}`);
			return null;
		}
		return feel;
	}
	private tempoTable(): Map<number, TempoChange[]> {
		if (this.tempoChanges) {
			return this.tempoChanges;
		}
		const changes: TempoChange[] = [];
		for (const mElement of this.xml.root
			.child("MasterTrack")
			?.child("Automations")
			?.childrenNamed("Automation") ?? []) {
			if (mElement.child("Type")?.text !== "Tempo") {
				this.values.unsupported("master automation");
				continue;
			}
			const bar = Number(mElement.child("Bar")?.text ?? 0);
			const position = Number(mElement.child("Position")?.text ?? 0);
			if (
				!Number.isInteger(bar) ||
				!Number.isFinite(position) ||
				position < 0 ||
				position >= 1
			) {
				this.values.unsupported("mid-measure or gradual tempo changes");
				continue;
			}
			const [value, unit = "2"] = X.refs(mElement.child("Value"));
			const factors: ReadonlyMap<string, number> = new Map([
				["1", 0.5],
				["2", 1],
				["3", 1.5],
				["4", 2],
				["5", 3],
			]);
			const factor = required(factors.get(unit), "GPIF tempo unit");
			const tempo = Number(value) * factor;
			if (!Number.isFinite(tempo) || tempo <= 0) {
				throw new Error("Invalid GPIF tempo");
			}
			changes.push({
				bar,
				position,
				tempo,
				linear: mElement.child("Linear")?.text === "true",
			});
		}
		changes.sort(
			(tempoChange, tempoChange2) =>
				tempoChange.bar - tempoChange2.bar ||
				tempoChange.position - tempoChange2.position,
		);
		for (const [index, change] of changes.entries()) {
			change.target = changes[index + 1]?.tempo;
		}
		const byBar = new Map<number, TempoChange[]>();
		for (const change of changes) {
			const bar = byBar.get(change.bar) ?? [];
			bar.push(change);
			byBar.set(change.bar, bar);
		}
		this.tempoChanges = byBar;
		return byBar;
	}
	/** Add the tempo changes whose onset the cursor (in beats) has reached. */
	private addTempos(
		measure: Measure,
		pending: TempoChange[],
		cursor: number,
		barBeats: number,
	): void {
		while (pending.length && pending[0]!.position * barBeats <= cursor + 1e-8) {
			const change = pending.shift()!;
			// A linear change ramps to the next automation, which may be in a later bar.
			const faster = change.target != null && change.target > change.tempo;
			if (change.linear && change.target != null) {
				measure.addDirection({ words: faster ? "accel." : "rit." });
			}
			measure.addDirection({
				metronome: { beatUnit: "quarter", perMinute: change.tempo },
				tempo: change.tempo,
			});
		}
	}
	/** The passes a bar's `AlternateEndings` ("1 3") plays on, ascending; none outside a volta. */
	private endingPasses(master: MElement | undefined): number[] {
		const text = master?.child("AlternateEndings")?.text?.trim();
		if (!text) {
			return [];
		}
		return [
			...new Set(
				text
					.split(/\s+/)
					.map((pass) =>
						GuitarProValues.integer(Number(pass), "alternate ending", 1, 32),
					),
			),
		].sort((left, right) => left - right);
	}
	/**
	 * A bar's `Directions`: its targets (segno, coda, fine), which mark the bar's
	 * start, and its jumps, which Guitar Pro takes at the bar's end. A double coda
	 * and segno-segno keep their own ids so their jumps pair with them.
	 */
	private directions(master: MElement): {
		targets: NavigationSpec[];
		jumps: NavigationSpec[];
	} {
		const targets: NavigationSpec[] = [];
		const jumps: NavigationSpec[] = [];
		const node = master.child("Directions");
		for (const target of node?.childrenNamed("Target") ?? []) {
			const name = target.text?.trim() ?? "";
			const spec = TARGETS.get(name);
			if (!spec) {
				this.values.unsupported(`direction ${name}`);
			} else if (spec.kind === "fine") {
				jumps.push(spec);
			} else {
				targets.push(spec);
			}
		}
		for (const jump of node?.childrenNamed("Jump") ?? []) {
			const name = jump.text?.trim() ?? "";
			const spec = jumpSpec(name);
			if (!spec) {
				this.values.unsupported(`direction ${name}`);
			} else {
				jumps.push(spec);
			}
		}
		return { targets, jumps };
	}
	private readStaff(
		staff: StaffContext,
		bar: MElement | null,
		master: MElement,
		measure: Measure,
	): void {
		if (
			bar?.child("Ottavia")?.text &&
			bar.child("Ottavia")?.text !== "Regular"
		) {
			this.values.unsupported("octave clefs");
		}
		const key = master.child("Key");
		const concertFifths = GuitarProValues.integer(
			Number(key?.child("AccidentalCount")?.text ?? 0),
			"key fifths",
			-7,
			7,
		);
		const fifths = writtenKeyFifths(
			concertFifths,
			staff.transposition,
			key?.child("TransposeAs")?.text,
		);
		const mode = key?.child("Mode")?.text ?? "Major";
		if (!["Major", "Minor"].includes(mode)) {
			this.values.unsupported(`key mode ${mode}`);
		}
		measure.setKey({
			fifths,
			mode: mode === "Minor" ? "minor" : "major",
			staff: staff.id,
		});
		if (bar || measure.index === 0) {
			const clef = bar?.child("Clef")?.text ?? (staff.drums ? "Neutral" : "G2");
			if (clef === "Neutral" && !staff.drums) {
				throw new Error(
					"Guitar Pro neutral clefs are only supported on percussion tracks",
				);
			}
			if (!["G2", "F4", "C3", "C4", "Neutral"].includes(clef)) {
				throw new Error(`Unsupported Guitar Pro clef: ${clef}`);
			}
			measure.setClef(
				clef === "Neutral"
					? { sign: "percussion", staff: staff.id }
					: { sign: clef[0]!, line: Number(clef[1]), staff: staff.id },
			);
		}
		if (measure.index === 0 && staff.tablature && staff.tuning.length) {
			const details = new StaffDetails();
			details.setAttribute("number", staff.id);
			appendValue(details, "staff-lines", String(staff.tuning.length));
			for (const [index, midi] of staff.tuning.entries()) {
				const tuning = new StaffTuning();
				tuning.setAttribute("line", String(index + 1));
				const pitch = GuitarProValues.pitch(midi);
				appendValue(tuning, "tuning-step", pitch.step);
				appendValue(tuning, "tuning-alter", String(pitch.alter));
				appendValue(tuning, "tuning-octave", String(pitch.octave));
				details.append(tuning);
			}
			appendValue(details, "capo", String(staff.capo));
			placeInAttributes(measure.getOrCreateAttributes(), details);
		}
		if (
			measure.index === 0 &&
			!staff.drums &&
			(staff.transposition.chromatic !== 0 || staff.transposition.octave !== 0)
		) {
			measure.setTranspose({
				...(staff.transposition.chromatic !== 0
					? { diatonic: staff.transposition.diatonic }
					: {}),
				chromatic: staff.transposition.chromatic,
				...(staff.transposition.octave !== 0
					? { octaveChange: staff.transposition.octave }
					: {}),
				staff: staff.id,
			});
		}
	}
	private rhythm(beat: MElement): Rhythm {
		const ref = required(
			beat.child("Rhythm")?.getAttribute("ref"),
			"GPIF rhythm reference",
		);
		const node = this.xml.get("Rhythms", ref);
		const type = required(
			node.child("NoteValue")?.text,
			"GPIF note value",
		).toLowerCase();
		if (!GuitarProValues.durations.has(type)) {
			throw new Error(`Unsupported Guitar Pro duration: ${type}`);
		}
		const dots = GuitarProValues.integer(
			Number(node.child("AugmentationDot")?.getAttribute("count") ?? 0),
			"augmentation dots",
			0,
			3,
		);
		const tuplet = node.child("PrimaryTuplet");
		const actual = GuitarProValues.integer(
			Number(tuplet?.getAttribute("num") ?? 1),
			"tuplet numerator",
			1,
			64,
		);
		const normal = GuitarProValues.integer(
			Number(tuplet?.getAttribute("den") ?? 1),
			"tuplet denominator",
			1,
			64,
		);
		return { type, dots, actual, normal };
	}
	private divisions(bars: (MElement | null)[]): number {
		let divisions = 256;
		for (const bar of bars) {
			if (!bar) {
				continue;
			}
			for (const id of X.refs(bar.child("Voices"))) {
				if (id === "-1") {
					continue;
				}
				for (const ref of X.refs(this.xml.get("Voices", id).child("Beats"))) {
					const rhythm = this.rhythm(this.xml.get("Beats", ref));
					let first = divisions;
					let second = rhythm.actual;
					while (second) {
						[first, second] = [second, first % second];
					}
					divisions = (divisions / first) * rhythm.actual;
					if (!Number.isSafeInteger(divisions) || divisions > 100_000_000) {
						throw new Error(
							"Guitar Pro tuplet ratios require too many divisions",
						);
					}
				}
			}
		}
		return divisions;
	}
	private readBeat(
		beat: MElement | null,
		measure: Measure,
		staff: StaffContext,
		voice: string,
		fullRest: boolean,
		previous: Map<string, Note>,
	): number {
		const rhythm = beat
			? this.rhythm(beat)
			: { type: "whole", dots: 0, actual: 1, normal: 1 };
		const grace = beat?.child("GraceNotes")?.text;
		if (grace && !["BeforeBeat", "OnBeat"].includes(grace)) {
			this.values.unsupported(`grace type ${grace}`);
		}
		const divisions = Number(
			measure.child("attributes")!.child("divisions")!.text,
		);
		let beats = GuitarProValues.beats(
			GuitarProValues.durations.get(rhythm.type)!,
			rhythm,
		);
		if (fullRest) {
			beats =
				(Number(measure.getTime()!.beats) * 4) /
				Number(measure.getTime()!.beatType);
		}
		const duration = grace ? 0 : beats * divisions;
		if (!Number.isInteger(duration)) {
			throw new Error(
				`Cannot represent Guitar Pro duration in measure ${measure.number}`,
			);
		}
		if (beat) {
			this.checkBeat(beat);
			const dynamic = (beat.child("Dynamic")?.text ?? "F").toLowerCase();
			if (!["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff"].includes(dynamic)) {
				this.values.unsupported(`dynamic ${dynamic}`);
			} else if (!grace) {
				measure.addDirection({ dynamics: dynamic, staff: staff.id });
			}
			const text = beat.child("FreeText")?.text;
			if (text) {
				measure.addDirection({ words: text, staff: staff.id });
			}
			const chord = beat.child("Chord")?.text?.trim();
			if (chord && !grace) {
				const harmony = this.chord(staff, chord);
				if (harmony) {
					measure.addHarmony({ ...harmony, staff: staff.id });
				}
			}
		}
		const sources = beat
			? X.refs(beat.child("Notes")).map((id) => this.xml.get("Notes", id))
			: [];
		const notes: (MElement | null)[] = sources.length ? sources : [null];
		const chord: Note[] = [];
		const active = (value: string | null | undefined) =>
			value && value !== "None" ? value : undefined;
		const beatVibrato =
			active(beat?.child("Vibrato")?.text) ??
			(beat
				? active(X.property(beat, "VibratoWTremBar")?.child("Strength")?.text)
				: undefined);
		for (const [index, source] of notes.entries()) {
			const note = new Note();
			chord.push(note);
			if (grace) {
				X.add(
					note,
					"grace",
					undefined,
					grace === "BeforeBeat" ? { slash: "yes" } : {},
				);
			}
			if (index) {
				X.add(note, "chord");
			}
			let pitch = 0;
			let drum = -1;
			if (source && staff.drums) {
				drum = this.drum(source, staff.drums);
				note.setUnpitched(displayOfStaffLine(staff.drums.kit[drum]!.staffLine));
			} else if (source) {
				const soundingMidi = this.pitch(source, staff);
				pitch = GuitarProValues.integer(
					soundingMidi - staff.transposition.shift,
					"written MIDI pitch",
					0,
					127,
				);
				note.append(
					buildPitch(
						this.explicitPitch(
							source,
							pitch,
							soundingMidi,
							staff.transposition,
						) ??
							GuitarProValues.pitch(pitch, {
								flats: (measure.getKey(staff.id)?.fifths ?? 0) < 0,
							}),
					),
				);
			} else {
				X.add(note, "rest", undefined, fullRest ? { measure: "yes" } : {});
			}
			if (duration) {
				appendValue(note, "duration", String(duration));
			}
			appendValue(note, "voice", voice);
			if (!fullRest) {
				appendValue(note, "type", rhythm.type);
				for (let dot = 0; dot < rhythm.dots; dot++) {
					X.add(note, "dot");
				}
			}
			if (rhythm.actual !== 1 || rhythm.normal !== 1) {
				const ratio = X.add(note, "time-modification");
				appendValue(ratio, "actual-notes", String(rhythm.actual));
				appendValue(ratio, "normal-notes", String(rhythm.normal));
			}
			appendValue(note, "staff", staff.id);
			measure.append(note);
			if (source && staff.drums) {
				this.readDrum(note, rhythm.type, drum, staff.drums);
			}
			if (source) {
				this.readNote(source, note, staff);
				this.readWhammy(beat, note);
				this.readVibrato(
					active(source.child("Vibrato")?.text) ?? beatVibrato,
					note,
				);
				const string = X.property(source, "String")?.child("String")?.text;
				const key = staff.drums
					? `${voice}:drum${drum}`
					: `${voice}:${string == null ? `pitch${pitch}` : `string${string}`}`;
				const before = previous.get(key);
				// Hammer-ons and slides join pitches, which drums do not have.
				if (before && !staff.drums) {
					this.readLegato(before, note);
				}
				if (source.child("Tie")?.getAttribute("destination") === "true") {
					const origin = previous.get(key);
					if (
						!origin ||
						(!staff.drums &&
							(!origin.pitch || GuitarProValues.midi(origin.pitch) !== pitch))
					) {
						throw new Error(
							"Guitar Pro ties must connect matching pitches in the same voice and staff",
						);
					}
					this.spans.push(() => origin.addTie(note));
				}
				previous.set(key, note);
				const slide = Number(
					X.property(source, "Slide")?.child("Flags")?.text ?? 0,
				);
				if (X.property(source, "HopoOrigin") || slide & 3) {
					this.legatoOrigins.set(note, source);
				}
			}
		}
		if (beat) {
			this.effects.read(beat, chord, voice);
			this.readSlur(beat, chord[0]!, voice);
		}
		return duration;
	}
	/**
	 * Follow a GPIF slur: a beat whose Legato is an origin slurs to the next beat
	 * of its voice, so a run of them is one slur from the run's first note to the
	 * beat after it. A rest ends the run at the note before it.
	 */
	private readSlur(beat: MElement, lead: Note, voice: string): void {
		const origin = beat.child("Legato")?.getAttribute("origin") === "true";
		const chain = this.slurChains.get(voice);
		if (chain && !lead.isRest) {
			chain.last = lead;
		}
		if (chain && (!origin || lead.isRest)) {
			this.closeSlur(voice);
		}
		if (origin && !lead.isRest && !this.slurChains.has(voice)) {
			this.slurChains.set(voice, { first: lead, last: lead });
		}
	}
	private closeSlur(voice: string): void {
		const { first, last } = this.slurChains.get(voice)!;
		this.slurChains.delete(voice);
		if (first === last) {
			this.values.unsupported("slurs with no following note");
		} else {
			// A hammer-on, pull-off or legato slide over the same pair already slurs it.
			this.spans.push(() => {
				if (!first.slurs.some((slur) => slur.partner?.note === last)) {
					first.addSlur(last);
				}
			});
		}
	}
	private chord(staff: StaffContext, id: string): HarmonySpec | null {
		if (!staff.chords.has(id)) {
			const item = required(
				staff.diagrams.get(id),
				`GPIF diagram reference ${id}`,
			);
			staff.chords.set(id, readDiagram(item, this.values));
		}
		return staff.chords.get(id)!;
	}
	/** Lists a drum part's instruments in kit order rather than first use. */
	private sortDrums(part: Part): void {
		const scorePart = part.score
			.child("part-list")!
			.childrenNamed("score-part")
			.find((node) => node.getAttribute("id") === part.id)!;
		const kitIndex = (node: MElement) =>
			Number(node.getAttribute("id")!.slice(`${part.id}-I`.length));
		for (const tag of ["score-instrument", "midi-instrument"]) {
			const nodes = scorePart.childrenNamed(tag);
			const after =
				scorePart.children[scorePart.children.indexOf(nodes.at(-1)!) + 1] ??
				null;
			for (const node of nodes.toSorted(
				(mElement, mElement2) => kitIndex(mElement) - kitIndex(mElement2),
			)) {
				scorePart.insertBefore(node, after);
			}
		}
	}
	/** The index in `drums.kit` of the drum a percussion note plays. */
	private drum(note: MElement, drums: Drums): number {
		const index = note.child("InstrumentArticulation")?.text;
		if (drums.indexed && index != null) {
			return GuitarProValues.integer(
				Number(index),
				"drum articulation",
				0,
				drums.kit.length - 1,
			);
		}
		const element = X.property(note, "Element")?.child("Element")?.text;
		const variation = X.property(note, "Variation")?.child("Variation")?.text;
		// GP6 names an element and variation, GP5 a General MIDI key as the fret.
		const id =
			element != null && variation != null
				? gp6ArticulationId(Number(element), Number(variation))
				: Number(
						X.property(note, "Midi")?.child("Number")?.text ??
							X.property(note, "Fret")?.child("Fret")?.text,
					);
		const found = drums.kit.findIndex((drum) => drum.id === id);
		const fallback =
			found >= 0 ? found : drums.kit.findIndex((drum) => drum.output === id);
		if (fallback < 0) {
			throw new Error(`Unknown Guitar Pro drum: ${id}`);
		}
		return fallback;
	}
	/** Names the note's drum, declaring it on first use, and draws its notehead. */
	private readDrum(
		note: Note,
		type: string,
		index: number,
		drums: Drums,
	): void {
		const drum = drums.kit[index]!;
		const id = `${drums.part.id}-I${index + 1}`;
		if (!drums.declared.has(index)) {
			drums.declared.add(index);
			drums.part.addInstrument({ id, name: drum.name || drum.element });
			drums.part.setMidiInstrument(id, {
				channel: drums.channel,
				program: drums.program,
				unpitched: drum.output + 1,
				...(drums.volume !== null ? { volume: drums.volume } : {}),
				...(drums.pan !== null ? { pan: drums.pan } : {}),
			});
		}
		note.setInstrumentIds([id]);
		const glyph = drumGlyph(drum, type);
		const notehead = glyph ? noteheadOfGlyph(glyph) : null;
		if (notehead) {
			note.setNotehead(notehead);
		}
		// A kit symbol (choke, golpe, bowing) rides the note as a technical;
		// the parenthesis around a muted drum is already part of its notehead.
		const symbol = drum.techniqueSymbol;
		if (symbol === "stringsUpBow") {
			note.setBowing("up");
		} else if (symbol === "stringsDownBow") {
			note.setBowing("down");
		} else if (symbol && !symbol.startsWith("notehead")) {
			note.addOtherTechnicalGlyph(symbol);
		}
	}
	private pitch(note: MElement, staff: StaffContext): number {
		const string = X.property(note, "String")?.child("String")?.text;
		const fret = X.property(note, "Fret")?.child("Fret")?.text;
		if (string != null && fret != null && staff.tuning.length) {
			const index = GuitarProValues.integer(
				Number(string),
				"string index",
				0,
				staff.tuning.length - 1,
			);
			return GuitarProValues.integer(
				staff.tuning[index]! +
					staff.capo +
					GuitarProValues.integer(Number(fret), "fret", 0, 127),
				"MIDI pitch",
				0,
				127,
			);
		}
		const midi = X.property(note, "Midi")?.child("Number")?.text;
		if (midi != null) {
			return GuitarProValues.integer(Number(midi), "MIDI pitch", 0, 127);
		}
		const pitch = X.property(note, "ConcertPitch")?.child("Pitch");
		if (pitch) {
			const accidental = pitch.child("Accidental")?.text ?? "";
			const alter = required(
				GPIF_ACCIDENTALS.get(accidental),
				"GPIF accidental",
			);
			return GuitarProValues.midi({
				step: required(pitch.child("Step")?.text, "GPIF pitch step"),
				octave:
					Number(required(pitch.child("Octave")?.text, "GPIF pitch octave")) -
					1,
				alter,
			});
		}
		const octave = X.property(note, "Octave")?.child("Number")?.text;
		const tone = X.property(note, "Tone")?.child("Step")?.text;
		if (octave != null && tone != null) {
			return GuitarProValues.integer(
				Number(octave) * 12 + Number(tone),
				"MIDI pitch",
				0,
				127,
			);
		}
		const transposed = this.readGpifPitch(note, "TransposedPitch");
		if (transposed) {
			return GuitarProValues.integer(
				GuitarProValues.midi(transposed) + staff.transposition.shift,
				"MIDI pitch",
				0,
				127,
			);
		}
		throw new Error("Guitar Pro note has no usable pitch");
	}
	/** Explicit GPIF written pitch spelling when it agrees with the written MIDI pitch; null otherwise. */
	private explicitPitch(
		note: MElement,
		writtenMidi: number,
		soundingMidi: number,
		transposition: GuitarProTrackTransposition,
	): PitchSpec | null {
		if (transposition.shift !== 0) {
			const transposed = this.readGpifPitch(note, "TransposedPitch");
			if (transposed && this.matchesMidi(transposed, writtenMidi)) {
				return transposed;
			}
			const concert = this.readGpifPitch(note, "ConcertPitch");
			if (concert && this.matchesMidi(concert, soundingMidi)) {
				const spelled = transposePitch(concert, {
					diatonic: -transposition.diatonic,
					chromatic: -transposition.chromatic,
					octaveChange: -transposition.octave,
				});
				if (
					spelled.alter >= -2 &&
					spelled.alter <= 2 &&
					this.matchesMidi(spelled, writtenMidi)
				) {
					return spelled;
				}
			}
			return null;
		}
		const concert =
			this.readGpifPitch(note, "ConcertPitch") ??
			this.readGpifPitch(note, "TransposedPitch");
		return concert && this.matchesMidi(concert, writtenMidi) ? concert : null;
	}
	private readGpifPitch(note: MElement, name: string): PitchSpec | null {
		const pitch = X.property(note, name)?.child("Pitch");
		if (!pitch) {
			return null;
		}
		const step = pitch.child("Step")?.text;
		const octaveText = pitch.child("Octave")?.text;
		const alter = GPIF_ACCIDENTALS.get(pitch.child("Accidental")?.text ?? "");
		if (!step || octaveText == null || alter == null) {
			return null;
		}
		const octave = Number(octaveText) - 1;
		if (!Number.isInteger(octave)) {
			return null;
		}
		return { step, octave, alter };
	}
	private matchesMidi(spec: PitchSpec, midi: number): boolean {
		try {
			return GuitarProValues.midi(spec) === midi;
		} catch {
			return false;
		}
	}
	private readNote(source: MElement, note: Note, staff: StaffContext): void {
		if (
			["LeftFingering", "RightFingering"].some((tag) => source.child(tag)) ||
			source
				.child("Properties")
				?.childrenNamed("Property")
				.some((mElement) =>
					/^(Tapped|LeftHandTapped)/.test(mElement.getAttribute("name") ?? ""),
				)
		) {
			this.values.unsupported("note techniques");
		}
		if (X.property(source, "ShowStringNumber")?.child("Enable")) {
			this.values.unsupported("string number display");
		}
		if (source.child("Trill")?.text?.trim()) {
			addOrnament(note, "trill-mark");
		}
		const ornament = source.child("Ornament")?.text?.trim();
		if (ornament && ornament !== "None") {
			const mapped = BAROQUE_ORNAMENTS.get(ornament);
			if (!mapped) {
				this.values.unsupported(`ornament ${ornament}`);
			} else {
				addOrnament(note, mapped);
			}
		}
		this.readTechniques(source, note);
		const string = X.property(source, "String")?.child("String")?.text;
		const fret = X.property(source, "Fret")?.child("Fret")?.text;
		if (staff.tablature && string != null && fret != null) {
			note.setStringFret({
				string: staff.tuning.length - Number(string),
				fret: Number(fret),
			});
		}
		const accent = Number(source.child("Accent")?.text ?? 0);
		if (accent & 1) {
			note.addArticulation("staccato");
		}
		if (accent & 4) {
			note.addArticulation("strong-accent");
		} else if (accent & 8) {
			note.addArticulation("accent");
		}
		if (accent & 16) {
			note.addArticulation("tenuto");
		}
		if (accent & ~29) {
			this.values.unsupported("note accent");
		}
	}
	private readTechniques(source: MElement, note: Note): void {
		const enabled = (name: string) =>
			!!X.property(source, name)?.child("Enable");
		const antiAccent = source.child("AntiAccent")?.text;
		if (antiAccent != null && antiAccent !== "Normal") {
			this.values.unsupported("note techniques");
		}
		const dead = enabled("Muted");
		const ghost = antiAccent === "Normal";
		if (dead || ghost) {
			note.setNotehead({
				...(dead ? { value: "x" as const } : {}),
				...(ghost ? { parentheses: true } : {}),
			});
		}
		if (enabled("PalmMuted")) {
			note.setPalmMuted(true);
		}
		if (source.child("LetRing")) {
			note.setLetRing(true);
		}
		const harmonicType = X.property(source, "HarmonicType")
			?.child("HType")
			?.text?.trim();
		if (
			harmonicType !== "NoHarmonic" &&
			(harmonicType || enabled("Harmonic"))
		) {
			const spec = GuitarProValues.harmonic(harmonicType || "Natural");
			if (spec) {
				note.setHarmonic(spec);
			} else {
				this.values.unsupported(`${harmonicType} harmonics`);
			}
		}
		const slide = Number(
			X.property(source, "Slide")?.child("Flags")?.text ?? 0,
		);
		for (const [flag, mark] of GuitarProValues.slideMarks) {
			if (slide & flag) {
				note.addArticulation(mark);
			}
		}
		if (slide & ~0x3f) {
			this.values.unsupported("pick slides");
		}
		if (enabled("Bended")) {
			const value = (name: string) =>
				Number(X.property(source, name)?.child("Float")?.text ?? 0);
			const bend = GuitarProValues.bend(
				value("BendOriginValue"),
				[value("BendMiddleValue")],
				value("BendDestinationValue"),
			);
			if (bend === "none") {
				return;
			}
			if (bend) {
				note.setBend(bend);
			} else {
				this.values.unsupported("bend curves");
			}
		}
	}
	private readWhammy(beat: MElement | null, note: Note): void {
		const whammy = beat?.child("Whammy");
		let bar: ReturnType<typeof GuitarProValues.whammy>;
		if (whammy) {
			const value = (name: string) => Number(whammy.getAttribute(name) ?? 0);
			bar = GuitarProValues.whammy(
				value("originValue"),
				[value("middleValue")],
				value("destinationValue"),
			);
		} else if (
			beat &&
			(X.property(beat, "WhammyBar")?.child("Enable") ||
				(!X.property(beat, "WhammyBar") &&
					(X.property(beat, "WhammyBarOriginValue") ||
						X.property(beat, "WhammyBarMiddleValue") ||
						X.property(beat, "WhammyBarDestinationValue"))))
		) {
			const value = (name: string) =>
				Number(X.property(beat, name)?.child("Float")?.text ?? 0);
			bar = GuitarProValues.whammy(
				value("WhammyBarOriginValue"),
				[value("WhammyBarMiddleValue")],
				value("WhammyBarDestinationValue"),
			);
		} else {
			return;
		}
		if (bar === "none") {
			return;
		}
		if (bar) {
			note.setBend(bar);
		} else {
			this.values.unsupported("whammy bar curves");
		}
	}
	/**
	 * Join `before`, the last note on this string, to `note` when its GPIF source
	 * started a hammer-on or pull-off (told apart by which way the pitch moves) or
	 * a slide (a legato slide also slurs the pair).
	 */
	private readLegato(before: Note, note: Note): void {
		const source = this.legatoOrigins.get(before);
		if (!source) {
			return;
		}
		this.legatoOrigins.delete(before);
		if (X.property(source, "HopoOrigin")) {
			const rises =
				GuitarProValues.midi(note.pitch!) > GuitarProValues.midi(before.pitch!);
			this.spans.push(() => {
				if (rises) {
					before.addHammerOn(note);
				} else {
					before.addPullOff(note);
				}
				before.addSlur(note);
			});
		}
		const slide = Number(
			X.property(source, "Slide")?.child("Flags")?.text ?? 0,
		);
		if (slide & 3) {
			const slur = slide & 2 && !X.property(source, "HopoOrigin");
			this.spans.push(() => {
				before.addSlide(note);
				if (slur) {
					before.addSlur(note);
				}
			});
		}
	}
	/** A GPIF vibrato (Slight or Wide) as a wavy line over the one note. */
	private readVibrato(vibrato: string | null | undefined, note: Note): void {
		if (vibrato == null || vibrato === "None") {
			return;
		}
		if (!["Slight", "Wide"].includes(vibrato)) {
			this.values.unsupported(`${vibrato} vibrato`);
			return;
		}
		this.spans.push(() => {
			const line = note.addVibrato(note);
			if (vibrato === "Wide") {
				this.wideVibratos.push(line);
			}
		});
	}
	private checkBeat(beat: MElement): void {
		const tags = [
			"WhammyBar",
			"Fade",
			"Fadding",
			"Hairpin",
			"Brush",
			"Lyrics",
			"Fermata",
			"Slap",
			"Pop",
			"Tap",
			"DeadSlapped",
		];
		const props = ["Slapped", "Popped", "PalmMuted", "LetRing", "Rasgueado"];
		const wah = beat.child("Wah")?.text?.trim();
		if (
			(wah && wah !== "None") ||
			tags.some((tag) => beat.child(tag)) ||
			beat
				.child("Properties")
				?.childrenNamed("Property")
				.some((mElement) =>
					props.some((name) => mElement.getAttribute("name")?.startsWith(name)),
				)
		) {
			this.values.unsupported("beat effects or annotations");
		}
	}
}

/** A GPIF tempo automation, with the tempo of the next one it ramps toward. */
interface TempoChange {
	bar: number;
	position: number;
	tempo: number;
	linear: boolean;
	target?: number;
}

interface StaffContext {
	id: string;
	tuning: number[];
	capo: number;
	tablature: boolean;
	transposition: GuitarProTrackTransposition;
	/** `DiagramCollection` items by id, read on first reference. */
	diagrams: Map<string, MElement>;
	chords: Map<string, HarmonySpec | null>;
	drums: Drums | null;
}
/** A percussion track's kit, and the score-instruments declared for it so far. */
interface Drums {
	kit: GuitarProDrumArticulation[];
	/** Whether notes index `kit` by `<InstrumentArticulation>`, as GP7+ files do. */
	indexed: boolean;
	part: Part;
	channel: number;
	program: number;
	volume: number | null;
	pan: number | null;
	declared: Set<number>;
}
interface Rhythm {
	type: string;
	dots: number;
	actual: number;
	normal: number;
}

const GPIF_ACCIDENTALS: ReadonlyMap<string, number> = new Map([
	["", 0],
	["#", 1],
	["b", -1],
	["x", 2],
	["bb", -2],
]);

/** GPIF `Target` names as the landmarks they write; Fine goes where a jump would, at the bar's end. */
const TARGETS: ReadonlyMap<string, NavigationSpec> = new Map([
	["Segno", { kind: "segno", id: "segno" }],
	["SegnoSegno", { kind: "segno", id: "segno-segno" }],
	["Coda", { kind: "coda", id: "coda" }],
	["DoubleCoda", { kind: "coda", id: "double-coda" }],
	["Fine", { kind: "fine" }],
]);

/** What a GPIF jump's `Al...` ending plays to and prints. */
const JUMP_UNTIL: Record<string, { until: "fine" | "coda"; suffix: string }> = {
	AlCoda: { until: "coda", suffix: " al Coda" },
	AlDoubleCoda: { until: "coda", suffix: " al Double Coda" },
	AlFine: { until: "fine", suffix: " al Fine" },
};

/**
 * A GPIF `Jump` name (`DaSegnoSegnoAlDoubleCoda`, `DaCoda`) as the jump it
 * writes, or null for one Guitar Pro does not define.
 */
function jumpSpec(name: string): NavigationSpec | null {
	if (name === "DaCoda" || name === "DaDoubleCoda") {
		const double = name === "DaDoubleCoda";
		return {
			kind: "to-coda",
			id: double ? "double-coda" : "coda",
			text: double ? "To Double Coda" : "To Coda",
		};
	}
	const match = /^Da(Capo|Segno|SegnoSegno)(AlCoda|AlDoubleCoda|AlFine)?$/.exec(
		name,
	);
	if (!match) {
		return null;
	}
	const [, from, al] = match;
	const { until, suffix } = al
		? JUMP_UNTIL[al]!
		: { until: undefined, suffix: "" };
	const text = `${{ Capo: "D.C.", Segno: "D.S.", SegnoSegno: "D.S.S." }[from!]}${suffix}`;
	return from === "Capo"
		? { kind: "da-capo", until, text }
		: {
				kind: "dal-segno",
				id: from === "Segno" ? "segno" : "segno-segno",
				until,
				text,
			};
}

/** GPIF `TripletFeel` values as the swing each plays: on-beat:off-beat and the unit it divides. */
const TRIPLET_FEELS: ReadonlyMap<
	string,
	{ first: number; second: number; unit: number }
> = new Map([
	["Triplet8th", { first: 2, second: 1, unit: 0.5 }],
	["Triplet16th", { first: 2, second: 1, unit: 0.25 }],
	["Dotted8th", { first: 3, second: 1, unit: 0.5 }],
	["Dotted16th", { first: 3, second: 1, unit: 0.25 }],
	["Scottish8th", { first: 1, second: 3, unit: 0.5 }],
	["Scottish16th", { first: 1, second: 3, unit: 0.25 }],
]);

function addOrnament(note: Note, type: OrnamentType): void {
	let notations = note.childrenNamed("notations")[0];
	if (!notations) {
		notations = new MElement("notations");
		note.append(notations);
	}
	let ornaments = notations.childrenNamed("ornaments")[0];
	if (!ornaments) {
		ornaments = new MElement("ornaments");
		notations.append(ornaments);
	}
	ornaments.append(new Ornament(type));
}

/**
 * Mark runs of two or more consecutive empty bars with `<measure-style><multiple-rest>`
 * for each part whose PartConfiguration enables multi-bar rests.
 */
function applyMultiBarRests(
	doc: MDocument,
	multiTrack: boolean,
	perTrack: readonly boolean[],
): void {
	const parts = doc.score.parts;
	for (const [partIndex, part] of parts.entries()) {
		const own = perTrack[partIndex] === true;
		if (!own && !multiTrack) {
			continue;
		}
		const checkedParts = own ? [part] : parts;
		let runStart = -1;
		let runLength = 0;
		const flush = () => {
			if (runLength >= 2) {
				part.measures[runStart]!.addMeasureStyle({
					kind: "multiple-rest",
					count: runLength,
				});
			}
			runStart = -1;
			runLength = 0;
		};
		for (
			let measureIndex = 0;
			measureIndex < part.measures.length;
			measureIndex++
		) {
			const empty = checkedParts.every((checkedPart) =>
				isEmptyMultiRestBar(checkedPart.measures[measureIndex]!),
			);
			if (!empty) {
				flush();
				continue;
			}
			if (
				runLength > 0 &&
				checkedParts.some((checkedPart) =>
					startsMultiRestBoundary(checkedPart, measureIndex),
				)
			) {
				flush();
			}
			if (runLength === 0) {
				runStart = measureIndex;
			}
			runLength++;
			if (
				checkedParts.some((checkedPart) =>
					endsMultiRestBoundary(checkedPart.measures[measureIndex]!),
				)
			) {
				flush();
			}
		}
		flush();
	}
}

function isEmptyMultiRestBar(measure: Measure): boolean {
	if (
		measure.isImplicit ||
		measure.harmonies.length > 0 ||
		measure.notes.length === 0 ||
		measure.notes.some((note) => !note.isRest || note.fermataShape)
	) {
		return false;
	}
	for (const direction of measure.directions) {
		const sound = direction.sound;
		const isNavigationJump =
			sound != null &&
			(sound.fine ||
				sound.daCapo ||
				sound.dalSegno != null ||
				sound.toCoda != null);
		if (
			direction.pedals.length > 0 ||
			direction.octaveShifts.length > 0 ||
			direction.rehearsals.length > 0 ||
			direction.wedges.length > 0 ||
			direction.brackets.length > 0 ||
			direction.dashes.length > 0 ||
			direction.otherDirections.length > 0 ||
			(direction.words.length > 0 && !isNavigationJump)
		) {
			return false;
		}
	}
	return true;
}

function startsMultiRestBoundary(part: Part, index: number): boolean {
	if (index <= 0) {
		return true;
	}
	const current = part.measures[index]!;
	const previous = part.measures[index - 1]!;
	if (
		current.getTime()?.beats !== previous.getTime()?.beats ||
		current.getTime()?.beatType !== previous.getTime()?.beatType
	) {
		return true;
	}
	for (let staff = 1; staff <= current.staveCount; staff++) {
		const id = String(staff);
		const curKey = current.getKey(id);
		const prevKey = previous.getKey(id);
		if (curKey?.fifths !== prevKey?.fifths || curKey?.mode !== prevKey?.mode) {
			return true;
		}
		const curClef = current.getClef(id);
		const prevClef = previous.getClef(id);
		if (curClef?.sign !== prevClef?.sign || curClef?.line !== prevClef?.line) {
			return true;
		}
	}
	if (
		current.barlines.some(
			(barline) =>
				barline.repeat === "forward" || barline.ending?.type === "start",
		)
	) {
		return true;
	}
	return (
		current.directions.some(
			(direction) =>
				direction.navigations.length > 0 || direction.metronomes.length > 0,
		) ||
		current.sounds.some(
			(sound) =>
				sound.segno != null ||
				sound.coda != null ||
				sound.tempo != null ||
				sound.swing != null,
		)
	);
}

function endsMultiRestBoundary(measure: Measure): boolean {
	if (
		measure.barlines.some(
			(barline) =>
				barline.repeat === "backward" ||
				barline.barStyle === "light-light" ||
				barline.ending?.type === "stop" ||
				barline.ending?.type === "discontinue",
		)
	) {
		return true;
	}
	return measure.sounds.some(
		(sound) =>
			sound.fine ||
			sound.daCapo ||
			sound.dalSegno != null ||
			sound.toCoda != null,
	);
}
