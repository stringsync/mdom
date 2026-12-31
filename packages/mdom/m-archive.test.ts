import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { MArchive } from "./m-archive";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MXLSerializer } from "./mxl-serializer";
import { Score } from "./score";
import { escapeXmlAttribute } from "./xml-syntax";

describe("MArchive", () => {
	it("loads a bundled PNG from an .mxl fixture", async () => {
		const fixture = Bun.file(
			new URL("./fixtures/mxl/score-with-image.mxl", import.meta.url),
		);
		const doc = await new MDOMParser().parseFromBlob(fixture);

		const imageSource = doc.score
			.getPart("P1")
			?.getMeasure("1")
			?.child("direction")
			?.child("direction-type")
			?.child("image")
			?.getAttribute("source");
		const creditSource = doc.score
			.child("credit")
			?.child("credit-image")
			?.getAttribute("source");

		expect(imageSource).toBe("logo.png");
		expect(creditSource).toBe("logo.png");

		const entry = doc.archive?.get(imageSource ?? "");
		expect(entry).not.toBeNull();
		expect(entry?.path).toBe("logo.png");
		expect(entry?.mimeType).toBe("image/png");
		expect(entry?.bytes.byteLength).toBe(70);
		expect(entry?.bytes.subarray(0, 8)).toEqual(PNG_HEADER);
		expect(doc.archive?.size).toBe(1);
		expect(doc.archive?.rootfilePath).toBe("score.musicxml");
	});

	it("leaves archive null for uncompressed MusicXML and empty documents", () => {
		const parsed = new MDOMParser().parseFromString("<score-partwise/>");
		const empty = MDocument.empty();

		expect(parsed.archive).toBeNull();
		expect(empty.archive).toBeNull();
	});

	it("resolves paths relative to a nested rootfile directory and skips metadata", async () => {
		const blob = await buildMxl("nested/dir/score.xml", "<score-partwise/>", {
			"nested/dir/logo.png": new Uint8Array([1, 2, 3]),
			"nested/dir/images/art.JPG": new Uint8Array([4, 5]),
			"nested/dir/my logo.png": new Uint8Array([6]),
			"nested/shared/badge.svg": new Uint8Array([7, 8]),
			"top.webp": new Uint8Array([9]),
			"nested/dir/data.unknown": new Uint8Array([10]),
			"META-INF/signatures.xml": "<signatures/>",
		});

		const doc = await new MDOMParser().parseFromBlob(blob);
		const archive = doc.archive;

		expect(archive).not.toBeNull();
		expect(archive?.rootfilePath).toBe("nested/dir/score.xml");
		expect(archive?.size).toBe(6);

		expect(archive?.get("logo.png")).toEqual({
			path: "nested/dir/logo.png",
			bytes: new Uint8Array([1, 2, 3]),
			mimeType: "image/png",
		});
		expect(archive?.get("./images/art.JPG")).toEqual({
			path: "nested/dir/images/art.JPG",
			bytes: new Uint8Array([4, 5]),
			mimeType: "image/jpeg",
		});
		expect(archive?.get("my%20logo.png")?.bytes).toEqual(new Uint8Array([6]));
		expect(archive?.get("../shared/badge.svg")).toEqual({
			path: "nested/shared/badge.svg",
			bytes: new Uint8Array([7, 8]),
			mimeType: "image/svg+xml",
		});
		expect(archive?.get("/top.webp")).toEqual({
			path: "top.webp",
			bytes: new Uint8Array([9]),
			mimeType: "image/webp",
		});
		expect(archive?.get("data.unknown")).toEqual({
			path: "nested/dir/data.unknown",
			bytes: new Uint8Array([10]),
			mimeType: null,
		});
		expect(archive?.get("/META-INF/container.xml")).toBeNull();
		expect(archive?.get("/META-INF/signatures.xml")).toBeNull();
		expect(archive?.get("/mimetype")).toBeNull();
		expect(archive?.get("score.xml")).toBeNull();
	});

	it("returns null for missing paths, URI schemes, and root-escaping traversal", () => {
		const archive = new MArchive(
			[["nested/logo.png", new Uint8Array([1, 2])]],
			"nested/score.xml",
		);

		expect(archive.get("")).toBeNull();
		expect(archive.get("missing.png")).toBeNull();
		expect(archive.get("https://example.com/logo.png")).toBeNull();
		expect(archive.get("http://example.com/logo.png")).toBeNull();
		expect(archive.get("data:image/png;base64,AAAA")).toBeNull();
		expect(archive.get("//example.com/logo.png")).toBeNull();
		expect(archive.get("../../logo.png")).toBeNull();
		expect(archive.get("%2e%2e/%2e%2e/logo.png")).toBeNull();
		expect(archive.get("%E0%A4%A")).toBeNull();
	});

	it("protects stored bytes against external mutation", () => {
		const input = new Uint8Array([10, 20, 30]);
		const archive = new MArchive([["logo.png", input]]);
		input[0] = 99;

		const first = archive.get("logo.png");
		expect(first?.bytes).toEqual(new Uint8Array([10, 20, 30]));
		first?.bytes.fill(88);

		const listed = archive.entries();
		expect(listed[0]?.bytes).toEqual(new Uint8Array([10, 20, 30]));
		listed[0]?.bytes.fill(77);

		expect(archive.get("logo.png")?.bytes).toEqual(
			new Uint8Array([10, 20, 30]),
		);
	});

	it("counts bundled archive entries against maxUncompressedBytes", async () => {
		const blob = await buildMxl("score.musicxml", "<score-partwise/>", {
			"big.png": new Uint8Array(50_000),
		});

		await expect(
			new MDOMParser().parseFromBlob(blob, { maxUncompressedBytes: 10_000 }),
		).rejects.toThrow("while reading big.png");
	});

	it("round-trips bundled entries and nested rootfile paths through MXLSerializer", async () => {
		const originalBlob = await buildMxl(
			"scores/main & lead/piece.musicxml",
			'<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>',
			{
				"scores/main & lead/logo.png": PNG_HEADER,
				"scores/shared/seal.gif": new Uint8Array([0x47, 0x49, 0x46]),
			},
		);

		const parsed = await new MDOMParser().parseFromBlob(originalBlob);
		const exportedBlob = await new MXLSerializer().serializeToBlob(parsed);
		const reparsed = await new MDOMParser().parseFromBlob(exportedBlob);

		expect(reparsed.archive?.rootfilePath).toBe(
			"scores/main & lead/piece.musicxml",
		);
		expect(reparsed.archive?.size).toBe(2);
		expect(reparsed.archive?.get("logo.png")).toEqual({
			path: "scores/main & lead/logo.png",
			bytes: PNG_HEADER,
			mimeType: "image/png",
		});
		expect(reparsed.archive?.get("../shared/seal.gif")).toEqual({
			path: "scores/shared/seal.gif",
			bytes: new Uint8Array([0x47, 0x49, 0x46]),
			mimeType: "image/gif",
		});
	});

	it("serializes and reloads assets attached programmatically via MArchive", async () => {
		const score = new Score();
		score.addPart({ id: "P1" }).addMeasure();
		const doc = new MDocument(
			score,
			{ version: "1.0", encoding: "UTF-8" },
			null,
			new MArchive([["images/cover.png", PNG_HEADER]]),
		);

		const blob = await new MXLSerializer().serializeToBlob(doc);
		const reparsed = await new MDOMParser().parseFromBlob(blob);

		expect(reparsed.archive?.get("images/cover.png")?.bytes).toEqual(
			PNG_HEADER,
		);
		expect(reparsed.archive?.get("images/cover.png")?.mimeType).toBe(
			"image/png",
		);
	});

	it("rejects invalid rootfile paths in MArchive", () => {
		expect(() => new MArchive([], "META-INF/container.xml")).toThrow(
			"invalid MXL rootfile path",
		);
		expect(() => new MArchive([], "mimetype")).toThrow(
			"invalid MXL rootfile path",
		);
		expect(() => new MArchive([], "../score.xml")).toThrow(
			"invalid MXL rootfile path",
		);
	});
});

const PNG_HEADER = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

async function buildMxl(
	rootfilePath: string,
	scoreXml: string,
	extras: Record<string, string | Uint8Array>,
): Promise<Blob> {
	const zip = new JSZip();
	zip.file("mimetype", "application/vnd.recordare.musicxml", {
		compression: "STORE",
	});
	zip.file(
		"META-INF/container.xml",
		`<container><rootfiles><rootfile full-path="${escapeXmlAttribute(rootfilePath)}"/></rootfiles></container>`,
	);
	zip.file(rootfilePath, scoreXml);
	for (const [path, data] of Object.entries(extras)) {
		zip.file(path, data);
	}
	return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
}
