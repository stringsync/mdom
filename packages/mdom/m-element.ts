import { MMutation } from "./m-mutation";
import { MNode, required } from "./m-node";
import { MText } from "./m-text";
import { assertXmlName } from "./xml-syntax";

type Ctor<T> = new (...args: never[]) => T;

let appendAll: (parent: MElement, children: readonly MNode[]) => void;
let initParsed: (
	element: MElement,
	attributes: Readonly<Record<string, string>> | undefined,
	children: MNode[],
) => void;
let onPublishChildren: ((children: readonly MNode[]) => void) | null = null;

/**
 * Append nodes in order, as if by {@link MElement.append} on each, publishing
 * the parent's frozen children once instead of copying them per child. For
 * construction of wide child lists (parsing, GPIF tables), where appending one
 * at a time copies the growing list quadratically. Internal: not exported from
 * the package.
 */
export function appendChildren(
	parent: MElement,
	children: readonly MNode[],
): void {
	appendAll(parent, children);
}

/**
 * Count the child references published by {@link MElement} while `run` executes,
 * filtering with `counts` when given. Internal: not exported from the package.
 */
export function countPublishedChildren(
	run: () => void,
	counts: (children: readonly MNode[]) => boolean = () => true,
): number {
	let copied = 0;
	const previous = onPublishChildren;
	onPublishChildren = (children) => {
		if (counts(children)) {
			copied += children.length;
		}
		previous?.(children);
	};
	try {
		run();
	} finally {
		onPublishChildren = previous;
	}
	return copied;
}

/** An element: a tag with attributes, child nodes, and the tree-query axes. */
export class MElement extends MNode {
	static {
		appendAll = (parent, children) => parent.appendAll(children);
		initParsed = (element, attributes, children) =>
			element.initParsed(attributes, children);
	}

	private attrs: Record<string, string> = Object.create(null);
	private _children: readonly MNode[] = Object.freeze([]);

	/** Throws if `tag` is not a valid XML name. */
	constructor(readonly tag: string) {
		super();
		assertXmlName(tag, "element");
	}

	/** This element's child nodes. */
	get children(): readonly MNode[] {
		return this._children;
	}

	/** Leaf text content. First text node only, value elements hold exactly one. */
	get text(): string | null {
		for (const node of this._children) {
			if (node instanceof MText) {
				return node.value;
			}
		}
		return null;
	}

	/**
	 * Set leaf text content, reusing the existing text node so its position is
	 * kept (value elements hold exactly one); appends one when there is none. The
	 * in-place counterpart to {@link text}, how an edit rewrites a `<duration>`.
	 */
	setText(value: string): void {
		for (const node of this._children) {
			if (node instanceof MText) {
				node.value = value;
				return;
			}
		}
		this.append(new MText(value));
	}

	/** A copy of this element's attributes. */
	get attributes(): Record<string, string> {
		return Object.assign(Object.create(null), this.attrs);
	}

	/** An attribute's value, or null when unset. */
	getAttribute(name: string): string | null {
		return this.attrs[name] ?? null;
	}

	/** Set an attribute. Throws if `name` is not a valid XML name. */
	setAttribute(name: string, value: string): void {
		assertXmlName(name, "attribute");
		const entries = Object.entries(this.attrs);
		const index = entries.findIndex(([key]) => key === name);
		if (index < 0) {
			entries.push([name, value]);
		} else {
			entries[index] = [name, value];
		}
		this.setAttributes(entries);
	}

	/** Remove an attribute, if present. */
	removeAttribute(name: string): void {
		this.setAttributes(
			Object.entries(this.attrs).filter(([key]) => key !== name),
		);
	}

	private setAttributes(entries: [string, string][]): void {
		// Flat pairs compare by value, including order, without serializing XML.
		MMutation.set(
			this,
			"attributes",
			Object.entries(this.attrs).flat(),
			entries.flat(),
			(value) => {
				const attrs: Record<string, string> = Object.create(null);
				for (let i = 0; i < value.length; i += 2) {
					attrs[required(value[i], "attribute name")] = required(
						value[i + 1],
						"attribute value",
					);
				}
				this.attrs = attrs;
			},
		);
	}

	/** Append a child, detaching it from its previous parent. */
	append(child: MNode): void {
		this.insertBefore(child, null);
	}

	private initParsed(
		attributes: Readonly<Record<string, string>> | undefined,
		children: MNode[],
	): void {
		if (attributes) {
			const attrs: Record<string, string> = Object.create(null);
			for (const [name, value] of Object.entries(attributes)) {
				assertXmlName(name, "attribute");
				attrs[name] = value;
			}
			this.attrs = attrs;
		}
		if (children.length > 0) {
			const frozen = Object.freeze(children);
			onPublishChildren?.(frozen);
			this._children = frozen;
			for (const child of children) {
				this.linkParsedChild(child, this);
			}
		}
	}

	private appendAll(children: readonly MNode[]): void {
		if (children.length === 0) {
			return;
		}
		// Attached or repeated nodes move as they would one append at a time.
		if (
			new Set(children).size !== children.length ||
			children.some((child) => child.parent)
		) {
			for (const child of children) {
				this.append(child);
			}
			return;
		}
		// A detached node can only contain this element by being its top ancestor.
		const ancestors = new Set<MNode>();
		for (
			let ancestor: MNode | null = this;
			ancestor;
			ancestor = ancestor.parent
		) {
			ancestors.add(ancestor);
		}
		if (children.some((child) => ancestors.has(child))) {
			throw new Error("mdom: a node cannot contain itself");
		}
		MMutation.adopt(this, children.flatMap(descendants));
		this.setChildren([...this._children, ...children]);
		for (const child of children) {
			this.reparent(child, this);
		}
	}

	/** Remove a direct child, clearing its parent link. */
	removeChild(child: MNode): void {
		MMutation.assertWritable(this);
		if (this._children.includes(child)) {
			this.setChildren(this._children.filter((node) => node !== child));
			this.reparent(child, null);
		}
	}

	/** Insert a child before a reference, or append when the reference is null. */
	insertBefore(child: MNode, ref: MNode | null): void {
		if (ref !== null && !this._children.includes(ref)) {
			throw new Error("mdom: insertBefore reference is not a child");
		}
		this.prepareChild(child);
		if (child === ref) {
			return;
		}
		child.remove();
		const children = [...this._children];
		children.splice(
			ref === null ? children.length : children.indexOf(ref),
			0,
			child,
		);
		this.setChildren(children);
		this.reparent(child, this);
	}

	/** Replace a direct child, preserving the position among remaining siblings. */
	replaceChild(child: MNode, replacement: MNode): void {
		if (!this._children.includes(child)) {
			throw new Error("mdom: replaceChild target is not a child");
		}
		this.prepareChild(replacement);
		if (child === replacement) {
			return;
		}
		replacement.remove();
		const children = [...this._children];
		children[children.indexOf(child)] = replacement;
		this.setChildren(children);
		this.reparent(child, null);
		this.reparent(replacement, this);
	}

	private setChildren(children: readonly MNode[]): void {
		const frozen = Object.freeze(children);
		onPublishChildren?.(frozen);
		MMutation.set(this, "children", this._children, frozen, (value) => {
			this._children = value;
		});
	}

	private prepareChild(child: MNode): void {
		let ancestor: MNode | null = this;
		while (ancestor) {
			if (ancestor === child) {
				throw new Error("mdom: a node cannot contain itself");
			}
			ancestor = ancestor.parent;
		}
		MMutation.adopt(this, descendants(child));
	}

	/**
	 * Nearest ancestor (or self) of the given type, or null. Upward axis of the
	 * query engine, `closest(Part)` climbs the parent chain. Paired with
	 * {@link childrenOfType} (the typed downward view), it resolves relationships
	 * that aren't tree-shaped (slurs/ties/beams), which the typed nodes build on.
	 */
	closest<T extends MElement>(type: Ctor<T>): T | null {
		if (this instanceof type) {
			return this;
		}
		let cur = this.parent;
		while (cur) {
			if (cur instanceof type) {
				return cur;
			}
			cur = cur.parent;
		}
		return null;
	}

	/** Direct children that are instances of `type`. */
	childrenOfType<T extends MElement>(type: Ctor<T>): T[] {
		return this._children.filter((k): k is T => k instanceof type);
	}

	/** First direct child element with this tag, or null. */
	child(tag: string): MElement | null {
		for (const node of this._children) {
			if (node instanceof MElement && node.tag === tag) {
				return node;
			}
		}
		return null;
	}

	/** All direct child elements with this tag. */
	childrenNamed(tag: string): MElement[] {
		return this._children.filter(
			(k): k is MElement => k instanceof MElement && k.tag === tag,
		);
	}
}

/** Enumerate a subtree, including its root, for document ownership checks. */
export function descendants(node: MNode): MNode[] {
	const nodes = [node];
	for (let i = 0; i < nodes.length; i++) {
		const current = nodes[i];
		if (current instanceof MElement) {
			nodes.push(...current.children);
		}
	}
	return nodes;
}

/**
 * Populate a freshly parsed element's attributes and children before the tree
 * belongs to any document. Avoids per-level subtree adoption walks and unused
 * mutation stamps during XML/GPIF parsing. Internal: not exported from the
 * package.
 */
export function initializeParsedElement(
	element: MElement,
	attributes: Readonly<Record<string, string>> | undefined,
	children: MNode[],
): void {
	initParsed(element, attributes, children);
}
