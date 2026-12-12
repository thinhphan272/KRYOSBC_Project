import React, { useState, useEffect, useMemo, useRef } from 'react';
import { ShoppingCart, Layers, CheckCircle, Box, AlertTriangle, ShieldCheck, Camera, X } from '../components/MomentumIcons';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { fetchPosReceipts } from '../services/api';

export default function ShelfFefoPosPage({
  batches = [],
  selectedBatch,
  onSelectBatch,
  currentUser,
  scannerActive,
  setScannerActive,
  posSerialInput,
  setPosSerialInput,
  handlePosCheckout,
  posCheckoutResult,
  handleStockShelf,
  fefoQueues = [],
}) {
  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  const isCashier = currentUser?.role === 'CASHIER';
  const isShelfStaff = currentUser?.role === 'SHELF_OPERATOR';
  const isAdmin = currentUser?.role === 'ADMIN';

  // Quản lý kệ: Tab phân tách rõ ràng giữa "Chờ xếp kệ", "Đang trên kệ" và "Đã bán hết"
  const [shelfTab, setShelfTab] = useState('waiting'); // 'waiting' (QC_ACCEPTED) | 'active' (ON_SHELF) | 'sold' (SOLD)
  const [shelfNameInput, setShelfNameInput] = useState('');
  const [stockingShelf, setStockingShelf] = useState(false);
  const [posSubmitting, setPosSubmitting] = useState(false);
  const scannerRef = useRef(null);
  const scannerTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (scannerTimerRef.current) {
        clearTimeout(scannerTimerRef.current);
        scannerTimerRef.current = null;
      }
      if (scannerRef.current) {
        try {
          scannerRef.current.clear();
        } catch (e) {}
        scannerRef.current = null;
      }
    };
  }, []);

  const extractQrCode = (rawInput) => {
    let targetCode = String(rawInput || '').trim();
    if (!targetCode) return '';
    if (targetCode.includes('/trace/')) {
      targetCode = targetCode.split('/trace/').pop().split('?')[0].split('#')[0];
    } else if (targetCode.includes('=')) {
      targetCode = targetCode.split('=').pop();
    }
    try {
      targetCode = decodeURIComponent(targetCode);
    } catch (e) {}
    return targetCode.trim();
  };

  // Lịch sử hóa đơn thanh toán POS được nạp từ MySQL (order_items)
  const [recentReceipts, setRecentReceipts] = useState([]);

  const loadPosReceiptsFromDb = () => {
    fetchPosReceipts()
      .then((rows) => {
        if (Array.isArray(rows)) {
          setRecentReceipts(
            rows.map((r) => {
              const rawPrice = r.priceVnd ?? r.finalPrice ?? r.price;
              const soldDate = r.soldAt ? new Date(r.soldAt) : null;
              return {
                id: String(r.id || r.serialCode || ''),
                serialCode: r.serialCode || '—',
                productName: r.productName || 'Sản phẩm siêu thị',
                batchCode: r.batchCode || '—',
                price:
                  rawPrice != null && Number.isFinite(Number(rawPrice))
                    ? `${Number(rawPrice).toLocaleString('vi-VN')} đ`
                    : '—',
                time:
                  soldDate && !Number.isNaN(soldDate.getTime())
                    ? soldDate.toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })
                    : '—',
              };
            })
          );
        }
      })
      .catch((err) => console.warn('Không tải được lịch sử POS từ MySQL:', err.message));
  };

  useEffect(() => {
    if (isCashier || isAdmin) {
      loadPosReceiptsFromDb();
    }
  }, [isCashier, isAdmin]);

  // Tự động đồng bộ biên lai từ CSDL khi có kết quả thanh toán thành công
  useEffect(() => {
    if ((isCashier || isAdmin) && posCheckoutResult && posCheckoutResult.status === 200) {
      loadPosReceiptsFromDb();
    }
  }, [posCheckoutResult, isCashier, isAdmin]);

  // Chuẩn hóa hàng đợi FEFO từ Redis ZSET (Backend trả về Object { "fefo:shelf:...": [...] } hoặc Array)
  const normalizedFefoList = useMemo(() => {
    if (Array.isArray(fefoQueues)) {
      return fefoQueues;
    }
    if (fefoQueues && typeof fefoQueues === 'object') {
      const flat = [];
      Object.entries(fefoQueues).forEach(([zsetKey, entries]) => {
        const categoryCode = zsetKey.replace(/^fefo:shelf:/i, '');
        if (Array.isArray(entries)) {
          entries.forEach((entry) => {
            const batchObj = batches.find((b) => b.batch_code === (entry.batchCode || entry.item_code));
            if (batchObj && String(batchObj.status || '').toUpperCase() !== 'ON_SHELF') {
              return;
            }
            flat.push({
              ...entry,
              item_code: entry.batchCode || entry.item_code || entry.serialCode,
              category: categoryCode,
              shelf_name:
                batchObj?.shelf_allocation?.shelf_name ||
                batchObj?.shelfAllocation?.shelf_name ||
                `Kệ ${categoryCode}`,
              product_name: batchObj?.product_name || batchObj?.productName || '',
              remaining_hours: entry.remainingHours ?? entry.score ?? 0,
              suggested_discount: entry.suggestedDiscountPercent ?? 0,
              fefo_priority: entry.fefoPriority || 'NORMAL',
            });
          });
        }
      });
      return flat.sort((a, b) => Number(a.remaining_hours) - Number(b.remaining_hours));
    }
    return [];
  }, [fefoQueues, batches]);

  // Phân loại danh sách lô hàng cho nhân viên Quản lý kệ
  const waitingBatches = useMemo(() => {
    return batches.filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st === 'QC_ACCEPTED';
    });
  }, [batches]);

  const activeBatches = useMemo(() => {
    return batches.filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st === 'ON_SHELF';
    });
  }, [batches]);

  const soldBatches = useMemo(() => {
    return batches.filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st === 'SOLD';
    });
  }, [batches]);

  const recalledBatches = useMemo(() => {
    return batches.filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st.includes('RECALL') || st === 'QC_REJECTED';
    });
  }, [batches]);

  const shelfDisplayedBatches =
    shelfTab === 'waiting'
      ? waitingBatches
      : shelfTab === 'active'
      ? activeBatches
      : shelfTab === 'recalled'
      ? recalledBatches
      : soldBatches;

  // Tự động chọn lô đầu tiên của tab khi chuyển tab; xóa chọn khi tab rỗng
  useEffect(() => {
    if (shelfDisplayedBatches.length > 0) {
      const exists = selectedBatch && shelfDisplayedBatches.some((b) => b.batch_code === selectedBatch.batch_code);
      if (!exists && onSelectBatch) {
        onSelectBatch(shelfDisplayedBatches[0]);
      }
    } else if (selectedBatch && onSelectBatch) {
      onSelectBatch(null);
    }
  }, [shelfTab, shelfDisplayedBatches, selectedBatch, onSelectBatch]);

  // Tìm kiếm thông tin mặt hàng theo mã serial khi quét hoặc nhập tay (Dành cho Thu Ngân POS)
  const cleanSerial = (posSerialInput || '').trim();
  const extractedSerial = useMemo(() => extractQrCode(cleanSerial), [cleanSerial]);
  const matchedItem = useMemo(() => {
    if (!extractedSerial) return null;

    const targetCode = extractedSerial;

    // 1. Tìm trong tất cả các lô hàng và danh sách tem con
    for (const b of batches) {
      const items = b.item_qr_serials || b.itemQrSerials || b.items || [];
      const item = items.find(
        (it) =>
          String(it.serial_code || it.serialCode || '').toUpperCase() === targetCode.toUpperCase()
      );
      if (item) {
        const itemStUpper = String(item.status || '').toUpperCase();
        const batchStUpper = String(b.status || '').toUpperCase();
        const isRecalled =
          batchStUpper.includes('RECALL') ||
          batchStUpper === 'QC_REJECTED' ||
          itemStUpper.includes('RECALL') ||
          itemStUpper.includes('BLACKLIST');
        const isSold =
          !isRecalled &&
          (itemStUpper.includes('SOLD') || itemStUpper.includes('VOID'));
        const fefoEntry = normalizedFefoList.find(
          (f) => String(f.batchCode || f.item_code || '').toUpperCase() === String(b.batch_code || '').toUpperCase()
        );
        const batchTtiRaw =
          b.qc_inspection?.ttiFreshnessScore ??
          b.qcInspection?.ttiFreshnessScore ??
          b.qc_inspection?.ttiScore ??
          b.qcInspection?.ttiScore ??
          fefoEntry?.ttiScore ??
          null;
        const isLowTti = batchTtiRaw != null && Number.isFinite(Number(batchTtiRaw)) && Number(batchTtiRaw) < 50;
        const isNotOnShelf = batchStUpper !== 'ON_SHELF';
        const rawWeight = item.weight_kg ?? item.weightKg ?? b.unit_weight_kg ?? b.unitWeightKg ?? 0;
        const basePriceNum = Number(item.price ?? item.unit_price ?? b.unit_price ?? b.unitPrice ?? 0);
        const discountPct = Number(
          fefoEntry?.suggested_discount ??
            fefoEntry?.suggestedDiscountPercent ??
            b.qc_inspection?.suggestedDiscountPercent ??
            0
        );
        const finalPriceNum =
          basePriceNum > 0 && discountPct > 0 && discountPct < 100
            ? Math.round(basePriceNum * (1 - discountPct / 100))
            : basePriceNum;
        const formattedPrice = basePriceNum <= 0
          ? 'Chưa niêm yết'
          : isLowTti
          ? 'Cấm bán (TTI < 50%)'
          : discountPct > 0 && discountPct < 100
            ? `${finalPriceNum.toLocaleString('vi-VN')} đ (Giảm ${discountPct}% FEFO)`
            : `${finalPriceNum.toLocaleString('vi-VN')} đ`;

        return {
          serialCode: item.serial_code || item.serialCode || targetCode,
          productName: b.product_name || b.productName,
          category: b.category,
          farmName: b.farm_name || b.farmName,
          batchCode: b.batch_code,
          batchStatus: batchStUpper,
          weightKg: typeof rawWeight === 'number' ? `${rawWeight}` : `${rawWeight}`,
          unit: item.package_unit || b.package_unit || 'Khay bán lẻ',
          price: formattedPrice,
          isSold,
          isRecalled,
          isLowTti,
          isNotOnShelf,
          ttiScore: batchTtiRaw != null && Number.isFinite(Number(batchTtiRaw)) ? Number(batchTtiRaw) : null,
          itemStatus: item.status || (isRecalled ? 'RECALLED_BLACKLIST' : isSold ? 'SOLD_SEAL_VOID' : 'ACTIVE_UNSOLD'),
          batch: b,
        };
      }
    }

    // 2. Nếu mã quét trùng với mã lô hàng (Batch Code) — chỉ tra cứu thông tin, KHÔNG cho thanh toán bán lẻ tại POS
    const matchBatch = batches.find(
      (b) => String(b.batch_code || '').toUpperCase() === targetCode.toUpperCase()
    );
    if (matchBatch) {
      const batchStUpper = String(matchBatch.status || '').toUpperCase();
      const isRecalled = batchStUpper.includes('RECALL') || batchStUpper === 'QC_REJECTED';
      const firstUnsold = (matchBatch.item_qr_serials || matchBatch.itemQrSerials || []).find((it) => {
        const ist = String(it.status || '').toUpperCase();
        return !ist.includes('SOLD') && !ist.includes('VOID') && !ist.includes('RECALL');
      });
      return {
        serialCode: matchBatch.batch_code,
        productName: matchBatch.product_name || matchBatch.productName,
        category: matchBatch.category,
        farmName: matchBatch.farm_name || matchBatch.farmName,
        batchCode: matchBatch.batch_code,
        weightKg: String(matchBatch.total_weight_kg || matchBatch.weight_kg || 0),
        unit: 'Mã Lô Tổng (Không bán lẻ)',
        price: matchBatch.unit_price > 0 ? `${Number(matchBatch.unit_price).toLocaleString('vi-VN')} đ/gói` : 'Chưa niêm yết',
        suggestedItemSerial: firstUnsold ? (firstUnsold.serial_code || firstUnsold.serialCode) : null,
        isSold: batchStUpper === 'SOLD',
        isRecalled: isRecalled,
        itemStatus: matchBatch.status,
        batch: matchBatch,
        isBatchLevel: true,
      };
    }

    return null;
  }, [cleanSerial, batches, normalizedFefoList]);

  // Quản lý vòng đời máy quét Camera
  const toggleCameraScanner = () => {
    if (scannerActive) {
      if (scannerTimerRef.current) {
        clearTimeout(scannerTimerRef.current);
        scannerTimerRef.current = null;
      }
      if (scannerRef.current) {
        try {
          scannerRef.current.clear();
        } catch (e) {}
        scannerRef.current = null;
      }
      setScannerActive(false);
    } else {
      setScannerActive(true);
      scannerTimerRef.current = setTimeout(() => {
        scannerTimerRef.current = null;
        try {
          const el = document.getElementById('qr-reader-container');
          if (!el) return;
          const scanner = new Html5QrcodeScanner('qr-reader-container', {
            fps: 10,
            qrbox: { width: 250, height: 250 },
            rememberLastUsedCamera: true,
          });
          scannerRef.current = scanner;
          scanner.render(
            (decodedText) => {
              const code = extractQrCode(decodedText);
              setPosSerialInput(code);
              try { scanner.clear(); } catch (e) {}
              scannerRef.current = null;
              setScannerActive(false);
            },
            () => {}
          );
        } catch (err) {
          console.error('Không thể khởi tạo camera scanner:', err);
        }
      }, 300);
    }
  };

  const submitPosCheckout = async (code) => {
    const cleanCode = extractQrCode(code);
    if (!cleanCode || posSubmitting) return;
    setPosSubmitting(true);
    try {
      await handlePosCheckout(cleanCode);
    } finally {
      setPosSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* TIÊU ĐỀ TRANG */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
            {isCashier
              ? 'Quầy Thu Ngân Bán Lẻ POS & Hủy Tem QR Niêm Phong'
              : isShelfStaff
              ? 'Quản Lý Quầy Kệ Thông Minh & Hàng Đợi FEFO'
              : 'Quản Lý Quầy Kệ FEFO & Quầy Thu Ngân POS'}
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            {isCashier ? (
              <span>
                Nhân sự: <span className="font-bold text-[#134E4A] dark:text-[#5EEAD4]">{currentUser?.fullName || currentUser?.username || 'Thu Ngân POS'}</span> (Thu Ngân POS) &bull; Quét mã QR sản phẩm bằng camera hoặc máy đọc mã vạch để tra cứu và thanh toán nhanh
              </span>
            ) : (
              <span>
                Nhân sự: <span className="font-bold text-[#134E4A] dark:text-[#5EEAD4]">{currentUser?.fullName || currentUser?.username || 'Quản Lý Kệ'}</span> (Quản Lý Kệ) &bull; Điều phối hàng hóa theo nguyên tắc FEFO (Hết hạn trước - Bán trước) & Tối ưu quầy kệ siêu thị
              </span>
            )}
          </p>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* KHỐI 1: QUẢN LÝ QUẦY KỆ (DÀNH CHO SHELF_OPERATOR HOẶC ADMIN)              */}
      {/* ========================================================================= */}
      {!isCashier && (
        <div className="space-y-4">
          {/* BANNER LUỒNG NGHIỆP VỤ */}
          <div className="p-4 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-[#134E4A]/20 dark:border-[#2E6F40]/20 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#134E4A] dark:bg-[#1B6B5C] text-white font-bold">
                i
              </span>
              <span className="text-[#1A1A1A] dark:text-[#F5F5F5]">
                <strong>Luồng nghiệp vụ Quản lý kệ:</strong> Tiếp nhận các lô hàng đã được KCS nghiệm thu đạt chuẩn chất lượng (QC_ACCEPTED) &rarr; Xếp lên quầy kệ siêu thị theo thứ tự ưu tiên hạn dùng FEFO &rarr; Trạng thái lô chuyển thành Đang bày bán (ON_SHELF).
              </span>
            </div>
          </div>

          {/* KHUNG CHỌN LÔ HÀNG XẾP KỆ (RESPONSIVE GRID - 2 TAB TÁCH BIỆT RÕ RÀNG) */}
          <div className={`${CARD} space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShelfTab('waiting')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    shelfTab === 'waiting'
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-white/[0.05] text-neutral-500 hover:text-[#1A1A1A] dark:hover:text-white'
                  }`}
                >
                  Lô hàng chờ xếp lên kệ ({waitingBatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShelfTab('active')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    shelfTab === 'active'
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-white/[0.05] text-neutral-500 hover:text-[#1A1A1A] dark:hover:text-white'
                  }`}
                >
                  Lô hàng đang bày bán trên kệ ({activeBatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShelfTab('sold')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    shelfTab === 'sold'
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-sm'
                      : 'bg-slate-50 dark:bg-white/[0.05] text-neutral-500 hover:text-[#1A1A1A] dark:hover:text-white'
                  }`}
                >
                  Lô hàng đã bán hết ({soldBatches.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShelfTab('recalled')}
                  className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    shelfTab === 'recalled'
                      ? 'bg-red-600 text-white shadow-sm'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20'
                  }`}
                >
                  Thu hồi ({recalledBatches.length})
                </button>
              </div>

              <div className="text-xs">
                <span className="text-neutral-400">Đang chọn: </span>
                <span className="font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                  {selectedBatch?.batch_code || 'Chưa chọn'}
                </span>
              </div>
            </div>

            {/* LƯỚI CARD LÔ HÀNG CO GIÃN THEO MÀN HÌNH */}
            {shelfDisplayedBatches.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
                {shelfDisplayedBatches.map((b) => {
                  const isSelected = selectedBatch?.batch_code === b.batch_code;
                  const st = String(b.status || 'CREATED').toUpperCase();
                  const isRecalled = st.includes('RECALL') || st === 'QC_REJECTED';
                  const isWaiting = st === 'QC_ACCEPTED';
                  const isSold = st === 'SOLD';
                  const items = b.item_qr_serials || b.itemQrSerials || [];
                  const unsold = items.filter(
                    (it) => !String(it.status || '').toUpperCase().includes('SOLD') && !String(it.status || '').toUpperCase().includes('VOID')
                  ).length;
                  const total = items.length || b.unit_count || 1;

                  return (
                    <button
                      type="button"
                      key={b.batch_code}
                      onClick={() => onSelectBatch && onSelectBatch(b)}
                      className={`p-4 rounded-lg border text-left transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.08] dark:bg-[#1B6B5C]/[0.08] shadow-[0_4px_16px_rgba(19, 78, 74,0.12)] ring-1 ring-[#134E4A]'
                          : 'border-slate-200/90 dark:border-slate-800 hover:border-[#134E4A]/40 dark:border-[#2E6F40]/40 bg-slate-50 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <span className="text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] truncate">
                          {b.batch_code}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold shrink-0 ${
                            isRecalled
                              ? 'bg-red-500/15 text-red-600 dark:text-red-400 font-bold'
                              : isSold
                              ? 'bg-neutral-500/15 text-neutral-600 dark:text-neutral-400 font-bold'
                              : isWaiting
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                              : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {isRecalled ? 'Đã thu hồi' : isSold ? 'Đã bán hết' : isWaiting ? 'Chờ xếp vào kệ' : 'Đang trên kệ'}
                        </span>
                      </div>

                      <div>
                        <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] line-clamp-1">
                          {b.product_name || b.productName}
                        </div>
                        <div className="text-[11px] text-neutral-400 line-clamp-1 mt-0.5">
                          Nguồn: {b.farm_name || b.farmName || 'Cơ sở sản xuất'}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-200/90 dark:border-slate-800 space-y-1 text-[10.5px]">
                        <div className="flex items-center justify-between">
                          <span className="text-neutral-400">Quy mô lô:</span>
                          <span className="font-bold text-neutral-700 dark:text-neutral-200">
                            {Number(b.package_count || 0)} thùng ({Number(b.unit_count || 0).toLocaleString('vi-VN')} SP)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-neutral-400">Tem QR định danh POS:</span>
                          <span className="font-bold font-mono text-[#134E4A] dark:text-[#5EEAD4]">
                            {isSold ? '0' : unsold} / {items.length} tem còn hiệu lực
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-8 text-neutral-400 text-xs">
                {shelfTab === 'waiting'
                  ? 'Hiện không có lô hàng nào chờ xếp kệ. Khi KCS kiểm định và ký duyệt nghiệm thu đạt chuẩn, lô hàng sẽ tự động xuất hiện tại đây.'
                  : 'Chưa có lô hàng nào đang trên quầy kệ.'}
              </div>
            )}
          </div>

          {/* HÀNG ĐỢI KỆ KÉP FEFO & NÚT XẾP KỆ */}
          <div className={`${CARD} space-y-4`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] flex items-center gap-2">
                  <Layers size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                  Hàng đợi kệ kép FEFO (First-Expired, First-Out)
                </h3>
                <p className="text-[11px] text-neutral-400 mt-0.5">
                  Tự động sắp xếp vị trí trưng bày ưu tiên cho các sản phẩm có thời hạn sử dụng ngắn hơn ra phía trước
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <input
                  type="text"
                  value={shelfNameInput}
                  onChange={(e) => setShelfNameInput(e.target.value)}
                  placeholder={`Mã kệ (VD: KE-${selectedBatch?.category || 'A1'})`}
                  className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.03] px-3.5 py-2 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] w-44"
                />
                <button
                  type="button"
                  disabled={
                    stockingShelf ||
                    !selectedBatch ||
                    !['QC_ACCEPTED', 'ON_SHELF'].includes(
                      String(selectedBatch.status || '').toUpperCase()
                    )
                  }
                  onClick={async () => {
                    if (stockingShelf) return;
                    setStockingShelf(true);
                    try {
                      await handleStockShelf(shelfNameInput);
                    } finally {
                      setStockingShelf(false);
                    }
                  }}
                  className="px-5 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold shadow-md hover:brightness-105 transition-all disabled:opacity-40 cursor-pointer flex items-center gap-1.5"
                >
                  <span>{stockingShelf ? 'Đang xếp lên kệ...' : `+ Xếp lô ${selectedBatch?.batch_code || '---'} vào quầy kệ`}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              {normalizedFefoList.length > 0 ? (
                normalizedFefoList.map((item, idx) => (
                  <div
                    key={(item.item_code || item.batchCode || '') + idx}
                    className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02]"
                  >
                    <div>
                      <div className="text-xs font-bold font-mono text-[#1A1A1A] dark:text-[#F5F5F5]">
                        #{idx + 1} &bull; {item.item_code || item.batchCode || item.serialCode}
                        {item.product_name ? ` — ${item.product_name}` : ''}
                      </div>
                      <div className="text-[10.5px] text-neutral-400 mt-0.5">
                        Vị trí kệ: <span className="font-semibold text-[#1A1A1A] dark:text-neutral-200">{item.shelf_name || item.category || 'Kệ siêu thị'}</span>
                        {item.suggested_discount > 0 && (
                          <span className="ml-2 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-600 font-bold">
                            Gợi ý giảm giá {item.suggested_discount}%
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-extrabold text-[#134E4A] dark:text-[#5EEAD4]">
                        Còn {Number(item.remaining_hours ?? item.remainingHours ?? item.score ?? 0).toFixed(1)} giờ HSD
                      </div>
                      <div className="text-[10px] text-emerald-600 font-semibold mt-0.5">
                        {item.fefo_priority === 'CRITICAL_MARKDOWN' || item.fefo_priority === 'HIGH_PRIORITY_CLEARANCE'
                          ? 'Ưu tiên cao (Cần đẩy bán gấp)'
                          : item.fefo_priority === 'HIGH_PRIORITY'
                          ? 'Xếp phía trước (Bán trước)'
                          : 'Bày bán tiêu chuẩn FEFO'}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-center py-8 text-xs text-neutral-400">
                  Chưa có sản phẩm trong hàng đợi FEFO. Chọn một lô hàng ở danh sách trên rồi bấm nút <strong className="text-[#134E4A] dark:text-[#5EEAD4]">"+ Xếp lô vào quầy kệ"</strong> để đưa sản phẩm vào hàng đợi tối ưu hạn dùng.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* KHỐI 2: QUẦY THU NGÂN POS (DÀNH CHO CASHIER HOẶC ADMIN)                  */}
      {/* ========================================================================= */}
      {!isShelfStaff && (
        <div className={`${CARD} space-y-5`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/90 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] flex items-center gap-2">
                <ShoppingCart size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                Quầy Thu Ngân POS Bán Hàng & Hủy Tem QR Niêm Phong
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                Quét mã QR trên tem bao bì hoặc nhập mã để kiểm tra thông tin món hàng và hoàn tất thanh toán
              </p>
            </div>

            <button
              type="button"
              onClick={toggleCameraScanner}
              className="px-4 py-2 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold shadow-md hover:brightness-105 transition-all cursor-pointer flex items-center gap-2 self-start sm:self-auto"
            >
              <Camera size={15} />
              <span>{scannerActive ? 'Đóng Camera' : 'Bật Camera Quét Mã'}</span>
            </button>
          </div>

          {/* VÙNG CAMERA QUÉT MÃ QR TRỰC TIẾP */}
          {scannerActive && (
            <div className="p-4 rounded-xl bg-neutral-900 border border-[#134E4A]/30 dark:border-[#2E6F40]/30 text-white space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold flex items-center gap-2 text-[#134E4A] dark:text-[#5EEAD4]">
                  <Camera size={16} />
                  <span>Đang mở Camera - Hướng ống kính vào mã QR trên bao bì sản phẩm</span>
                </div>
                <button
                  type="button"
                  onClick={toggleCameraScanner}
                  className="p-1 rounded-lg hover:bg-white/10 text-neutral-400 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <div id="qr-reader-container" className="rounded-lg overflow-hidden max-w-md mx-auto" />
              <div className="text-[11px] text-center text-neutral-400">
                Hệ thống sẽ tự động nhận diện mã tem, điền vào ô tìm kiếm và tra cứu chi tiết sản phẩm ngay lập tức.
              </div>
            </div>
          )}

          {/* THANH NHẬP MÃ SẢN PHẨM HOẶC TEM QR */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-neutral-500 uppercase tracking-wider block">
              Mã Tem Sản Phẩm Hoặc Mã Lô Hàng *
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={posSerialInput}
                  onChange={(e) => setPosSerialInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (
                        extractedSerial &&
                        !posSubmitting &&
                        !matchedItem?.isRecalled &&
                        !matchedItem?.isSold &&
                        !matchedItem?.isBatchLevel &&
                        !matchedItem?.isLowTti &&
                        !matchedItem?.isNotOnShelf
                      ) {
                        submitPosCheckout(matchedItem?.serialCode || extractedSerial);
                      }
                    }
                  }}
                  placeholder="Ví dụ: QR-ITEM-VEG-2026-001-001 hoặc quét camera..."
                  className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] p-3 text-xs font-mono font-bold focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] pr-10"
                />
                {posSerialInput && (
                  <button
                    type="button"
                    onClick={() => setPosSerialInput('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-neutral-400 hover:text-neutral-600 cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={
                  !extractedSerial ||
                  posSubmitting ||
                  Boolean(matchedItem?.isRecalled) ||
                  Boolean(matchedItem?.isSold) ||
                  Boolean(matchedItem?.isBatchLevel) ||
                  Boolean(matchedItem?.isLowTti) ||
                  Boolean(matchedItem?.isNotOnShelf)
                }
                onClick={() => submitPosCheckout(matchedItem?.serialCode || extractedSerial)}
                className="px-6 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold shadow-md hover:brightness-105 transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {posSubmitting ? 'Đang xử lý...' : 'Thanh Toán'}
              </button>
            </div>
          </div>

          {/* HIỂN THỊ KẾT QUẢ TRA CỨU SẢN PHẨM TRỰC TIẾP */}
          <div className="space-y-3">
            {matchedItem ? (
              <div className="p-5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/90 dark:border-slate-800">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      <Box size={22} />
                    </span>
                    <div>
                      <h4 className="text-sm font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
                        {matchedItem.productName}
                      </h4>
                      <p className="text-[11px] font-mono text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">
                        Mã tem: {matchedItem.serialCode}
                      </p>
                    </div>
                  </div>

                  {/* Badge tình trạng tem */}
                  <div>
                    {matchedItem.isRecalled ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-red-600 text-white text-xs font-bold animate-pulse shadow-sm">
                        <AlertTriangle size={14} />
                        🚨 LỆNH THU HỒI KHẨN CẤP • CẤM THANH TOÁN
                      </span>
                    ) : matchedItem.isBatchLevel ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 text-xs font-bold">
                        <AlertTriangle size={14} />
                        MÃ LÔ TỔNG • CẦN QUÉT TEM ĐƠN VỊ (QR-ITEM-...)
                      </span>
                    ) : matchedItem.isSold ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-bold animate-pulse">
                        <AlertTriangle size={14} />
                        CẢNH BÁO: TEM ĐÃ BÁN (NIÊM PHONG ĐÃ HỦY)
                      </span>
                    ) : matchedItem.isLowTti ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-red-600 text-white text-xs font-bold shadow-sm">
                        <AlertTriangle size={14} />
                        CHẶN BÁN: ĐỘ TƯƠI TTI DƯỚI 50% ({matchedItem.ttiScore?.toFixed(1)}%)
                      </span>
                    ) : matchedItem.isNotOnShelf ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 text-xs font-bold">
                        <AlertTriangle size={14} />
                        CHƯA ĐƯA LÊN KỆ SIÊU THỊ ({matchedItem.batchStatus})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                        <CheckCircle size={14} />
                        TEM HỢP LỆ &bull; SẴN SÀNG THANH TOÁN
                      </span>
                    )}
                  </div>
                </div>

                {/* Thông số chi tiết sản phẩm */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800">
                    <div className="text-[10px] uppercase font-bold text-neutral-400">Nông trại sản xuất</div>
                    <div className="font-semibold text-[#1A1A1A] dark:text-neutral-200 mt-1 truncate">
                      {matchedItem.farmName}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800">
                    <div className="text-[10px] uppercase font-bold text-neutral-400">Lô hàng gốc</div>
                    <div className="font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] mt-1 truncate">
                      {matchedItem.batchCode}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800">
                    <div className="text-[10px] uppercase font-bold text-neutral-400">Quy cách / Khối lượng</div>
                    <div className="font-semibold text-[#1A1A1A] dark:text-neutral-200 mt-1">
                      {matchedItem.weightKg} kg ({matchedItem.unit})
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800">
                    <div className="text-[10px] uppercase font-bold text-neutral-400">Giá thanh toán</div>
                    <div className="text-base font-extrabold text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">
                      {matchedItem.price}
                    </div>
                  </div>
                </div>

                {/* Nút hành động */}
                <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
                  {matchedItem.isBatchLevel && matchedItem.suggestedItemSerial && (
                    <button
                      type="button"
                      onClick={() => setPosSerialInput(matchedItem.suggestedItemSerial)}
                      className="px-4 py-2.5 rounded-lg border border-[#134E4A]/40 dark:border-[#2E6F40]/40 bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4] text-xs font-bold hover:bg-[#134E4A]/20 dark:bg-[#1B6B5C]/20 transition-all cursor-pointer"
                    >
                      Chọn tem lẻ hợp lệ: {matchedItem.suggestedItemSerial}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => submitPosCheckout(matchedItem.serialCode)}
                    disabled={
                      posSubmitting ||
                      matchedItem.isSold ||
                      matchedItem.isRecalled ||
                      matchedItem.isBatchLevel ||
                      matchedItem.isLowTti ||
                      matchedItem.isNotOnShelf
                    }
                    className="px-6 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-2"
                  >
                    <CheckCircle size={15} />
                    <span>
                      {matchedItem.isRecalled
                        ? 'Đã Khóa Giao Dịch (Thu Hồi Khẩn Cấp)'
                        : matchedItem.isBatchLevel
                        ? 'Không Thể Thanh Toán Mã Lô Tổng Tại POS'
                        : matchedItem.isLowTti
                        ? 'Từ Chối Bán (TTI < 50%)'
                        : matchedItem.isNotOnShelf
                        ? 'Chưa Lên Kệ Siêu Thị'
                        : posSubmitting
                        ? 'Đang thanh toán...'
                        : 'Xác Nhận Thanh Toán & Hủy Tem Niêm Phong'}
                    </span>
                  </button>
                </div>
              </div>
            ) : cleanSerial ? (
              <div className="p-6 rounded-xl border border-red-500/20 bg-red-500/[0.04] text-center space-y-2">
                <AlertTriangle size={28} className="mx-auto text-red-500" />
                <div className="text-xs font-bold text-red-600 dark:text-red-400">
                  Không tìm thấy mặt hàng nào khớp với mã "{cleanSerial}"
                </div>
                <div className="text-[11px] text-neutral-400">
                  Vui lòng kiểm tra lại mã tem QR trên bao bì hoặc quét lại bằng camera.
                </div>
              </div>
            ) : (
              <div className="p-8 rounded-xl border border-dashed border-slate-200/90 dark:border-slate-800 text-center space-y-2 text-neutral-400">
                <ShoppingCart size={32} className="mx-auto text-neutral-300 dark:text-neutral-600" />
                <div className="text-xs font-medium">
                  Chưa quét hoặc nhập mã sản phẩm.
                </div>
                <div className="text-[11px]">
                  Bấm nút <strong className="text-[#134E4A] dark:text-[#5EEAD4]">"Bật Camera Quét Mã"</strong> hoặc nhập mã tem đơn vị (ví dụ: <span className="font-mono">QR-ITEM-VEG-2026-001-001</span>) để hiển thị thông tin mặt hàng.
                </div>
              </div>
            )}
          </div>

          {/* KẾT QUẢ THANH TOÁN (THÀNH CÔNG HOẶC CẢNH BÁO TÁI SỬ DỤNG / THU HỒI) */}
          {posCheckoutResult && (
            <div
              className={`p-4 rounded-lg border text-xs leading-relaxed ${
                posCheckoutResult.status === 200
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : [400, 403, 404, 409, 422, 423].includes(posCheckoutResult.status)
                  ? 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-600'
              }`}
            >
              <div className="font-bold text-sm mb-1 flex items-center gap-1.5">
                {posCheckoutResult.status === 200 ? (
                  <>
                    <CheckCircle size={16} />
                    <span>XÁC NHẬN THANH TOÁN THÀNH CÔNG (200 OK)</span>
                  </>
                ) : posCheckoutResult.status === 423 ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>CHẶN GIAO DỊCH KHẨN CẤP: LÔ HÀNG ĐANG BỊ THU HỒI (423 LOCKED)</span>
                  </>
                ) : posCheckoutResult.status === 409 ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>PHÁT HIỆN GIAN LẬN: TEM ĐÃ BÁN TRƯỚC ĐÓ (409 CONFLICT)</span>
                  </>
                ) : posCheckoutResult.status === 404 ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>KHÔNG TÌM THẤY MÃ TEM TRONG CSDL (404 NOT FOUND)</span>
                  </>
                ) : posCheckoutResult.status === 400 || posCheckoutResult.status === 403 ? (
                  <>
                    <AlertTriangle size={16} />
                    <span>TỪ CHỐI THANH TOÁN TẠI QUẦY POS ({posCheckoutResult.status})</span>
                  </>
                ) : (
                  <span>THÔNG BÁO HỆ THỐNG</span>
                )}
              </div>
              <div>{posCheckoutResult.data?.message || JSON.stringify(posCheckoutResult.data)}</div>
              {posCheckoutResult.status === 423 && (
                <div className="mt-1 font-semibold text-red-500">
                  Sản phẩm thuộc lô hàng có lệnh thu hồi an toàn thực phẩm. Thu ngân bắt buộc giữ lại sản phẩm và báo cáo quản lý quầy!
                </div>
              )}
              {posCheckoutResult.status === 409 && (
                <div className="mt-1 font-semibold text-red-500">
                  Tem QR niêm phong này đã bị hủy hiệu lực trong lần thanh toán trước. Hệ thống đã từ chối giao dịch để chống gian lận tái sử dụng bao bì.
                </div>
              )}
            </div>
          )}

          {/* NHẬT KÝ THANH TOÁN GIAO DỊCH THU NGÂN GẦN ĐÂY */}
          {recentReceipts.length > 0 && (
            <div className="pt-4 border-t border-slate-200/90 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase text-neutral-500 dark:text-neutral-400">
                  Lịch sử thanh toán thu ngân gần đây từ MySQL ({recentReceipts.length})
                </h4>
                <button
                  type="button"
                  onClick={loadPosReceiptsFromDb}
                  className="text-[10.5px] font-bold text-[#134E4A] dark:text-[#5EEAD4] hover:underline transition-colors cursor-pointer"
                >
                  Làm mới từ CSDL
                </button>
              </div>

              <div className="space-y-2">
                {recentReceipts.map((rec) => (
                  <div
                    key={rec.id + rec.serialCode}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-white/[0.02] border border-slate-200/90 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">{rec.serialCode}</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 font-bold">
                          Đã thanh toán
                        </span>
                      </div>
                      <div className="text-[11.5px] font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                        {rec.productName} &bull; <span className="font-mono text-neutral-400">{rec.batchCode}</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-right">
                        <div className="font-extrabold text-[#134E4A] dark:text-[#5EEAD4]">{rec.price}</div>
                        <div className="text-[10px] text-neutral-400">{rec.time}</div>
                      </div>
                      <a
                        href={`/trace/${encodeURIComponent(rec.serialCode)}?readonly=1`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-neutral-600 dark:text-neutral-300 hover:text-[#134E4A] dark:text-[#5EEAD4] text-[11px] font-bold transition-all inline-flex items-center gap-1"
                      >
                        Xem chi tiết &rarr;
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
