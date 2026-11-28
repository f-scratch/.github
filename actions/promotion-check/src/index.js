import { execFileSync } from "node:child_process";
import { unreleasedDevelopDates } from "./git.js";
import { appendFileSync, readFileSync } from "node:fs";
import {
  MARKER, isChoreOnly, isCycleBranch, isTargetBase, judge, netPullRequests, directCommits, parseCommitLog,
  renderComment, resolveTargetDate, targetsFromJson,
} from "./lib.js";

const input = (name) => process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] ?? "";
const API = process.env.GITHUB_API_URL ?? "https://api.github.com";

async function api(path, { method = "GET", body, token } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    try {
      const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "promotion-check", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status >= 500 || res.status === 429) {
        lastError = new Error(`${method} ${path} -> ${res.status}`);
        continue;
      }
      if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
      return res.status === 204 ? null : res.json();
    } catch (e) {
      if (e.message.includes("->")) throw e;
      lastError = e;
    }
  }
  throw lastError;
}

function loadTargets() {
  const file = input("targets-file");
  if (!file) return { map: new Map(), status: "読めていません（targets-file が未指定のため、PR のマイルストーンだけで判定）" };
  const list = JSON.parse(readFileSync(file, "utf8"));
  return { map: targetsFromJson(list), status: `読み込み済み（${list.length}件）` };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

async function main() {
  const token = input("token");
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const pr = event.pull_request;
  if (!pr) throw new Error("pull_request イベントで実行してください");
  const repo = process.env.GITHUB_REPOSITORY;
  const baseRef = pr.base.ref;
  if (!isTargetBase(baseRef)) {
    console.log(`${baseRef} 向けの PR は検査の対象外です`);
    return;
  }
  const fmt = "--format=%H%x1f%P%x1f%s";
  const range = `${pr.base.sha}..${pr.head.sha}`;
  const prdRef = ["origin/release-prd", "release-prd"].find((r) => {
    try {
      git(["rev-parse", "--verify", "--quiet", r]);
      return true;
    } catch {
      return false;
    }
  });
  const prd = baseRef === "release-prd" ? null : prdRef;
  // release-prd にマージコミットが入っている PR（hotfix で先に本番へ出たもの）は差し引く
  const log = git(prd ? ["log", fmt, range, "--not", prd] : ["log", fmt, range]);
  const parsed = parseCommitLog(log);
  if (!prdRef) console.log("::notice::release-prd を解決できないため、本番に入っている PR の差し引きと向き先の決定をしていません");
  const keptNumbers = new Set(parsed.numbers);
  const excludedNumbers = prd ? parseCommitLog(git(["log", fmt, range])).numbers.filter((n) => !keptNumbers.has(n) && n !== pr.number) : [];
  const { numbers } = parsed;
  const covered = new Set();
  for (const m of parsed.prMerges) {
    for (const sha of git(["rev-list", `${m.parents[0]}..${m.parents[1]}`]).split("\n")) if (sha) covered.add(sha);
  }
  const promotion = isCycleBranch(pr.head.ref);
  const unknown = promotion ? directCommits(parsed.candidates, covered) : [];

  const fetched = [];
  for (const n of numbers) {
    if (n === pr.number) continue;
    try {
      const p = await api(`/repos/${repo}/pulls/${n}`, { token });
      fetched.push({ number: n, title: p.title, head: p.head.ref, merged_at: p.merged_at, milestone: p.milestone?.title ?? null });
    } catch (e) {
      console.log(`::warning::#${n} を取得できませんでした: ${e.message}`);
      fetched.push({ number: n, title: `(取得失敗 #${n})`, head: "", merged_at: null, milestone: null });
    }
  }
  let excludedByPrd = 0;
  for (const n of excludedNumbers) {
    try {
      const p = await api(`/repos/${repo}/pulls/${n}`, { token });
      if (!isCycleBranch(p.head.ref) && !isChoreOnly(p.title)) excludedByPrd += 1;
    } catch {
      excludedByPrd += 1;
    }
  }
  const items = netPullRequests(fetched).filter((p) => !isChoreOnly(p.title));
  if (!promotion && !isChoreOnly(pr.title)) items.push({ number: pr.number, title: pr.title, head: pr.head.ref, milestone: pr.milestone?.title ?? null, merged_at: null });

  const unreleased = prdRef ? unreleasedDevelopDates(prdRef) : [];
  const target = resolveTargetDate({ input: input("release-date"), base: baseRef, unreleased });
  const { map, status } = loadTargets();

  let result = "pass";
  let report;
  if (!target.date) {
    result = "warn";
    report = renderComment({ excludedByPrd, result, targetDate: null, targetBasis: target.basis, base: baseRef, violations: [], warnings: items.map((p) => ({ number: p.number, title: p.title, ids: [], reason: "向き先のリリース日を決められないため判定していない" })), okCount: 0, unknownCommits: unknown, sheetStatus: status });
  } else {
    const { violations, warnings, ok } = judge({ items, targetDate: target.date, targets: map });
    result = violations.length ? "fail" : warnings.length ? "warn" : "pass";
    report = renderComment({ excludedByPrd, result, targetDate: target.date, targetBasis: target.basis, base: baseRef, violations, warnings, okCount: ok.length, unknownCommits: unknown, sheetStatus: status });
  }
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `result=${result}\n`);

  if (input("dry-run") !== "true") {
    const comments = await api(`/repos/${repo}/issues/${pr.number}/comments?per_page=100`, { token });
    const mine = comments.find((c) => c.body?.includes(MARKER));
    if (mine) await api(`/repos/${repo}/issues/comments/${mine.id}`, { method: "PATCH", body: { body: report }, token });
    else if (result === "fail") await api(`/repos/${repo}/issues/${pr.number}/comments`, { method: "POST", body: { body: report }, token });
  }
  if (result === "fail") process.exitCode = 1;
}

main().catch((e) => {
  console.log(`::error::${e.message}`);
  process.exitCode = 1;
});
