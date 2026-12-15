import type { MDocument } from "../../m-document";
import { loadMscxFromBytes, parseSafeMuseScoreXml } from "./musescore-archive";
import type { MuseScoreOptions } from "./musescore-options";
import { MuseScoreReader } from "./musescore-reader";

/**
 * Clean-room importer for MuseScore 3 and 4 compressed (`.mscz`) archives and
 * plain XML (`.mscx`) score files, producing MusicXML-backed {@link MDocument} trees.
 */
export class MuseScoreParser {
	/** Parses a plain MuseScore 3 or 4 `.mscx` XML string into an {@link MDocument}. */
	parseFromString(xml: string, opts: MuseScoreOptions = {}): MDocument {
		const root = parseSafeMuseScoreXml(xml, opts);
		return new MuseScoreReader(opts).read(root);
	}

	/**
	 * Parses a compressed `.mscz` archive or plain UTF-8 `.mscx` bytes into an
	 * {@link MDocument}. Enforces streaming uncompressed size, archive entry-count,
	 * rootfile path-traversal, XML nesting-depth, and dropped-attachment guards.
	 */
	async parseFromBytes(
		bytes: Uint8Array,
		opts: MuseScoreOptions = {},
	): Promise<MDocument> {
		const xml = await loadMscxFromBytes(bytes, opts);
		return this.parseFromString(xml, opts);
	}

	/** Parses a compressed `.mscz` or plain `.mscx` {@link Blob} into an {@link MDocument}. */
	async parseFromBlob(
		blob: Blob,
		opts: MuseScoreOptions = {},
	): Promise<MDocument> {
		return this.parseFromBytes(new Uint8Array(await blob.arrayBuffer()), opts);
	}
}
