import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import { MText } from "./m-text";
import { MusicXMLSerializer } from "./music-xml-serializer";
import { MXLSerializer } from "./mxl-serializer";
import { Score } from "./score";

describe("MXLSerializer", () => {
	it("round-trips a document through .mxl", async () => {
		const score = new Score();
		const title = new MElement("movement-title");
		title.append(new MText("Allegro"));
		score.append(title);
		const doc = new MDocument(
			score,
			{ version: "1.0", encoding: "UTF-8" },
			null,
		);

		const blob = await new MXLSerializer().serializeToBlob(doc);
		const parsed = await new MDOMParser().parseFromBlob(blob);

		expect(parsed.root).toBeInstanceOf(Score);
		expect(parsed.root.child("movement-title")?.text).toBe("Allegro");
	});

	it("throws on an archive without container.xml", async () => {
		const empty = await new JSZip().generateAsync({ type: "blob" });
		await expect(new MDOMParser().parseFromBlob(empty)).rejects.toThrow(
			"no META-INF/container.xml",
		);
	});

	// The container is a pointer file; each way it can dangle gets its own message,
	// because "the .mxl is broken" is useless to whoever has to fix the file.
	const archiveWith = async (
		container: string,
		entries: Record<string, string> = {},
	): Promise<Blob> => {
		const zip = new JSZip();
		zip.file("META-INF/container.xml", container);
		for (const [name, content] of Object.entries(entries)) {
			zip.file(name, content);
		}
		return zip.generateAsync({ type: "blob" });
	};

	it("throws when the container names no rootfile", async () => {
		const blob = await archiveWith("<container><rootfiles/></container>");
		await expect(new MDOMParser().parseFromBlob(blob)).rejects.toThrow(
			"container.xml has no <rootfile>",
		);
	});

	it("throws when the rootfile it names is not in the archive", async () => {
		const blob = await archiveWith(
			'<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>',
		);
		await expect(new MDOMParser().parseFromBlob(blob)).rejects.toThrow(
			"missing its rootfile: score.xml",
		);
	});

	it("follows the container to a rootfile nested anywhere in the archive", async () => {
		const blob = await archiveWith(
			'<container><rootfiles><rootfile full-path="nested/dir/score.xml"/></rootfiles></container>',
			{
				"nested/dir/score.xml":
					'<score-partwise><part id="P1"><measure number="1"/></part></score-partwise>',
			},
		);
		const parsed = await new MDOMParser().parseFromBlob(blob);
		expect(parsed.score.getPart("P1")?.measures).toHaveLength(1);
	});

	describe("character encodings", () => {
		const containerXml =
			'<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>';
		const scoreBody = `<score-partwise version="4.0"><movement-title>Étude</movement-title><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
		const utf8Score = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n${scoreBody}`;
		const utf16Score = `<?xml version="1.0" encoding="UTF-16" standalone="no"?>\n${scoreBody}`;

		const archiveWithBytes = async (
			container: Uint8Array | string,
			score: Uint8Array | string,
		): Promise<Blob> => {
			const zip = new JSZip();
			zip.file("META-INF/container.xml", container);
			zip.file("score.xml", score);
			return zip.generateAsync({ type: "blob" });
		};

		it.each([
			["UTF-16 LE rootfile", containerXml, encodeUtf16Le(utf16Score)],
			["UTF-16 BE rootfile", containerXml, encodeUtf16Be(utf16Score)],
			[
				"UTF-16 LE rootfile without BOM",
				containerXml,
				encodeUtf16Le(utf16Score, false),
			],
			[
				"UTF-16 BE rootfile without BOM",
				containerXml,
				encodeUtf16Be(utf16Score, false),
			],
			[
				"UTF-16 LE container.xml and rootfile",
				encodeUtf16Le(
					containerXml.replace('encoding="UTF-8"', 'encoding="UTF-16"'),
				),
				encodeUtf16Le(utf16Score),
			],
			[
				"UTF-16 BE container.xml and rootfile",
				encodeUtf16Be(
					containerXml.replace('encoding="UTF-8"', 'encoding="UTF-16"'),
				),
				encodeUtf16Be(utf16Score),
			],
			[
				"UTF-16 LE container.xml and rootfile without BOM",
				encodeUtf16Le(
					containerXml.replace('encoding="UTF-8"', 'encoding="UTF-16"'),
					false,
				),
				encodeUtf16Le(utf16Score, false),
			],
			[
				"UTF-16 BE container.xml and rootfile without BOM",
				encodeUtf16Be(
					containerXml.replace('encoding="UTF-8"', 'encoding="UTF-16"'),
					false,
				),
				encodeUtf16Be(utf16Score, false),
			],
			["UTF-8 rootfile with BOM", containerXml, encodeUtf8WithBom(utf8Score)],
			[
				"UTF-8 container.xml and rootfile with BOM",
				encodeUtf8WithBom(containerXml),
				encodeUtf8WithBom(utf8Score),
			],
			[
				"UTF-8 rootfile without BOM",
				containerXml,
				new TextEncoder().encode(utf8Score),
			],
		])(
			"parses %s like its UTF-8 twin and serializes as UTF-8",
			async (_, container, score) => {
				const parser = new MDOMParser();
				const serializer = new MusicXMLSerializer();
				const expected = serializer.serializeToString(
					parser.parseFromString(utf8Score),
				);

				const doc = await parser.parseFromBlob(
					await archiveWithBytes(container, score),
				);
				const serialized = serializer.serializeToString(doc);

				expect(doc.score.title).toBe("Étude");
				expect(serialized).toBe(expected);
				expect(serialized).toContain(
					'<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
				);
			},
		);

		it.each([
			[
				"UTF-16 LE without BOM and leading whitespace",
				encodeUtf16Le(`\n${scoreBody}`, false),
			],
			[
				"UTF-16 BE without BOM and leading whitespace",
				encodeUtf16Be(`\n${scoreBody}`, false),
			],
		])("parses %s", async (_, score) => {
			const doc = await new MDOMParser().parseFromBlob(
				await archiveWithBytes(containerXml, score),
			);

			expect(doc.score.title).toBe("Étude");
		});
	});
});

function encodeUtf16Le(text: string, bom = true): Uint8Array {
	const offset = bom ? 2 : 0;
	const out = new Uint8Array(offset + text.length * 2);
	if (bom) {
		out[0] = 0xff;
		out[1] = 0xfe;
	}
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		out[offset + i * 2] = code & 0xff;
		out[offset + i * 2 + 1] = code >> 8;
	}
	return out;
}

function encodeUtf16Be(text: string, bom = true): Uint8Array {
	const offset = bom ? 2 : 0;
	const out = new Uint8Array(offset + text.length * 2);
	if (bom) {
		out[0] = 0xfe;
		out[1] = 0xff;
	}
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		out[offset + i * 2] = code >> 8;
		out[offset + i * 2 + 1] = code & 0xff;
	}
	return out;
}

function encodeUtf8WithBom(text: string): Uint8Array {
	const body = new TextEncoder().encode(text);
	const out = new Uint8Array(3 + body.length);
	out[0] = 0xef;
	out[1] = 0xbb;
	out[2] = 0xbf;
	out.set(body, 3);
	return out;
}
