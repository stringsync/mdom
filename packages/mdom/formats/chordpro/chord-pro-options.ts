import type { Dispatcher } from "core/events";

/** Default upper bound on ChordPro input size in bytes (1 MiB). */
export const DEFAULT_MAX_CHORDPRO_BYTES = 1024 * 1024;

/** Default upper bound on a single ChordPro line length in UTF-16 code units. */
export const DEFAULT_MAX_CHORDPRO_LINE_LENGTH = 4096;

/** Default upper bound on emitted measures per ChordPro document. */
export const DEFAULT_MAX_CHORDPRO_MEASURES = 4096;

/** Default upper bound on emitted harmonies (chord symbols) per ChordPro document. */
export const DEFAULT_MAX_CHORDPRO_HARMONIES = 16384;

/** Choices for importing a ChordPro score into an {@link MDocument}. */
export interface ChordProOptions {
	/** Reject unsupported ChordPro features by default, or explicitly omit them. Layout directives are ignored. */
	unsupported?: "error" | "omit";
	/** Raises `unsupported` with each feature `unsupported: 'omit'` drops, once per occurrence. */
	events?: Dispatcher<ChordProEvents>;
	/** Maximum input size in bytes; defaults to {@link DEFAULT_MAX_CHORDPRO_BYTES}. */
	maxBytes?: number;
	/** Maximum length of any input line in characters; defaults to {@link DEFAULT_MAX_CHORDPRO_LINE_LENGTH}. */
	maxLineLength?: number;
	/** Maximum measures emitted during import; defaults to {@link DEFAULT_MAX_CHORDPRO_MEASURES}. */
	maxMeasures?: number;
	/** Maximum harmony symbols emitted during import; defaults to {@link DEFAULT_MAX_CHORDPRO_HARMONIES}. */
	maxHarmonies?: number;
}

/** What a ChordPro import raises on `ChordProOptions.events`. */
export interface ChordProEvents extends Record<string, unknown> {
	/** A ChordPro feature the import omitted. */
	unsupported: string;
}

/** Validated resource caps enforced during a ChordPro import. */
export interface ChordProLimits {
	readonly maxBytes: number;
	readonly maxLineLength: number;
	readonly maxMeasures: number;
	readonly maxHarmonies: number;
}

/** Resolves and validates security bounds from caller options. */
export function resolveChordProLimits(
	opts: ChordProOptions = {},
): ChordProLimits {
	return {
		maxBytes: positiveInt(
			opts.maxBytes ?? DEFAULT_MAX_CHORDPRO_BYTES,
			"maxBytes",
		),
		maxLineLength: positiveInt(
			opts.maxLineLength ?? DEFAULT_MAX_CHORDPRO_LINE_LENGTH,
			"maxLineLength",
		),
		maxMeasures: positiveInt(
			opts.maxMeasures ?? DEFAULT_MAX_CHORDPRO_MEASURES,
			"maxMeasures",
		),
		maxHarmonies: positiveInt(
			opts.maxHarmonies ?? DEFAULT_MAX_CHORDPRO_HARMONIES,
			"maxHarmonies",
		),
	};
}

function positiveInt(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 1) {
		throw new RangeError(
			`ChordPro ${name} must be a positive integer, got ${value}`,
		);
	}
	return value;
}
