import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTargets, cellDate, cellIds, laterDate } from "../src/targets.js";
import { judge, targetsFromJson } from "../src/lib.js";

const d = (iso) => Math.round((Date.UTC(...iso.split("-").map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))) - Date.UTC(1899, 11, 30)) / 86400000);

test("セルの日付は数値だけ。空・全角スペース・真偽値は日付ではない", () => {
  assert.equal(cellDate(d("2026-12-16")), "2026-12-16");
  assert.equal(cellDate(""), null);
  assert.equal(cellDate("　"), null);
  assert.equal(cellDate(false), null);
});

test("セル内の複数IDは改行区切りでも全部取り出し、CHORE は入れない", () => {
  assert.deepEqual(cellIds("IMP_BD900001\nbd4_ng_900001\nDEV900001"), ["IMP_BD900001", "bd4_ng_900001", "DEV900001"]);
  assert.deepEqual(cellIds("CHORE1"), []);
  assert.deepEqual(cellIds(""), []);
});

test("laterDate は新しい日付を取り、null で日付を消さない", () => {
  assert.equal(laterDate("2026-03-18", "2026-03-25"), "2026-03-25");
  assert.equal(laterDate("2026-03-25", null), "2026-03-25");
  assert.equal(laterDate(null, "2026-03-25"), "2026-03-25");
});

test("NG一覧: primary → secondary の順で日付を決め、複数IDには同じ日付を付ける", () => {
  const t = buildTargets({ ngRows: [
    { id: "bd4_ng_900001", primary: d("2026-12-16"), secondary: d("2026-12-03") },
    { id: "IMP_BD900001\nIMP_BD900002", primary: "", secondary: d("2026-12-03") },
  ] });
  const m = targetsFromJson(t);
  assert.equal(m.get("bd4_ng_900001").release_date, "2026-12-16");
  assert.equal(m.get("IMP_BD900001").release_date, "2026-12-03");
  assert.equal(m.get("IMP_BD900002").release_date, "2026-12-03");
});

test("NG一覧: 日付が無ければ、申し送り承認済みの起票先IDの日付、次に開発対象一覧IDの日付", () => {
  const t = buildTargets({
    targetRows: [{ ids: ["IMP_BD900010"], date: "2026-12-16" }, { ids: ["DEV900020"], date: "2026-12-03" }],
    ngRows: [
      { id: "bd4_ng_900002", approved: true, moved: "IMP_BD900010", depends: "DEV900020" },
      { id: "bd4_ng_900003", approved: false, moved: "IMP_BD900010", depends: "DEV900020" },
      { id: "bd4_ng_900004", approved: true, moved: "１", depends: "" },
      { id: "bd4_ng_900005" },
    ],
  });
  const m = targetsFromJson(t);
  assert.equal(m.get("bd4_ng_900002").release_date, "2026-12-16");
  assert.equal(m.get("bd4_ng_900003").release_date, "2026-12-03");
  assert.equal(m.get("bd4_ng_900004").release_date, null);
  assert.equal(m.get("bd4_ng_900005").release_date, null);
});

test("同じIDが複数行で日付が違うときは新しい日付。決まらない行で日付を消さない", () => {
  const m = targetsFromJson(buildTargets({ ngRows: [
    { id: "bd4_ng_900006", primary: d("2026-03-18") },
    { id: "bd4_ng_900006", primary: d("2026-03-25") },
    { id: "bd4_ng_900006" },
  ] }));
  assert.equal(m.get("bd4_ng_900006").release_date, "2026-03-25");
});

test("NG改修のPRを判定する: 後の日付は失敗、前の日付は通り、一覧に無ければ警告のみ", () => {
  const targets = targetsFromJson(buildTargets({ ngRows: [
    { id: "bd4_ng_900007", primary: d("2026-12-16") },
    { id: "bd4_ng_900008", primary: d("2026-11-18") },
  ] }));
  const r = judge({ items: [
    { number: 1, title: "[bd4_ng_900007] fix", milestone: null },
    { number: 2, title: "[bd4_ng_900008] fix", milestone: null },
    { number: 3, title: "[bd4_ng_900009] fix", milestone: null },
  ], targetDate: "2026-12-03", targets });
  assert.deepEqual(r.violations.map((v) => v.number), [1]);
  assert.deepEqual(r.ok.map((o) => o.number), [2]);
  assert.deepEqual(r.warnings.map((w) => w.number), [3]);
});

test("開発対象一覧のIDに表記ゆれ（小文字・空白）があっても、NG一覧から日付を引ける", () => {
  const m = targetsFromJson(buildTargets({
    targetRows: [{ ids: [" imp_bd900011 "], date: "2026-12-16" }],
    ngRows: [{ id: "bd4_ng_900012", approved: true, moved: "IMP_BD900011" }],
  }));
  assert.equal(m.get("bd4_ng_900012").release_date, "2026-12-16");
});

test("ステータスが「キャンセル」の行は、対応に入れない（開発対象一覧・NG一覧とも）", () => {
  const m = targetsFromJson(buildTargets({
    targetRows: [
      { ids: ["IMP_BD900021"], date: "2026-12-16", status: "キャンセル" },
      { ids: ["IMP_BD900021"], date: "2026-12-03", status: "開発中" },
      { ids: ["IMP_BD900022"], date: "2026-12-16", status: " キャンセル " },
    ],
    ngRows: [{ id: "bd4_ng_900023", primary: d("2026-12-16"), status: "キャンセル" }, { id: "bd4_ng_900024", primary: d("2026-12-03"), status: "改修確認完了" }],
  }));
  assert.equal(m.get("IMP_BD900021").release_date, "2026-12-03");
  assert.equal(m.has("IMP_BD900022"), false);
  assert.equal(m.has("bd4_ng_900023"), false);
  assert.equal(m.get("bd4_ng_900024").release_date, "2026-12-03");
});

test("キャンセル行にだけ日付がある改修は、判定では一覧に無い扱い（マイルストーンが無ければ警告のみ）", () => {
  const targets = targetsFromJson(buildTargets({ targetRows: [
    { ids: ["IMP_BD900031"], date: "2026-12-16", status: "キャンセル" },
    { ids: ["IMP_BD900032"], date: "2026-12-16", status: "キャンセル" },
    { ids: ["IMP_BD900032"], date: null, status: "開発中" },
  ] }));
  const r = judge({ items: [
    { number: 1, title: "[IMP_BD900031] x", milestone: null },
    { number: 2, title: "[IMP_BD900032] x", milestone: null },
  ], targetDate: "2026-12-03", targets });
  assert.equal(r.violations.length, 0);
  assert.deepEqual(r.warnings.map((w) => w.number).sort(), [1, 2]);
});
