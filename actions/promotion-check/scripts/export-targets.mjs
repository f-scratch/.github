// 開発対象一覧とNG一覧（スプレッドシート）を、検査が読む JSON に書き出す。標準出力に JSON を出す。
// 共通: GOOGLE_ACCESS_TOKEN（閲覧権限のみ）
// 開発対象一覧（無ければ省略）: SPREADSHEET_ID, SHEET_NAME, COLUMNS（例 "id=A,C;date=D;status=E;first-row=2"。status= は省略可で、「キャンセル」の行を外す）
// NG一覧（無ければ省略）: NG_SPREADSHEET_ID, NG_SHEET_NAME,
//   NG_COLUMNS（例 "id=A;date=B;date2=C;depends=D;approved=E;moved=F;status=G;first-row=2"。status= は省略可）
import { serialToDate } from "../src/lib.js";
import { buildTargets } from "../src/targets.js";

const need = (k) => {
  if (!process.env[k]) throw new Error(`${k} が未設定です`);
  return process.env[k];
};
const parse = (s) => Object.fromEntries(s.split(";").filter(Boolean).map((kv) => kv.split("=")));

async function columns(spreadsheetId, sheet, cols, first) {
  const ranges = cols.map((c) => `ranges=${encodeURIComponent(`'${sheet.replace(/'/g, "''")}'!${c}${first}:${c}`)}`).join("&");
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE`, { headers: { authorization: `Bearer ${need("GOOGLE_ACCESS_TOKEN")}` } });
  if (!res.ok) throw new Error(`Sheets API ${res.status}`);
  const lists = (await res.json()).valueRanges.map((v) => (v.values ?? []).map((r) => r[0] ?? ""));
  const rows = Math.max(0, ...lists.map((l) => l.length));
  return { lists, rows };
}

const targetRows = [];
if (process.env.SPREADSHEET_ID) {
  const cfg = parse(need("COLUMNS"));
  const idCols = (cfg.id ?? "").split(",").filter(Boolean);
  if (!cfg.date || !idCols.length) throw new Error("COLUMNS に id= と date= が要ります");
  const { lists, rows } = await columns(need("SPREADSHEET_ID"), need("SHEET_NAME"), [cfg.date, ...(cfg.status ? [cfg.status] : []), ...idCols], Number(cfg["first-row"] ?? 2));
  for (let i = 0; i < rows; i++) {
    const skip = cfg.status ? 2 : 1;
    const ids = lists.slice(skip).map((l) => String(l[i] ?? "").trim());
    targetRows.push({ ids, date: typeof lists[0][i] === "number" ? serialToDate(lists[0][i]) : null, status: cfg.status ? lists[1][i] : "" });
  }
}

const ngRows = [];
if (process.env.NG_SPREADSHEET_ID) {
  const cfg = parse(need("NG_COLUMNS"));
  if (!cfg.id) throw new Error("NG_COLUMNS に id= がありません");
  const keys = ["id", "date", "date2", "depends", "approved", "moved", "status"].filter((k) => cfg[k]);
  const { lists, rows } = await columns(need("NG_SPREADSHEET_ID"), need("NG_SHEET_NAME"), keys.map((k) => cfg[k]), Number(cfg["first-row"] ?? 2));
  const col = Object.fromEntries(keys.map((k, n) => [k, lists[n]]));
  for (let i = 0; i < rows; i++) {
    ngRows.push({ id: col.id?.[i], primary: col.date?.[i], secondary: col.date2?.[i], approved: col.approved?.[i], moved: col.moved?.[i], depends: col.depends?.[i], status: col.status?.[i] });
  }
}

if (!targetRows.length && !ngRows.length) throw new Error("読む対象がありません（SPREADSHEET_ID か NG_SPREADSHEET_ID を設定してください）");
const targets = buildTargets({ targetRows, ngRows });
// 設定ミスで空の JSON を出すと、検査が実質ノーチェックになるので失敗にする
if (!targets.length) throw new Error("書き出すエントリが 0 件です。列の指定を確認してください");
process.stdout.write(`${JSON.stringify(targets)}\n`);
