import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryLogger } from "core/log";
import { serve, view } from "core/ship";
import { FakePs } from "core/system/testing";
import { CHANGELOG_DIR, createMdomShip, mdomShip } from "./ship";

test("mdom ships to npm through its mirror, at the bump asked for, and stamps its changelog", () => {
	const plan = view(mdomShip, { bump: "minor" });
	expect(plan.name).toBe("@stringsync/mdom");
	expect(plan.bump).toBe("minor");
	expect(plan.dependencies).toEqual([]);
	expect(mdomShip.changelog).toBe(CHANGELOG_DIR);
	expect(plan.steps.map((each) => each.id)).toEqual([
		"login",
		"test",
		"version",
		"workflow",
		"mirror",
		"first-publish",
		"trust",
		"publish",
		"tag",
		"stamp",
	]);
	const stamp = plan.steps.find((each) => each.id === "stamp");
	expect(stamp?.dependencies).toEqual(["tag"]);
});

test("mdom counts unshipped commits since its newest release tag", async () => {
	const commands: string[] = [];
	const count = await mdomShip.unshipped?.({
		sh: async (command: string) => {
			commands.push(command);
			return "2\n";
		},
	});
	expect(count).toBe(2);
	expect(commands[0]).toContain("refs/tags/@stringsync/mdom@*");
	expect(commands[0]).toContain(
		"'mdom/packages/mdom' 'core/packages/core/disposable' 'core/packages/core/events'",
	);
});

describe("mdom changelog and bump suggestions", () => {
	let root: string;

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), "mdom-ship-changelog-"));
		await mkdir(join(root, CHANGELOG_DIR, "unreleased"), { recursive: true });
		await mkdir(join(root, CHANGELOG_DIR, "releases"), { recursive: true });
		await mkdir(join(root, CHANGELOG_DIR, "internal"), { recursive: true });
	});

	afterEach(async () => {
		await rm(root, { recursive: true, force: true });
	});

	test("suggests the highest bump from pending entries under mdom/changelog/unreleased", async () => {
		await writeFile(
			join(root, CHANGELOG_DIR, "unreleased", "fix-grace.md"),
			"---\nbump: patch\ncategory: fixed\n---\nFix grace note export.\n",
		);
		await writeFile(
			join(root, CHANGELOG_DIR, "unreleased", "add-tuplet.md"),
			"---\nbump: minor\ncategory: added\n---\nSupport nested tuplets.\n",
		);
		const target = createMdomShip(root);
		const suggestion = await target.suggest?.({
			sh: async () => "0\n",
		});
		expect(suggestion).toMatchObject({
			bump: "minor",
			reason: "1 added, 1 fixed",
		});
		expect(suggestion?.notes).toContain("### Added");
		expect(suggestion?.notes).toContain("Support nested tuplets.");
		expect(suggestion?.notes).toContain("### Fixed");
		expect(suggestion?.notes).toContain("Fix grace note export.");
	});

	test("falls back to patch for internal-only unshipped commits and returns undefined when clean", async () => {
		const target = createMdomShip(root);
		const commands: string[] = [];
		const internalOnly = await target.suggest?.({
			sh: async (command: string) => {
				commands.push(command);
				return "3\n";
			},
		});
		expect(internalOnly).toMatchObject({
			bump: "patch",
			reason: "internal changes only",
			entries: [],
		});
		expect(commands[0]).toContain("refs/tags/@stringsync/mdom@*");

		const clean = await target.suggest?.({
			sh: async () => "0\n",
		});
		expect(clean).toBeUndefined();
	});

	test("serves bounded changelog inspection via ship changelog", async () => {
		await writeFile(
			join(root, CHANGELOG_DIR, "unreleased", "add-tuplet.md"),
			"---\nbump: minor\ncategory: added\n---\nSupport nested tuplets.\n",
		);
		await writeFile(
			join(root, CHANGELOG_DIR, "releases", "0.9.0.md"),
			"## 0.9.0 (2026-12-03)\n\n### Fixed\n\n- Fix slur tie-breaking.\n",
		);
		await writeFile(
			join(root, CHANGELOG_DIR, "internal", "0.9.1.md"),
			"## 0.9.1 (2026-12-04)\n\n- Tidy parser helper (abc1234)\n",
		);

		const log = new MemoryLogger();
		const ps = new FakePs();
		await serve(mdomShip, ["changelog"], { log, ps, root });
		const output = log.entries.map((entry) => String(entry.message)).join("\n");
		expect(ps.getExitCode()).toBe(0);
		expect(output).toContain("## Unreleased (suggested: minor, 1 added)");
		expect(output).toContain("## 0.9.0 (2026-12-03)");

		const internalLog = new MemoryLogger();
		const internalPs = new FakePs();
		await serve(mdomShip, ["changelog", "--internal", "--json"], {
			log: internalLog,
			ps: internalPs,
			root,
		});
		expect(internalPs.getExitCode()).toBe(0);
		const parsed = JSON.parse(String(internalLog.entries[0]?.message));
		expect(parsed).toMatchObject({
			kind: "internal",
			releases: [expect.objectContaining({ version: "0.9.1" })],
		});
	});
});
