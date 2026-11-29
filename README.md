# f-scratch GitHub configuration

## Shared workflows

- [Cycle PR](actions/cycle-pr/README.md): kpiee向け。Sprint・integration・releaseブランチ間のPull Requestを作成する
- [Create Release PR](workflow-templates/create_release_pr.yml): b→dash向け。develop・stg・stg01・prd間のリリースPull Requestを作成する。呼び出し元には`release_procedure.md`が必要で、`release_contigency.md`は任意
- [Promotion PR Check](actions/promotion-check/README.md): b→dash向け。`develop_YYYYMMDD`・`release-*`向けのPRに、向き先のリリース日より後の改修が混入していないかを検査する。呼び出しは[workflow-templates/promotion_pr_check.yml](workflow-templates/promotion_pr_check.yml)
