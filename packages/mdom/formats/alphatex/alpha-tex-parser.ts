import type { MDocument } from "../../m-document";
import { AlphaTexDocumentBuilder } from "./alpha-tex-document-builder";
import { AlphaTexLexer } from "./alpha-tex-lexer";
import {
	type AlphaTexOptions,
	resolveAlphaTexLimits,
} from "./alpha-tex-options";
import { AlphaTexSyntaxParser } from "./alpha-tex-syntax-parser";

/** Clean-room MIT parser that imports alphaTex (`.atex`) scores into {@link MDocument}. */
export class AlphaTexParser {
	/** Parse an alphaTex UTF-8 string into an {@link MDocument}. Throws on syntax errors, forbidden includes, unsupported features (unless `opts.unsupported === "omit"`), or resource bound violations. */
	parseFromString(source: string, opts: AlphaTexOptions = {}): MDocument {
		const limits = resolveAlphaTexLimits(opts);
		const byteLength = utf8ByteLength(source);
		if (byteLength > limits.maxInputBytes) {
			throw new Error(
				`alphaTex: input size ${byteLength} bytes exceeds maxInputBytes (${limits.maxInputBytes})`,
			);
		}
		const tokens = new AlphaTexLexer(limits).tokenize(source);
		const ast = new AlphaTexSyntaxParser(tokens, limits, opts).parse();
		return new AlphaTexDocumentBuilder().build(ast);
	}

	/** Decode UTF-8 alphaTex bytes and parse into an {@link MDocument}. Enforces `opts.maxInputBytes` before decoding. */
	parseFromBytes(bytes: Uint8Array, opts: AlphaTexOptions = {}): MDocument {
		const limits = resolveAlphaTexLimits(opts);
		if (bytes.byteLength > limits.maxInputBytes) {
			throw new Error(
				`alphaTex: input size ${bytes.byteLength} bytes exceeds maxInputBytes (${limits.maxInputBytes})`,
			);
		}
		const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		const tokens = new AlphaTexLexer(limits).tokenize(source);
		const ast = new AlphaTexSyntaxParser(tokens, limits, opts).parse();
		return new AlphaTexDocumentBuilder().build(ast);
	}

	/** Read an alphaTex {@link Blob} and parse into an {@link MDocument}. Enforces `opts.maxInputBytes` before buffering. */
	async parseFromBlob(
		blob: Blob,
		opts: AlphaTexOptions = {},
	): Promise<MDocument> {
		const limits = resolveAlphaTexLimits(opts);
		if (blob.size > limits.maxInputBytes) {
			throw new Error(
				`alphaTex: input size ${blob.size} bytes exceeds maxInputBytes (${limits.maxInputBytes})`,
			);
		}
		return this.parseFromBytes(new Uint8Array(await blob.arrayBuffer()), opts);
	}
}

function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index++) {
		const code = text.charCodeAt(index);
		if (code < 0x80) {
			bytes += 1;
		} else if (code < 0x800) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				index++;
				continue;
			}
			bytes += 3;
		} else {
			bytes += 3;
		}
	}
	return bytes;
}
