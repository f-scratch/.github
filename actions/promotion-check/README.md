# Promotion PR Check

b→dash向け。昇格PR（`release-stg` → `release-stg01` など）と、`develop_YYYYMMDD`・`release-*` 向けのPRに、**向き先のリリース日より後の改修**が混ざっていないかを検査する。

## 何を調べるか

- 対象: base が `develop_YYYYMMDD`、`release-stg`、`release-stg01`、`release-rc`、`release-prd` のPR
- PRに含まれるマージ済みPRを、`git log base..head` の `Merge pull request #N` と `(#N)` から集める（APIのコミット一覧は250件で切れるため使わない）
- 昇格・サイクルのPR（head が `develop*`・`release-*`・`test/*`）は数えない。取り込み・切り離し・入れ直しは古い順に差し引く: `[DETACH_<ID>] ...`（同じIDのそれまでのPRを外す）、`Revert "Merge pull request #N ..."`（#N を外す）、`Reapply "..."`（外したものを戻す。戻す対象が範囲内に無ければ、そのPR自身を数える）、`Revert "<タイトル>"`
- PR自体の head が上の形でなければ、そのPR自身も数える（`develop_YYYYMMDD` への機能PRの混入を止める）
- 各PRの改修IDをタイトルから取り、リリース日を次の順で決める
  1. 開発対象一覧（`targets-file`）
  2. PRのマイルストーン `release-YYYY/MM/DD`（`hotfix-YYYY/MM/DD-*` も可）
  - 一覧が「後」でもマイルストーンが `hotfix-*` ならマイルストーンを優先する（本番へ先に出す hotfix）
  - 一覧が前でマイルストーンが後（判定が分かれる）なら要確認に出す
  - 改修IDが無くてもマイルストーンがあればマイルストーンで判定する
- リリース日が向き先より**後**なら失敗。同じ日・前の日（まだ本番に出ていない前のリリース）は正しいので落とさない
- 改修IDが CHORE だけのPRは検査の対象にしない（警告も出さない）
- `release-prd` からマージコミットに到達できるPR（hotfix で先に本番へ出たもの）は、`git log base..head --not release-prd` で範囲から外す。コメントに外した件数を出す
- 改修IDが無い／一覧に無くマイルストーンも無いPRは要確認（警告のみ。失敗にしない）
- 結果はPRのコメント（隠しマーカーで1つを更新）、Job summary、終了コードで返す。コメントは失敗のときだけ新規に付け（要確認だけなら付けない）、以前のコメントがあれば更新する。日常的な警告で静かにするため

## 向き先のリリース日の決め方

「まだリリースしていない develop_*」= `release-prd` に無い、マージ以外のコミット（`git rev-list --no-merges --count <develop_X> --not release-prd` が1以上）を持つ `develop_YYYYMMDD`。`release-prd` からの back-merge だけが入っているものや、入りきっているものは日付の過ぎた残骸として除く。cherry-pick で別 SHA になったコミットは `release-prd` に無いものとして数え、未リリース側に倒れる（慎重側）。

1. 入力 `release-date`
2. base が `develop_YYYYMMDD`: ブランチ名の日付
3. base が `release-stg`: まだリリースしていない develop_* のうち**最も新しい**日付
4. base が `release-stg01`・`release-rc`・`release-prd`: まだリリースしていない develop_* のうち**最も古い**日付
5. まだリリースしていない develop_* が1本も無い、または `release-prd` が無いリポ: 向き先を決められないので判定せず、要確認（警告）に留める

マイルストーンの日付は、改修ごとのリリース日（開発対象一覧に日付が無いときの代わり）にだけ使い、向き先の決定には使わない。

将来は、bdash-release のマニフェスト（releases）を正本にして向き先を決める予定。この決め方はそれまでのつなぎ。

## 開発対象一覧の読み取り（認証の提案）

このリポジトリは公開なので、一覧のIDやGoogleの認証情報は置かない。検査は JSON ファイル（`[{"id":"IMP_BD000001","aliases":["DEV000001"],"release_date":"2026-12-16"}]`）を読む。ファイルが無いときはマイルストーンだけで判定する。

JSON の作り方（`scripts/export-targets.mjs`）は、閲覧権限だけのサービスアカウントで一覧を読む。提案する方式:

- **推奨**: bdash-release（または専用の非公開リポジトリ）の Actions が1時間ごとに一覧を読み、`targets.json`（ID とリリース日だけ）をコミットする。Google への認証は Workload Identity Federation（キー無し）でそのリポジトリ1つに閉じる。各リポジトリは、すでに渡している `BUNDLE_GITHUB__COM` でその JSON を読む（workflow の `targets-repo` / `targets-path` / `targets-ref`）。各リポジトリに Google の権限を配らずに済む
- 代替: 各リポジトリの Actions が毎回 Workload Identity Federation でトークンを取る。呼び出し側に `id-token: write` が要り、リポジトリごとに信頼設定が要る

NG 改修（`bd4_ng_…` や NG 由来の `IMP_BD…`）の改修ID は、NG一覧のシートから引く。`export-targets.mjs` は開発対象一覧に加えて NG一覧も読み（`NG_SPREADSHEET_ID` / `NG_SHEET_NAME` / `NG_COLUMNS`）、改修ID → リリース日の対応に足す。シート ID・列の位置は環境変数で渡し、このリポジトリには書かない。

- 日付の決め方: リリース日（PD修正）があればそれ、無ければリリース日（開発対象一覧）。どちらも無く、申し送りが承認済みで起票先の開発ID があれば、その ID のリリース日。それも無ければ、開発対象一覧ID のリリース日。決まらなければ日付なし（要確認の警告のみ）
- 1 つのセルに複数の ID があれば、すべてに同じ日付を付ける
- 同じ ID が複数行にあって日付が違うときは、新しい日付を取る（決まらない行で日付を消さない）
- ステータスが「キャンセル」の行は、対応に入れない（`COLUMNS` / `NG_COLUMNS` の `status=` に列を指定したとき。キャンセルされた開発対象が別の日付で残っていて、同じ改修ID の日付が食い違うのを防ぐ）。列の位置は環境変数で渡す。キャンセル行しか無い改修ID は「一覧に無い」扱いになり、PR のマイルストーンが無ければ警告のみ、あればマイルストーンの日付で判定する。有効な行に日付が無く、キャンセル行にだけ日付がある改修ID は、日付なし（警告のみ）になる
- 一覧に無い・日付が決まらない改修は、これまでどおり警告のみ。失敗にはしない

どちらもまだ設定していない（secret は未登録）。

## 注意

- 日付が過ぎていても `release-prd` に無い非マージコミットが残る develop_* は「まだリリースしていない」に数える。残骸の整理（入りきっていないものの処置）が先に要る
- hotfix で本番に先に出した改修のIDが、一覧では先のリリース日のままだと失敗になりうる。hotfix のPRには `hotfix-YYYY/MM/DD-*` マイルストーンを付ける
- 切り離し・入れ直しの判定はタイトルの形（上記）に頼る

- `GITHUB_TOKEN` で作られたPRは他の workflow を起動しない。昇格PRを `GITHUB_TOKEN` で作るリポジトリ（直書きの一部）では、この検査が走らない。必須チェックにするなら PAT（`BUNDLE_GITHUB__COM`）で作る共有版の `create_release_pr.yml` に寄せる
- `workflow-templates/promotion_pr_check.yml` を各リポジトリに置いて使う。必須チェックにするかはブランチ保護で決める

## 開発

```bash
cd actions/promotion-check
npm test   # node --test（依存なし。dist は無い）
```
