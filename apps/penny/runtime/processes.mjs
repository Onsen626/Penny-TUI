// Track child processes started by one supervisor run so the UI can confirm they exited.
export function createProcessTracker() {
	const live = new Set();
	let waiters = [];
	const settle = () => {
		if (live.size) return;
		const pending = waiters;
		waiters = [];
		for (const resolve of pending) resolve(true);
	};
	return {
		track(child) {
			if (!child || live.has(child)) return;
			live.add(child);
			// `close` fires after spawn errors too, so a missing command cannot leak an entry.
			child.once("close", () => {
				live.delete(child);
				settle();
			});
		},
		get size() {
			return live.size;
		},
		async waitForExit({ timeoutMs = 10_000 } = {}) {
			if (!live.size) return true;
			return await new Promise((resolve) => {
				let done = false;
				const finish = (ok) => {
					if (done) return;
					done = true;
					clearTimeout(timer);
					resolve(ok);
				};
				const timer = setTimeout(() => finish(false), timeoutMs);
				waiters.push(() => finish(true));
			});
		},
	};
}
