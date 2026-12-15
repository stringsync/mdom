import type { FrameSpec } from "../../frame";
import type { HarmonySpec } from "../../harmony";
import type { Syllabic } from "../../lyric";
import { MDocument } from "../../m-document";
import type { Measure } from "../../measure";
import {
	parseChordSymbol,
	parseKeySignature,
	parseTempoDirective,
	parseTimeSignature,
} from "./chord-pro-chord";
import { parseDefineDirective } from "./chord-pro-define";
import { ChordProMeasureWriter } from "./chord-pro-measure-writer";
import type { ChordProLimits, ChordProOptions } from "./chord-pro-options";
import {
	type ChordProBarredBar,
	type ChordProDirective,
	type ChordProGridBar,
	type ChordProInlineSegment,
	type ChordProSourceLine,
	parseDirectiveLine,
	scanBarredLine,
	scanGridLine,
	scanInlineSegments,
} from "./chord-pro-scanner";

/**
 * Walks scanned ChordPro lines and builds an {@link MDocument} using only
 * `MDocument` public CRUD APIs while enforcing security caps.
 */
export class ChordProDocumentBuilder {
	private readonly doc = MDocument.empty();
	private readonly writer: ChordProMeasureWriter;
	private readonly frames = new Map<string, FrameSpec>();
	private inGrid = false;
	private skipUntilEnd: readonly string[] | null = null;

	constructor(
		limits: ChordProLimits,
		private readonly opts: ChordProOptions,
	) {
		const part = this.doc.score.addPart({ name: "Lead Sheet" });
		this.writer = new ChordProMeasureWriter(part, limits);
	}

	build(lines: readonly ChordProSourceLine[]): MDocument {
		for (const line of lines) {
			this.processLine(line);
		}
		this.writer.finalize();
		return this.doc;
	}

	private processLine(line: ChordProSourceLine): void {
		const raw = line.text;
		if (raw.length > 0 && raw.charCodeAt(0) === 0x23) {
			return;
		}
		if (raw.trim().length === 0) {
			return;
		}
		const directive = parseDirectiveLine(raw, line.lineNumber);
		if (this.skipUntilEnd !== null) {
			if (directive !== null && this.skipUntilEnd.includes(directive.name)) {
				this.skipUntilEnd = null;
			}
			return;
		}
		if (directive !== null) {
			this.handleDirective(directive);
			return;
		}
		if (this.inGrid) {
			this.handleGridLine(raw, line.lineNumber);
			return;
		}
		const barred = scanBarredLine(raw, line.lineNumber);
		if (barred !== null) {
			for (const bar of barred) {
				this.emitBarredBar(bar);
			}
			return;
		}
		this.emitInlineLine(scanInlineSegments(raw, line.lineNumber));
	}

	private handleDirective(directive: ChordProDirective): void {
		const { name, rawName, value, lineNumber } = directive;
		if (name === "include" || name === "image") {
			// Security guard: never read files or fetch URLs referenced by directives.
			this.reportUnsupported(`filesystem/URL directive {${rawName}}`);
			return;
		}
		const skippedClosers = SKIPPED_ENVIRONMENTS.get(name);
		if (skippedClosers !== undefined) {
			this.reportUnsupported(`environment {${rawName}}`);
			this.skipUntilEnd = skippedClosers;
			return;
		}
		if (LAYOUT_DIRECTIVES.has(name)) {
			return;
		}
		if (name === "new_song" || name === "ns") {
			if (this.writer.measureCount > 0) {
				this.reportUnsupported(`multiple songs ({${rawName}})`);
			}
			return;
		}
		if (name === "start_of_grid" || name === "sog") {
			this.inGrid = true;
			const label = extractGridLabel(value);
			if (label !== null) {
				this.writer.queueMarker({ kind: "rehearsal", text: label });
			}
			return;
		}
		if (name === "end_of_grid" || name === "eog") {
			this.inGrid = false;
			return;
		}
		const defaultSectionLabel = SECTION_STARTS.get(name);
		if (defaultSectionLabel !== undefined) {
			const label = extractSectionLabel(value, defaultSectionLabel);
			if (label !== null) {
				this.writer.queueMarker({ kind: "rehearsal", text: label });
			}
			return;
		}
		if (SECTION_ENDS.has(name)) {
			return;
		}
		if (name === "chorus") {
			const label = extractSectionLabel(value, "Chorus");
			if (label !== null) {
				this.writer.queueMarker({ kind: "rehearsal", text: label });
			}
			return;
		}
		if (name === "comment" || name === "c") {
			if (value.length > 0) {
				this.writer.queueMarker({ kind: "words", text: value });
			}
			return;
		}
		if (name === "comment_italic" || name === "ci") {
			if (value.length > 0) {
				this.writer.queueMarker({ kind: "words", text: value, italic: true });
			}
			return;
		}
		if (name === "comment_box" || name === "cb") {
			if (value.length > 0) {
				this.writer.queueMarker({ kind: "rehearsal", text: value });
			}
			return;
		}
		if (name === "define" || name === "chord") {
			this.handleDefineDirective(name, value, lineNumber);
			return;
		}
		if (name === "meta") {
			this.handleMetaDirective(value, lineNumber);
			return;
		}
		if (this.applyMetadata(name, value, lineNumber)) {
			return;
		}
		this.reportUnsupported(`directive {${rawName}}`);
	}

	private handleMetaDirective(value: string, lineNumber: number): void {
		let split = 0;
		while (
			split < value.length &&
			value.charCodeAt(split) !== 0x20 &&
			value.charCodeAt(split) !== 0x09 &&
			value.charCodeAt(split) !== 0x3a
		) {
			split += 1;
		}
		const key = value.slice(0, split).trim().toLowerCase();
		let restStart = split;
		while (
			restStart < value.length &&
			(value.charCodeAt(restStart) === 0x20 ||
				value.charCodeAt(restStart) === 0x09 ||
				value.charCodeAt(restStart) === 0x3a)
		) {
			restStart += 1;
		}
		const metaValue = value.slice(restStart).trim();
		if (key.length === 0 || metaValue.length === 0) {
			throw new Error(
				`Malformed ChordPro {meta} directive on line ${lineNumber}`,
			);
		}
		if (!this.applyMetadata(key, metaValue, lineNumber)) {
			this.doc.score.addMiscellaneousField(key, metaValue);
		}
	}

	private applyMetadata(
		name: string,
		value: string,
		lineNumber: number,
	): boolean {
		switch (name) {
			case "title":
			case "t":
				if (value.length > 0) {
					this.doc.score.setMovementTitle(value);
				}
				return true;
			case "subtitle":
			case "st":
				if (value.length > 0) {
					this.doc.score.addCredit({
						page: 1,
						types: ["subtitle"],
						words: [{ text: value }],
					});
				}
				return true;
			case "composer":
			case "artist":
			case "lyricist":
			case "arranger":
				if (value.length > 0) {
					this.doc.score.addCreator({ type: name, text: value });
				}
				return true;
			case "copyright":
				if (value.length > 0) {
					this.doc.score.addRights({ text: value });
				}
				return true;
			case "album":
			case "year":
				if (value.length > 0) {
					this.doc.score.addMiscellaneousField(name, value);
				}
				return true;
			case "key": {
				const parsed = parseKeySignature(value);
				if (parsed === null) {
					throw new Error(
						`Invalid ChordPro {key} value "${value}" on line ${lineNumber}`,
					);
				}
				this.writer.pendingKey = parsed;
				return true;
			}
			case "time": {
				const parsed = parseTimeSignature(value);
				if (parsed === null) {
					throw new Error(
						`Invalid ChordPro {time} value "${value}" on line ${lineNumber}`,
					);
				}
				this.writer.currentTime = parsed;
				this.writer.pendingTime = parsed;
				return true;
			}
			case "tempo": {
				const parsed = parseTempoDirective(value);
				if (parsed === null) {
					throw new Error(
						`Invalid ChordPro {tempo} value "${value}" on line ${lineNumber}`,
					);
				}
				this.writer.pendingTempo = parsed;
				return true;
			}
			case "capo": {
				const fret = parseCapoFret(value);
				if (fret === null) {
					throw new Error(
						`Invalid ChordPro {capo} value "${value}" on line ${lineNumber}`,
					);
				}
				this.writer.pendingCapo = fret;
				return true;
			}
			default:
				return false;
		}
	}

	private handleDefineDirective(
		directiveName: string,
		value: string,
		lineNumber: number,
	): void {
		const parsed = parseDefineDirective(value, this.frames);
		if (parsed === null) {
			throw new Error(
				`Invalid ChordPro {${directiveName}} directive on line ${lineNumber}`,
			);
		}
		if (parsed.kind === "unsupported") {
			this.reportUnsupported(parsed.feature);
			return;
		}
		this.frames.set(parsed.name, parsed.frame);
		if (directiveName === "chord") {
			const spec = this.resolveChord(parsed.name);
			if (spec !== null) {
				const measure = this.writer.openMeasure("slash");
				this.writer.addHarmony(measure, spec);
				this.writer.fillBeatSlashes(measure);
			}
		}
	}

	private handleGridLine(raw: string, lineNumber: number): void {
		const gridLine = scanGridLine(raw);
		if (gridLine === null) {
			return;
		}
		if (gridLine.leadingLabel !== null) {
			this.writer.queueMarker({ kind: "words", text: gridLine.leadingLabel });
		}
		let lastMeasure: Measure | null = null;
		for (const bar of gridLine.bars) {
			lastMeasure = this.emitGridBar(bar, lineNumber);
		}
		if (gridLine.trailingLabel !== null) {
			if (lastMeasure !== null) {
				lastMeasure.addDirection({
					words: gridLine.trailingLabel,
					placement: "above",
				});
			} else {
				this.writer.queueMarker({
					kind: "words",
					text: gridLine.trailingLabel,
				});
			}
		}
	}

	private emitGridBar(bar: ChordProGridBar, lineNumber: number): Measure {
		if (bar.cells.length > MAX_GRID_CELLS_PER_BAR) {
			throw new Error(
				`ChordPro grid bar exceeds ${MAX_GRID_CELLS_PER_BAR} cells on line ${lineNumber}`,
			);
		}
		const isRepeatBar = bar.cells.length === 1 && bar.cells[0] === "%";
		const measure = this.writer.openMeasure(isRepeatBar ? "repeat" : "slash");
		this.writer.applyOpenBarline(measure, bar.openBarline);

		if (isRepeatBar) {
			this.writer.fillBeatSlashes(measure);
		} else {
			const slots = bar.cells.length;
			const beats = this.writer.currentTime.beats;
			const alignedToBeats =
				slots === 1 ||
				slots === beats ||
				(beats % slots === 0 && slots <= beats);
			if (alignedToBeats) {
				const stride = Math.max(1, Math.floor(beats / slots));
				const chordsByBeat = new Map<number, HarmonySpec>();
				for (let index = 0; index < slots; index++) {
					const cell = bar.cells[index]!;
					if (cell === "." || cell === "/" || cell === "%") {
						continue;
					}
					const spec = this.resolveChord(cell);
					if (spec !== null) {
						chordsByBeat.set(index * stride, spec);
					}
				}
				this.writer.fillBeatSlashes(measure, chordsByBeat);
			} else {
				measure.setDivisions(this.writer.divisionsForSlots(slots));
				this.writer.fillBeatSlashes(measure);
				const barBeats = this.writer.barBeats();
				for (let index = 0; index < slots; index++) {
					const cell = bar.cells[index]!;
					if (cell === "." || cell === "/" || cell === "%") {
						continue;
					}
					const spec = this.resolveChord(cell);
					if (spec !== null) {
						this.writer.addHarmony(measure, {
							...spec,
							onset: (index * barBeats) / slots,
						});
					}
				}
			}
		}

		this.writer.applyCloseBarline(measure, bar.closeBarline);
		return measure;
	}

	private emitBarredBar(bar: ChordProBarredBar): void {
		const measure = this.writer.openMeasure("slash");
		this.writer.applyOpenBarline(measure, bar.openBarline);
		const entries: ResolvedSegment[] = [];
		for (const segment of bar.segments) {
			const parsed = this.resolveInlineSegment(segment);
			if (parsed !== null) {
				entries.push(parsed);
			}
		}
		if (entries.length === 0) {
			this.writer.fillBeatSlashes(measure);
		} else {
			const count = entries.length;
			const beats = this.writer.currentTime.beats;
			const alignedToBeats =
				count === 1 ||
				count === beats ||
				(beats % count === 0 && count <= beats);
			if (alignedToBeats) {
				const stride = Math.max(1, Math.floor(beats / count));
				const chordsByBeat = new Map<number, HarmonySpec>();
				const annotationsByBeat = new Map<number, string>();
				const lyricsByBeat = new Map<
					number,
					{ readonly text: string; readonly syllabic: Syllabic }
				>();
				for (let index = 0; index < count; index++) {
					const entry = entries[index]!;
					const beatIndex = index * stride;
					if (entry.harmony !== null) {
						chordsByBeat.set(beatIndex, entry.harmony);
					}
					if (entry.annotation !== null) {
						annotationsByBeat.set(beatIndex, entry.annotation);
					}
					if (entry.lyric.length > 0) {
						lyricsByBeat.set(beatIndex, {
							text: entry.lyric,
							syllabic: entry.syllabic,
						});
					}
				}
				this.writer.fillBeatSlashes(
					measure,
					chordsByBeat,
					lyricsByBeat,
					annotationsByBeat,
				);
			} else {
				measure.setDivisions(this.writer.divisionsForSlots(count));
				const notes = this.writer.fillBeatSlashes(measure);
				const barBeats = this.writer.barBeats();
				for (let index = 0; index < count; index++) {
					const entry = entries[index]!;
					const onset = (index * barBeats) / count;
					if (entry.annotation !== null) {
						measure.addDirection({
							words: entry.annotation,
							placement: "above",
							onset,
						});
					}
					if (entry.harmony !== null) {
						this.writer.addHarmony(measure, { ...entry.harmony, onset });
					}
					if (entry.lyric.length > 0) {
						const noteIndex = Math.min(
							notes.length - 1,
							Math.floor((index * notes.length) / count),
						);
						this.writer.attachLyric(
							notes[noteIndex]!,
							entry.lyric,
							entry.syllabic,
						);
					}
				}
			}
		}
		this.writer.applyCloseBarline(measure, bar.closeBarline);
	}

	private emitInlineLine(segments: readonly ChordProInlineSegment[]): void {
		for (const segment of segments) {
			const entry = this.resolveInlineSegment(segment);
			if (entry === null) {
				continue;
			}
			// Annotations with no trailing lyric decorate the upcoming bar rather than creating an empty bar.
			if (
				entry.annotation !== null &&
				entry.harmony === null &&
				entry.lyric.length === 0
			) {
				this.writer.queueMarker({ kind: "words", text: entry.annotation });
				continue;
			}
			const measure = this.writer.openMeasure("slash");
			const chordsByBeat = new Map<number, HarmonySpec>();
			const annotationsByBeat = new Map<number, string>();
			const lyricsByBeat = new Map<
				number,
				{ readonly text: string; readonly syllabic: Syllabic }
			>();
			if (entry.harmony !== null) {
				chordsByBeat.set(0, entry.harmony);
			}
			if (entry.annotation !== null) {
				annotationsByBeat.set(0, entry.annotation);
			}
			if (entry.lyric.length > 0) {
				lyricsByBeat.set(0, { text: entry.lyric, syllabic: entry.syllabic });
			}
			this.writer.fillBeatSlashes(
				measure,
				chordsByBeat,
				lyricsByBeat,
				annotationsByBeat,
			);
		}
	}

	private resolveInlineSegment(
		segment: ChordProInlineSegment,
	): ResolvedSegment | null {
		const lyric = segment.lyric.trim();
		let harmony: HarmonySpec | null = null;
		let annotation: string | null = null;
		if (segment.bracket !== null) {
			if (segment.isAnnotation) {
				annotation = segment.bracket;
			} else {
				harmony = this.resolveChord(segment.bracket);
			}
		}
		if (harmony === null && annotation === null && lyric.length === 0) {
			return null;
		}
		return { harmony, annotation, lyric, syllabic: resolveSyllabic(segment) };
	}

	private resolveChord(rawName: string): HarmonySpec | null {
		const parsed = parseChordSymbol(rawName);
		if (parsed === null) {
			this.reportUnsupported(`chord symbol "${rawName}"`);
			return null;
		}
		const frame = this.frames.get(rawName.trim());
		if (frame !== undefined) {
			return {
				...parsed,
				frame: {
					...frame,
					notes: frame.notes.map((note) => ({ ...note })),
				},
			};
		}
		return parsed;
	}

	private reportUnsupported(feature: string): void {
		if (this.opts.unsupported !== "omit") {
			throw new Error(
				`ChordPro import does not support ${feature}. Use { unsupported: 'omit' } to omit it.`,
			);
		}
		this.opts.events?.dispatch("unsupported", feature);
	}
}

interface ResolvedSegment {
	readonly harmony: HarmonySpec | null;
	readonly annotation: string | null;
	readonly lyric: string;
	readonly syllabic: Syllabic;
}

const MAX_GRID_CELLS_PER_BAR = 64;
const MAX_CAPO_FRET = 24;

/** Print/layout-only ChordPro directives ignored because layout is regenerated. */
const LAYOUT_DIRECTIVES = new Set([
	"new_page",
	"np",
	"new_physical_page",
	"npp",
	"column_break",
	"colb",
	"columns",
	"col",
	"pagetype",
	"titles",
	"textfont",
	"textsize",
	"textcolour",
	"textcolor",
	"chordfont",
	"chordsize",
	"chordcolour",
	"chordcolor",
	"tabfont",
	"tabsize",
	"tabcolour",
	"tabcolor",
	"grid",
	"g",
	"no_grid",
	"ng",
	"diagrams",
	"highlight",
]);

const SKIPPED_ENVIRONMENTS = new Map<string, readonly string[]>([
	["start_of_tab", ["end_of_tab", "eot"]],
	["sot", ["end_of_tab", "eot"]],
	["start_of_abc", ["end_of_abc"]],
	["start_of_ly", ["end_of_ly"]],
	["start_of_svg", ["end_of_svg"]],
	["start_of_textblock", ["end_of_textblock"]],
]);

const SECTION_STARTS = new Map<string, string>([
	["start_of_verse", "Verse"],
	["sov", "Verse"],
	["start_of_chorus", "Chorus"],
	["soc", "Chorus"],
	["start_of_bridge", "Bridge"],
	["sob", "Bridge"],
	["start_of_part", "Part"],
	["sop", "Part"],
]);

const SECTION_ENDS = new Set([
	"end_of_verse",
	"eov",
	"end_of_chorus",
	"eoc",
	"end_of_bridge",
	"eob",
	"end_of_part",
	"eop",
]);

function resolveSyllabic(segment: ChordProInlineSegment): Syllabic {
	if (segment.joinsPreviousWord && segment.joinsNextWord) {
		return "middle";
	}
	if (segment.joinsPreviousWord) {
		return "end";
	}
	if (segment.joinsNextWord) {
		return "begin";
	}
	return "single";
}

function extractSectionLabel(value: string, fallback: string): string | null {
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return fallback;
	}
	return extractLabelAttribute(trimmed) ?? trimmed;
}

function extractGridLabel(value: string): string | null {
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return null;
	}
	const labeled = extractLabelAttribute(trimmed);
	if (labeled !== null) {
		return labeled;
	}
	// Grid dimension specs like "4x4" or "1+4x4+1" are shape hints, not rehearsal labels.
	if (isGridShapeToken(trimmed)) {
		return null;
	}
	return trimmed;
}

function extractLabelAttribute(text: string): string | null {
	const lower = text.toLowerCase();
	const pos = lower.indexOf("label=");
	if (pos === -1) {
		return null;
	}
	const after = text.slice(pos + 6).trim();
	if (after.length === 0) {
		return null;
	}
	const quote = after[0]!;
	if (quote === '"' || quote === "'") {
		const close = after.indexOf(quote, 1);
		return close === -1 ? after.slice(1) : after.slice(1, close);
	}
	let end = 0;
	while (
		end < after.length &&
		after.charCodeAt(end) !== 0x20 &&
		after.charCodeAt(end) !== 0x09
	) {
		end += 1;
	}
	return after.slice(0, end);
}

function isGridShapeToken(text: string): boolean {
	for (let index = 0; index < text.length; index++) {
		const ch = text[index]!;
		const valid =
			(ch >= "0" && ch <= "9") ||
			ch === "x" ||
			ch === "X" ||
			ch === "+" ||
			ch === " ";
		if (!valid) {
			return false;
		}
	}
	return true;
}

function parseCapoFret(value: string): number | null {
	const trimmed = value.trim();
	if (trimmed.length === 0 || trimmed.length > 3) {
		return null;
	}
	for (let index = 0; index < trimmed.length; index++) {
		const code = trimmed.charCodeAt(index);
		if (code < 0x30 || code > 0x39) {
			return null;
		}
	}
	const fret = Number(trimmed);
	return fret >= 0 && fret <= MAX_CAPO_FRET ? fret : null;
}
