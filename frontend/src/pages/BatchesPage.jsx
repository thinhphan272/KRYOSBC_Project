import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Layers,
  QrCode,
  Cpu,
  Plus,
  CheckCircle,
  Box,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Clock,
  Copy,
  X,
  Camera,
  ShoppingCart,
  Sparkles,
} from '../components/MomentumIcons';
import { posCheckoutWithRedlock, getBatchScanHistory, confirmRecallByProducer } from '../services/api';

export default function BatchesPage({
  batches = [],
  onSelectBatch,
  currentUser,
  handleCreateBatch,
  handleUpdateBatch,
  newBatchCode,
  setNewBatchCode,
  newBatchCategory,
  setNewBatchCategory,
  newBatchName,
  setNewBatchName,
  newBatchFarm,
  setNewBatchFarm,
  newBatchWeight,
  setNewBatchWeight,
  newBatchPrice,
  setNewBatchPrice,
  newBatchVehicle,
  setNewBatchVehicle,
  newBatchPolyFields,
  setNewBatchPolyFields,
  selectedBatch,
  qrQuantity,
  setQrQuantity,
  handleGenerateDualQr,
  generatedQrs,
  handleOtaSync,
  foodCategories = [],
  refreshCoreData,
  setSystemAlert,
}) {
  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  const currentOriginHost =
    typeof window !== 'undefined' && window.location ? window.location.origin : '';

  const [lanIp, setLanIp] = useState(() => {
    if (typeof window !== 'undefined' && window.location.hostname && window.location.hostname.endsWith('.trycloudflare.com')) {
      return window.location.origin;
    }
    try {
      const saved = localStorage.getItem('smartchain_custom_host');
      if (saved && saved.trim()) {
        return saved.trim();
      }
    } catch (e) { }
    return currentOriginHost;
  });

  // Tự động kiểm tra file active_tunnel.json định kỳ để luôn nhận URL Cloudflare Tunnel mới nhất
  useEffect(() => {
    const syncActiveTunnel = () => {
      fetch('/active_tunnel.json?t=' + Date.now())
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && data.tunnelUrl && data.active) {
            setLanIp((prev) => {
              if (
                !prev ||
                prev.includes('trycloudflare.com') ||
                prev.includes('localhost') ||
                prev.includes('127.0.0.1')
              ) {
                if (prev !== data.tunnelUrl) {
                  try { localStorage.setItem('smartchain_custom_host', data.tunnelUrl); } catch (e) { }
                  return data.tunnelUrl;
                }
              }
              return prev;
            });
          }
        })
        .catch(() => { });
    };

    syncActiveTunnel();
    const interval = setInterval(syncActiveTunnel, 3000);
    return () => clearInterval(interval);
  }, []);
  const [activeQrModal, setActiveQrModal] = useState(null); // { code, title, status, isBatch }
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [scanLogs, setScanLogs] = useState([]);
  const [loadingScanLogs, setLoadingScanLogs] = useState(false);
  const [qrFilterTab, setQrFilterTab] = useState('unsold'); // 'unsold' | 'sold'

  // State phục vụ chỉnh sửa trực tiếp lô hàng đang chọn ở khung phía trên
  const [editCategory, setEditCategory] = useState('VEG_FRUIT');
  const [editName, setEditName] = useState('');
  const [editFarm, setEditFarm] = useState('');
  const [editWeight, setEditWeight] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editPackageCount, setEditPackageCount] = useState('');
  const [editWeightPerPackage, setEditWeightPerPackage] = useState('');
  const [editPackageUnit, setEditPackageUnit] = useState('');
  const [editVehicle, setEditVehicle] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const isProducer = currentUser?.role === 'PRODUCER';
  const isAdmin = currentUser?.role === 'ADMIN';

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [confirmingRecallCode, setConfirmingRecallCode] = useState(null);
  const [batchFilterStatus, setBatchFilterStatus] = useState('ALL');
  const [batchSearchTerm, setBatchSearchTerm] = useState('');

  useEffect(() => {
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        setActiveQrModal(null);
        setShowCreateModal(false);
      }
    };
    if (activeQrModal || showCreateModal) {
      window.addEventListener('keydown', onEsc);
      return () => window.removeEventListener('keydown', onEsc);
    }
  }, [activeQrModal, showCreateModal]);

  // Tự động chọn lô đầu tiên nếu chưa chọn lô nào, hoặc xóa chọn nếu rỗng
  useEffect(() => {
    if (!batches || batches.length === 0) {
      if (selectedBatch && onSelectBatch) onSelectBatch(null);
      return;
    }
    if (!selectedBatch && onSelectBatch) {
      onSelectBatch(batches[0]);
    }
  }, [batches, selectedBatch, onSelectBatch]);

  // Phân loại danh sách lô đang lưu hành và các lô có lệnh thu hồi khẩn cấp / KCS từ chối
  const recalledBatches = useMemo(() => {
    return (batches || []).filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return st.includes('RECALL') || st === 'QC_REJECTED';
    });
  }, [batches]);

  const activeBatches = useMemo(() => {
    return (batches || []).filter((b) => {
      const st = String(b.status || '').toUpperCase();
      return !st.includes('RECALL') && st !== 'QC_REJECTED';
    });
  }, [batches]);

  const soldBatches = useMemo(() => {
    return (batches || []).filter((b) => String(b.status || '').toUpperCase() === 'SOLD');
  }, [batches]);

  const pendingRecallBatches = useMemo(() => {
    return (batches || []).filter((b) => String(b.status || '').toUpperCase() === 'RECALL_PENDING_PRODUCER');
  }, [batches]);

  const soldStats = useMemo(() => {
    let revenue = 0;
    let soldQrCount = 0;
    (batches || []).forEach((b) => {
      const unitPrice = Number(b.unit_price || b.unitPrice || 0);
      const items = b.item_qr_serials || b.itemQrSerials || [];
      items.forEach((it) => {
        const ist = String(it.status || '').toUpperCase();
        const isSoldItem = ist === 'SOLD' || ist === 'VOID_SOLD' || (ist.includes('SOLD') && !ist.includes('RECALL'));
        if (isSoldItem) {
          soldQrCount += 1;
          revenue += Number(it.price ?? unitPrice);
        }
      });
    });
    return { revenue, soldQrCount };
  }, [batches]);
  const totalSoldRevenue = soldStats.revenue;

  // Bộ lọc danh sách lô hàng hiển thị
  const displayBatches = useMemo(() => {
    if (!Array.isArray(batches)) return [];
    return batches.filter((b) => {
      const q = batchSearchTerm.trim().toLowerCase();
      const matchSearch =
        !q ||
        (b.batch_code && b.batch_code.toLowerCase().includes(q)) ||
        (b.product_name && b.product_name.toLowerCase().includes(q)) ||
        (b.farm_name && b.farm_name.toLowerCase().includes(q));

      const st = String(b.status || '').toUpperCase();
      const isRecalled = st.includes('RECALL') || st === 'QC_REJECTED';

      // Nếu người dùng chọn tab Thu hồi khẩn cấp: Chỉ hiển thị lô hàng đã thu hồi
      if (batchFilterStatus === 'RECALLED') {
        return matchSearch && isRecalled;
      }

      // Ở tất cả các tab lưu hành thông thường: BẮT BUỘC loại bỏ hoàn toàn các lô thu hồi khẩn cấp
      if (isRecalled) return false;

      let matchStatus = true;
      if (batchFilterStatus === 'CREATED') matchStatus = st === 'CREATED' || st === 'ASSIGNED_PENDING';
      else if (batchFilterStatus === 'IN_TRANSIT') matchStatus = st === 'READY_FOR_PICKUP' || st === 'IN_TRANSIT';
      else if (batchFilterStatus === 'DELIVERED') matchStatus = st === 'DELIVERED' || st === 'ARRIVED_AT_STORE' || st === 'QC_ACCEPTED';
      else if (batchFilterStatus === 'ON_SHELF') matchStatus = st === 'ON_SHELF';
      else if (batchFilterStatus === 'SOLD') matchStatus = st === 'SOLD';

      return matchSearch && matchStatus;
    });
  }, [batches, batchSearchTerm, batchFilterStatus]);

  // Đồng bộ dữ liệu lô đang chọn vào khung thông tin & chỉnh sửa phía trên
  useEffect(() => {
    if (!selectedBatch) {
      setEditCategory('VEG_FRUIT');
      setEditName('');
      setEditFarm('');
      setEditWeight('');
      setEditPrice('');
      setEditPackageCount('');
      setEditWeightPerPackage('');
      setEditPackageUnit('Thùng carton tiêu chuẩn');
      setEditVehicle('');
      return;
    }
    setEditCategory(selectedBatch.category || selectedBatch.category_code || 'VEG_FRUIT');
    setEditName(selectedBatch.product_name || selectedBatch.productName || '');
    setEditFarm(selectedBatch.farm_name || selectedBatch.farmName || '');
    const calcWeight = selectedBatch.total_weight_kg && Number(selectedBatch.total_weight_kg) > 0
      ? Number(selectedBatch.total_weight_kg)
      : selectedBatch.weight_kg && Number(selectedBatch.weight_kg) > 0
        ? Number(selectedBatch.weight_kg)
        : 0;
    setEditWeight(String(calcWeight));
    const firstItemPrice = selectedBatch.item_qr_serials?.[0]?.price || selectedBatch.itemQrSerials?.[0]?.price || 0;
    const rawUnitPrice = Number(selectedBatch.unit_price || selectedBatch.unitPrice || firstItemPrice || 0);
    setEditPrice(rawUnitPrice > 0 ? String(rawUnitPrice) : '');
    const pCount = Number(selectedBatch.package_count || 0);
    setEditPackageCount(pCount > 0 ? String(pCount) : '');
    setEditWeightPerPackage(
      selectedBatch.weight_per_package_kg
        ? String(selectedBatch.weight_per_package_kg)
        : pCount > 0
          ? (calcWeight / pCount).toFixed(1)
          : ''
    );
    setEditPackageUnit(selectedBatch.package_unit || 'Thùng carton tiêu chuẩn');

    const batchTransport = selectedBatch.transportJourney || selectedBatch.transport_journey || {};
    const plate =
      batchTransport.vehicle_plate ||
      selectedBatch.transport_vehicle_plate ||
      selectedBatch.vehicle_plate ||
      selectedBatch.vehiclePlate ||
      '';
    setEditVehicle(plate.toUpperCase().includes('CHƯA') ? '' : plate);
  }, [selectedBatch]);

  const onSaveSelectedBatch = async (e) => {
    e.preventDefault();
    if (!selectedBatch?.batch_code || !handleUpdateBatch) return;
    const wKg = Math.max(0, Number(editWeight) || (Number(editPackageCount) * Number(editWeightPerPackage)) || 0);
    if (!(wKg > 0)) {
      if (setSystemAlert) {
        setSystemAlert({ type: 'warning', message: 'Tổng tải trọng lô hàng phải lớn hơn 0 kg!' });
      }
      return;
    }
    setSavingEdit(true);
    try {
      await handleUpdateBatch(selectedBatch.batch_code, {
        category: editCategory,
        productName: editName,
        farmName: editFarm,
        weightKg: wKg,
        totalWeightKg: wKg,
        total_weight_kg: wKg,
        unitPrice: Number(editPrice) > 0 ? Number(editPrice) : undefined,
        unit_price: Number(editPrice) > 0 ? Number(editPrice) : undefined,
        packageCount: Number(editPackageCount) || 0,
        weightPerPackageKg: Number(editWeightPerPackage) || 0,
        packageUnit: editPackageUnit.trim(),
        vehiclePlate: editVehicle.trim(),
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const selectedBatchPlate = selectedBatch
    ? selectedBatch.transportJourney?.vehicle_plate ||
    selectedBatch.transport_journey?.vehicle_plate ||
    selectedBatch.transport_vehicle_plate ||
    selectedBatch.vehicle_plate ||
    ''
    : '';

  // Danh sách ma trận tem con của lô hàng đang chọn
  const itemsList = useMemo(() => {
    if (!selectedBatch) return [];
    const fromBatch = selectedBatch.item_qr_serials || selectedBatch.itemQrSerials || [];
    const fromGen = generatedQrs?.items || [];
    const map = new Map();
    fromBatch.forEach((it) => map.set(it.serial_code || it.serialCode, it));
    fromGen.forEach((it) => map.set(it.serial_code || it.serialCode, it));
    return Array.from(map.values());
  }, [selectedBatch, generatedQrs]);

  // Phân loại danh sách tem: Đang lưu hành (Chưa bán) vs Đã thanh toán tại POS (Đã bán)
  const unsoldItems = useMemo(() => {
    return itemsList.filter((it) => {
      const s = String(it.status || '').toUpperCase();
      return !s.includes('SOLD') && !s.includes('VOID');
    });
  }, [itemsList]);

  const soldItems = useMemo(() => {
    return itemsList.filter((it) => {
      const s = String(it.status || '').toUpperCase();
      return s.includes('SOLD') || s.includes('VOID');
    });
  }, [itemsList]);

  const countSold = soldItems.length;
  const countActive = unsoldItems.length;

  // Tải nhật ký quét mã thời gian thực khi chọn lô hàng
  const fetchScanLogs = async (bCode) => {
    if (!bCode) {
      setScanLogs([]);
      return;
    }
    setLoadingScanLogs(true);
    try {
      const logs = await getBatchScanHistory(bCode);
      setScanLogs(Array.isArray(logs) ? logs : []);
    } catch (e) {
      console.warn('Scan history not available yet:', e.message);
    } finally {
      setLoadingScanLogs(false);
    }
  };

  useEffect(() => {
    if (selectedBatch?.batch_code) {
      fetchScanLogs(selectedBatch.batch_code);
    } else {
      setScanLogs([]);
    }
  }, [selectedBatch?.batch_code]);

  // Sinh đường link chuẩn để mã hóa vào mã QR cho điện thoại quét
  const buildQrUrl = (code) => {
    const encoded = encodeURIComponent(code || '');
    const raw = (lanIp || '').trim();
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      return `${raw.replace(/\/+$/, '')}/trace/${encoded}`;
    }
    if (raw && !/^\d+\.\d+\.\d+\.\d+$/.test(raw) && raw !== 'localhost' && !raw.includes(':')) {
      return `https://${raw}/trace/${encoded}`;
    }
    const host = raw || (typeof window !== 'undefined' && window.location.hostname) || 'localhost';
    const port = (host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) ? `:${(typeof window !== 'undefined' && window.location.port) || '5173'}` : (window.location.port ? `:${window.location.port}` : '');
    return `http://${host}${port}/trace/${encoded}`;
  };

  const copyQrLink = async (text) => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch (e) {
      if (setSystemAlert) {
        setSystemAlert({ type: 'warning', message: 'Không thể tự sao chép trên trình duyệt này, vui lòng copy trực tiếp đường dẫn.' });
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
            {isProducer ? 'Quản lý Lô Hàng Nông Trại & Tem QR Kép' : 'Quản lý Lô Hàng, Tem QR Kép & Cấu hình OTA'}
          </h2>
          <p className="text-xs text-neutral-400 mt-1">
            {isProducer
              ? `Cơ sở sản xuất: ${currentUser?.assignedEntity || currentUser?.fullName || 'Cơ sở sản xuất'} • Khai báo nguồn gốc, in tem QR và theo dõi hành trình giao nhận`
              : 'Khai báo nguồn gốc lô hàng, sinh tem QR kép và nạp cấu hình vi khí hậu OTA xuống xe tải lạnh'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (isProducer && !newBatchFarm && currentUser?.assignedEntity) {
              setNewBatchFarm(currentUser.assignedEntity);
            }
            setShowCreateModal(true);
          }}
          className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold shadow-md hover:brightness-105 transition-all cursor-pointer self-start sm:self-auto"
        >
          <Plus size={16} />
          Khai Báo Lô Hàng Mới
        </button>
      </div>

      {/* KHUNG DANH SÁCH LÔ HÀNG CỦA NÔNG TRẠI / HỆ THỐNG */}
      <div className={`${CARD} space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/90 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
              <Layers size={18} />
            </span>
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Danh sách Lô hàng Cần Quản lý & Cấp Tem QR
              </h3>
              <p className="text-[11px] text-neutral-400">
                Chọn lô hàng để sinh ma trận tem QR kép (Tem Thùng Phân Phối & Tem Đơn Vị Người Tiêu Dùng), in nhãn và giám sát trạng thái
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={batchSearchTerm}
              onChange={(e) => setBatchSearchTerm(e.target.value)}
              placeholder="Tìm theo mã lô, tên sản phẩm..."
              className="rounded-md border border-slate-200/90 bg-slate-50 dark:border-slate-800 dark:bg-white/[0.02] px-3.5 py-1.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
            />
          </div>
        </div>

        {/* Doanh thu hàng đã bán hết & Khối xác nhận thu hồi dành cho Producer */}
        {isProducer && (
          <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold uppercase text-emerald-700 dark:text-emerald-400">
                Tổng Doanh Thu Hàng Đã Bán Hết (Siêu Thị POS)
              </div>
              <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-300 mt-1">
                {totalSoldRevenue.toLocaleString('vi-VN')} đ
              </div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                Ghi nhận từ {soldStats.soldQrCount} tem QR đã thanh toán tại POS ({soldBatches.length} lô đã hoàn tất bán hết tem cấp phát).
              </div>
            </div>
            <div className="text-right">
              <span className="px-3.5 py-1.5 rounded-md bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-bold font-mono">
                {soldBatches.length} Lô Đã Bán Hết
              </span>
            </div>
          </div>
        )}

        {/* Khối cảnh báo Nông trại xác nhận thu hồi lô hàng bị KCS từ chối */}
        {isProducer && pendingRecallBatches.length > 0 && (
          <div className="p-4 rounded-lg bg-red-500/10 border border-red-500/30 space-y-3">
            <div className="flex items-center gap-2 font-bold text-red-600 dark:text-red-400 text-xs">
              <AlertTriangle size={16} />
              <span>YÊU CẦU THU HỒI TỪ SIÊU THỊ ({pendingRecallBatches.length} LÔ HÀNG VI PHẠM)</span>
            </div>
            <div className="space-y-2">
              {pendingRecallBatches.map((rb) => (
                <div key={rb.batch_code} className="p-3 rounded-xl bg-white dark:bg-[#0F171A] border border-red-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                  <div>
                    <span className="font-mono font-bold text-red-600">{rb.batch_code}</span> &bull; <strong>{rb.product_name}</strong>
                    <div className="text-[11px] text-neutral-400 mt-0.5">
                      Lý do: {rb.dynamic_attributes?.recall_reason || rb.qc_inspection?.reason || rb.qcInspection?.reason || 'Không đạt chuẩn kiểm định an toàn KCS.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={confirmingRecallCode === rb.batch_code}
                    onClick={async () => {
                      if (confirmingRecallCode === rb.batch_code) return;
                      setConfirmingRecallCode(rb.batch_code);
                      try {
                        await confirmRecallByProducer(rb.batch_code, { producerName: currentUser?.assignedEntity || currentUser?.fullName || 'Cơ sở sản xuất' });
                        if (setSystemAlert) {
                          setSystemAlert({
                            type: 'success',
                            message: `Đã xác nhận thu hồi lô hàng ${rb.batch_code} về nông trại thành công!`,
                          });
                        }
                        if (refreshCoreData) {
                          await refreshCoreData();
                        }
                      } catch (err) {
                        if (setSystemAlert) {
                          setSystemAlert({
                            type: 'danger',
                            message: `Lỗi xác nhận thu hồi: ${err.response?.data?.message || err.message}`,
                          });
                        }
                      } finally {
                        setConfirmingRecallCode(null);
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white font-extrabold text-xs transition-all cursor-pointer whitespace-nowrap"
                  >
                    {confirmingRecallCode === rb.batch_code ? 'Đang xác nhận...' : 'Xác Nhận Thu Hồi Lô Này Về Nông Trại'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab lọc trạng thái */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs font-bold scrollbar-none">
          {[
            { id: 'ALL', label: `Tất cả lưu hành (${activeBatches.length})` },
            { id: 'CREATED', label: 'Chờ phân xe' },
            { id: 'IN_TRANSIT', label: 'Đang vận chuyển' },
            { id: 'DELIVERED', label: 'Đã đến kho / KCS' },
            { id: 'ON_SHELF', label: 'Đang bày bán' },
            { id: 'SOLD', label: `Đã bán hết (${soldBatches.length})` },
            { id: 'RECALLED', label: `🚨 Thu hồi khẩn cấp (${recalledBatches.length})` },
          ].map((tab) => (
            <button
              type="button"
              key={tab.id}
              onClick={() => setBatchFilterStatus(tab.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${batchFilterStatus === tab.id
                  ? tab.id === 'RECALLED'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-sm'
                  : 'bg-slate-50 dark:bg-white/[0.03] text-neutral-500 hover:text-[#1A1A1A] dark:hover:text-white'
                }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Danh sách thẻ lô hàng */}
        {displayBatches.length === 0 ? (
          <div className="text-center py-8 text-neutral-400 text-xs">
            {batchFilterStatus === 'RECALLED'
              ? 'Hiện không có lô hàng nào trong diện thu hồi khẩn cấp.'
              : 'Không tìm thấy lô hàng nào phù hợp với bộ lọc hiện tại.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {displayBatches.map((b) => {
              const isSelected = selectedBatch?.batch_code === b.batch_code;
              const hasStatus = Boolean(b.status && String(b.status).trim() !== '');
              const status = String(b.status || '').toUpperCase();
              let badgeColor = 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-400';
              let statusText = 'Chờ phân xe';

              if (status === 'CREATED') {
                statusText = 'Chờ phân xe';
                badgeColor = 'bg-blue-500/10 text-blue-600 dark:text-blue-400';
              } else if (status === 'ASSIGNED_PENDING') {
                statusText = 'Chờ tài xế nhận';
                badgeColor = 'bg-amber-500/10 text-amber-600';
              } else if (status === 'READY_FOR_PICKUP') {
                statusText = 'Chờ bốc hàng';
                badgeColor = 'bg-amber-500/10 text-amber-600';
              } else if (status === 'IN_TRANSIT') {
                statusText = 'Đang trên xe lạnh';
                badgeColor = 'bg-purple-500/10 text-purple-600';
              } else if (status === 'DELIVERED' || status === 'ARRIVED_AT_STORE') {
                statusText = 'Đã cập bến kho';
                badgeColor = 'bg-indigo-500/10 text-indigo-600';
              } else if (status === 'QC_ACCEPTED') {
                statusText = 'KCS đã duyệt đạt';
                badgeColor = 'bg-emerald-500/10 text-emerald-600';
              } else if (status === 'QC_REJECTED') {
                statusText = 'KCS từ chối';
                badgeColor = 'bg-red-500/10 text-red-600';
              } else if (status === 'ON_SHELF') {
                statusText = 'Đang bày bán';
                badgeColor = 'bg-emerald-600 text-white';
              } else if (status === 'SOLD') {
                statusText = 'Đã bán hết';
                badgeColor = 'bg-neutral-600 text-white';
              } else if (status.includes('RECALL')) {
                statusText = '🚨 Thu hồi khẩn cấp';
                badgeColor = 'bg-red-600 text-white font-extrabold';
              }

              return (
                <div
                  key={b.batch_code}
                  onClick={() => onSelectBatch && onSelectBatch(b)}
                  className={`p-4 rounded-lg border transition-all cursor-pointer flex flex-col justify-between ${isSelected
                      ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.05] dark:bg-[#1B6B5C]/[0.05] shadow-sm'
                      : 'border-slate-200/90 dark:border-slate-800 hover:border-[#134E4A]/40 dark:border-[#2E6F40]/40 bg-slate-50'
                    }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                        {b.batch_code}
                      </span>
                      {hasStatus && (
                        <span className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-bold ${badgeColor}`}>
                          {statusText}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] line-clamp-1">
                      {b.product_name || b.productName || 'Sản phẩm chưa đặt tên'}
                    </div>
                    <div className="text-[11px] text-neutral-400 line-clamp-1">
                      {b.farm_name || b.farmName || 'Chưa cập nhật'}
                    </div>
                  </div>
                  <div className="mt-3 pt-2 border-t border-slate-200/90 dark:border-slate-800 flex items-center justify-between text-[11px] text-neutral-500">
                    <span>
                      {Number(b.package_count || 0)} thùng &bull; {Number(b.total_weight_kg || b.weight_kg || 0)} kg &bull;{' '}
                      <strong className="text-[#134E4A] dark:text-[#5EEAD4]">
                        {(() => {
                          const p = Number(b.unit_price || b.unitPrice || b.item_qr_serials?.[0]?.price || 0);
                          return p > 0 ? `${p.toLocaleString('vi-VN')} đ` : 'Chưa niêm yết';
                        })()}
                      </strong>
                    </span>
                    {isSelected && <span className="font-bold text-[#134E4A] dark:text-[#5EEAD4]">✓ Đang chọn</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* PHẦN TRÊN: THÔNG TIN & CHỈNH SỬA LÔ HÀNG ĐANG CHỌN + QR KÉP & OTA */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Khung Thông tin & Chỉnh sửa lô hàng đang chọn */}
        <div className={`${CARD} xl:col-span-2 space-y-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/90 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
                <Layers size={18} />
              </span>
              <div>
                <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Thông tin lô hàng đang chọn
                </h3>
              </div>
            </div>

            <span
              className={`px-3 py-1 rounded-full text-xs font-mono font-bold ${selectedBatch
                  ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4]'
                  : 'bg-neutral-100 dark:bg-white/5 text-neutral-400'
                }`}
            >
              {selectedBatch ? selectedBatch.batch_code : 'Chưa chọn lô hàng'}
            </span>
          </div>

          {!selectedBatch ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-dashed border-neutral-300 dark:border-neutral-800 bg-neutral-50/50 dark:bg-white/[0.01] p-6 text-center">
                <div className="w-12 h-12 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mx-auto mb-3">
                  <Box size={22} />
                </div>
                <div className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Chưa chọn lô hàng
                </div>
                <p className="text-xs text-neutral-400 mt-1 max-w-md mx-auto">
                  Vui lòng chọn một lô hàng tại <strong>Trang Tổng Quan</strong> để xem chi tiết hoặc chỉnh sửa thông tin sản phẩm, nông trại, khối lượng và biển số xe.
                </p>
              </div>

              {/* Các ô thông tin để trống hoàn toàn khi chưa chọn lô */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 opacity-60 pointer-events-none">
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Tên sản phẩm
                  </label>
                  <input
                    type="text"
                    readOnly
                    value=""
                    placeholder="Chưa chọn lô hàng"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Cơ sở sản xuất / Nông trại
                  </label>
                  <input
                    type="text"
                    readOnly
                    value=""
                    placeholder="Chưa chọn lô hàng"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Khối lượng lô (kg)
                  </label>
                  <input
                    type="text"
                    readOnly
                    value=""
                    placeholder="Chưa chọn lô hàng"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Biển số xe
                  </label>
                  <input
                    type="text"
                    readOnly
                    value=""
                    placeholder="Chưa chọn lô hàng"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
              </div>
            </div>
          ) : (() => {
            const selectedStUp = String(selectedBatch?.status || 'CREATED').toUpperCase();
            const isEditLocked = !['CREATED', 'ASSIGNED_PENDING', 'READY_FOR_PICKUP'].includes(selectedStUp);
            return (
              <form onSubmit={onSaveSelectedBatch} className="space-y-4">
                {isEditLocked && (
                  <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-2">
                    <AlertTriangle size={16} className="shrink-0" />
                    <span>
                      Lô hàng đang ở trạng thái <strong>{selectedStUp}</strong> — Đã khóa chỉnh sửa thông tin gốc để bảo toàn tính bất biến trên Sổ cái Blockchain.
                    </span>
                  </div>
                )}
                <fieldset disabled={isEditLocked} className="space-y-4 disabled:opacity-75">
              <div>
                <label className="text-xs font-bold text-neutral-500 block mb-2">
                  NHÓM NGÀNH HÀNG THỰC PHẨM ĐANG CHỌN
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {foodCategories.map((cat) => (
                    <button
                      type="button"
                      key={cat.code}
                      onClick={() => setEditCategory(cat.code)}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${editCategory === cat.code
                          ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.06] dark:bg-[#1B6B5C]/[0.06] shadow-sm'
                          : 'border-slate-200/90 dark:border-slate-800 hover:bg-slate-50'
                        }`}
                    >
                      <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                        {cat.name}
                      </div>
                      <div className="text-[10.5px] font-mono text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">
                        {cat.temp}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Tên sản phẩm
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-semibold focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Cơ sở sản xuất / Nông trại
                  </label>
                  <input
                    type="text"
                    required
                    value={editFarm}
                    onChange={(e) => setEditFarm(e.target.value)}
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-semibold focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Số lượng thùng / kiện
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={editPackageCount}
                    onChange={(e) => {
                      const count = e.target.value;
                      setEditPackageCount(count);
                      if (count && editWeightPerPackage) {
                        setEditWeight(String(Number(count) * Number(editWeightPerPackage)));
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Khối lượng / thùng (kg)
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    step="any"
                    value={editWeightPerPackage}
                    onChange={(e) => {
                      const wp = e.target.value;
                      setEditWeightPerPackage(wp);
                      if (wp && editPackageCount) {
                        setEditWeight(String(Number(editPackageCount) * Number(wp)));
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Tổng tải trọng xe (kg)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={editWeight}
                    onChange={(e) => {
                      const totalVal = e.target.value;
                      setEditWeight(totalVal);
                      const pCount = Number(editPackageCount);
                      if (pCount > 0 && Number(totalVal) > 0) {
                        setEditWeightPerPackage((Number(totalVal) / pCount).toFixed(2));
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Đơn giá bán lẻ / sản phẩm (VNĐ)
                  </label>
                  <input
                    type="number"
                    required
                    min={1000}
                    step={500}
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    placeholder="VD: 45000"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Quy cách bao bì đóng gói
                  </label>
                  <input
                    type="text"
                    value={editPackageUnit}
                    onChange={(e) => setEditPackageUnit(e.target.value)}
                    placeholder="VD: Thùng carton 5 lớp..."
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                    Biển số xe
                  </label>
                  <input
                    type="text"
                    value={editVehicle}
                    onChange={(e) => setEditVehicle(e.target.value)}
                    placeholder="Để trống nếu chưa gán xe"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingEdit}
                className="w-full rounded-lg bg-neutral-900 dark:bg-white dark:text-neutral-900 p-3.5 text-xs font-extrabold text-white shadow-md hover:opacity-95 transition-all cursor-pointer"
              >
                {savingEdit
                  ? 'Đang lưu cập nhật...'
                  : `LƯU CẬP NHẬT THÔNG TIN LÔ HÀNG (${selectedBatch.batch_code})`}
              </button>
              </fieldset>
            </form>
            );
          })()}
        </div>

        {/* Cột phải: Cấp phát ma trận tem QR kép & Đồng bộ cấu hình vi khí hậu OTA */}
        <div className="space-y-6">
          {/* Cấp phát ma trận tem QR kép */}
          <div className={`${CARD} space-y-4`}>
            <div className="flex items-center gap-2">
              <QrCode size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                Cấp phát ma trận tem QR kép
              </h3>
            </div>

            <p className="text-xs text-neutral-500">
              Lô đang chọn:{' '}
              <strong className="text-[#134E4A] dark:text-[#5EEAD4] font-mono">
                {selectedBatch?.batch_code || 'Chưa chọn lô hàng'}
              </strong>
            </p>

            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={100}
                disabled={!selectedBatch}
                value={qrQuantity}
                onChange={(e) => setQrQuantity(e.target.value)}
                className="w-24 rounded-lg border border-slate-200/90 bg-slate-50 p-2.5 text-xs font-mono text-center dark:border-slate-800 dark:bg-white/[0.02] disabled:opacity-50"
              />
              <button
                type="button"
                disabled={!selectedBatch}
                onClick={handleGenerateDualQr}
                className="flex-1 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:brightness-105 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                Sinh {qrQuantity} tem QR kép
              </button>
            </div>

            {selectedBatch && generatedQrs?.items && (
              <div className="max-h-56 overflow-y-auto space-y-2 pt-2 border-t border-slate-200/90 dark:border-slate-800">
                <div className="text-[11px] text-neutral-400 font-semibold flex justify-between items-center px-1">
                  <span>MÃ SERIAL TEM CON DÁN GÓI LẺ</span>
                  <span>HÀNH ĐỘNG</span>
                </div>
                {generatedQrs.items.map((qr, i) => {
                  const sCode = qr.serial_code || qr.serialCode;
                  return (
                    <div
                      key={i}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-white/[0.02] text-[11px] font-mono border border-slate-200/90 dark:border-slate-800 hover:border-[#134E4A]/30 dark:border-[#2E6F40]/30 transition-all"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[#134E4A] dark:text-[#5EEAD4]">{sCode}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold">
                          {qr.status || 'ACTIVE'}
                        </span>
                      </div>
                      <Link
                        to={`/trace/${encodeURIComponent(sCode)}?readonly=1`}
                        target="_blank"
                        rel="noreferrer"
                        title="Mở Cổng tra cứu người tiêu dùng cho tem này"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] hover:bg-[#134E4A] dark:hover:bg-[#1B6B5C] hover:text-white text-[10.5px] font-bold transition-all shadow-sm"
                      >
                        <span>Tra cứu</span>
                        <ExternalLink size={11} />
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Đồng bộ cấu hình vi khí hậu OTA (Chỉ Quản trị viên/Điều phối thấy, ẩn với Producer) */}
          {!isProducer && (
            <div className={`${CARD} space-y-4`}>
              <div className="flex items-center gap-2">
                <Cpu size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Đồng bộ cấu hình vi khí hậu OTA
                </h3>
              </div>

              <div className="text-xs text-neutral-500 flex items-center justify-between">
                <span>Phương tiện nhận cấu hình:</span>
                <strong className="font-mono text-[#134E4A] dark:text-[#5EEAD4]">
                  {!selectedBatch
                    ? 'Chưa chọn lô hàng'
                    : selectedBatchPlate && !selectedBatchPlate.toUpperCase().includes('CHƯA')
                      ? selectedBatchPlate
                      : 'Chưa phân công xe'}
                </strong>
              </div>

              <button
                type="button"
                disabled={!selectedBatch}
                onClick={handleOtaSync}
                className="w-full rounded-lg border border-[#134E4A]/30 dark:border-[#2E6F40]/30 bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 p-3 text-xs font-extrabold text-[#134E4A] dark:text-[#5EEAD4] hover:bg-[#134E4A] dark:hover:bg-[#1B6B5C] hover:text-white transition-all disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                {!selectedBatch
                  ? 'CHƯA CHỌN LÔ HÀNG ĐỂ ĐỒNG BỘ OTA'
                  : selectedBatchPlate && !selectedBatchPlate.toUpperCase().includes('CHƯA')
                    ? `ĐỒNG BỘ OTA XUỐNG ESP32 XE ${selectedBatchPlate}`
                    : `ĐỒNG BỘ OTA LÔ ${selectedBatch.batch_code} XUỐNG ESP32`}
              </button>
            </div>
          )}

          {/* Tiến độ vòng đời chuỗi cung ứng thực tế (Dành riêng cho Producer theo dõi tình trạng lô) */}
          {isProducer && selectedBatch && (
            <div className={`${CARD} space-y-4`}>
              <div className="flex items-center gap-2">
                <Clock size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Tiến độ chuỗi cung ứng thực tế
                </h3>
              </div>

              <div className="space-y-3">
                {(() => {
                  const st = String(selectedBatch?.status || '').toUpperCase();
                  const isRecalled = st.includes('RECALL') || st === 'QC_REJECTED';
                  const hasTransported = ['IN_TRANSIT', 'ARRIVED_AT_STORE', 'DELIVERED', 'QC_ACCEPTED', 'ON_SHELF', 'SOLD', 'QC_REJECTED', 'RECALL_PENDING_PRODUCER', 'RECALLED'].includes(st);
                  const hasPassedQc = ['QC_ACCEPTED', 'ON_SHELF', 'SOLD'].includes(st);
                  const hasStocked = ['ON_SHELF', 'SOLD'].includes(st);
                  return (
                    <>
                      <div className="flex items-start gap-3 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400">
                        <span className="text-sm font-bold">1.</span>
                        <div>
                          <div className="text-xs font-bold">Khai báo nguồn gốc & Genesis #0</div>
                          <div className="text-[10.5px] text-neutral-500 dark:text-neutral-400">Đã hoàn thành niêm phong điện tử</div>
                        </div>
                      </div>

                      <div className={`flex items-start gap-3 p-2.5 rounded-xl border ${hasTransported
                          ? 'bg-purple-500/10 border-purple-500/20 text-purple-700 dark:text-purple-400'
                          : 'bg-neutral-100 dark:bg-white/5 border-transparent text-neutral-400'
                        }`}>
                        <span className="text-sm font-bold">2.</span>
                        <div>
                          <div className="text-xs font-bold">Vận chuyển xe tải lạnh IoT</div>
                          <div className="text-[10.5px]">
                            {hasTransported
                              ? `Xe ${selectedBatchPlate || 'Đã phân công'} - Giám sát DHT22 liên tục`
                              : 'Chờ tài xế xe lạnh tiếp nhận xuất bến'}
                          </div>
                        </div>
                      </div>

                      <div className={`flex items-start gap-3 p-2.5 rounded-xl border ${hasPassedQc
                          ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                          : isRecalled
                            ? 'bg-red-500/10 border-red-500/20 text-red-600'
                            : 'bg-neutral-100 dark:bg-white/5 border-transparent text-neutral-400'
                        }`}>
                        <span className="text-sm font-bold">3.</span>
                        <div>
                          <div className="text-xs font-bold">Kiểm định chất lượng KCS & TTI</div>
                          <div className="text-[10.5px]">
                            {hasPassedQc
                              ? 'Đã kiểm định TTI Arrhenius đạt chuẩn nhập kho'
                              : isRecalled
                                ? 'Không đạt chuẩn / Lệnh thu hồi về nông trại'
                                : st === 'ARRIVED_AT_STORE' || st === 'DELIVERED'
                                  ? 'Xe đã cập bến kho - Đang chờ KCS ký duyệt'
                                  : 'Chờ xe cập bến cổng tiếp nhận kho'}
                          </div>
                        </div>
                      </div>

                      <div className={`flex items-start gap-3 p-2.5 rounded-xl border ${hasStocked
                          ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
                          : 'bg-neutral-100 dark:bg-white/5 border-transparent text-neutral-400'
                        }`}>
                        <span className="text-sm font-bold">4.</span>
                        <div>
                          <div className="text-xs font-bold">Bày bán trên quầy kệ siêu thị</div>
                          <div className="text-[10.5px]">
                            {st === 'SOLD'
                              ? 'Đã bán hết 100% đơn vị trên quầy kệ POS'
                              : st === 'ON_SHELF'
                                ? 'Đang mở bán công khai - Người tiêu dùng quét QR'
                                : isRecalled
                                  ? 'Đã bị chặn bày bán do lệnh thu hồi'
                                  : 'Chờ xếp vào kệ mát FEFO'}
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          )}
        </div>
      </div>

      {!selectedBatch ? (
        <div className={`${CARD} p-8 text-center space-y-3`}>
          <div className="w-12 h-12 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mx-auto mb-2">
            <QrCode size={22} />
          </div>
          <h3 className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
            Quản Lý Ma Trận Mã QR & Lịch Sử Quét
          </h3>
          <p className="text-xs text-neutral-400 max-w-md mx-auto leading-relaxed">
            Vui lòng chọn một lô hàng tại <strong>Trang Tổng Quan</strong> để xem danh sách mã tem (chưa bán / đã bán) và theo dõi nhật ký thực tế mỗi khi có người tiêu dùng quét mã.
          </p>
        </div>
      ) : (
        <div className={`${CARD} space-y-6`}>
          {/* Header Bảng Quản Lý QR */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200/90 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2.5">
                <h3 className="text-base font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Quản lý Ma Trận Tem QR Kép & Nhật Ký Quét
                </h3>
                <span className="px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-[#134E4A] dark:text-[#5EEAD4]">
                  {selectedBatch.batch_code}
                </span>
              </div>
              <p className="text-xs text-neutral-500 mt-1">
                Sản phẩm: <strong className="text-neutral-800 dark:text-neutral-200">{selectedBatch.product_name || selectedBatch.productName}</strong> &bull; Nông trại: {selectedBatch.farm_name || selectedBatch.farmName}
              </p>
            </div>

            {/* Nút Xem QR Lô Tổng (Master Batch QR) */}
            <button
              type="button"
              onClick={() =>
                setActiveQrModal({
                  code: selectedBatch.batch_code,
                  title: `Mã Lô Tổng: ${selectedBatch.batch_code}`,
                  status: selectedBatch.status || 'IN_CHAIN',
                  isBatch: true,
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-bold shadow-sm hover:opacity-95 transition-all cursor-pointer"
            >
              <QrCode size={15} className="text-[#134E4A] dark:text-[#5EEAD4]" />
              <span>Xem mã QR Lô Tổng</span>
            </button>
          </div>

          {/* 4 Thẻ KPI Thống Kê Nhanh */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.015]">
              <span className="text-[11px] font-bold text-neutral-400 block uppercase tracking-wider">
                Tổng số tem đã cấp
              </span>
              <span className="text-xl font-mono font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-1 block">
                {itemsList.length} <span className="text-xs font-normal text-neutral-400">tem</span>
              </span>
            </div>

            <div className="p-4 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.04]">
              <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 block uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
                <span>Chưa bán (Active)</span>
              </span>
              <span className="text-xl font-mono font-bold text-emerald-600 dark:text-emerald-400 mt-1 block">
                {countActive} <span className="text-xs font-normal opacity-70">tem</span>
              </span>
            </div>

            <div className="p-4 rounded-lg border border-rose-500/20 bg-rose-500/[0.04]">
              <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 block uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500 inline-block"></span>
                <span>Đã bán (SEAL_VOID)</span>
              </span>
              <span className="text-xl font-mono font-bold text-rose-600 dark:text-rose-400 mt-1 block">
                {countSold} <span className="text-xs font-normal opacity-70">tem</span>
              </span>
            </div>

            <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15">
              <span className="text-[11px] font-bold text-[#134E4A] dark:text-[#5EEAD4] block uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#134E4A] dark:bg-[#1B6B5C] inline-block"></span>
                <span>Lượt quét thực tế</span>
              </span>
              <span className="text-xl font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] mt-1 block">
                {scanLogs.length} <span className="text-xs font-normal opacity-70">lượt</span>
              </span>
            </div>
          </div>

          {/* Bố Cục 2 Cột: Bảng Danh Sách Tem Con (Trái) & Nhật Ký Quét Mã (Phải) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-1">
            {/* CỘT TRÁI (7 COLS): BẢNG QUẢN LÝ TỪNG TEM CON */}
            <div className="lg:col-span-7 space-y-3">
              {/* Thanh Chuyển Tab: Chưa Bán vs Đã Bán */}
              <div className="flex items-center justify-between pb-1 border-b border-slate-200/90 dark:border-slate-800">
                <div className="inline-flex p-1 rounded-lg bg-slate-50 dark:bg-white/[0.04] text-xs font-bold gap-1">
                  <button
                    type="button"
                    onClick={() => setQrFilterTab('unsold')}
                    className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${qrFilterTab === 'unsold'
                        ? 'bg-white dark:bg-[#0F171A] text-[#134E4A] dark:text-[#5EEAD4] shadow-sm'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                      }`}
                  >
                    Mã chưa bán ({unsoldItems.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => setQrFilterTab('sold')}
                    className={`px-3.5 py-1.5 rounded-xl transition-all cursor-pointer ${qrFilterTab === 'sold'
                        ? 'bg-white dark:bg-[#0F171A] text-rose-600 dark:text-rose-400 shadow-sm'
                        : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                      }`}
                  >
                    Mã đã bán ({soldItems.length})
                  </button>
                </div>

                <span className="text-[11px] text-neutral-400">
                  {qrFilterTab === 'unsold' ? 'Đang lưu hành trên quầy kệ' : 'Đã thanh toán tại quầy POS'}
                </span>
              </div>

              {/* Nội dung danh sách tem theo tab đã chọn */}
              {qrFilterTab === 'unsold' ? (
                unsoldItems.length === 0 ? (
                  <div className="p-8 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800 text-center text-xs text-neutral-400">
                    Hiện không có mã tem nào chưa bán. Hãy nhập số lượng và bấm <strong>"Sinh tem QR kép"</strong> ở cột phải bên trên để tạo thêm tem!
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 overflow-hidden bg-white dark:bg-[#0F171A]">
                    <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                      {unsoldItems.map((item, idx) => {
                        const sCode = item.serial_code || item.serialCode;
                        return (
                          <div
                            key={sCode || idx}
                            className="p-3 hover:bg-slate-50 dark:hover:bg-white/[0.015] flex flex-wrap items-center justify-between gap-2.5 transition-colors"
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-5 text-[10px] font-mono text-neutral-400">
                                #{idx + 1}
                              </span>
                              <div>
                                <div className="font-mono text-xs font-bold text-neutral-900 dark:text-neutral-100">
                                  {sCode}
                                </div>
                                <div className="text-[11px] text-neutral-400 flex items-center gap-2 mt-0.5">
                                  <span>
                                    Quy cách: {Number(item.weight_kg ?? item.weightKg ?? 0) > 0 ? `${item.weight_kg ?? item.weightKg} kg` : 'Theo lô'}
                                  </span>
                                  <span>&bull;</span>
                                  <span className="font-semibold text-neutral-600 dark:text-neutral-400">
                                    {Number(item.price ?? selectedBatch?.unit_price ?? selectedBatch?.unitPrice ?? 0).toLocaleString('vi-VN')} đ
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="px-2.5 py-1 rounded-md text-[10.5px] font-extrabold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                                Chưa bán
                              </span>

                              {/* Nút Xem QR */}
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveQrModal({
                                    code: sCode,
                                    title: `Mã Tem Đơn Vị: ${sCode}`,
                                    status: 'ACTIVE',
                                    isBatch: false,
                                  })
                                }
                                title="Hiển thị mã QR để quét bằng điện thoại"
                                className="px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:bg-[#134E4A] dark:hover:bg-[#1B6B5C] hover:text-white hover:border-[#134E4A] dark:border-[#2E6F40] text-neutral-700 dark:text-neutral-200 text-xs font-bold shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                              >
                                <QrCode size={13} />
                                <span>Xem mã QR</span>
                              </button>

                              {/* Nút Mở Web Tra Cứu */}
                              <Link
                                to={`/trace/${encodeURIComponent(sCode)}?readonly=1`}
                                target="_blank"
                                rel="noreferrer"
                                title="Mở Cổng tra cứu trên tab mới của máy tính"
                                className="p-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:bg-[#134E4A]/10 dark:bg-[#1B6B5C]/10 text-neutral-500 hover:text-[#134E4A] dark:text-[#5EEAD4] transition-all"
                              >
                                <ExternalLink size={13} />
                              </Link>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : (
                soldItems.length === 0 ? (
                  <div className="p-8 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800 text-center text-xs text-neutral-400">
                    Chưa có mã tem nào được thanh toán. Khi thu ngân quét thanh toán mã qua <strong>Quầy POS Siêu Thị</strong>, sản phẩm sẽ tự động chuyển sang danh mục này.
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 overflow-hidden bg-white dark:bg-[#0F171A]">
                    <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800">
                      {soldItems.map((item, idx) => {
                        const sCode = item.serial_code || item.serialCode;
                        return (
                          <div
                            key={sCode || idx}
                            className="p-3 hover:bg-slate-50 dark:hover:bg-white/[0.015] flex flex-wrap items-center justify-between gap-2.5 transition-colors"
                          >
                            <div className="flex items-center gap-3">
                              <span className="w-5 text-[10px] font-mono text-neutral-400">
                                #{idx + 1}
                              </span>
                              <div>
                                <div className="font-mono text-xs font-bold text-neutral-500 line-through">
                                  {sCode}
                                </div>
                                <div className="text-[11px] text-neutral-400 flex items-center gap-2 mt-0.5">
                                  <span>Đã thanh toán POS</span>
                                  <span>&bull;</span>
                                  <span>
                                    Khay: {Number(item.weight_kg ?? item.weightKg ?? 0) > 0 ? `${item.weight_kg ?? item.weightKg} kg` : 'Theo lô'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <span className="px-2.5 py-1 rounded-md text-[10.5px] font-extrabold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                SEAL_VOID (Đã bán)
                              </span>

                              <button
                                type="button"
                                onClick={() =>
                                  setActiveQrModal({
                                    code: sCode,
                                    title: `Mã Tem Đơn Vị (Đã Bán): ${sCode}`,
                                    status: 'SEAL_VOID',
                                    isBatch: false,
                                  })
                                }
                                title="Hiển thị mã QR để quét bằng điện thoại"
                                className="px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:bg-rose-500 hover:text-white hover:border-rose-500 text-neutral-700 dark:text-neutral-200 text-xs font-bold shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                              >
                                <QrCode size={13} />
                                <span>Xem mã QR</span>
                              </button>

                              <Link
                                to={`/trace/${encodeURIComponent(sCode)}?readonly=1`}
                                target="_blank"
                                rel="noreferrer"
                                title="Mở Cổng tra cứu trên tab mới của máy tính"
                                className="p-1.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:bg-rose-500/10 text-neutral-500 hover:text-rose-600 transition-all"
                              >
                                <ExternalLink size={13} />
                              </Link>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              )}
            </div>

            {/* CỘT PHẢI (5 COLS): NHẬT KÝ QUÉT MÃ THỜI GIAN THỰC (SCAN AUDIT TRAIL) */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200/90 dark:border-slate-800">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                  <Clock size={13} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                  <span>Nhật ký quét mã tra cứu</span>
                </h4>
                <button
                  type="button"
                  onClick={() => fetchScanLogs(selectedBatch.batch_code)}
                  className="text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4] hover:underline cursor-pointer"
                >
                  {loadingScanLogs ? 'Đang tải...' : 'Làm mới'}
                </button>
              </div>

              <div className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] p-3 max-h-[380px] overflow-y-auto space-y-2">
                {scanLogs.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <div className="w-10 h-10 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center mx-auto">
                      <Clock size={18} />
                    </div>
                    <div className="text-xs font-bold text-neutral-600 dark:text-neutral-300">
                      Chưa có lượt quét nào
                    </div>
                    <p className="text-[11px] text-neutral-400 max-w-[220px] mx-auto leading-relaxed">
                      Nhật ký sẽ tự động ghi lại mỗi khi có khách hàng hoặc nhân viên quét mã QR của lô này.
                    </p>
                  </div>
                ) : (
                  scanLogs.map((log, lIdx) => {
                    const isWarn = Boolean(log.isWarning || String(log.statusAtScan).includes('VOID'));
                    const parsedLogDate = log.timestamp ? new Date(log.timestamp) : null;
                    const scanTime =
                      parsedLogDate && !Number.isNaN(parsedLogDate.getTime())
                        ? parsedLogDate.toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })
                        : 'Vừa xong';

                    return (
                      <div
                        key={lIdx}
                        className={`p-3 rounded-xl border text-xs transition-all ${isWarn
                            ? 'border-rose-500/20 bg-rose-500/[0.03]'
                            : 'border-emerald-500/20 bg-emerald-500/[0.02]'
                          }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-neutral-900 dark:text-neutral-100">
                            {log.scannedCode}
                          </span>
                          <span className="text-[11px] text-neutral-400 font-mono">
                            {scanTime}
                          </span>
                        </div>
                        <div className="text-xs text-neutral-600 dark:text-neutral-300 mt-1.5 flex items-center justify-between">
                          <span>{log.device || 'Trình duyệt điện thoại'}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full font-extrabold text-[10px] ${isWarn
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              }`}
                          >
                            {isWarn ? 'CẢNH BÁO: ĐÃ BÁN' : 'HỢP LỆ'}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-neutral-400 font-mono mt-1 flex items-center justify-between">
                          <span>IP: {log.clientIp || 'Chưa ghi nhận'}</span>
                          <span>Lần {log.scanCount || lIdx + 1}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL KHAI BÁO LÔ NÔNG SẢN MỚI */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800 p-6 sm:p-7 shadow-2xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Plus size={18} />
                </span>
                <div>
                  <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                    Khai Báo Lô Nông Sản Mới & Đúc Khối Genesis #0
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    Đăng ký lô hàng mới lên sổ cái Blockchain và niêm phong nguồn gốc điện tử
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-lg hover:bg-neutral-100 dark:hover:bg-white/5 text-neutral-400 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                await handleCreateBatch(e);
                setShowCreateModal(false);
              }}
              className="space-y-4"
            >
              {/* Chọn nhóm ngành hàng */}
              <div>
                <label className="text-xs font-bold text-neutral-500 block mb-2">
                  CHỌN NHÓM NGÀNH HÀNG THỰC PHẨM
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {foodCategories.map((cat) => (
                    <button
                      type="button"
                      key={cat.code}
                      onClick={() => setNewBatchCategory(cat.code)}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${newBatchCategory === cat.code
                          ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.08] dark:bg-[#1B6B5C]/[0.08] shadow-sm'
                          : 'border-slate-200/90 dark:border-slate-800 hover:bg-slate-50'
                        }`}
                    >
                      <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">{cat.name}</div>
                      <div className="text-[10px] font-mono text-[#134E4A] dark:text-[#5EEAD4]">{cat.temp}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Thông tin sản phẩm & Mã lô */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-neutral-500">
                      Mã định danh lô hàng (Batch Code) *
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const prefixes = {
                          VEG_FRUIT: 'LOT-VEG-2026-',
                          CHILLED_MEAT: 'LOT-MEAT-2026-',
                          FRESH_SEAFOOD: 'LOT-SEA-2026-',
                          DAIRY: 'LOT-DAIRY-2026-',
                          DEEP_FROZEN: 'LOT-FROZEN-2026-',
                          DELI_HOT: 'LOT-DELI-2026-',
                        };
                        const prefix = prefixes[newBatchCategory] || 'LOT-NEW-2026-';
                        const rand = Math.floor(100 + Math.random() * 900);
                        if (setNewBatchCode) {
                          setNewBatchCode(`${prefix}${rand}`);
                        }
                      }}
                      className="text-[11px] font-bold text-[#134E4A] dark:text-[#5EEAD4] hover:underline cursor-pointer flex items-center gap-1"
                    >
                      <Sparkles size={13} />
                      Tự sinh mã chuẩn
                    </button>
                  </div>
                  <input
                    type="text"
                    required
                    value={newBatchCode || ''}
                    onChange={(e) => setNewBatchCode && setNewBatchCode(e.target.value.toUpperCase())}
                    placeholder="Ví dụ: LOT-VEG-2026-999"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                  <span className="text-[10px] text-neutral-400 mt-1 block">
                    Định dạng khuyến nghị: LOT-[NGÀNH HÀNG]-[NĂM]-[SỐ HIỆU] (VD theo kịch bản: LOT-VEG-2026-999)
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1">Tên sản phẩm *</label>
                  <input
                    type="text"
                    required
                    value={newBatchName}
                    onChange={(e) => setNewBatchName(e.target.value)}
                    placeholder="Ví dụ: Xà Lách Thủy Canh VietGAP"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1">Cơ sở sản xuất / Nông trại *</label>
                  <input
                    type="text"
                    required
                    value={newBatchFarm}
                    onChange={(e) => setNewBatchFarm(e.target.value)}
                    placeholder="Tên nông trại..."
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1">Tổng khối lượng lô hàng (kg) *</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={newBatchWeight}
                    onChange={(e) => setNewBatchWeight(e.target.value)}
                    placeholder="VD: 500"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-neutral-500 block mb-1">Đơn giá bán lẻ / sản phẩm (VNĐ) *</label>
                  <input
                    type="number"
                    required
                    min={1000}
                    step={500}
                    value={newBatchPrice || ''}
                    onChange={(e) => setNewBatchPrice && setNewBatchPrice(e.target.value)}
                    placeholder="VD: 45000"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-neutral-500 block mb-1">Biển số xe điều phối (Tùy chọn)</label>
                  <input
                    type="text"
                    value={newBatchVehicle}
                    onChange={(e) => setNewBatchVehicle(e.target.value)}
                    placeholder="Để trống nếu chờ xe đến nhận"
                    className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-white/[0.02] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200/90 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-5 py-2.5 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-500 hover:bg-neutral-100 dark:hover:bg-white/5 cursor-pointer"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold shadow-md hover:brightness-105 cursor-pointer"
                >
                  Xác Nhận Khai Báo & Đúc Genesis #0
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <div className={`${CARD} space-y-5`}>
        <div className="flex items-center gap-2.5 pb-3 border-b border-slate-200/90 dark:border-slate-800">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Plus size={18} />
          </span>
          <div>
            <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
              Tạo lô hàng mới & Đúc khối khởi nguyên (Genesis Block #0)
            </h3>
            <p className="text-[11px] text-neutral-400">
              Nhập thông tin lô hàng mới hoàn toàn từ đầu để đăng ký lên sổ cái Blockchain
            </p>
          </div>
        </div>

        <form onSubmit={handleCreateBatch} className="space-y-4">
          <div>
            <label className="text-xs font-bold text-neutral-500 block mb-2">
              CHỌN NHÓM NGÀNH HÀNG THỰC PHẨM CHO LÔ MỚI
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {foodCategories.map((cat) => (
                <button
                  type="button"
                  key={cat.code}
                  onClick={() => setNewBatchCategory(cat.code)}
                  className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${newBatchCategory === cat.code
                      ? 'border-[#134E4A] dark:border-[#2E6F40] bg-[#134E4A]/[0.06] dark:bg-[#1B6B5C]/[0.06] shadow-sm'
                      : 'border-slate-200/90 dark:border-slate-800 hover:bg-slate-50'
                    }`}
                >
                  <div className="text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                    {cat.name}
                  </div>
                  <div className="text-[10.5px] font-mono text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">{cat.temp}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4">
            <div className="lg:col-span-1">
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-neutral-500">
                  Mã Lô Hàng *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const prefixes = {
                      VEG_FRUIT: 'LOT-VEG-2026-',
                      CHILLED_MEAT: 'LOT-MEAT-2026-',
                      FRESH_SEAFOOD: 'LOT-SEA-2026-',
                      DAIRY: 'LOT-DAIRY-2026-',
                      DEEP_FROZEN: 'LOT-FROZEN-2026-',
                      DELI_HOT: 'LOT-DELI-2026-',
                    };
                    const prefix = prefixes[newBatchCategory] || 'LOT-NEW-2026-';
                    const rand = Math.floor(100 + Math.random() * 900);
                    if (setNewBatchCode) {
                      setNewBatchCode(`${prefix}${rand}`);
                    }
                  }}
                  className="text-[10px] text-[#134E4A] dark:text-[#5EEAD4] hover:underline cursor-pointer font-bold flex items-center gap-0.5"
                  title="Tự động sinh mã chuẩn"
                >
                  <Sparkles size={11} />
                  Gợi ý
                </button>
              </div>
              <input
                type="text"
                required
                value={newBatchCode || ''}
                onChange={(e) => setNewBatchCode && setNewBatchCode(e.target.value.toUpperCase())}
                placeholder="VD: LOT-VEG-2026-999"
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                Tên sản phẩm *
              </label>
              <input
                type="text"
                required
                value={newBatchName}
                onChange={(e) => setNewBatchName(e.target.value)}
                placeholder="Nhập tên sản phẩm mới..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                Cơ sở sản xuất / Nông trại *
              </label>
              <input
                type="text"
                required
                value={newBatchFarm}
                onChange={(e) => setNewBatchFarm(e.target.value)}
                placeholder="Nhập tên nông trại / nhà máy..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                Tổng tải trọng xe (kg) *
              </label>
              <input
                type="number"
                required
                min={1}
                value={newBatchWeight}
                onChange={(e) => setNewBatchWeight(e.target.value)}
                placeholder="VD: 500"
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                Đơn giá bán lẻ (VNĐ) *
              </label>
              <input
                type="number"
                required
                min={1000}
                step={500}
                value={newBatchPrice || ''}
                onChange={(e) => setNewBatchPrice && setNewBatchPrice(e.target.value)}
                placeholder="VD: 45000"
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400 focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-neutral-500 block mb-1.5">
                Biển số xe (Tùy chọn)
              </label>
              <input
                type="text"
                value={newBatchVehicle}
                onChange={(e) => setNewBatchVehicle(e.target.value)}
                placeholder="Để trống nếu phân công sau..."
                className="w-full rounded-lg border border-slate-200/90 bg-slate-50 p-3 text-xs font-mono focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] dark:border-slate-800 dark:bg-white/[0.02]"
              />
            </div>
          </div>

          {/* Polymorphic Dynamic Attributes */}
          <div className="p-4 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-[#134E4A]/15 dark:border-[#2E6F40]/15 space-y-3">
            <div className="text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4]">
              Chỉ số kiểm nghiệm đặc thù ({newBatchCategory})
            </div>

            {newBatchCategory === 'VEG_FRUIT' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-neutral-400 block mb-1">
                    Độ ngọt BRIX (°Bx)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    value={newBatchPolyFields.brix}
                    onChange={(e) =>
                      setNewBatchPolyFields({ ...newBatchPolyFields, brix: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-400 block mb-1">
                    Dư lượng BVTV Neem (ppm)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={newBatchPolyFields.neemPpm}
                    onChange={(e) =>
                      setNewBatchPolyFields({ ...newBatchPolyFields, neemPpm: e.target.value })
                    }
                    className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                  />
                </div>
              </div>
            )}

            {newBatchCategory === 'CHILLED_MEAT' && (
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">
                  Độ pH thân thịt (Chuẩn 5.5 - 6.2)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={newBatchPolyFields.ph}
                  onChange={(e) =>
                    setNewBatchPolyFields({ ...newBatchPolyFields, ph: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            )}

            {newBatchCategory === 'FRESH_SEAFOOD' && (
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">
                  Hàm lượng Trimethylamine TMA (ppm)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={newBatchPolyFields.tmaPpm}
                  onChange={(e) =>
                    setNewBatchPolyFields({ ...newBatchPolyFields, tmaPpm: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            )}

            {newBatchCategory === 'DAIRY' && (
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">
                  Độ chua Acid Lactic (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={newBatchPolyFields.lacticAcidPct}
                  onChange={(e) =>
                    setNewBatchPolyFields({
                      ...newBatchPolyFields,
                      lacticAcidPct: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            )}

            {newBatchCategory === 'DEEP_FROZEN' && (
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">
                  Nhiệt độ tâm sản phẩm (°C)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={newBatchPolyFields.coreTemp}
                  onChange={(e) =>
                    setNewBatchPolyFields({ ...newBatchPolyFields, coreTemp: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            )}

            {newBatchCategory === 'DELI_HOT' && (
              <div>
                <label className="text-[11px] text-neutral-400 block mb-1">
                  Nhiệt độ chế biến chín (°C)
                </label>
                <input
                  type="number"
                  step="0.5"
                  value={newBatchPolyFields.cookingTemp}
                  onChange={(e) =>
                    setNewBatchPolyFields({
                      ...newBatchPolyFields,
                      cookingTemp: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-slate-200/90 bg-white p-2 text-xs font-mono dark:border-slate-800 dark:bg-[#0F171A]"
                />
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] p-3.5 text-xs font-extrabold text-white shadow-[0_10px_24px_rgba(19, 78, 74,0.30)] hover:brightness-105 transition-all cursor-pointer"
          >
            KHỞI TẠO LÔ HÀNG MỚI & ĐÚC KHỐI GENESIS (#0)
          </button>
        </form>
      </div>

      {activeQrModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="relative w-full max-w-sm rounded-xl bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            {/* Header Modal */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-extrabold text-[#1A1A1A] dark:text-[#F5F5F5]">
                  Mã QR Truy Xuất Nguồn Gốc
                </h3>
                <span className="text-[11px] text-neutral-400 font-mono">
                  {activeQrModal.code}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveQrModal(null);
                  setCopiedUrl(false);
                }}
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-white/10 text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Trạng thái niêm phong */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-500">Trạng thái tem:</span>
              <span
                className={`px-2.5 py-0.5 rounded-md text-[10.5px] font-extrabold ${String(activeQrModal.status).includes('SOLD') || String(activeQrModal.status).includes('VOID')
                    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  }`}
              >
                {String(activeQrModal.status).includes('SOLD') || String(activeQrModal.status).includes('VOID')
                  ? 'Đã thanh toán (SEAL_VOID)'
                  : 'Đang lưu hành (Chưa bán)'}
              </span>
            </div>

            {/* Khung Hiển Thị Mã QR Thật 100% Vẽ Bằng QRCodeSVG */}
            <div className="p-4 bg-white rounded-lg border border-neutral-200 dark:border-neutral-800 shadow-sm flex flex-col items-center justify-center">
              <QRCodeSVG
                value={buildQrUrl(activeQrModal.code)}
                size={210}
                level="H"
                includeMargin={true}
              />
              <span className="mt-2 text-[10.5px] font-mono text-neutral-500 font-semibold break-all text-center">
                {activeQrModal.code}
              </span>
            </div>

            {/* Cấu hình IP / Domain máy chủ */}
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-[11px] text-neutral-500">
                <span>Chọn kênh kết nối cho điện thoại quét:</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const localUrl = currentOriginHost || (typeof window !== 'undefined' ? window.location.origin : '');
                    setLanIp(localUrl);
                    try { localStorage.setItem('smartchain_custom_host', localUrl); } catch (e) { }
                  }}
                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-bold border transition-all cursor-pointer text-center ${!lanIp.includes('trycloudflare.com')
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 shadow-sm'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700'
                    }`}
                  title="Dành cho thiết bị kết nối cùng mạng Wi-Fi / Origin hiện tại"
                >
                  📡 Mạng LAN / Nội bộ
                </button>

                <button
                  type="button"
                  onClick={() => {
                    fetch('/active_tunnel.json?t=' + Date.now())
                      .then((res) => (res.ok ? res.json() : null))
                      .then((data) => {
                        if (data && data.tunnelUrl) {
                          setLanIp(data.tunnelUrl);
                          try { localStorage.setItem('smartchain_custom_host', data.tunnelUrl); } catch (e) { }
                        }
                      })
                      .catch(() => { });
                  }}
                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-bold border transition-all cursor-pointer text-center ${lanIp.includes('trycloudflare.com')
                      ? 'bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] border-slate-200 dark:border-slate-700 shadow-sm'
                      : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 border-neutral-200 dark:border-neutral-700'
                    }`}
                  title="Đồng bộ link Cloudflare Tunnel đang hoạt động từ /active_tunnel.json"
                >
                  ☁️ Đồng bộ Cloudflare
                </button>
              </div>

              <input
                type="text"
                value={lanIp}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  setLanIp(val);
                  try { localStorage.setItem('smartchain_custom_host', val); } catch (err) { }
                }}
                placeholder="https://...trycloudflare.com hoặc 172.16.85.51"
                className="w-full rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-white/[0.02] px-3 py-1.5 font-mono text-xs font-bold text-[#134E4A] dark:text-[#5EEAD4] focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
              />
              <div className="text-[10.5px] text-neutral-400 leading-tight">
                Liên kết mã hóa: <span className="font-mono text-neutral-600 dark:text-neutral-300 break-all">{buildQrUrl(activeQrModal.code)}</span>
              </div>
            </div>

            {/* Nút Hành Động */}
            <div className="flex gap-2 pt-2 border-t border-slate-200/90 dark:border-slate-800">
              <button
                type="button"
                onClick={() => copyQrLink(buildQrUrl(activeQrModal.code))}
                className="flex-1 py-2 px-3 rounded-xl border border-slate-200/90 dark:border-slate-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-white/5 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedUrl ? <CheckCircle size={14} className="text-emerald-500" /> : <Copy size={14} />}
                <span>{copiedUrl ? 'Đã sao chép' : 'Sao chép liên kết'}</span>
              </button>

              <Link
                to={`/trace/${encodeURIComponent(activeQrModal.code)}?readonly=1`}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2 px-3 rounded-xl bg-[#134E4A] dark:bg-[#1B6B5C] text-white text-xs font-bold hover:brightness-105 transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <span>Mở Cổng tra cứu</span>
                <ExternalLink size={13} />
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
