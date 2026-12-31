import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { MuseScoreParser } from "../../index";
import { schemaErrors } from "../../music-xml-schema";

describe("MuseScoreParser security hardening", () => {
	const parser = new MuseScoreParser();

	it("rejects a zip-bomb .mscz archive exceeding maxUncompressedBytes", async () => {
		const bloated = minimalMscx().replace(
			"</Score>",
			`<!-- ${"A".repeat(200_000)} --></Score>`,
		);
		const mscz = await buildMscz([
			[
				"META-INF/container.xml",
				`<container><rootfiles><rootfile full-path="score.mscx"/></rootfiles></container>`,
			],
			["score.mscx", bloated],
		]);

		await expect(
			parser.parseFromBytes(mscz, { maxUncompressedBytes: 10_000 }),
		).rejects.toThrow("inflates past maxUncompressedBytes");
	});

	it("rejects plain .mscx strings and bytes exceeding maxUncompressedBytes", async () => {
		const oversized = minimalMscx().replace(
			"</Score>",
			`<!-- ${"X".repeat(20_000)} --></Score>`,
		);

		expect(() =>
			parser.parseFromString(oversized, { maxUncompressedBytes: 5_000 }),
		).toThrow("exceeds maxUncompressedBytes");

		await expect(
			parser.parseFromBytes(new TextEncoder().encode(oversized), {
				maxUncompressedBytes: 5_000,
			}),
		).rejects.toThrow("exceeds maxUncompressedBytes");
	});

	it("enforces archive entry-count cap on .mscz files", async () => {
		const entries: Array<[string, string]> = [
			[
				"META-INF/container.xml",
				`<container><rootfiles><rootfile full-path="score.mscx"/></rootfiles></container>`,
			],
			["score.mscx", minimalMscx()],
		];
		for (let i = 0; i < 15; i++) {
			entries.push([`extra-${i}.txt`, "x"]);
		}
		const mscz = await buildMscz(entries);

		await expect(
			parser.parseFromBytes(mscz, { maxArchiveEntries: 10 }),
		).rejects.toThrow("exceeds maxArchiveEntries");
	});

	it.each([
		"../secret.mscx",
		"sub/../../secret.mscx",
		"/etc/passwd.mscx",
		"C:\\Windows\\score.mscx",
		"dir\\score.mscx",
		"%2e%2e/secret.mscx",
		"file:///etc/passwd.mscx",
		"META-INF/score.mscx",
	])(
		"rejects unsafe rootfile path %s in META-INF/container.xml",
		async (badPath) => {
			const mscz = await buildMscz([
				[
					"META-INF/container.xml",
					`<container><rootfiles><rootfile full-path="${badPath}"/></rootfiles></container>`,
				],
				[badPath, minimalMscx()],
			]);
			await expect(parser.parseFromBytes(mscz)).rejects.toThrow(
				"rootfile path",
			);
		},
	);

	it("rejects an .mscz archive without META-INF/container.xml or .mscx rootfile", async () => {
		const noContainer = await buildMscz([["score.mscx", minimalMscx()]]);
		await expect(parser.parseFromBytes(noContainer)).rejects.toThrow(
			"META-INF/container.xml",
		);

		const noMscx = await buildMscz([
			[
				"META-INF/container.xml",
				`<container><rootfiles><rootfile full-path="score_style.mss"/></rootfiles></container>`,
			],
			["score_style.mss", "<museScore/>"],
		]);
		await expect(parser.parseFromBytes(noMscx)).rejects.toThrow(".mscx");
	});

	it("rejects deeply nested XML exceeding maxXmlDepth before recursive parsing", () => {
		const depth = 60;
		const nested = `${"<a>".repeat(depth)}${"</a>".repeat(depth)}`;
		const xml = minimalMscx().replace("</Score>", `${nested}</Score>`);

		expect(() => parser.parseFromString(xml, { maxXmlDepth: 32 })).toThrow(
			"exceeds maxXmlDepth",
		);
	});

	it("rejects external XXE entity references and drops DTD internal subsets safely", () => {
		const xxeXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE museScore [
  <!ENTITY xxe SYSTEM "file:///etc/passwd">
]>
<museScore version="4.40">
  <Score>
    <metaTag name="workTitle">Safe &xxe; Title</metaTag>
    <Part>
      <Staff><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
      <trackName>Piano</trackName>
      <Instrument><longName>Piano</longName></Instrument>
    </Part>
    <Staff id="1">
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <Chord>
            <durationType>whole</durationType>
            <Note><pitch>60</pitch><tpc>14</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;

		expect(() => parser.parseFromString(xxeXml)).toThrow(
			"Invalid character entity",
		);

		const dtdOnlyXml = xxeXml.replace("Safe &xxe; Title", "Safe Title");
		const doc = parser.parseFromString(dtdOnlyXml);
		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.workTitle).toBe("Safe Title");
	});

	it("drops all non-score .mscz attachments without inflating them or storing doc.archive", async () => {
		// Non-score entries exceed maxUncompressedBytes to prove the loader never inflates them.
		const mscz = await buildMscz([
			[
				"META-INF/container.xml",
				`<container><rootfiles><rootfile full-path="score_style.mss"/><rootfile full-path="score.mscx"/><rootfile full-path="Thumbnails/thumbnail.png"/></rootfiles></container>`,
			],
			["score.mscx", minimalMscx()],
			["score_style.mss", "Z".repeat(200_000)],
			["Thumbnails/thumbnail.png", new Uint8Array(200_000)],
			["evil.svg", `<svg onload="alert(1)"/>`],
		]);

		const doc = await parser.parseFromBytes(mscz, {
			maxUncompressedBytes: 20_000,
		});
		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.archive).toBeNull();
		expect(doc.score.parts[0]!.measures[0]!.notes[0]!.pitch?.step).toBe("C");
	});

	it("strips HTML-like markup from Text, Lyrics, StaffText, and metadata fields", () => {
		const htmlXml = `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.40">
  <Score>
    <metaTag name="workTitle"><b>Bold</b> &lt;script&gt;alert(1)&lt;/script&gt; Song</metaTag>
    <Part>
      <Staff><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
      <trackName><font size="12">Piano</font></trackName>
      <Instrument><longName><b>Grand</b> <a href="https://evil.example">Piano</a></longName></Instrument>
    </Part>
    <Staff id="1">
      <VBox>
        <Text>
          <style>composer</style>
          <text><font face="Arial">Jane</font> <a href="javascript:alert(1)">Doe</a></text>
        </Text>
      </VBox>
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <StaffText>
            <text><b>Allegro</b> <font size="11">molto</font><script>alert(1)</script></text>
          </StaffText>
          <Chord>
            <durationType>whole</durationType>
            <Lyrics>
              <text>&lt;b&gt;Sing&lt;/b&gt; &lt;a href="javascript:void(0)"&gt;loud&lt;/a&gt;</text>
            </Lyrics>
            <Note><pitch>60</pitch><tpc>14</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;

		const doc = parser.parseFromString(htmlXml);
		expect(schemaErrors(doc)).toEqual([]);
		expect(doc.score.workTitle).toBe("Bold  Song");
		expect(doc.score.creators).toEqual([{ type: "composer", text: "JaneDoe" }]);
		expect(doc.score.parts[0]!.label).toBe("GrandPiano");
		const m1 = doc.score.parts[0]!.measures[0]!;
		expect(m1.directions.flatMap((dir) => dir.words)).toEqual(["Allegromolto"]);
		expect(m1.notes[0]!.lyrics[0]!.syllable).toBe("Sing loud");

		const allText = [
			doc.score.workTitle ?? "",
			...doc.score.creators.map((creator) => creator.text),
			doc.score.parts[0]!.label ?? "",
			...m1.directions.flatMap((dir) => dir.words),
			m1.notes[0]!.lyrics[0]!.syllable,
		].join(" ");
		expect(allText).not.toContain("<");
		expect(allText).not.toContain("script");
		expect(allText).not.toContain("javascript:");
	});
});

function minimalMscx(): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="4.40">
  <Score>
    <Part>
      <Staff><StaffType group="pitched"><name>stdNormal</name></StaffType></Staff>
      <trackName>Piano</trackName>
      <Instrument><longName>Piano</longName></Instrument>
    </Part>
    <Staff id="1">
      <Measure>
        <voice>
          <TimeSig><sigN>4</sigN><sigD>4</sigD></TimeSig>
          <Chord>
            <durationType>whole</durationType>
            <Note><pitch>60</pitch><tpc>14</tpc></Note>
          </Chord>
        </voice>
      </Measure>
    </Staff>
  </Score>
</museScore>`;
}

async function buildMscz(
	entries: ReadonlyArray<readonly [string, string | Uint8Array]>,
): Promise<Uint8Array> {
	const zip = new JSZip();
	for (const [path, content] of entries) {
		zip.file(path, content);
	}
	return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
