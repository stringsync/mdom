import type { Dispatcher } from "core/events";

/** Default maximum ABC input size accepted by {@link AbcParser} (2 MiB). */
export const DEFAULT_MAX_ABC_INPUT_BYTES = 2 * 1024 * 1024;

/** Choices for importing an ABC notation score with {@link AbcParser}. */
export interface AbcOptions {
	/** Reject unsupported musical features by default, or explicitly omit them. */
	unsupported?: "error" | "omit";
	/** Raises `unsupported` with each musical feature `unsupported: "omit"` drops, once per occurrence. */
	events?: Dispatcher<AbcEvents>;
	/** Zero-based index of the tune to import from a multi-tune `.abc` file; defaults to `0` (first tune). */
	tune?: number;
	/** Select a tune in a multi-tune `.abc` file by its `X:` reference number instead of `tune`. */
	referenceNumber?: string;
	/** Maximum input size in UTF-8 bytes before parsing stops; defaults to {@link DEFAULT_MAX_ABC_INPUT_BYTES}. */
	maxInputBytes?: number;
	/** Maximum characters allowed on any single line; defaults to `16_384`. */
	maxLineLength?: number;
	/** Maximum nesting depth for slurs, chords, tuplets, grace groups, and inline fields; defaults to `16`. */
	maxNestingDepth?: number;
	/** Maximum measures allowed across the imported score; defaults to `10_000`. */
	maxMeasures?: number;
	/** Maximum notes and rests allowed across the imported score; defaults to `200_000`. */
	maxNotes?: number;
	/** Maximum `m:` and `U:` macro definitions allowed per file; defaults to `256`. */
	maxMacroDefinitions?: number;
	/** Maximum total characters produced by macro expansion; defaults to `65_536`. */
	maxMacroExpandedChars?: number;
}

/** What an ABC import raises on `AbcOptions.events`. */
export interface AbcEvents extends Record<string, unknown> {
	/** A musical feature the conversion omitted. */
	unsupported: string;
}

/** Resolved positive integer security bounds enforced during ABC lexing, parsing, and building. */
export interface AbcLimits {
	maxInputBytes: number;
	maxLineLength: number;
	maxNestingDepth: number;
	maxMeasures: number;
	maxNotes: number;
	maxMacroDefinitions: number;
	maxMacroExpandedChars: number;
}

const DEFAULT_MAX_LINE_LENGTH = 16_384;
const DEFAULT_MAX_NESTING_DEPTH = 16;
const DEFAULT_MAX_MEASURES = 10_000;
const DEFAULT_MAX_NOTES = 200_000;
const DEFAULT_MAX_MACRO_DEFINITIONS = 256;
const DEFAULT_MAX_MACRO_EXPANDED_CHARS = 65_536;

/** Resolve and validate security limits from caller options. */
export function resolveAbcLimits(opts: AbcOptions = {}): AbcLimits {
	return {
		maxInputBytes: positiveInt(
			opts.maxInputBytes ?? DEFAULT_MAX_ABC_INPUT_BYTES,
			"maxInputBytes",
		),
		maxLineLength: positiveInt(
			opts.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH,
			"maxLineLength",
		),
		maxNestingDepth: positiveInt(
			opts.maxNestingDepth ?? DEFAULT_MAX_NESTING_DEPTH,
			"maxNestingDepth",
		),
		maxMeasures: positiveInt(
			opts.maxMeasures ?? DEFAULT_MAX_MEASURES,
			"maxMeasures",
		),
		maxNotes: positiveInt(opts.maxNotes ?? DEFAULT_MAX_NOTES, "maxNotes"),
		maxMacroDefinitions: positiveInt(
			opts.maxMacroDefinitions ?? DEFAULT_MAX_MACRO_DEFINITIONS,
			"maxMacroDefinitions",
		),
		maxMacroExpandedChars: positiveInt(
			opts.maxMacroExpandedChars ?? DEFAULT_MAX_MACRO_EXPANDED_CHARS,
			"maxMacroExpandedChars",
		),
	};
}

/** Either throw or emit an `unsupported` event according to `opts.unsupported`. */
export function reportUnsupported(feature: string, opts: AbcOptions): void {
	if (opts.unsupported === "omit") {
		opts.events?.dispatch("unsupported", feature);
		return;
	}
	throw new Error(`Unsupported ABC feature: ${feature}`);
}

function positiveInt(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw new RangeError(`ABC option ${name} must be a positive integer`);
	}
	return value;
}
