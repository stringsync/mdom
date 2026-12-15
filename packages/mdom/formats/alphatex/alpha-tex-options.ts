import type { Dispatcher } from "core/events";

/** Default upper bounds enforced during alphaTex lexing and parsing. */
export const DEFAULT_ALPHA_TEX_LIMITS: Readonly<Required<AlphaTexLimits>> = {
	maxInputBytes: 1_048_576,
	maxLineLength: 16_384,
	maxNestingDepth: 8,
	maxNotes: 50_000,
	maxMeasures: 5_000,
	maxMultiplier: 64,
};

/** Security and resource bounds for alphaTex import. */
export interface AlphaTexLimits {
	/** Maximum accepted UTF-8 input size in bytes. Defaults to 1 MiB. */
	maxInputBytes?: number;
	/** Maximum accepted characters on a single line. Defaults to 16,384. */
	maxLineLength?: number;
	/** Maximum `{ ... }` or `( ... )` nesting depth. Defaults to 8. */
	maxNestingDepth?: number;
	/** Maximum total notes emitted after multiplier expansion. Defaults to 50,000. */
	maxNotes?: number;
	/** Maximum total measures across tracks. Defaults to 5,000. */
	maxMeasures?: number;
	/** Maximum `*N` beat repeat multiplier allowed on a single beat. Defaults to 64. */
	maxMultiplier?: number;
}

/** Choices for importing an alphaTex score into an {@link MDocument}. */
export interface AlphaTexOptions extends AlphaTexLimits {
	/** Reject unsupported alphaTex directives or effects by default, or explicitly omit them. */
	unsupported?: "error" | "omit";
	/** Raises `unsupported` with each feature `unsupported: "omit"` drops, once per occurrence. */
	events?: Dispatcher<AlphaTexEvents>;
}

/** What an alphaTex import raises on `AlphaTexOptions.events`. */
export interface AlphaTexEvents extends Record<string, unknown> {
	/** An alphaTex directive or effect omitted under `unsupported: "omit"`. */
	unsupported: string;
}

/** Resolved limit values with defaults applied and validated as positive integers. */
export interface ResolvedAlphaTexLimits {
	readonly maxInputBytes: number;
	readonly maxLineLength: number;
	readonly maxNestingDepth: number;
	readonly maxNotes: number;
	readonly maxMeasures: number;
	readonly maxMultiplier: number;
}

/** Validate and resolve optional limits against {@link DEFAULT_ALPHA_TEX_LIMITS}. */
export function resolveAlphaTexLimits(
	opts: AlphaTexLimits = {},
): ResolvedAlphaTexLimits {
	return {
		maxInputBytes: positiveLimit(
			"maxInputBytes",
			opts.maxInputBytes ?? DEFAULT_ALPHA_TEX_LIMITS.maxInputBytes,
		),
		maxLineLength: positiveLimit(
			"maxLineLength",
			opts.maxLineLength ?? DEFAULT_ALPHA_TEX_LIMITS.maxLineLength,
		),
		maxNestingDepth: positiveLimit(
			"maxNestingDepth",
			opts.maxNestingDepth ?? DEFAULT_ALPHA_TEX_LIMITS.maxNestingDepth,
		),
		maxNotes: positiveLimit(
			"maxNotes",
			opts.maxNotes ?? DEFAULT_ALPHA_TEX_LIMITS.maxNotes,
		),
		maxMeasures: positiveLimit(
			"maxMeasures",
			opts.maxMeasures ?? DEFAULT_ALPHA_TEX_LIMITS.maxMeasures,
		),
		maxMultiplier: positiveLimit(
			"maxMultiplier",
			opts.maxMultiplier ?? DEFAULT_ALPHA_TEX_LIMITS.maxMultiplier,
		),
	};
}

function positiveLimit(name: string, value: number): number {
	if (!Number.isInteger(value) || value < 1) {
		throw new RangeError(
			`alphaTex: ${name} must be a positive integer, got ${value}`,
		);
	}
	return value;
}
