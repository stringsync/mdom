import type { MDocument } from "../../m-document";
import { ChordProDocumentBuilder } from "./chord-pro-document-builder";
import {
	type ChordProOptions,
	resolveChordProLimits,
} from "./chord-pro-options";
import { scanChordProLines } from "./chord-pro-scanner";

/** Imports ChordPro (`.cho`, `.chopro`, `.crd`) chord charts and lead sheets into an {@link MDocument}. */
export class ChordProParser {
	/**
	 * Parses a ChordPro string into a score-partwise {@link MDocument}.
	 * Throws for malformed syntax, unsupported features (unless `opts.unsupported` is `'omit'`),
	 * forbidden `{include}`/`{image}` directives, or inputs exceeding configured security bounds.
	 */
	parseFromString(source: string, opts: ChordProOptions = {}): MDocument {
		const limits = resolveChordProLimits(opts);
		const lines = scanChordProLines(source, limits);
		return new ChordProDocumentBuilder(limits, opts).build(lines);
	}

	/**
	 * Decodes UTF-8 ChordPro bytes and parses them into an {@link MDocument}.
	 * Enforces `opts.maxBytes` before decoding.
	 */
	parseFromBytes(bytes: Uint8Array, opts: ChordProOptions = {}): MDocument {
		const limits = resolveChordProLimits(opts);
		if (bytes.byteLength > limits.maxBytes) {
			throw new Error(
				`ChordPro input exceeds maximum size of ${limits.maxBytes} bytes (got ${bytes.byteLength})`,
			);
		}
		const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		const lines = scanChordProLines(source, limits);
		return new ChordProDocumentBuilder(limits, opts).build(lines);
	}

	/**
	 * Reads a ChordPro {@link Blob} and parses it into an {@link MDocument}.
	 * Enforces `opts.maxBytes` before reading the payload into memory.
	 */
	async parseFromBlob(
		blob: Blob,
		opts: ChordProOptions = {},
	): Promise<MDocument> {
		const limits = resolveChordProLimits(opts);
		if (blob.size > limits.maxBytes) {
			throw new Error(
				`ChordPro input exceeds maximum size of ${limits.maxBytes} bytes (got ${blob.size})`,
			);
		}
		return this.parseFromBytes(new Uint8Array(await blob.arrayBuffer()), opts);
	}
}
