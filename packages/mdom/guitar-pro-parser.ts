import { ArchiveReader } from "./archive-reader";
import { GuitarProBinaryReader } from "./guitar-pro-binary-reader";
import { GuitarProConfiguration } from "./guitar-pro-configuration";
import { GuitarProDocumentReader } from "./guitar-pro-document-reader";
import { GuitarProGpxFileSystem, isGpx } from "./guitar-pro-gpx-file-system";
import type { GuitarProOptions } from "./guitar-pro-options";
import { GuitarProXml } from "./guitar-pro-xml";
import type { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";

/** Imports core notation and tablature from Guitar Pro 7/8 `.gp` archives and Guitar Pro 6 `.gpx` containers, and Guitar Pro 3-5 `.gp3`, `.gp4` and `.gp5` files. */
export class GuitarProParser {
	async parseFromBlob(
		blob: Blob,
		opts: GuitarProOptions = {},
	): Promise<MDocument> {
		return this.parseFromBytes(new Uint8Array(await blob.arrayBuffer()), opts);
	}

	/** Throws for malformed archives, Guitar Pro 2 and older, unsupported musical features, or archives that inflate past `opts.maxUncompressedBytes`. */
	async parseFromBytes(
		bytes: Uint8Array,
		opts: GuitarProOptions = {},
	): Promise<MDocument> {
		if (isGpx(bytes)) {
			return this.readGpif(
				GuitarProGpxFileSystem.load(bytes, opts).text("score.gpif"),
				null,
				opts,
			);
		}
		if (GuitarProBinaryReader.isGuitarPro(bytes)) {
			const score = new GuitarProBinaryReader(opts).read(bytes);
			return this.readGpif(score.gpif, null, {
				...opts,
				tablatureOverride: score.tablature,
			});
		}
		if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
			throw new Error(
				"Expected a Guitar Pro 6 .gpx container, a 7/8 .gp ZIP archive, or a Guitar Pro 3-5 .gp3, .gp4 or .gp5 file",
			);
		}
		const archive = await ArchiveReader.load(bytes, opts);
		const gpif = await archive.text("Content/score.gpif");
		if (gpif === null) {
			throw new Error("Guitar Pro archive has no Content/score.gpif");
		}
		return this.readGpif(
			gpif,
			await archive.bytes("Content/PartConfiguration"),
			opts,
		);
	}

	private readGpif(
		gpif: string | null,
		configuration: Uint8Array | null,
		opts: ReadGpifOptions = {},
	): MDocument {
		if (gpif === null) {
			throw new Error("Guitar Pro 6 container has no score.gpif");
		}
		const root = new MDOMParser().parseFromString(gpif).root;
		const parsed = configuration
			? new GuitarProConfiguration().read(configuration)
			: null;
		return new GuitarProDocumentReader(new GuitarProXml(root), opts).read({
			tablature: opts.tablatureOverride ?? parsed?.tablature ?? [],
			multiTrackMultiBarRest: parsed?.multiTrackMultiBarRest ?? false,
			perTrackMultiBarRest: parsed?.perTrackMultiBarRest ?? [],
		});
	}
}

/** What {@link GuitarProParser} reads a `score.gpif` with: the caller's options and the tablature a binary file already holds. */
interface ReadGpifOptions extends GuitarProOptions {
	tablatureOverride?: boolean[];
}
