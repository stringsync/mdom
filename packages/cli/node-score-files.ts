import type { Fs } from "core/system";
import type { ScoreFiles, ScoreWriteOptions } from "./score-files";

export class NodeScoreFiles implements ScoreFiles {
	constructor(private readonly fs: Fs) {}

	async read(path: string): Promise<Uint8Array<ArrayBuffer>> {
		return new Uint8Array(await this.fs.readBytes(path));
	}

	async write(
		path: string,
		bytes: Uint8Array,
		opts: ScoreWriteOptions,
	): Promise<void> {
		if (!opts.overwrite && (await this.fs.exists(path))) {
			throw new Error(
				`Output already exists: ${path}. Use --force to replace it.`,
			);
		}
		await this.fs.writeBytes(path, bytes);
	}
}
