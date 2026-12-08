# ログインボーナスの閉じる位置とMobile宝箱演出（#755）

## 原因と変更

Web/Mobileとも「タップして閉じる」はカード内の文字であり、カードが背景への
イベント伝播を止めていた。文字の下のカード外を押すと閉じるため、当たり判定が
下にずれたように見えていた。文字そのものを44px/pt以上の実ボタンに変更した。
Webの右上の閉じるボタンも44px以上にした。
宝箱の待機表示は両テーマとも固定の黒い背景なので、Web/Mobileの宝箱名と案内文を
テーマに依存しない明るい文字色にし、ライトテーマでも読めるようにした。

Mobileには宝箱の獲得確定後にテキスト通知しかなかったため、共通画像を使う
開封待機→900msの開封演出→キャラクター/装備結果を追加した。
結果表示後の閉じる操作にはWebと同じ1500msの誤操作防止期間を設ける。
キャラクター解放結果からマップへ移動でき、装備結果では画像・レア度・種類・能力値を表示する。
青い宝箱は既存仕様どおりキャラクター/バトル解放用であり、装備の抽選を追加しない。
アイテム表示は利用者が確認済みのため、インベントリの再構成は含めない。

## 報酬と認証の境界

- 演出は既存ローカル/クラウド開封の確定結果だけを参照する。演出中のタップ、閉じる、
  「インベントリに追加」は報酬を再抽選・再付与しない。
- 通信失敗時は表示せず、既存の同じ冪等キーでの再送が成功した場合にも表示する。
- 既開封・重複適用・サーバー既開封の調整では新しい演出を発生させない。
- 新通知・unmount・認証切替で古いタイマーを破棄し、古いボタンで新通知を消さない。
- 演出イベントは保存しない。保存データに混入しても復元せず、認証切替でも破棄する。
- DB、同期API、ドロップ率、保存形式/バージョンは変更しない。
- アプリ内/OSの動きを減らす設定では装飾の動きを止め、結果と操作は維持する。

## 再現条件と比較画像

Web/Mobileの専用`rewards`プロファイルを使い、匿名・同じ人物/装備/宝箱/前日ログイン・
固定日付・テーマ・402×874相当で比較する。
Mobileはparityビルドかつクラウド未設定、明示的なcapture設定時だけメモリ内の架空データを使う。
通常版・preview・サインイン済みデータや既存AsyncStorageを初期化しない。

通常確認のMetro 8081と区別し、検証専用8082を使う。

```sh
LIFE_QUEST_PARITY_PROFILE=rewards npm run start:reference:dark --workspace @life-quest/mobile -- --port 8082
npm run mobile:parity:screenshots -- rewards
# lightも同様にstart:reference:lightで実行
RUN_WEB_PARITY=1 npx playwright test e2e/visual-parity/rewards-reference-web.spec.ts --project=web-reference-402x874
```

画像は[reward-ui](screenshots/reward-ui/)に保存する。Webは402×874、iOSはiPhone 18 Proの
402×874pt（画像は3倍）。OSのステータスバー、下部セーフエリア、背景のスクロール位置、
文字描画・装飾アニメーションはピクセル一致対象外。共通画像・情報順序・配色・操作を比較する。
装備画像はNativeの実際のランダム抽選結果の例であり、Webと同一抽選の比較証拠ではない。

| 状態 | Web light / dark | Mobile light / dark |
| --- | --- | --- |
| 閉じるボタン | [light](screenshots/reward-ui/web-light-login.png) / [dark](screenshots/reward-ui/web-dark-login.png) | [light](screenshots/reward-ui/mobile-light-login.png) / [dark](screenshots/reward-ui/mobile-dark-login.png) |
| 宝箱の待機 | [light](screenshots/reward-ui/web-light-chest.png) / [dark](screenshots/reward-ui/web-dark-chest.png) | [light](screenshots/reward-ui/mobile-light-chest.png) / [dark](screenshots/reward-ui/mobile-dark-chest.png) |
| キャラクター解放 | [light](screenshots/reward-ui/web-light-starter.png) / [dark](screenshots/reward-ui/web-dark-starter.png) | [light](screenshots/reward-ui/mobile-light-starter.png) / [dark](screenshots/reward-ui/mobile-dark-starter.png) |
| 装備獲得例 | — | [light](screenshots/reward-ui/mobile-light-equipment.png) / [dark](screenshots/reward-ui/mobile-dark-equipment.png) |

## 検証範囲

- Web DOM/StrictMode: 実コンポーネント/ストアの閉じる操作、旧通知・タイマー・認証境界。
- Native DOMアダプター: 実コンポーネント/ストア/開封フック。900/1500ms、再送、装備1個だけ、
  システムmotion変更、unmount、古い結果の画面移動抑止。Native描画そのものの証明ではない。
- Webブラウザー: ライト/ダーク×PC/スマホで閉じる文字をクリックする4ケース。
- iOS Simulator: メモリ内fixtureで閉じる→青宝箱→木宝箱→装備7→8の流れ。
  誤操作防止中のボタンは自動テストでもenabledになるまで待つ。

Android/物理端末、staging認証・実サーバーの再送、通常AsyncStorageからの継続利用、
標準motionの実機での見え方はこの画像・DOMテストの合格とは別の確認事項。
匿名progressionフローは新しい開封画面に追従させるが、既存データを消すため今回の端末では再実行しない。
報酬イベントを全件順番に再生するキュー、独立インベントリ画面、レベルアップ演出全体は対象外。

## ログインボーナスの小画面・拡大文字

Web・Mobileとも画面の高さに収まるカードで、ログイン日数と報酬欄だけを縦スクロールする。下の「タップして閉じる」はスクロールの外に置き、Webの右上の閉じるボタンも動かさない。狭い幅や拡大文字では、XP・特別報酬のラベルと内容を折り返して表示する。受領記録と報酬は閉じる操作で変更しない。

匿名の同じ7日目（50 XP・金の宝箱）を使用。Webは320×400 CSS px・ルート文字32px、iOSは402×874ptで撮影した。iOSの最大文字の末尾画像はスクロール位置を一時指定して取得した。

| Webライト・修正前 | Webライト・修正後 | Webダーク・修正後 |
| --- | --- | --- |
| ![画面外に出た閉じるボタン](screenshots/login-bonus-large-text/web-light-before.png) | ![特別報酬と上下の閉じる操作](screenshots/login-bonus-large-text/web-light-after.png) | ![ダークで特別報酬を表示](screenshots/login-bonus-large-text/web-dark-after.png) |

| iOS最大文字・修正前 | iOS最大文字・修正後（先頭） | iOS最大文字・修正後（末尾） | iOSダーク・拡大文字 |
| --- | --- | --- | --- |
| ![画面外に続く報酬欄](screenshots/login-bonus-large-text/ios-light-max-before.png) | ![最大文字でも下に残る閉じるボタン](screenshots/login-bonus-large-text/ios-light-max-start.png) | ![特別報酬までスクロールした状態](screenshots/login-bonus-large-text/ios-light-max-reward.png) | ![ダークで折り返した特別報酬](screenshots/login-bonus-large-text/ios-dark-large.png) |

## 宝箱の獲得画面の小画面・拡大文字

WebとMobileでキャラクター解放や装備・能力値をスクロールし、「バトルへ」「閉じる」「インベントリに追加」はカード下部に置く。画面内から確認できるよう、Webの開封案内は押せるボタンにし、開封待ちと獲得画面でキーボードのフォーカスを宝箱内に移す。Tabで宝箱内の操作を選び、閉じると元の画面へ戻る。開封後の誤操作防止時間と報酬の付与・保存は既存処理を使う。

匿名の `rewards` プロファイルを使い、Webの320×320 CSS px・ルート文字32pxで撮影した。修正後はTabキーで獲得内容に移動し、Endキーで詳細の末尾を表示した。

| Webの状態 | 修正前 | 修正後 |
| --- | --- | --- |
| 青い宝箱・ライト | ![青い宝箱の獲得操作が画面外](screenshots/chest-result-large-text/web-starter-before.png) | ![バトルへ・閉じるが画面内](screenshots/chest-result-large-text/web-starter-after.png) |
| 木の宝箱・ライト | ![装備の獲得操作が画面外](screenshots/chest-result-large-text/web-equipment-before.png) | ![攻撃力とインベントリに追加が画面内](screenshots/chest-result-large-text/web-equipment-after.png) |

[木の宝箱・ダーク](screenshots/chest-result-large-text/web-equipment-dark.png)

## Webのレベルアップ表示の小画面・拡大文字

レベルと能力値を縦スクロールし、上下の閉じるボタンはカード内に残す。詳細が表示領域に収まり、操作がないときは従来どおり4.5秒後に閉じる。詳細が収まらない場合や、読んでいる最中に詳細を操作した場合は、閉じる操作を待つ。 ログイン報酬でレベルアップして両方の画面が開いた場合は、Escapeで手前を1枚ずつ閉じ、残った報酬画面にフォーカスを移す。

匿名の架空データを390 XPに設定し、タスク「メールを返信する」の完了でLv.5からLv.6になるケースを撮影した。Webの表示領域は320×360 CSS px、ルート文字32px。修正後の末尾はEndキーでHPまで移動した状態。閉じた後に、レベル・XP・受領記録が変わらないことを確認した。

| 修正前 | 修正後の先頭 | 修正後の末尾 | ダークの末尾 |
| --- | --- | --- | --- |
| ![能力値と閉じる操作が画面外](screenshots/level-up-large-text/web-light-before.png) | ![見出しと閉じるボタン](screenshots/level-up-large-text/web-light-start.png) | ![HPと閉じるボタン](screenshots/level-up-large-text/web-light-details.png) | ![ダークでHPと閉じるボタン](screenshots/level-up-large-text/web-dark-details.png) |

## Mobileのレベルアップ通知の小画面・拡大文字

キャラ画面と持ち物画面で、レベルの変化と攻撃・防御・HPの上昇値を項目ごとに表示する。小画面や拡大文字ではラベルと値を同じ行にまとめ、「閉じる」を「レベルアップ！」の見出しのすぐ下に置く。最大文字サイズの持ち物画面では、下にスクロールするとHPの上昇値まで読める。通知を閉じても獲得したレベル・能力値は保持される。

iPhone 18 Proシミュレーター（402×874pt）の最大文字サイズで撮影した。匿名の比較用データを一時的に390 XPに設定し、ログインボーナスの25 XPでLv.5からLv.6になる状態をライトとダークで再現した。

| 表示 | ライト | ダーク |
| --- | --- | --- |
| 修正前のキャラ画面 | [能力値の途中で改行](screenshots/mobile-level-up-large-text/ios-light-before.png) | — |
| 修正後のキャラ画面 | [上昇値と閉じるボタン](screenshots/mobile-level-up-large-text/ios-light-character.png) | [上昇値と閉じるボタン](screenshots/mobile-level-up-large-text/ios-dark-character.png) |
| 修正後の持ち物画面 | [上昇値と閉じるボタン](screenshots/mobile-level-up-large-text/ios-light-inventory.png) | [上昇値と閉じるボタン](screenshots/mobile-level-up-large-text/ios-dark-inventory.png) |

## Mobileの未開封の宝箱と再送

キャラ画面の未開封の宝箱は、画面幅360pt未満または文字倍率1.5以上で、画像と名前を横に並べた全幅のカードを1件ずつ表示します。標準幅・標準文字では、複数の宝箱を横に並べます。開封中も名前または処理中の表示が読め、処理中のカードには読み上げ用の状態を設定します。

開封失敗の案内と高さ44pt以上の「再送」は対象の宝箱と同じ欄に表示します。既存の開封・再送処理を使います。画面テストでは、長い宝箱名、320pt幅、文字倍率3.2、失敗した宝箱だけの再送、処理中の二重操作防止、同じキーでの再送を確認しました。

iPhone 18 Proシミュレーター（402×874pt、iOS 27.0）の最大文字サイズで、同じ匿名データの青色と木の宝箱を撮影しました。画像は宝箱までスクロールした状態です。

| ライト・修正前 | ライト・修正後 | ダーク・修正後 |
| --- | --- | --- |
| [名前の長さでカードの幅が変わる](screenshots/mobile-unopened-chests/ios-light-before.png) | [全幅のカードが1件ずつ並ぶ](screenshots/mobile-unopened-chests/ios-light-after.png) | [ダークでのカード表示](screenshots/mobile-unopened-chests/ios-dark-after.png) |

ライトとダークで青色の宝箱を開けて閉じ、木の宝箱を開けて装備を追加できることを確認しました。通信失敗からの再送は通信を差し替えた画面テストで確認しました。実機とスクリーンリーダーでの読み上げは未確認です。

## iOSでの宝箱開封失敗の読み上げ

キャラ画面で開封または再送した宝箱がエラーになったとき、VoiceOver向けに「開封に失敗しました。『再送』でやり直せます。」と通知します。初回と再送の失敗をそれぞれ1回案内します。操作した画面を離れた場合、アプリがバックグラウンドにある場合、アカウントを切り替えた場合は遅れて届いた失敗を読み上げません。Androidは既存の失敗メッセージのライブリージョンを使います。

画面・開封処理・ストアを通すテストで、通信失敗後の読み上げAPIへの通知、同じキーによる再送、再描画と成功時の無通知、画面離脱やアカウント切替後の通知抑止を確認しました。テストでは通信と読み上げAPIを差し替えています。VoiceOverの実音声による確認は未実施です。
