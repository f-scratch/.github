import { extractIds, serialToDate } from "./lib.js";

// セルの値が日付（シリアル値）ならその日付、そうでなければ null（空・全角スペース・真偽値は日付ではない）
export function cellDate(v) {
  return typeof v === "number" && Number.isFinite(v) ? serialToDate(v) : null;
}

// セルから改修IDを取り出す（改行や区切りで複数あってよい）。CHORE は検査の対象外なので入れない
export function cellIds(v) {
  return extractIds(String(v ?? "")).filter((id) => !id.startsWith("CHORE"));
}

// 同じ ID が複数行にあって日付が違うときは、新しい（後ろの）日付を取る。決まらない行は日付を消さない
export function laterDate(a, b) {
  if (!a) return b ?? null;
  if (!b) return a;
  return a >= b ? a : b;
}

// キャンセルされた行は、改修ID → リリース日の対応に入れない（別の日付で重複して失敗の原因になるため）
export const CANCELED = "キャンセル";
const isCanceled = (status) => String(status ?? "").trim() === CANCELED;

// 開発対象一覧の行 {ids: [先頭が主ID, 残りは別名], date, status?} → エントリ
export function targetEntries(rows) {
  return rows
    .filter((r) => !isCanceled(r.status))
    .map((r) => ({ ids: r.ids.filter(Boolean), date: r.date ?? null }))
    .filter((r) => r.ids.length)
    .map((r) => ({ id: r.ids[0], aliases: r.ids.slice(1), release_date: r.date }));
}

// NG一覧の行 {id, primary, secondary, approved, moved, depends, status?} → エントリ
//   日付: primary があればそれ、無ければ secondary、
//         それも無く approved が真で moved が ID なら moved の ID のリリース日、
//         それも無ければ depends（開発対象一覧ID）のリリース日、決まらなければ null
//   id のセルに複数の ID があれば、すべてに同じ日付を付ける
export function ngEntries(rows, lookup) {
  const out = [];
  for (const r of rows) {
    if (isCanceled(r.status)) continue;
    const ids = cellIds(r.id);
    if (!ids.length) continue;
    let date = cellDate(r.primary) ?? cellDate(r.secondary);
    if (!date && r.approved === true) date = lookup(cellIds(r.moved)[0]);
    if (!date) date = lookup(cellIds(r.depends)[0]);
    for (const id of ids) out.push({ id, aliases: [], release_date: date ?? null });
  }
  return out;
}

// ID の表記ゆれ（大文字小文字・前後の空白）をそろえる。lib.js の targetsFromJson と同じ規則
const idKey = (id) => {
  const t = String(id).trim();
  return t.toLowerCase().startsWith("bd4_ng") ? t.toLowerCase() : t.toUpperCase();
};

// 日付を引くための表（同じ ID は新しい日付）
export function dateIndex(entries) {
  const map = new Map();
  for (const e of entries) for (const id of [e.id, ...(e.aliases ?? [])]) if (id) map.set(idKey(id), laterDate(map.get(idKey(id)), e.release_date));
  return (id) => (id ? map.get(idKey(id)) ?? null : null);
}

// 開発対象一覧とNG一覧から、検査が読むエントリを作る。
// NG一覧で日付が決まらない行は、先に決まった日付の表（開発対象一覧＋NG一覧の直接の日付）から引く
export function buildTargets({ targetRows = [], ngRows = [] }) {
  const base = targetEntries(targetRows);
  const index = dateIndex([...base, ...ngEntries(ngRows, () => null)]);
  return [...base, ...ngEntries(ngRows, index)];
}
