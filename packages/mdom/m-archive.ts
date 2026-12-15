/** Default rootfile path written by {@link MXLSerializer} when no archive is attached. */
export const DEFAULT_MXL_ROOTFILE_PATH = "score.musicxml";

/** A non-MusicXML file bundled inside a compressed `.mxl` archive. */
export interface ArchiveEntry {
	/** Normalized archive-relative path (forward-slash separated, no leading slash). */
	readonly path: string;
	/** Raw file bytes. */
	readonly bytes: Uint8Array<ArrayBuffer>;
	/** MIME type inferred from the file extension, or `null` when unknown. */
	readonly mimeType: string | null;
}

const MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
	["avif", "image/avif"],
	["bmp", "image/bmp"],
	["eps", "application/postscript"],
	["gif", "image/gif"],
	["ico", "image/x-icon"],
	["jpeg", "image/jpeg"],
	["jpg", "image/jpeg"],
	["json", "application/json"],
	["mid", "audio/midi"],
	["midi", "audio/midi"],
	["mp3", "audio/mpeg"],
	["musicxml", "application/vnd.recordare.musicxml+xml"],
	["ogg", "audio/ogg"],
	["otf", "font/otf"],
	["pdf", "application/pdf"],
	["png", "image/png"],
	["ps", "application/postscript"],
	["svg", "image/svg+xml"],
	["tif", "image/tiff"],
	["tiff", "image/tiff"],
	["ttf", "font/ttf"],
	["txt", "text/plain"],
	["wav", "audio/wav"],
	["webp", "image/webp"],
	["woff", "font/woff"],
	["woff2", "font/woff2"],
	["xml", "application/xml"],
]);

const URI_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/**
 * Read-only lookup of non-MusicXML files kept from a compressed `.mxl` archive,
 * resolving relative references (such as `<image source>` and `<credit-image source>`)
 * against the archive's rootfile directory.
 */
export class MArchive {
	/** Normalized path of the archive's primary MusicXML rootfile. */
	readonly rootfilePath: string;
	private readonly files: ReadonlyMap<string, Uint8Array<ArrayBuffer>>;

	constructor(
		entries: Iterable<readonly [string, Uint8Array]> = [],
		rootfilePath: string = DEFAULT_MXL_ROOTFILE_PATH,
	) {
		const normalizedRoot = normalizeArchivePath(rootfilePath);
		if (!normalizedRoot || isArchiveMetadataPath(normalizedRoot)) {
			throw new Error(
				`mdom: invalid MXL rootfile path: ${JSON.stringify(rootfilePath)}`,
			);
		}
		this.rootfilePath = normalizedRoot;
		const map = new Map<string, Uint8Array<ArrayBuffer>>();
		for (const [rawPath, bytes] of entries) {
			const normalized = normalizeArchivePath(rawPath);
			if (
				!normalized ||
				normalized === normalizedRoot ||
				isArchiveMetadataPath(normalized)
			) {
				continue;
			}
			map.set(normalized, copyBytes(bytes));
		}
		this.files = map;
	}

	/** Number of kept non-MusicXML entries in the archive. */
	get size(): number {
		return this.files.size;
	}

	/**
	 * Resolves `path` relative to {@link rootfilePath}'s directory (or the archive
	 * root when `path` starts with `/`) and returns a copy of the entry, or `null`
	 * when no matching entry exists, `path` carries a URI scheme, or `path`
	 * traverses above the archive root.
	 */
	get(path: string): ArchiveEntry | null {
		if (!path || isExternalReference(path)) {
			return null;
		}
		const direct = resolveRelativePath(this.rootfilePath, path);
		if (direct !== null) {
			const found = this.entryAt(direct);
			if (found) {
				return found;
			}
		}
		if (path.includes("%")) {
			const decoded = tryDecodeUriComponent(path);
			if (decoded !== null && !isExternalReference(decoded)) {
				const resolved = resolveRelativePath(this.rootfilePath, decoded);
				if (resolved !== null) {
					return this.entryAt(resolved);
				}
			}
		}
		return null;
	}

	/** All kept entries in archive order, each with a fresh copy of its bytes. */
	entries(): readonly ArchiveEntry[] {
		const result: ArchiveEntry[] = [];
		for (const [path, bytes] of this.files) {
			result.push({
				path,
				bytes: copyBytes(bytes),
				mimeType: mimeTypeForPath(path),
			});
		}
		return result;
	}

	private entryAt(path: string): ArchiveEntry | null {
		const bytes = this.files.get(path);
		if (!bytes) {
			return null;
		}
		return {
			path,
			bytes: copyBytes(bytes),
			mimeType: mimeTypeForPath(path),
		};
	}
}

/** Normalizes an archive entry path, returning `null` if empty or escaping the root. */
export function normalizeArchivePath(raw: string): string | null {
	const segments: string[] = [];
	for (const part of raw.replace(/\\/g, "/").split("/")) {
		if (part === "" || part === ".") {
			continue;
		}
		if (part === "..") {
			if (segments.length === 0) {
				return null;
			}
			segments.pop();
			continue;
		}
		segments.push(part);
	}
	return segments.length > 0 ? segments.join("/") : null;
}

/** Whether a normalized archive path belongs to MXL container metadata. */
export function isArchiveMetadataPath(normalizedPath: string): boolean {
	return (
		normalizedPath === "mimetype" ||
		normalizedPath === "META-INF" ||
		normalizedPath.startsWith("META-INF/")
	);
}

/** Infers a MIME type from a path's file extension, or `null` when unknown. */
export function mimeTypeForPath(path: string): string | null {
	const slash = path.lastIndexOf("/");
	const basename = slash >= 0 ? path.slice(slash + 1) : path;
	const dot = basename.lastIndexOf(".");
	if (dot <= 0 || dot === basename.length - 1) {
		return null;
	}
	const ext = basename.slice(dot + 1).toLowerCase();
	return MIME_BY_EXTENSION.get(ext) ?? null;
}

function resolveRelativePath(
	rootfilePath: string,
	reference: string,
): string | null {
	const normalizedRef = reference.replace(/\\/g, "/");
	if (normalizedRef.startsWith("/")) {
		return normalizeArchivePath(normalizedRef.slice(1));
	}
	const slash = rootfilePath.lastIndexOf("/");
	const baseDir = slash >= 0 ? rootfilePath.slice(0, slash) : "";
	const combined = baseDir ? `${baseDir}/${normalizedRef}` : normalizedRef;
	return normalizeArchivePath(combined);
}

function isExternalReference(reference: string): boolean {
	return URI_SCHEME.test(reference) || reference.startsWith("//");
}

function tryDecodeUriComponent(value: string): string | null {
	try {
		return decodeURIComponent(value);
	} catch {
		return null;
	}
}

function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy;
}
