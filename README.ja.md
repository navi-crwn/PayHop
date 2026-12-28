<p align="center">🌐 <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.de.md">Deutsch</a> · <a href="README.id.md">Bahasa Indonesia</a> · <b>日本語</b> · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.es.md">Español</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.webp"><img src="docs/readme/hero-light.webp" alt="PayHop" width="720"></picture></p>

<h1 align="center">PayHop</h1>

<p align="center"><b>支払いQRコードと割り勘を、あなたの端末で。</b><br>PayHopは、PayPal.me、Cash App、Venmo、Solana Pay、UPI、EPC SEPA、PromptPay、VietQR、QRISの支払いQRコードを作り、複数人で会計を割り勘にします。すべてブラウザ内で完結します。アカウントに保存しない限り、何もアップロードされません。</p>

<p align="center">
  <a href="https://pay.hel.ink"><b>オンラインで試す</b></a> ·
  <a href="#自分で運用する">自分で運用する</a> ·
  <a href="docs/DEPLOY.md">デプロイ</a> ·
  <a href="docs/WALLET-MATRIX.md">Wallet matrix</a> ·
  <a href="CHANGELOG.md">変更履歴</a> ·
  <a href="SECURITY.md">セキュリティ</a>
</p>

<p align="center"><sub>Go · Svelte 5 · 9 languages · MIT</sub></p>

<p align="center">
  <a href="https://github.com/navi-crwn/PayHop/releases"><img src="https://img.shields.io/github/v/release/navi-crwn/PayHop?include_prereleases&sort=semver" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <a href="https://github.com/navi-crwn/PayHop/actions/workflows/ci.yml"><img src="https://github.com/navi-crwn/PayHop/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
</p>

> [!IMPORTANT]
> PayHopはお金を処理しません。入力内容からQRコードを作り、そのコードの支払い先を表示し、PNGにも印刷します。すべての形式は引き続き**ウォレットでは未検証**と表示されます（[docs/WALLET-MATRIX.md](docs/WALLET-MATRIX.md)参照）。まず少額でスキャンしてください。

## できること

- インドネシアの QRIS を含む 9 つの形式の支払いQRを作成。支払い先はコードの横に表示され、PNGではコードの下に印刷されます。表示されるのは名前で、名前がない場合はユーザー名またはアドレスです。ダウンロード前に確認のチェックが必要です。QRIS では、銀行やウォレットから受け取ったコードの写真を選ぶと、PayHopが金額を加えます。
- 割り勘：参加者、品目、誰が分けたか、税とチップは注文額に応じて配分、端数は支払った人が負担。金額は正確な整数なので、各自の分の合計は常に総額と一致します。結果には、支払う必要がある人ごとに画像として保存できる QR コードが表示され、各自の金額をまとめたテキストをチャットにコピーすることもできます。
- 読み込み後はオフラインで動作。9言語、ライト／ダーク、動きを減らす設定では静止ページ。
- HOP ID でログインすると、支払い方法（最大 20 件）と直近 200 件の請求を保存できます。1 件ずつ、同意のチェックボックスにチェックを入れた後にのみ保存されます。サーバー上で暗号化され（AES-256-GCM）、あなたのアカウントだけが見られ、いつでも削除できます。ゲストがサーバーに書き込むことはありません。サーバーに鍵（`PAYHOP_PROFILE_KEY`、[docs/DEPLOY.md](docs/DEPLOY.md) 参照）がない間は、保存機能はオフのままです。

## 自分で運用する

コマンド一つでインストールできます：

```bash
curl -fsSL https://raw.githubusercontent.com/navi-crwn/PayHop/main/install.sh | bash
```

クローンから使う場合は `./install.sh`。更新は `./update.sh`、削除は `./uninstall.sh` です。`--yes` を付けるとすべて既定値で進み、`--help` でオプション一覧を表示します。インストーラーには Docker、または Go と Node.js が必要です。すでに運用している HOP ハブに PayHop を接続するか、ハブを一緒にインストールします。

PayHopは、ブラウザアプリを内蔵した単一のGoバイナリです。systemd と nginx を使うサーバーでの手順と設定は[docs/DEPLOY.md](docs/DEPLOY.md)にあります。開発：`npm ci && npm test && npm run build`、続いて`go test ./...`。

<!-- hop-family:start -->
<!-- Generated from HEL.ink resources/hop-assets/apps.source.json; edit there, then run scripts/hop_assets.py build. -->
| App | Address | Repository | What it does |
| --- | --- | --- | --- |
| **HOP ID** | [hel.ink](https://hel.ink) · accounts at `hub.hel.ink` | [navi-crwn/HEL.ink](https://github.com/navi-crwn/HEL.ink) | One account for every HOP app. |
| **LinkHop** | [link.hel.ink](https://link.hel.ink) · `hel.ink/l/…` | [navi-crwn/LinkHop](https://github.com/navi-crwn/LinkHop) | Short links, QR codes and click analytics. |
| **BioHop** | [bio.hel.ink](https://bio.hel.ink) · `hel.ink/b/…` | [navi-crwn/BioHop](https://github.com/navi-crwn/BioHop) | One link-in-bio page for everything you do. |
| **PixelHop** | [pixel.hel.ink](https://pixel.hel.ink) · `p.hel.ink/…` | [navi-crwn/PixelHop](https://github.com/navi-crwn/PixelHop) | Image hosting with albums and direct links. |
| **NoteHop** | [note.hel.ink](https://note.hel.ink) · `n.hel.ink/…` | [navi-crwn/NoteHop](https://github.com/navi-crwn/NoteHop) | Encrypted notes you share with a link. |
| **FileHop** | [file.hel.ink](https://file.hel.ink) | [navi-crwn/FileHop](https://github.com/navi-crwn/FileHop) | Convert files in your browser; nothing is uploaded. |
| **PayHop** | [pay.hel.ink](https://pay.hel.ink) | [navi-crwn/PayHop](https://github.com/navi-crwn/PayHop) | Make a payment QR and split a bill; nothing leaves your browser. |
| **Imperium** | not public-facing: optional, for admins | [navi-crwn/Imperium](https://github.com/navi-crwn/Imperium) | The HOP control panel. |
<!-- hop-family:end -->

## License

MITライセンス。[LICENSE](LICENSE)を参照。
