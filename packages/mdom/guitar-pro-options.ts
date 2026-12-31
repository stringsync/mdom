import type { Dispatcher } from "core/events";
import type { ArchiveOptions } from "./archive-reader";

/** Choices shared by Guitar Pro import and export. `maxUncompressedBytes` applies to import only, and `encoding` applies to Guitar Pro 3-5 binary import only. */
export interface GuitarProOptions extends ArchiveOptions {
	/** Reject unsupported musical features by default, or explicitly omit them. Layout is always regenerated. */
	unsupported?: "error" | "omit";
	/** Raises `unsupported` with each musical feature `unsupported: 'omit'` drops, once per occurrence, so a caller listening on it can report what a conversion lost. */
	events?: Dispatcher<GuitarProEvents>;
	/** `TextDecoder` encoding label (for example `"windows-1251"` or `"shift_jis"`) for legacy Guitar Pro 3-5 binary strings; when omitted, strings decode as UTF-8 with a `windows-1252` fallback. */
	encoding?: string;
}

/** What a Guitar Pro conversion raises on `GuitarProOptions.events`. */
export interface GuitarProEvents extends Record<string, unknown> {
	/** A musical feature the conversion omitted. */
	unsupported: string;
}
