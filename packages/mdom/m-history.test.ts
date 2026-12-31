import { beforeEach, describe, expect, it } from "bun:test";
import { MCData } from "./m-cdata";
import { MDocument } from "./m-document";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import type { MHistory, MHistoryChange } from "./m-history";
import { required } from "./m-node";
import { MText } from "./m-text";
import type { Measure } from "./measure";
import { MusicXMLSerializer } from "./music-xml-serializer";
import type { Note } from "./note";

describe("MHistory", () => {
	let doc: MDocument;
	let measure: Measure;
	let first: Note;
	let second: Note;
	let history: MHistory;
	let serializer: MusicXMLSerializer;

	beforeEach(() => {
		doc =
			new MDOMParser().parseFromString(`<score-partwise version="4.0"><part id="P1"><measure number="1">
			<attributes><divisions>4</divisions></attributes>
			<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note>
			<note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note>
			<backup><duration>8</duration></backup>
			<note><rest/><duration>8</duration><voice>2</voice><type>half</type></note>
		</measure></part></score-partwise>`);
		measure = required(doc.score.parts[0]?.measures[0], "measure");
		first = required(measure.notes[0], "first note");
		second = required(measure.notes[1], "second note");
		history = doc.history;
		serializer = new MusicXMLSerializer();
	});

	it("groups a multi-note edit into one named step", () => {
		const root = doc.root;
		const before = serializer.serializeToString(doc);
		expect(
			history.edit("Add staccato", () => {
				first.addArticulation("staccato");
				second.addArticulation("staccato");
				return 42;
			}),
		).toBe(42);
		const mark = first.child("notations");
		expect(first.articulations).toEqual(["staccato"]);
		expect(second.articulations).toEqual(["staccato"]);
		expect(history.undoLabel).toBe("Add staccato");
		expect(history.canUndo).toBe(true);
		expect(history.undo()).toBe(true);
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(history.undo()).toBe(false);
		expect(history.redoLabel).toBe("Add staccato");
		expect(history.redo()).toBe(true);
		expect(first.child("notations")).toBe(mark);
		expect(first.articulations).toEqual(["staccato"]);
		expect(second.articulations).toEqual(["staccato"]);
		expect(doc.root).toBe(root);
		expect(measure.notes[0]).toBe(first);
		expect(doc.history).toBe(history);
	});

	it("restores exact contents and original nodes after a failed operation while preserving both stacks", () => {
		history.edit("Color", () => first.setAttribute("color", "#123456"));
		history.edit("Accent", () => second.addArticulation("accent"));
		history.undo();
		const before = serializer.serializeToString(doc);
		const children = [...first.children];
		const pitch = first.pitch;
		const duration = required(first.child("duration"), "duration");
		const text = required(duration.children[0], "duration text");
		const error = new Error("failed");
		expect(() =>
			history.edit("Broken", () => {
				first.setPitch({ step: "F", octave: 5 });
				first.setDuration({ type: "half", dots: 1 });
				first.addSlur(second);
				second.remove();
				throw error;
			}),
		).toThrow(error);
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(first.children).toEqual(children);
		expect(first.pitch).toBe(pitch);
		expect(duration.children[0]).toBe(text);
		expect(measure.notes[1]).toBe(second);
		expect(second.parent).toBe(measure);
		expect(history.undoLabel).toBe("Color");
		expect(history.redoLabel).toBe("Accent");
		history.redo();
		expect(second.articulations).toEqual(["accent"]);
	});

	it("restores pitches, attributes, ordinary text, and CDATA by identity", () => {
		const pitch = first.pitch;
		const type = required(first.child("type"), "type");
		const text = required(type.children[0], "text") as MText;
		const cdata = new MCData("original");
		history.edit("CDATA", () => first.append(cdata));
		const before = serializer.serializeToString(doc);
		history.edit("Rewrite", () => {
			first.setPitch({ step: "G", octave: 5, alter: 1 });
			first.setAttribute("color", "#abcdef");
			doc.root.removeAttribute("version");
			text.value = "half";
			cdata.value = "changed";
		});
		const replacement = first.pitch;
		const after = serializer.serializeToString(doc);
		expect(first.pitch?.step).toBe("G");
		expect(first.getAttribute("color")).toBe("#abcdef");
		expect(type.text).toBe("half");
		history.undo();
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(first.pitch).toBe(pitch);
		expect(first.getAttribute("color")).toBeNull();
		expect(doc.root.getAttribute("version")).toBe("4.0");
		expect(text.value).toBe("quarter");
		expect(cdata.value).toBe("original");
		history.redo();
		expect(serializer.serializeToString(doc)).toBe(after);
		expect(first.pitch).toBe(replacement);
		expect(type.children[0]).toBe(text);
		expect(cdata.parent).toBe(first);
	});

	it("restores insertions, removals, sibling ordering, and moves between parents", () => {
		const before = serializer.serializeToString(doc);
		const firstChildren = [...first.children];
		const secondChildren = [...second.children];
		const pitch = required(first.pitch, "pitch");
		const type = required(first.child("type"), "type");
		const inserted = new MElement("probe");
		history.edit("Structure", () => {
			first.insertBefore(inserted, pitch);
			first.append(pitch);
			second.append(type);
			first.child("voice")?.remove();
		});
		const after = serializer.serializeToString(doc);
		expect(first.children[0]).toBe(inserted);
		expect(first.children.at(-1)).toBe(pitch);
		expect(type.parent).toBe(second);
		history.undo();
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(first.children).toEqual(firstChildren);
		expect(second.children).toEqual(secondChildren);
		expect(inserted.parent).toBeNull();
		expect(type.parent).toBe(first);
		history.redo();
		expect(serializer.serializeToString(doc)).toBe(after);
		expect(first.children[0]).toBe(inserted);
		expect(type.parent).toBe(second);
	});

	it("replaces a child with an earlier sibling without leaving duplicate nodes", () => {
		const children = [...first.children];
		const pitch = required(first.pitch, "pitch");
		const type = required(first.child("type"), "type");
		history.edit("Replace", () => first.replaceChild(type, pitch));
		expect(first.children).toEqual([
			required(children[1], "duration"),
			required(children[2], "voice"),
			pitch,
		]);
		expect(type.parent).toBeNull();
		history.undo();
		expect(first.children).toEqual(children);
		expect(type.parent).toBe(first);
		history.redo();
		expect(first.children).toEqual([
			required(children[1], "duration"),
			required(children[2], "voice"),
			pitch,
		]);
	});

	it("restores rhythmic repair at multiple locations and paired slur markers", () => {
		const before = serializer.serializeToString(doc);
		const backup = required(
			measure.child("backup")?.child("duration"),
			"backup duration",
		);
		const backupText = backup.children[0];
		const slur = history.edit("Rhythm and slur", () => {
			first.setDuration({ type: "half" });
			return first.addSlur(second);
		});
		const partner = slur.partner;
		const after = serializer.serializeToString(doc);
		expect(first.duration).toBe(8);
		expect(backup.text).toBe("12");
		expect(slur.partner?.note).toBe(second);
		history.undo();
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(first.duration).toBe(4);
		expect(backup.text).toBe("8");
		expect(backup.children[0]).toBe(backupText);
		expect(first.slurs).toEqual([]);
		expect(second.slurs).toEqual([]);
		history.redo();
		expect(serializer.serializeToString(doc)).toBe(after);
		expect(first.slurs[0]).toBe(slur);
		expect(slur.partner).toBe(partner);
		expect(partner?.partner).toBe(slur);
	});

	it("keeps redo through empty, same-value, and net-zero edits", () => {
		history.edit("Accent", () => first.addArticulation("accent"));
		history.undo();
		const before = serializer.serializeToString(doc);
		history.edit("Empty", () => {});
		history.edit("Same", () => doc.root.setAttribute("version", "4.0"));
		history.edit("Net zero", () => {
			first.setAttribute("color", "red");
			first.removeAttribute("color");
			const probe = new MElement("probe");
			first.append(probe);
			probe.setText("temporary");
			probe.remove();
			const pitch = required(first.pitch, "pitch");
			first.append(pitch);
			first.insertBefore(pitch, first.children[0] ?? null);
		});
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(history.canUndo).toBe(false);
		expect(history.redoLabel).toBe("Accent");
		history.redo();
		expect(first.articulations).toEqual(["accent"]);
	});

	it("invalidates redo only after a new effective edit and reports empty history", () => {
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
		expect(history.undoLabel).toBeNull();
		expect(history.redoLabel).toBeNull();
		expect(history.undo()).toBe(false);
		expect(history.redo()).toBe(false);
		history.edit("One", () => first.setAttribute("color", "red"));
		history.edit("Two", () => first.setAttribute("color", "blue"));
		history.undo();
		expect(history.undoLabel).toBe("One");
		expect(history.redoLabel).toBe("Two");
		history.edit("Three", () => second.setAttribute("color", "green"));
		expect(history.undoLabel).toBe("Three");
		expect(history.redoLabel).toBeNull();
		expect(history.redo()).toBe(false);
	});

	it("notifies once after each effective commit with final contents and action state", () => {
		const events: MHistoryChange[] = [];
		const contents: string[][] = [];
		const labels: (string | null)[] = [];
		const unlisten = history.events.on("change", (event) => {
			events.push(event);
			contents.push([...first.articulations, ...second.articulations]);
			labels.push(history.undoLabel);
		});
		history.edit("Marks", () => {
			first.addArticulation("accent");
			expect(events).toEqual([]);
			second.addArticulation("staccato");
		});
		history.undo();
		history.redo();
		history.edit("Empty", () => {});
		expect(() =>
			history.edit("Failed", () => {
				first.removeAttribute("color");
				throw new Error("failed");
			}),
		).toThrow("failed");
		expect(events).toEqual([
			{
				kind: "edit",
				label: "Marks",
				stepId: 1,
				affectedParts: ["P1"],
				affectedMeasures: [{ partId: "P1", measureIndex: 0 }],
				wholeScore: false,
			},
			{
				kind: "undo",
				label: "Marks",
				stepId: 0,
				affectedParts: ["P1"],
				affectedMeasures: [{ partId: "P1", measureIndex: 0 }],
				wholeScore: false,
			},
			{
				kind: "redo",
				label: "Marks",
				stepId: 1,
				affectedParts: ["P1"],
				affectedMeasures: [{ partId: "P1", measureIndex: 0 }],
				wholeScore: false,
			},
		]);
		expect(contents).toEqual([
			["accent", "staccato"],
			[],
			["accent", "staccato"],
		]);
		expect(labels).toEqual(["Marks", null, "Marks"]);
		unlisten();
		history.undo();
		history.undo();
		expect(events).toHaveLength(3);
	});

	it("allows setup before history is enabled and rejects subsequent external mutations", () => {
		const plain = MDocument.empty();
		plain.score.addPart().addMeasure();
		const enabled = plain.history;
		const before = serializer.serializeToString(plain);
		expect(() => plain.root.setAttribute("version", "3.1")).toThrow(
			"history.edit",
		);
		expect(() => plain.root.append(new MElement("probe"))).toThrow(
			"history.edit",
		);
		expect(serializer.serializeToString(plain)).toBe(before);
		expect(enabled.canUndo).toBe(false);
		expect(() => {
			(required(first.child("type")?.children[0], "text") as MText).value =
				"half";
		}).toThrow("history.edit");
	});

	it("protects removed nodes and can edit them in a later transaction", () => {
		const pitch = required(first.pitch, "pitch");
		history.edit("Remove", () => pitch.remove());
		expect(() => pitch.setAttribute("color", "red")).toThrow("history.edit");
		history.edit("Detached edit", () => pitch.setAttribute("color", "red"));
		history.undo();
		history.undo();
		expect(first.pitch).toBe(pitch);
		expect(pitch.getAttribute("color")).toBeNull();
		history.redo();
		history.redo();
		expect(pitch.parent).toBeNull();
		expect(pitch.getAttribute("color")).toBe("red");
	});

	it("rolls back an outer transaction when nesting or undo is attempted", () => {
		const before = serializer.serializeToString(doc);
		expect(() =>
			history.edit("Outer", () => {
				first.addArticulation("accent");
				history.edit("Inner", () => second.addArticulation("accent"));
			}),
		).toThrow("nested");
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(() =>
			history.edit("Outer", () => {
				first.addArticulation("accent");
				history.undo();
			}),
		).toThrow("nested");
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(history.canUndo).toBe(false);
	});

	it("rejects nested transactions on another document before its callback runs", () => {
		const other = MDocument.empty();
		const otherHistory = other.history;
		expect(() =>
			history.edit("Outer", () =>
				otherHistory.edit("Inner", () =>
					other.root.setAttribute("version", "3.1"),
				),
			),
		).toThrow("nested");
		expect(other.root.getAttribute("version")).toBe("4.0");
		expect(otherHistory.canUndo).toBe(false);
	});

	it("rejects native async callbacks before invocation", () => {
		let invoked = false;
		expect(() =>
			history.edit(
				"Async",
				// @ts-expect-error Async callbacks are also rejected at compile time.
				async () => {
					invoked = true;
					first.addArticulation("accent");
				},
			),
		).toThrow("synchronous");
		expect(invoked).toBe(false);
		expect(first.articulations).toEqual([]);
		expect(history.canUndo).toBe(false);
	});

	it("rolls back a returned promise and denies mutations from its continuation", async () => {
		const before = serializer.serializeToString(doc);
		let continuation: Promise<void> = Promise.resolve();
		expect(() =>
			history.edit(
				"Promise",
				// @ts-expect-error Promise-returning callbacks are also rejected at compile time.
				() => {
					first.addArticulation("accent");
					continuation = Promise.resolve().then(() => {
						first.setAttribute("color", "red");
					});
					return continuation;
				},
			),
		).toThrow("synchronous");
		await expect(continuation).rejects.toThrow("history.edit");
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(history.canUndo).toBe(false);
	});

	it("rejects custom thenables and restores their synchronous mutations", () => {
		expect(() =>
			history.edit("Thenable", () => {
				first.setAttribute("color", "red");
				return {
					// biome-ignore lint/suspicious/noThenProperty: deliberately exercise a custom thenable.
					then() {},
				};
			}),
		).toThrow("synchronous");
		expect(first.getAttribute("color")).toBeNull();
		expect(history.canUndo).toBe(false);
	});

	it("rejects cross-document moves before detaching and preserves both documents", () => {
		const other = MDocument.empty();
		const before = serializer.serializeToString(doc);
		const otherBefore = serializer.serializeToString(other);
		expect(() =>
			history.edit("Move", () => {
				first.setAttribute("color", "red");
				other.root.append(first);
			}),
		).toThrow();
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(serializer.serializeToString(other)).toBe(otherBefore);
		expect(first.parent).toBe(measure);
		expect(() =>
			history.edit("Import root", () => first.append(other.root)),
		).toThrow("between documents");
		expect(history.canUndo).toBe(false);
	});

	it("rejects moves between documents even without history and after detaching", () => {
		const left = MDocument.empty();
		const part = left.score.addPart();
		const right = MDocument.empty();
		expect(() => right.root.append(part)).toThrow("between documents");
		expect(part.parent).toBe(left.root);
		part.remove();
		expect(() => right.root.append(part)).toThrow("between documents");
		expect(part.parent).toBeNull();
		expect(() => new MDocument(left.root)).toThrow("already belong");
	});

	it("rejects cycles and invalid references without disturbing the tree", () => {
		const before = serializer.serializeToString(doc);
		expect(() => history.edit("Cycle", () => first.append(measure))).toThrow(
			"contain itself",
		);
		expect(() =>
			history.edit("Reference", () =>
				first.insertBefore(second, new MElement("missing")),
			),
		).toThrow("reference");
		expect(() =>
			history.edit("Replacement", () =>
				first.replaceChild(second, new MElement("probe")),
			),
		).toThrow("target");
		expect(serializer.serializeToString(doc)).toBe(before);
		expect(history.canUndo).toBe(false);
	});

	it("keeps committed history when a listener throws and rejects reentrant edits", () => {
		const unlisten = history.events.on("change", () => {
			history.undo();
		});
		expect(() =>
			history.edit("Color", () => first.setAttribute("color", "red")),
		).toThrow("nested");
		expect(first.getAttribute("color")).toBe("red");
		expect(history.undoLabel).toBe("Color");
		unlisten();
		history.undo();
		expect(first.getAttribute("color")).toBeNull();
	});

	it("releases listeners and retained steps on disposal and remains usable", () => {
		const events: MHistoryChange[] = [];
		history.events.on("change", (event) => events.push(event));
		history.edit("Color", () => first.setAttribute("color", "red"));
		history.dispose();
		history.dispose();
		expect(history.canUndo).toBe(false);
		expect(history.canRedo).toBe(false);
		expect(first.getAttribute("color")).toBe("red");
		history.edit("Blue", () => first.setAttribute("color", "blue"));
		expect(history.undoLabel).toBe("Blue");
		expect(events).toEqual([
			{
				kind: "edit",
				label: "Color",
				stepId: 1,
				affectedParts: ["P1"],
				affectedMeasures: [{ partId: "P1", measureIndex: 0 }],
				wholeScore: false,
			},
		]);
	});
	it("does not replay changes to unrelated unattached builders", () => {
		const builder = new MElement("probe");
		history.edit("Color", () => {
			builder.setText("during");
			first.setAttribute("color", "red");
		});
		builder.setText("later");
		history.undo();
		expect(builder.text).toBe("later");
		history.redo();
		expect(builder.text).toBe("later");
	});

	it("prevents direct changes to child arrays, parent links, and declaration fields", () => {
		const plain = MDocument.empty();
		expect(() => {
			(first.children as unknown[]).push(new MText("bad"));
		}).toThrow();
		expect(() => {
			// @ts-expect-error Parent links are maintained by structural mutations.
			first.parent = null;
		}).toThrow();
		expect(() => {
			Object.assign(plain.declaration ?? {}, { version: "2.0" });
		}).toThrow();
		expect(first.parent).toBe(measure);
		expect(plain.declaration?.version).toBe("1.0");
	});
	it("preserves redo after rejected external writes and permits caught nesting errors", () => {
		history.edit("Color", () => first.setAttribute("color", "red"));
		history.undo();
		expect(() => first.setAttribute("color", "blue")).toThrow("history.edit");
		expect(history.redoLabel).toBe("Color");
		history.edit("Outer", () => {
			expect(() => history.edit("Inner", () => {})).toThrow("nested");
			second.setAttribute("color", "green");
		});
		expect(history.undoLabel).toBe("Outer");
		expect(history.redoLabel).toBeNull();
		history.undo();
		expect(second.getAttribute("color")).toBeNull();
		expect(history.canUndo).toBe(false);
	});

	it("rejects direct mutation during notification after committing the action", () => {
		const unlisten = history.events.on("change", () =>
			first.setAttribute("color", "blue"),
		);
		expect(() =>
			history.edit("Color", () => first.setAttribute("color", "red")),
		).toThrow("during change notifications");
		expect(first.getAttribute("color")).toBe("red");
		expect(history.undoLabel).toBe("Color");
		unlisten();
		history.undo();
		expect(first.getAttribute("color")).toBeNull();
	});

	it("tracks stable step IDs and stack depths across edits, undo, redo, branching, and disposal", () => {
		const observed: Array<{
			kind: MHistoryChange["kind"];
			eventStepId: number;
			historyStepId: number;
			undoCount: number;
			redoCount: number;
		}> = [];
		history.events.on("change", (event) => {
			observed.push({
				kind: event.kind,
				eventStepId: event.stepId,
				historyStepId: history.stepId,
				undoCount: history.undoCount,
				redoCount: history.redoCount,
			});
		});

		expect(history.stepId).toBe(0);
		expect(history.undoCount).toBe(0);
		expect(history.redoCount).toBe(0);

		history.edit("One", () => first.setAttribute("color", "red"));
		history.edit("Two", () => first.setAttribute("color", "blue"));
		expect(history.stepId).toBe(2);
		expect(history.undoCount).toBe(2);
		expect(history.redoCount).toBe(0);

		// No-op and failed edits do not advance stepId or stack counts.
		history.edit("Empty", () => {});
		expect(() =>
			history.edit("Fail", () => {
				first.setAttribute("color", "black");
				throw new Error("boom");
			}),
		).toThrow("boom");
		expect(history.stepId).toBe(2);
		expect(history.undoCount).toBe(2);
		expect(history.redoCount).toBe(0);

		// Undo all the way back to initial state, then redo.
		expect(history.undo()).toBe(true);
		expect(history.stepId).toBe(1);
		expect(history.undo()).toBe(true);
		expect(history.stepId).toBe(0);
		expect(history.undo()).toBe(false);
		expect(history.redo()).toBe(true);
		expect(history.stepId).toBe(1);

		// Branching after undo mints a fresh unused step ID instead of reusing 2.
		history.edit("Branch", () => second.setAttribute("color", "green"));
		expect(history.stepId).toBe(3);
		expect(history.undoCount).toBe(2);
		expect(history.redoCount).toBe(0);

		expect(history.undo()).toBe(true);
		expect(history.stepId).toBe(1);
		expect(history.redo()).toBe(true);
		expect(history.stepId).toBe(3);

		expect(observed).toEqual([
			{
				kind: "edit",
				eventStepId: 1,
				historyStepId: 1,
				undoCount: 1,
				redoCount: 0,
			},
			{
				kind: "edit",
				eventStepId: 2,
				historyStepId: 2,
				undoCount: 2,
				redoCount: 0,
			},
			{
				kind: "undo",
				eventStepId: 1,
				historyStepId: 1,
				undoCount: 1,
				redoCount: 1,
			},
			{
				kind: "undo",
				eventStepId: 0,
				historyStepId: 0,
				undoCount: 0,
				redoCount: 2,
			},
			{
				kind: "redo",
				eventStepId: 1,
				historyStepId: 1,
				undoCount: 1,
				redoCount: 1,
			},
			{
				kind: "edit",
				eventStepId: 3,
				historyStepId: 3,
				undoCount: 2,
				redoCount: 0,
			},
			{
				kind: "undo",
				eventStepId: 1,
				historyStepId: 1,
				undoCount: 1,
				redoCount: 1,
			},
			{
				kind: "redo",
				eventStepId: 3,
				historyStepId: 3,
				undoCount: 2,
				redoCount: 0,
			},
		]);

		// Disposal preserves the current stepId as the new baseline so later edits never collide.
		history.dispose();
		expect(history.stepId).toBe(3);
		expect(history.undoCount).toBe(0);
		expect(history.redoCount).toBe(0);
		history.edit("After dispose", () => first.setAttribute("color", "purple"));
		expect(history.stepId).toBe(4);
		expect(history.undoCount).toBe(1);
		expect(history.undo()).toBe(true);
		expect(history.stepId).toBe(3);
		expect(history.undoCount).toBe(0);
	});

	it("freezes change payloads and ignores net-zero mutations in the same step", () => {
		const multi =
			new MDOMParser().parseFromString(`<score-partwise version="4.0">
			<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
			<part id="P1">
				<measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="2"><note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
			</part>
		</score-partwise>`);
		const m0Note = required(
			multi.score.parts[0]?.measures[0]?.notes[0],
			"m0 note",
		);
		const m1Note = required(
			multi.score.parts[0]?.measures[1]?.notes[0],
			"m1 note",
		);
		const events: MHistoryChange[] = [];
		multi.history.events.on("change", (event) => events.push(event));

		multi.history.edit("Mixed net-zero and real", () => {
			m0Note.setAttribute("color", "red");
			m0Note.removeAttribute("color");
			m1Note.setPitch({ step: "E", octave: 4 });
		});

		const event = required(events[0], "event");
		expect(event).toEqual({
			kind: "edit",
			label: "Mixed net-zero and real",
			stepId: 1,
			affectedParts: ["P1"],
			affectedMeasures: [{ partId: "P1", measureIndex: 1 }],
			wholeScore: false,
		});
		expect(Object.isFrozen(event)).toBe(true);
		expect(Object.isFrozen(event.affectedParts)).toBe(true);
		expect(Object.isFrozen(event.affectedMeasures)).toBe(true);
		expect(Object.isFrozen(event.affectedMeasures[0])).toBe(true);
	});

	it("reports single-note, multi-measure span, and multi-part dirty regions consistently on edit, undo, and redo", () => {
		const multi =
			new MDOMParser().parseFromString(`<score-partwise version="4.0">
			<part-list>
				<score-part id="P1"><part-name>Violin</part-name></score-part>
				<score-part id="P2"><part-name>Cello</part-name></score-part>
			</part-list>
			<part id="P1">
				<measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="2"><note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="3"><note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
			</part>
			<part id="P2">
				<measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="2"><note><pitch><step>G</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="3"><note><pitch><step>A</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
			</part>
		</score-partwise>`);
		const p1 = required(multi.score.parts[0], "P1");
		const p2 = required(multi.score.parts[1], "P2");
		const events: MHistoryChange[] = [];
		multi.history.events.on("change", (event) => events.push(event));

		// Single-note edit in P2 measure index 1.
		multi.history.edit("Single note", () => {
			required(p2.measures[1]?.notes[0], "p2 m1 note").setPitch({
				step: "F",
				octave: 3,
			});
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Single note",
			stepId: 1,
			affectedParts: ["P2"],
			affectedMeasures: [{ partId: "P2", measureIndex: 1 }],
			wholeScore: false,
		});

		// Multi-measure slur spanning P1 measure 0 to measure 2.
		multi.history.edit("Multi-measure slur", () => {
			const start = required(p1.measures[0]?.notes[0], "p1 m0 note");
			const stop = required(p1.measures[2]?.notes[0], "p1 m2 note");
			start.addSlur(stop);
		});
		const expectedSpan = {
			affectedParts: ["P1"],
			affectedMeasures: [
				{ partId: "P1", measureIndex: 0 },
				{ partId: "P1", measureIndex: 2 },
			],
			wholeScore: false,
		};
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Multi-measure slur",
			stepId: 2,
			...expectedSpan,
		});

		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Multi-measure slur",
			stepId: 1,
			...expectedSpan,
		});

		multi.history.redo();
		expect(events.at(-1)).toEqual({
			kind: "redo",
			label: "Multi-measure slur",
			stepId: 2,
			...expectedSpan,
		});

		// Multi-part edit mutated out of score order still reports parts and measures in canonical score order.
		multi.history.edit("Cross-part edit", () => {
			required(p2.measures[2]?.notes[0], "p2 m2").addArticulation("accent");
			required(p1.measures[2]?.notes[0], "p1 m2").addArticulation("staccato");
			required(p1.measures[0]?.notes[0], "p1 m0").addArticulation("tenuto");
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Cross-part edit",
			stepId: 3,
			affectedParts: ["P1", "P2"],
			affectedMeasures: [
				{ partId: "P1", measureIndex: 0 },
				{ partId: "P1", measureIndex: 2 },
				{ partId: "P2", measureIndex: 2 },
			],
			wholeScore: false,
		});
	});

	it("reports inserted, removed, and shifted measures on bar insert and delete across edit, undo, and redo", () => {
		const multi =
			new MDOMParser().parseFromString(`<score-partwise version="4.0">
			<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
			<part id="P1">
				<measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="2"><note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
				<measure number="3"><note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
			</part>
		</score-partwise>`);
		const p1 = required(multi.score.parts[0], "P1");
		const events: MHistoryChange[] = [];
		multi.history.events.on("change", (event) => events.push(event));

		// Insert a measure after bar 1 (index 0): inserts at index 1 and shifts indices 1->2, 2->3.
		multi.history.edit("Insert bar", () => {
			p1.insertMeasureAfter(required(p1.measures[0], "m0"));
		});
		const expectedInsert = {
			affectedParts: ["P1"],
			affectedMeasures: [
				{ partId: "P1", measureIndex: 1 },
				{ partId: "P1", measureIndex: 2 },
				{ partId: "P1", measureIndex: 3 },
			],
			wholeScore: false,
		};
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Insert bar",
			stepId: 1,
			...expectedInsert,
		});
		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Insert bar",
			stepId: 0,
			...expectedInsert,
		});
		multi.history.redo();
		expect(events.at(-1)).toEqual({
			kind: "redo",
			label: "Insert bar",
			stepId: 1,
			...expectedInsert,
		});

		// Insert without renumbering (insertMeasureAt) still marks inserted and shifted indices.
		multi.history.undo();
		multi.history.edit("Insert raw", () => {
			p1.insertMeasureAt(1, { number: "X" });
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Insert raw",
			stepId: 2,
			...expectedInsert,
		});
		multi.history.undo();

		// Removing the last measure without renumbering reports its pre-removal index.
		multi.history.edit("Remove last bar", () => {
			required(p1.measures[2], "m2").remove();
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Remove last bar",
			stepId: 3,
			affectedParts: ["P1"],
			affectedMeasures: [{ partId: "P1", measureIndex: 2 }],
			wholeScore: false,
		});
		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Remove last bar",
			stepId: 0,
			affectedParts: ["P1"],
			affectedMeasures: [{ partId: "P1", measureIndex: 2 }],
			wholeScore: false,
		});

		// Removing a middle measure with a crossing slur to bar 0 includes bar 0, removed bar 1, and shifted bar 2.
		multi.history.edit("Add crossing slur", () => {
			const n0 = required(p1.measures[0]?.notes[0], "n0");
			const n1 = required(p1.measures[1]?.notes[0], "n1");
			n0.addSlur(n1);
		});
		multi.history.edit("Remove middle bar", () => {
			p1.removeMeasure(required(p1.measures[1], "m1"));
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Remove middle bar",
			stepId: 5,
			affectedParts: ["P1"],
			affectedMeasures: [
				{ partId: "P1", measureIndex: 0 },
				{ partId: "P1", measureIndex: 1 },
				{ partId: "P1", measureIndex: 2 },
			],
			wholeScore: false,
		});
		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Remove middle bar",
			stepId: 4,
			affectedParts: ["P1"],
			affectedMeasures: [
				{ partId: "P1", measureIndex: 0 },
				{ partId: "P1", measureIndex: 1 },
				{ partId: "P1", measureIndex: 2 },
			],
			wholeScore: false,
		});
	});

	it("sets wholeScore for score defaults, part-list, metadata, part add/remove, and non-score roots", () => {
		const multi =
			new MDOMParser().parseFromString(`<score-partwise version="4.0">
			<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
			<part id="P1">
				<measure number="1"><attributes><divisions>4</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note></measure>
			</part>
		</score-partwise>`);
		const p1 = required(multi.score.parts[0], "P1");
		const events: MHistoryChange[] = [];
		multi.history.events.on("change", (event) => events.push(event));

		// Score-level <defaults> change (creating and updating inside <defaults>).
		multi.history.edit("Word font", () => {
			multi.score.setWordFont({ family: "Georgia", size: 12 });
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Word font",
			stepId: 1,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: true,
		});
		multi.history.edit("Update word font", () => {
			multi.score.setWordFont({ family: "Times", size: 11 });
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Update word font",
			stepId: 2,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: true,
		});
		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Update word font",
			stepId: 1,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: true,
		});
		multi.history.undo();
		expect(events.at(-1)).toEqual({
			kind: "undo",
			label: "Word font",
			stepId: 0,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: true,
		});

		// <part-list> change for a specific <score-part> sets wholeScore and names that part.
		multi.history.edit("Rename part", () => {
			p1.setLabel("Grand Piano");
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Rename part",
			stepId: 3,
			affectedParts: ["P1"],
			affectedMeasures: [],
			wholeScore: true,
		});

		// Score header metadata change.
		multi.history.edit("Title", () => {
			multi.score.setWorkTitle("Nocturne");
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Title",
			stepId: 4,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: true,
		});

		// Adding a new part with a measure sets wholeScore and includes the new part and measure.
		const p2 = multi.history.edit("Add part", () => {
			const added = multi.score.addPart({ name: "Violin" });
			added.addMeasure();
			return added;
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Add part",
			stepId: 5,
			affectedParts: [p2.id],
			affectedMeasures: [{ partId: p2.id, measureIndex: 0 }],
			wholeScore: true,
		});

		// Removing a part sets wholeScore and names the removed part.
		multi.history.edit("Remove part", () => {
			p2.remove();
		});
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Remove part",
			stepId: 6,
			affectedParts: [p2.id],
			affectedMeasures: [],
			wholeScore: true,
		});

		// Editing a detached node affects neither parts, measures, nor wholeScore.
		const pitch = required(p1.measures[0]?.notes[0]?.pitch, "pitch");
		multi.history.edit("Detach pitch", () => pitch.remove());
		multi.history.edit("Edit detached", () =>
			pitch.setAttribute("color", "red"),
		);
		expect(events.at(-1)).toEqual({
			kind: "edit",
			label: "Edit detached",
			stepId: 8,
			affectedParts: [],
			affectedMeasures: [],
			wholeScore: false,
		});

		// Non-<score-partwise> document falls back to wholeScore: true.
		const custom = new MDocument(new MElement("custom"));
		const customEvents: MHistoryChange[] = [];
		custom.history.events.on("change", (event) => customEvents.push(event));
		custom.history.edit("Custom", () => custom.root.setAttribute("a", "1"));
		expect(customEvents).toEqual([
			{
				kind: "edit",
				label: "Custom",
				stepId: 1,
				affectedParts: [],
				affectedMeasures: [],
				wholeScore: true,
			},
		]);
	});
});
