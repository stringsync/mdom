import type { FermataShape } from "./note";
import type { Ottava } from "./octave-shift";
import type { OrnamentType } from "./ornament";

/** GPIF fermata types and the MusicXML shapes that print them. */
export const FERMATAS: ReadonlyMap<string, FermataShape> = new Map([
	["Short", "angled"],
	["Medium", "normal"],
	["Long", "square"],
]);

/** GPIF tremolo picking speeds and their tremolo slash counts. */
export const TREMOLOS: ReadonlyMap<string, number> = new Map([
	["1/2", 1],
	["1/4", 2],
	["1/8", 3],
]);

export const OTTAVAS: readonly Ottava[] = ["8va", "8vb", "15ma", "15mb"];

/** GPIF baroque ornament names and the MusicXML `<ornaments>` tags that print them. */
export const BAROQUE_ORNAMENTS: ReadonlyMap<string, OrnamentType> = new Map([
	["Turn", "turn"],
	["InvertedTurn", "inverted-turn"],
	// MusicXML <mordent> carries the vertical line (lower mordent); <inverted-mordent> has no line (upper).
	["UpperMordent", "inverted-mordent"],
	["LowerMordent", "mordent"],
]);

/** Inverse of {@link BAROQUE_ORNAMENTS}: MusicXML `<ornaments>` tags to GPIF `<Ornament>` names. */
export const MUSICXML_BAROQUE_ORNAMENTS: Partial<Record<OrnamentType, string>> =
	{
		turn: "Turn",
		"inverted-turn": "InvertedTurn",
		"inverted-mordent": "UpperMordent",
		mordent: "LowerMordent",
	};

/** GP4/GP5 trill period codes to GPIF XProperty 688062467 tick lengths (480 ticks per quarter). */
export const TRILL_PERIODS: Record<number, number> = {
	1: 120,
	2: 60,
	3: 30,
};
