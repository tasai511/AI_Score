# BASEBALL ONE Scorebook Article Diff Audit

Source: https://baseball-one.com/blog/archives/274598/

For multi-runner steals, use the [All Japan Rubber Baseball Federation recording committee notation, p. 2](https://www.ssbb.jp/wp/wp-content/uploads/2023/04/zennanren_official_mark_201911.pdf#page=2) (`DS`/`TS`), rather than the article's `DS`/`TP`.

This audit only covers score-cell notation. It does not claim that the app is a complete official scorebook.

## Fixed In Current UI Logic

| Article notation | Current handling |
|---|---|
| Strikeout is `K` | Displays as a black out mark, not a red result |
| Dropped third strike out is `K` plus `2-3` | Displays `K 2-3`; no Japanese `振り逃げ` / `K逃` in score cell |
| Ground out by throw is `fielder-out maker`, e.g. `6-3` | Keeps `6-3` style for first-base throw outs |
| First baseman fields and steps on first base | Displays `3A`, not `3-3` |
| First baseman fields and pitcher covers first base | Displays `3-1A` |
| Foul fly uses `F` plus fielder number and fly arc | Foul-zone catch flow records `F5` etc. with a visible arc spanning the entire label, as in the [federation notation p. 1](https://www.ssbb.jp/wp/wp-content/uploads/2023/04/zennanren_official_mark_201911.pdf#page=1) |
| Normal fly has an arc above the fielder number | Explicit caught-fly decision records an arc, without F on a fair catch. Larger black arc and digit on both input and output. Explicit non-fly outs do not get an arc even if their label is numeric; old saved marks retain the legacy behavior. |
| Passed ball is `P` | Displays `P`, not `PB` |
| Batter interference is `IF` | Displays `IF`, not Japanese text |
| Obstruction is `OB` | Displays `OB`, not Japanese text |
| Runner tag out shorthand | Displays `T.O` instead of Japanese `走死` |
| Successful double/triple steal | In one confirmed play, if two or three distinct runners each advance exactly one base with steal as the only reason and no out or error verdict, their cells show `DS` / `TS`. A separate confirmation keeps each steal independent. |
| Caught stealing is `CS` | An explicit steal followed by an out before confirming that play displays `CS`, with a throw chain only when known from the entered play. The failed advance and any provisional run are removed; earlier successful advances are retained. |
| Score cell should not show Japanese labels | Display conversion suppresses Japanese result text in score cells |
| Ball/strike/foul pitch symbols are black | Pitch symbols render black (#111) |
| Walk `B` and hit-by-pitch `HP` are blue | Kept blue (#006fc9) per article sections 7 and 8.2; the federation p. 1 examples use black, so blue is an article convention rather than a universal rule. `IB` still has no UI input. |
| Hit paths are red | Own hit paths remain red. Own non-hit reaches use black paths to keep the app’s existing base-reach visualization without indicating an extra hit. Later-play rounded paths remain black. Black own non-hit paths are an app display choice, not a claim that paper scorebooks require them. Legacy first-base paths change only for explicit non-hit results; ambiguous saved paths retain their original color. |
| Hit placement | Per article 8.5 and federation p. 1, infield hits retain a half-circle, normal outfield hits show a dot below, explicit over-fielders show a dot above; explicit home runs show a red arc above the chosen outfielder. A normal outfield tap is treated as a front hit by app convention; no dot is added to old marks with unknown placement. |
| Earned vs unearned run marks | Earned runs (no error/passed-ball in the runner's chain, simplified rule) draw a filled red circle; unearned runs draw an outline-only red circle; home runs count as earned |
| RBI circles the batting order number | When a runner scores, the driving batter's order number is written at the scoring runner's home corner, circled (①-style, with a thin independent SVG ring) when the advance reason carries an RBI (hit/walk/HP/CI/FC), plain otherwise; run itself marked with the red center circle |
| Three-out slash and left-on-base mark | Inning-end slash recorded on the final entry; runners stranded at the third out get `ℓ` written into their completed scorebook cells |
| Completed cells keep updating with later baserunning | Runner advances, steals, outs on base, and runs recorded during later at-bats are now written back into that runner's scorebook cell (output mirrors input) |

## Remaining Differences

These still differ from the article. They should not be treated as fully implemented.

| Article notation | Current gap | Reason |
|---|---|---|
| Swinging strike differs from looking strike | Current UI has one strike input and one strike symbol | Requires new input or strike-type state |
| Bunt foul and bunt swing have extra marks | No bunt input | Requires UI/input support |
| Three-bunt failure has `K` with wavy underline | No bunt input | Requires UI/input support and new drawing |
| Liner out has a line over the fielder number | No liner input | Requires UI/input support and drawing |
| Bunt foul fly has `F`, fly arc, and bunt mark | No bunt-fly distinction | Requires UI/input support and drawing |
| Hit landing point uses fielder number plus dot position | Ordinary / over targets covered; side, line and other exact landing points are not recorded | There is no corresponding input; do not infer |
| Doubles/triples distinguish over/line by dot position | Red segments reach the selected base and the existing over target yields the above-dot mark; line placements not supported | No separate line/between-fielders input or official hit-type selection |
| Home run has central run/scoring mark | Current home-run handling does not fully draw the article's center mark | Requires score-cell drawing support |
| Force out records the forced runner's play such as `4-6` and batter safe on throw | Current runner-out flow does not reliably distinguish force out vs tag out vs throw interval | Requires more play-detail state |
| Tag out records fielder plus `T.O` | Current fallback is only `T.O` for runner out | Requires tag fielder tracking |
| Caught stealing includes fielding sequence and pitch timing | `CS` and entered throw chains are supported; exact pitch timing and unentered fielders are not inferred | Requires explicit pitch linkage and fielding input |
| Wild pitch is `W` | No wild-pitch input | Requires UI/input support |
| Double/triple steal pitch timing and failed or mixed attempts | Successful unambiguous plays are grouped as `DS`/`TS`; no group is inferred for multi-base jumps, mixed reasons, or any out/error verdict | Timing and official scoring of complex attempts are not covered by this change |
| Fielder's choice is `Fc` | No fielder's-choice input | Requires UI/input support |
| Double play is `DP` | Multiple outs can be recorded, but not as one `DP` notation | Requires play-level grouping |
| Rundown play records a throw chain | No full throw-chain score-cell notation | Requires richer play-detail state |

## Conclusion

I cannot honestly say the current app has no differences from the article. The current code is closer for the score-cell labels that the existing UI can already infer, but complete article parity still needs UI/input and score-cell drawing changes.
