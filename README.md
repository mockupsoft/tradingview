# TradingView strateji + portal backtest

[![Repo](https://img.shields.io/badge/GitHub-mockupsoft%2Ftradingview-blue)](https://github.com/mockupsoft/tradingview)

Bu depo, **TradingView Pine** kaynak stratejileri ile **Next.js** tabanlı bir **backtest / kalibrasyon / release gate** portalını bir arada tutar.

## Ne işe yarar?

| Bölüm | İçerik |
|--------|--------|
| **`*.pine`** | TradingView strateji kaynağı (ör. `APEX_Regime_Strategy_v16.pine`). |
| **`portal/`** | Next.js 15 uygulaması: koşu, SQLite geçmişi, A/B karşılaştırma, güvenilirlik telemetry, kalibrasyon kararları (`compareCalibrationBatches` → `decideCalibrationWinner` → `buildCalibrationReleaseGate`). |

**Not:** Pine ile portal motoru arasında **birebir parity hedeflenmez**; farklar bilinçli tolere edilir.

## Hızlı başlangıç

```bash
cd portal
npm install
npm run dev
```

Ayrıntılı çalıştırma, API ve ortam: [`portal/README.md`](portal/README.md).

## Mimari özeti

- **Veri:** Binance spot klines (1H; APEX için 4H).
- **Motor:** `apex_v16` (varsayılan) veya `simple_ema_v1`.
- **Kalibrasyon:** Recompute batch karşılaştırması, eşik profilleri (`default` / `conservative` / `aggressive`), üretim kapsamı uncertainty raporlaması.

Cursor kuralları: `.cursor/rules/` (`trade-repo-overview.mdc`, vb.).

## GitHub’a gönderme

Depo boşsa (ilk push):

```bash
git init
git add .
git commit -m "Initial commit: Pine strategies + portal"
git branch -M main
git remote add origin https://github.com/mockupsoft/tradingview.git
git push -u origin main
```

`node_modules` ve `.next` kök `.gitignore` ile dışlanır; yalnızca kaynak ve yapılandırma versiyonlanır.

## Lisans

Proje özel kullanım içindir; lisans dosyası yoksa depo sahibi ile iletişime geçin.
