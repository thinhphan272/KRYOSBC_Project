import React from 'react';

/**
 * Stripe - Nền gạch chéo sọc cảm biến chuỗi lạnh
 */
function Stripe({ solid = false, className = '' }) {
  if (solid) {
    return <div className={`h-full w-full bg-[#134E4A] dark:bg-[#1B6B5C] ${className}`} />;
  }
  return (
    <div
      className={`h-full w-full ${className}`}
      style={{
        backgroundColor: '#134E4A',
        backgroundImage:
          'repeating-linear-gradient(45deg, transparent, transparent 4px, rgba(255,255,255,0.6) 4px, rgba(255,255,255,0.6) 8px)',
      }}
    />
  );
}

export default function ColdChainGaugeCard({
  batchCount = 0,
  tempCompliancePct = null,
  gasSafetyPct = null,
  calculatedTti = null,
  currentTemp = null,
  currentGas = null,
  ttiDisplay = '—',
  isLive = false,
}) {
  // Đảm bảo khi xe chưa khởi hành (!isLive) hoặc chưa có dữ liệu đo, thanh cảm biến ở 0% thay vì giả lập 100%
  const parsedTti = calculatedTti != null ? Number(calculatedTti) : parseFloat(ttiDisplay);
  const hasTti = Number.isFinite(parsedTti);
  const resolvedTtiPct = isLive && hasTti
    ? Math.max(0, Math.min(100, Math.round(parsedTti)))
    : 0;
  const hasTemp = isLive && currentTemp != null;
  const hasGas = isLive && currentGas != null;

  const bars = [
    {
      pct: hasTemp && Number.isFinite(Number(tempCompliancePct)) ? Math.max(0, Math.min(100, Math.round(Number(tempCompliancePct)))) : 0,
      hatch: false,
      label: 'Nhiệt độ',
      val: hasTemp ? `${Number(currentTemp).toFixed(1)}°C` : isLive ? 'Chưa có mẫu đo' : 'Chờ khởi hành',
      hasData: hasTemp,
    },
    {
      pct: hasGas && Number.isFinite(Number(gasSafetyPct)) ? Math.max(0, Math.min(100, Math.round(Number(gasSafetyPct)))) : 0,
      hatch: true,
      label: 'Khí gas',
      val: hasGas ? `${Number(currentGas).toFixed(1)} ppm` : isLive ? 'Chưa có mẫu đo' : 'Chờ khởi hành',
      hasData: hasGas,
    },
    {
      pct: resolvedTtiPct,
      hatch: true,
      label: 'Độ tươi TTI',
      val: isLive && hasTti ? ttiDisplay : isLive ? 'Đang tính toán...' : 'Chờ khởi hành',
      hasData: isLive && hasTti,
    },
  ];

  return (
    <section className="rounded-xl border border-slate-200/90 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A] flex flex-col justify-between">
      {/* Header */}
      <div>
        <h3 className="text-[15px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
          Chỉ số chuỗi lạnh
        </h3>
        <p className="mt-0.5 text-[11.5px] font-medium text-neutral-400">
          {isLive
            ? `${batchCount} lô hàng • Cảm biến trực tuyến`
            : 'Chờ chuyến xe khởi hành • Cảm biến chế độ chờ'}
        </p>
      </div>

      {/* 3 Vertical Hatching Bars - Kéo dài cân đối không gian thẻ */}
      <div className="mt-4 flex flex-1 items-end justify-around gap-5 px-2 pt-2 pb-1 min-h-[220px]">
        {bars.map((b) => (
          <div key={b.label} className="group relative flex w-14 flex-col items-center">
            {/* Tooltip Hover */}
            <span className="pointer-events-none absolute -top-1 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-md bg-[#1A1A1A] px-2.5 py-1 text-[10px] font-semibold text-white opacity-0 transition-all group-hover:-top-3 group-hover:opacity-100 dark:bg-[#0F171A]">
              {b.label}: {b.val}
            </span>

            {/* Gauge Column */}
            <div className="flex h-48 sm:h-52 w-full items-end overflow-hidden rounded-lg bg-slate-50 dark:bg-white/[0.06] shadow-inner">
              <div
                className="w-full transition-all duration-700 ease-out"
                style={{ height: `${b.pct}%` }}
              >
                <Stripe solid={!b.hatch} className="rounded-t-md" />
              </div>
            </div>

            {/* Percentage & Label */}
            <span className="mt-2.5 text-[12px] font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
              {!isLive || !b.hasData ? '—' : b.label === 'Độ tươi TTI' ? ttiDisplay : `${b.pct}%`}
            </span>
            <span className="text-[10.5px] font-medium text-neutral-400 text-center truncate w-full mt-0.5">
              {b.label}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

