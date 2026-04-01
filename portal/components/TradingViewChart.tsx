"use client";

import { useEffect, useRef } from "react";

const WIDGET =
  "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";

export function TradingViewChart({
  symbol,
  interval = "60",
  height = 560,
}: {
  symbol: string;
  interval?: string;
  /** Piksel; iframe bu yüksekliği doldurur (`autosize` tek başına güvenilir değil). */
  height?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = "";
    let chartWidth = Math.floor(el.getBoundingClientRect().width);
    if (chartWidth < 200) {
      chartWidth = Math.max(320, Math.min(1400, window.innerWidth - 64));
    }
    chartWidth = Math.max(320, chartWidth);
    const container = document.createElement("div");
    container.className = "tradingview-widget-container";
    container.style.height = "100%";
    container.style.width = "100%";
    const inner = document.createElement("div");
    inner.className = "tradingview-widget-container__widget";
    inner.style.height = "100%";
    inner.style.width = "100%";
    container.appendChild(inner);
    const script = document.createElement("script");
    script.type = "text/javascript";
    script.src = WIDGET;
    script.async = true;
    script.text = JSON.stringify({
      autosize: false,
      width: chartWidth,
      height,
      symbol,
      interval,
      timezone: "Etc/UTC",
      theme: "dark",
      style: "1",
      locale: "tr",
      backgroundColor: "rgba(15, 15, 20, 1)",
      gridColor: "rgba(42, 46, 57, 1)",
      allow_symbol_change: true,
      calendar: false,
      details: false,
      hide_side_toolbar: false,
      hide_top_toolbar: false,
      hotlist: false,
      withdateranges: true,
      watchlist: [],
      compareSymbols: [],
      studies: [],
    });
    container.appendChild(script);
    el.appendChild(container);
    return () => {
      el.innerHTML = "";
    };
  }, [symbol, interval, height]);

  return (
    <div
      ref={ref}
      className="tv-chart-root w-full overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950"
      style={{ height, width: "100%" }}
    />
  );
}
