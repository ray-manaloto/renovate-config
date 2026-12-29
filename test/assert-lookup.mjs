// Asserts the policy in default.json against a Renovate lookup report.
// usage: node assert-lookup.mjs <report.json>
//
// The report comes from `renovate --platform=local --dry-run=lookup` run over
// test/fixtures. Lookup stops before branch processing, so approval, automerge
// and release-age decisions are resolved here with Renovate's own packageRules
// matcher (the same one the bot runs), fed with every update in the report.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const preset = JSON.parse(readFileSync(join(here, "..", "default.json"), "utf8"));
const report = JSON.parse(readFileSync(process.argv[2], "utf8"));

// RENOVATE_DIR is the installed renovate package (set by lookup.sh).
const renovateRoot = process.env.RENOVATE_DIR;
if (!renovateRoot) throw new Error("set RENOVATE_DIR to the renovate package directory");
const { applyPackageRules } = await import(pathToFileURL(join(renovateRoot, "dist/util/package-rules/index.js")).href);

const failures = [];
const check = (ok, message) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
	if (!ok) failures.push(message);
};

const files = report.repositories.local.packageFiles;
const rows = [];
for (const [manager, entries] of Object.entries(files)) {
	for (const entry of entries) {
		for (const dep of entry.deps) {
			for (const update of dep.updates ?? []) {
				rows.push({ manager, packageFile: entry.packageFile, dep, update });
			}
		}
	}
}

// Resolve the policy fields for one update, starting from the preset's own
// top-level values (the preset's packageRules are applied on top).
const baseKeys = ["minimumReleaseAge", "minimumReleaseAgeBehaviour", "minimumReleaseAgeBuffer", "internalChecksFilter"];
const resolve1 = async ({ manager, packageFile, dep, update }) => {
	const config = {
		...Object.fromEntries(baseKeys.map((key) => [key, preset[key]])),
		manager,
		packageFile,
		depName: dep.depName,
		packageName: dep.packageName ?? dep.depName,
		datasource: dep.datasource,
		currentValue: dep.currentValue,
		depType: dep.depType,
		updateType: update.updateType,
		isMajor: update.updateType === "major",
		packageRules: preset.packageRules,
	};
	return applyPackageRules(config, "lookup");
};

const resolved = [];
for (const row of rows) {
	const config = await resolve1(row);
	resolved.push({ ...row, config, branch: row.update.branchName });
}

const table = resolved.map((r) => ({
	dep: r.dep.depName,
	ds: r.dep.datasource,
	type: r.update.updateType,
	branch: r.branch,
	age: r.config.minimumReleaseAge ?? "none",
	behaviour: r.config.minimumReleaseAgeBehaviour,
	approval: r.config.dependencyDashboardApproval === true,
	automerge: r.config.automerge === false ? "off" : "inherited",
}));
console.table(table);

// 1. The mise group: every pin site lands on one branch.
const mise = resolved.filter(
	(r) => ["jdx/mise", "ghcr.io/jdx/mise"].includes(r.dep.packageName) && r.update.updateType !== "pinDigest" && r.update.updateType !== "major",
);
const miseSites = new Set(mise.map((r) => `${r.manager}:${r.packageFile}`));
check(
	["mise.toml", ".github/workflows/ci.yml", "Dockerfile"].every((f) => [...miseSites].some((s) => s.endsWith(`:${f}`))),
	`mise sites found: ${[...miseSites].join(", ")}`,
);
check(new Set(mise.map((r) => r.branch)).size === 1, `mise group is one branch: ${[...new Set(mise.map((r) => r.branch))].join(", ")}`);
check(mise.every((r) => /^\d{4}\.\d+\.\d+$/.test(r.update.newValue) && !r.update.newValue.startsWith("v")), "mise new values carry no v prefix");

// 2. Majors need approval and never automerge, and sit on their own branch.
const majors = resolved.filter((r) => r.update.updateType === "major");
check(majors.length >= 2, `fixtures produce major updates (${majors.map((r) => r.dep.depName).join(", ")})`);
for (const r of majors) {
	check(r.config.dependencyDashboardApproval === true && r.config.automerge === false, `major ${r.dep.depName} awaits approval, no automerge`);
	check(!mise.some((m) => m.branch === r.branch), `major ${r.dep.depName} is not on the mise branch`);
}

// 3. Our own preset pins (renovate-config, hk-config by tag or by commit sha)
// need no approval. Tag pins and the preset pin automerge; commit pins (git-refs)
// never automerge, because they carry no version. Majors keep the gate.
const ownPins = resolved.filter((r) => ["hk-config", "ray-manaloto/renovate-config"].includes(r.dep.depName));
check(ownPins.some((r) => r.dep.depName === "hk-config" && r.dep.datasource === "github-releases"), "fixtures produce an hk-config tag update");
check(ownPins.some((r) => r.dep.depName === "ray-manaloto/renovate-config"), "fixtures produce a renovate-config preset update");
for (const r of ownPins) {
	if (r.update.updateType === "major") {
		check(r.config.dependencyDashboardApproval === true && r.config.automerge === false, `own pin ${r.dep.depName} major awaits approval, no automerge`);
	} else if (r.dep.datasource === "git-refs") {
		check(r.config.dependencyDashboardApproval !== true && r.config.automerge === false, `own pin ${r.dep.depName} commit pin needs no approval, no automerge`);
	} else {
		check(r.config.dependencyDashboardApproval !== true && r.config.automerge !== false, `own pin ${r.dep.depName} ${r.update.updateType} needs no approval and automerges`);
	}
}
const sha40 = /^[a-f0-9]{40}$/;
const shaPins = resolved.filter((r) => r.dep.depName === "hk-config" && r.dep.datasource === "git-refs");
for (const file of ["hk-sha/hk.pkl", "hk-git/hk.pkl"]) {
	const here = shaPins.filter((r) => r.packageFile === file);
	check(here.length === 2 && here.every((r) => r.manager === "regex"), `${file} commit pins (amends and import) are extracted by the regex manager`);
}
check(shaPins.length === 4, "all four hk.pkl commit pins (raw-URL and hk:/git/ amends and import) are extracted");
check(
	shaPins.every((r) => sha40.test(r.dep.currentDigest) && r.dep.currentValue === "main" && r.update.updateType === "digest" && sha40.test(r.update.newDigest) && r.update.newDigest !== r.dep.currentDigest),
	"hk.pkl commit pins resolve a newer digest on main",
);
check(
	new Set(shaPins.map((r) => r.branch)).size === 1 && ownPins.filter((r) => r.dep.depName === "hk-config" && r.update.updateType !== "major").every((r) => r.branch === shaPins[0].branch),
	"hk-config tag and commit pins share one branch",
);
check(shaPins.every((r) => r.config.dependencyDashboardApproval !== true && r.config.automerge === false), "hk.pkl commit pins need no approval but never automerge (no version, so no major gate)");
const actionsPolicy = await applyPackageRules(
	{ depName: "ray-manaloto/actions", packageName: "ray-manaloto/actions", datasource: "github-tags", updateType: "digest", packageRules: preset.packageRules },
	"lookup",
);
check(actionsPolicy.dependencyDashboardApproval === true && actionsPolicy.automerge === false, "ray-manaloto/actions still awaits approval, no automerge");

// 4. Release age: one hour from the preset, none for jdx and ray-manaloto.
const third = resolved.filter((r) => ["node", "actions/checkout"].includes(r.dep.depName) && r.update.updateType !== "pin" && r.update.updateType !== "pinDigest");
check(third.length > 0 && third.every((r) => r.config.minimumReleaseAge === "1 hour"), "third-party updates carry minimumReleaseAge 1 hour");
check(third.every((r) => r.config.minimumReleaseAgeBehaviour === "timestamp-required"), "third-party updates require a release timestamp");
const own = resolved.filter((r) => ["ray-manaloto/hk-config", "jdx/mise", "jdx/hk"].includes(r.dep.packageName) || r.dep.packageName === "ghcr.io/jdx/mise");
check(own.length > 0 && own.every((r) => !r.config.minimumReleaseAge), "jdx and ray-manaloto updates have no release age");
const attachments = resolved.filter((r) => r.dep.datasource === "github-release-attachments");
check(attachments.length > 0 && attachments.every((r) => r.config.minimumReleaseAgeBehaviour === "timestamp-optional"), "github-release-attachments is timestamp-optional");
const docker = resolved.filter((r) => r.dep.datasource === "docker");
check(docker.length > 0 && docker.every((r) => r.config.minimumReleaseAgeBehaviour === "timestamp-optional"), "docker (no ghcr timestamps) is timestamp-optional");
const pins = resolved.filter((r) => ["pin", "pinDigest"].includes(r.update.updateType));
check(pins.length > 0 && pins.every((r) => !r.config.minimumReleaseAge), "pin and pinDigest updates carry no release age");

// 5. requires-python must never be rewritten to a pin.
const pep = (files.pep621 ?? []).flatMap((e) => e.deps).filter((d) => d.depName === "python");
check(pep.length > 0, "pep621 requires-python is still extracted (so the disable below is meaningful)");
check(!resolved.some((r) => r.manager === "pep621" && r.dep.depName === "python" && r.config.enabled !== false), "pep621 requires-python is not updated");
check(third.every((r) => r.update.releaseTimestamp), "third-party updates carry a releaseTimestamp (timestamp-required cannot stall)");

// 6. Lock file maintenance has no age of its own.
check(preset.lockFileMaintenance.minimumReleaseAge === null, "lockFileMaintenance.minimumReleaseAge is null");

// 7. One writer per site: a mise pin site yields exactly one dependency record
// per (file, field), so no two managers race over the same bytes.
const miseDeps = resolved.filter((r) => ["jdx/mise", "ghcr.io/jdx/mise"].includes(r.dep.packageName) && r.update.updateType !== "pinDigest" && r.update.updateType !== "major");
const perSite = new Map(); // site -> distinct dependency records (one record can carry several updates)
for (const r of miseDeps) { const k = `${r.packageFile}:${r.dep.currentValue}`; perSite.set(k, (perSite.get(k) ?? new Map()).set(r.dep, r.manager)); }
for (const [site, deps] of perSite) check(deps.size === 1, `mise site ${site} has exactly one writer (${[...deps.values()].join(",")})`);
check(!miseDeps.some((r) => r.manager === "jsonata" && r.packageFile.endsWith(".yml")), "no JSONata writer on workflow files (native github-actions owns with.version)");

// 8. hk lockstep: the hk-config-shaped fixture (presets.pkl, helpers.pkl, mise.toml)
// moves the floor, the package refs and the tool pin onto one branch and one version.
const hkSites = ["hk-config/presets.pkl", "hk-config/helpers.pkl", "hk-config/mise.toml"];
for (const site of hkSites) {
	const rowsHere = resolved.filter((r) => r.packageFile === site && r.dep.packageName === "jdx/hk" && r.update.updateType !== "major");
	check(rowsHere.length > 0, `hk site ${site} is extracted (${rowsHere.length} dep records)`);
}
const hkRows = resolved.filter((r) => hkSites.includes(r.packageFile) && r.dep.packageName === "jdx/hk" && r.update.updateType !== "major");
check(new Set(hkRows.map((r) => r.branch)).size === 1, `hk-config fixture bumps on one branch: ${[...new Set(hkRows.map((r) => r.branch))].join(", ")}`);
check(new Set(hkRows.map((r) => r.update.newValue)).size === 1, "hk-config fixture bumps to one version");
check(resolved.filter((r) => r.packageFile === "hk-config/presets.pkl" && r.dep.packageName === "jdx/hk" && r.update.updateType !== "major").length === 2, "presets.pkl: runtime amends and min_hk_version floor are both covered");
check(resolved.filter((r) => r.packageFile === "hk-config/helpers.pkl" && r.dep.packageName === "jdx/hk" && r.update.updateType !== "major").length === 2, "helpers.pkl: both package imports are covered");

if (failures.length > 0) {
	console.error(`\n${failures.length} assertion(s) failed`);
	process.exit(1);
}
console.log("\nall assertions passed");
