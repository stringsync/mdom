import type { BarlineSpec } from "../../barline";
import { MDocument } from "../../m-document";
import { MElement } from "../../m-element";
import type { Measure } from "../../measure";
import type { Part } from "../../part";
import type { StaffTuningSpec } from "../../staff-details";
import { stripMuseScoreMarkup } from "./musescore-archive";
import {
	type DrumDefinition,
	type PartDefinition,
	parseIntText,
	type StaffDefinition,
} from "./musescore-chord-reader";
import type { MuseScoreOptions } from "./musescore-options";
import { MuseScoreSpanners } from "./musescore-spanners";
import {
	barlineFromMuseScore,
	clefFromMuseScore,
	type Fraction,
	fraction,
	mulFraction,
	noteheadFromMuseScore,
	parseFraction,
	tuningFromMidi,
} from "./musescore-tables";
import { MuseScoreVoiceReader } from "./musescore-voice-reader";

/** Converts a validated MuseScore 3 or 4 `<museScore>` XML tree into an {@link MDocument}. */
export class MuseScoreReader {
	private readonly spanners = new MuseScoreSpanners();
	private readonly voiceReader: MuseScoreVoiceReader;

	constructor(opts: MuseScoreOptions = {}) {
		this.voiceReader = new MuseScoreVoiceReader(this.spanners, opts);
	}

	read(root: MElement): MDocument {
		if (root.tag !== "museScore") {
			throw new Error(`Expected a <museScore> root element, got <${root.tag}>`);
		}
		const version = root.getAttribute("version") ?? "";
		const major = Number.parseInt(version, 10);
		if (major !== 3 && major !== 4) {
			throw new Error(
				`Unsupported MuseScore version "${version || "(none)"}"; only MuseScore 3 and 4 are supported`,
			);
		}
		const scoreEl = root.child("Score");
		if (!scoreEl) {
			throw new Error("MuseScore document has no <Score> element");
		}
		const partDefs = this.readPartDefinitions(scoreEl);
		if (partDefs.length === 0) {
			throw new Error("MuseScore document has no <Part> elements");
		}
		const staffElements = this.indexScoreStaves(scoreEl);
		const measureCount = this.computeMeasureCount(partDefs, staffElements);
		if (measureCount === 0) {
			throw new Error("MuseScore document has no <Measure> elements");
		}

		const doc = MDocument.empty();
		this.readMetadata(scoreEl, staffElements.get(1) ?? null, doc);
		const measureLengths = this.computeMeasureLengths(
			staffElements.get(1) ?? null,
			measureCount,
		);
		const measureNumbers = this.computeMeasureNumbers(
			staffElements.get(1) ?? null,
			measureCount,
		);
		const repeats = this.collectScoreRepeats(
			staffElements.get(1) ?? null,
			measureCount,
		);

		const parts: Part[] = [];
		for (const partDef of partDefs) {
			parts.push(
				this.buildPart(
					doc,
					partDef,
					staffElements,
					measureCount,
					measureLengths,
					measureNumbers,
					repeats,
				),
			);
		}

		this.spanners.resolve(parts, measureLengths);
		return doc;
	}

	private readPartDefinitions(scoreEl: MElement): PartDefinition[] {
		const partEls = scoreEl.childrenNamed("Part");
		const defs: PartDefinition[] = [];
		let nextGlobalStaffId = 1;
		for (const [partIndex, partEl] of partEls.entries()) {
			const instrumentEl = partEl.child("Instrument");
			const longName = stripMuseScoreMarkup(instrumentEl?.child("longName"));
			const trackName = stripMuseScoreMarkup(partEl.child("trackName"));
			const shortName = stripMuseScoreMarkup(instrumentEl?.child("shortName"));
			const transposeDiatonic = parseIntText(
				instrumentEl?.child("transposeDiatonic")?.text,
				0,
			);
			const transposeChromatic = parseIntText(
				instrumentEl?.child("transposeChromatic")?.text,
				0,
			);
			const stringTunings = this.readStringTunings(instrumentEl);
			const drums = this.readDrumset(instrumentEl);
			const useDrumset =
				instrumentEl?.child("useDrumset")?.text?.trim() === "1" ||
				drums.size > 0;
			const channelEl = instrumentEl?.child("Channel");
			const programAttr = channelEl?.child("program")?.getAttribute("value");
			const midiProgram =
				programAttr !== null && programAttr !== undefined
					? clampMidi(Number.parseInt(programAttr, 10) + 1, 1, 128)
					: null;
			const staffDefs: StaffDefinition[] = [];
			const staffNodes = partEl.childrenNamed("Staff");
			const effectiveStaffNodes =
				staffNodes.length > 0 ? staffNodes : [new MElement("Staff")];
			for (const [localIndex, staffEl] of effectiveStaffNodes.entries()) {
				const rawId = staffEl.getAttribute("id");
				const globalId =
					rawId !== null && /^\d+$/.test(rawId)
						? Number.parseInt(rawId, 10)
						: nextGlobalStaffId;
				nextGlobalStaffId = Math.max(nextGlobalStaffId + 1, globalId + 1);
				const staffTypeEl = staffEl.child("StaffType");
				const rawGroup = staffTypeEl?.getAttribute("group") ?? "pitched";
				const group: StaffDefinition["group"] =
					rawGroup === "tablature"
						? "tablature"
						: rawGroup === "percussion" || useDrumset
							? "percussion"
							: "pitched";
				const linesText = staffTypeEl?.child("lines")?.text;
				const lines =
					linesText !== null && linesText !== undefined
						? parseIntText(linesText, 5)
						: null;
				const defaultClefCode =
					staffEl.child("defaultTransposingClef")?.text ??
					staffEl.child("defaultClef")?.text ??
					staffEl.child("defaultConcertClef")?.text ??
					instrumentEl?.child("clef")?.text ??
					null;
				staffDefs.push({
					globalId,
					partIndex,
					localStaff: localIndex + 1,
					group,
					lines,
					defaultClef: defaultClefCode
						? clefFromMuseScore(defaultClefCode)
						: null,
				});
			}
			const isPercussion =
				useDrumset || staffDefs.some((staff) => staff.group === "percussion");
			defs.push({
				index: partIndex,
				name: longName || trackName || `Part ${partIndex + 1}`,
				abbreviation: shortName || null,
				staves: staffDefs,
				transposeDiatonic,
				transposeChromatic,
				stringTunings,
				isPercussion,
				drums,
				midiProgram,
				midiChannel: isPercussion ? 10 : null,
				declaredDrums: new Set<number>(),
			});
		}
		return defs;
	}

	private readStringTunings(instrumentEl: MElement | null): StaffTuningSpec[] {
		const stringData = instrumentEl?.child("StringData");
		if (!stringData) {
			return [];
		}
		const tunings: StaffTuningSpec[] = [];
		for (const node of stringData.childrenNamed("string")) {
			if (node.getAttribute("open") === "0") {
				continue;
			}
			const midi = parseIntText(node.text, -1);
			if (midi >= 0 && midi <= 127) {
				tunings.push(tuningFromMidi(midi));
			}
		}
		return tunings;
	}

	private readDrumset(
		instrumentEl: MElement | null,
	): ReadonlyMap<number, DrumDefinition> {
		const map = new Map<number, DrumDefinition>();
		if (!instrumentEl) {
			return map;
		}
		for (const drumEl of instrumentEl.childrenNamed("Drum")) {
			const pitch = parseIntText(drumEl.getAttribute("pitch"), -1);
			if (pitch < 0 || pitch > 127) {
				continue;
			}
			const line = parseIntText(drumEl.child("line")?.text, 4);
			const head =
				noteheadFromMuseScore(drumEl.child("head")?.text ?? "normal") ??
				"normal";
			const name =
				stripMuseScoreMarkup(drumEl.child("name")) || `Drum ${pitch}`;
			const stemCode = drumEl.child("stem")?.text?.trim();
			const stem = stemCode === "1" ? "up" : stemCode === "2" ? "down" : null;
			map.set(pitch, { pitch, line, head, name, stem });
		}
		return map;
	}

	private indexScoreStaves(scoreEl: MElement): Map<number, MElement> {
		const map = new Map<number, MElement>();
		let fallbackId = 1;
		for (const staffEl of scoreEl.childrenNamed("Staff")) {
			const rawId = staffEl.getAttribute("id");
			const id =
				rawId !== null && /^\d+$/.test(rawId)
					? Number.parseInt(rawId, 10)
					: fallbackId;
			map.set(id, staffEl);
			fallbackId = Math.max(fallbackId + 1, id + 1);
		}
		return map;
	}

	private computeMeasureCount(
		partDefs: readonly PartDefinition[],
		staffElements: ReadonlyMap<number, MElement>,
	): number {
		let maxMeasures = 0;
		for (const partDef of partDefs) {
			for (const staff of partDef.staves) {
				const count =
					staffElements.get(staff.globalId)?.childrenNamed("Measure").length ??
					0;
				if (count > maxMeasures) {
					maxMeasures = count;
				}
			}
		}
		return maxMeasures;
	}

	private readMetadata(
		scoreEl: MElement,
		firstStaff: MElement | null,
		doc: MDocument,
	): void {
		const meta = new Map<string, string>();
		for (const tag of scoreEl.childrenNamed("metaTag")) {
			const name = tag.getAttribute("name");
			const value = stripMuseScoreMarkup(tag);
			if (name && value) {
				meta.set(name, value);
			}
		}
		const vboxTexts = new Map<string, string>();
		const vbox = firstStaff?.child("VBox");
		if (vbox) {
			for (const textEl of vbox.childrenNamed("Text")) {
				const style = textEl.child("style")?.text?.trim().toLowerCase();
				const value = stripMuseScoreMarkup(textEl.child("text"));
				if (style && value && !vboxTexts.has(style)) {
					vboxTexts.set(style, value);
				}
			}
		}
		const workTitle = meta.get("workTitle") ?? vboxTexts.get("title") ?? null;
		if (workTitle) {
			doc.score.setWorkTitle(workTitle);
		}
		if (meta.get("workNumber")) {
			doc.score.setWorkNumber(meta.get("workNumber")!);
		}
		if (meta.get("movementTitle")) {
			doc.score.setMovementTitle(meta.get("movementTitle")!);
		}
		if (meta.get("movementNumber")) {
			doc.score.setMovementNumber(meta.get("movementNumber")!);
		}
		const composer = meta.get("composer") ?? vboxTexts.get("composer") ?? null;
		if (composer) {
			doc.score.addCreator({ type: "composer", text: composer });
		}
		const lyricist =
			meta.get("lyricist") ??
			vboxTexts.get("poet") ??
			vboxTexts.get("lyricist") ??
			null;
		if (lyricist) {
			doc.score.addCreator({ type: "lyricist", text: lyricist });
		}
		if (meta.get("arranger")) {
			doc.score.addCreator({ type: "arranger", text: meta.get("arranger")! });
		}
		if (meta.get("translator")) {
			doc.score.addCreator({
				type: "translator",
				text: meta.get("translator")!,
			});
		}
		if (meta.get("copyright")) {
			doc.score.addRights({ text: meta.get("copyright")! });
		}
		if (meta.get("source")) {
			doc.score.setSource(meta.get("source")!);
		}
	}

	private computeMeasureLengths(
		firstStaff: MElement | null,
		measureCount: number,
	): Fraction[] {
		const lengths: Fraction[] = [];
		const measures = firstStaff?.childrenNamed("Measure") ?? [];
		let activeTime = fraction(4, 1);
		for (let i = 0; i < measureCount; i++) {
			const measureEl = measures[i];
			const timeSig = measureEl?.child("voice")?.child("TimeSig");
			if (timeSig) {
				const sigN = parseIntText(timeSig.child("sigN")?.text, 4);
				const sigD = parseIntText(timeSig.child("sigD")?.text, 4);
				if (sigN > 0 && sigD > 0) {
					activeTime = fraction(sigN * 4, sigD);
				}
			}
			const lenAttr = measureEl?.getAttribute("len");
			if (lenAttr) {
				lengths.push(mulFraction(parseFraction(lenAttr), fraction(4, 1)));
			} else {
				lengths.push(activeTime);
			}
		}
		return lengths;
	}

	private computeMeasureNumbers(
		firstStaff: MElement | null,
		measureCount: number,
	): Array<{ number: string; implicit: boolean }> {
		const result: Array<{ number: string; implicit: boolean }> = [];
		const measures = firstStaff?.childrenNamed("Measure") ?? [];
		let current = 0;
		for (let i = 0; i < measureCount; i++) {
			const measureEl = measures[i];
			const irregular =
				measureEl?.child("irregular") !== null &&
				measureEl?.child("irregular")?.text?.trim() !== "0";
			if (irregular) {
				result.push({ number: String(current), implicit: true });
			} else {
				current++;
				result.push({ number: String(current), implicit: false });
			}
		}
		return result;
	}

	private collectScoreRepeats(
		firstStaff: MElement | null,
		measureCount: number,
	): PendingRepeat[] {
		const measures = firstStaff?.childrenNamed("Measure") ?? [];
		const result: PendingRepeat[] = [];
		for (let i = 0; i < measureCount; i++) {
			const measureEl = measures[i];
			let startRepeat = measureEl?.child("startRepeat") !== null;
			let endRepeatTimes: number | null = null;
			const endRepeatEl = measureEl?.child("endRepeat");
			if (endRepeatEl !== null && endRepeatEl !== undefined) {
				endRepeatTimes = parseIntText(endRepeatEl.text, 2);
			}
			let leftBarStyle: string | null = null;
			let rightBarStyle: string | null = null;
			if (measureEl) {
				for (const voiceEl of measureEl.childrenNamed("voice")) {
					for (const barLine of voiceEl.childrenNamed("BarLine")) {
						const subtype = barLine.child("subtype")?.text;
						const mapped = subtype ? barlineFromMuseScore(subtype) : null;
						if (!mapped) {
							continue;
						}
						if (mapped.repeat === "forward") {
							startRepeat = true;
						} else if (mapped.repeat === "backward") {
							endRepeatTimes ??= 2;
						} else if (mapped.repeat === "both") {
							startRepeat = true;
							endRepeatTimes ??= 2;
						} else if (mapped.barStyle) {
							const isLeading =
								voiceEl.children.indexOf(barLine) === 0 &&
								mapped.barStyle === "heavy-light";
							if (isLeading) {
								leftBarStyle = mapped.barStyle;
							} else {
								rightBarStyle = mapped.barStyle;
							}
						}
					}
				}
			}
			result.push({
				startRepeat,
				endRepeatTimes,
				leftBarStyle,
				rightBarStyle,
			});
		}
		return result;
	}

	private buildPart(
		doc: MDocument,
		partDef: PartDefinition,
		staffElements: ReadonlyMap<number, MElement>,
		measureCount: number,
		measureLengths: readonly Fraction[],
		measureNumbers: ReadonlyArray<{ number: string; implicit: boolean }>,
		repeats: readonly PendingRepeat[],
	): Part {
		const part = doc.score.addPart({ name: partDef.name });
		if (partDef.abbreviation) {
			part.setAbbreviation(partDef.abbreviation);
		}
		if (!partDef.isPercussion) {
			const instrumentId = `${part.id}-I1`;
			part.addInstrument({ id: instrumentId, name: partDef.name });
			if (partDef.midiProgram !== null) {
				part.setMidiInstrument(instrumentId, {
					channel: Math.min(partDef.index + 1, 16),
					program: partDef.midiProgram,
				});
			}
		}

		const staffMeasureLists = partDef.staves.map(
			(staff) =>
				staffElements.get(staff.globalId)?.childrenNamed("Measure") ?? [],
		);

		for (let i = 0; i < measureCount; i++) {
			const measure = part.addMeasure();
			const numInfo = measureNumbers[i]!;
			measure.setAttribute("number", numInfo.number);
			if (numInfo.implicit) {
				measure.setAttribute("implicit", "yes");
			}
			if (i === 0) {
				this.applyInitialPartAttributes(measure, partDef);
			}
			const repeat = repeats[i]!;
			if (repeat.startRepeat) {
				measure.addBarline({
					location: "left",
					barStyle: "heavy-light",
					repeat: { direction: "forward" },
				});
			} else if (repeat.leftBarStyle) {
				measure.addBarline({
					location: "left",
					barStyle: repeat.leftBarStyle,
				});
			}

			for (const [staffIdx, staffDef] of partDef.staves.entries()) {
				const measureEl = staffMeasureLists[staffIdx]![i] ?? null;
				if (!measureEl) {
					this.voiceReader.addMeasureRest(
						measure,
						String(staffIdx * 4 + 1),
						String(staffDef.localStaff),
						partDef.staves.length,
						measureLengths[i]!,
					);
					continue;
				}
				this.voiceReader.readMeasureStaff(
					measure,
					measureEl,
					part,
					partDef,
					staffDef,
					i,
					measureLengths[i]!,
				);
			}

			if (repeat.endRepeatTimes !== null) {
				const spec: BarlineSpec = {
					location: "right",
					barStyle: "light-heavy",
					repeat: {
						direction: "backward",
						times:
							repeat.endRepeatTimes > 2 ? repeat.endRepeatTimes : undefined,
					},
				};
				measure.addBarline(spec);
			} else if (repeat.rightBarStyle) {
				measure.addBarline({
					location: "right",
					barStyle: repeat.rightBarStyle,
				});
			}
		}

		return part;
	}

	private applyInitialPartAttributes(
		measure: Measure,
		partDef: PartDefinition,
	): void {
		if (partDef.staves.length > 1) {
			measure.setStaveCount(partDef.staves.length);
		}
		for (const staff of partDef.staves) {
			const staffNum =
				partDef.staves.length > 1 ? String(staff.localStaff) : undefined;
			if (staff.group === "tablature") {
				measure.setClef({ sign: "TAB", line: 5, staff: staffNum });
				const details = measure.getOrCreateStaffDetails(staffNum);
				const lineCount =
					staff.lines ??
					(partDef.stringTunings.length > 0 ? partDef.stringTunings.length : 6);
				details.setStaffLines(lineCount);
				if (partDef.stringTunings.length > 0) {
					details.setStaffTunings(partDef.stringTunings);
				}
			} else if (staff.group === "percussion") {
				measure.setClef({ sign: "percussion", line: 2, staff: staffNum });
				if (staff.lines !== null && staff.lines !== 5) {
					measure.getOrCreateStaffDetails(staffNum).setStaffLines(staff.lines);
				}
			} else if (staff.defaultClef) {
				measure.setClef({ ...staff.defaultClef, staff: staffNum });
			} else {
				measure.setClef({ sign: "G", line: 2, staff: staffNum });
			}
		}
		if (partDef.transposeChromatic !== 0 || partDef.transposeDiatonic !== 0) {
			const octaveChange = Math.trunc(partDef.transposeChromatic / 12);
			const chromatic = partDef.transposeChromatic - octaveChange * 12;
			const diatonic = partDef.transposeDiatonic - octaveChange * 7;
			measure.setTranspose({
				diatonic: chromatic !== 0 || diatonic !== 0 ? diatonic : undefined,
				chromatic,
				octaveChange: octaveChange !== 0 ? octaveChange : undefined,
			});
		}
	}
}

interface PendingRepeat {
	startRepeat: boolean;
	endRepeatTimes: number | null;
	rightBarStyle: string | null;
	leftBarStyle: string | null;
}

function clampMidi(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) {
		return min;
	}
	return Math.min(max, Math.max(min, value));
}
