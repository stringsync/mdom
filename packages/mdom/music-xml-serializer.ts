import { MCData } from "./m-cdata";
import type { MDocument } from "./m-document";
import { MElement } from "./m-element";
import type { MNode } from "./m-node";
import { MText } from "./m-text";
import {
	assertXmlDepth,
	DEFAULT_MAX_XML_DEPTH,
	escapeXmlAttribute,
	escapeXmlCData,
	escapeXmlText,
} from "./xml-syntax";

const INDENT = "  ";

/** Options for {@link MusicXMLSerializer}. */
export interface SerializeOptions {
	/** Maximum allowed XML element nesting depth. Defaults to {@link DEFAULT_MAX_XML_DEPTH}. */
	maxDepth?: number;
}

/**
 * Serializes an {@link MDocument} back to a MusicXML string. The output is
 * always well-formed XML whose structure matches the tree exactly: every text,
 * attribute, and CDATA value is escaped, so no string held in the document can
 * become markup. Throws if a value holds a character XML cannot represent.
 */
export class MusicXMLSerializer {
	serializeToString(doc: MDocument, opts: SerializeOptions = {}): string {
		const maxDepth = opts.maxDepth ?? DEFAULT_MAX_XML_DEPTH;
		const lines: string[] = [];
		if (doc.declaration) {
			const declaration =
				"encoding" in doc.declaration
					? { ...doc.declaration, encoding: "UTF-8" }
					: doc.declaration;
			lines.push(`<?xml${this.attributes(declaration)}?>`);
		}
		if (doc.doctype) {
			lines.push(`<!DOCTYPE ${doc.doctype}>`);
		}
		lines.push(this.element(doc.root, 0, maxDepth));
		return lines.join("\n");
	}

	private element(element: MElement, depth: number, maxDepth: number): string {
		assertXmlDepth(depth, maxDepth);
		const open = `<${element.tag}${this.attributes(element.attributes)}`;
		const children = element.children;
		if (
			children.length === 0 &&
			element.getAttribute("xml:space") !== "preserve"
		) {
			return `${open}/>`;
		}
		// Indentation is whitespace a parser reads back as text, so it is only
		// added between child elements, never beside text or CDATA.
		const indented = children.every((child) => child instanceof MElement);
		const body = children
			.map((child) => this.child(child, depth + 1, maxDepth, indented))
			.join("");
		const close = indented ? `\n${INDENT.repeat(depth)}` : "";
		return `${open}>${body}${close}</${element.tag}>`;
	}

	private child(
		node: MNode,
		depth: number,
		maxDepth: number,
		indented: boolean,
	): string {
		if (node instanceof MText) {
			return escapeXmlText(node.value);
		}
		if (node instanceof MCData) {
			return escapeXmlCData(node.value);
		}
		const element = this.element(node as MElement, depth, maxDepth);
		return indented ? `\n${INDENT.repeat(depth)}${element}` : element;
	}

	private attributes(attributes: Readonly<Record<string, string>>): string {
		return Object.entries(attributes)
			.map(([name, value]) => ` ${name}="${escapeXmlAttribute(value)}"`)
			.join("");
	}
}
