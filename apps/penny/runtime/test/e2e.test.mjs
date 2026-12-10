// Penny-TUI #3: every imported tool reaches a real command, or names the binary it needs.
import assert from "node:assert/strict";
import { access, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { createGateway } from "../gateway.mjs";
import { loadProfile } from "../profiles.mjs";

const root = join(import.meta.dirname, "..");
const catalog = await loadCatalog(root);
const profile = await loadProfile("single", catalog, root);

// `ffuf` needs a readable wordlist and the cracking tools need a hash file; the suite writes its
// own so it never depends on a leftover.
const wordlist = join(tmpdir(), "penny-e2e-words.txt");
const hashes = join(tmpdir(), "penny-e2e-hashes.txt");
await writeFile(wordlist, "admin\nlogin\n");
await writeFile(hashes, "5f4dcc3b5aa765d61d8327deb882cf99\n");

// A plausible first call per tool. Arguments are not secrets, and the commands may fail: the
// point is that each one starts.
const sample = {
	amass: { domain: "example.com" },
	"api-schema-analyzer": { schema_url: "/tmp/schema.json" },
	arjun: { url: "http://127.0.0.1/" },
	"arp-scan": { target: "127.0.0.1" },
	bloodhound: { domain: "example.com" },
	dalfox: { url: "http://127.0.0.1/" },
	dirsearch: { url: "http://127.0.0.1/" },
	dnsenum: { domain: "example.com" },
	dnslog: { operation: "get_domain" },
	dotdotpwn: { target: "127.0.0.1" },
	"enum4linux-ng": { target: "127.0.0.1" },
	exec: { command: "printf e2e" },
	"execute-python-script": { script: "print('e2e')" },
	ffuf: { url: "http://127.0.0.1/", wordlist },
	fscan: { target: "127.0.0.1", ports: "1" },
	clair: { image: "alpine:latest" },
	pacu: { session_name: "penny-e2e" },
	zap: { target: "http://127.0.0.1/", scan_type: "baseline" },
	fierce: { domain: "example.com" },
	gau: { domain: "example.com" },
	"graphql-scanner": { endpoint: "http://127.0.0.1/graphql" },
	hashpump: { signature: "a", data: "b", key_length: "1", append_data: "d" },
	"http-framework-test": { url: "http://127.0.0.1/" },
	hydra: { service: "ssh", target: "127.0.0.1", username: "u", password: "p" },
	impacket: { script: "whoami" },
	"install-python-package": { packages: "six" },
	jaeles: { url: "http://127.0.0.1/" },
	"jwt-analyzer": { jwt_token: "eyJhbGciOiJub25lIn0.e30." },
	katana: { url: "http://127.0.0.1/" },
	linpeas: {},
	masscan: { target: "127.0.0.1", ports: "1" },
	metasploit: { module: "auxiliary/scanner/http/http_version", options: "RHOSTS=127.0.0.1" },
	msfvenom: { payload: "linux/x64/shell_reverse_tcp" },
	nbtscan: { target: "127.0.0.1" },
	netexec: { target: "127.0.0.1" },
	nikto: { target: "127.0.0.1" },
	nmap: { target: "127.0.0.1", ports: "1" },
	nuclei: { target: "http://127.0.0.1/" },
	paramspider: { domain: "example.com" },
	responder: { interface: "lo" },
	rpcclient: { target: "127.0.0.1", command: "enumdomusers" },
	rustscan: { target: "127.0.0.1" },
	smbmap: { target: "127.0.0.1" },
	sqlmap: { url: "http://127.0.0.1/" },
	subfinder: { domain: "example.com" },
	wafw00f: { target: "http://127.0.0.1/" },
	waybackurls: { domain: "example.com" },
	wpscan: { url: "http://127.0.0.1/" },
	x8: { url: "http://127.0.0.1/" },
	hashcat: { hash_file: hashes, hash_type: "1000" },
	john: { hash_file: hashes },
	strings: { file_path: "/bin/ls" },
	curl: { url: "http://127.0.0.1/", max_time: 2 },
	wget: { url: "http://127.0.0.1/" },
	xsser: { url: "http://127.0.0.1/" },
};

/** Resolve `command` the way a shell would: absolute path, or a PATH entry. */
async function resolves(command) {
	const dirs = (process.env.PATH ?? "").split(":").filter(Boolean);
	const candidates = command.startsWith("/") ? [command] : dirs.map((dir) => join(dir, command));
	for (const candidate of candidates) {
		try {
			await access(candidate);
			return true;
		} catch {
			// Try the next PATH entry.
		}
	}
	return false;
}

test("every profile tool starts its command or reports the missing binary", async () => {
	const gateway = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: "/tmp", timeoutMs: 30_000 });
	const unreachable = [];
	for (const name of profile.roles[0].tools) {
		const tool = catalog.tools.get(name);
		const reply = await gateway.call(name, sample[name] ?? {});
		// A missing binary and a bad argument are different failures; only the first is a wiring bug.
		if (reply.content.startsWith("unknown or disabled tool:")) unreachable.push(`${name}: not registered`);
		else if (!(await resolves(tool.command)) && reply.content !== `command not found: ${tool.command}`) {
			unreachable.push(`${name}: expected a missing-binary report, got ${reply.content.split("\n")[0]}`);
		}
	}
	assert.deepEqual(unreachable, []);
});

test("an argument the YAML requires is refused before the command starts", async () => {
	const gateway = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: "/tmp", timeoutMs: 30_000 });
	assert.deepEqual(await gateway.call("nmap", {}), {
		content: "missing required argument: nmap.target",
		isError: true,
	});
});

test("every imported skill loads with its instructions and files", async () => {
	const gateway = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: "/tmp" });
	for (const name of catalog.skills.keys()) {
		const reply = await gateway.call("skill", { name });
		assert.equal(reply.isError, false, name);
		assert.ok(reply.content.includes(`Skill directory: ${join(root, "skills", name)}`), name);
		assert.ok(reply.content.includes("---\nname:"), name);
	}
});
