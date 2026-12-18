// Run one tool command with bounded output and a hard timeout; failures come back as values.
import { spawn } from "node:child_process";

/** Run `command` with `argv`; returns `{ output, exitCode, timedOut, cancelled, missing, truncated }`. */
export function runCommand({ command, argv, cwd, timeoutMs = 300_000, maxBytes = 200 * 1024, signal, processes }) {
	return new Promise((done) => {
		const chunks = [];
		let size = 0;
		let truncated = false;
		let missing = false;
		let timedOut = false;
		let cancelled = false;
		let settled = false;
		const child = spawn(command, argv, {
			cwd,
			stdio: ["ignore", "pipe", "pipe"],
			detached: process.platform !== "win32",
		});
		processes?.track(child);
		const timeout = setTimeout(() => {
			timedOut = true;
			stop(child);
		}, timeoutMs);
		const abort = () => {
			cancelled = true;
			stop(child);
		};
		const collect = (chunk) => {
			if (size >= maxBytes) {
				truncated = true;
				return;
			}
			const room = maxBytes - size;
			chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
			size += Math.min(chunk.length, room);
			if (chunk.length > room) truncated = true;
		};
		const finish = (exitCode) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			signal?.removeEventListener("abort", abort);
			done({
				output: Buffer.concat(chunks).toString("utf8"),
				exitCode: timedOut || cancelled ? null : exitCode,
				timedOut,
				cancelled,
				missing,
				truncated,
			});
		};
		signal?.addEventListener("abort", abort, { once: true });
		if (signal?.aborted) abort();
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		child.on("error", (error) => {
			missing = error.code === "ENOENT";
			finish(null);
		});
		child.on("close", (exitCode) => finish(exitCode));
	});
}

// Tools that spawn helpers would outlive a plain kill, so signal the whole process group.
function stop(child) {
	try {
		if (process.platform === "win32") child.kill("SIGKILL");
		else process.kill(-child.pid, "SIGKILL");
	} catch {
		// The process already exited.
	}
}
