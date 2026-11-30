import { xml2js } from "xml-js";
import { type ArchiveOptions, ArchiveReader } from "./archive-reader";
import {
	isArchiveMetadataPath,
	MArchive,
	normalizeArchivePath,
} from "./m-archive";
import { MCData } from "./m-cdata";
import { MDocument } from "./m-document";
import { appendChildren, MElement } from "./m-element";
import type { MNode } from "./m-node";
import { MText } from "./m-text";
import { elementFor } from "./registry";
import type { XmlNode } from "./xml";
import { isSafeDoctype } from "./xml-syntax";

/** Parses a MusicXML string into an {@link MDocument} tree of typed nodes. */
export class MDOMParser {
	/**
	 * Parses a MusicXML string into an {@link MDocument}, mapping known tags to
	 * typed nodes and preserving the XML declaration and doctype. Throws if the
	 * input has no root element. Repairs barline endings placed after repeats
	 * by moving them before the repeat, as required by MusicXML.
	 */
	parseFromString(xml: string): MDocument {
		return this.parseXml(xml, null);
	}

	/**
	 * Parses a compressed `.mxl` archive into an {@link MDocument}. Reads
	 * `META-INF/container.xml`, follows its first `<rootfile>` to the MusicXML
	 * entry, parses that, and keeps non-metadata sibling entries on
	 * `doc.archive`. Throws if the container or rootfile is missing, or if the
	 * archive inflates past `opts.maxUncompressedBytes`.
	 */
	async parseFromBlob(
		blob: Blob,
		opts: ArchiveOptions = {},
	): Promise<MDocument> {
		const archive = await ArchiveReader.load(await blob.arrayBuffer(), opts);
		const container = await archive.text("META-INF/container.xml");
		if (container === null) {
			throw new Error("MXL archive has no META-INF/container.xml");
		}
		const fullPath = findRootfilePath(
			xml2js(container, { compact: false }) as unknown as XmlNode,
		);
		if (!fullPath) {
			throw new Error("MXL container.xml has no <rootfile>");
		}
		const score = await archive.text(fullPath);
		if (score === null) {
			throw new Error(`MXL archive is missing its rootfile: ${fullPath}`);
		}
		const normalizedRoot = normalizeArchivePath(fullPath);
		if (!normalizedRoot || isArchiveMetadataPath(normalizedRoot)) {
			throw new Error(`MXL archive has an invalid rootfile path: ${fullPath}`);
		}
		const kept: Array<[string, Uint8Array]> = [];
		for (const entryPath of archive.paths()) {
			const normalized = normalizeArchivePath(entryPath);
			if (
				entryPath === fullPath ||
				!normalized ||
				normalized === normalizedRoot ||
				isArchiveMetadataPath(normalized)
			) {
				continue;
			}
			const bytes = await archive.bytes(entryPath);
			if (bytes !== null) {
				kept.push([normalized, bytes]);
			}
		}
		return this.parseXml(score, new MArchive(kept, normalizedRoot));
	}

	private parseXml(xml: string, archive: MArchive | null): MDocument {
		const tree = xml2js(xml, { compact: false }) as unknown as XmlNode;
		const top = tree.elements ?? [];
		const root = top.find((xmlNode) => xmlNode.type === "element");
		if (!root) {
			throw new Error("MusicXML has no root element");
		}
		const doctype = top
			.find((xmlNode) => xmlNode.type === "doctype")
			?.doctype?.trim();
		return new MDocument(
			build(root),
			tree.declaration?.attributes ?? null,
			// An internal subset is dropped rather than rejected: mdom never
			// applies one, so the document reads the same without it.
			doctype && isSafeDoctype(doctype) ? doctype : null,
			archive,
		);
	}
}

/** Depth-first search for the first `<rootfile>` element's full-path attribute. */
function findRootfilePath(node: XmlNode): string | undefined {
	if (node.name === "rootfile") {
		return node.attributes?.["full-path"];
	}
	for (const child of node.elements ?? []) {
		const found = findRootfilePath(child);
		if (found) {
			return found;
		}
	}
	return undefined;
}

/** Build a typed (or plain) element tree from an xml-js node, recursively. */
function build(node: XmlNode): MElement {
	const el = elementFor(node.name ?? "");

	for (const [key, value] of Object.entries(node.attributes ?? {})) {
		el.setAttribute(key, value);
	}

	// Children are collected and appended at once: one at a time would copy the
	// growing child list per sibling, quadratic for wide parts and GPIF tables.
	const children: MNode[] = [];
	for (const child of node.elements ?? []) {
		if (child.type === "element") {
			const built = build(child);
			// Some exporters put a barline's ending after its repeat. Repair this
			// on import so the tree itself has the order MusicXML requires.
			const repeat =
				el.tag === "barline" && built.tag === "ending"
					? children.findIndex(
							(sibling) =>
								sibling instanceof MElement && sibling.tag === "repeat",
						)
					: -1;
			if (repeat < 0) {
				children.push(built);
			} else {
				children.splice(repeat, 0, built);
			}
		} else if (
			child.type === "text" &&
			typeof child.text === "string" &&
			child.text.trim() !== ""
		) {
			children.push(new MText(child.text));
		} else if (child.type === "cdata" && typeof child.cdata === "string") {
			children.push(new MCData(child.cdata));
		}
		// Whitespace-only text and comments are dropped so serialization stays
		// idempotent; add an MComment node if a real document needs them preserved.
	}
	appendChildren(el, children);

	return el;
}
