import type { MArchive } from "./m-archive";
import { descendants, type MElement } from "./m-element";
import { MHistory } from "./m-history";
import { MMutation } from "./m-mutation";
import { Score } from "./score";
import { assertXmlDeclaration, isSafeDoctype } from "./xml-syntax";

/** A parsed document: the root element plus the XML declaration, doctype, and optional `.mxl` archive. */
export class MDocument {
	private _history: MHistory | null = null;
	/**
	 * Throws if `declaration` holds anything but valid `version`, `encoding`,
	 * and `standalone` values, or if `doctype` is not a plain external-ID
	 * doctype body such as `score-partwise PUBLIC "id" "uri"`.
	 */
	constructor(
		readonly root: MElement,
		readonly declaration: Readonly<Record<string, string>> | null = null,
		readonly doctype: string | null = null,
		readonly archive: MArchive | null = null,
	) {
		if (declaration) {
			assertXmlDeclaration(declaration);
		}
		if (doctype !== null && !isSafeDoctype(doctype)) {
			throw new Error(`mdom: unsupported doctype: ${JSON.stringify(doctype)}`);
		}
		MMutation.register(root, descendants(root));
		if (declaration) {
			Object.freeze(declaration);
		}
	}

	/** Enable transaction-only editing and access this document's undo/redo history. */
	get history(): MHistory {
		this._history ??= new MHistory(this.root);
		return this._history;
	}

	/**
	 * An empty `<score-partwise>` scaffold carrying the XML declaration, doctype,
	 * and `version` so serialization produces a real MusicXML file. Add at least
	 * one part with a measure (e.g. `doc.score.addPart().addMeasure()`) to reach a
	 * DTD-valid document, `<score-partwise>` requires `part-list` plus `part+`.
	 */
	static empty(): MDocument {
		const score = new Score();
		score.setAttribute("version", "4.0");
		return new MDocument(
			score,
			{ version: "1.0", encoding: "UTF-8" },
			'score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd"',
		);
	}

	/** The root as a {@link Score}. Throws when the root is something else. */
	get score(): Score {
		if (!(this.root instanceof Score)) {
			throw new Error(
				`mdom: expected a <score-partwise> root, got <${this.root.tag}>`,
			);
		}
		return this.root;
	}
}
