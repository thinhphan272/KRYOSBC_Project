import React, { useState, useEffect } from 'react';
import {
  Truck,
  Activity,
  Thermometer,
  Box,
  Unlock,
  Lock,
  Download,
  ArrowUpRight,
  Repeat,
  ChevronLeft,
  ChevronRight,
  AlertTriangle,
} from '../components/MomentumIcons';
import ColdChainGaugeCard from '../components/dashboard/ColdChainGaugeCard';
import FrostedHeroCard from '../components/dashboard/FrostedHeroCard';
import BlockchainPanel from '../components/dashboard/BlockchainPanel';
import MetricCardsGrid from '../components/dashboard/MetricCardsGrid';
import {
  DualAxisTelemetryChart,
  SupplyChainGraphView,
} from '../components/ColdChainWidgets';

export default function OverviewPage({
  batches = [],
  selectedBatch,
  onSelectBatch,
  searchQuery = '',
  selectedProfile,
  latestTelemetry,
  telemetryList = [],
  relayState,
  handleToggleRelay,
  handleOtaSync,
  setActiveTab,
  blockchainVerification,
  isDark,
  tempCompliancePct,
  gasSafetyPct,
  calculatedTti,
  currentTemp,
  currentGas,
  minAllowedTemp,
  maxAllowedTemp,
  maxAllowedGas,
  ttiDisplay,
  ttiDelta,
  tempStatusText,
  gasStatusText,
  isHistorical = false,
  tempSpikeCount = 0,
  currentUser = null,
  downloadCassandraCsv,
}) {
  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  const [currentPage, setCurrentPage] = useState(1);
  const [deliveredPage, setDeliveredPage] = useState(1);
  const ITEMS_PER_PAGE = 15;

  const DELIVERED_STATUSES = [
    'ARRIVED_AT_STORE',
    'DELIVERED',
    'QC_ACCEPTED',
    'ON_SHELF',
    'SOLD',
  ];

  // Lọc danh sách lô hàng theo từ khóa tìm kiếm trên thanh Header
  const filteredBatches = React.useMemo(() => {
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return batches;
    return batches.filter((b) => {
      const batchTransport = b.transportJourney || b.transport_journey || {};
      const plate = (
        batchTransport.vehicle_plate ||
        b.transport_vehicle_plate ||
        b.vehicle_plate ||
        b.vehiclePlate ||
        ''
      ).toLowerCase();
      const driver = (
        batchTransport.driver_name ||
        b.transport_driver_name ||
        b.driver_name ||
        ''
      ).toLowerCase();
      return (
        (b.batch_code && b.batch_code.toLowerCase().includes(q)) ||
        (b.product_name && b.product_name.toLowerCase().includes(q)) ||
        (b.farm_name && b.farm_name.toLowerCase().includes(q)) ||
        (b.category && b.category.toLowerCase().includes(q)) ||
        plate.includes(q) ||
        driver.includes(q)
      );
    });
  }, [batches, searchQuery]);

  // Tách riêng 3 nhóm: (1) Lô hàng có lệnh thu hồi khẩn cấp / KCS từ chối, (2) Lô hàng đang điều phối/vận chuyển, và (3) Lô hàng đã bàn giao
  const recalledBatches = React.useMemo(
    () =>
      filteredBatches.filter((b) => {
        const st = (b.status || '').toUpperCase();
        return st.includes('RECALL') || st === 'QC_REJECTED';
      }),
    [filteredBatches]
  );

  const activeManagementBatches = React.useMemo(
    () =>
      filteredBatches.filter((b) => {
        const st = (b.status || '').toUpperCase();
        return (
          !st.includes('RECALL') &&
          st !== 'QC_REJECTED' &&
          !DELIVERED_STATUSES.includes(st)
        );
      }),
    [filteredBatches]
  );

  const deliveredBatches = React.useMemo(
    () =>
      filteredBatches.filter((b) => {
        const st = (b.status || '').toUpperCase();
        return (
          !st.includes('RECALL') &&
          st !== 'QC_REJECTED' &&
          DELIVERED_STATUSES.includes(st)
        );
      }),
    [filteredBatches]
  );

  // Đặt lại trang về 1 khi từ khóa tìm kiếm thay đổi
  useEffect(() => {
    setCurrentPage(1);
    setDeliveredPage(1);
  }, [searchQuery, batches.length]);

  const totalPages = Math.max(1, Math.ceil(activeManagementBatches.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedBatches = activeManagementBatches.slice(
    (safePage - 1) * ITEMS_PER_PAGE,
    safePage * ITEMS_PER_PAGE
  );

  const totalDeliveredPages = Math.max(1, Math.ceil(deliveredBatches.length / ITEMS_PER_PAGE));
  const safeDeliveredPage = Math.min(deliveredPage, totalDeliveredPages);
  const paginatedDeliveredBatches = deliveredBatches.slice(
    (safeDeliveredPage - 1) * ITEMS_PER_PAGE,
    safeDeliveredPage * ITEMS_PER_PAGE
  );

  const renderBatchCard = (b, isDeliveredCard = false) => {
    const cardStatusUpper = String(b.status || '').toUpperCase();
    const isRecalled = cardStatusUpper.includes('RECALL') || cardStatusUpper === 'QC_REJECTED';
    const batchTransport = b.transportJourney || b.transport_journey || {};
    const rawPlate =
      batchTransport.vehicle_plate ||
      b.transport_vehicle_plate ||
      b.vehicle_plate ||
      b.vehiclePlate ||
      '';
    const hasPlate =
      rawPlate && rawPlate.trim() !== '' && !rawPlate.toUpperCase().includes('CHƯA');
    const rawDriver =
      batchTransport.driver_name || b.transport_driver_name || b.driver_name || '';
    const batchWeight =
      b.total_weight_kg && Number(b.total_weight_kg) > 0
        ? Number(b.total_weight_kg)
        : (b.weight_kg && Number(b.weight_kg) > 0 ? Number(b.weight_kg) : 0);
    const packageCount = Number(b.package_count || 0);

    return (
      <div
        key={b.batch_code}
        onClick={() => onSelectBatch && onSelectBatch(b)}
        className={`group relative p-5 rounded-lg border transition-all cursor-pointer flex flex-col justify-between ${
          isRecalled
            ? 'border-red-500/30 bg-red-500/[0.02] dark:bg-[#0F171A] hover:border-red-500 hover:shadow-lg hover:-translate-y-0.5'
            : isDeliveredCard
            ? 'border-emerald-500/20 bg-emerald-500/[0.02] dark:bg-[#0F171A] hover:border-emerald-500 hover:shadow-lg hover:-translate-y-0.5'
            : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:border-[#134E4A] dark:border-[#2E6F40] dark:hover:border-[#134E4A] dark:border-[#2E6F40] hover:shadow-lg hover:-translate-y-0.5'
        }`}
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span
              className={`font-mono text-xs font-bold px-2.5 py-0.5 rounded-md ${
                isRecalled
                  ? 'text-red-600 bg-red-500/10'
                  : isDeliveredCard
                  ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10'
                  : 'text-[#134E4A] dark:text-[#5EEAD4] bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15'
              }`}
            >
              {b.batch_code}
            </span>
            <span
              className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full ${
                isRecalled
                  ? 'bg-red-600 text-white font-bold'
                  : b.status === 'IN_TRANSIT'
                  ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4]'
                  : isDeliveredCard
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                  : b.status === 'ASSIGNED_PENDING'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                  : hasPlate
                  ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                  : 'bg-neutral-100 dark:bg-white/5 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              {isRecalled
                ? '🚨 Thu hồi khẩn cấp'
                : b.status === 'IN_TRANSIT'
                ? '⚡ Đang vận chuyển'
                : isDeliveredCard
                ? '✓ Đã bàn giao'
                : b.status === 'ASSIGNED_PENDING'
                ? '⏳ Chờ tài xế nhận'
                : hasPlate
                ? '○ Chờ bốc hàng'
                : '○ Chờ phân xe'}
            </span>
          </div>
          <h4 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] group-hover:text-[#134E4A] dark:text-[#5EEAD4] transition-colors line-clamp-1">
            {b.product_name || b.batch_code}
          </h4>
          <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 line-clamp-1">
            Xuất xứ: {b.farm_name || 'Chưa cập nhật'}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-bold text-neutral-500 dark:text-neutral-400">
              Xe: {hasPlate ? rawPlate : 'Chưa phân công'}
            </span>
            <span className="font-bold text-neutral-600 dark:text-neutral-300">
              Khối lượng: {batchWeight > 0 ? `${batchWeight.toFixed(0)} kg` : '—'}{packageCount > 0 ? ` (${packageCount} thùng)` : ''}
            </span>
          </div>
          {rawDriver && !rawDriver.toUpperCase().includes('CHƯA') && (
            <div className="text-[11px] text-neutral-400 mt-1 truncate">
              Tài xế: {rawDriver}
            </div>
          )}
        </div>

        <div
          className={`mt-4 pt-3 border-t border-slate-200/90 dark:border-slate-800 flex items-center justify-between text-xs font-bold ${
            isRecalled
              ? 'text-red-600 dark:text-red-400'
              : isDeliveredCard
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-[#134E4A] dark:text-[#5EEAD4]'
          }`}
        >
          <span>
            {isRecalled
              ? 'Xem hồ sơ thu hồi khẩn cấp'
              : isDeliveredCard
              ? 'Xem hồ sơ lô đã bàn giao'
              : 'Xem thông tin & giám sát lô'}
          </span>
          <ArrowUpRight
            size={14}
            className="group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
          />
        </div>
      </div>
    );
  };

  // Khi chưa chọn lô hàng: Hiển thị 2 phần riêng biệt: (1) Các lô đang điều phối/vận chuyển và (2) Các lô đã bàn giao
  if (!selectedBatch) {
    return (
      <div className="space-y-6">
        {/* PHẦN 1: THÔNG TIN CÁC LÔ HÀNG ĐANG QUẢN LÝ, CHỜ NHẬN & ĐANG VẬN CHUYỂN */}
        <div className="rounded-xl border border-slate-200/90 bg-white p-6 sm:p-8 dark:border-slate-800 dark:bg-[#0F171A] shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200/90 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white flex items-center justify-center shadow-md shadow-slate-900/10">
                <Box size={22} />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5] tracking-tight">
                  Thông tin các lô hàng
                </h2>
                {searchQuery && (
                  <p className="text-xs text-[#134E4A] dark:text-[#5EEAD4] font-semibold mt-0.5">
                    Đang lọc theo từ khóa: "{searchQuery}"
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="px-3.5 py-1.5 rounded-md bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] text-xs font-bold">
                Trang {safePage} / {totalPages}
              </span>
            </div>
          </div>

          {paginatedBatches.length === 0 ? (
            <div className="py-10 text-center text-sm font-semibold text-neutral-400">
              {searchQuery
                ? `Không có lô hàng đang điều phối/vận chuyển nào khớp với từ khóa "${searchQuery}".`
                : 'Hiện không có lô hàng nào đang chờ xử lý hoặc đang vận chuyển.'}
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-left">
              {paginatedBatches.map((b) => renderBatchCard(b, false))}
            </div>
          )}

          {/* Phân trang lô hàng đang quản lý (Tối đa 15 lô / 1 trang) */}
          {totalPages > 1 && (
            <div className="mt-8 pt-5 border-t border-slate-200/90 dark:border-slate-800 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
              >
                <ChevronLeft size={14} /> Trang trước
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setCurrentPage(pageNum)}
                  className={`w-9 h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    pageNum === safePage
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-md shadow-slate-900/10'
                      : 'border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-neutral-600 dark:text-neutral-300 hover:border-[#134E4A] dark:border-[#2E6F40]'
                  }`}
                >
                  {pageNum}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
              >
                Trang tiếp theo <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>

        {/* PHẦN 2: KHU VỰC RIÊNG CHO CÁC LÔ HÀNG ĐÃ BÀN GIAO */}
        <div className="rounded-xl border border-emerald-500/20 bg-white p-6 sm:p-8 dark:border-emerald-500/20 dark:bg-[#0F171A] shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-emerald-500/10">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-600/20">
                <Truck size={22} />
              </div>
              <div>
                <h3 className="text-lg sm:text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5] tracking-tight">
                  Các lô hàng đã bàn giao
                </h3>
                <p className="text-xs text-neutral-400 mt-0.5">
                  Lô hàng đã hoàn tất vận chuyển và bàn giao cho siêu thị (tách riêng để dễ quản lý)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="px-3.5 py-1.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
                {deliveredBatches.length} lô đã bàn giao
              </span>
            </div>
          </div>

          {paginatedDeliveredBatches.length === 0 ? (
            <div className="py-8 text-center text-sm font-semibold text-neutral-400">
              Chưa có lô hàng đã bàn giao nào khớp với bộ lọc hiện tại.
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-left">
              {paginatedDeliveredBatches.map((b) => renderBatchCard(b, true))}
            </div>
          )}

          {totalDeliveredPages > 1 && (
            <div className="mt-6 pt-4 border-t border-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-neutral-400">
                Trang {safeDeliveredPage} / {totalDeliveredPages} ({deliveredBatches.length} lô)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDeliveredPage((p) => Math.max(1, p - 1))}
                  disabled={safeDeliveredPage <= 1}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/20 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-emerald-500 disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  <ChevronLeft size={14} /> Trang trước
                </button>
                {Array.from({ length: totalDeliveredPages }, (_, idx) => idx + 1)
                  .filter((p) => p === 1 || p === totalDeliveredPages || Math.abs(p - safeDeliveredPage) <= 1)
                  .map((p, i, arr) => (
                    <React.Fragment key={p}>
                      {i > 0 && p - arr[i - 1] > 1 && <span className="px-1 text-neutral-400 text-xs">...</span>}
                      <button
                        type="button"
                        onClick={() => setDeliveredPage(p)}
                        className={`w-8 h-8 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          p === safeDeliveredPage
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'border border-emerald-500/20 bg-white dark:bg-[#0F171A] text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-emerald-500'
                        }`}
                      >
                        {p}
                      </button>
                    </React.Fragment>
                  ))}
                <button
                  type="button"
                  onClick={() => setDeliveredPage((p) => Math.min(totalDeliveredPages, p + 1))}
                  disabled={safeDeliveredPage >= totalDeliveredPages}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-500/20 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-emerald-500 disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  Trang tiếp theo <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* PHẦN 3: KHU VỰC RIÊNG CHO CÁC LÔ HÀNG CÓ LỆNH THU HỒI KHẨN CẤP */}
        {recalledBatches.length > 0 && (
          <div className="rounded-xl border border-red-500/30 bg-white p-6 sm:p-8 dark:border-red-500/30 dark:bg-[#0F171A] shadow-[0_8px_30px_rgba(239,68,68,0.06)]">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-red-500/20">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-lg bg-red-600 text-white flex items-center justify-center shadow-md shadow-red-600/30">
                  <AlertTriangle size={22} />
                </div>
                <div>
                  <h3 className="text-lg sm:text-xl font-bold text-red-600 dark:text-red-400 tracking-tight">
                    Lô hàng có lệnh thu hồi khẩn cấp ({recalledBatches.length} lô)
                  </h3>
                  <p className="text-xs text-neutral-400 mt-0.5">
                    Đã niêm phong dừng lưu thông, mã QR bị hủy hiệu lực (SEAL_VOID) &amp; cấm thanh toán tại quầy thu ngân
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="px-3.5 py-1.5 rounded-md bg-red-600 text-white text-xs font-bold shadow-sm">
                  🚨 DỪNG LƯU HÀNH
                </span>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-left">
              {recalledBatches.map((b) => renderBatchCard(b, false))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Xác định trạng thái lô hàng: Thu hồi khẩn cấp, Đang di chuyển hoặc Đã bàn giao
  const batchStatusUpper = (selectedBatch?.status || '').toUpperCase();
  const isRecalled = batchStatusUpper.includes('RECALL') || batchStatusUpper === 'QC_REJECTED';
  const isRelayAllowed = batchStatusUpper === 'IN_TRANSIT' && !isRecalled;
  const isMovingOrDone = [
    'IN_TRANSIT',
    'ARRIVED_AT_STORE',
    'DELIVERED',
    'QC_ACCEPTED',
    'ON_SHELF',
    'SOLD',
    'RECALLED',
    'QC_REJECTED',
    'RECALL_PENDING_PRODUCER',
  ].includes(batchStatusUpper);

  // Trích xuất lý do thu hồi từ bên kiểm duyệt QC / Blockchain
  const recallBlock = (blockchainVerification?.blocks || []).find((b) =>
    String(b.eventType || b.event_type || b.action || '').toUpperCase().includes('RECALL') ||
    String(b.eventType || b.event_type || b.action || '').toUpperCase().includes('REJECT')
  );
  const recallReason =
    selectedBatch?.recall_reason ||
    selectedBatch?.recallReason ||
    selectedBatch?.qc_inspection?.reason ||
    selectedBatch?.qc_inspection?.inspectorNotes ||
    selectedBatch?.qcInspection?.reason ||
    selectedBatch?.qcInspection?.inspectorNotes ||
    selectedBatch?.dynamic_attributes?.recall_reason ||
    recallBlock?.payload?.reason ||
    recallBlock?.details ||
    'Chưa ghi nhận lý do chi tiết từ bộ phận kiểm định.';

  const recallInspector =
    selectedBatch?.qc_inspection?.inspector ||
    selectedBatch?.qcInspection?.inspector ||
    recallBlock?.actorName ||
    recallBlock?.actor ||
    'Chưa ghi nhận người lập biên bản';

  const selectedTransport =
    selectedBatch?.transportJourney || selectedBatch?.transport_journey || {};
  const selectedPlateRaw =
    selectedTransport.vehicle_plate ||
    selectedBatch?.transport_vehicle_plate ||
    selectedBatch?.vehicle_plate ||
    '';
  const hasSelectedPlate = Boolean(
    selectedPlateRaw &&
      selectedPlateRaw.trim() !== '' &&
      !selectedPlateRaw.toUpperCase().includes('CHƯA')
  );
  const selectedDriverRaw =
    selectedTransport.driver_name ||
    selectedBatch?.transport_driver_name ||
    selectedBatch?.driver_name ||
    '';
  const selectedWeightKg = Number(
    selectedBatch?.total_weight_kg && Number(selectedBatch.total_weight_kg) > 0
      ? selectedBatch.total_weight_kg
      : selectedBatch?.weight_kg && Number(selectedBatch.weight_kg) > 0
      ? selectedBatch.weight_kg
      : 0
  ) || 0;
  const selectedPackageCount = Number(selectedBatch?.package_count || 0);
  const selectedWeightPerPackage = selectedBatch?.weight_per_package_kg
    ? String(selectedBatch.weight_per_package_kg)
    : selectedPackageCount > 0
      ? (selectedWeightKg / selectedPackageCount).toFixed(1)
      : '—';
  const selectedPackageUnit = selectedBatch?.package_unit || 'Chưa khai báo quy cách';

  // Lốc lạnh phụ (Relay): Chỉ hoạt động khi xe đang chạy trên đường và thiết bị gửi tín hiệu kích hoạt
  const effectiveRelay = isMovingOrDone && !isRecalled ? Boolean(relayState) : false;

  return (
    <div className="space-y-6 relative pb-10">
      {/* Nút Đổi Lô Hàng Nổi (Floating Action Button) - Cuộn xuống dưới bất kỳ vị trí nào cũng bấm đổi lô được */}
      {onSelectBatch && (
        <div className="fixed bottom-6 right-6 z-40">
          <button
            type="button"
            onClick={() => {
              onSelectBatch(null);
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-gradient-to-r from-[#134E4A] to-[#0F3D3A] hover:brightness-110 text-white text-xs sm:text-sm font-bold shadow-[0_10px_30px_rgba(19, 78, 74,0.5)] hover:scale-105 active:scale-95 transition-all cursor-pointer border-2 border-white/40 group"
            title="Bấm để quay về danh sách chọn lô hàng khác"
          >
            <Repeat size={16} className="group-hover:rotate-180 transition-transform duration-300" />
            <span>Đổi Lô Hàng</span>
          </button>
        </div>
      )}

      {/* Tiêu đề & Thông tin xe vận chuyển & Nút chọn lô khác */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1A1A1A] dark:text-[#F5F5F5]">
            Hành trình chuỗi cung ứng
          </h2>
          <p className="text-xs text-neutral-400 mt-0.5">
            Đang xem thông tin lô:{' '}
            <strong className="text-[#134E4A] dark:text-[#5EEAD4] font-mono">{selectedBatch?.batch_code}</strong> &bull;{' '}
            {selectedBatch?.product_name}
          </p>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto">
          {onSelectBatch && (
            <button
              type="button"
              onClick={() => onSelectBatch(null)}
              className="px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:border-[#134E4A] dark:border-[#2E6F40] text-xs font-bold text-neutral-600 dark:text-neutral-300 hover:text-[#134E4A] dark:text-[#5EEAD4] transition-all bg-white dark:bg-[#0F171A] shadow-sm cursor-pointer inline-flex items-center gap-2 group"
            >
              <Repeat size={14} className="group-hover:rotate-180 transition-transform duration-300 text-[#134E4A] dark:text-[#5EEAD4]" />
              <span>Đổi Lô Hàng</span>
            </button>
          )}

          {/* Biển số xe vận chuyển dạng BIỂN VÀNG VIỆT NAM THƯƠNG MẠI */}
          {hasSelectedPlate ? (
            <div className="inline-flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 border-2 border-slate-400 dark:border-slate-600 rounded-lg px-5 py-1.5 shadow-md shrink-0">
              <div className="text-[9.5px] font-bold tracking-widest text-neutral-900 uppercase flex items-center gap-1.5 leading-none">
                <span>VIỆT NAM</span>
                <span className="w-1.5 h-1.5 rounded-full bg-red-600 inline-block"></span>
              </div>
              <div className="font-mono text-xl sm:text-2xl font-bold tracking-widest text-slate-900 dark:text-white leading-none mt-1">
                {selectedPlateRaw}
              </div>
            </div>
          ) : (
            <div className="inline-flex flex-col items-center justify-center bg-neutral-100 dark:bg-neutral-800 border-2 border-neutral-300 dark:border-neutral-700 rounded-lg px-4 py-2 shadow-sm shrink-0">
              <span className="text-[9px] font-bold tracking-widest text-neutral-400 uppercase">PHƯƠNG TIỆN</span>
              <span className="font-mono text-sm font-bold text-neutral-500 dark:text-neutral-400 mt-0.5">Chưa phân công</span>
            </div>
          )}
        </div>
      </div>

      {/* Thẻ tóm tắt thông tin lô hàng */}
      <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10.5px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4]">
                Thông tin định danh lô hàng
              </span>
              <span className="font-mono text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                {selectedBatch?.batch_code}
              </span>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  isRecalled
                    ? 'bg-red-600 text-white shadow-sm font-bold'
                    : batchStatusUpper === 'IN_TRANSIT'
                    ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4]'
                    : batchStatusUpper === 'ON_SHELF'
                    ? 'bg-emerald-600 text-white font-bold'
                    : isMovingOrDone
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : batchStatusUpper === 'ASSIGNED_PENDING'
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                    : hasSelectedPlate
                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                    : 'bg-neutral-200/70 dark:bg-white/10 text-neutral-600 dark:text-neutral-300'
                }`}
              >
                {isRecalled
                  ? '🚨 ĐÃ BAN HÀNH LỆNH THU HỒI KHẨN CẤP'
                  : batchStatusUpper === 'IN_TRANSIT'
                  ? '⚡ Đang vận chuyển trên tuyến'
                  : batchStatusUpper === 'ON_SHELF'
                  ? 'Đang bày bán quầy kệ siêu thị'
                  : isMovingOrDone
                  ? '✓ Đã bàn giao kho siêu thị'
                  : batchStatusUpper === 'ASSIGNED_PENDING'
                  ? '⏳ Chờ tài xế xác nhận nhận chuyến'
                  : hasSelectedPlate
                  ? '○ Đã phân xe • Chờ bốc hàng'
                  : '○ Chờ phân xe'}
              </span>
            </div>
            <h3 className="text-lg sm:text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-1.5">
              {selectedBatch?.product_name}
            </h3>
          </div>

          {isRecalled ? (
            <div className="px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-2">
              <AlertTriangle size={16} className="text-red-500 shrink-0" />
              <span>
                LỆNH THU HỒI KHẨN CẤP ĐANG CÓ HIỆU LỰC — Toàn bộ tem niêm phong và mã QR tiêu dùng của lô hàng này đã bị hủy hiệu lực (SEAL_VOID). Cấm xuất bến, cấm lưu thông trên đường, cấm bày bán và cấm thanh toán tại quầy thu ngân.
              </span>
            </div>
          ) : !isMovingOrDone ? (
            <div className="px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs font-semibold text-amber-700 dark:text-amber-300">
              Chuyến xe chưa khởi hành — Chỉ hiển thị thông tin lô hàng & khối lượng. Dữ liệu nhiệt độ, khí sinh học sẽ tự động hiển thị thời gian thực khi xe rời bến.
            </div>
          ) : null}
        </div>

        {/* THÔNG TIN LÝ DO THU HỒI CHI TIẾT TỪ BÊN KIỂM DUYỆT QC */}
        {isRecalled && (
          <div className="mt-4 p-4 rounded-lg bg-red-500/[0.04] dark:bg-red-950/20 border-2 border-red-500/30 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-red-500/20">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-ping" />
                <h4 className="text-xs sm:text-sm font-bold text-red-600 dark:text-red-400 uppercase tracking-wide">
                  Hồ Sơ Lý Do Phát Lệnh Thu Hồi Từ Cổng Kiểm Duyệt QC
                </h4>
              </div>
              <span className="text-[11px] font-bold text-neutral-500 dark:text-neutral-400">
                Người lập biên bản: <strong className="text-[#1A1A1A] dark:text-[#F5F5F5]">{recallInspector}</strong>
              </span>
            </div>
            
            <div className="mt-3">
              <div className="text-[11px] font-bold text-neutral-400 uppercase tracking-wider mb-1">
                Lý do & Nội dung từ chối nghiệm thu:
              </div>
              <div className="p-3 rounded-xl bg-white dark:bg-[#0F171A] border border-red-500/20 text-xs sm:text-[13px] font-semibold text-red-700 dark:text-red-300 leading-relaxed shadow-sm">
                "{recallReason}"
              </div>
            </div>

            <div className="mt-3 pt-2.5 border-t border-red-500/15 flex flex-wrap items-center justify-between gap-3 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-red-600 text-white font-mono font-bold text-[10px]">
                  SEAL_VOID
                </span>
                <span className="text-neutral-600 dark:text-neutral-300 font-medium">
                  Hủy tem QR toàn bộ 100% sản phẩm thuộc lô
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-neutral-900 text-amber-300 font-mono font-bold text-[10px]">
                  REDIS BLACKLIST
                </span>
                <span className="text-neutral-600 dark:text-neutral-300 font-medium">
                  Khóa quẹt POS thu ngân & Phát lệnh hồi hương về Nông trại
                </span>
              </div>
            </div>
          </div>
        )}

        <div className="mt-4 pt-3.5 border-t border-slate-200/90 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <span className="text-neutral-400 block">Tải trọng & Số lượng</span>
            <strong className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5] block">
              {selectedWeightKg > 0 ? `${selectedWeightKg.toFixed(0)} kg` : '—'}
            </strong>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 font-medium">
              {selectedPackageCount > 0
                ? `${selectedPackageCount} thùng (${selectedWeightPerPackage} kg/thùng)`
                : 'Chưa khai báo số thùng'}
            </span>
          </div>
          <div>
            <span className="text-neutral-400 block">Quy cách & Xuất xứ</span>
            <strong className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5] line-clamp-1 block">
              {selectedPackageUnit}
            </strong>
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-1">
              {selectedBatch?.farm_name || 'Chưa cập nhật'}
            </span>
          </div>
          <div>
            <span className="text-neutral-400 block">Dải nhiệt bảo quản chuẩn</span>
            <strong className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
              {minAllowedTemp != null && maxAllowedTemp != null
                ? `${minAllowedTemp}°C – ${maxAllowedTemp}°C`
                : 'Đang đồng bộ...'}
            </strong>
          </div>
          <div>
            <span className="text-neutral-400 block">Tài xế & Phương tiện</span>
            <strong className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5] line-clamp-1">
              {hasSelectedPlate
                ? `${selectedPlateRaw}${selectedDriverRaw ? ` • ${selectedDriverRaw}` : ''}`
                : 'Chưa phân công'}
            </strong>
          </div>
        </div>
      </div>

      {/* Row 1: Updates + Frosted Hero + Live Actuation */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Card Chỉ Số Chuỗi Lạnh */}
        <ColdChainGaugeCard
          batchCount={batches.length}
          tempCompliancePct={tempCompliancePct}
          gasSafetyPct={gasSafetyPct}
          calculatedTti={isMovingOrDone ? calculatedTti : null}
          currentTemp={isMovingOrDone ? currentTemp : null}
          currentGas={isMovingOrDone ? currentGas : null}
          ttiDisplay={isMovingOrDone ? ttiDisplay : '—'}
          isLive={isMovingOrDone}
        />

        {/* Frosted Glass Hero Card */}
        <FrostedHeroCard
          selectedBatch={selectedBatch}
          selectedProfile={selectedProfile}
          setActiveTab={setActiveTab}
          handleOtaSync={handleOtaSync}
          currentUser={currentUser}
        />

        {/* Node IoT Phần Cứng Xe Lạnh */}
        <section className={`${CARD} flex flex-col justify-between`}>
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
                  <Truck size={17} />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                    Giám sát vi khí hậu thùng xe
                  </h3>
                  <p className="text-[11px] font-mono font-medium text-neutral-400">
                    {selectedTransport.iot_device_id || latestTelemetry?.device_id || 'Chưa gắn thiết bị IoT'} &bull; {hasSelectedPlate ? selectedPlateRaw : 'Chưa phân công'}
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                  isRecalled
                    ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                    : isMovingOrDone
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isRecalled ? 'bg-red-500' : isMovingOrDone ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {isRecalled ? 'Niêm Phong Thu Hồi' : isMovingOrDone ? 'Trực Tuyến' : 'Chờ khởi hành'}
              </span>
            </div>

            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <div className="p-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-neutral-400 uppercase">
                    DHT22 Thùng Xe
                  </span>
                  <Thermometer size={14} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                </div>
                <div className="mt-2 text-lg font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  {isMovingOrDone && currentTemp != null ? `${Number(currentTemp).toFixed(1)}°C` : '—'}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-neutral-400 uppercase">
                    Khí Gas MQ
                  </span>
                  <Activity size={14} className="text-[#F59E0B]" />
                </div>
                <div className="mt-2 text-lg font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  {isMovingOrDone && currentGas != null ? `${Number(currentGas).toFixed(1)} ppm` : '—'}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-neutral-400 uppercase">
                    Tải Trọng Xe
                  </span>
                  <Box size={14} className="text-cyan-500" />
                </div>
                <div className="mt-2 text-lg font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  {selectedWeightKg > 0 ? `${Number(selectedWeightKg).toFixed(0)} kg` : '—'}
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-neutral-400 uppercase">
                    Khóa Cửa Thùng
                  </span>
                  {isMovingOrDone && (selectedTransport.door_open || latestTelemetry?.door_open) ? (
                    <Unlock size={14} className="text-red-500" />
                  ) : (
                    <Lock size={14} className="text-emerald-500" />
                  )}
                </div>
                <div
                  className={`mt-2 text-lg font-bold ${
                    isRecalled
                      ? 'text-red-600 dark:text-red-400'
                      : !isMovingOrDone
                      ? 'text-neutral-400'
                      : (selectedTransport.door_open || latestTelemetry?.door_open)
                      ? 'text-red-500'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {isRecalled
                    ? 'Đã Niêm Phong'
                    : !isMovingOrDone
                    ? 'Chờ khởi hành'
                    : (selectedTransport.door_open || latestTelemetry?.door_open)
                    ? 'Cửa Mở'
                    : 'Đã Khóa'}
                </div>
              </div>
            </div>
          </div>

          {/* Relay toggle button */}
          <div className="mt-4 pt-3.5 border-t border-slate-200/90 dark:border-slate-800 flex items-center justify-between">
            <div>
              <div className="text-[13px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Hệ thống lốc lạnh phụ (Relay)
              </div>
              <div className="mt-1">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    isRecalled
                      ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                      : effectiveRelay
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-neutral-500/10 text-neutral-400'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isRecalled
                        ? 'bg-red-500'
                        : effectiveRelay
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-neutral-400'
                    }`}
                  />
                  {isRecalled ? 'Ngắt toàn bộ' : effectiveRelay ? 'Hoạt động' : isMovingOrDone ? 'Đang nghỉ' : 'Chờ khởi hành'}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleRelay}
              disabled={!isRelayAllowed}
              className={`px-5 py-2.5 rounded-full text-xs font-bold transition-all ${
                !isRelayAllowed
                  ? 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 cursor-not-allowed'
                  : effectiveRelay
                  ? 'bg-red-500 text-white shadow-sm cursor-pointer'
                  : 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-[0_8px_18px_rgba(19, 78, 74,0.30)] hover:brightness-105 cursor-pointer'
              }`}
            >
              {isRecalled
                ? 'Đã thu hồi / Dừng'
                : !isMovingOrDone
                ? 'Chờ xuất bến'
                : !isRelayAllowed
                ? 'Xe đã cập bến'
                : effectiveRelay
                ? 'Dừng kích hoạt'
                : 'Kích hoạt'}
            </button>
          </div>
        </section>
      </div>

      {/* DEDICATED BLOCKCHAIN HIGHLIGHT PANEL */}
      <BlockchainPanel
        selectedBatch={selectedBatch}
        blockchainVerification={blockchainVerification}
        setActiveTab={setActiveTab}
      />

      {/* Row 2: 4 Thẻ Phân Tích Polyglot */}
      <MetricCardsGrid
        tempCompliancePct={tempCompliancePct}
        gasSafetyPct={gasSafetyPct}
        calculatedTti={isMovingOrDone ? calculatedTti : null}
        currentTemp={isMovingOrDone ? currentTemp : null}
        currentGas={isMovingOrDone ? currentGas : null}
        minAllowedTemp={minAllowedTemp}
        maxAllowedTemp={maxAllowedTemp}
        maxAllowedGas={maxAllowedGas}
        ttiDisplay={isMovingOrDone ? ttiDisplay : '—'}
        ttiDelta={isMovingOrDone ? ttiDelta : 'Chờ chuyến xe khởi hành'}
        tempStatusText={tempStatusText}
        gasStatusText={gasStatusText}
        selectedProfile={selectedProfile}
        selectedBatch={selectedBatch}
        latestTelemetry={latestTelemetry}
        isLive={isMovingOrDone}
        isHistorical={isHistorical}
        tempSpikeCount={tempSpikeCount}
      />

      {/* Row 3: Biểu Đồ Vi Khí Hậu & Hành Trình Chuỗi Cung Ứng */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className={`${CARD} flex flex-col justify-between`}>
          <div className="flex items-center justify-between pb-3 border-b border-slate-200/90 dark:border-slate-800">
            <div>
              <h3 className="text-[15px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                {batchStatusUpper === 'IN_TRANSIT'
                  ? 'Biểu đồ kép vi khí hậu thời gian thực'
                  : 'Biểu đồ giám sát vi khí hậu suốt hành trình'}
              </h3>
              <p className="mt-0.5 text-[11.5px] font-medium text-neutral-400">
                {batchStatusUpper === 'IN_TRANSIT'
                  ? 'Giám sát trực tiếp thời gian thực nhiệt độ và nồng độ khí xe lạnh'
                  : isMovingOrDone
                  ? 'Hồ sơ lịch sử cảm biến ghi nhận trong suốt quá trình vận chuyển'
                  : 'Lô hàng chưa xuất bến • Chế độ Chờ (Standby)'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-neutral-400">
                {isMovingOrDone ? `${telemetryList.length} mẫu` : 'Standby'}
              </span>
              {isMovingOrDone && typeof downloadCassandraCsv === 'function' && currentUser?.role === 'ADMIN' && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const blob = await downloadCassandraCsv();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `telemetry_${selectedBatch?.batch_code || 'cassandra'}.csv`;
                      document.body.appendChild(a);
                      a.click();
                      a.remove();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                    } catch (e) {
                      console.warn('CSV export error:', e);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-slate-200/90 dark:border-slate-800 text-[11px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:text-[#134E4A] dark:text-[#5EEAD4] cursor-pointer"
                >
                  <Download size={12} /> Xuất CSV
                </button>
              )}
            </div>
          </div>

          {/* Biểu đồ cao 400px hoặc Khung trạng thái Chờ nếu xe chưa khởi hành */}
          <div className="flex-1 min-h-[380px] w-full flex items-center justify-center">
            {isMovingOrDone ? (
              <DualAxisTelemetryChart
                telemetryList={telemetryList}
                profile={selectedProfile}
                isDark={isDark}
              />
            ) : (
              <div className="flex-1 min-h-[380px] w-full flex flex-col items-center justify-center p-8 text-center bg-neutral-50/50 dark:bg-white/[0.01] rounded-lg border border-dashed border-neutral-300 dark:border-neutral-800">
                <div className="w-12 h-12 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mb-3">
                  <Activity size={24} />
                </div>
                <div className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Chưa có dữ liệu vi khí hậu thời gian thực
                </div>
                <p className="text-xs text-neutral-400 max-w-sm mt-1 leading-relaxed">
                  Lô hàng{' '}
                  <span className="font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                    {selectedBatch?.batch_code}
                  </span>{' '}
                  đang ở trạng thái chờ tài xế tiếp nhận & xuất bến. Dữ liệu nhiệt độ DHT22 và nồng độ khí MQ-4 sẽ tự động xuất hiện khi chuyến xe bắt đầu lăn bánh.
                </p>
                <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-neutral-200/60 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                  Trạng thái: Lưu kho &bull; Standby
                </div>
              </div>
            )}
          </div>
        </div>

        <div className={CARD}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-[15px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
              Hành trình chuỗi cung ứng
            </h3>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                blockchainVerification?.chainValid === true
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                  : blockchainVerification
                  ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10'
                  : 'text-neutral-500 bg-neutral-500/10'
              }`}
            >
              {blockchainVerification?.chainValid === true
                ? 'Đã Xác Thực'
                : blockchainVerification
                ? 'Cần Kiểm Tra'
                : 'Đang Đối Soát'}
            </span>
          </div>
          <SupplyChainGraphView
            batch={selectedBatch}
            latestTelemetry={latestTelemetry}
            currentTemp={currentTemp}
            currentGas={currentGas}
          />
        </div>
      </div>

      {/* Nút Quay Lại Nằm Dưới Đáy Trang - Thuận tiện bấm khi cuộn hết trang */}
      {onSelectBatch && (
        <div className="pt-6 pb-2 border-t border-slate-200/90 dark:border-slate-800 flex justify-center">
          <button
            type="button"
            onClick={() => {
              onSelectBatch(null);
              document.querySelector('main')?.scrollTo({ top: 0, behavior: 'smooth' });
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-lg border border-neutral-300 dark:border-neutral-700 hover:border-[#134E4A] dark:border-[#2E6F40] text-xs font-bold text-neutral-600 dark:text-neutral-300 hover:text-[#134E4A] dark:text-[#5EEAD4] transition-all bg-white dark:bg-[#0F171A] shadow-sm hover:shadow cursor-pointer"
          >
            <ChevronLeft size={16} /> Quay lại danh sách tất cả các lô hàng
          </button>
        </div>
      )}
    </div>
  );
}
