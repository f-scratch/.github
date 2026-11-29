import { execFileSync } from "node:child_process";

// release-prd に無い、マージ以外のコミットを持つ develop_YYYYMMDD の日付
export function unreleasedDevelopDates(prd, cwd = process.cwd()) {
  const git = (args) => execFileSync("git", args, { encoding: "utf8", cwd });
  const names = new Set(git(["for-each-ref", "--format=%(refname)", "refs/remotes/origin", "refs/heads"]).split("\n")
    .map((r) => r.replace(/^refs\/(remotes\/origin|heads)\//, "")).filter((n) => /^develop_\d{8}$/.test(n)));
  const dates = [];
  for (const name of names) {
    const tip = ["refs/remotes/origin/", "refs/heads/"].map((p) => {
      try {
        return git(["rev-parse", "--verify", "--quiet", `${p}${name}`]).trim();
      } catch {
        return "";
      }
    }).find(Boolean);
    if (!tip) continue;
    if (Number(git(["rev-list", "--no-merges", "--count", tip, "--not", prd]).trim()) > 0) {
      dates.push(`${name.slice(8, 12)}-${name.slice(12, 14)}-${name.slice(14)}`);
    }
  }
  return dates;
}

