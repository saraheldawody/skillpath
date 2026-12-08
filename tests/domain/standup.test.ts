import { describe, expect, it } from "vitest";
import {
	checkStandupAnswer,
	currentTask,
	fallbackTask,
	hasLink,
	maxPieceLength,
} from "../../src/domain/standup.js";
import { dataset } from "./saved-path.js";

// Docker 0 -> 3: two tasks for level 1 -> 2, then two for 2 -> 3.
const docker = { skillId: 13, fromLevel: 0, toLevel: 3 };

describe("hasLink (D38)", () => {
	it.each([
		"Read the guide at https://example.com/docker",
		"See http://docs.local",
		"Go to www.learn-docker.tv and read the intro",
		"Read the getting started page on docker.com",
		"Take the course on LearnIt.IO",
	])("finds a link in %j", (text) => {
		expect(hasLink(text)).toBe(true);
	});

	it.each([
		"Write a Dockerfile for a small Node.js app and run it locally.",
		"Install Vue.js and create a component.",
		"Compare a list and a set in Python.",
	])("finds none in %j", (text) => {
		expect(hasLink(text)).toBe(false);
	});
});

describe("checkStandupAnswer (D38)", () => {
	it("gives the first piece, trimmed", () => {
		expect(
			checkStandupAnswer({
				pieces: [
					"  Write the Dockerfile's FROM and COPY lines.  ",
					"Build it.",
				],
			}),
		).toBe("Write the Dockerfile's FROM and COPY lines.");
	});

	it("refuses no pieces, an empty one, a too long one, or one with a link", () => {
		expect(checkStandupAnswer({ pieces: [] })).toBeUndefined();
		expect(
			checkStandupAnswer({ pieces: ["   ", "Build it."] }),
		).toBeUndefined();
		expect(
			checkStandupAnswer({ pieces: ["a".repeat(maxPieceLength + 1)] }),
		).toBeUndefined();
		expect(
			checkStandupAnswer({ pieces: ["Read www.example.com for 20 minutes."] }),
		).toBeUndefined();
	});

	it("takes a piece exactly as long as the limit", () => {
		const piece = "a".repeat(maxPieceLength);

		expect(checkStandupAnswer({ pieces: [piece] })).toBe(piece);
	});
});

describe("currentTask (D38)", () => {
	it("is the step's first task that is neither done nor locked", () => {
		expect(currentTask(docker, dataset.tasks, new Set())?.id).toBe(
			"docker-run-official-image",
		);
		expect(
			currentTask(docker, dataset.tasks, new Set(["docker-run-official-image"]))
				?.id,
		).toBe("docker-write-dockerfile");
		expect(
			currentTask(
				docker,
				dataset.tasks,
				new Set(["docker-run-official-image", "docker-write-dockerfile"]),
			)?.id,
		).toBe("docker-compose-app-and-db");
	});

	it("is undefined when every task of the step is done, or it has none", () => {
		const all = new Set(
			dataset.tasks.filter((t) => t.skillId === 13).map((t) => t.id),
		);

		expect(currentTask(docker, dataset.tasks, all)).toBeUndefined();
		expect(
			currentTask({ ...docker, toLevel: 1 }, dataset.tasks, new Set()),
		).toBe(undefined);
	});
});

describe("fallbackTask (D38)", () => {
	it("is the current task's words, or the challenge's line with no link", () => {
		const task = dataset.tasks.find((t) => t.id === "docker-write-dockerfile");

		expect(fallbackTask("Docker", task)).toBe(
			"Write a Dockerfile for a small Node.js app and run it locally.",
		);
		expect(fallbackTask("Docker", undefined)).toBe(
			"Read the official intro to Docker for 20 minutes.",
		);
	});
});
