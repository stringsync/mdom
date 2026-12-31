import { beforeEach, describe, expect, it } from "bun:test";
import { GuitarProParser, MDOMParser, MXLSerializer } from "@stringsync/mdom";
import { MemoryLogger } from "core/log";
import { type ConvertOptions, convert } from "./convert";
import { FakeScoreFiles } from "./fake-score-files";

describe("convert", () => {
	let files: FakeScoreFiles;
	let log: MemoryLogger;
	let opts: ConvertOptions;
	let xml: string;

	beforeEach(() => {
		files = new FakeScoreFiles();
		log = new MemoryLogger();
		opts = {
			input: "song.musicxml",
			output: "song.gp",
			cwd: "/scores",
			files,
			log,
		};
		xml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0">
			<movement-title>Étude &amp; variations</movement-title>
			<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
			<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
			<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
			</measure></part></score-partwise>`;
		files.contents.set("/scores/song.musicxml", new TextEncoder().encode(xml));
	});

	it("converts MusicXML to Guitar Pro with the score intact", async () => {
		await convert(opts);
		const doc = await new GuitarProParser().parseFromBytes(
			await files.read("/scores/song.gp"),
		);

		expect(doc.score.title).toBe("Étude & variations");
		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			beats: 4,
			pitch: { step: "C", octave: 4 },
		});
		expect(log.entries).toContainEqual(
			expect.objectContaining({
				level: "info",
				message: "wrote /scores/song.gp",
			}),
		);
	});

	it("converts MusicXML to a compressed MusicXML archive", async () => {
		await convert({ ...opts, output: "song.mxl" });
		const doc = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/song.mxl")]),
		);

		expect(doc.score.title).toBe("Étude & variations");
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step).toBe("C");
	});

	it("converts compressed MusicXML to plain MusicXML", async () => {
		const blob = await new MXLSerializer().serializeToBlob(
			new MDOMParser().parseFromString(xml),
		);
		files.contents.set(
			"/scores/source.mxl",
			new Uint8Array(await blob.arrayBuffer()),
		);
		await convert({ ...opts, input: "source.mxl", output: "result.xml" });
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.xml")),
		);

		expect(doc.score.title).toBe("Étude & variations");
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.beats).toBe(4);
	});

	it("converts compressed MusicXML to Guitar Pro", async () => {
		const blob = await new MXLSerializer().serializeToBlob(
			new MDOMParser().parseFromString(xml),
		);
		files.contents.set(
			"/scores/source.mxl",
			new Uint8Array(await blob.arrayBuffer()),
		);
		await convert({ ...opts, input: "source.mxl" });
		const doc = await new GuitarProParser().parseFromBytes(
			await files.read("/scores/song.gp"),
		);

		expect(doc.score.title).toBe("Étude & variations");
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.beats).toBe(4);
	});

	it("converts an independent Guitar Pro fixture to MusicXML", async () => {
		const bytes = new Uint8Array(
			await Bun.file(
				new URL("../mdom/fixtures/guitar-pro/strings.gp", import.meta.url),
			).arrayBuffer(),
		);
		files.contents.set("/scores/source.gp", bytes);
		await convert({ ...opts, input: "source.gp", output: "result.musicxml" });
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(
			doc.score.parts[0]!.measures[0]!.notes.slice(0, 6).map((note) => [
				note.string,
				note.fret,
			]),
		).toEqual([
			[1, 1],
			[2, 2],
			[3, 3],
			[4, 4],
			[5, 5],
			[6, 6],
		]);
	});

	it("converts a Guitar Pro 6 .gpx fixture to MusicXML", async () => {
		files.contents.set(
			"/scores/source.gpx",
			new Uint8Array(
				await Bun.file(
					new URL("../mdom/fixtures/guitar-pro/strings.gpx", import.meta.url),
				).arrayBuffer(),
			),
		);
		await convert({ ...opts, input: "source.gpx", output: "result.musicxml" });
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			string: 1,
			fret: 1,
		});
	});

	it("converts a Guitar Pro 5 .gp5 fixture to MusicXML", async () => {
		files.contents.set(
			"/scores/source.gp5",
			new Uint8Array(
				await Bun.file(
					new URL("../mdom/fixtures/guitar-pro/strings.gp5", import.meta.url),
				).arrayBuffer(),
			),
		);
		await convert({ ...opts, input: "source.gp5", output: "result.musicxml" });
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			string: 1,
			fret: 1,
		});
	});

	it(`converts a .gp3 fixture to MusicXML`, async () => {
		files.contents.set(
			`/scores/source.gp3`,
			new Uint8Array(
				await Bun.file(
					new URL(`../mdom/fixtures/guitar-pro/strings.gp3`, import.meta.url),
				).arrayBuffer(),
			),
		);
		await convert({
			...opts,
			input: `source.gp3`,
			output: "result.musicxml",
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			string: 1,
			fret: 1,
		});
	});

	it(`converts a .gp4 fixture to MusicXML`, async () => {
		files.contents.set(
			`/scores/source.gp4`,
			new Uint8Array(
				await Bun.file(
					new URL(`../mdom/fixtures/guitar-pro/strings.gp4`, import.meta.url),
				).arrayBuffer(),
			),
		);
		await convert({
			...opts,
			input: `source.gp4`,
			output: "result.musicxml",
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			string: 1,
			fret: 1,
		});
	});

	it("refuses to write .gp5", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode("<score-partwise/>"),
		);
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "song.gp5" }),
		).rejects.toThrow(".gp5");
	});

	it("refuses to write .gpx", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode("<score-partwise/>"),
		);
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "song.gpx" }),
		).rejects.toThrow(".gpx");
	});

	it("converts a MuseScore 4 .mscz fixture to MusicXML and MXL", async () => {
		files.contents.set(
			"/scores/source.mscz",
			new Uint8Array(
				await Bun.file(
					new URL(
						"../mdom/formats/musescore/fixtures/v4-score.mscz",
						import.meta.url,
					),
				).arrayBuffer(),
			),
		);
		await convert({
			...opts,
			input: "source.mscz",
			output: "result.musicxml",
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.workTitle).toBe("Clean Room Sample");
		expect(doc.score.parts.length).toBe(4);

		await convert({
			...opts,
			input: "source.mscz",
			output: "result.mxl",
		});
		const mxlDoc = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/result.mxl")]),
		);
		expect(mxlDoc.score.workTitle).toBe("Clean Room Sample");
	});

	it("converts a MuseScore 3 .mscx fixture to MusicXML", async () => {
		files.contents.set(
			"/scores/source.mscx",
			new Uint8Array(
				await Bun.file(
					new URL(
						"../mdom/formats/musescore/fixtures/v3-score.mscx",
						import.meta.url,
					),
				).arrayBuffer(),
			),
		);
		await convert({
			...opts,
			input: "source.mscx",
			output: "result.musicxml",
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/result.musicxml")),
		);

		expect(doc.score.workTitle).toBe("Clean Room V3 Fixture");
		expect(doc.score.parts.length).toBe(4);
	});

	it("refuses to write .mscz and .mscx", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode("<score-partwise/>"),
		);
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "song.mscz" }),
		).rejects.toThrow(".mscz");
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "song.mscx" }),
		).rejects.toThrow(".mscx");
	});

	it("converts an independent Guitar Pro fixture to compressed MusicXML", async () => {
		const bytes = new Uint8Array(
			await Bun.file(
				new URL("../mdom/fixtures/guitar-pro/strings.gp", import.meta.url),
			).arrayBuffer(),
		);
		files.contents.set("/scores/source.gp", bytes);
		await convert({ ...opts, input: "source.gp", output: "result.mxl" });
		const doc = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/result.mxl")]),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]).toMatchObject({
			string: 1,
			fret: 1,
			beats: 1,
		});
	});

	it("recognizes uppercase extensions and the xml alias", async () => {
		files.contents.set("/scores/INPUT.XML", new TextEncoder().encode(xml));
		await convert({ ...opts, input: "INPUT.XML", output: "OUTPUT.MXL" });
		const doc = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/OUTPUT.MXL")]),
		);

		expect(doc.score.title).toBe("Étude & variations");
	});

	it("resolves both paths against the invocation directory", async () => {
		await convert({ ...opts, output: "../exports/song.gp" });

		expect([...files.contents.keys()]).toEqual([
			"/scores/song.musicxml",
			"/exports/song.gp",
		]);
	});

	it("keeps absolute paths absolute", async () => {
		await convert({
			...opts,
			input: "/scores/song.musicxml",
			output: "/exports/song.xml",
			cwd: "/elsewhere",
		});

		expect(files.contents.has("/exports/song.xml")).toBe(true);
	});

	it("rejects an unsupported input extension before reading", async () => {
		await expect(convert({ ...opts, input: "legacy.gtp" })).rejects.toThrow(
			"Unsupported score extension: .gtp",
		);
		expect(files.contents.has("/scores/song.gp")).toBe(false);
	});

	it("rejects an output without a format extension", async () => {
		await expect(convert({ ...opts, output: "result" })).rejects.toThrow(
			"Unsupported score extension: (none)",
		);
		expect(files.contents.has("/scores/result")).toBe(false);
	});

	it("rejects identical paths even when force is requested", async () => {
		await expect(
			convert({ ...opts, output: "./song.musicxml", force: true }),
		).rejects.toThrow("different paths");
		expect(
			new TextDecoder().decode(await files.read("/scores/song.musicxml")),
		).toBe(xml);
	});

	it("keeps an existing output unless force is requested", async () => {
		files.contents.set("/scores/song.gp", new Uint8Array([1, 2, 3]));

		await expect(convert(opts)).rejects.toThrow("Output already exists");
		expect(await files.read("/scores/song.gp")).toEqual(
			new Uint8Array([1, 2, 3]),
		);
		expect(log.entries).toEqual([]);
	});

	it("replaces an existing output when force is requested", async () => {
		files.contents.set("/scores/song.gp", new Uint8Array([1, 2, 3]));
		await convert({ ...opts, force: true });
		const doc = await new GuitarProParser().parseFromBytes(
			await files.read("/scores/song.gp"),
		);

		expect(doc.score.title).toBe("Étude & variations");
	});

	it("leaves an output intact when conversion fails even with force", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode("<broken"),
		);
		files.contents.set("/scores/song.gp", new Uint8Array([1, 2, 3]));

		await expect(convert({ ...opts, force: true })).rejects.toThrow();
		expect(await files.read("/scores/song.gp")).toEqual(
			new Uint8Array([1, 2, 3]),
		);
	});

	it("reports a missing input without writing an output", async () => {
		files.contents.delete("/scores/song.musicxml");

		await expect(convert(opts)).rejects.toThrow("Input does not exist");
		expect(files.contents.size).toBe(0);
	});

	it("rejects XML that is not a partwise score", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode("<html/>"),
		);

		await expect(convert({ ...opts, output: "result.mxl" })).rejects.toThrow(
			"Expected a score-partwise document",
		);
		expect(files.contents.has("/scores/result.mxl")).toBe(false);
	});

	it("rejects unsupported Guitar Pro annotations by default", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode(
				xml.replace(
					"</note>",
					'</note><direction><direction-type><wedge type="crescendo"/></direction-type></direction>',
				),
			),
		);

		await expect(convert(opts)).rejects.toThrow("<wedge>");
		expect(files.contents.has("/scores/song.gp")).toBe(false);
	});

	it("omits unsupported annotations when explicitly requested", async () => {
		files.contents.set(
			"/scores/song.musicxml",
			new TextEncoder().encode(
				xml.replace(
					"</note>",
					'</note><direction><direction-type><wedge type="crescendo"/></direction-type></direction>',
				),
			),
		);
		await convert({ ...opts, omitUnsupported: true });
		const doc = await new GuitarProParser().parseFromBytes(
			await files.read("/scores/song.gp"),
		);

		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step).toBe("C");
		expect(doc.score.parts[0]!.measures[0]!.notes.length).toBe(1);
	});

	it("converts ChordPro .cho, .chopro, and .crd files to MusicXML and MXL", async () => {
		const chart = new TextEncoder().encode(
			"{title: Campfire}\n{key: G}\n[G]Hello [C]world\n",
		);
		const results: Array<[string | null, string | undefined]> = [];
		for (const ext of [".cho", ".chopro", ".crd"]) {
			files.contents.set(`/scores/song${ext}`, chart);
			await convert({
				...opts,
				input: `song${ext}`,
				output: `out-${ext.slice(1)}.musicxml`,
			});
			const doc = new MDOMParser().parseFromString(
				new TextDecoder().decode(
					await files.read(`/scores/out-${ext.slice(1)}.musicxml`),
				),
			);
			results.push([
				doc.score.title,
				doc.score.parts[0]!.measures[0]!.harmonies[0]!.root?.step,
			]);
		}
		await convert({ ...opts, input: "song.cho", output: "out.mxl" });
		const mxlDoc = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/out.mxl")]),
		);

		expect(results).toEqual([
			["Campfire", "G"],
			["Campfire", "G"],
			["Campfire", "G"],
		]);
		expect(mxlDoc.score.title).toBe("Campfire");
	});

	it("forwards omitUnsupported to ChordPro conversion and refuses to write ChordPro outputs", async () => {
		files.contents.set(
			"/scores/with-include.cho",
			new TextEncoder().encode("{include: /etc/passwd}\n[C]Safe\n"),
		);
		await expect(
			convert({
				...opts,
				input: "with-include.cho",
				output: "safe.musicxml",
			}),
		).rejects.toThrow("{include}");

		await convert({
			...opts,
			input: "with-include.cho",
			output: "safe.musicxml",
			omitUnsupported: true,
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/safe.musicxml")),
		);
		expect(doc.score.parts[0]!.measures[0]!.harmonies[0]!.root?.step).toBe("C");

		await expect(
			convert({ ...opts, input: "song.musicxml", output: "out.cho" }),
		).rejects.toThrow("ChordPro is input only");
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "out.chopro" }),
		).rejects.toThrow("ChordPro is input only");
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "out.crd" }),
		).rejects.toThrow("ChordPro is input only");
	});

	it("converts an alphaTex fixture to MusicXML and MXL", async () => {
		const bytes = new Uint8Array(
			await Bun.file(
				new URL(
					"../mdom/fixtures/alphatex/guitar-techniques.atex",
					import.meta.url,
				),
			).arrayBuffer(),
		);
		files.contents.set("/scores/etude.atex", bytes);

		await convert({
			...opts,
			input: "etude.atex",
			output: "etude.musicxml",
		});
		const fromXml = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/etude.musicxml")),
		);
		expect(fromXml.score.title).toBe("Cedar Ridge Etude");
		expect(fromXml.score.parts[0]!.measures.length).toBe(5);

		await convert({
			...opts,
			input: "etude.atex",
			output: "etude.mxl",
		});
		const fromMxl = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/etude.mxl")]),
		);
		expect(fromMxl.score.title).toBe("Cedar Ridge Etude");
	});

	it("forwards omitUnsupported when converting alphaTex", async () => {
		files.contents.set(
			"/scores/custom.atex",
			new TextEncoder().encode('\\customMeta "x" . :4 0.6{unknownFx} 2.6 |'),
		);

		await expect(
			convert({
				...opts,
				input: "custom.atex",
				output: "custom.musicxml",
			}),
		).rejects.toThrow("Unsupported alphaTex");

		await convert({
			...opts,
			input: "custom.atex",
			output: "custom.musicxml",
			omitUnsupported: true,
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/custom.musicxml")),
		);
		expect(doc.score.parts[0]!.measures[0]!.notes.length).toBe(2);
	});

	it("rejects writing alphaTex as an output format", async () => {
		await expect(convert({ ...opts, output: "song.atex" })).rejects.toThrow(
			"Writing .atex (alphaTex) is not supported",
		);
		expect(files.contents.has("/scores/song.atex")).toBe(false);
	});

	it("converts an ABC file to MusicXML and MXL", async () => {
		const abc = [
			"X:1",
			"T:Irish Washerwoman",
			"M:6/8",
			"L:1/8",
			"K:G",
			"BGG DGG | BGB dcB |",
		].join("\n");
		files.contents.set("/scores/reel.abc", new TextEncoder().encode(abc));

		await convert({ ...opts, input: "reel.abc", output: "reel.musicxml" });
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/reel.musicxml")),
		);
		expect(doc.score.title).toBe("Irish Washerwoman");
		expect(doc.score.parts[0]!.measures.length).toBe(2);
		expect(doc.score.parts[0]!.measures[0]!.getKey()?.fifths).toBe(1);

		await convert({ ...opts, input: "reel.abc", output: "reel.mxl" });
		const fromMxl = await new MDOMParser().parseFromBlob(
			new Blob([await files.read("/scores/reel.mxl")]),
		);
		expect(fromMxl.score.title).toBe("Irish Washerwoman");
	});

	it("rejects writing to .abc as an output format", async () => {
		await expect(
			convert({ ...opts, input: "song.musicxml", output: "song.abc" }),
		).rejects.toThrow("Writing .abc (ABC notation) is not supported");
		expect(files.contents.has("/scores/song.abc")).toBe(false);
	});

	it("forwards omitUnsupported to the ABC parser", async () => {
		const abc = "X:1\nM:4/4\nL:1/4\nK:C\n!unknownmark! C D E F |";
		files.contents.set("/scores/song.abc", new TextEncoder().encode(abc));

		await expect(
			convert({ ...opts, input: "song.abc", output: "out.musicxml" }),
		).rejects.toThrow("Unsupported ABC feature");

		await convert({
			...opts,
			input: "song.abc",
			output: "out.musicxml",
			omitUnsupported: true,
		});
		const doc = new MDOMParser().parseFromString(
			new TextDecoder().decode(await files.read("/scores/out.musicxml")),
		);
		expect(doc.score.parts[0]!.measures[0]!.notes.length).toBe(4);
	});

	it("converts UTF-16 LE, UTF-16 BE, and UTF-8 BOM MusicXML inputs to UTF-8 output", async () => {
		const utf16Xml = xml.replace('encoding="UTF-8"', 'encoding="UTF-16"');
		const toUtf16 = (
			text: string,
			littleEndian: boolean,
		): Uint8Array<ArrayBuffer> => {
			const out = new Uint8Array(new ArrayBuffer(2 + text.length * 2));
			out[0] = littleEndian ? 0xff : 0xfe;
			out[1] = littleEndian ? 0xfe : 0xff;
			for (let i = 0; i < text.length; i++) {
				const code = text.charCodeAt(i);
				out[2 + i * 2] = littleEndian ? code & 0xff : code >> 8;
				out[2 + i * 2 + 1] = littleEndian ? code >> 8 : code & 0xff;
			}
			return out;
		};
		const utf8Body = new TextEncoder().encode(xml);
		const utf8Bom = new Uint8Array(new ArrayBuffer(3 + utf8Body.length));
		utf8Bom.set([0xef, 0xbb, 0xbf]);
		utf8Bom.set(utf8Body, 3);

		const results: Array<{
			name: string;
			hasUtf8Declaration: boolean;
			title: string | null;
			step: string | undefined;
		}> = [];
		for (const [name, bytes] of [
			["utf16le.musicxml", toUtf16(utf16Xml, true)],
			["utf16be.musicxml", toUtf16(utf16Xml, false)],
			["utf8bom.musicxml", utf8Bom],
		] as const) {
			files.contents.set(`/scores/${name}`, bytes);
			await convert({
				...opts,
				input: name,
				output: `out-${name}`,
			});
			const outText = new TextDecoder("utf-8", { fatal: true }).decode(
				await files.read(`/scores/out-${name}`),
			);
			const doc = new MDOMParser().parseFromString(outText);
			results.push({
				name,
				hasUtf8Declaration: outText.includes(
					'<?xml version="1.0" encoding="UTF-8"?>',
				),
				title: doc.score.title,
				step: doc.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step,
			});
		}

		expect(results).toEqual([
			{
				name: "utf16le.musicxml",
				hasUtf8Declaration: true,
				title: "Étude & variations",
				step: "C",
			},
			{
				name: "utf16be.musicxml",
				hasUtf8Declaration: true,
				title: "Étude & variations",
				step: "C",
			},
			{
				name: "utf8bom.musicxml",
				hasUtf8Declaration: true,
				title: "Étude & variations",
				step: "C",
			},
		]);
	});
});
