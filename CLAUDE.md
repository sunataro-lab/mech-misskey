# Misskey – Claude Code Guide

ルール本体は [AGENTS.md](AGENTS.md) (Codex / Copilot と共有する単一ソース)。本ファイルは Claude Code 用の薄いラッパーで、`@AGENTS.md` 構文で本体規約をセッション開始時にコンテキストへ展開する。

Claude Code 固有の補助 (skills / agents / slash commands / docs) は `.claude/` 配下にコミット済。個人ローカル設定は `.claude/settings.local.json` に、MCP 認証情報は `.claude/.credentials.json` に置く (いずれも `.gitignore` 済)。

@AGENTS.md

## このフォーク（Mech-Misskey）の文言

利用者に見える文（`locales/*.yml` の `_mech`、`CHANGELOG.md`、使い方ページやお知らせの下書き）に当てる。

- 本家の `locales/ja-JP.yml` に同じ意味の語があれば、それを使う（コピー・プレビュー・リセット・サンプル・デフォルト・検索・フィルタなど）。和語に言い換えない（「写す」「見本」「見本に戻す」はこの例に当たる）
- IT や Web で英語・カタカナが普通の語は、そのまま使う（スライダー・ビルダー・タブ・ボタンなど。「つまみ」「組み立て器」は使わない）
- 機械工学の用語は、教科書や JIS の普通の言い方にする。カタカナが普通の語（ノズル・フィン・マッハ数など）は言い換えない
- Claude に出やすい言い回しを避ける: 意味の薄い言い換えの重ね、「〜ということ」の回りくどさ、括弧の補足の重ね、ダッシュ（——）、「〜しましょう」の呼びかけ、「シームレスに」「〜を実現」のような宣伝の言葉
- 迷ったら、本家の文言と、よく使われるウェブサービスの画面での書き方に合わせる
