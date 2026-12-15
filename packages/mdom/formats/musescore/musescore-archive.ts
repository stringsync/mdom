import {
	ArchiveReader,
	DEFAULT_MAX_UNCOMPRESSED_BYTES,
} from "../../archive-reader";
import { MDOMParser } from "../../m-dom-parser";
import { MElement } from "../../m-element";
import { MText } from "../../m-text";
import {
	DEFAULT_MAX_ARCHIVE_ENTRIES,
	DEFAULT_MAX_XML_DEPTH,
	type MuseScoreOptions,
} from "./musescore-options";

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const WINDOWS_DRIVE = /^[A-Za-z]:/;
const STRIPPED_CONTAINER_TAGS = new Set(["script", "style", "sym"]);

/**
 * Loads `.mscx` XML text from raw MuseScore bytes (either a compressed `.mscz`
 * zip archive or plain UTF-8 `.mscx` XML), enforcing archive size, entry-count,
 * path-traversal, and dropped-attachment security guards.
 */
export async function loadMscxFromBytes(
	bytes: Uint8Array,
	opts: MuseScoreOptions = {},
): Promise<string> {
	const maxBytes = resolvePositiveLimit(
		opts.maxUncompressedBytes,
		DEFAULT_MAX_UNCOMPRESSED_BYTES,
		"maxUncompressedBytes",
	);
	if (isZipArchive(bytes)) {
		return loadMscxFromArchive(bytes, maxBytes, opts);
	}
	if (bytes.byteLength > maxBytes) {
		throw new Error(
			`mdom: MuseScore XML exceeds maxUncompressedBytes (${bytes.byteLength} > ${maxBytes})`,
		);
	}
	let xml: string;
	try {
		xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		throw new Error(
			"Expected a MuseScore .mscz ZIP archive or UTF-8 .mscx XML file",
		);
	}
	if (!xml.trimStart().startsWith("<")) {
		throw new Error(
			"Expected a MuseScore .mscz ZIP archive or UTF-8 .mscx XML file",
		);
	}
	return xml;
}

/**
 * Safely parses `.mscx` XML into an {@link MElement} tree via {@link MDOMParser},
 * enforcing input byte length and maximum XML nesting depth before parsing.
 */
export function parseSafeMuseScoreXml(
	xml: string,
	opts: MuseScoreOptions = {},
): MElement {
	const maxBytes = resolvePositiveLimit(
		opts.maxUncompressedBytes,
		DEFAULT_MAX_UNCOMPRESSED_BYTES,
		"maxUncompressedBytes",
	);
	const byteLength = new TextEncoder().encode(xml).byteLength;
	if (byteLength > maxBytes) {
		throw new Error(
			`mdom: MuseScore XML exceeds maxUncompressedBytes (${byteLength} > ${maxBytes})`,
		);
	}
	const maxDepth = resolvePositiveLimit(
		opts.maxXmlDepth,
		DEFAULT_MAX_XML_DEPTH,
		"maxXmlDepth",
	);
	assertXmlDepthWithinLimit(xml, maxDepth);
	return new MDOMParser().parseFromString(xml).root;
}

/**
 * Extracts plain text from a MuseScore text element or string, stripping
 * HTML-like markup (`<b>`, `<font>`, `<a href>`, `<script>`, `<sym>`, etc.)
 * both when parsed as nested XML elements and when escaped as literal text.
 */
export function stripMuseScoreMarkup(
	input: MElement | string | null | undefined,
): string {
	if (input == null) {
		return "";
	}
	const raw = typeof input === "string" ? input : extractElementText(input);
	return stripInlineHtmlTags(raw).trim();
}

/**
 * Validates a `.mscz` container `<rootfile full-path="...">` value. Rejects
 * path traversal (`..`, backslashes, encoded separators), absolute paths,
 * URI schemes, metadata paths, and non-`.mscx` targets.
 */
export function validateMuseScoreRootfilePath(rawPath: string): string {
	if (!rawPath || rawPath.trim() === "") {
		throw new Error("MuseScore archive has an empty rootfile path");
	}
	if (rawPath.includes("\0") || /[\r\n]/.test(rawPath)) {
		throw new Error(
			`MuseScore archive has an invalid rootfile path: ${rawPath}`,
		);
	}
	const candidates = [rawPath];
	if (rawPath.includes("%")) {
		try {
			candidates.push(decodeURIComponent(rawPath));
		} catch {
			throw new Error(
				`MuseScore archive has an invalid rootfile path: ${rawPath}`,
			);
		}
	}
	for (const candidate of candidates) {
		if (
			candidate.startsWith("/") ||
			candidate.startsWith("\\") ||
			candidate.includes("\\") ||
			WINDOWS_DRIVE.test(candidate) ||
			URI_SCHEME.test(candidate)
		) {
			throw new Error(
				`MuseScore archive rootfile path is not allowed: ${rawPath}`,
			);
		}
		const segments = candidate.split("/");
		if (
			segments.some(
				(segment) => segment === "" || segment === "." || segment === "..",
			)
		) {
			throw new Error(
				`MuseScore archive rootfile path contains traversal or empty segment: ${rawPath}`,
			);
		}
		if (segments[0]!.toUpperCase() === "META-INF") {
			throw new Error(
				`MuseScore archive rootfile path cannot point into META-INF: ${rawPath}`,
			);
		}
	}
	if (!rawPath.toLowerCase().endsWith(".mscx")) {
		throw new Error(
			`MuseScore archive rootfile must be a .mscx file, got: ${rawPath}`,
		);
	}
	return rawPath;
}

/**
 * Scans raw XML tokens to reject documents whose element nesting exceeds
 * `maxDepth` before invoking the recursive XML parser.
 */
export function assertXmlDepthWithinLimit(xml: string, maxDepth: number): void {
	let depth = 0;
	let index = 0;
	const length = xml.length;
	while (index < length) {
		const open = xml.indexOf("<", index);
		if (open < 0) {
			break;
		}
		if (xml.startsWith("<!--", open)) {
			const end = xml.indexOf("-->", open + 4);
			if (end < 0) {
				break;
			}
			index = end + 3;
			continue;
		}
		if (xml.startsWith("<![CDATA[", open)) {
			const end = xml.indexOf("]]>", open + 9);
			if (end < 0) {
				break;
			}
			index = end + 3;
			continue;
		}
		if (xml.startsWith("<?", open)) {
			const end = xml.indexOf("?>", open + 2);
			if (end < 0) {
				break;
			}
			index = end + 2;
			continue;
		}
		if (xml.startsWith("<!", open)) {
			// Skip DOCTYPE or declarations, including any bracketed internal subset.
			index = skipDeclaration(xml, open + 2);
			continue;
		}
		const close = findTagClose(xml, open + 1);
		if (close < 0) {
			break;
		}
		const isClosing = xml[open + 1] === "/";
		const isSelfClosing = !isClosing && xml[close - 1] === "/";
		if (isClosing) {
			depth = Math.max(0, depth - 1);
		} else if (!isSelfClosing) {
			depth++;
			if (depth > maxDepth) {
				throw new Error(
					`mdom: MuseScore XML nesting exceeds maxXmlDepth (${maxDepth})`,
				);
			}
		}
		index = close + 1;
	}
}

async function loadMscxFromArchive(
	bytes: Uint8Array,
	maxBytes: number,
	opts: MuseScoreOptions,
): Promise<string> {
	const maxEntries = resolvePositiveLimit(
		opts.maxArchiveEntries,
		DEFAULT_MAX_ARCHIVE_ENTRIES,
		"maxArchiveEntries",
	);
	const archive = await ArchiveReader.load(bytes, {
		maxUncompressedBytes: maxBytes,
	});
	const entries = archive.paths();
	if (entries.length > maxEntries) {
		throw new Error(
			`mdom: MuseScore archive exceeds maxArchiveEntries (${entries.length} > ${maxEntries})`,
		);
	}
	const containerXml = await archive.text("META-INF/container.xml");
	if (containerXml === null) {
		throw new Error("MuseScore archive has no META-INF/container.xml");
	}
	const containerRoot = parseSafeMuseScoreXml(containerXml, opts);
	const rawRootfile = findMscxRootfilePath(containerRoot);
	if (rawRootfile === null) {
		throw new Error(
			"MuseScore META-INF/container.xml has no .mscx <rootfile> entry",
		);
	}
	const rootfilePath = validateMuseScoreRootfilePath(rawRootfile);
	const scoreXml = await archive.text(rootfilePath);
	if (scoreXml === null) {
		throw new Error(
			`MuseScore archive is missing its rootfile: ${rootfilePath}`,
		);
	}
	return scoreXml;
}

function findMscxRootfilePath(node: MElement): string | null {
	const rootfiles: string[] = [];
	collectRootfilePaths(node, rootfiles);
	const mscx = rootfiles.find((path) => path.toLowerCase().endsWith(".mscx"));
	if (mscx !== undefined) {
		return mscx;
	}
	// If container.xml declares a single suspicious non-.mscx path (e.g. traversal),
	// return it so strict rootfile validation reports the exact error.
	return rootfiles.find((path) => path.includes("..")) ?? null;
}

function collectRootfilePaths(node: MElement, out: string[]): void {
	if (node.tag === "rootfile") {
		const fullPath = node.getAttribute("full-path");
		if (fullPath !== null) {
			out.push(fullPath);
		}
		return;
	}
	for (const child of node.childrenOfType(MElement)) {
		collectRootfilePaths(child, out);
	}
}

function extractElementText(element: MElement): string {
	const parts: string[] = [];
	for (const child of element.children) {
		if (child instanceof MText) {
			parts.push(child.value);
		} else if (child instanceof MElement) {
			const lower = child.tag.toLowerCase();
			if (lower === "br") {
				parts.push("\n");
			} else if (STRIPPED_CONTAINER_TAGS.has(lower)) {
			} else {
				const inner = extractElementText(child);
				if (inner) {
					parts.push(inner);
				}
			}
		}
	}
	return parts.join("");
}

function stripInlineHtmlTags(raw: string): string {
	// Strip script/style bodies before stripping generic tags so executable code
	// never leaks into plain MusicXML text nodes.
	return raw
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/?[A-Za-z][A-Za-z0-9:-]*(?:\s[^<>]*)?\/?>/g, "");
}

function isZipArchive(bytes: Uint8Array): boolean {
	return bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function resolvePositiveLimit(
	value: number | undefined,
	fallback: number,
	name: string,
): number {
	const resolved = value ?? fallback;
	if (!Number.isFinite(resolved) || resolved <= 0) {
		throw new RangeError(`mdom: ${name} must be a positive number`);
	}
	return resolved;
}

function findTagClose(xml: string, start: number): number {
	let quote: string | null = null;
	for (let i = start; i < xml.length; i++) {
		const ch = xml[i]!;
		if (quote !== null) {
			if (ch === quote) {
				quote = null;
			}
		} else if (ch === '"' || ch === "'") {
			quote = ch;
		} else if (ch === ">") {
			return i;
		}
	}
	return -1;
}

function skipDeclaration(xml: string, start: number): number {
	let bracketDepth = 0;
	let quote: string | null = null;
	for (let i = start; i < xml.length; i++) {
		const ch = xml[i]!;
		if (quote !== null) {
			if (ch === quote) {
				quote = null;
			}
		} else if (ch === '"' || ch === "'") {
			quote = ch;
		} else if (ch === "[") {
			bracketDepth++;
		} else if (ch === "]" && bracketDepth > 0) {
			bracketDepth--;
		} else if (ch === ">" && bracketDepth === 0) {
			return i + 1;
		}
	}
	return xml.length;
}
