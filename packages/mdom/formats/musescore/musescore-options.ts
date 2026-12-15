import type { Dispatcher } from "core/events";
import type { ArchiveOptions } from "../../archive-reader";

/** Default cap on non-directory entries allowed in a single `.mscz` archive. */
export const DEFAULT_MAX_ARCHIVE_ENTRIES = 256;

/** Default cap on XML element nesting depth allowed while parsing `.mscx` or container XML. */
export const DEFAULT_MAX_XML_DEPTH = 128;

/** Choices for importing MuseScore 3 and 4 `.mscz` and `.mscx` scores. */
export interface MuseScoreOptions extends ArchiveOptions {
	/** Reject unsupported musical features by default, or explicitly omit them. */
	unsupported?: "error" | "omit";
	/** Raises `unsupported` with each feature `unsupported: 'omit'` drops, once per occurrence. */
	events?: Dispatcher<MuseScoreEvents>;
	/**
	 * Maximum number of entries allowed in a `.mscz` zip archive before parsing
	 * throws. Guards against directory-flood archives. Defaults to {@link DEFAULT_MAX_ARCHIVE_ENTRIES}.
	 */
	maxArchiveEntries?: number;
	/**
	 * Maximum XML element nesting depth allowed before parsing throws. Guards
	 * against stack exhaustion on hostile XML. Defaults to {@link DEFAULT_MAX_XML_DEPTH}.
	 */
	maxXmlDepth?: number;
}

/** What a MuseScore import raises on `MuseScoreOptions.events`. */
export interface MuseScoreEvents extends Record<string, unknown> {
	/** A musical feature the import omitted. */
	unsupported: string;
}
