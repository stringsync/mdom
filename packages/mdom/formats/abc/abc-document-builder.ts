import { MDocument } from "../../m-document";
import type { Measure } from "../../measure";
import { type Note, type PitchSpec, WRITE_DIVISIONS } from "../../note";
import type { TimeModificationSpec } from "../../time-modification";
import type { Voice } from "../../voice";
import type {
	AbcChordEvent,
	AbcGraceNote,
	AbcMeasure,
	AbcNoteEvent,
	AbcPitch,
	AbcRestEvent,
	AbcTune,
	AbcVoiceStream,
} from "./abc-ast";
import {
	applyNoteDecorations,
	emitAbcAnnotations,
	emitPreNoteDecorations,
	emitTempoDirection,
} from "./abc-decorations";
import type { AbcLimits, AbcOptions } from "./abc-options";
import {
	accidentalNameForAlter,
	decomposeDuration,
	type ParsedKeyField,
	type ParsedMeterField,
	type Rational,
	reduceRational,
} from "./abc-theory";

/**
 * Lowers a parsed {@link AbcTune} into an {@link MDocument} using only public
 * `MDocument` / `Score` / `Part` / `Measure` / `Voice` / `Note` CRUD APIs.
 */
export class AbcDocumentBuilder {
	constructor(
		private readonly limits: AbcLimits,
		private readonly opts: AbcOptions,
	) {}

	/** Build an XSD-valid MusicXML-backed {@link MDocument} from a parsed ABC tune. */
	build(tune: AbcTune): MDocument {
		const doc = MDocument.empty();
		this.writeMetadata(doc, tune);

		const partPlans = this.buildPartPlans(tune);
		const expandedStreams = new Map<string, ExpandedMeasure[]>();
		let totalMeasures = 1;

		for (const stream of tune.voices.values()) {
			const expanded = expandVoiceMeasures(stream, this.limits.maxMeasures);
			expandedStreams.set(stream.id, expanded);
			if (expanded.length > totalMeasures) {
				totalMeasures = expanded.length;
			}
		}

		if (totalMeasures > this.limits.maxMeasures) {
			throw new Error(
				`ABC measure count exceeds maximum (${this.limits.maxMeasures})`,
			);
		}

		const isPickup = detectPickupMeasure(tune, expandedStreams, totalMeasures);

		for (let partIdx = 0; partIdx < partPlans.length; partIdx++) {
			const plan = partPlans[partIdx]!;
			this.buildPart(
				doc,
				tune,
				plan,
				expandedStreams,
				totalMeasures,
				isPickup,
				partIdx === 0,
			);
		}

		return doc;
	}

	private writeMetadata(doc: MDocument, tune: AbcTune): void {
		if (tune.titles.length > 0) {
			doc.score.setMovementTitle(tune.titles[0]!);
			for (const altTitle of tune.titles.slice(1)) {
				doc.score.addMiscellaneousField("alternate-title", altTitle);
			}
		}
		if (tune.referenceNumber.length > 0) {
			doc.score.setMovementNumber(tune.referenceNumber);
		}
		for (const composer of tune.composers) {
			doc.score.addCreator({ text: composer, type: "composer" });
		}
		for (const lyricist of tune.lyricists) {
			doc.score.addCreator({ text: lyricist, type: "lyricist" });
		}
		if (tune.source) {
			doc.score.setSource(tune.source);
		}
		if (tune.rights) {
			doc.score.addRights({ text: tune.rights });
		}
		doc.score.setEncoding({ software: ["@stringsync/mdom"] });
	}

	private buildPartPlans(tune: AbcTune): PartPlan[] {
		const plans: PartPlan[] = [];
		const assigned = new Set<string>();

		if (tune.scoreLayout) {
			for (const layoutPart of tune.scoreLayout.parts) {
				const staves: PartPlan["staves"] = [];
				for (const staffVoiceIds of layoutPart.staves) {
					const streams: AbcVoiceStream[] = [];
					for (const voiceId of staffVoiceIds) {
						const stream = tune.voices.get(voiceId);
						if (stream && !assigned.has(voiceId)) {
							streams.push(stream);
							assigned.add(voiceId);
						}
					}
					if (streams.length > 0) {
						staves.push({
							staffNumber: String(staves.length + 1),
							voiceStreams: streams,
						});
					}
				}
				if (staves.length > 0) {
					const lead = staves[0]!.voiceStreams[0]!;
					plans.push({
						name: lead.name ?? lead.id,
						abbreviation: lead.shortName,
						staves,
					});
				}
			}
		}

		for (const id of tune.voiceOrder) {
			if (assigned.has(id)) {
				continue;
			}
			const stream = tune.voices.get(id)!;
			const singleUnnamedVoice =
				tune.voiceOrder.length === 1 && stream.name === null;
			plans.push({
				name: singleUnnamedVoice ? "" : (stream.name ?? stream.id),
				abbreviation: stream.shortName,
				staves: [{ staffNumber: "1", voiceStreams: [stream] }],
			});
			assigned.add(id);
		}

		return plans;
	}

	private buildPart(
		doc: MDocument,
		tune: AbcTune,
		plan: PartPlan,
		expandedStreams: Map<string, ExpandedMeasure[]>,
		totalMeasures: number,
		isPickup: boolean,
		isFirstPart: boolean,
	): void {
		const part = doc.score.addPart({ name: plan.name });
		if (plan.abbreviation) {
			part.setAbbreviation(plan.abbreviation);
		}

		const measures: Measure[] = [];
		for (let i = 0; i < totalMeasures; i++) {
			const number = isPickup ? String(i) : String(i + 1);
			const measure = part.addMeasure({ number });
			if (isPickup && i === 0) {
				measure.setAttribute("implicit", "yes");
			}
			measures.push(measure);
		}

		const firstMeasure = measures[0]!;
		firstMeasure.setDivisions(WRITE_DIVISIONS);
		if (plan.staves.length > 1) {
			firstMeasure.setStaveCount(plan.staves.length);
		}
		firstMeasure.setKey(tune.initialKey.keySpec);
		if (tune.initialMeter) {
			firstMeasure.setTime(tune.initialMeter.timeSpec);
		}
		for (const staff of plan.staves) {
			const lead = staff.voiceStreams[0]!;
			const clef = lead.clef ?? tune.initialKey.clef ?? { sign: "G", line: 2 };
			firstMeasure.setClef({
				sign: clef.sign,
				line: clef.line,
				octaveChange: clef.octaveChange,
				staff: plan.staves.length > 1 ? staff.staffNumber : undefined,
			});
		}
		const leadTranspose = plan.staves[0]!.voiceStreams[0]!.transpose;
		if (leadTranspose !== null && leadTranspose !== 0) {
			firstMeasure.setTranspose({ chromatic: leadTranspose });
		}
		if (isFirstPart && tune.initialTempo) {
			emitTempoDirection(firstMeasure, tune.initialTempo);
		}

		const deferredSpans: Array<() => void> = [];
		let nextVoiceNumber = 1;

		for (let staffIdx = 0; staffIdx < plan.staves.length; staffIdx++) {
			const staff = plan.staves[staffIdx]!;
			for (
				let streamIdx = 0;
				streamIdx < staff.voiceStreams.length;
				streamIdx++
			) {
				const stream = staff.voiceStreams[streamIdx]!;
				const expanded = expandedStreams.get(stream.id) ?? [];
				const isPrimaryVoice = staffIdx === 0 && streamIdx === 0;
				const baseVoiceNumber = nextVoiceNumber;
				const maxOverlays = expanded.reduce(
					(best, item) => Math.max(best, item.source.overlays.length),
					1,
				);
				nextVoiceNumber += maxOverlays;

				this.populateVoiceStream({
					tune,
					plan,
					measures,
					expanded,
					staffNumber: staff.staffNumber,
					baseVoiceNumber,
					isPrimaryVoice,
					isFirstPart,
					deferredSpans,
				});
			}
		}

		for (const applySpan of deferredSpans) {
			applySpan();
		}
	}

	private populateVoiceStream(args: {
		tune: AbcTune;
		plan: PartPlan;
		measures: Measure[];
		expanded: ExpandedMeasure[];
		staffNumber: string;
		baseVoiceNumber: number;
		isPrimaryVoice: boolean;
		isFirstPart: boolean;
		deferredSpans: Array<() => void>;
	}): void {
		const {
			tune,
			plan,
			measures,
			expanded,
			staffNumber,
			baseVoiceNumber,
			isPrimaryVoice,
			isFirstPart,
			deferredSpans,
		} = args;

		let activeKey: ParsedKeyField = tune.initialKey;
		let activeMeter: ParsedMeterField | null = tune.initialMeter;
		let openVoltaNumbers: number[] | null = null;
		const spanState: SpanAccumulator = {
			openTies: new Map(),
			tiedAccidentalCarry: new Map(),
			openSlurStarts: [],
			tupletStartNote: null,
			deferredSpans,
		};

		for (let mIdx = 0; mIdx < measures.length; mIdx++) {
			const measure = measures[mIdx]!;
			const item = expanded[mIdx] ?? null;
			const measureAccidentals = new Map<string, number>(
				spanState.tiedAccidentalCarry,
			);
			spanState.tiedAccidentalCarry.clear();

			if (item?.applyLeftEdge) {
				const src = item.source;
				if (isPrimaryVoice && src.leftBarline) {
					measure.addBarline({
						location: "left",
						barStyle: src.leftBarline.barStyle,
						repeat: src.leftBarline.repeat
							? { direction: src.leftBarline.repeat }
							: undefined,
					});
				}
				if (isPrimaryVoice && src.voltaStart) {
					openVoltaNumbers = src.voltaStart.numbers;
					measure.addEnding({
						type: "start",
						number: src.voltaStart.numbers,
						text: src.voltaStart.text,
					});
				}
				if (src.keyChange) {
					activeKey = src.keyChange;
					if (isPrimaryVoice) {
						measure.setKey(src.keyChange.keySpec);
					}
				}
				if (src.meterChange) {
					activeMeter = src.meterChange;
					if (isPrimaryVoice) {
						measure.setTime(src.meterChange.timeSpec);
					}
				}
				if (src.clefChange) {
					measure.setClef({
						sign: src.clefChange.sign,
						line: src.clefChange.line,
						octaveChange: src.clefChange.octaveChange,
						staff: plan.staves.length > 1 ? staffNumber : undefined,
					});
				}
				if (isFirstPart && isPrimaryVoice && src.tempoChange) {
					emitTempoDirection(measure, src.tempoChange);
				}
				if (isPrimaryVoice && src.rehearsal) {
					measure.addDirection({
						words: src.rehearsal,
						placement: "above",
					});
				}
			}

			const hasEvents =
				item !== null &&
				!item.isRestPadding &&
				item.source.overlays.some((overlay) => overlay.events.length > 0);

			if (!hasEvents) {
				const voice = measure.getOrCreateVoice(String(baseVoiceNumber), {
					staff: staffNumber,
				});
				emitMeasureRest(voice, activeMeter);
				spanState.openTies.clear();
			} else {
				const overlays = item!.source.overlays;
				for (let ovIdx = 0; ovIdx < overlays.length; ovIdx++) {
					const overlay = overlays[ovIdx]!;
					if (overlay.events.length === 0) {
						continue;
					}
					const voice = measure.getOrCreateVoice(
						String(baseVoiceNumber + ovIdx),
						{ staff: staffNumber },
					);
					const useExplicitOnset = !isPrimaryVoice || ovIdx > 0;
					let beatNum = 0;
					let beatDen = 1;

					for (const event of overlay.events) {
						const onset = useExplicitOnset ? beatNum / beatDen : undefined;

						if (event.kind === "inline-change") {
							if (event.key) {
								activeKey = event.key;
								if (isPrimaryVoice) {
									measure.setKey({ ...event.key.keySpec, onset });
								}
							}
							if (event.meter) {
								activeMeter = event.meter;
								if (isPrimaryVoice) {
									measure.setTime({ ...event.meter.timeSpec, onset });
								}
							}
							if (event.clef) {
								measure.setClef({
									sign: event.clef.sign,
									line: event.clef.line,
									octaveChange: event.clef.octaveChange,
									staff: plan.staves.length > 1 ? staffNumber : undefined,
									onset,
								});
							}
							if (isFirstPart && isPrimaryVoice && event.tempo) {
								emitTempoDirection(measure, event.tempo, onset);
							}
							continue;
						}

						const staffArg = plan.staves.length > 1 ? staffNumber : undefined;
						emitAbcAnnotations(measure, event.annotations, staffArg, onset);
						emitPreNoteDecorations(measure, event.decorations, staffArg, onset);

						const segments = decomposeDuration(event.duration);
						if (!segments) {
							throw new Error(
								`Cannot represent ABC duration ${event.duration.num}/${event.duration.den} in MusicXML`,
							);
						}
						const timeModification: TimeModificationSpec | undefined =
							event.tuplet
								? {
										actual: event.tuplet.actual,
										normal: event.tuplet.normal,
									}
								: undefined;

						if (event.kind === "rest") {
							emitRestEvent(
								voice,
								event,
								segments,
								timeModification,
								spanState,
							);
						} else if (event.kind === "note") {
							this.emitNoteEvent(
								voice,
								event,
								segments,
								timeModification,
								activeKey,
								measureAccidentals,
								spanState,
							);
						} else {
							this.emitChordEvent(
								voice,
								event,
								segments,
								timeModification,
								activeKey,
								measureAccidentals,
								spanState,
							);
						}

						const step = effectiveQuarterDuration(event);
						const next = addRational({ num: beatNum, den: beatDen }, step);
						beatNum = next.num;
						beatDen = next.den;
					}
				}
			}

			if (item?.applyRightEdge) {
				const src = item.source;
				if (isPrimaryVoice && src.rightBarline) {
					measure.addBarline({
						location: "right",
						barStyle: src.rightBarline.barStyle,
						repeat: src.rightBarline.repeat
							? { direction: src.rightBarline.repeat }
							: undefined,
					});
				}
				if (isPrimaryVoice && src.voltaEnd && openVoltaNumbers) {
					measure.addEnding({
						type: src.voltaEnd,
						number: openVoltaNumbers,
					});
					openVoltaNumbers = null;
				}
			}
		}
	}

	private emitNoteEvent(
		voice: Voice,
		event: AbcNoteEvent,
		segments: NonNullable<ReturnType<typeof decomposeDuration>>,
		timeModification: TimeModificationSpec | undefined,
		activeKey: ParsedKeyField,
		measureAccidentals: Map<string, number>,
		spanState: SpanAccumulator,
	): void {
		emitGraceNotes(voice, event.graces, activeKey, measureAccidentals);
		const resolved = resolvePitch(event.pitch, activeKey, measureAccidentals);
		const created: Note[] = [];
		for (const seg of segments) {
			created.push(
				voice.addNote({
					step: resolved.spec.step,
					octave: resolved.spec.octave,
					alter: resolved.spec.alter,
					type: seg.type,
					dots: seg.dots,
					timeModification,
				}),
			);
		}
		for (let segIdx = 0; segIdx + 1 < created.length; segIdx++) {
			const left = created[segIdx]!;
			const right = created[segIdx + 1]!;
			spanState.deferredSpans.push(() => {
				left.addTie(right);
			});
		}
		const first = created[0]!;
		const last = created.at(-1)!;
		if (resolved.printedAccidental) {
			first.setAccidental(resolved.printedAccidental);
		}
		applyNoteDecorations(first, event.decorations, this.opts);
		applyLyrics(first, event.lyrics);
		linkNoteTie(resolved.spec, first, last, event.tieOut, spanState);
		linkSlurs(first, last, event.slursStart, event.slursStop, spanState);
		linkTuplet(first, last, event.tuplet, spanState);
	}

	private emitChordEvent(
		voice: Voice,
		event: AbcChordEvent,
		segments: NonNullable<ReturnType<typeof decomposeDuration>>,
		timeModification: TimeModificationSpec | undefined,
		activeKey: ParsedKeyField,
		measureAccidentals: Map<string, number>,
		spanState: SpanAccumulator,
	): void {
		emitGraceNotes(voice, event.graces, activeKey, measureAccidentals);
		const resolvedList = event.pitches.map((pitch) =>
			resolvePitch(pitch, activeKey, measureAccidentals),
		);
		const createdChords: Note[][] = [];
		for (const seg of segments) {
			const chord = voice.addChord(
				resolvedList.map((entry) => entry.spec),
				{
					type: seg.type,
					dots: seg.dots,
					timeModification,
				},
			);
			createdChords.push([...chord.notes]);
		}
		for (let segIdx = 0; segIdx + 1 < createdChords.length; segIdx++) {
			const leftNotes = createdChords[segIdx]!;
			const rightNotes = createdChords[segIdx + 1]!;
			for (let pitchIdx = 0; pitchIdx < leftNotes.length; pitchIdx++) {
				const left = leftNotes[pitchIdx]!;
				const right = rightNotes[pitchIdx]!;
				spanState.deferredSpans.push(() => {
					left.addTie(right);
				});
			}
		}
		const firstNotes = createdChords[0]!;
		const lastNotes = createdChords.at(-1)!;
		const leadFirst = firstNotes[0]!;
		const leadLast = lastNotes[0]!;

		for (let pitchIdx = 0; pitchIdx < resolvedList.length; pitchIdx++) {
			const resolved = resolvedList[pitchIdx]!;
			const firstNote = firstNotes[pitchIdx]!;
			const lastNote = lastNotes[pitchIdx]!;
			if (resolved.printedAccidental) {
				firstNote.setAccidental(resolved.printedAccidental);
			}
			linkNoteTie(
				resolved.spec,
				firstNote,
				lastNote,
				Boolean(event.tieOut || event.noteTieOuts[pitchIdx]),
				spanState,
			);
		}
		applyNoteDecorations(leadFirst, event.decorations, this.opts);
		applyLyrics(leadFirst, event.lyrics);
		linkSlurs(
			leadFirst,
			leadLast,
			event.slursStart,
			event.slursStop,
			spanState,
		);
		linkTuplet(leadFirst, leadLast, event.tuplet, spanState);
	}
}

interface PartPlan {
	name: string;
	abbreviation: string | null;
	staves: Array<{
		staffNumber: string;
		voiceStreams: AbcVoiceStream[];
	}>;
}

interface ExpandedMeasure {
	source: AbcMeasure;
	isRestPadding: boolean;
	applyLeftEdge: boolean;
	applyRightEdge: boolean;
}

interface SpanAccumulator {
	openTies: Map<string, Note>;
	tiedAccidentalCarry: Map<string, number>;
	openSlurStarts: Note[];
	tupletStartNote: Note | null;
	deferredSpans: Array<() => void>;
}

function emitRestEvent(
	voice: Voice,
	event: AbcRestEvent,
	segments: NonNullable<ReturnType<typeof decomposeDuration>>,
	timeModification: TimeModificationSpec | undefined,
	spanState: SpanAccumulator,
): void {
	let firstRest: Note | null = null;
	let lastRest: Note | null = null;
	for (const seg of segments) {
		const rest = voice.addRest({
			type: seg.type,
			dots: seg.dots,
			timeModification,
		});
		if (event.invisible) {
			rest.setAttribute("print-object", "no");
		}
		if (!firstRest) {
			firstRest = rest;
		}
		lastRest = rest;
	}
	if (firstRest && lastRest) {
		linkTuplet(firstRest, lastRest, event.tuplet, spanState);
	}
}

function emitGraceNotes(
	voice: Voice,
	graces: readonly AbcGraceNote[],
	activeKey: ParsedKeyField,
	measureAccidentals: Map<string, number>,
): void {
	for (const grace of graces) {
		const resolved = resolvePitch(grace.pitch, activeKey, measureAccidentals);
		const note = voice.addNote({
			step: resolved.spec.step,
			octave: resolved.spec.octave,
			alter: resolved.spec.alter,
			type: "eighth",
		});
		if (resolved.printedAccidental) {
			note.setAccidental(resolved.printedAccidental);
		}
		note.convertToGrace();
		if (grace.slash) {
			note.child("grace")?.setAttribute("slash", "yes");
		}
	}
}

function emitMeasureRest(voice: Voice, meter: ParsedMeterField | null): void {
	const frac = meter?.measureFraction ?? { num: 1, den: 1 };
	const segments = decomposeDuration(frac) ?? [{ type: "whole", dots: 0 }];
	for (const seg of segments) {
		voice.addRest({ type: seg.type, dots: seg.dots });
	}
}

function linkNoteTie(
	spec: PitchSpec,
	first: Note,
	last: Note,
	tieOut: boolean,
	spanState: SpanAccumulator,
): void {
	const pitchKey = `${spec.step}:${spec.octave}:${spec.alter ?? 0}`;
	const prevTie = spanState.openTies.get(pitchKey);
	if (prevTie) {
		spanState.openTies.delete(pitchKey);
		spanState.deferredSpans.push(() => {
			prevTie.addTie(first);
		});
	}
	if (tieOut) {
		spanState.openTies.set(pitchKey, last);
		if (spec.alter !== undefined) {
			spanState.tiedAccidentalCarry.set(
				`${spec.step}:${spec.octave}`,
				spec.alter,
			);
		}
	}
}

function linkSlurs(
	first: Note,
	last: Note,
	slursStart: number,
	slursStop: number,
	spanState: SpanAccumulator,
): void {
	for (let slurIdx = 0; slurIdx < slursStart; slurIdx++) {
		spanState.openSlurStarts.push(first);
	}
	for (let slurIdx = 0; slurIdx < slursStop; slurIdx++) {
		const slurStart = spanState.openSlurStarts.pop();
		if (slurStart && slurStart !== last) {
			spanState.deferredSpans.push(() => {
				slurStart.addSlur(last);
			});
		}
	}
}

function linkTuplet(
	first: Note,
	last: Note,
	tuplet: AbcNoteEvent["tuplet"],
	spanState: SpanAccumulator,
): void {
	if (tuplet?.start) {
		spanState.tupletStartNote = first;
	}
	if (tuplet?.stop && spanState.tupletStartNote) {
		const start = spanState.tupletStartNote;
		spanState.deferredSpans.push(() => {
			if (start !== last) {
				start.addTuplet(last, { bracket: true });
			}
		});
		spanState.tupletStartNote = null;
	}
}

function expandVoiceMeasures(
	stream: AbcVoiceStream,
	maxMeasures: number,
): ExpandedMeasure[] {
	const result: ExpandedMeasure[] = [];
	for (const measure of stream.measures) {
		if (measure.multiMeasureRest !== null) {
			const count = measure.multiMeasureRest;
			if (result.length + count > maxMeasures) {
				throw new Error(`ABC measure count exceeds maximum (${maxMeasures})`);
			}
			for (let i = 0; i < count; i++) {
				result.push({
					source: measure,
					isRestPadding: true,
					applyLeftEdge: i === 0,
					applyRightEdge: i === count - 1,
				});
			}
		} else {
			result.push({
				source: measure,
				isRestPadding: false,
				applyLeftEdge: true,
				applyRightEdge: true,
			});
		}
	}
	return result;
}

function detectPickupMeasure(
	tune: AbcTune,
	expandedStreams: Map<string, ExpandedMeasure[]>,
	totalMeasures: number,
): boolean {
	if (totalMeasures <= 1 || !tune.initialMeter?.measureFraction) {
		return false;
	}
	const full = tune.initialMeter.measureFraction;
	let sawAnyVoice = false;
	for (const measures of expandedStreams.values()) {
		const first = measures[0];
		if (!first || first.isRestPadding) {
			return false;
		}
		const overlay = first.source.overlays[0];
		if (!overlay || overlay.events.length === 0) {
			return false;
		}
		let sum: Rational = { num: 0, den: 1 };
		for (const event of overlay.events) {
			if (event.kind === "inline-change") {
				continue;
			}
			const qDur = effectiveQuarterDuration(event);
			sum = addRational(sum, { num: qDur.num, den: qDur.den * 4 });
		}
		if (sum.num === 0 || sum.num * full.den >= full.num * sum.den) {
			return false;
		}
		sawAnyVoice = true;
	}
	return sawAnyVoice;
}

function resolvePitch(
	pitch: AbcPitch,
	activeKey: ParsedKeyField,
	measureAccidentals: Map<string, number>,
): { spec: PitchSpec; printedAccidental: string | null } {
	const key = `${pitch.step}:${pitch.octave}`;
	let alter: number;
	let printedAccidental: string | null = null;
	if (pitch.explicitAccidental !== null) {
		alter = pitch.explicitAccidental;
		measureAccidentals.set(key, alter);
		printedAccidental = accidentalNameForAlter(alter);
	} else if (measureAccidentals.has(key)) {
		alter = measureAccidentals.get(key)!;
	} else {
		alter = activeKey.stepAlters[pitch.step] ?? 0;
	}
	return {
		spec:
			alter !== 0
				? { step: pitch.step, octave: pitch.octave, alter }
				: { step: pitch.step, octave: pitch.octave },
		printedAccidental,
	};
}

function applyLyrics(note: Note, lyrics: AbcNoteEvent["lyrics"]): void {
	for (const entry of lyrics) {
		if (entry.text !== null) {
			note.setLyric({
				verse: entry.verse,
				text: entry.text,
				syllabic: entry.syllabic ?? undefined,
				extend: entry.extend ?? undefined,
			});
		} else if (entry.extend) {
			note.setLyric({
				verse: entry.verse,
				extend: entry.extend,
			});
		}
	}
}

function effectiveQuarterDuration(
	event: AbcNoteEvent | AbcChordEvent | AbcRestEvent,
): Rational {
	let num = event.duration.num * 4;
	let den = event.duration.den;
	if (event.tuplet) {
		num *= event.tuplet.normal;
		den *= event.tuplet.actual;
	}
	return reduceRational(num, den);
}

function addRational(left: Rational, right: Rational): Rational {
	return reduceRational(
		left.num * right.den + right.num * left.den,
		left.den * right.den,
	);
}
