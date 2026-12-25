import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, rmSync } from "node:fs";
import { dirname, join, resolve, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, "upstream-manifest.json"), "utf8"));
const [sourceArg, destArg, ...flags] = process.argv.slice(2);
const allowed = new Set(["--reconstructed", "--with-candles", "--with-review"]);
if (!sourceArg || !destArg || flags.some(f => !allowed.has(f))) {
  console.error("Usage: node prs-lab/prepare-overlay.mjs <upstream> <new-output-dir> [--reconstructed] [--with-candles] [--with-review]");
  process.exit(2);
}
const src = resolve(sourceArg), dest = resolve(destArg);
if (existsSync(dest) || dest === src || dest.startsWith(src + sep) || src.startsWith(dest + sep)) {
  throw new Error("Destination must be a new directory outside the source checkout");
}
function git(args, cwd) { return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore","pipe","pipe"] }); }
if (!flags.includes("--reconstructed")) {
  if (git(["rev-parse","HEAD"], src).trim() !== manifest.commit) throw new Error("Unexpected upstream commit");
  if (git(["status","--porcelain","--untracked-files=no"], src).trim()) throw new Error("Upstream has tracked modifications");
}
function gitBlob(bytes) {
  return createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
}
for (const entry of manifest.files) {
  const path = join(src, entry.path);
  if (!lstatSync(path).isFile() || gitBlob(readFileSync(path)) !== entry.sha) throw new Error("Source blob mismatch: " + entry.path);
}
const patches = ["data/pr1782.patch", "data/pr1780.patch", "compute/pr1810.patch", "qa/cadence.patch"];
if (flags.includes("--with-candles")) patches.push("overlay/pr1816-after-data.patch");
if (flags.includes("--with-review")) patches.push("overlay/pr1809-after-data.patch");
mkdirSync(dest, { recursive: false });
try {
  for (const entry of manifest.files) {
    const path = join(dest, entry.path);
    if (relative(dest, path).startsWith("..")) throw new Error("Invalid manifest path");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, readFileSync(join(src,entry.path)), {mode:entry.mode === "100755" ? 0o755 : 0o644});
  }
  for (const patch of patches) {
    git(["apply","--check",join(root,patch)],dest);
    git(["apply",join(root,patch)],dest);
  }
  writeFileSync(join(dest,"prs-overlay-manifest.txt"),JSON.stringify({base:manifest.commit,filesVerified:manifest.files.length,patches,reconstructed:flags.includes("--reconstructed")},null,2)+"\n");
  console.log("Prepared " + dest + " with " + patches.length + " patches, source unchanged.");
} catch(error) {
  rmSync(dest,{recursive:true,force:true});
  throw error;
}

