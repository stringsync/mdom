import type { HarmonySpec } from "../../harmony";
import { MElement } from "../../m-element";
import type { Measure } from "../../measure";
import type { Note } from "../../note";
import type { Part } from "../../part";
import { stripMuseScoreMarkup } from "./musescore-archive";
import {
	type ActiveTuplet,
	activeTimeModification,
	effectiveDuration,
	MuseScoreChordReader,
	type PartDefinition,
	parseIntText,
	recordTupletNote,
	reportUnsupportedMuseScore,
	type StaffDefinition,
} from "./musescore-chord-reader";
import type { MuseScoreOptions } from "./musescore-options";
import {
	type MuseScoreSpanners,
	readRelativeLocation,
} from "./musescore-spanners";
import {
	addFraction,
	clefFromMuseScore,
	durationFromMuseScore,
	dynamicFromMuseScore,
	type Fraction,
	fraction,
	fractionToNumber,
	harmonyQualityFromMuseScore,
	mulFraction,
	parseFraction,
	tpcToStepAlter,
	writtenKeyFromConcert,
	ZERO_FRACTION,
} from "./musescore-tables";

/**
 * Reads a MuseScore measure's `<voice>` streams into a MusicXML {@link Measure},
 * coordinating signatures, directions, harmonies, rests, tuplets, spanners, and
 * delegating chords/notes to {@link MuseScoreChordReader}.
 */
export class MuseScoreVoiceReader {
	private readonly chordReader: MuseScoreChordReader;

	constructor(
		private readonly spanners: MuseScoreSpanners,
		private readonly opts: MuseScoreOptions = {},
	) {
		this.chordReader = new MuseScoreChordReader(spanners, opts);
	}

	readMeasureStaff(
		measure: Measure,
		measureEl: MElement,
		part: Part,
		partDef: PartDefinition,
		staffDef: StaffDefinition,
		measureIndex: number,
		measureLength: Fraction,
	): void {
		const staffNum = String(staffDef.localStaff);
		const staffAttr = partDef.staves.length > 1 ? staffNum : undefined;
		const voiceEls = measureEl.childrenNamed("voice");
		if (voiceEls.length === 0) {
			this.addMeasureRest(
				measure,
				String((staffDef.localStaff - 1) * 4 + 1),
				staffNum,
				partDef.staves.length,
				measureLength,
			);
			return;
		}

		if (staffDef.localStaff === 1) {
			this.readMeasureNavigation(measure, measureEl);
		}

		for (const [voiceIndex, voiceEl] of voiceEls.entries()) {
			const voiceId = String((staffDef.localStaff - 1) * 4 + voiceIndex + 1);
			const voice = measure.getOrCreateVoice(voiceId, { staff: staffNum });
			let pos: Fraction = ZERO_FRACTION;
			const tupletStack: ActiveTuplet[] = [];
			let pendingFermata: { type: "upright" | "inverted" } | null = null;
			let pendingSlurStarts: Array<{
				next: ReturnType<typeof readRelativeLocation>;
				legacyId: string | null;
			}> = [];
			let pendingLegacySlurEnds: string[] = [];

			for (const child of voiceEl.childrenOfType(MElement)) {
				switch (child.tag) {
					case "location": {
						const fracText = child.child("fractions")?.text;
						if (fracText) {
							const delta = mulFraction(
								parseFraction(fracText),
								fraction(4, 1),
							);
							pos = addFraction(pos, delta);
							if (pos.num < 0) {
								pos = ZERO_FRACTION;
							}
						}
						break;
					}
					case "Clef": {
						const code =
							child.child("transposingClefType")?.text ??
							child.child("concertClefType")?.text;
						const spec = code ? clefFromMuseScore(code) : null;
						if (spec) {
							const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
							measure.setClef({ ...spec, staff: staffAttr, onset });
						}
						break;
					}
					case "KeySig": {
						if (staffDef.group !== "percussion") {
							this.readKeySig(measure, child, partDef, staffAttr, pos);
						}
						break;
					}
					case "TimeSig": {
						this.readTimeSig(measure, child, pos);
						break;
					}
					case "Tempo": {
						if (staffDef.localStaff === 1) {
							this.readTempo(measure, child, pos, staffNum);
						}
						break;
					}
					case "Dynamic": {
						this.readDynamic(
							measure,
							child,
							pos,
							staffNum,
							partDef.staves.length,
						);
						break;
					}
					case "StaffText":
					case "SystemText":
					case "Expression":
					case "RehearsalMark": {
						this.readTextDirection(
							measure,
							child,
							pos,
							staffNum,
							partDef.staves.length,
						);
						break;
					}
					case "Harmony": {
						this.readHarmony(
							measure,
							child,
							pos,
							staffNum,
							partDef.staves.length,
						);
						break;
					}
					case "Fermata": {
						const subtype = child.child("subtype")?.text ?? "";
						pendingFermata = {
							type: subtype.toLowerCase().includes("below")
								? "inverted"
								: "upright",
						};
						break;
					}
					case "Tuplet": {
						const actualNotes = parseIntText(
							child.child("actualNotes")?.text,
							3,
						);
						const normalNotes = parseIntText(
							child.child("normalNotes")?.text,
							2,
						);
						const baseText = child.child("baseNote")?.text;
						const baseInfo = baseText ? durationFromMuseScore(baseText) : null;
						tupletStack.push({
							actualNotes,
							normalNotes,
							normalType: baseInfo?.type ?? null,
							firstNote: null,
							lastNote: null,
						});
						break;
					}
					case "endTuplet": {
						const finished = tupletStack.pop();
						if (finished?.firstNote && finished.lastNote) {
							finished.firstNote.addTuplet(finished.lastNote, {
								bracket: true,
							});
						}
						break;
					}
					case "Spanner": {
						const spannerType = child.getAttribute("type");
						if (spannerType === "Volta") {
							const voltaEl = child.child("Volta");
							if (voltaEl && staffDef.globalId === 1) {
								this.readVoltaSpanner(child, voltaEl, measureIndex);
							}
						} else if (spannerType === "HairPin") {
							const hairpinEl = child.child("HairPin");
							if (hairpinEl) {
								this.readHairpinSpanner(
									child,
									hairpinEl,
									partDef.index,
									staffDef,
									measureIndex,
									pos,
								);
							}
						} else if (spannerType === "Slur" && child.child("Slur")) {
							pendingSlurStarts.push({
								next: readRelativeLocation(
									child.child("next")?.child("location"),
								),
								legacyId: null,
							});
						}
						break;
					}
					case "Slur": {
						const id = child.getAttribute("id");
						if (id) {
							pendingSlurStarts.push({ next: null, legacyId: id });
						}
						break;
					}
					case "endSpanner": {
						const id = child.getAttribute("id");
						if (id) {
							pendingLegacySlurEnds.push(id);
						}
						break;
					}
					case "Rest": {
						const delta = this.readRest(
							measure,
							voice,
							child,
							pos,
							measureLength,
							voiceId,
							staffNum,
							partDef.staves.length,
							tupletStack,
							pendingFermata,
						);
						pendingFermata = null;
						pos = addFraction(pos, delta);
						break;
					}
					case "Chord": {
						const delta = this.chordReader.readChord(
							voice,
							child,
							part,
							partDef,
							staffDef,
							measureIndex,
							voiceIndex,
							pos,
							tupletStack,
							pendingFermata,
							pendingSlurStarts,
							pendingLegacySlurEnds,
						);
						pendingFermata = null;
						pendingSlurStarts = [];
						pendingLegacySlurEnds = [];
						pos = addFraction(pos, delta);
						break;
					}
					case "Jump":
					case "Marker": {
						if (staffDef.localStaff === 1) {
							this.readNavigationElement(measure, child);
						}
						break;
					}
					default: {
						if (UNSUPPORTED_MUSICAL_TAGS.has(child.tag)) {
							reportUnsupportedMuseScore(`<${child.tag}>`, this.opts);
						}
						break;
					}
				}
			}

			while (tupletStack.length > 0) {
				const finished = tupletStack.pop()!;
				if (finished.firstNote && finished.lastNote) {
					finished.firstNote.addTuplet(finished.lastNote, { bracket: true });
				}
			}
		}
	}

	addMeasureRest(
		measure: Measure,
		voiceId: string,
		staffNum: string,
		staveCount: number,
		measureLength: Fraction,
	): Note | null {
		const voice = measure.addVoice(voiceId, staffNum);
		const restNote = voice.notes[0] ?? null;
		if (restNote && staveCount > 1) {
			restNote.setStaff(staffNum);
		}
		if (restNote && restNote.divisions !== null) {
			const expected = Math.round(
				fractionToNumber(measureLength) * restNote.divisions,
			);
			const durNode = restNote.child("duration");
			if (durNode && expected > 0 && Number(durNode.text) !== expected) {
				durNode.setText(String(expected));
			}
		}
		return restNote;
	}

	private readKeySig(
		measure: Measure,
		keyEl: MElement,
		partDef: PartDefinition,
		staffAttr: string | undefined,
		pos: Fraction,
	): void {
		const actualText = keyEl.child("actualKey")?.text;
		const concertText =
			keyEl.child("concertKey")?.text ?? keyEl.child("accidental")?.text;
		let fifths: number;
		if (actualText !== null && actualText !== undefined) {
			fifths = parseIntText(actualText, 0);
		} else if (concertText !== null && concertText !== undefined) {
			fifths = writtenKeyFromConcert(
				parseIntText(concertText, 0),
				partDef.transposeChromatic,
				partDef.transposeDiatonic,
			);
		} else {
			return;
		}
		const rawMode = keyEl.child("mode")?.text?.trim().toLowerCase();
		const mode =
			rawMode && rawMode !== "none" && rawMode !== "unknown"
				? rawMode
				: undefined;
		const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
		measure.setKey({ fifths, mode, staff: staffAttr, onset });
	}

	private readTimeSig(measure: Measure, timeEl: MElement, pos: Fraction): void {
		const sigN = parseIntText(timeEl.child("sigN")?.text, 4);
		const sigD = parseIntText(timeEl.child("sigD")?.text, 4);
		if (sigN <= 0 || sigD <= 0) {
			return;
		}
		const subtype = timeEl.child("subtype")?.text?.trim();
		const symbol =
			subtype === "1" ? "common" : subtype === "2" ? "cut" : undefined;
		const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
		measure.setTime({ beats: sigN, beatType: sigD, symbol, onset });
	}

	private readTempo(
		measure: Measure,
		tempoEl: MElement,
		pos: Fraction,
		staffNum: string,
	): void {
		const bps = Number(tempoEl.child("tempo")?.text ?? "");
		const bpm = Number.isFinite(bps) && bps > 0 ? Math.round(bps * 60) : null;
		const text = stripMuseScoreMarkup(tempoEl.child("text"));
		const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
		if (bpm !== null) {
			const words = text.replace(/^=\s*\d+(\.\d+)?$/, "").trim();
			measure.addDirection({
				metronome: { beatUnit: "quarter", perMinute: String(bpm) },
				words: words || undefined,
				tempo: bpm,
				placement: "above",
				staff: measure.staveCount > 1 ? staffNum : undefined,
				onset,
			});
		} else if (text) {
			measure.addDirection({
				words: text,
				placement: "above",
				staff: measure.staveCount > 1 ? staffNum : undefined,
				onset,
			});
		}
	}

	private readDynamic(
		measure: Measure,
		dynEl: MElement,
		pos: Fraction,
		staffNum: string,
		staveCount: number,
	): void {
		const subtype = stripMuseScoreMarkup(dynEl.child("subtype"));
		if (!subtype) {
			return;
		}
		const mark = dynamicFromMuseScore(subtype);
		const direction = dynEl.child("direction")?.text?.trim();
		const placement = direction === "up" ? "above" : "below";
		const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
		const staff = staveCount > 1 ? staffNum : undefined;
		if (mark) {
			measure.addDirection({ dynamics: mark, placement, staff, onset });
		} else {
			measure.addDirection({ words: subtype, placement, staff, onset });
		}
	}

	private readTextDirection(
		measure: Measure,
		textContainer: MElement,
		pos: Fraction,
		staffNum: string,
		staveCount: number,
	): void {
		const text = stripMuseScoreMarkup(textContainer.child("text"));
		if (!text) {
			return;
		}
		const onset = pos.num > 0 ? fractionToNumber(pos) : undefined;
		const staff = staveCount > 1 ? staffNum : undefined;
		measure.addDirection({ words: text, placement: "above", staff, onset });
	}

	private readHarmony(
		measure: Measure,
		harmonyEl: MElement,
		pos: Fraction,
		staffNum: string,
		staveCount: number,
	): void {
		// MuseScore 4.6+ nests <root>, <name>, <bass> inside <harmonyInfo>;
		// MuseScore 3 and early 4 place them directly under <Harmony>.
		const info = harmonyEl.child("harmonyInfo") ?? harmonyEl;
		const rootText = info.child("root")?.text;
		if (rootText === null || rootText === undefined) {
			return;
		}
		const rootTpc = Number.parseInt(rootText.trim(), 10);
		if (!Number.isInteger(rootTpc) || rootTpc < -1 || rootTpc > 33) {
			return;
		}
		const rootStepAlter = tpcToStepAlter(rootTpc);
		const rawName = stripMuseScoreMarkup(info.child("name"));
		const quality = harmonyQualityFromMuseScore(rawName);
		const bassText = info.child("bass")?.text;
		let bass: HarmonySpec["bass"];
		if (bassText !== null && bassText !== undefined) {
			const bassTpc = Number.parseInt(bassText.trim(), 10);
			if (Number.isInteger(bassTpc) && bassTpc >= -1 && bassTpc <= 33) {
				const bassStepAlter = tpcToStepAlter(bassTpc);
				bass =
					bassStepAlter.alter === 0
						? { step: bassStepAlter.step }
						: { step: bassStepAlter.step, alter: bassStepAlter.alter };
			}
		}
		const spec: HarmonySpec = {
			root:
				rootStepAlter.alter === 0
					? { step: rootStepAlter.step }
					: { step: rootStepAlter.step, alter: rootStepAlter.alter },
			kind:
				quality.text !== undefined
					? { value: quality.kind, text: quality.text }
					: quality.kind,
			bass,
			degrees: quality.degrees,
			staff: staveCount > 1 ? staffNum : undefined,
			onset: pos.num > 0 ? fractionToNumber(pos) : undefined,
		};
		measure.addHarmony(spec);
	}

	private readVoltaSpanner(
		spannerEl: MElement,
		voltaEl: MElement,
		measureIndex: number,
	): void {
		const rawEndings = voltaEl.child("endings")?.text?.trim() ?? "1";
		const parsedNumbers = rawEndings
			.split(",")
			.map((segment) => Number.parseInt(segment.trim(), 10))
			.filter((pass) => Number.isInteger(pass) && pass > 0);
		const endings = parsedNumbers.length > 0 ? parsedNumbers : rawEndings;
		const beginText = stripMuseScoreMarkup(voltaEl.child("beginText"));
		const endHook = voltaEl.child("endHookType")?.text?.trim() === "1";
		const next = readRelativeLocation(
			spannerEl.child("next")?.child("location"),
		);
		this.spanners.addVolta({
			startMeasureIndex: measureIndex,
			next,
			endings,
			text: beginText,
			endHook,
		});
	}

	private readHairpinSpanner(
		spannerEl: MElement,
		hairpinEl: MElement,
		partIndex: number,
		staffDef: StaffDefinition,
		measureIndex: number,
		pos: Fraction,
	): void {
		const subtype = parseIntText(hairpinEl.child("subtype")?.text, 0);
		const kind = subtype === 1 || subtype === 3 ? "diminuendo" : "crescendo";
		const dir = hairpinEl.child("direction")?.text?.trim();
		const placement = dir === "up" ? "above" : "below";
		const next = readRelativeLocation(
			spannerEl.child("next")?.child("location"),
		);
		this.spanners.addHairpin({
			partIndex,
			localStaff: staffDef.localStaff,
			globalStaffId: staffDef.globalId,
			startMeasureIndex: measureIndex,
			startOnset: pos,
			kind,
			placement,
			next,
		});
	}

	private readMeasureNavigation(measure: Measure, measureEl: MElement): void {
		for (const child of measureEl.childrenOfType(MElement)) {
			if (child.tag === "Jump" || child.tag === "Marker") {
				this.readNavigationElement(measure, child);
			}
		}
	}

	private readNavigationElement(measure: Measure, element: MElement): void {
		const text = stripMuseScoreMarkup(element.child("text"));
		const label = element.child("label")?.text?.trim().toLowerCase() ?? "";
		const jumpTo = element.child("jumpTo")?.text?.trim().toLowerCase() ?? "";
		const playUntil =
			element.child("playUntil")?.text?.trim().toLowerCase() ?? "";
		if (element.tag === "Marker") {
			if (label.includes("segno")) {
				measure.addNavigation({ kind: "segno" });
			} else if (label.includes("codab") || label === "coda") {
				measure.addNavigation({ kind: "coda" });
			} else if (label.includes("fine")) {
				measure.addNavigation({ kind: "fine", text: text || "Fine" });
			} else if (label.includes("coda")) {
				measure.addNavigation({ kind: "to-coda", text: text || "To Coda" });
			}
		} else if (element.tag === "Jump") {
			const until = playUntil.includes("fine")
				? "fine"
				: playUntil.includes("coda")
					? "coda"
					: undefined;
			if (jumpTo === "start" || text.toLowerCase().startsWith("d.c")) {
				measure.addNavigation({
					kind: "da-capo",
					until,
					text: text || undefined,
				});
			} else if (
				jumpTo.includes("segno") ||
				text.toLowerCase().startsWith("d.s")
			) {
				measure.addNavigation({
					kind: "dal-segno",
					until,
					text: text || undefined,
				});
			}
		}
	}

	private readRest(
		measure: Measure,
		voice: ReturnType<Measure["getOrCreateVoice"]>,
		restEl: MElement,
		pos: Fraction,
		measureLength: Fraction,
		voiceId: string,
		staffNum: string,
		staveCount: number,
		tupletStack: ActiveTuplet[],
		pendingFermata: { type: "upright" | "inverted" } | null,
	): Fraction {
		const durType = restEl.child("durationType")?.text?.trim() ?? "quarter";
		if (durType === "measure") {
			const durAttr = restEl.child("duration")?.text;
			const len = durAttr
				? mulFraction(parseFraction(durAttr), fraction(4, 1))
				: measureLength;
			const restNote = this.addMeasureRest(
				measure,
				voiceId,
				staffNum,
				staveCount,
				len,
			);
			if (pendingFermata && restNote) {
				restNote.setFermata(pendingFermata.type);
			}
			return len;
		}
		const info = durationFromMuseScore(durType);
		if (!info) {
			reportUnsupportedMuseScore(`rest duration "${durType}"`, this.opts);
			return ZERO_FRACTION;
		}
		const dots = parseIntText(restEl.child("dots")?.text, 0);
		const timeModification = activeTimeModification(tupletStack);
		const restNote = voice.addRest({
			type: info.type,
			dots: dots > 0 ? dots : undefined,
			timeModification,
			onset: fractionToNumber(pos),
		});
		if (staveCount > 1) {
			restNote.setStaff(staffNum);
		}
		if (pendingFermata) {
			restNote.setFermata(pendingFermata.type);
		}
		recordTupletNote(tupletStack, restNote);
		return effectiveDuration(info.quarterFraction, dots, tupletStack);
	}
}

const UNSUPPORTED_MUSICAL_TAGS = new Set([
	"FiguredBass",
	"FretDiagram",
	"Glissando",
	"GuitarBend",
]);
