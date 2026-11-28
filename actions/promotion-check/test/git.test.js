import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unreleasedDevelopDates } from "../src/git.js";

const run = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" });

test("release-prd に無い非マージコミットを持つ develop_* だけが未リリース", () => {
  const dir = mkdtempSync(join(tmpdir(), "promo-"));
  run(dir, "init", "-q", "-b", "release-prd");
  run(dir, "commit", "-q", "--allow-empty", "-m", "base");
  run(dir, "branch", "develop_20261118");
  run(dir, "branch", "develop_20261203");
  run(dir, "branch", "develop_20261216");
  run(dir, "checkout", "-q", "develop_20261203");
  run(dir, "commit", "-q", "--allow-empty", "-m", "feature");
  run(dir, "checkout", "-q", "release-prd");
  run(dir, "commit", "-q", "--allow-empty", "-m", "hotfix");
  run(dir, "checkout", "-q", "develop_20261118");
  run(dir, "merge", "-q", "--no-ff", "release-prd", "-m", "Merge release-prd (back-merge)");
  run(dir, "checkout", "-q", "release-prd");
  assert.deepEqual(unreleasedDevelopDates("release-prd", dir), ["2026-12-03"]);
});
