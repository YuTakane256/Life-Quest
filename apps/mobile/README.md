# Life Quest Mobile

Expo SDK 58 / React Native 0.88 と Expo Router を使うモバイルアプリです。Webと同じnpm workspaceに置き、`@life-quest/core`のタスク・習慣・成長・装備・バトル・同期ロジックを共有します。未ログイン時は端末内保存、設定済みのログイン環境ではSupabaseと同期します。

## iOS Simulatorでの初回起動

macOSにXcodeとiOS Simulatorを導入し、シミュレーターを起動します。以下はリポジトリのルートで実行します。

```bash
npm ci
npm run mobile:ios
```

`mobile:ios`はparity variant（`com.yutakane.lifequest.parity`）のネイティブdevelopment buildを作成・起動します。初回はビルドに時間がかかります。ネイティブ設定・依存を変更した場合も再ビルドが必要です。SDK 57から更新する場合は、以前のSDKで生成した `apps/mobile/ios`・`apps/mobile/android` を必要なローカル差分とともに退避し、SDK 58でネイティブプロジェクトと開発ビルドを作り直してください。

導入済みのparityアプリをクラウド未設定で使う場合は、前のMetroを停止してから`npm run mobile:start:anonymous`を起動し、その案内から同じアプリを開きます。これは保存データを初期化しません。通常版の開発ビルド（`com.yutakane.lifequest`）向けMetroは`npm run mobile:start`です。ネイティブモジュールを使用するため、ここではExpo Goを前提にしません。

## Androidエミュレーターでの初回起動

[ExpoのAndroidエミュレーター設定](https://docs.expo.dev/workflow/android-studio-emulator/)に沿って、JDK・Android SDK・エミュレーターを用意します。Expo SDK 58のビルドにはAndroid SDK Platform 37を使います。[Expo SDK 58の対応表](https://docs.expo.dev/versions/v58.0.0/)

エミュレーターを起動し、リポジトリのルートで実行します。

```bash
npm ci
npm run mobile:android
```

`mobile:android`はAndroidプロジェクトがなければ生成し、専用アプリ `Life Quest Parity`（`com.yutakane.lifequest.parity`）をビルドして起動します。通常版のアプリとは別の保存領域を使います。クラウド接続先と撮影用データを空にし、Metroは通常の8081を避け、8181以降の空きポートで起動します。既存のフォルダを使う場合は、Expoが生成する形式で単一の検証版IDとリンクを確認します。通常版・previewや不完全なフォルダ、GradleでアプリIDを書き換える構成では、既存のファイルを保持したまま終了します。Androidプロジェクトのない別の作業ツリーで実行できます。ネイティブ依存や設定を更新したときも、新しい作業ツリーで生成し直せます。

複数の端末がある場合は、起動中のエミュレーター名またはシリアルを指定できます。

```bash
npm run mobile:android -- --device emulator-5554
```

最初は、タスクと習慣を追加して完了し、アプリを終了して開き直した後も結果が残るかを確認します。続けて、統計・キャラ・設定への移動と、設定で文字を大きくしたときの画面を確認します。Androidの起動とこの操作確認の結果は、[フェーズ④の残件](../../docs/phase4-progress-20261107.md)に記録します。Maestroの `mobile:parity:smoke` はiOS Simulator用です。

## 型検査・Android出力・配布準備

```bash
npm run mobile:typecheck
npm run mobile:export
npm run mobile:validate-release
```

`mobile:export`はAndroid向けMetroバンドルの生成・依存解決を確認するコマンドです。署名済みpreviewと認証・通知・退会の確認は[リリースチェックリスト](../../docs/mobile-release-checklist.md)を参照してください。

## 画面比較と永続化の確認

最新の代表画面は[README用ギャラリー](../../docs/screenshots/readme-20261027/README.md)に掲載しています。

- **見た目の比較**：`mobile:reference:dark` / `:light`と`mobile:parity:reference`を使用します。開発/parity・クラウド未設定を検査したうえで、共有fixtureをメモリ上にだけ読み込みます。撮影時の書き込みは実保存領域へ到達しません。[同条件撮影手順](../../docs/mobile-visual-reference.md)を参照してください。
- **匿名の操作・永続化**：`mobile:start:anonymous`で起動し、`mobile:parity:smoke`等を使用します。専用parityの保存領域を初期化するため、残したいデータやサインイン済み環境では実行しません。[チェックリスト](../../docs/mobile-parity-checklist.md)を参照してください。
- **実アカウントの同期**：専用stagingの別Simulator/保存領域で行います。fixtureや初期化フローを混ぜず、[staging受け入れ手順](../../docs/staging-sync-acceptance.md)に従います。
