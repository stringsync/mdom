import type { MDocument } from "../../m-document";
import { AbcDocumentBuilder } from "./abc-document-builder";
import { AbcLexer } from "./abc-lexer";
import { type AbcOptions, resolveAbcLimits } from "./abc-options";
import { AbcTuneParser } from "./abc-tune-parser";

/** Imports ABC notation (`.abc`, ABC 2.1 / 2.2) scores into an {@link MDocument}. */
export class AbcParser {
	/** Parse an ABC notation string into an {@link MDocument}. */
	parseFromString(input: string, opts: AbcOptions = {}): MDocument {
		const cleaned = input.startsWith("\uFEFF") ? input.slice(1) : input;
		const limits = resolveAbcLimits(opts);
		const lexed = new AbcLexer(limits, opts).lex(cleaned);
		const tune = new AbcTuneParser(limits, opts).parse(lexed);
		return new AbcDocumentBuilder(limits, opts).build(tune);
	}

	/** Decode UTF-8 bytes (enforcing `maxInputBytes` before decoding) and parse into an {@link MDocument}. */
	parseFromBytes(bytes: Uint8Array, opts: AbcOptions = {}): MDocument {
		const limits = resolveAbcLimits(opts);
		if (bytes.byteLength > limits.maxInputBytes) {
			throw new Error(
				`ABC input exceeds maximum allowed size (${bytes.byteLength} > ${limits.maxInputBytes} bytes)`,
			);
		}
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		return this.parseFromString(text, opts);
	}

	/** Read an ABC `Blob` and parse it into an {@link MDocument}. */
	async parseFromBlob(blob: Blob, opts: AbcOptions = {}): Promise<MDocument> {
		const limits = resolveAbcLimits(opts);
		if (blob.size > limits.maxInputBytes) {
			throw new Error(
				`ABC input exceeds maximum allowed size (${blob.size} > ${limits.maxInputBytes} bytes)`,
			);
		}
		return this.parseFromBytes(new Uint8Array(await blob.arrayBuffer()), opts);
	}
}
