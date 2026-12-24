# 競艇道場

レース結果を記録して、レース場ごとの万舟率を分析する自分専用アプリ。
GitHub Pages（main ブランチ直下）で公開。データは Supabase に保存（schema.sql を SQL Editor で実行）。

## 公式データ（全レースの成績）の更新
`data/results-YYYY-MM.json` は公式の競走成績（Kファイル）と開催一覧ページから `tools/build_results.py` で作っています。
Claude に「公式データを最新まで入れて」と頼むと追加されます。
