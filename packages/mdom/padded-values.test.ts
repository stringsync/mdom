import { describe, expect, it } from "bun:test";
import { groupBeamRuns } from "./beam";
import { Clef } from "./clef";
import { ForPart } from "./for-part";
import { Key } from "./key";
import { MDOMParser } from "./m-dom-parser";
import { MusicXMLSerializer } from "./music-xml-serializer";
import { StaffDetails } from "./staff-details";
import { Time } from "./time";

function wrap(body: string, extraPartList = "", afterPartList = ""): string {
	return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list>${extraPartList}<score-part id="P1"><part-name>P1</part-name></score-part>${afterPartList}</part-list><part id="P1"><measure number="1">${body}</measure></part></score-partwise>`;
}

describe("padded element values", () => {
	it("trims step, type, sign, and bar-style", () => {
		const xml = wrap(
			`<attributes><divisions>4</divisions><clef><sign>\n  G\n </sign><line>2</line></clef></attributes><note><pitch><step>\n   A\n  </step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><type>\n   whole\n  </type></note><barline location="right"><bar-style>\n   light-light\n  </bar-style></barline>`,
		);
		const doc = new MDOMParser().parseFromString(xml);
		const measure = doc.score.parts[0]!.measures[0]!;
		const note = measure.notes[0]!;

		expect(measure.child("attributes")!.childrenOfType(Clef)[0]!.sign).toBe(
			"G",
		);
		expect(note.pitch!.step).toBe("A");
		expect(note.type).toBe("whole");
		expect(measure.barlines[0]!.barStyle).toBe("light-light");
	});

	it("trims other enumerated and token getters", () => {
		const xml = wrap(
			`<attributes>` +
				`<divisions>4</divisions>` +
				`<key><fifths>0</fifths><mode>\n  minor\n </mode></key>` +
				`<key><key-step>\n F \n</key-step><key-alter>1</key-alter><key-accidental>\n sharp \n</key-accidental></key>` +
				`<time><beats>\n 3 \n</beats><beat-type>\n 8 \n</beat-type><interchangeable><time-relation>\n equals \n</time-relation><beats>\n 6 \n</beats><beat-type>\n 8 \n</beat-type></interchangeable></time>` +
				`<part-symbol>\n brace \n</part-symbol>` +
				`<staff-details><staff-tuning line="1"><tuning-step>\n E \n</tuning-step><tuning-octave>2</tuning-octave></staff-tuning></staff-details>` +
				`<measure-style><slash type="start"><slash-type>\n quarter \n</slash-type><except-voice>\n 2 \n</except-voice></slash></measure-style>` +
				`<for-part><part-clef><sign>\n F \n</sign><line>4</line></part-clef></for-part>` +
				`</attributes>` +
				`<direction><direction-type><metronome><beat-unit>\n quarter \n</beat-unit><metronome-relation>\n equals \n</metronome-relation><beat-unit>\n eighth \n</beat-unit></metronome></direction-type><voice>\n 2 \n</voice><staff>\n 1 \n</staff></direction>` +
				`<direction><direction-type><metronome><metronome-note><metronome-type>\n eighth \n</metronome-type><metronome-beam number="1">\n begin \n</metronome-beam></metronome-note></metronome></direction-type></direction>` +
				`<harmony><root><root-step>\n C \n</root-step></root><kind>\n major-seventh \n</kind><bass><bass-step>\n E \n</bass-step></bass><degree><degree-value>9</degree-value><degree-alter>0</degree-alter><degree-type>\n add \n</degree-type></degree><frame><frame-strings>6</frame-strings><frame-frets>4</frame-frets><frame-note><string>6</string><fret>3</fret><fingering>\n 2 \n</fingering></frame-note></frame><staff>\n 1 \n</staff></harmony>` +
				`<harmony><numeral><numeral-root>5</numeral-root><numeral-key><numeral-fifths>0</numeral-fifths><numeral-mode>\n minor \n</numeral-mode></numeral-key></numeral><kind>\n major \n</kind></harmony>` +
				`<figured-bass><figure><prefix>\n sharp \n</prefix><figure-number>\n 6 \n</figure-number><suffix>\n slash \n</suffix></figure></figured-bass>` +
				`<sound><swing><first>2</first><second>1</second><swing-type>\n 16th \n</swing-type></swing></sound>` +
				`<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>\n 1 \n</voice><type>eighth</type><time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes><normal-type>\n eighth \n</normal-type></time-modification><accidental>\n sharp \n</accidental><stem>\n up \n</stem><notehead>\n x \n</notehead><staff>\n 1 \n</staff><beam number="1">\n begin \n</beam><notations><tuplet type="start"><tuplet-actual><tuplet-number>3</tuplet-number><tuplet-type>\n eighth \n</tuplet-type></tuplet-actual></tuplet><ornaments><accidental-mark>\n flat \n</accidental-mark></ornaments><technical><hole><hole-closed>\n half \n</hole-closed><hole-shape>\n oval \n</hole-shape></hole><arrow><arrow-direction>\n up \n</arrow-direction><arrow-style>\n single \n</arrow-style><circular-arrow>\n clockwise \n</circular-arrow></arrow><handbell>\n damp \n</handbell></technical></notations><lyric number="1"><syllabic>\n begin \n</syllabic><text>la</text></lyric></note>` +
				`<note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><voice>\n 1 \n</voice><type>eighth</type><beam number="1">\n end \n</beam></note>` +
				`<note><rest><display-step>\n B \n</display-step><display-octave>4</display-octave></rest><duration>4</duration><voice>1</voice><type>quarter</type></note>`,
			`<part-group type="start" number="1"><group-symbol>\n bracket \n</group-symbol><group-barline>\n yes \n</group-barline></part-group>`,
			`<part-group type="stop" number="1"/>`,
		);
		const doc = new MDOMParser().parseFromString(xml);
		const part = doc.score.parts[0]!;
		const measure = part.measures[0]!;
		const [firstNote, secondNote, restNote] = measure.notes;

		const attrs = measure.child("attributes")!;
		const keys = attrs.childrenOfType(Key);
		const times = attrs.childrenOfType(Time);
		expect(keys[0]!.mode).toBe("minor");
		expect(keys[1]!.alterations[0]!.step).toBe("F");
		expect(keys[1]!.alterations[0]!.accidental).toBe("sharp");
		expect(times[0]!.beats).toBe("3");
		expect(times[0]!.beatType).toBe("8");
		expect(times[0]!.components).toEqual([{ beats: "3", beatType: "8" }]);
		expect(times[0]!.interchangeable!.relation).toBe("equals");
		expect(times[0]!.interchangeable!.components).toEqual([
			{ beats: "6", beatType: "8" },
		]);
		expect(part.partSymbol).toBe("brace");
		expect(attrs.childrenOfType(StaffDetails)[0]!.staffTunings[0]!.step).toBe(
			"E",
		);
		expect(measure.measureStyles[0]!.slashType).toBe("quarter");
		expect(measure.measureStyles[0]!.exceptVoices).toEqual(["2"]);
		expect(attrs.childrenOfType(ForPart)[0]!.partClef!.sign).toBe("F");

		const dir1 = measure.directions[0]!;
		expect(dir1.voice).toBe("2");
		expect(dir1.staff).toBe("1");
		const met1 = dir1.metronomes[0]!;
		expect(met1.beatUnits.map((unit) => unit.type)).toEqual([
			"quarter",
			"eighth",
		]);
		expect(met1.beatUnitGroups.map((group) => group.type)).toEqual([
			"quarter",
			"eighth",
		]);
		expect(met1.relationOperator).toBe("equals");

		const dir2 = measure.directions[1]!;
		const met2 = dir2.metronomes[0]!;
		expect(met2.relation!.left[0]!.type).toBe("eighth");
		expect(met2.relation!.left[0]!.beams).toEqual(["begin"]);
		expect(met2.relation!.left[0]!.beamDetails[0]!.value).toBe("begin");

		const harm1 = measure.harmonies[0]!;
		expect(harm1.staff).toBe("1");
		expect(harm1.chords[0]!.root!.step).toBe("C");
		expect(harm1.chords[0]!.kind!.value).toBe("major-seventh");
		expect(harm1.chords[0]!.bass!.step).toBe("E");
		expect(harm1.chords[0]!.degrees[0]!.type).toBe("add");
		expect(harm1.frame!.frameNotes[0]!.fingering).toBe("2");

		const harm2 = measure.harmonies[1]!;
		expect(harm2.chords[0]!.numeral!.key!.mode).toBe("minor");

		const fig = measure.figuredBasses[0]!.figures[0]!;
		expect(fig.prefix).toBe("sharp");
		expect(fig.number).toBe("6");
		expect(fig.suffix).toBe("slash");

		expect(measure.sounds[0]!.swing!.unit).toBe(0.25);

		expect(firstNote!.voice).toBe("1");
		expect(firstNote!.staff).toBe("1");
		expect(firstNote!.timeModification!.normalType).toBe("eighth");
		expect(firstNote!.accidental!.value).toBe("sharp");
		expect(firstNote!.stem).toBe("up");
		expect(firstNote!.notehead!.value).toBe("x");
		expect(firstNote!.beams[0]!.beamValue).toBe("begin");
		expect(firstNote!.beams[0]!.partner).toBe(secondNote!.beams[0]!);
		expect(groupBeamRuns(measure.notes).map((run) => run.notes)).toEqual([
			[firstNote!, secondNote!],
		]);
		expect(firstNote!.tuplets[0]!.actual!.type).toBe("eighth");
		expect(firstNote!.ornaments[0]!.accidentalMark).toBe("flat");
		expect(firstNote!.technicals[0]!.hole!.closed).toBe("half");
		expect(firstNote!.technicals[0]!.hole!.shape).toBe("oval");
		expect(firstNote!.technicals[1]!.arrow!.direction).toBe("up");
		expect(firstNote!.technicals[1]!.arrow!.style).toBe("single");
		expect(firstNote!.technicals[1]!.arrow!.circular).toBe("clockwise");
		expect(firstNote!.technicals[2]!.handbell).toBe("damp");
		expect(firstNote!.lyrics[0]!.syllabic).toBe("begin");

		expect(restNote!.restPosition!.step).toBe("B");

		expect(doc.score.partGroups[0]!.symbol).toBe("bracket");
		expect(doc.score.partGroups[0]!.barline).toBe("yes");
	});

	it("preserves padded XML verbatim on round-trip serialization", () => {
		const xml = wrap(
			`<attributes><divisions>4</divisions><clef><sign>\n  G\n </sign><line>2</line></clef></attributes><note><pitch><step>\n   A\n  </step><octave>4</octave></pitch><duration>16</duration><voice>1</voice><type>\n   whole\n  </type></note><barline location="right"><bar-style>\n   light-light\n  </bar-style></barline>`,
		);
		const doc = new MDOMParser().parseFromString(xml);
		const measure = doc.score.parts[0]!.measures[0]!;
		expect(measure.notes[0]!.pitch!.step).toBe("A");
		expect(measure.notes[0]!.type).toBe("whole");
		expect(measure.barlines[0]!.barStyle).toBe("light-light");
		expect(new MusicXMLSerializer().serializeToString(doc)).toContain(
			"<step>\n   A\n  </step>",
		);
		expect(new MusicXMLSerializer().serializeToString(doc)).toContain(
			"<type>\n   whole\n  </type>",
		);
		expect(new MusicXMLSerializer().serializeToString(doc)).toContain(
			"<bar-style>\n   light-light\n  </bar-style>",
		);
	});

	it("keeps leading and trailing spaces in free text like lyrics and words", () => {
		const xml = wrap(
			`<direction><direction-type><words>  dolce  </words></direction-type></direction><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type><lyric number="1"><text>  la  </text></lyric></note>`,
		);
		const doc = new MDOMParser().parseFromString(xml);
		const measure = doc.score.parts[0]!.measures[0]!;

		expect(measure.directions[0]!.words).toEqual(["  dolce  "]);
		expect(measure.notes[0]!.lyrics[0]!.syllable).toBe("  la  ");
		expect(measure.notes[0]!.lyrics[0]!.runs[0]!.text).toBe("  la  ");
	});
});
