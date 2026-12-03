# 習慣一覧の達成操作・日付境界・カテゴリ復帰

Issue: [#781](https://github.com/YuTakane256/Life-Quest/issues/781)。計画④の日常操作品質。

## 変更

- Web/Mobileの達成・未達成操作は、表示した習慣の全定義と当日記録（未作成も区別）を値で固定する。
  同期等で対象・達成状態・メモが変更/削除された場合は拒否し、最新一覧を確認して再操作するよう案内する。
- 表示日と操作日のJSTが異なる場合は何も書き込まず、一覧と統計表示を更新する。再操作時に当日の記録を作る。
- 同じcallbackは一度だけ実行する。新しい一覧からの未達成化・再達成は維持するため、時間による一律デバウンスではない。
- 認証切替・破棄・Nativeタブ離脱で画面寿命を更新する。復帰後も旧行や旧追加/休息/削除確認の開始操作を受け付けない。
- 一時カテゴリ選択は認証切替/Nativeタブ離脱時にリセットする。同一ユーザー通知・同値pull・通常操作では維持する。
  選択カテゴリの最後の習慣を削除/移動した場合は全件へ戻し、非表示のフィルターで空一覧に閉じ込めない。

`actionError`は通知ごとに新しい値を設定する。同じエラー文でも日付や画面寿命を再描画できるようにし、
StrictModeで初回の旧画面寿命が残らないようにする。Webのストリーク/達成率キャッシュは日付・休息日も再計算条件に含める。

## 検証

- 実際のWeb/Native画面＋実ストアをStrictModeで検証する `src/hooks/habitInputSession.test.tsx`。
  通常の達成/未達成・メモ保持、再実行、対象/当日記録の競合、認証切替/再描画前の切替/破棄、
  Nativeタブ離脱/復帰と復元前、カテゴリの維持/リセット/削除後復帰を含む。
- 共有の値比較は `packages/core/src/habitCompletionGuard.test.ts`。
- Webは `e2e/habit-list-actions.spec.ts` と既存入力回帰をPC/402×874、light/darkで実行する。
  達成→メモ保存→未達成化→再読込、日付またぎの拒否→再操作→再読込、カテゴリ最終項目の削除後復帰を確認する。
- iOSは `npm run mobile:parity:screenshots -- habitList`。ソフトウェアキーボード入力でメモ保存後、未達成化、
  カテゴリ選択→タブ復帰、カテゴリ最終項目の削除後復帰をlight/darkで確認する。
  Nativeのメモ文字は履歴ボタンのアクセシビリティラベルにまとめられるため、画像で表示を確認し、値は実ストア回帰で検証する。
  日付/アカウント競合の自動回帰と、Simulator上の通常操作の合格は区別する。

## 比較画像

同じ架空匿名データ、2026-08-10、402×874。Webはスマホ幅、iOSはiPhone 18 Pro/iOS 27。
完了画像は「朝に散歩する」を達成して `Saved daily memo` を保存した直後。
OSステータスバー、描画微差、ネイティブ操作は一致対象外。READMEの画像は増やさない。

| 状態 | Web | iOS |
| --- | --- | --- |
| light・達成/メモ保存 | ![](screenshots/habit-list-actions/web-light-completed.png) | ![](screenshots/habit-list-actions/ios-light-completed.png) |
| dark・達成/メモ保存 | ![](screenshots/habit-list-actions/web-dark-completed.png) | ![](screenshots/habit-list-actions/ios-dark-completed.png) |
| light・カテゴリ最終項目の削除後 | ![](screenshots/habit-list-actions/web-light-reset.png) | ![](screenshots/habit-list-actions/ios-light-reset.png) |
| dark・カテゴリ最終項目の削除後 | ![](screenshots/habit-list-actions/web-dark-reset.png) | ![](screenshots/habit-list-actions/ios-dark-reset.png) |

## 境界

DB・同期API・保存形式・報酬計算に変更なし。値比較はローカルのUI競合防止であり、サーバーの排他制御ではない。
同じ値へ戻った変更まで検出するバージョン管理ではない。日付変更の自動ポーリングは追加せず、操作時に確認する。
同日のお休み中の達成、同値pull、同一ユーザー通知は維持する。

比較データはparity専用・クラウド未設定・メモリ専用環境のみ。通常8081や保存データは変更しない。
Nativeの再起動永続化、Android実端末、staging実認証・通知、履歴を含む全画面の品質完了は主張しない。
既存CI3つとPR後の独立レビューを確認し、自動マージしない。

## iOSの習慣カードと拡大文字

幅360pt未満、または文字倍率1.5倍以上では、習慣名から連続日数・達成率を別の行に分け、削除ボタンをカード下に置く。達成と削除のボタンは44×44pt。習慣名・記録を表示する領域全体から履歴を開ける。達成済みはチェック、取り消し線、背景色で示し、メモには読みやすい既存の文字色を使用する。標準表示では行内の操作を横に並べる。

iPhone 18 Pro（402×874pt、iOS 27.0）の専用匿名データで、通常文字と拡大文字（accessibility-large）を撮影した。拡大文字の3枚は同じ架空の習慣名・当日メモを使い、カードの撮影位置を一時指定した。通常サイズでのWebとの比較は上の表を参照。

| 通常文字 | 拡大文字・修正前 | 拡大文字・修正後 | ダーク・拡大文字 |
| --- | --- | --- | --- |
| ![通常サイズの習慣一覧](screenshots/mobile-habit-card/ios-light-standard.png) | ![修正前の長い習慣名とメモ](screenshots/mobile-habit-card/ios-light-large-before.png) | ![達成・履歴・削除を分けた習慣カード](screenshots/mobile-habit-card/ios-light-large.png) | ![ダークテーマでも長いメモを読める](screenshots/mobile-habit-card/ios-dark-large.png) |

幅402ptの標準文字・320ptの標準文字・402ptの文字倍率2倍で、達成・履歴の開閉・削除確認をコンポーネントテストで検証した。Android・物理端末での確認は #699 に残す。
