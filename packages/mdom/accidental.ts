import { MElement } from "./m-element";
import { required } from "./m-node";
import type { SymbolSize } from "./note";
import { colorOf } from "./print-style";

/**
 * An `<accidental>`: the *printed* accidental glyph on a note (sharp, flat,
 * natural, ...), distinct from `<pitch><alter>`, which is the sounding pitch. A
 * renderer needs the glyph to size the note, and cautionary parentheses or
 * brackets widen it further, so those are surfaced too.
 */
export class Accidental extends MElement {
	constructor() {
		super("accidental");
	}

	/** The glyph name (sharp/flat/natural/...): required text on an `<accidental>`. */
	get value(): string {
		return required(this.text?.trim(), "value of <accidental>");
	}

	/** Whether this is a cautionary (reminder) accidental, `cautionary="yes"`. */
	get cautionary(): boolean {
		return this.getAttribute("cautionary") === "yes";
	}

	/** Whether it's drawn in parentheses, which adds width. */
	get parentheses(): boolean {
		return this.getAttribute("parentheses") === "yes";
	}

	/** Whether it's drawn in brackets, which adds width. */
	get bracket(): boolean {
		return this.getAttribute("bracket") === "yes";
	}

	/**
	 * Whether this is an editorial accidental, `editorial="yes"`. It prints the
	 * same as {@link bracket}: an addition by the editor, not the composer.
	 */
	get editorial(): boolean {
		return this.getAttribute("editorial") === "yes";
	}

	/**
	 * The `size` the glyph is drawn at (a cue or grace-cue accidental is
	 * smaller, a large one bigger); null when unstated, which means full.
	 */
	get size(): SymbolSize | null {
		const size = this.getAttribute("size");
		return size === "full" ||
			size === "cue" ||
			size === "grace-cue" ||
			size === "large"
			? size
			: null;
	}

	/** Set the drawn `size`, or remove it with null. */
	setSize(size: SymbolSize | null): void {
		if (size === null) {
			this.removeAttribute("size");
		} else {
			this.setAttribute("size", size);
		}
	}

	/** The normalized `color`; null when unset. */
	get color(): string | null {
		return colorOf(this);
	}
}
