import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  QrCode,
  ArrowUpRight,
  AlertTriangle,
  Box,
  ShieldCheck,
  Database,
} from '../components/MomentumIcons';
import { verifyBlockchainIntegrity, traceByCode } from '../services/api';
import { resolveFoodBatchMedia, CONSUMER_LOGIN_BG } from '../utils/foodMediaResolver';

export default function BlockchainTracePage({
  batches = [],
  onSelectBatch,
  currentUser,
  selectedBatch,
  recallReason,
  setRecallReason,
  handleEmergencyRecall,
  recallResult,
}) {
  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  const [batchSearchTerm, setBatchSearchTerm] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('ALL'); // 'ALL' | 'ACTIVE' | 'RECALLED'
  const [ledgerData, setLedgerData] = useState(null);
  const [neo4jTrace, setNeo4jTrace] = useState(null);
  const [loadingTraceDetails, setLoadingTraceDetails] = useState(false);
  const [submittingRecall, setSubmittingRecall] = useState(false);

  const formatSafeDateTime = (raw) => {
    if (!raw) return '—';
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('vi-VN');
  };

  useEffect(() => {
    const code = selectedBatch?.batch_code;
    if (!code) {
      setLedgerData(null);
      setNeo4jTrace(null);
      return;
    }
    let cancelled = false;
    setLoadingTraceDetails(true);
    Promise.allSettled([verifyBlockchainIntegrity(code), traceByCode(code, { readonly: true })])
      .then(([bcRes, traceRes]) => {
        if (cancelled) return;
        if (bcRes.status === 'fulfilled') setLedgerData(bcRes.value);
        else setLedgerData(null);
        if (traceRes.status === 'fulfilled') setNeo4jTrace(traceRes.value);
        else setNeo4jTrace(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingTraceDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedBatch?.batch_code, selectedBatch?.status]);

  const hasSelectedBatch = Boolean(selectedBatch?.batch_code);
  const selectedMedia = hasSelectedBatch ? resolveFoodBatchMedia(selectedBatch) : null;
  const isAdmin = currentUser?.role === 'ADMIN';
  const canIssueRecall = ['ADMIN', 'QC_INSPECTOR'].includes(
    String(currentUser?.role || '').toUpperCase()
  );

  // Lọc danh sách lô hàng theo từ khóa và trạng thái thu hồi
  const filteredBatches = React.useMemo(() => {
    return (batches || []).filter((b) => {
      const q = batchSearchTerm.trim().toLowerCase();
      const matchSearch =
        !q ||
        (b.batch_code && b.batch_code.toLowerCase().includes(q)) ||
        (b.product_name && b.product_name.toLowerCase().includes(q)) ||
        (b.productName && b.productName.toLowerCase().includes(q)) ||
        (b.farm_name && b.farm_name.toLowerCase().includes(q)) ||
        (b.farmName && b.farmName.toLowerCase().includes(q));

      const st = String(b.status || '').toUpperCase();
      const isRecalled = st.includes('RECALL') || st === 'QC_REJECTED';
      if (statusFilter === 'RECALLED') return matchSearch && isRecalled;
      if (statusFilter === 'ACTIVE') return matchSearch && !isRecalled;
      return matchSearch;
    });
  }, [batches, batchSearchTerm, statusFilter]);

  const recalledCount = React.useMemo(() => {
    return (batches || []).filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st.includes('RECALL') || st === 'QC_REJECTED';
    }).length;
  }, [batches]);

  const activeCount = batches.length - recalledCount;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
            Minh Bạch Sổ Cái Blockchain & Lệnh Thu Hồi Khẩn Cấp
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            Tra cứu toàn diện phả hệ chuỗi cung ứng, đối soát mã băm giao dịch và kích hoạt lệnh thu hồi sản phẩm khẩn cấp
          </p>
        </div>
      </div>

      {/* KHUNG TÌM KIẾM & CHỌN LÔ HÀNG (DẠNG LƯỚI RESPONSIVE, KHÔNG SCROLL NGANG) */}
      {batches.length > 0 && (
        <div className={`${CARD} space-y-3.5`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2.5 border-b border-slate-200/90 dark:border-slate-800">
            <div>
              <span className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Chọn lô hàng để tra cứu & thực thi lệnh:
              </span>
              <div className="text-[11px] text-neutral-400 mt-0.5">
                Đang chọn: <strong className="font-mono text-[#134E4A] dark:text-[#5EEAD4]">{selectedBatch?.batch_code || 'Chưa chọn'}</strong>
                {selectedBatch?.product_name ? ` • ${selectedBatch.product_name}` : ''}
              </div>
            </div>

            {/* Ô tìm kiếm nhanh */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={batchSearchTerm}
                onChange={(e) => setBatchSearchTerm(e.target.value)}
                placeholder="Tìm mã lô, tên thực phẩm, nông trại..."
                className="w-full sm:w-64 rounded-md border border-slate-200/90 bg-slate-50 dark:border-slate-800 dark:bg-white/[0.02] px-3.5 py-1.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
              />
              {batchSearchTerm && (
                <button
                  type="button"
                  onClick={() => setBatchSearchTerm('')}
                  className="text-xs text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 cursor-pointer"
                >
                  Xóa
                </button>
              )}
            </div>
          </div>

          {/* Tab lọc trạng thái */}
          <div className="flex items-center gap-1.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className={`px-3 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                statusFilter === 'ALL'
                  ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-sm'
                  : 'bg-slate-50 dark:bg-white/[0.03] text-neutral-500 hover:text-[#1A1A1A]'
              }`}
            >
              Tất cả ({batches.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('ACTIVE')}
              className={`px-3 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                statusFilter === 'ACTIVE'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-50 dark:bg-white/[0.03] text-neutral-500 hover:text-[#1A1A1A]'
              }`}
            >
              Đang lưu hành ({activeCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('RECALLED')}
              className={`px-3 py-1.5 rounded-full text-xs transition-all cursor-pointer ${
                statusFilter === 'RECALLED'
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'bg-slate-50 dark:bg-white/[0.03] text-neutral-500 hover:text-[#1A1A1A]'
              }`}
            >
              🚨 Đã thu hồi ({recalledCount})
            </button>
          </div>

          {/* Lưới lô hàng dạng Grid co giãn (Không cuộn ngang) */}
          {filteredBatches.length === 0 ? (
            <div className="text-center py-6 text-neutral-400 text-xs">
              Không tìm thấy lô hàng nào phù hợp với bộ lọc &quot;{batchSearchTerm}&quot;.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-[300px] overflow-y-auto pr-1">
              {filteredBatches.map((b) => {
                const isSelected = selectedBatch?.batch_code === b.batch_code;
                const st = String(b.status || '').toUpperCase();
      const isRecalled = st.includes('RECALL') || st === 'QC_REJECTED';

                return (
                  <button
                    type="button"
                    key={b.batch_code}
                    onClick={() => onSelectBatch && onSelectBatch(b)}
                    className={`p-3 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.08] dark:bg-[#1B6B5C]/[0.08] shadow-sm ring-1 ring-[#134E4A]'
                        : isRecalled
                        ? 'border-red-500/30 bg-red-500/[0.03] hover:border-red-500/60'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-[#134E4A]/30 dark:border-[#2E6F40]/30 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 w-full">
                      <span className="text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] truncate">
                        {b.batch_code}
                      </span>
                      {isRecalled ? (
                        <span className="text-[9.5px] px-2 py-0.5 rounded-md bg-red-600 text-white font-extrabold shrink-0">
                          THU HỒI
                        </span>
                      ) : (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                          LƯU HÀNH
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] truncate">
                      {b.product_name || b.productName}
                    </div>
                    <div className="text-[10.5px] text-neutral-400 truncate">
                      {b.farm_name || b.farmName || 'Nông trại công nghệ cao'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Cổng tra cứu khách hàng (Có hình nền đồng bộ với Login Khách hàng) */}
        <div className="relative overflow-hidden rounded-xl border border-slate-200/90 dark:border-slate-800 shadow-[0_12px_36px_rgba(0,0,0,0.08)] p-6 sm:p-7 text-white flex flex-col justify-between min-h-[260px]">
          <div className="absolute inset-0 z-0 pointer-events-none">
            <img
              src={CONSUMER_LOGIN_BG}
              alt="SmartChain Consumer Portal Background"
              className="w-full h-full object-cover object-center filter brightness-[0.8] contrast-[1.05]"
            />
            <div className="absolute inset-0 bg-gradient-to-tr from-black/90 via-black/75 to-[#134E4A]/45" />
          </div>

          <div className="relative z-10 space-y-2">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-md">
                <QrCode size={18} />
              </span>
              <h3 className="text-base sm:text-lg font-bold text-white">
                Cổng thông tin khách hàng (Public Traceability)
              </h3>
            </div>
            <p className="text-xs text-white/85 leading-relaxed">
              Mở giao diện tra cứu dành cho người tiêu dùng quét mã QR tại siêu thị để kiểm tra chứng nhận VietGAP, biểu đồ nhiệt độ 72h và chữ ký số ECDSA.
            </p>
          </div>

          <div className="relative z-10 mt-5">
            {!hasSelectedBatch ? (
              <div className="p-5 rounded-lg bg-black/45 backdrop-blur-xl border border-white/20 text-center space-y-2">
                <div className="w-10 h-10 rounded-xl bg-[#134E4A]/25 dark:bg-[#1B6B5C]/25 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mx-auto border border-[#134E4A]/40 dark:border-[#2E6F40]/40">
                  <Box size={18} />
                </div>
                <div className="text-xs font-bold text-white">
                  Chưa chọn lô hàng
                </div>
                <p className="text-[11px] text-white/75">
                  Vui lòng chọn một lô hàng tại Trang Tổng Quan để hiển thị đường dẫn tra cứu nguồn gốc tương ứng.
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-black/45 backdrop-blur-xl border border-white/25 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3.5">
                  <div className="h-14 w-14 rounded-lg overflow-hidden border border-white/30 shrink-0 shadow-md">
                    <img
                      src={selectedMedia.thumb}
                      alt={selectedBatch.product_name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div>
                    <div className="text-[11px] text-white/75">Đường dẫn truy xuất lô hiện tại</div>
                    <div className="text-xs font-mono font-bold text-amber-300 mt-0.5">
                      /trace/{selectedBatch.batch_code}
                    </div>
                    <div className="text-xs font-bold text-white mt-0.5">
                      {selectedBatch.product_name}
                    </div>
                  </div>
                </div>
                <Link
                  to={`/trace/${encodeURIComponent(selectedBatch.batch_code)}?readonly=1`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] hover:bg-[#0F3D3A] text-white text-xs font-extrabold shadow-lg hover:scale-105 transition-all shrink-0"
                >
                  <span>Mở cổng tra cứu</span>
                  <ArrowUpRight size={14} />
                </Link>
              </div>
            )}
          </div>
        </div>

        {/* Emergency Recall (chỉ hiển thị cho Admin / Kiểm định viên) hoặc Thông tin Xác Thực Chuỗi Khối cho Nông Trại / Người Tiêu Dùng */}
        {canIssueRecall ? (
          <div className={`${CARD} space-y-4 border-red-500/20`}>
            <div className="flex items-center gap-2 text-red-500">
              <AlertTriangle size={18} />
              <h3 className="text-base font-bold">Lệnh Thu Hồi Khẩn Cấp</h3>
            </div>

            {!hasSelectedBatch ? (
              <div className="p-6 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-dashed border-neutral-300 dark:border-neutral-800 text-center space-y-2">
                <div className="text-xs font-bold text-neutral-500 dark:text-neutral-300">
                  Chưa chọn lô hàng
                </div>
                <p className="text-[11px] text-neutral-400">
                  Vui lòng chọn lô hàng cần thu hồi ở danh sách phía trên trước khi kích hoạt lệnh thu hồi.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-red-500/[0.05] border border-red-500/20">
                  <span className="text-neutral-500 dark:text-neutral-300">Lô hàng mục tiêu:</span>
                  <strong className="font-mono text-red-600 dark:text-red-400">
                    {selectedBatch.batch_code} ({selectedBatch.product_name})
                  </strong>
                </div>

                <div>
                  <label className="text-xs font-bold text-neutral-400 block mb-1.5">
                    Lý do thu hồi khẩn cấp *
                  </label>
                  <input
                    type="text"
                    value={recallReason}
                    onChange={(e) => setRecallReason(e.target.value)}
                    placeholder="Nhập lý do thu hồi khẩn cấp..."
                    className="w-full rounded-lg border border-red-500/20 bg-red-500/[0.02] p-3 text-xs focus:outline-none focus:border-red-500"
                  />
                </div>

                <button
                  type="button"
                  disabled={submittingRecall || !recallReason || !recallReason.trim()}
                  onClick={async () => {
                    if (submittingRecall) return;
                    setSubmittingRecall(true);
                    try {
                      await handleEmergencyRecall();
                    } finally {
                      setSubmittingRecall(false);
                    }
                  }}
                  className="w-full rounded-lg bg-red-500 p-3.5 text-xs font-extrabold text-white shadow-lg shadow-red-500/25 hover:bg-red-600 transition-all disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                >
                  {submittingRecall ? 'ĐANG PHÁT LỆNH...' : 'PHÁT LỆNH THU HỒI TOÀN HỆ THỐNG'}
                </button>

                {recallResult && (
                  <div className="p-4 rounded-lg bg-red-500/10 border border-red-500/30 text-xs space-y-1.5">
                    <div className="font-extrabold text-red-500 flex items-center justify-between gap-2">
                      <span>ĐÃ PHONG TỎA LÔ HÀNG ({selectedBatch.batch_code})</span>
                      <span className="font-mono text-[10.5px]">
                        {recallResult.executionTimeSeconds != null
                          ? `${recallResult.executionTimeSeconds}s`
                          : recallResult.executionTimeMs != null
                          ? `${recallResult.executionTimeMs}ms`
                          : ''}
                      </span>
                    </div>
                    <div className="text-neutral-600 dark:text-neutral-300">
                      Các điểm bán bị ảnh hưởng:{' '}
                      <strong>
                        {(
                          recallResult.affectedStores ||
                          recallResult.neo4jRecallReport?.affectedSupermarkets ||
                          []
                        ).length > 0
                          ? (
                              recallResult.affectedStores ||
                              recallResult.neo4jRecallReport?.affectedSupermarkets
                            ).join(', ')
                          : 'Chưa ghi nhận điểm bán nào trong đồ thị chuỗi cung ứng'}
                      </strong>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className={`${CARD} space-y-4 border-emerald-500/20`}>
            <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <Box size={18} />
              <h3 className="text-base font-bold">Xác Thực Sổ Cái Minh Bạch (Chỉ Đọc)</h3>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Vai trò <strong>{currentUser?.role || 'NGƯỜI DÙNG'}</strong> được quyền tra cứu toàn bộ nhật ký Blockchain,
              biểu đồ vi khí hậu chuỗi lạnh và nguồn gốc nông trại của lô hàng qua nút{' '}
              <strong className="text-[#134E4A] dark:text-[#5EEAD4]">Mở cổng tra cứu</strong> bên cạnh. Quyền phát lệnh thu hồi toàn hệ thống chỉ dành cho Quản trị viên hoặc Kiểm định viên KCS.
            </p>
            {hasSelectedBatch && (
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/90 dark:border-slate-800 text-xs space-y-1">
                <div>
                  Mã lô đang xem: <strong className="font-mono text-[#134E4A] dark:text-[#5EEAD4]">{selectedBatch.batch_code}</strong>
                </div>
                <div>
                  Trạng thái hiện tại: <strong>{selectedBatch.status || 'CREATED'}</strong>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SỔ CÁI BLOCKCHAIN ECDSA & ĐỒ THỊ PHẢ HỆ NEO4J THỰC TẾ */}
      {hasSelectedBatch && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <div className={`${CARD} space-y-4`}>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldCheck size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                <h3 className="text-sm sm:text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Sổ cái Blockchain bất biến ({ledgerData?.totalBlocks ?? ledgerData?.blocks?.length ?? 0} khối)
                </h3>
              </div>
              <span
                className={`text-[10.5px] font-bold px-2.5 py-0.5 rounded-full ${
                  loadingTraceDetails
                    ? 'bg-neutral-500/10 text-neutral-500'
                    : ledgerData?.chainValid === true
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-red-500/10 text-red-600'
                }`}
              >
                {loadingTraceDetails
                  ? 'Đang đối soát...'
                  : ledgerData?.chainValid === true
                  ? 'ECDSA Hợp Lệ 100%'
                  : 'Cần Kiểm Tra Chữ Ký'}
              </span>
            </div>

            {Array.isArray(ledgerData?.blocks) && ledgerData.blocks.length > 0 ? (
              <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                {ledgerData.blocks.map((blk, idx) => (
                  <div
                    key={blk.currentHash || blk.current_hash || idx}
                    className="p-3.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-extrabold text-[#134E4A] dark:text-[#5EEAD4]">
                        Block #{blk.blockIndex ?? blk.index ?? idx} &bull; {blk.eventType || 'EVENT'}
                      </span>
                      <span className="text-[10.5px] text-neutral-400 font-mono">
                        {formatSafeDateTime(blk.timestamp)}
                      </span>
                    </div>
                    <div className="text-[11.5px] text-neutral-600 dark:text-neutral-300">
                      Tác nhân ký số: <strong>{blk.actorName || blk.actor || 'Hệ thống'}</strong> ({blk.actorRole || 'SYSTEM'})
                    </div>
                    {blk.details && (
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{blk.details}</div>
                    )}
                    <div className="font-mono text-[10px] text-neutral-400 break-all pt-1 border-t border-slate-200/90 dark:border-white/5">
                      Hash: {blk.currentHash || blk.current_hash || '—'}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-xs text-neutral-400">
                {loadingTraceDetails ? 'Đang tải danh sách Block từ MongoDB...' : 'Chưa có Block nào cho lô hàng này.'}
              </div>
            )}
          </div>

          <div className={`${CARD} space-y-4`}>
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Database size={18} className="text-amber-500" />
                <h3 className="text-sm sm:text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Đồ thị phả hệ Neo4j (Lineage Graph)
                </h3>
              </div>
              <span className="text-[10.5px] font-mono font-bold px-2.5 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400">
                {neo4jTrace?.neo4jGraph?.mode || (neo4jTrace?.neo4jGraph ? 'LIVE' : 'ĐANG TẢI')}
              </span>
            </div>

            {neo4jTrace?.neo4jGraph?.edges?.length > 0 || neo4jTrace?.neo4jGraph?.nodes?.length > 0 ? (
              <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(neo4jTrace.neo4jGraph.nodes || []).map((nd, idx) => (
                    <div
                      key={nd.id || idx}
                      className="p-2.5 rounded-xl border border-slate-200/90 dark:border-white/10 bg-slate-50 dark:bg-white/[0.02]"
                    >
                      <span className="text-[10px] font-mono font-bold uppercase text-[#134E4A] dark:text-[#5EEAD4]">
                        {nd.type || (Array.isArray(nd.labels) ? nd.labels[0] : nd.label) || 'NODE'}
                      </span>
                      <div className="font-bold text-[#1A1A1A] dark:text-[#F5F5F5] truncate mt-0.5">
                        {nd.name || nd.label || nd.code || nd.id}
                      </div>
                    </div>
                  ))}
                </div>
                {(neo4jTrace.neo4jGraph.edges || []).length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-200/90 dark:border-white/10">
                    <div className="text-[10.5px] font-bold uppercase text-neutral-400">Quan hệ chuỗi cung ứng:</div>
                    {neo4jTrace.neo4jGraph.edges.map((ed, eIdx) => (
                      <div key={eIdx} className="font-mono text-[11px] px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-white/[0.04]">
                        {ed.from} <span className="text-[#134E4A] dark:text-[#5EEAD4] font-bold">-[{ed.type || ed.label}]-&gt;</span> {ed.to}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-8 text-xs text-neutral-400">
                {loadingTraceDetails
                  ? 'Đang truy vấn đồ thị Neo4j...'
                  : 'Chưa ghi nhận cạnh liên kết phả hệ Neo4j cho lô này.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
