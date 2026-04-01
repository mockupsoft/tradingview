# Portal — Retest & raporlar

- **TradingView**: gömülü grafik (görsel bağlam).
- **Motor**: `apex_v16` (varsayılan, Pine APEX v16 portu + 4H HTF) veya `simple_ema_v1` (referans EMA).
- **Veri**: Binance spot public API — 1H (~720 mum), APEX için ek 4H; UTC.

Cursor’da kalıcı kurallar: repoda `../.cursor/rules/` (`trade-repo-overview.mdc`, `portal-engine-typescript.mdc`, `portal-next-app.mdc`, Pine için `pine-script-v6.mdc`).

## Çalıştırma

```bash
cd portal
npm install
npm run dev
```

Tarayıcı: [http://localhost:3000](http://localhost:3000)

Port **3002** ve stabil geliştirme (Turbopack yok; OneDrive altında daha az hata):

```bash
npm run dev:3002
```

Aç: [http://127.0.0.1:3002](http://127.0.0.1:3002) — `localhost` sorun çıkarırsa `127.0.0.1` kullan. Takılı kalırsa `npm run clean` (veya `portal/.next` sil) ve `npm run dev:3002` — özellikle OneDrive altında `Cannot find module './447.js'` gibi chunk hataları genelde bozuk `.next` önbelleğidir.

## Ortam

| Değişken       | Açıklama                          |
|----------------|-----------------------------------|
| `SQLITE_PATH`  | Opsiyonel; yoksa `./data/portal.db` |

## API

- `GET /api/runs` — koşu listesi
- `POST /api/runs` — body: `{ "symbol": "BTCUSDT", "engine": "apex_v16" \| "simple_ema_v1", "strictDataQuality": true, "strictDataQualityFull": false, "config": { ... } }`  
  - `strictDataQualityFull`: gap / kapsama / UTC hizası — başarısızsa koşu bloklanır.
- `GET /api/runs/:id` — detay
- `GET /api/runs/:id/analysis` — run analizi (long/short, rejim, DD, tutarlılık)
- `GET /api/runs/:id/rejections` — ret / filtre forward analizi
- `GET /api/runs/:id/parity` — son TV vs portal parity kaydı
- `POST /api/runs/:id/parity` — body: `{ "tvMetrics": { "netReturnPct", "totalTrades", "profitFactor", "maxDrawdownPct" } }`
- `POST /api/sweep` — parametre grid taraması (`grid`, `engine`, `baseConfig`, `maxCombinations`)
- `GET /api/compare?a=&b=` — aynı `data_snapshot_id` zorunlu
- `GET /api/runs/:id/insights` — kural tabanlı özet (LLM yok)

`422 data_quality` yanıtında `quality.h1` ve APEX için `quality.h4` olabilir.

### Strateji zekâ katmanı (özet)

- Koşu sayfası: tutarlılık skoru, long/short özet, rejim tablosu, ret analizi tablosu, parity rozeti (kayıt varsa).
- SQLite: `run_analysis`, `rejection_analysis`, `parity_results`, `parameter_sweeps`.

## Parity

Bkz. `/docs/parity` ve `scripts/parity-diff.mjs`.
