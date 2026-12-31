// SPDX-License-Identifier: MPL-2.0
// Adapted from alphaTab's PartConfiguration/LayoutConfiguration format handling.
// Copyright © 2025 Daniel Kuschny and Contributors. See THIRD_PARTY.md.
import type { MDocument } from "./m-document";

/** Settings decoded from a Guitar Pro 7/8 `PartConfiguration` entry. */
export interface GuitarProPartConfiguration {
	tablature: boolean[];
	multiTrackMultiBarRest: boolean;
	perTrackMultiBarRest: boolean[];
}

/** The first score view controls whether internal strings are shown as tablature. */
export class GuitarProConfiguration {
	read(bytes: Uint8Array): GuitarProPartConfiguration {
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		let offset = 0;
		const int = () => {
			if (offset + 4 > bytes.length) {
				throw new Error("Truncated Guitar Pro PartConfiguration");
			}
			const count = view.getInt32(offset);
			offset += 4;
			if (count < 0 || count > bytes.length) {
				throw new Error("Invalid Guitar Pro PartConfiguration count");
			}
			return count;
		};
		const views = int();
		const tablature: boolean[] = [];
		let multiTrackMultiBarRest = false;
		const perTrackMultiBarRest: boolean[] = [];
		for (let i = 0; i < views; i++) {
			if (offset >= bytes.length) {
				throw new Error("Truncated Guitar Pro PartConfiguration");
			}
			const isMultiRest = bytes[offset++]! !== 0;
			if (i === 0) {
				multiTrackMultiBarRest = isMultiRest;
			} else {
				perTrackMultiBarRest.push(isMultiRest);
			}
			const count = int();
			if (offset + count > bytes.length) {
				throw new Error("Truncated Guitar Pro PartConfiguration");
			}
			for (let j = 0; j < count; j++) {
				const flags = bytes[offset++]!;
				if (i === 0) {
					tablature.push((flags & 2) !== 0);
				}
			}
		}
		return { tablature, multiTrackMultiBarRest, perTrackMultiBarRest };
	}

	readTablature(bytes: Uint8Array): boolean[] {
		return this.read(bytes).tablature;
	}

	write(document: MDocument): { part: Uint8Array; layout: Uint8Array } {
		const flags: number[] = [];
		const perTrackMultiBarRest: boolean[] = [];
		for (const scorePart of document.score.parts) {
			const first = scorePart.measures[0]!;
			const staffCount = first.staveCount;
			// Match GuitarProScoreWriter's split of >2-staff parts into consecutive tracks of up to two staves.
			for (let firstStaff = 1; firstStaff <= staffCount; firstStaff += 2) {
				let hasTuning = false;
				let hasMultiRest = false;
				for (
					let staff = firstStaff;
					staff <= Math.min(firstStaff + 1, staffCount);
					staff++
				) {
					const staffId = String(staff);
					if (first.getStaffTunings(staffId).length) {
						hasTuning = true;
					}
					if (
						scorePart.measures.some(
							(measure) => (measure.getMultiRestCount(staffId) ?? 0) > 1,
						)
					) {
						hasMultiRest = true;
					}
				}
				flags.push(hasTuning ? 3 : 1);
				perTrackMultiBarRest.push(hasMultiRest);
			}
		}
		const multiTrackMultiBarRest =
			perTrackMultiBarRest.length > 0 && perTrackMultiBarRest.every(Boolean);
		const part = new Uint8Array(13 + flags.length * 7);
		const view = new DataView(part.buffer);
		view.setInt32(0, flags.length + 1);
		part[4] = multiTrackMultiBarRest ? 1 : 0;
		view.setInt32(5, flags.length);
		part.set(flags, 9);
		let offset = 9 + flags.length;
		for (const [index, flag] of flags.entries()) {
			part[offset] = perTrackMultiBarRest[index] ? 1 : 0;
			view.setInt32(offset + 1, 1);
			part[offset + 5] = flag;
			offset += 6;
		}
		view.setInt32(offset, 1);
		const layout = new Uint8Array(6 + flags.length * 2);
		new DataView(layout.buffer).setInt32(0, 4);
		layout[5] = document.score.parts.some(
			(part) =>
				new Set(part.measures[0]!.notes.map((note) => note.voice)).size > 1,
		)
			? 255
			: 0;
		layout.fill(255, 6);
		return { part, layout };
	}
}
