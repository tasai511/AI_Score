# Pending Scorebook Rules

Covered 以外のルールは、今回の内部実装対象から外す。

| ルール | 判定 | 保留理由 |
|---|---|---|
| 3アウト時の斜線と残塁 | Not Covered | 完了済み打席のスコアブック一覧、残塁記号、3アウト斜線の表示が現在UIにない |
| ストライク | Partially Covered | 見逃しと空振りを分けられない |
| バントファウル、バント空振り | Not Covered | バント入力がない |
| 振り逃げ | Partially Covered | 捕手から一塁への送球やアウト/出塁の詳細表記が不足する |
| スリーバント失敗 | Not Covered | バント入力がない |
| 故意四球 | Not Covered | 故意四球を選ぶ入力がない |
| ゴロアウト | Partially Covered | 送球経路やゴロの明示が不足する |
| 先行ランナーのフォースアウト | Partially Covered | フォースアウトや送球間の扱いが不足する |
| タッグアウト | Partially Covered | タッグした守備者とT.O表記が不足する |
| ベース踏みアウト、ベースカバーアウト | Partially Covered | A/B/Cやベースカバー選手の区別が不足する |
| ライナーアウト | Not Covered | ライナー入力がない |
| バントファールフライ | Not Covered | 通常のファールフライ表記は対応済み。バントの識別入力がない |
| 二塁打、三塁打 | Partially Covered | 到達塁・通常/オーバーの点は表示。長打種類の明示、ライン沿い・間の打球位置は未入力 |
| 打点 | Partially Covered | 既存の進塁理由から簡易推定し打順を細い円で囲む。厳密な自動判定は未対応 |
| 犠打 | Not Covered | バントや犠打の入力がない |
| 犠牲バント失敗 | Not Covered | バント入力がない |
| 内野安打（バントヒット） | Not Covered | バントだったことを入力するUIがないため、BH表記は判定できない |
| 犠飛 | Not Covered | 犠飛入力、打点、打数除外の扱いがない |
| エラー | Partially Covered | 捕球ミス、送球ミス、落球、対象守備者の詳細が不足する |
| 重盗、三重盗 | Partially Covered | 全員が1塁ずつ成功する同一確定プレーはDS/TS対応済み。失敗・複合プレーの公式記録処理と投球時点は保留 |
| 盗塁刺 | Partially Covered | CS表記と入力済み送球経路の付記は実装済み。投球時点と未入力の守備者は推定しない |
| 後逸、暴投、捕逸 | Partially Covered | 暴投と捕逸の区別、後逸としてまとめる方針との整合が不足する |
| 打撃妨害 | Too Advanced | 初心者が試合中に判断するには難しい |
| 走塁妨害 | Too Advanced | 初心者向け初期版には重い |
| 守備妨害 | Too Advanced | 妨害種別、対象ランナー、アウト処理が複雑 |
| 野手選択 | Not Covered | FCを選ぶ入力がない |
| 併殺 | Partially Covered | DP表記に対応。未入力の送球経路やミスプレイは推定しない |
| ランダウンプレー | Too Advanced | 複数送球経路、FC/エラー/帰塁の判断が重い |
| わからない入力 | Not Covered | 「？」として保持する入力とあとから修正する導線がない |
