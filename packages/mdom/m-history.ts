import type { Resource } from "core/disposable";
import { Dispatcher, type Events } from "core/events";
import { MElement } from "./m-element";
import { MMutation } from "./m-mutation";
import type { MNode } from "./m-node";
import { memo, stampOf } from "./read-cache";

/** One measure touched by a history edit, undo, or redo. */
export interface MHistoryAffectedMeasure {
	readonly partId: string;
	readonly measureIndex: number;
}

/** A committed edit, undo, or redo. History state is already updated when delivered. */
export interface MHistoryChange {
	readonly kind: "edit" | "undo" | "redo";
	readonly label: string;
	/** Stable revision ID for the document state after this change. */
	readonly stepId: number;
	/** Part IDs touched by this step, deduplicated in score order. */
	readonly affectedParts: readonly string[];
	/** Measures touched by this step, deduplicated and ordered by part then measure index. */
	readonly affectedMeasures: readonly MHistoryAffectedMeasure[];
	/** True when score-level structure, defaults, part-list, or metadata changed. */
	readonly wholeScore: boolean;
}

/** Synchronous, named edits that retain the original document and node objects. */
export class MHistory implements Resource {
	private past: Step[] = [];
	private future: Step[] = [];
	private baseStepId = 0;
	private nextStepId = 1;
	private dispatcher = new Dispatcher<{ change: MHistoryChange }>();
	readonly events: Events<{ change: MHistoryChange }> = this.dispatcher.events;

	/** Access through `doc.history`; a document has one history. */
	constructor(private readonly root: MElement) {
		MMutation.enable(root);
	}

	get canUndo(): boolean {
		return this.past.length > 0;
	}
	get canRedo(): boolean {
		return this.future.length > 0;
	}
	get undoLabel(): string | null {
		return this.past.at(-1)?.label ?? null;
	}
	get redoLabel(): string | null {
		return this.future.at(-1)?.label ?? null;
	}
	/** Stable revision ID for the current document state. */
	get stepId(): number {
		return this.past.at(-1)?.stepId ?? this.baseStepId;
	}
	/** Number of steps available to undo (current step depth from baseline). */
	get undoCount(): number {
		return this.past.length;
	}
	/** Number of steps available to redo. */
	get redoCount(): number {
		return this.future.length;
	}

	/** Commit one step, or restore all mutations and rethrow if the callback fails. */
	edit<T>(
		label: string,
		operation: () => T extends PromiseLike<unknown> ? never : T,
	): T {
		MMutation.assertIdle();
		if (
			Object.prototype.toString.call(operation) === "[object AsyncFunction]"
		) {
			throw new Error("mdom: transaction callbacks must be synchronous");
		}
		const mutation = new MMutation(this.root);
		const result = mutation.run(operation);
		if (mutation.commit()) {
			const stepId = this.nextStepId++;
			const summary = summarizeMutation(this.root, mutation);
			this.past.push({ label, stepId, mutation, summary });
			this.future = [];
			this.notify("edit", label, summary);
		}
		return result;
	}

	/** Undo the latest step. Returns false when there is nothing to undo. */
	undo(): boolean {
		MMutation.assertIdle();
		const step = this.past.pop();
		if (!step) {
			return false;
		}
		step.mutation.restore("before");
		this.future.push(step);
		this.notify("undo", step.label, step.summary);
		return true;
	}

	/** Redo the latest undone step. Returns false when there is nothing to redo. */
	redo(): boolean {
		MMutation.assertIdle();
		const step = this.future.pop();
		if (!step) {
			return false;
		}
		step.mutation.restore("after");
		this.past.push(step);
		this.notify("redo", step.label, step.summary);
		return true;
	}

	/** Release retained steps and listeners. The history remains usable and enabled. */
	dispose(): void {
		MMutation.assertIdle();
		this.baseStepId = this.stepId;
		this.past = [];
		this.future = [];
		this.dispatcher.dispose();
	}

	private notify(
		kind: MHistoryChange["kind"],
		label: string,
		summary: MHistorySummary,
	): void {
		MMutation.notify(() =>
			this.dispatcher.dispatch(
				"change",
				Object.freeze({
					kind,
					label,
					stepId: this.stepId,
					affectedParts: summary.affectedParts,
					affectedMeasures: summary.affectedMeasures,
					wholeScore: summary.wholeScore,
				}),
			),
		);
	}
}

interface MHistorySummary {
	readonly affectedParts: readonly string[];
	readonly affectedMeasures: readonly MHistoryAffectedMeasure[];
	readonly wholeScore: boolean;
}

interface Step {
	label: string;
	stepId: number;
	mutation: MMutation;
	summary: MHistorySummary;
}

const EMPTY_PARTS: readonly string[] = Object.freeze([]);
const EMPTY_MEASURES: readonly MHistoryAffectedMeasure[] = Object.freeze([]);
const EMPTY_SUMMARY: MHistorySummary = Object.freeze({
	affectedParts: EMPTY_PARTS,
	affectedMeasures: EMPTY_MEASURES,
	wholeScore: false,
});

function summarizeMutation(
	root: MElement,
	mutation: MMutation,
): MHistorySummary {
	const entries = mutation.effectiveChanges();
	if (entries.length === 0) {
		return EMPTY_SUMMARY;
	}

	const parentOn = (node: MNode, side: "before" | "after"): MElement | null =>
		side === "after" ? node.parent : mutation.beforeParent(node);

	const childrenOn = (
		element: MElement,
		side: "before" | "after",
	): readonly MNode[] =>
		side === "after" ? element.children : mutation.beforeChildren(element);

	const attrOn = (
		element: MElement,
		name: string,
		side: "before" | "after",
	): string | null => {
		if (side === "after") {
			return element.getAttribute(name);
		}
		const before = mutation.beforeAttributes(element);
		if (!before) {
			return element.getAttribute(name);
		}
		for (let i = 0; i < before.length; i += 2) {
			if (before[i] === name) {
				return before[i + 1] ?? null;
			}
		}
		return null;
	};

	if (root.tag !== "score-partwise") {
		for (const { node } of entries) {
			if (
				isAttachedTo(node, root, parentOn, "before") ||
				isAttachedTo(node, root, parentOn, "after")
			) {
				return Object.freeze({
					affectedParts: EMPTY_PARTS,
					affectedMeasures: EMPTY_MEASURES,
					wholeScore: true,
				});
			}
		}
		return EMPTY_SUMMARY;
	}

	let wholeScore = false;
	const partIds = new Set<string>();
	const measureMap = new Map<string, Set<number>>();
	const diffedParts = new Set<MElement>();
	let beforeMeasureMaps: Map<MElement, Map<MElement, number>> | null = null;

	const addPart = (partId: string | null) => {
		if (partId !== null) {
			partIds.add(partId);
		} else {
			wholeScore = true;
		}
	};

	const addMeasure = (partId: string | null, measureIndex: number) => {
		if (partId === null || measureIndex < 0) {
			wholeScore = true;
			return;
		}
		partIds.add(partId);
		let set = measureMap.get(partId);
		if (!set) {
			set = new Set();
			measureMap.set(partId, set);
		}
		set.add(measureIndex);
	};

	const measureIndexOn = (
		part: MElement,
		measure: MElement,
		side: "before" | "after",
	): number => {
		if (side === "after" || !mutation.hasFieldChange(part, "children")) {
			return cachedMeasureIndex(part, measure);
		}
		beforeMeasureMaps ??= new Map();
		let map = beforeMeasureMaps.get(part);
		if (!map) {
			map = buildMeasureIndexMap(childrenOn(part, "before"));
			beforeMeasureMaps.set(part, map);
		}
		return map.get(measure) ?? -1;
	};

	const diffScoreParts = () => {
		const beforeParts = elementsNamed(childrenOn(root, "before"), "part");
		const afterParts = elementsNamed(childrenOn(root, "after"), "part");
		const beforeIndex = indexMap(beforeParts);
		const afterIndex = indexMap(afterParts);
		for (let i = 0; i < beforeParts.length; i++) {
			const part = beforeParts[i]!;
			if (afterIndex.get(part) !== i) {
				addPart(attrOn(part, "id", "before"));
			}
		}
		for (let i = 0; i < afterParts.length; i++) {
			const part = afterParts[i]!;
			if (beforeIndex.get(part) !== i) {
				addPart(attrOn(part, "id", "after"));
			}
		}
	};

	const diffPartChildren = (part: MElement) => {
		const beforeChildren = childrenOn(part, "before");
		const afterChildren = childrenOn(part, "after");
		const beforeNonMeasure = nonMeasureElements(beforeChildren);
		const afterNonMeasure = nonMeasureElements(afterChildren);
		if (
			beforeNonMeasure.length !== afterNonMeasure.length ||
			beforeNonMeasure.some((el, i) => el !== afterNonMeasure[i])
		) {
			wholeScore = true;
		}
		const beforeMeasures = elementsNamed(beforeChildren, "measure");
		const afterMeasures = elementsNamed(afterChildren, "measure");
		const beforeIndex = indexMap(beforeMeasures);
		const afterIndex = indexMap(afterMeasures);
		const beforePartId = attrOn(part, "id", "before");
		const afterPartId = attrOn(part, "id", "after");
		let foundMeasure = false;
		for (let i = 0; i < beforeMeasures.length; i++) {
			const measure = beforeMeasures[i]!;
			if (afterIndex.get(measure) !== i) {
				addMeasure(beforePartId, i);
				foundMeasure = true;
			}
		}
		for (let i = 0; i < afterMeasures.length; i++) {
			const measure = afterMeasures[i]!;
			if (beforeIndex.get(measure) !== i) {
				addMeasure(afterPartId, i);
				foundMeasure = true;
			}
		}
		if (!foundMeasure) {
			addPart(afterPartId ?? beforePartId);
		}
	};

	const inspectSide = (
		node: MNode,
		fields: readonly string[],
		side: "before" | "after",
	) => {
		let top: MNode = node;
		let second: MNode | null = null;
		while (true) {
			const parent = parentOn(top, side);
			if (parent === null) {
				return;
			}
			if (parent === root) {
				break;
			}
			second = top;
			top = parent;
		}
		if (!(top instanceof MElement) || top.tag !== "part") {
			wholeScore = true;
			if (
				top instanceof MElement &&
				top.tag === "part-list" &&
				second instanceof MElement &&
				second.tag === "score-part"
			) {
				const id = attrOn(second, "id", side);
				if (id !== null) {
					partIds.add(id);
				}
			}
			return;
		}
		if (second === null) {
			for (const field of fields) {
				if (field === "children") {
					if (!diffedParts.has(top)) {
						diffedParts.add(top);
						diffPartChildren(top);
					}
				} else if (field === "attributes") {
					addPart(attrOn(top, "id", side));
					wholeScore = true;
				} else {
					addPart(attrOn(top, "id", side));
				}
			}
			return;
		}
		if (second instanceof MElement && second.tag === "measure") {
			addMeasure(attrOn(top, "id", side), measureIndexOn(top, second, side));
			return;
		}
		addPart(attrOn(top, "id", side));
		wholeScore = true;
	};

	for (const { node, fields } of entries) {
		if (node === root) {
			wholeScore = true;
			if (fields.includes("children")) {
				diffScoreParts();
			}
			continue;
		}
		inspectSide(node, fields, "before");
		inspectSide(node, fields, "after");
	}

	let affectedParts: readonly string[];
	if (partIds.size === 0) {
		affectedParts = EMPTY_PARTS;
	} else if (partIds.size === 1) {
		affectedParts = Object.freeze([...partIds]);
	} else {
		const order = buildPartOrder(root, childrenOn, attrOn);
		affectedParts = Object.freeze(
			[...partIds].sort((leftId, rightId) => {
				const left = order.get(leftId) ?? Number.POSITIVE_INFINITY;
				const right = order.get(rightId) ?? Number.POSITIVE_INFINITY;
				if (left !== right) {
					return left - right;
				}
				return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
			}),
		);
	}

	let affectedMeasures: readonly MHistoryAffectedMeasure[];
	if (measureMap.size === 0) {
		affectedMeasures = EMPTY_MEASURES;
	} else {
		const list: MHistoryAffectedMeasure[] = [];
		for (const partId of affectedParts) {
			const indices = measureMap.get(partId);
			if (!indices) {
				continue;
			}
			const sorted =
				indices.size === 1
					? [...indices]
					: [...indices].sort((left, right) => left - right);
			for (const measureIndex of sorted) {
				list.push(Object.freeze({ partId, measureIndex }));
			}
		}
		affectedMeasures = Object.freeze(list);
	}

	return Object.freeze({
		affectedParts,
		affectedMeasures,
		wholeScore,
	});
}

function isAttachedTo(
	node: MNode,
	root: MElement,
	parentOn: (node: MNode, side: "before" | "after") => MElement | null,
	side: "before" | "after",
): boolean {
	let current: MNode | null = node;
	while (current) {
		if (current === root) {
			return true;
		}
		current = parentOn(current, side);
	}
	return false;
}

function elementsNamed(children: readonly MNode[], tag: string): MElement[] {
	const result: MElement[] = [];
	for (const child of children) {
		if (child instanceof MElement && child.tag === tag) {
			result.push(child);
		}
	}
	return result;
}

function nonMeasureElements(children: readonly MNode[]): MElement[] {
	const result: MElement[] = [];
	for (const child of children) {
		if (child instanceof MElement && child.tag !== "measure") {
			result.push(child);
		}
	}
	return result;
}

function indexMap<T>(items: readonly T[]): Map<T, number> {
	const map = new Map<T, number>();
	for (let i = 0; i < items.length; i++) {
		map.set(items[i]!, i);
	}
	return map;
}

function buildMeasureIndexMap(
	children: readonly MNode[],
): Map<MElement, number> {
	const map = new Map<MElement, number>();
	let index = 0;
	for (const child of children) {
		if (child instanceof MElement && child.tag === "measure") {
			map.set(child, index++);
		}
	}
	return map;
}

function cachedMeasureIndex(part: MElement, measure: MElement): number {
	const indexes = memo(
		part,
		"history-measure-indexes",
		stampOf(part, "children"),
		() => buildMeasureIndexMap(part.children),
	);
	return indexes.get(measure) ?? -1;
}

function buildPartOrder(
	root: MElement,
	childrenOn: (element: MElement, side: "before" | "after") => readonly MNode[],
	attrOn: (
		element: MElement,
		name: string,
		side: "before" | "after",
	) => string | null,
): Map<string, number> {
	const order = new Map<string, number>();
	const record = (id: string | null) => {
		if (id !== null && !order.has(id)) {
			order.set(id, order.size);
		}
	};
	for (const side of ["after", "before"] as const) {
		for (const child of childrenOn(root, side)) {
			if (child instanceof MElement && child.tag === "part") {
				record(attrOn(child, "id", side));
			}
		}
	}
	for (const side of ["after", "before"] as const) {
		for (const child of childrenOn(root, side)) {
			if (child instanceof MElement && child.tag === "part-list") {
				for (const entry of childrenOn(child, side)) {
					if (entry instanceof MElement && entry.tag === "score-part") {
						record(attrOn(entry, "id", side));
					}
				}
			}
		}
	}
	return order;
}
