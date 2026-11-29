const CYCLE_BRANCH = /^(develop(_[A-Za-z0-9_.-]+)?|release-[A-Za-z0-9_.-]+|test\/.+)$/;
const ID_PATTERN = /(IMP_BD\d+|DEV\d+|CHORE\d+|bd4_ng_[A-Za-z0-9_]+)/gi;
const MILESTONE_DATE = /(?:release|hotfix)-(\d{4})\/(\d{2})\/(\d{2})/;
const PROMOTION_BASE = /^(develop_\d{8}|release-(stg|stg01|rc|prd))$/;

export function isTargetBase(ref) {
  return PROMOTION_BASE.test(ref);
}

export function isCycleBranch(ref) {
  return CYCLE_BRANCH.test(ref);
}

export function dateFromMilestone(title) {
  const m = MILESTONE_DATE.exec(title ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function dateFromDevelopBranch(ref) {
  const m = /^develop_(\d{4})(\d{2})(\d{2})$/.exec(ref ?? "");
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export function extractIds(title) {
  const found = [];
  for (const m of (title ?? "").matchAll(ID_PATTERN)) {
    const id = m[1].toUpperCase().startsWith("BD4_NG") ? m[1].toLowerCase() : m[1].toUpperCase();
    if (!found.includes(id)) found.push(id);
  }
  return found;
}

export function revertDepth(title) {
  let depth = 0;
  let rest = (title ?? "").trim();
  while (rest.startsWith('Revert "')) {
    depth += 1;
    rest = rest.slice('Revert "'.length);
  }
  rest = depth > 0 ? rest.replace(/"+$/, "") : rest;
  return { depth, inner: rest.trim() };
}

// git log の出力（%H\x1f%P\x1f%s）から、PR番号・PRマージのコミット・PRに紐づかない候補を取り出す
export function parseCommitLog(text) {
  const numbers = new Set();
  const prMerges = [];
  const candidates = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    const [sha, parents, subject = ""] = line.split("\x1f");
    const parentList = parents.trim().split(/\s+/).filter(Boolean);
    const merge = /^Merge pull request #(\d+) /.exec(subject);
    const squash = /\(#(\d+)\)\s*$/.exec(subject);
    if (merge) {
      numbers.add(Number(merge[1]));
      if (parentList.length === 2) prMerges.push({ sha, parents: parentList });
    } else if (squash) numbers.add(Number(squash[1]));
    else if (parentList.length < 2) candidates.push({ sha, subject });
  }
  return { numbers: [...numbers], prMerges, candidates };
}

// PRマージの枝に含まれるコミットを除いた、PRに紐づかない直接コミット
export function directCommits(candidates, coveredShas) {
  return candidates.filter((c) => !coveredShas.has(c.sha)).map((c) => ({ sha: c.sha.slice(0, 8), subject: c.subject }));
}

const REAPPLY = /\bReapply "/;
const DETACH = /^\s*\[DETACH_/i;
const REVERT_MERGE = /Revert "Merge pull request #(\d+)/;

// 取り込み・切り離し・入れ直しを古い順にたどり、範囲内に残るPRだけを返す
export function netPullRequests(prs) {
  const sorted = [...prs].sort((a, b) => String(a.merged_at ?? "").localeCompare(String(b.merged_at ?? "")));
  const included = new Map();
  const stash = new Map();
  const restoredBy = new Map();
  const remove = (pr) => {
    included.delete(pr.number);
    for (const id of extractIds(pr.title)) stash.set(id, [...(stash.get(id) ?? []), pr]);
  };
  for (const pr of sorted) {
    if (isCycleBranch(pr.head)) continue;
    const ids = extractIds(pr.title);
    if (REAPPLY.test(pr.title)) {
      const restored = ids.flatMap((id) => stash.get(id) ?? []);
      for (const id of ids) stash.delete(id);
      if (restored.length) {
        restored.forEach((r) => included.set(r.number, r));
        restoredBy.set(pr.number, restored);
      }
      else included.set(pr.number, pr);
      continue;
    }
    const merged = REVERT_MERGE.exec(pr.title);
    if (merged) {
      const n = Number(merged[1]);
      if (included.has(n)) remove(included.get(n));
      else for (const r of restoredBy.get(n) ?? []) if (included.has(r.number)) remove(r);
      continue;
    }
    if (DETACH.test(pr.title)) {
      for (const cand of [...included.values()]) if (extractIds(cand.title).some((id) => ids.includes(id))) remove(cand);
      continue;
    }
    const { depth, inner } = revertDepth(pr.title);
    if (depth === 0) included.set(pr.number, pr);
    else {
      const target = [...included.values()].find((c) => c.title === inner);
      if (depth % 2 === 1) {
        if (target) remove(target);
      } else {
        const back = [...stash.values()].flat().find((c) => c.title === inner);
        included.set(back?.number ?? pr.number, back ?? { ...pr, title: inner });
      }
    }
  }
  return [...included.values()];
}

// 改修IDが CHORE だけのPRは検査の対象にしない（警告も出さない）
export function isChoreOnly(title) {
  const ids = extractIds(title);
  return ids.length > 0 && ids.every((id) => id.startsWith("CHORE"));
}

export function judge({ items, targetDate, targets }) {
  const violations = [];
  const warnings = [];
  const ok = [];
  for (const pr of items) {
    const ids = extractIds(pr.title);
    const sheetHits = ids.map((id) => targets.get(id)).filter(Boolean);
    const sheetDate = sheetHits.length ? sheetHits.map((t) => t.release_date).filter(Boolean).sort().at(-1) ?? null : null;
    const milestoneDate = dateFromMilestone(pr.milestone);
    const base = { number: pr.number, title: pr.title, ids, sheetDate, milestoneDate, milestone: pr.milestone };
    if (!sheetDate && !milestoneDate) {
      const reason = ids.length === 0 ? "改修IDがタイトルに無い" : sheetHits.length ? "開発対象一覧にリリース予定日が無い" : "開発対象一覧に無い（マイルストーンも無い）";
      warnings.push({ ...base, reason });
      continue;
    }
    const hotfix = /^hotfix-/.test(pr.milestone ?? "") && Boolean(milestoneDate);
    const authority = hotfix ? milestoneDate : sheetDate ?? milestoneDate;
    const late = authority > targetDate;
    const otherLate = !hotfix && sheetDate && milestoneDate && sheetDate !== milestoneDate && (milestoneDate > targetDate) !== (sheetDate > targetDate);
    if (late) violations.push({ ...base, date: authority, source: !hotfix && sheetDate ? "開発対象一覧" : "マイルストーン" });
    else if (otherLate) warnings.push({ ...base, reason: `開発対象一覧（${sheetDate}）とマイルストーン（${milestoneDate}）で判定が分かれる` });
    else ok.push({ ...base, date: authority });
  }
  return { violations, warnings, ok };
}

export const MARKER = "<!-- promotion-pr-check -->";

export function renderComment({ excludedByPrd = 0, result, targetDate, targetBasis, base, violations, warnings, okCount, unknownCommits, sheetStatus }) {
  const head = result === "fail" ? "❌ 混入検査: 向き先より後のリリース日の改修が含まれています" : result === "warn" ? "⚠️ 混入検査: 要確認があります（失敗ではありません）" : "✅ 混入検査: 問題ありません";
  const lines = [MARKER, `### ${head}`, "", `- 向き先: \`${base}\`（リリース日 **${targetDate ?? "不明"}**・${targetBasis}）`, `- 開発対象一覧: ${sheetStatus}`, `- 範囲内の改修PR: ${okCount + violations.length + warnings.length}件（問題なし ${okCount} / 後の日付 ${violations.length} / 要確認 ${warnings.length}）`, ...(excludedByPrd ? [`- release-prd に入っているため検査から外した PR: ${excludedByPrd}件`] : []), "- 改修IDが CHORE だけの PR は検査の対象外"];
  if (okCount + violations.length + warnings.length === 0) lines.push("- 判定対象の PR がありません（範囲が空、または含まれる PR がすべて release-prd に入っている）");
  if (violations.length) {
    lines.push("", "#### 後のリリース日の改修（これが入っているためマージできません）", "", "|PR|改修ID|リリース日|根拠|", "|---|---|---|---|");
    for (const v of violations.slice(0, 100)) lines.push(`|#${v.number} ${escapeCell(v.title)}|${v.ids.join(", ") || "-"}|${v.date}|${v.source}|`);
    if (violations.length > 100) lines.push("", `ほか ${violations.length - 100} 件`);
  }
  if (warnings.length) {
    lines.push("", "#### 要確認（改修日を判定できない PR）", "", "|PR|改修ID|理由|", "|---|---|---|");
    for (const w of warnings.slice(0, 100)) lines.push(`|#${w.number} ${escapeCell(w.title)}|${w.ids.join(", ") || "-"}|${w.reason}|`);
    if (warnings.length > 100) lines.push("", `ほか ${warnings.length - 100} 件`);
  }
  if (unknownCommits.length) {
    lines.push("", `#### PRに紐づかないコミット（${unknownCommits.length}件）`, "", ...unknownCommits.slice(0, 10).map((c) => `- \`${c.sha}\` ${escapeCell(c.subject)}`));
    if (unknownCommits.length > 10) lines.push(`- ほか ${unknownCommits.length - 10} 件`);
  }
  lines.push("", "前の、まだ本番に出ていないリリース日の改修が入っているのは正常なので、失敗にはしていません。");
  return lines.join("\n");
}

function escapeCell(text) {
  return String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

// unreleased: まだリリースしていない develop_YYYYMMDD の日付（YYYY-MM-DD）の配列
export function resolveTargetDate({ input, base, unreleased }) {
  if (input) return { date: input, basis: "workflowの入力" };
  const dev = dateFromDevelopBranch(base);
  if (dev) return { date: dev, basis: `ブランチ名 ${base}` };
  const dates = [...unreleased].sort();
  if (!dates.length) return { date: null, basis: "まだリリースしていない develop_* が無い" };
  if (base === "release-stg") return { date: dates.at(-1), basis: `まだリリースしていない develop_* のうち最も新しい ${dates.at(-1)}` };
  return { date: dates[0], basis: `まだリリースしていない develop_* のうち最も古い ${dates[0]}` };
}

export function serialToDate(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
  return d.toISOString().slice(0, 10);
}

export function targetsFromJson(list) {
  const map = new Map();
  for (const t of list) {
    for (const id of [t.id, ...(t.aliases ?? [])].filter(Boolean)) {
      const key = id.toLowerCase().startsWith("bd4_ng") ? id.toLowerCase() : id.toUpperCase();
      const prev = map.get(key);
      const date = t.release_date || null;
      map.set(key, { id: key, release_date: !prev?.release_date ? date : !date ? prev.release_date : prev.release_date >= date ? prev.release_date : date });
    }
  }
  return map;
}
