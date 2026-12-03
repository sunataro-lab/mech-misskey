# mfm-js（Mech-Misskey 版）

[misskey-dev/mfm.js](https://github.com/misskey-dev/mfm.js) v0.28.0（MIT）を取り込み、数式の書き方を TeX / LaTeX に合わせたもの。ライセンスは上流と同じ MIT（`LICENSE`）。

## 上流との違い

- 数式の区切りに、TeX の `$…$`（文中）と `$$…$$`（別行立て）を足した
  - 値段の `$` を数式にしないため、Pandoc の `tex_math_dollars` と同じ規則にしている: 開きの `$` の直後が空白でない、閉じの `$` の直前が空白でなく、直後が数字でない
  - さらに、閉じにならず次の数式の開きになれる `$`（前が空白で後ろが空白でない）に出会ったら、いまの開きをあきらめる（`値段は $5 と $10、式は $x$` で `$x$` だけを数式にする。Pandoc では `$5` から最後までが 1 つになる）
  - 1 行の中だけ。1 つの数式は 1000 字まで（別行立ては 4000 字まで）
  - `$[` で始まるものは、今までどおり MFM の関数（`$[tada …]` など）として先に読む
  - 数式の外の `\$` は、文字の `$`
- `\[…\]` を行の途中でも、複数行でも書けるようにした
- 区切りの無い LaTeX の環境（`\begin{equation}…\end{equation}`、`align`、`gather`、`alignat` と、それぞれの `*`、`CD`）を別行立ての数式として読む。KaTeX 0.19 に無い `multline` は入れない
- 数式のノード（`mathInline` / `mathBlock`）に、元の区切りを `props.delimiter` として残す（`toString` で元に戻す）
- 相対 import に `.js` を付けた。組み立ては esbuild と tsc（`build.mjs`）

## 上流を取り込み直すとき

上流の `src/` と `test/` を写し、このリポジトリの git の履歴で `packages/mfm-js` に加えた差分を当て直す。
