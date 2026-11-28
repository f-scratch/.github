// 開発対象一覧（スプレッドシート）を、検査が読む JSON に書き出す。
// 環境変数: GOOGLE_ACCESS_TOKEN（閲覧権限のみ）、SPREADSHEET_ID、SHEET_NAME、
//          COLUMNS（例 "id=A,C;date=D;first-row=2"）。標準出力に JSON を出す。
import { serialToDate } from "../src/lib.js";

const need = (k) => {
  if (!process.env[k]) throw new Error(`${k} が未設定です`);
  return process.env[k];
};
const cfg = Object.fromEntries(need("COLUMNS").split(";").filter(Boolean).map((kv) => kv.split("=")));
const idCols = (cfg.id ?? "").split(",").filter(Boolean);
const first = Number(cfg["first-row"] ?? 2);

async function column(col) {
  const range = encodeURIComponent(`'${need("SHEET_NAME").replace(/'/g, "''")}'!${col}${first}:${col}`);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${need("SPREADSHEET_ID")}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`, { headers: { authorization: `Bearer ${need("GOOGLE_ACCESS_TOKEN")}` } });
  if (!res.ok) throw new Error(`Sheets API ${res.status}`);
  return ((await res.json()).values ?? []).map((r) => r[0] ?? "");
}

const [dates, ...ids] = await Promise.all([column(cfg.date), ...idCols.map(column)]);
const rows = Math.max(dates.length, ...ids.map((l) => l.length));
const out = [];
for (let i = 0; i < rows; i++) {
  const all = ids.map((l) => String(l[i] ?? "").trim()).filter(Boolean);
  if (!all.length) continue;
  out.push({ id: all[0], aliases: all.slice(1), release_date: typeof dates[i] === "number" ? serialToDate(dates[i]) : null });
}
process.stdout.write(`${JSON.stringify(out)}\n`);
