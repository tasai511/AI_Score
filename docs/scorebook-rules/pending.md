# 現行GUIで判定が難しい項目（v40）

[43項目の点検表](ui-coverage.md)のうち、一部対応・未対応の項目を掲載。入力操作を増やさず、記録できない情報は補完しない。

| 項目 | 判定 | 未確定の部分 |
|---|---|---|
| ストライク | Partially Covered | 見逃しストライクと空振りストライクの区別 |
| バントファウル、バント空振り | Not Covered | バントだったこと、スリーバント失敗の区別 |
| 振り逃げ | Partially Covered | 暴投・捕逸の区別 |
| スリーバント失敗 | Not Covered | スリーバント失敗だったこと |
| 故意四球 | Not Covered | 故意四球だったこと、IB表記 |
| ゴロアウト | Partially Covered | 未入力の中継や打球の細分類 |
| 先行ランナーのフォースアウト | Partially Covered | 全ての送球間進塁の特定 |
| タッグアウト | Partially Covered | 実際に触球した守備者が不明な場合 |
| ベース踏みアウト、ベースカバーアウト | Partially Covered | 二塁・三塁の自力アウトやカバーの識別 |
| ライナーアウト | Not Covered | ライナーだったこと |
| 二塁打、三塁打 | Partially Covered | 送球間進塁の区別、ライン沿い・間の打球位置 |
| 打点 | Partially Covered | 失策がなくても生還できたかの判断 |
| 犠打 | Not Covered | 犠打の意図、犠打記号、打数除外 |
| 犠牲バント失敗 | Not Covered | 犠牲バント失敗だったこと |
| 犠飛 | Not Covered | 犠飛の記号と打数除外（打球による生還の打点は推定） |
| エラー | Partially Covered | 失策の種類や責任の詳細 |
| 重盗、三重盗 | Partially Covered | 投球時点、アウト・エラー・別理由の進塁を伴う複合例 |
| 盗塁刺 | Partially Covered | 投球時点、未入力の送球・タッグ守備者 |
| 後逸、暴投、捕逸 | Partially Covered | 暴投と捕逸の区別、後逸としてまとめる方針との整合 |
| 打撃妨害 | Partially Covered | 他の野手の妨害や責任者 |
| 走塁妨害 | Partially Covered | 妨害した守備者 |
| 守備妨害 | Too Advanced | 妨害種別、対象ランナー、アウト処理 |
| 野手選択 | Partially Covered | 全員セーフの野手選択やFcの明示 |
| 併殺 | Partially Covered | 未入力の送球経路・ミスプレイ |
| ランダウンプレー | Too Advanced | 複数送球経路、FC/エラー/帰塁の判断 |
| わからない入力 | Not Covered | 「？」として保持する入力、あとから修正する導線 |

自責点はチーム単位の推定。投手交代時の責任配分、振り逃げの原因、失策がなくても進めた塁は完全に判定できない。
