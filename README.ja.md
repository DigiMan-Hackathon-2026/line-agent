# 찍으면 안심（撮って安心）· LINE Agent

[한국어](README.md) | **日本語**

LINE にクリニックの広告や薬の箱の写真を送ると、韓国の健康保険審査評価院（HIRA）と食品医薬品安全処（MFDS）の公式情報、そして現地でそのまま見せられる韓国語の質問が返ってきます。LINE 公式アカウントの名前は「ドレドレ」です。

## ドキュメント

ドキュメントは韓国語で書かれています。

- [찍으면 안심 실행·검증 안내](docs/ANSIM_RUNBOOK.md)：起動方法と確認手順
- [KAT 음성 중계와 로컬 통화 리허설](docs/LINE_AGENT_RUNBOOK.md)：KAT の音声中継とローカルでの通話リハーサル
- [관리자 대시보드 · AI 전화 번호부](docs/ADMIN_DASHBOARD.md)：管理画面（AI 電話の番号簿・通話記録・停止スイッチ・サービス状態・LINE 送信数）
- [분산 운영 구조](docs/DISTRIBUTED_RUNTIME.md)：Webhook・キュー・ワーカー・通話サービスに分けた本番構成
- [통화 연결 검증 스파이크](spikes/call/README.md)：通話接続の検証

公開している LINE Webhook は「찍으면 안심」を動かします。`/dev/line-agent` と `/dev/line-agent/console` はローカルでのリハーサル用で、そこではレストラン予約のシナリオをテストデータとして使います。

## アーキテクチャ

AWS ソウルリージョンで、Webhook（web）、写真の処理（worker）、電話と管理画面（call）の 3 つの ECS サービスに分かれて動いています。web が LINE のイベントを SQS FIFO キューに入れ、2 つのアベイラビリティゾーンの worker が取り出して処理します。RDS は Multi-AZ です。

![ドレドレの AWS 構成図：CloudFront、内部 ALB、2a・2c に分かれた web・worker・call サービス、SQS キュー、Multi-AZ の RDS](docs/images/doredore-aws-architecture.png)

写真 1 枚が返信になるまでの流れです。

![写真処理の流れ：LINE → CloudFront → ALB → web → SQS FIFO → worker → clinic・drug・マッチングモデル → 返信](docs/images/doredore-ops-1-photo-flow.png)

図の中の文字は韓国語です。病院への通訳電話の流れと、運営者のアクセス経路の図は「분산 운영 구조」のドキュメントにあります。

## 以前のプロジェクトの記録

このリポジトリには、以前の「여기서울（ココソウル）」Web・PWA 開発の設計書、調査、DB マイグレーションの履歴が参考用に残っています。一覧は[韓国語の README](README.md) にあります。
