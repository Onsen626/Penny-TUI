// Print the effective configuration only after both offline profiles pass startup checks.
import { compareProfiles, loadProfile } from "./load.mjs";

try {
	const profiles = compareProfiles(await loadProfile("single"), await loadProfile("supervisor"));
	console.log(JSON.stringify({ equivalent: true, profiles }, null, 2));
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
