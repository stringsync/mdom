import { extname, resolve } from "node:path";
import {
	type AbcOptions,
	AbcParser,
	type AlphaTexOptions,
	AlphaTexParser,
	type ChordProOptions,
	ChordProParser,
	type GuitarProOptions,
	GuitarProParser,
	GuitarProSerializer,
	MDOMParser,
	type MDocument,
	type MuseScoreOptions,
	MuseScoreParser,
	MusicXMLSerializer,
	MXLSerializer,
} from "@stringsync/mdom";
import { ConsoleLogger, type Logger } from "core/log";
import { NodeFs } from "core/system";
import { NodeScoreFiles } from "./node-score-files";
import type { ScoreFiles } from "./score-files";

export interface ConvertOptions {
	input: string;
	output: string;
	/** The directory where the CLI was invoked, before it changed to the repository root. */
	cwd: string;
	force?: boolean;
	omitUnsupported?: boolean;
	files?: ScoreFiles;
	log?: Logger;
}

/** Converts a score between MusicXML, compressed MusicXML, and Guitar Pro 7/8, and reads Guitar Pro 3-6, ABC, ChordPro, alphaTex, and MuseScore 3-4. */
export async function convert(opts: ConvertOptions): Promise<void> {
	const input = resolve(opts.cwd, opts.input);
	const output = resolve(opts.cwd, opts.output);
	if (input === output) {
		throw new Error("Input and output must be different paths");
	}
	const source = formatOf(input);
	const target = formatOf(output);
	const files = opts.files ?? new NodeScoreFiles(new NodeFs());
	const log = opts.log ?? new ConsoleLogger();
	const formatOpts: GuitarProOptions &
		AbcOptions &
		ChordProOptions &
		AlphaTexOptions &
		MuseScoreOptions = {
		unsupported: opts.omitUnsupported ? "omit" : "error",
	};
	const doc = await parse(await files.read(input), source, formatOpts);
	if (doc.root.tag !== "score-partwise") {
		throw new Error(
			`Expected a score-partwise document, got <${doc.root.tag}>`,
		);
	}
	const bytes = await serialize(doc, target, formatOpts);
	await files.write(output, bytes, { overwrite: opts.force ?? false });
	log.info(`wrote ${output}`);
}

type Format =
	| "musicxml"
	| "mxl"
	| "gp"
	| "gpx"
	| "gp3-5"
	| "abc"
	| "chordpro"
	| "atex"
	| "mscz"
	| "mscx";

function formatOf(path: string): Format {
	switch (extname(path).toLowerCase()) {
		case ".xml":
		case ".musicxml":
			return "musicxml";
		case ".mxl":
			return "mxl";
		case ".gp":
			return "gp";
		case ".gpx":
			return "gpx";
		case ".gp3":
		case ".gp4":
		case ".gp5":
			return "gp3-5";
		case ".abc":
			return "abc";
		case ".cho":
		case ".chopro":
		case ".crd":
			return "chordpro";
		case ".atex":
			return "atex";
		case ".mscz":
			return "mscz";
		case ".mscx":
			return "mscx";
		default:
			throw new Error(
				`Unsupported score extension: ${extname(path) || "(none)"}. Use .musicxml, .xml, .mxl or .gp (Guitar Pro 7/8); .gpx (Guitar Pro 6), .gp3/.gp4/.gp5 (Guitar Pro 3-5), .abc (ABC notation), .cho/.chopro/.crd (ChordPro), .atex (alphaTex), and .mscz/.mscx (MuseScore 3-4) are input only.`,
			);
	}
}

async function parse(
	bytes: Uint8Array<ArrayBuffer>,
	format: Format,
	opts: GuitarProOptions &
		AbcOptions &
		ChordProOptions &
		AlphaTexOptions &
		MuseScoreOptions,
): Promise<MDocument> {
	switch (format) {
		case "musicxml":
			return new MDOMParser().parseFromString(
				new TextDecoder("utf-8", { fatal: true }).decode(bytes),
			);
		case "mxl":
			return new MDOMParser().parseFromBlob(new Blob([bytes]));
		case "gp":
		case "gpx":
		case "gp3-5":
			return new GuitarProParser().parseFromBytes(bytes, opts);
		case "abc":
			return new AbcParser().parseFromBytes(bytes, opts);
		case "chordpro":
			return new ChordProParser().parseFromBytes(bytes, opts);
		case "atex":
			return new AlphaTexParser().parseFromBytes(bytes, opts);
		case "mscz":
		case "mscx":
			return new MuseScoreParser().parseFromBytes(bytes, opts);
	}
}

async function serialize(
	doc: MDocument,
	format: Format,
	opts: GuitarProOptions,
): Promise<Uint8Array> {
	switch (format) {
		case "musicxml":
			return new TextEncoder().encode(
				new MusicXMLSerializer().serializeToString(doc),
			);
		case "mxl":
			return new Uint8Array(
				await (await new MXLSerializer().serializeToBlob(doc)).arrayBuffer(),
			);
		case "gp":
			return new GuitarProSerializer().serializeToBytes(doc, opts);
		case "gpx":
			throw new Error("Writing .gpx (Guitar Pro 6) is not supported; use .gp");
		case "gp3-5":
			throw new Error(
				"Writing .gp3, .gp4 or .gp5 (Guitar Pro 3-5) is not supported; use .gp",
			);
		case "abc":
			throw new Error(
				"Writing .abc (ABC notation) is not supported; use .musicxml, .mxl, or .gp",
			);
		case "chordpro":
			throw new Error(
				"Writing .cho, .chopro or .crd (ChordPro) is not supported; ChordPro is input only",
			);
		case "atex":
			throw new Error(
				"Writing .atex (alphaTex) is not supported; alphaTex is input only",
			);
		case "mscz":
		case "mscx":
			throw new Error(
				`Writing .${format} (MuseScore) is not supported; use .musicxml, .mxl, or .gp`,
			);
	}
}
