import JSZip from "jszip";
import {
	DEFAULT_MXL_ROOTFILE_PATH,
	isArchiveMetadataPath,
	normalizeArchivePath,
} from "./m-archive";
import type { MDocument } from "./m-document";
import { MusicXMLSerializer } from "./music-xml-serializer";
import { escapeXmlAttribute } from "./xml-syntax";

/** Serializes an {@link MDocument} into a compressed `.mxl` archive. */
export class MXLSerializer {
	private readonly xml = new MusicXMLSerializer();

	async serializeToBlob(doc: MDocument): Promise<Blob> {
		const rootfilePath = doc.archive?.rootfilePath ?? DEFAULT_MXL_ROOTFILE_PATH;
		const zip = new JSZip();
		// mimetype must be first and uncompressed per the MXL spec.
		zip.file("mimetype", "application/vnd.recordare.musicxml", {
			compression: "STORE",
		});
		zip.file("META-INF/container.xml", containerXml(rootfilePath));
		zip.file(rootfilePath, this.xml.serializeToString(doc));
		if (doc.archive) {
			for (const entry of doc.archive.entries()) {
				const normalized = normalizeArchivePath(entry.path);
				if (
					!normalized ||
					normalized === rootfilePath ||
					isArchiveMetadataPath(normalized)
				) {
					continue;
				}
				zip.file(normalized, entry.bytes);
			}
		}
		return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
	}
}

function containerXml(rootfilePath: string): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<container>
  <rootfiles>
    <rootfile full-path="${escapeXmlAttribute(rootfilePath)}" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>
`;
}
