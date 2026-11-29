import test from "node:test";
import assert from "node:assert/strict";
import {
  isChoreOnly, dateFromDevelopBranch, dateFromMilestone, directCommits, extractIds, isCycleBranch, isTargetBase, judge,
  netPullRequests, parseCommitLog, renderComment, serialToDate, resolveTargetDate, targetsFromJson,
} from "../src/lib.js";

test("ブランチと日付の解釈", () => {
  assert.equal(isTargetBase("develop_20261203"), true);
  assert.equal(isTargetBase("release-rc"), true);
  assert.equal(isTargetBase("develop"), false);
  assert.equal(isTargetBase("feature/x"), false);
  assert.equal(isCycleBranch("develop_20261203"), true);
  assert.equal(isCycleBranch("feature/IMP_BD1"), false);
  assert.equal(dateFromMilestone("release-2026/12/16"), "2026-12-16");
  assert.equal(dateFromMilestone("hotfix-2026/11/22-fix"), "2026-11-22");
  assert.equal(dateFromMilestone("tmp-rcs"), null);
  assert.equal(dateFromDevelopBranch("develop_20261203"), "2026-12-03");
});

test("タイトルから改修IDを取り出す", () => {
  assert.deepEqual(extractIds("[IMP_BD900235] AIから確認（DEV900235）"), ["IMP_BD900235", "DEV900235"]);
  assert.deepEqual(extractIds("[CHORE1120] chore"), ["CHORE1120"]);
  assert.deepEqual(extractIds("[bd4_ng_900001] fix"), ["bd4_ng_900001"]);
  assert.deepEqual(extractIds("develop_20261203 to stg"), []);
});

test("コミットログからPR番号を拾う", () => {
  const log = [
    "a1\x1fp1 p2\x1fMerge pull request #12 from f-scratch/feature/x",
    "b2\x1fp3\x1f[IMP_BD1] squash (#34)",
    "c3\x1fp4\x1fdirect push",
    "d4\x1fp5 p6\x1fMerge branch 'release-prd' into develop",
    "e5\x1fp7\x1fcommit inside PR 12",
  ].join("\n");
  const r = parseCommitLog(log);
  assert.deepEqual(r.numbers, [12, 34]);
  assert.deepEqual(r.prMerges, [{ sha: "a1", parents: ["p1", "p2"] }]);
  assert.deepEqual(directCommits(r.candidates, new Set(["e5"])), [{ sha: "c3", subject: "direct push" }]);
});

test("切り離しは取り込みを打ち消し、入れ直しで戻る", () => {
  const a = { number: 1, title: "[IMP_BD1] a", head: "feature/a", merged_at: "2026-11-01T00:00:00Z" };
  const rev = { number: 2, title: 'Revert "[IMP_BD1] a"', head: "revert-1-a", merged_at: "2026-11-02T00:00:00Z" };
  const again = { number: 3, title: 'Revert "Revert "[IMP_BD1] a""', head: "revert-2-a", merged_at: "2026-11-03T00:00:00Z" };
  assert.deepEqual(netPullRequests([a, rev]).map((p) => p.number), []);
  assert.deepEqual(netPullRequests([a, rev, again]).map((p) => p.number), [1]);
  assert.deepEqual(netPullRequests([rev]).map((p) => p.number), []);
});

test("昇格・サイクルPRは対象にしない", () => {
  const cycle = { number: 9, title: "develop_20261203 to stg", head: "develop_20261203", merged_at: "2026-11-01T00:00:00Z" };
  assert.deepEqual(netPullRequests([cycle]), []);
});

const targets = targetsFromJson([
  { id: "IMP_BD900159", aliases: ["DEV900159"], release_date: "2026-12-16" },
  { id: "IMP_BD900100", release_date: "2026-11-18" },
  { id: "IMP_BD900200", release_date: null },
]);

test("後のリリース日は失敗、前の日付は許す", () => {
  const items = [
    { number: 1, title: "[IMP_BD900159] later", milestone: null },
    { number: 2, title: "[IMP_BD900100] earlier", milestone: null },
  ];
  const r = judge({ items, targetDate: "2026-12-03", targets });
  assert.deepEqual(r.violations.map((v) => v.number), [1]);
  assert.deepEqual(r.ok.map((v) => v.number), [2]);
});

test("同じ日付は失敗にしない", () => {
  const r = judge({ items: [{ number: 1, title: "[IMP_BD900159] x", milestone: null }], targetDate: "2026-12-16", targets });
  assert.equal(r.violations.length, 0);
});

test("IDなし・一覧になし・日付なしは要確認", () => {
  const items = [
    { number: 1, title: "docs only", milestone: null },
    { number: 2, title: "[IMP_BD999999] unknown", milestone: null },
    { number: 3, title: "[IMP_BD900200] no date", milestone: null },
  ];
  const r = judge({ items, targetDate: "2026-12-03", targets });
  assert.equal(r.violations.length, 0);
  assert.equal(r.warnings.length, 3);
});

test("一覧に無くてもマイルストーンで判定できる", () => {
  const r = judge({ items: [{ number: 1, title: "[IMP_BD999999] x", milestone: "release-2026/12/16" }], targetDate: "2026-12-03", targets });
  assert.deepEqual(r.violations.map((v) => v.source), ["マイルストーン"]);
});

test("一覧とマイルストーンの判定が分かれたら要確認に出す", () => {
  const r = judge({ items: [{ number: 1, title: "[IMP_BD900100] x", milestone: "release-2026/12/16" }], targetDate: "2026-12-03", targets });
  assert.equal(r.violations.length, 0);
  assert.equal(r.warnings.length, 1);
});

test("向き先のリリース日の決め方", () => {
  const unreleased = ["2026-12-16", "2026-12-03"];
  assert.equal(resolveTargetDate({ input: "2026-12-10", base: "release-stg01", unreleased }).date, "2026-12-10");
  assert.equal(resolveTargetDate({ input: "", base: "develop_20261216", unreleased }).date, "2026-12-16");
  assert.equal(resolveTargetDate({ input: "", base: "release-stg", unreleased }).date, "2026-12-16");
  for (const base of ["release-stg01", "release-rc", "release-prd"]) assert.equal(resolveTargetDate({ input: "", base, unreleased }).date, "2026-12-03");
  assert.equal(resolveTargetDate({ input: "", base: "release-stg", unreleased: [] }).date, null);
});

test("スプレッドシートのシリアル値を日付にする", () => {
  assert.equal(serialToDate(46372), "2026-12-16");
});

test("コメントに該当PRが一覧で出る", () => {
  const body = renderComment({
    result: "fail", targetDate: "2026-12-03", targetBasis: "テスト", base: "release-stg01",
    violations: [{ number: 5, title: "[IMP_BD1] a|b", ids: ["IMP_BD1"], date: "2026-12-16", source: "マイルストーン" }],
    warnings: [], okCount: 3, unknownCommits: [], sheetStatus: "未設定",
  });
  assert.match(body, /#5 \[IMP_BD1\] a\\\|b/);
  assert.match(body, /2026-12-16/);
});

test("DETACH・Revert Merge・Reapply を差し引く（実PRの並び）", () => {
  const mk = (number, title, at, head = "feature/x") => ({ number, title, head, merged_at: `2026-11-${at}T00:00:00Z` });
  const add = mk(11, "[IMP_BD900060] add", "10");
  const detach = mk(12, '[DETACH_IMP_BD900060] Revert "Merge pull request #11 from f-scratch/feature/x"', "11");
  const reapply = mk(13, '[IMP_BD900060] Reapply "[DETACH_IMP_BD900060] revert ... for develop_20261118"', "12");
  const detach2 = mk(14, '[DETACH_IMP_BD900060] Revert "Merge pull request #13 from f-scratch/revert-x"', "13");
  assert.deepEqual(netPullRequests([add, detach]).map((p) => p.number), []);
  assert.deepEqual(netPullRequests([add, detach, reapply]).map((p) => p.number), [11]);
  assert.deepEqual(netPullRequests([add, detach, reapply, detach2]).map((p) => p.number), []);
  assert.deepEqual(netPullRequests([detach2]).map((p) => p.number), []);
  assert.deepEqual(netPullRequests([reapply]).map((p) => p.number), [13]);
  assert.deepEqual(netPullRequests([mk(1, "[IMP_BD900060] a", "10"), mk(2, "[DETACH_IMP_BD000999] x", "11")]).map((p) => p.number), [1]);
});

test("develop_ 系ブランチ名は昇格ブランチ扱い", () => {
  assert.equal(isCycleBranch("develop_CHORE1143_sync"), true);
});

test("hotfix マイルストーンは一覧より優先する", () => {
  const t = targetsFromJson([{ id: "IMP_BD900255", release_date: "2026-12-16" }]);
  const r = judge({ items: [{ number: 1, title: "[IMP_BD900255] hotfix", milestone: "hotfix-2026/11/22-fix" }], targetDate: "2026-11-22", targets: t });
  assert.equal(r.violations.length, 0);
  assert.equal(r.ok.length, 1);
});

test("日付の無い hotfix マイルストーンは一覧に戻す", () => {
  const t = targetsFromJson([{ id: "IMP_BD900255", release_date: "2026-12-16" }]);
  const r = judge({ items: [{ number: 1, title: "[IMP_BD900255] x", milestone: "hotfix-foo" }], targetDate: "2026-11-22", targets: t });
  assert.equal(r.violations.length, 1);
});

test("CHORE だけのPRは対象外、他のIDが混ざれば対象", () => {
  assert.equal(isChoreOnly("[CHORE1120] chore"), true);
  assert.equal(isChoreOnly("[IMP_BD1] x (CHORE1)"), false);
  assert.equal(isChoreOnly("no id"), false);
});

test("targetsFromJson: 同じIDは新しい日付を取り、日付なしの行で消さない。別名も同じ規則", () => {
  const m = targetsFromJson([
    { id: "IMP_BD900301", aliases: ["DEV900301"], release_date: "2026-12-03" },
    { id: "IMP_BD900301", release_date: "2026-12-16" },
    { id: "imp_bd900301", release_date: null },
    { id: "DEV900301", release_date: "2026-11-18" },
  ]);
  assert.equal(m.get("IMP_BD900301").release_date, "2026-12-16");
  assert.equal(m.get("DEV900301").release_date, "2026-12-03");
});
