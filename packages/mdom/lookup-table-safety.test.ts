import { describe, expect, it } from "bun:test";
import {
	applyNoteDecorations,
	emitPreNoteDecorations,
} from "./formats/abc/abc-decorations";
import { AlphaTexEffectParser } from "./formats/alphatex/alpha-tex-effect-parser";
import { AlphaTexHarmonyParser } from "./formats/alphatex/alpha-tex-harmony-parser";
import { AlphaTexParser } from "./formats/alphatex/alpha-tex-parser";
import { AlphaTexPitchResolver } from "./formats/alphatex/alpha-tex-pitch-resolver";
import {
	accidentalFromMuseScore,
	articulationFromMuseScore,
	barlineFromMuseScore,
	clefFromMuseScore,
	durationFromMuseScore,
	noteheadFromMuseScore,
} from "./formats/musescore/musescore-tables";
import { GuitarProBeatEffectReader } from "./guitar-pro-beat-effect-reader";
import { readDiagram } from "./guitar-pro-diagrams";
import { GuitarProDocumentReader } from "./guitar-pro-document-reader";
import { GuitarProScoreWriter } from "./guitar-pro-score-writer";
import { GuitarProValues } from "./guitar-pro-values";
import { GuitarProXml } from "./guitar-pro-xml";
import { MDOMParser } from "./m-dom-parser";
import { MElement } from "./m-element";
import type { Sound } from "./sound";

const PROTO_KEYS = ["constructor", "toString", "valueOf", "__proto__"] as const;

describe("untrusted lookup table safety", () => {
	const parser = new MDOMParser();

	describe("core MusicXML DOM", () => {
		it.each(PROTO_KEYS)(
			"returns a null-prototype object from MElement.attributes for %s",
			(key) => {
				const el = new MElement("note");
				el.setAttribute("id", "n1");
				const attrs = el.attributes;
				expect(Object.getPrototypeOf(attrs)).toBeNull();
				expect(attrs[key]).toBeUndefined();
				expect(attrs.id).toBe("n1");
			},
		);

		it.each(PROTO_KEYS)(
			"ignores prototype-named swing-type %s in Sound.swing",
			(key) => {
				const doc = parser.parseFromString(
					`<sound><swing><first>2</first><second>1</second><swing-type>${key}</swing-type></swing></sound>`,
				);
				const sound = doc.root as Sound;
				expect(sound.swing).toEqual({ first: 2, second: 1, unit: 0.5 });
			},
		);
	});

	describe("MuseScore tables", () => {
		it.each(PROTO_KEYS)(
			"returns null for prototype-named key %s in every MuseScore lookup",
			(key) => {
				expect(clefFromMuseScore(key)).toBeNull();
				expect(durationFromMuseScore(key)).toBeNull();
				expect(accidentalFromMuseScore(key)).toBeNull();
				expect(articulationFromMuseScore(key)).toBeNull();
				expect(noteheadFromMuseScore(key)).toBeNull();
				expect(barlineFromMuseScore(key)).toBeNull();
			},
		);
	});

	describe("ABC decorations", () => {
		it.each(PROTO_KEYS)(
			"treats prototype-named decoration %s as unsupported",
			(key) => {
				const doc = parser.parseFromString(
					`<score-partwise><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>`,
				);
				const measure = doc.score.parts[0]!.measures[0]!;
				const note = measure.notes[0]!;

				emitPreNoteDecorations(measure, [key]);
				expect(measure.directions).toHaveLength(0);
				expect(() =>
					applyNoteDecorations(note, [key], { unsupported: "error" }),
				).toThrow(`decoration "!${key}!"`);
			},
		);
	});

	describe("alphaTex parsers", () => {
		it.each(PROTO_KEYS)(
			"rejects prototype-named clef and durations for %s",
			(key) => {
				const alphaTex = new AlphaTexParser();
				expect(() => alphaTex.parseFromString(`\\clef ${key} . 0.1`)).toThrow(
					/invalid clef/i,
				);
				expect(() => alphaTex.parseFromString(`:${key} 0.1`)).toThrow(
					/invalid duration/i,
				);
				expect(() => alphaTex.parseFromString(`0.1.${key}`)).toThrow(
					/invalid beat duration/i,
				);
			},
		);

		it.each(PROTO_KEYS)(
			"returns null for prototype-named GM instrument and key signature %s",
			(key) => {
				const effects = new AlphaTexEffectParser();
				const pitch = new AlphaTexPitchResolver();
				expect(effects.resolveInstrumentProgram(key)).toBeNull();
				expect(pitch.parseKeySignature(key)).toBeNull();
			},
		);

		it.each(PROTO_KEYS)(
			"falls back to kind other for prototype-named harmony quality %s",
			(key) => {
				const harmony = new AlphaTexHarmonyParser();
				const parsed = harmony.parse(`C${key}`);
				expect(parsed?.kind).toEqual({ value: "other", text: key });
			},
		);
	});

	describe("Guitar Pro import and export", () => {
		it.each(PROTO_KEYS)(
			"treats prototype-named beat effects %s as unsupported",
			(key) => {
				const doc = parser.parseFromString(
					`<score-partwise><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>`,
				);
				const measure = doc.score.parts[0]!.measures[0]!;
				const note = measure.notes[0]!;
				const reader = new GuitarProBeatEffectReader(
					new GuitarProValues({ unsupported: "error" }),
				);

				const tremoloBeat = parser.parseFromString(
					`<Beat><Tremolo>${key}</Tremolo></Beat>`,
				).root;
				expect(() => reader.read(tremoloBeat, [note], "1")).toThrow(
					`tremolo picking ${key}`,
				);

				const arpeggioBeat = parser.parseFromString(
					`<Beat><Arpeggio>${key}</Arpeggio></Beat>`,
				).root;
				expect(() => reader.read(arpeggioBeat, [note], "1")).toThrow(
					`brush ${key}`,
				);

				const master = parser.parseFromString(
					`<MasterBar><Fermatas><Fermata><Type>${key}</Type><Offset>0/1</Offset></Fermata></Fermatas></MasterBar>`,
				).root;
				expect(() => reader.readFermatas(master, measure)).toThrow(
					`fermata ${key}`,
				);
			},
		);

		it.each(PROTO_KEYS)(
			"rejects prototype-named chord diagram fields for %s",
			(key) => {
				const values = new GuitarProValues({ unsupported: "error" });

				const degreeItem = parser.parseFromString(
					`<Item name="C"><Chord><KeyNote step="C" accidental="Natural"/><Degree interval="${key}" alteration="Major"/></Chord></Item>`,
				).root;
				expect(() => readDiagram(degreeItem, values)).toThrow("chord degree");

				const alterItem = parser.parseFromString(
					`<Item name="C"><Chord><KeyNote step="C" accidental="Natural"/><Degree interval="Third" alteration="${key}"/></Chord></Item>`,
				).root;
				expect(() => readDiagram(alterItem, values)).toThrow("chord degree");

				const accidentalItem = parser.parseFromString(
					`<Item name="C"><Chord><KeyNote step="C" accidental="${key}"/></Chord></Item>`,
				).root;
				expect(
					readDiagram(
						accidentalItem,
						new GuitarProValues({ unsupported: "omit" }),
					)?.root,
				).toEqual({ step: "C" });

				const suffixItem = parser.parseFromString(
					`<Item name="C${key}"/>`,
				).root;
				expect(
					readDiagram(suffixItem, new GuitarProValues({ unsupported: "omit" }))
						?.kind,
				).toEqual({ value: "other", text: key });

				const fingerItem = parser.parseFromString(
					`<Item name="C"><Diagram stringCount="6" fretCount="5" baseFret="0"><Fingering><Position string="0" fret="1" finger="${key}"/></Fingering><Fret string="0" fret="1"/></Diagram></Item>`,
				).root;
				const spec = readDiagram(
					fingerItem,
					new GuitarProValues({ unsupported: "omit" }),
				);
				expect(spec?.frame?.notes[0]?.fingering).toBeUndefined();
			},
		);

		it.each(PROTO_KEYS)("rejects prototype-named GPIF fields for %s", (key) => {
			const gpif = (overrides: {
				tripletFeel?: string;
				tempoUnit?: string;
				target?: string;
				noteValue?: string;
				accidental?: string;
				ornament?: string;
			}): string => `<GPIF>
				<MasterTrack>
					<Tracks>0</Tracks>
					${
						overrides.tempoUnit
							? `<Automations><Automation><Type>Tempo</Type><Bar>0</Bar><Position>0</Position><Value>120 ${overrides.tempoUnit}</Value></Automation></Automations>`
							: ""
					}
				</MasterTrack>
				<Tracks><Track id="0"><Name>Guitar</Name><Staves><Staff><Properties><Property name="Tuning"><Pitches>40 45 50 55 59 64</Pitches></Property></Properties></Staff></Staves></Track></Tracks>
				<MasterBars><MasterBar>
					<Time>4/4</Time>
					${overrides.tripletFeel ? `<TripletFeel>${overrides.tripletFeel}</TripletFeel>` : ""}
					${overrides.target ? `<Directions><Target>${overrides.target}</Target></Directions>` : ""}
					<Bars>0</Bars>
				</MasterBar></MasterBars>
				<Bars><Bar id="0"><Voices>0 -1 -1 -1</Voices></Bar></Bars>
				<Voices><Voice id="0"><Beats>0</Beats></Voice></Voices>
				<Beats><Beat id="0"><Rhythm ref="0"/><Notes>0</Notes></Beat></Beats>
				<Rhythms><Rhythm id="0"><NoteValue>${overrides.noteValue ?? "Whole"}</NoteValue></Rhythm></Rhythms>
				<Notes><Note id="0">
					${overrides.ornament ? `<Ornament>${overrides.ornament}</Ornament>` : ""}
					<Properties>
						${
							overrides.accidental
								? `<Property name="ConcertPitch"><Pitch><Step>C</Step><Accidental>${overrides.accidental}</Accidental><Octave>4</Octave></Pitch></Property>`
								: `<Property name="Midi"><Number>60</Number></Property>`
						}
					</Properties>
				</Note></Notes>
			</GPIF>`;

			const read = (xml: string) =>
				new GuitarProDocumentReader(
					new GuitarProXml(parser.parseFromString(xml).root),
					{ unsupported: "error" },
				).read();

			expect(() => read(gpif({ tripletFeel: key }))).toThrow(
				`triplet feel ${key}`,
			);
			expect(() => read(gpif({ tempoUnit: key }))).toThrow("GPIF tempo unit");
			expect(() => read(gpif({ target: key }))).toThrow(`direction ${key}`);
			expect(() => read(gpif({ noteValue: key }))).toThrow(
				`Unsupported Guitar Pro duration: ${key.toLowerCase()}`,
			);
			expect(() => read(gpif({ accidental: key }))).toThrow("GPIF accidental");
			expect(() => read(gpif({ ornament: key }))).toThrow(`ornament ${key}`);
		});

		it.each(PROTO_KEYS)(
			"does not crash when GuitarProScoreWriter inspects prototype-named tag or duration %s",
			(key) => {
				const baseXml = `<score-partwise><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;

				const docWithTag = parser.parseFromString(baseXml);
				docWithTag.score.parts[0]!.measures[0]!.append(new MElement(key));
				expect(() =>
					new GuitarProScoreWriter({ unsupported: "omit" }).write(docWithTag),
				).not.toThrow();

				const docWithType = parser.parseFromString(baseXml);
				const note = docWithType.score.parts[0]!.measures[0]!.notes[0]!;
				note.child("type")!.setText(key);
				expect(() =>
					new GuitarProScoreWriter({ unsupported: "omit" }).write(docWithType),
				).toThrow(
					`Guitar Pro export requires a supported note type, got ${key}`,
				);
			},
		);
	});
});
