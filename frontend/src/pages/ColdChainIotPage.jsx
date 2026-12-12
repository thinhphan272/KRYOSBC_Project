import React, { useState, useEffect, useCallback } from 'react';
import {
  MapPin,
  Activity,
  Cpu,
  Repeat,
  Power,
  Truck,
  CheckCircle,
  Clock,
  AlertTriangle,
  Box,
  Search,
  Copy,
  X,
  ShieldCheck,
  Unlock,
  Lock,
  ChevronLeft,
  ChevronRight,
  Wifi,
  WifiOff,
  Thermometer,
} from '../components/MomentumIcons';
import {
  VietnamColdChainMap,
  DualAxisTelemetryChart,
  getRouteForBatch,
  getInterpolatedPosition,
} from '../components/ColdChainWidgets';
import {
  fetchDriverTrips,
  resetDriverTrip,
  assignBatchToDriver,
  revokeBatchAssignment,
  respondToBatchAssignment,
  requestDoorOpen,
  approveDoorOpen,
  openTruckDoor,
  sendRelayCommand,
} from '../services/api';

export default function ColdChainIotPage({
  latestTelemetry,
  selectedBatch,
  selectedProfile,
  telemetryList = [],
  blockchainVerification = null,
  isDark,
  currentTemp = null,
  currentHumidity = null,
  currentGas = null,
  tempStatusText = 'An toàn',
  relayState,
  handleToggleRelay,
  handleOtaSync,
  handleStartDriverTrip,
  handleCompleteDriverTrip,
  currentUser,
  batches = [],
  onSelectBatch,
  refreshCoreData,
  enterpriseUsersList = [],
  setSystemAlert,
  section = 'all',
  onNavigateDashboard,
}) {
  const showDashboard = section === 'all' || section === 'dashboard';
  const showOrders = section === 'all' || section === 'orders';
  const showHistory = section === 'all' || section === 'history';
  const CARD =
    'rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-5 sm:p-6 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85';

  const [tripData, setTripData] = useState(null);
  const [loadingTrips, setLoadingTrips] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // Bộ đếm chu kỳ 500ms để nội suy tọa độ GPS xe chạy nhanh và mượt trên bản đồ
  const [transitTick, setTransitTick] = useState(0);

  // Bộ lọc tìm kiếm & phân trang lịch sử chuyến xe (10 chuyến / 1 trang)
  const [tripSearchQuery, setTripSearchQuery] = useState('');
  const [tripPage, setTripPage] = useState(1);
  const TRIPS_PER_PAGE = 10;

  // Modal xem thông tin chi tiết lịch sử chuyến xe
  const [selectedTripDetail, setSelectedTripDetail] = useState(null);
  const [copiedTx, setCopiedTx] = useState(false);

  // State điều phối giao lô hàng của Admin
  const [selectedDriverToAssign, setSelectedDriverToAssign] = useState('');

  // State Modal Mở cửa thùng xe & Xin lệnh mở cửa khẩn cấp
  const [showDoorModal, setShowDoorModal] = useState(false);
  const [doorOpenReason, setDoorOpenReason] = useState('');
  const [doorSubmitting, setDoorSubmitting] = useState(false);

  // Bộ đếm ngược 20 giây giữ giao diện sau khi bàn giao lô hàng xong trước khi chuyển về "Chưa chọn lô hàng"
  const [postDeliveryCountdown, setPostDeliveryCountdown] = useState(null);
  const deliveredCountdownBatchRef = React.useRef(null);

  // State mô phỏng mất kết nối mạng 4G/WiFi (Store-and-Forward Offline Buffering)
  const [isSimulatedOffline, setIsSimulatedOffline] = useState(false);

  const extractPlate = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s.toUpperCase().includes('CHƯA')) return '';
    const m = s.match(/\b\d{2}[A-Z]-?\d{3,5}(?:\.\d{2})?\b/i);
    if (m) return m[0].toUpperCase();
    return s.replace(/^Xe\s*(?:tải\s*lạnh|đông\s*lạnh|lạnh|tải)?\s*/i, '').trim().toUpperCase();
  };

  useEffect(() => {
    setIsSimulatedOffline(false);
  }, [selectedBatch?.batch_code]);

  useEffect(() => {
    const onEsc = (e) => {
      if (e.key === 'Escape') {
        setShowDoorModal(false);
        setSelectedTripDetail(null);
      }
    };
    if (showDoorModal || selectedTripDetail) {
      window.addEventListener('keydown', onEsc);
      return () => window.removeEventListener('keydown', onEsc);
    }
  }, [showDoorModal, selectedTripDetail]);

  const handleToggleOfflineMode = async () => {
    if (!isTripRunning) return;
    const nextState = !isSimulatedOffline;
    setIsSimulatedOffline(nextState);
    const action = nextState ? 'SIMULATE_OFFLINE' : 'SIMULATE_ONLINE';
    const reason = nextState ? 'Mô phỏng xe đi vào vùng mất sóng 4G/WiFi (Đèo/Hầm)' : 'Xe ra khỏi vùng mất sóng, khôi phục mạng';
    const targetDevId = batchTransport?.iot_device_id || latestTelemetry?.device_id || '';
    if (!targetDevId) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: 'Chưa xác định được thiết bị IoT (device_id) gắn trên chuyến xe hiện tại!',
        });
      }
      setIsSimulatedOffline(!nextState);
      return;
    }
    try {
      await sendRelayCommand(targetDevId, action, reason);
      if (setSystemAlert) {
        setSystemAlert({
          type: nextState ? 'warning' : 'success',
          message: nextState
            ? 'ĐÃ KÍCH HOẠT CHẾ ĐỘ MẤT MẠNG 4G: Thiết bị IoT tự động chuyển sang lưu trữ cục bộ vào bộ đệm Flash (Store-and-Forward). Dàn lạnh rơ-le vẫn tiếp tục bảo vệ hàng tự động tại biên.'
            : 'ĐÃ KHÔI PHỤC KẾT NỐI 4G: Thiết bị IoT đang đồng bộ toàn bộ các bản ghi đệm lên HiveMQ, Cassandra và Blockchain.',
        });
      }
    } catch (err) {
      console.warn('Lỗi điều khiển chế độ mất mạng:', err.message);
    }
  };

  // Phân biệt vai trò: ADMIN (Giám sát & Điều phối) vs LOGISTICS_DRIVER (Tài xế vận chuyển)
  const isAdmin = currentUser?.role === 'ADMIN';
  const isDriver = currentUser?.role === 'LOGISTICS_DRIVER';
  const hasSelectedBatch = Boolean(selectedBatch && selectedBatch.batch_code);

  // Danh sách tài xế phục vụ Admin phân công lô hàng (nạp trực tiếp từ MySQL)
  const driverRoster = React.useMemo(() => {
    return (enterpriseUsersList || [])
      .filter((u) => u.role === 'LOGISTICS_DRIVER' || u.role?.roleName === 'LOGISTICS_DRIVER')
      .map((u) => {
        const parsedPlate = extractPlate(u.assignedEntity);
        return {
          username: u.username,
          fullName: u.fullName || u.username,
          vehiclePlate: parsedPlate || 'CHƯA GÁN XE',
          rawVehiclePlate: parsedPlate,
        };
      });
  }, [enterpriseUsersList]);

  useEffect(() => {
    if (driverRoster.length > 0 && !driverRoster.some((d) => d.username === selectedDriverToAssign)) {
      setSelectedDriverToAssign(driverRoster[0].username);
    }
  }, [driverRoster, selectedDriverToAssign]);

  // Lấy dữ liệu vận chuyển đã gán trong thông tin lô hàng
  const batchTransport = selectedBatch?.transportJourney || selectedBatch?.transport_journey || {};
  const assignedDriverRaw =
    batchTransport.driver_name ||
    selectedBatch?.transport_driver_name ||
    selectedBatch?.driver_name ||
    '';
  const assignedPlateRaw =
    batchTransport.vehicle_plate ||
    selectedBatch?.transport_vehicle_plate ||
    selectedBatch?.vehicle_plate ||
    selectedBatch?.vehiclePlate ||
    '';

  const isBatchAssigned = Boolean(
    hasSelectedBatch &&
    ((assignedPlateRaw &&
      assignedPlateRaw.trim() !== '' &&
      !assignedPlateRaw.toUpperCase().includes('CHƯA')) ||
      (assignedDriverRaw &&
        assignedDriverRaw.trim() !== '' &&
        !assignedDriverRaw.toLowerCase().includes('chưa')))
  );

  const isPendingDriverAcceptance =
    hasSelectedBatch && isBatchAssigned && selectedBatch?.status === 'ASSIGNED_PENDING';

  // Tên tài xế và biển số xe hiển thị chuẩn xác
  let displayDriverName = 'Chưa chọn lô hàng';
  let displayPlate = 'Chưa chọn lô hàng';

  if (hasSelectedBatch) {
    if (isBatchAssigned) {
      const rawDriver =
        assignedDriverRaw ||
        (isDriver ? currentUser?.fullName || currentUser?.username : 'Tài xế phụ trách');
      displayDriverName = rawDriver.replace(/\s*\(Tài xế[^)]*\)/i, '').trim();
      displayPlate = (assignedPlateRaw || 'CHƯA GÁN XE').toUpperCase();
    } else {
      displayDriverName = 'Chưa có tài xế nhận lô hàng';
      displayPlate = 'CHƯA GÁN XE';
    }
  }

  // Trạng thái cửa thùng xe, xác nhận bốc xếp trước khi chạy & khóa cửa sau bàn giao
  const isDoorOpen = Boolean(
    batchTransport.door_open ||
    (hasSelectedBatch && isBatchAssigned && latestTelemetry?.door_open)
  );
  const isLoadingConfirmed = Boolean(batchTransport.loading_confirmed);
  const isDoorLockedAfterDelivery = Boolean(batchTransport.door_locked_after_delivery);
  const doorRequestStatus = batchTransport.door_request_status || 'NONE';
  const doorRequestReason = batchTransport.door_request_reason || '';

  // Tải dữ liệu lịch sử chuyến xe
  const loadTrips = () => {
    setLoadingTrips(true);
    const myPlate = extractPlate(currentUser?.assignedEntity);
    const vehicleQuery = isAdmin
      ? 'all'
      : myPlate || (isBatchAssigned && displayPlate !== 'CHƯA GÁN XE' ? displayPlate : 'all');

    fetchDriverTrips(vehicleQuery)
      .then((data) => {
        if (data) setTripData(data);
      })
      .catch((err) => console.warn('Lỗi tải lịch sử chuyến xe:', err.message))
      .finally(() => setLoadingTrips(false));
  };

  useEffect(() => {
    loadTrips();
  }, [selectedBatch?.batch_code, selectedBatch?.status, isAdmin]);

  // Trạng thái hành trình lô hàng
  const rawStatus = String(selectedBatch?.status || 'CREATED').toUpperCase();
  const isRecalled = rawStatus.includes('RECALL') || rawStatus === 'QC_REJECTED';
  const isTripRunning = hasSelectedBatch && isBatchAssigned && rawStatus === 'IN_TRANSIT' && !isRecalled;
  const isTripDelivered =
    hasSelectedBatch &&
    isBatchAssigned &&
    ['ARRIVED_AT_STORE', 'DELIVERED', 'QC_ACCEPTED', 'ON_SHELF', 'SOLD'].includes(rawStatus) &&
    !isRecalled;
  const isReady =
    hasSelectedBatch &&
    isBatchAssigned &&
    !isPendingDriverAcceptance &&
    !isTripRunning &&
    !isTripDelivered &&
    !isRecalled;

  // Lấy dữ liệu tuyến đường đa dạng theo lô hàng được chọn
  const currentRoute = getRouteForBatch(selectedBatch?.batch_code, selectedBatch);
  const totalKm = currentRoute.totalKm || 0;

  const isAssignedToCurrentDriver = React.useCallback(
    (b) => {
      if (!isDriver) return true;
      const tj = b?.transportJourney || b?.transport_journey || {};
      const drvUsername = String(tj.driver_username || b?.driver_username || '').toLowerCase().trim();
      const drvName = String(tj.driver_name || b?.transport_driver_name || b?.driver_name || '').toLowerCase().trim();
      const drvPlate = String(tj.vehicle_plate || b?.transport_vehicle_plate || b?.vehicle_plate || '').toUpperCase().trim();
      const myUsername = String(currentUser?.username || '').toLowerCase().trim();
      const myName = String(currentUser?.fullName || currentUser?.username || '').toLowerCase().trim();
      const myPlate = extractPlate(currentUser?.assignedEntity);
      return Boolean(
        (myUsername && drvUsername && drvUsername === myUsername) ||
        (myName && drvName && (drvName.includes(myName) || myName.includes(drvName))) ||
        (myPlate && drvPlate && (drvPlate.includes(myPlate) || myPlate.includes(drvPlate)))
      );
    },
    [isDriver, currentUser]
  );

  // Các lô hàng thuộc quyền của tài xế đang đăng nhập (Chờ nhận + Đã nhận trong hàng đợi)
  const myPendingBatches = React.useMemo(() => {
    if (!isDriver) return [];
    return (batches || []).filter((b) => b.status === 'ASSIGNED_PENDING' && isAssignedToCurrentDriver(b));
  }, [batches, isDriver, isAssignedToCurrentDriver]);

  const myAcceptedActiveBatches = React.useMemo(() => {
    if (!isDriver) return [];
    return (batches || []).filter(
      (b) => (b.status === 'READY_FOR_PICKUP' || b.status === 'IN_TRANSIT') && isAssignedToCurrentDriver(b)
    );
  }, [batches, isDriver, isAssignedToCurrentDriver]);

  // Quy tắc Đơn nhiệm: 1 tài xế chỉ được chở 1 lô hàng cùng lúc
  const runningBatch = (batches || []).find((b) => {
    if (b.status !== 'IN_TRANSIT') return false;
    if (!isDriver) return false;
    const bTrans = b.transportJourney || b.transport_journey || {};
    const bDriver = (
      bTrans.driver_name ||
      b.transport_driver_name ||
      b.driver_name ||
      ''
    ).toLowerCase();
    const bPlate = (
      bTrans.vehicle_plate ||
      b.transport_vehicle_plate ||
      b.vehicle_plate ||
      b.vehiclePlate ||
      ''
    ).toUpperCase();
    const myName = (currentUser?.fullName || currentUser?.username || '').toLowerCase();
    const myPlate = extractPlate(currentUser?.assignedEntity);
    return (
      (bDriver && myName && (bDriver.includes(myName) || myName.includes(bDriver))) ||
      (bPlate && myPlate && (bPlate.includes(myPlate) || myPlate.includes(bPlate)))
    );
  });
  const isAnotherBatchRunning = Boolean(
    isDriver && runningBatch && runningBatch.batch_code !== selectedBatch?.batch_code
  );

  // Bộ đếm 500ms để nội suy tọa độ GPS xe chạy nhanh và mượt trên bản đồ
  useEffect(() => {
    if (!isTripRunning) return;
    const interval = setInterval(() => {
      setTransitTick((t) => t + 1);
    }, 500);
    return () => clearInterval(interval);
  }, [isTripRunning]);

  // Lắng nghe sự kiện đồng bộ trạng thái từ WebSocket
  useEffect(() => {
    const handleStatusSync = () => {
      loadTrips();
      if (refreshCoreData) refreshCoreData();
    };
    window.addEventListener('batch-status-changed', handleStatusSync);
    return () => window.removeEventListener('batch-status-changed', handleStatusSync);
  }, []);

  // Đồng bộ thời lượng di chuyển tỷ lệ thuận theo quãng đường thực tế (khớp với Backend)
  const backendEstDuration = Number(batchTransport?.estimated_duration_ms || 0);
  const TRIP_DURATION_MS = backendEstDuration > 0
    ? backendEstDuration
    : Math.max(60000, Math.min(900000, Math.round((Number(totalKm) || 60) * 1500)));
  const batchCodeKey = selectedBatch?.batch_code || 'NONE';

  // Đóng thông báo hoàn tất bàn giao và tự động chuyển sang lô tiếp theo trong hàng đợi
  const handleDismissPostDelivery = useCallback(() => {
    const finishedBatchCode = selectedBatch?.batch_code;
    if (finishedBatchCode) {
      try {
        sessionStorage.setItem(`dismissed_delivery_${finishedBatchCode}`, 'true');
        localStorage.removeItem('smartchain_selected_batch_code');
      } catch (e) { }
    }
    setPostDeliveryCountdown(null);
    deliveredCountdownBatchRef.current = finishedBatchCode;

    if (finishedBatchCode && isDoorOpen) {
      openTruckDoor({
        batchCode: finishedBatchCode,
        action: 'CLOSE',
        driverName: displayDriverName,
        vehiclePlate: displayPlate,
      }).catch(() => { });
    }

    // Tự động tìm lô tiếp theo trong danh sách lô hàng của tài xế (lô chờ chạy / đang vận chuyển)
    const nextPending = batches.find(
      (b) =>
        b.batch_code !== finishedBatchCode &&
        ['READY_FOR_PICKUP', 'ASSIGNED_PENDING', 'IN_TRANSIT'].includes(b.status) &&
        isAssignedToCurrentDriver(b)
    );

    if (nextPending && onSelectBatch) {
      onSelectBatch(nextPending);
      if (setSystemAlert) {
        setSystemAlert({
          type: 'success',
          message: `Đã hoàn tất bàn giao lô ${finishedBatchCode}. Đã tự động chuyển sang lô tiếp theo: ${nextPending.batch_code} (${nextPending.product_name})!`,
        });
      }
    } else {
      if (onSelectBatch) {
        onSelectBatch(null);
      }
      if (setSystemAlert && finishedBatchCode) {
        setSystemAlert({
          type: 'success',
          message: `Lô hàng ${finishedBatchCode} đã hoàn tất bàn giao. Giao diện đã chuyển về trạng thái "Chưa chọn lô hàng" — bạn có thể chọn lô tiếp theo trong danh sách bên dưới!`,
        });
      }
    }

    if (refreshCoreData) {
      refreshCoreData();
    }
  }, [selectedBatch?.batch_code, isDoorOpen, displayDriverName, displayPlate, batches, onSelectBatch, setSystemAlert, refreshCoreData]);

  // Tự động đếm ngược 20 giây sau khi tài xế hoàn thành bàn giao lô hàng
  useEffect(() => {
    if (!isDriver) {
      if (postDeliveryCountdown !== null) setPostDeliveryCountdown(null);
      return;
    }
    if (!hasSelectedBatch || !isTripDelivered) {
      if (postDeliveryCountdown !== null) setPostDeliveryCountdown(null);
      return;
    }
    // Nếu lô này đã từng được đóng / xác nhận bàn giao trong phiên làm việc, không bao giờ hiện lại countdown
    if (sessionStorage.getItem(`dismissed_delivery_${selectedBatch.batch_code}`) === 'true') {
      if (postDeliveryCountdown !== null) setPostDeliveryCountdown(null);
      deliveredCountdownBatchRef.current = selectedBatch.batch_code;
      return;
    }
    if (deliveredCountdownBatchRef.current !== selectedBatch.batch_code) {
      deliveredCountdownBatchRef.current = selectedBatch.batch_code;
      setPostDeliveryCountdown(20);
    }
  }, [isDriver, hasSelectedBatch, isTripDelivered, selectedBatch?.batch_code]);

  useEffect(() => {
    if (postDeliveryCountdown === null) return;
    if (postDeliveryCountdown <= 0) {
      handleDismissPostDelivery();
      return;
    }
    const timer = setTimeout(() => {
      setPostDeliveryCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [postDeliveryCountdown, handleDismissPostDelivery]);

  let tripProgress = 0;
  if (isTripRunning && hasSelectedBatch) {
    const serverDepartedStr = batchTransport?.departed_at || selectedBatch?.departed_at || '';
    const parsedServerTs = serverDepartedStr ? Date.parse(serverDepartedStr) : NaN;
    let startTs = !Number.isNaN(parsedServerTs) && parsedServerTs > 0
      ? parsedServerTs
      : Number(localStorage.getItem(`trip_start_${batchCodeKey}`));
    if (!startTs || isNaN(startTs)) {
      startTs = Date.now();
    }
    try {
      localStorage.setItem(`trip_start_${batchCodeKey}`, startTs.toString());
    } catch (e) { }
    const elapsed = Math.max(0, Date.now() - startTs);
    tripProgress = Math.min(1.0, elapsed / TRIP_DURATION_MS);
  } else if (isTripDelivered) {
    tripProgress = 1.0;
  } else {
    tripProgress = 0.0;
    if (hasSelectedBatch && localStorage.getItem(`trip_start_${batchCodeKey}`)) {
      localStorage.removeItem(`trip_start_${batchCodeKey}`);
    }
  }

  const isAtDestination = isTripDelivered || (isTripRunning && tripProgress >= 1.0);
  const routeCoords = currentRoute.checkpoints.map((cp) => cp.coords);
  const destCoords = routeCoords[routeCoords.length - 1];
  const originCoords = routeCoords[0];

  let drivenKm = 0;
  let remainingKm = totalKm;
  let remainingPercent = 100;
  let currentLat = originCoords[0];
  let currentLng = originCoords[1];
  let statusDistanceText = 'Chưa xuất bến (Đang đỗ tại điểm xuất phát)';

  if (!hasSelectedBatch) {
    statusDistanceText = 'Chưa chọn lô hàng';
  } else if (isRecalled) {
    statusDistanceText = 'Đã ban hành lệnh thu hồi khẩn cấp — Niêm phong phương tiện & dừng lưu thông';
  } else if (!isBatchAssigned) {
    statusDistanceText = 'Lô hàng đang lưu kho, chưa phân công tài xế nhận';
  } else if (isPendingDriverAcceptance) {
    statusDistanceText = 'Đã phân công cho tài xế • Đang chờ tài xế bấm Nhận lô';
  } else if (isTripDelivered) {
    drivenKm = totalKm;
    remainingKm = 0;
    remainingPercent = 0;
    currentLat = destCoords[0];
    currentLng = destCoords[1];
    statusDistanceText = 'Đã hoàn thành toàn bộ hành trình & Bàn giao xong';
  } else if (isTripRunning) {
    drivenKm = Math.round(totalKm * tripProgress);
    remainingKm = Math.max(0, totalKm - drivenKm);
    remainingPercent = Math.max(0, Math.round((remainingKm / totalKm) * 100));

    const hasRealGps =
      latestTelemetry?.latitude != null &&
      latestTelemetry?.longitude != null &&
      Number.isFinite(Number(latestTelemetry.latitude)) &&
      Number.isFinite(Number(latestTelemetry.longitude)) &&
      Number(latestTelemetry.latitude) !== 0 &&
      Number(latestTelemetry.longitude) !== 0;

    if (hasRealGps) {
      currentLat = Number(latestTelemetry.latitude);
      currentLng = Number(latestTelemetry.longitude);
    } else {
      const [iLat, iLng] = getInterpolatedPosition(routeCoords, tripProgress);
      currentLat = iLat;
      currentLng = iLng;
    }

    const numCp = currentRoute.checkpoints.length;
    const cpIdx = Math.min(Math.floor(tripProgress * (numCp - 1)), numCp - 1);
    const curCp = currentRoute.checkpoints[cpIdx];

    if (tripProgress >= 1.0) {
      statusDistanceText = `Xe đã tới điểm đích: ${currentRoute.checkpoints[numCp - 1].name} (Có thể mở cửa xe & xác nhận hoàn thành)`;
    } else {
      statusDistanceText = `Đang di chuyển: Gần ${curCp.name} (Cách điểm đích ${remainingKm} km)`;
    }
  }

  // Xử lý Admin giao lô cho tài xế
  const handleAdminAssignBatch = async () => {
    if (!hasSelectedBatch) return;
    const targetDriver =
      driverRoster.find((d) => d.username === selectedDriverToAssign) || driverRoster[0];
    if (!targetDriver) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: 'Chưa có tài khoản tài xế nào được tải từ CSDL MySQL để phân công.',
        });
      }
      return;
    }
    setActionLoading(true);
    try {
      const res = await assignBatchToDriver({
        batchCode: selectedBatch.batch_code,
        driverUsername: targetDriver.username,
        driverName: targetDriver.fullName,
        vehiclePlate: targetDriver.rawVehiclePlate || '',
      });
      if (setSystemAlert) {
        setSystemAlert({
          type: 'success',
          message:
            res.message ||
            `Đã giao lô ${selectedBatch.batch_code} cho tài xế ${targetDriver.fullName} (${targetDriver.vehiclePlate})!`,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi khi giao lô cho tài xế!',
        });
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý Admin thu hồi phân công lô hàng
  const handleAdminRevokeBatch = async () => {
    if (!hasSelectedBatch) return;
    setActionLoading(true);
    try {
      const res = await revokeBatchAssignment(selectedBatch.batch_code);
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: res.message || `Đã thu hồi phân công lô ${selectedBatch.batch_code}!`,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Không thể thu hồi phân công!',
        });
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý Tài xế Nhận hoặc Từ chối lô hàng
  const handleDriverRespondBatch = async (batchCode, decision) => {
    setActionLoading(true);
    try {
      const myPlate = extractPlate(currentUser?.assignedEntity) || (displayPlate !== 'CHƯA GÁN XE' ? displayPlate : '');
      const res = await respondToBatchAssignment({
        batchCode,
        decision,
        driverName: currentUser?.fullName || currentUser?.username,
        vehiclePlate: myPlate,
      });
      if (setSystemAlert) {
        setSystemAlert({
          type: decision === 'ACCEPT' ? 'success' : 'warning',
          message: res.message,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi xử lý nhận lô hàng!',
        });
      }
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý khởi hành chuyến xe (Bắt buộc phải mở cửa xác nhận bốc hàng & đóng cửa thùng xe trước khi chạy)
  const handleStart = async () => {
    if (!hasSelectedBatch) return;
    if (isAnotherBatchRunning) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: `Quy tắc đơn nhiệm: Bạn đang vận chuyển lô ${runningBatch.batch_code}. Vui lòng hoàn thành chuyến xe hiện tại trước!`,
        });
      }
      return;
    }
    if (!isLoadingConfirmed || isDoorOpen) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: isDoorOpen
            ? 'Cửa thùng xe đang mở! Vui lòng nhấn "Xác nhận vận chuyển & Đóng cửa thùng xe" trước khi bắt đầu chuyến xe!'
            : 'Ràng buộc an toàn trước giờ khởi hành: Vui lòng bấm "Mở cửa thùng xe", xác nhận bốc xếp lô hàng và đóng kín cửa thùng trước khi bắt đầu chuyến xe!',
        });
      }
      setShowDoorModal(true);
      return;
    }
    setActionLoading(true);
    try {
      localStorage.setItem(`trip_start_${batchCodeKey}`, Date.now().toString());
      if (handleStartDriverTrip) {
        await handleStartDriverTrip(selectedBatch.batch_code);
      }
      if (handleOtaSync) {
        handleOtaSync();
      }
      loadTrips();
    } finally {
      setActionLoading(false);
    }
  };

  // Xử lý hoàn thành chuyến xe (Chỉ đếm ngược khi API xác nhận bàn giao thành công)
  const handleComplete = async () => {
    if (!hasSelectedBatch || !isAtDestination || actionLoading) return;
    setActionLoading(true);
    try {
      const res = handleCompleteDriverTrip
        ? await handleCompleteDriverTrip(selectedBatch.batch_code)
        : null;
      if (!res) return;
      localStorage.removeItem(`trip_start_${batchCodeKey}`);
      try {
        sessionStorage.removeItem(`dismissed_delivery_${selectedBatch.batch_code}`);
      } catch (e) { }
      deliveredCountdownBatchRef.current = selectedBatch.batch_code;
      setPostDeliveryCountdown(20);
      if (res?.tripHistory) {
        setTripData((prev) => ({
          ...prev,
          tripHistory: res.tripHistory,
        }));
      }
      loadTrips();
    } finally {
      setActionLoading(false);
    }
  };

  // Đặt lại chuyến xe về trạng thái chờ khởi hành
  const handleReset = async () => {
    if (!hasSelectedBatch) return;
    setActionLoading(true);
    try {
      localStorage.removeItem(`trip_start_${batchCodeKey}`);
      try {
        sessionStorage.removeItem(`dismissed_delivery_${selectedBatch.batch_code}`);
      } catch (e) { }
      deliveredCountdownBatchRef.current = null;
      setPostDeliveryCountdown(null);
      await resetDriverTrip(selectedBatch.batch_code);
      loadTrips();
      if (refreshCoreData) await refreshCoreData();
    } catch (e) {
      console.warn('Lỗi reset:', e);
    } finally {
      setActionLoading(false);
    }
  };

  // Xác nhận đã bốc xếp lô hàng lên xe và đóng kín cửa thùng xe trước khi khởi hành
  const handleConfirmLoadingAndCloseDoor = async () => {
    if (!hasSelectedBatch) return;
    setDoorSubmitting(true);
    try {
      const res = await openTruckDoor({
        batchCode: selectedBatch.batch_code,
        action: 'CONFIRM_LOADING_AND_CLOSE',
        driverName: displayDriverName,
        vehiclePlate: displayPlate,
      });
      setShowDoorModal(false);
      if (setSystemAlert) {
        setSystemAlert({
          type: 'success',
          message:
            res.message ||
            `Đã xác nhận bốc xếp lô ${selectedBatch.batch_code} và đóng kín cửa thùng xe. Bạn có thể bấm "Bắt đầu chuyến xe"!`,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi xác nhận bốc xếp & đóng cửa thùng xe!',
        });
      }
    } finally {
      setDoorSubmitting(false);
    }
  };

  // Xử lý khi tài xế bấm nút Mở/Đóng cửa thùng xe
  const handleClickDoorButton = async () => {
    if (!hasSelectedBatch || !isBatchAssigned) return;

    // Nếu lô hàng đã bàn giao xong và cửa đã đóng -> khóa vĩnh viễn không cho mở lại cho tới khi chọn lô tiếp theo
    if (isTripDelivered && !isDoorOpen) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message:
            'Đã hoàn thành chuyến xe và đóng khóa cửa thùng xe! Không được phép mở lại cửa thùng cho tới khi bạn chọn lô hàng tiếp theo.',
        });
      }
      return;
    }

    // Khi xe chưa khởi hành (isReady): Mở cửa để nhận hàng hoặc Xác nhận vận chuyển & đóng cửa thùng
    if (isReady) {
      if (!isDoorOpen) {
        setDoorSubmitting(true);
        try {
          const res = await openTruckDoor({
            batchCode: selectedBatch.batch_code,
            action: 'OPEN_FOR_LOADING',
            driverName: displayDriverName,
            vehiclePlate: displayPlate,
          });
          if (setSystemAlert) {
            setSystemAlert({
              type: 'success',
              message:
                res.message ||
                `Đã mở cửa thùng xe tại kho xuất phát. Vui lòng xác nhận vận chuyển lô ${selectedBatch.batch_code} và đóng cửa thùng lại để bắt đầu chuyến xe!`,
            });
          }
          if (refreshCoreData) await refreshCoreData();
          setShowDoorModal(true);
        } catch (err) {
          if (setSystemAlert) {
            setSystemAlert({
              type: 'danger',
              message: err.response?.data?.message || err.message || 'Lỗi mở cửa thùng xe nhận hàng!',
            });
          }
        } finally {
          setDoorSubmitting(false);
        }
      } else {
        await handleConfirmLoadingAndCloseDoor();
      }
      return;
    }

    if (isDoorOpen) {
      setDoorSubmitting(true);
      try {
        const res = await openTruckDoor({
          batchCode: selectedBatch.batch_code,
          action: 'CLOSE',
          driverName: displayDriverName,
          vehiclePlate: displayPlate,
        });
        if (setSystemAlert) {
          setSystemAlert({ type: 'success', message: res.message });
        }
        if (refreshCoreData) await refreshCoreData();
      } catch (err) {
        if (setSystemAlert) {
          setSystemAlert({
            type: 'danger',
            message: err.response?.data?.message || err.message || 'Lỗi đóng cửa thùng xe!',
          });
        }
      } finally {
        setDoorSubmitting(false);
      }
      return;
    }

    // Nếu đã được Admin phê duyệt mở cửa khẩn cấp trước đó -> cho phép mở ngay an toàn
    if (doorRequestStatus === 'APPROVED' && !isAtDestination) {
      setDoorSubmitting(true);
      try {
        const res = await openTruckDoor({
          batchCode: selectedBatch.batch_code,
          action: 'OPEN',
          isAtDestination: false,
          forceOpen: false,
          driverName: displayDriverName,
          vehiclePlate: displayPlate,
        });
        if (setSystemAlert) {
          setSystemAlert({ type: 'success', message: res.message });
        }
        if (refreshCoreData) await refreshCoreData();
      } catch (err) {
        if (setSystemAlert) {
          setSystemAlert({
            type: 'danger',
            message: err.response?.data?.message || err.message || 'Lỗi mở cửa thùng xe!',
          });
        }
      } finally {
        setDoorSubmitting(false);
      }
      return;
    }

    // Hiển thị hộp thoại xác nhận mở cửa (Tại đích hoặc Cảnh báo khi chưa tới đích)
    setShowDoorModal(true);
  };

  // Xác nhận mở cửa tại điểm đích và hoàn tất bàn giao chuyến xe
  const handleConfirmOpenDoorAtDestination = async () => {
    if (!hasSelectedBatch) return;
    setDoorSubmitting(true);
    try {
      await openTruckDoor({
        batchCode: selectedBatch.batch_code,
        action: 'OPEN',
        isAtDestination: true,
        forceOpen: false,
        driverName: displayDriverName,
        vehiclePlate: displayPlate,
      });
      setShowDoorModal(false);
      if (!isTripDelivered) {
        await handleComplete();
      } else if (refreshCoreData) {
        await refreshCoreData();
      }
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi mở cửa thùng xe tại điểm giao!',
        });
      }
    } finally {
      setDoorSubmitting(false);
    }
  };

  // Tài xế gửi yêu cầu xin lệnh mở cửa khẩn cấp đến Admin kèm lý do
  const handleSendDoorRequestToAdmin = async () => {
    if (!hasSelectedBatch) return;
    if (!doorOpenReason.trim()) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'warning',
          message: 'Vui lòng nhập lý do cần mở cửa thùng xe khi chưa đến nơi để gửi Admin!',
        });
      }
      return;
    }
    setDoorSubmitting(true);
    try {
      const res = await requestDoorOpen({
        batchCode: selectedBatch.batch_code,
        driverName: displayDriverName,
        vehiclePlate: displayPlate,
        reason: doorOpenReason.trim(),
      });
      setShowDoorModal(false);
      setDoorOpenReason('');
      if (setSystemAlert) {
        setSystemAlert({ type: 'success', message: res.message });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi gửi yêu cầu mở cửa tới Admin!',
        });
      }
    } finally {
      setDoorSubmitting(false);
    }
  };

  // Tài xế vẫn cưỡng bức mở cửa khi chưa tới nơi & chưa có lệnh phê duyệt -> Cảnh báo đỏ khẩn cấp cho Admin!
  const handleForceUnauthorizedDoorOpen = async () => {
    if (!hasSelectedBatch) return;
    setDoorSubmitting(true);
    try {
      const res = await openTruckDoor({
        batchCode: selectedBatch.batch_code,
        action: 'OPEN',
        isAtDestination: false,
        forceOpen: true,
        driverName: displayDriverName,
        vehiclePlate: displayPlate,
      });
      setShowDoorModal(false);
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: res.message,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } catch (err) {
      if (setSystemAlert) {
        setSystemAlert({
          type: 'danger',
          message: err.response?.data?.message || err.message || 'Lỗi mở cửa khẩn cấp!',
        });
      }
    } finally {
      setDoorSubmitting(false);
    }
  };

  // Admin phê duyệt hoặc từ chối yêu cầu mở cửa của tài xế
  const handleAdminDecisionDoorRequest = async (decision) => {
    if (!hasSelectedBatch) return;
    setActionLoading(true);
    try {
      const res = await approveDoorOpen({
        batchCode: selectedBatch.batch_code,
        decision,
        adminNote:
          decision === 'APPROVED'
            ? 'Admin đã phê duyệt cho phép mở cửa kiểm tra sự cố'
            : 'Admin yêu cầu giữ nguyên niêm phong cửa thùng xe',
      });
      if (setSystemAlert) {
        setSystemAlert({
          type: decision === 'APPROVED' ? 'success' : 'warning',
          message: res.message,
        });
      }
      if (refreshCoreData) await refreshCoreData();
    } finally {
      setActionLoading(false);
    }
  };

  const handleCopyTx = async (tx) => {
    if (!tx) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(tx);
      } else {
        const ta = document.createElement('textarea');
        ta.value = tx;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setCopiedTx(true);
      setTimeout(() => setCopiedTx(false), 2000);
    } catch (e) { }
  };

  const simulatedTelemetry = {
    ...latestTelemetry,
    temperature: currentTemp ?? latestTelemetry?.temperature ?? latestTelemetry?.temp ?? null,
    humidity: currentHumidity ?? latestTelemetry?.humidity ?? latestTelemetry?.hum ?? null,
    gas_ppm: currentGas ?? latestTelemetry?.gas_ppm ?? latestTelemetry?.gas_value ?? latestTelemetry?.gasPpm ?? null,
    latitude: currentLat,
    longitude: currentLng,
    door_open: isDoorOpen,
  };

  // Lọc & Phân trang danh sách lịch sử chuyến xe (Tối đa 10 chuyến / 1 trang)
  const allTrips = tripData?.tripHistory || [];
  const filteredTrips = allTrips.filter((t) => {
    if (!tripSearchQuery.trim()) return true;
    const q = tripSearchQuery.toLowerCase();
    return (
      (t.tripId && t.tripId.toLowerCase().includes(q)) ||
      (t.batchCode && t.batchCode.toLowerCase().includes(q)) ||
      (t.productName && t.productName.toLowerCase().includes(q)) ||
      (t.driverName && t.driverName.toLowerCase().includes(q)) ||
      (t.vehiclePlate && t.vehiclePlate.toLowerCase().includes(q)) ||
      (t.supermarket && t.supermarket.toLowerCase().includes(q)) ||
      (t.route && t.route.toLowerCase().includes(q))
    );
  });

  useEffect(() => {
    setTripPage(1);
  }, [tripSearchQuery, allTrips.length]);

  const totalTripPages = Math.max(1, Math.ceil(filteredTrips.length / TRIPS_PER_PAGE));
  const safeTripPage = Math.min(tripPage, totalTripPages);
  const paginatedTrips = filteredTrips.slice(
    (safeTripPage - 1) * TRIPS_PER_PAGE,
    safeTripPage * TRIPS_PER_PAGE
  );

  return (
    <div className="space-y-6">
      {/* THÔNG BÁO ĐÃ BÀN GIAO LÔ HÀNG & ĐẾM NGƯỢC 20 GIÂY TRƯỚC KHI TỰ CHUYỂN VỀ "CHƯA CHỌN LÔ HÀNG" (DÀNH CHO TÀI XẾ) */}
      {isDriver && hasSelectedBatch && isTripDelivered && postDeliveryCountdown !== null && (
        <div className="rounded-lg border-2 border-emerald-500 bg-emerald-500/10 p-5 flex flex-wrap items-center justify-between gap-4 text-emerald-950 dark:text-emerald-200 shadow-lg animate-in fade-in">
          <div className="flex items-start gap-3.5">
            <CheckCircle size={26} className="shrink-0 text-emerald-600 mt-0.5" />
            <div className="text-xs sm:text-sm">
              <div className="font-bold text-sm sm:text-base uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                ĐÃ BÀN GIAO LÔ HÀNG {selectedBatch.batch_code} THÀNH CÔNG
              </div>
              <p className="mt-1 leading-relaxed">
                Lô hàng <strong>{selectedBatch.product_name}</strong> đã hoàn tất bàn giao cho siêu thị và lưu vào lịch sử chuyến xe. Giao diện lô hàng này sẽ giữ trong{' '}
                <strong className="text-base font-mono text-emerald-700 dark:text-emerald-300 underline">
                  {postDeliveryCountdown} giây
                </strong>{' '}
                nữa rồi tự động đóng và chuyển về trạng thái <strong>"Chưa chọn lô hàng"</strong> để bạn chọn lô tiếp theo.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismissPostDelivery}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md cursor-pointer"
          >
            Đóng ngay & Chọn lô tiếp theo ({postDeliveryCountdown}s)
          </button>
        </div>
      )}

      {/* BANNER DÀNH CHO ADMIN KHI TÀI XẾ GỬI YÊU CẦU XIN MỞ CỬA KHẨN CẤP TRÊN ĐƯỜNG */}
      {isAdmin && hasSelectedBatch && doorRequestStatus === 'PENDING' && (
        <div className="rounded-lg border-2 border-amber-500 bg-amber-500/10 p-5 flex flex-wrap items-center justify-between gap-4 text-amber-950 dark:text-amber-200 shadow-lg animate-in fade-in">
          <div className="flex items-start gap-3.5">
            <AlertTriangle size={24} className="shrink-0 text-amber-600 mt-0.5" />
            <div className="text-xs sm:text-sm">
              <div className="font-bold text-sm sm:text-base uppercase tracking-wide text-amber-700 dark:text-amber-300">
                YÊU CẦU XIN LỆNH MỞ CỬA THÙNG XE KHI CHƯA ĐẾN ĐÍCH ({selectedBatch.batch_code})
              </div>
              <p className="mt-1">
                Tài xế <strong>{displayDriverName}</strong> (Biển số: <strong>{displayPlate}</strong>) vừa gửi yêu cầu xin mở cửa thùng xe trên đường với lý do:{' '}
                <strong className="underline text-[#134E4A] dark:text-[#5EEAD4]">"{doorRequestReason}"</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleAdminDecisionDoorRequest('APPROVED')}
              disabled={actionLoading}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              Phê duyệt cho phép mở cửa
            </button>
            <button
              type="button"
              onClick={() => handleAdminDecisionDoorRequest('REJECTED')}
              disabled={actionLoading}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              Từ chối yêu cầu
            </button>
          </div>
        </div>
      )}

      {/* KHU VỰC DÀNH RIÊNG CHO TÀI XẾ: DANH SÁCH LÔ HÀNG CHỜ NHẬN & HÀNG ĐỢI CỦA TÀI XẾ (TỐI ĐA 3 LÔ) */}
      {isDriver && showOrders && (
        <div className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/90 dark:border-slate-800">
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] flex items-center gap-2">
                <Box size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                Quản lý lô hàng & Hàng đợi vận chuyển
              </h3>
              <p className="text-xs text-neutral-400 mt-0.5">
                Đang nhận:{' '}
                <strong className="text-[#134E4A] dark:text-[#5EEAD4]">{myAcceptedActiveBatches.length} / 3 lô</strong>
              </p>
            </div>
            {section === 'orders' && onNavigateDashboard && (
              <button
                type="button"
                onClick={onNavigateDashboard}
                className="px-3.5 py-2 rounded-lg bg-[#134E4A] hover:bg-[#0F3D3A] dark:bg-[#1B6B5C] dark:hover:bg-[#24826F] text-white text-xs font-semibold transition-all cursor-pointer"
              >
                Theo dõi xe &amp; IoT &rarr;
              </button>
            )}
          </div>

          {/* 1. Lô hàng Admin mới giao đang chờ Tài xế bấm Xác nhận hoặc Từ chối */}
          {myPendingBatches.length > 0 && (
            <div className="mt-4 space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Lô hàng được phân công ({myPendingBatches.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {myPendingBatches.map((b) => (
                  <div
                    key={b.batch_code}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-[#060B0D]/70 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#134E4A] dark:text-[#6EE7B7] bg-white dark:bg-[#0F171A] px-2.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                          {b.batch_code}
                        </span>
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          Chờ xác nhận
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white mt-1.5">
                        {b.product_name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Xuất xứ: {b.farm_name}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={actionLoading || myAcceptedActiveBatches.length >= 3}
                        onClick={() => handleDriverRespondBatch(b.batch_code, 'ACCEPT')}
                        className="px-4 py-2 rounded-lg bg-[#134E4A] hover:bg-[#0F3D3A] text-white text-xs font-semibold shadow-sm disabled:opacity-40 cursor-pointer"
                      >
                        Xác nhận
                      </button>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={() => handleDriverRespondBatch(b.batch_code, 'REJECT')}
                        className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F171A] hover:bg-slate-100 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-all cursor-pointer"
                      >
                        Từ chối
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Danh sách các lô đã nhận trong hàng đợi vận chuyển của tài xế */}
          <div className="mt-4">
            <div className="text-xs font-bold text-neutral-400 uppercase tracking-wider mb-2.5">
              Lô hàng trong hàng đợi vận chuyển
            </div>
            {myAcceptedActiveBatches.length === 0 ? (
              <div className="p-4 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-dashed border-neutral-300 dark:border-neutral-800 text-xs text-neutral-400 text-center">
                Chưa có lô hàng trong hàng đợi vận chuyển
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {myAcceptedActiveBatches.map((b) => {
                  const isCurrentSelected = selectedBatch?.batch_code === b.batch_code;
                  return (
                    <div
                      key={b.batch_code}
                      onClick={() => onSelectBatch && onSelectBatch(b)}
                      className={`p-3.5 rounded-lg border transition-all cursor-pointer flex items-center justify-between gap-2 ${isCurrentSelected
                        ? 'border-[#134E4A] bg-[#134E4A]/[0.06] dark:border-[#2E6F40] dark:bg-[#1B6B5C]/10 shadow-sm'
                        : 'border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#134E4A] dark:text-[#6EE7B7]">
                            {b.batch_code}
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${b.status === 'IN_TRANSIT' ? 'bg-[#134E4A] animate-pulse' : 'bg-slate-400'
                                }`}
                            />
                            {b.status === 'IN_TRANSIT' ? 'Đang chạy' : 'Chờ chạy'}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate mt-1">
                          {b.product_name}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {showDashboard && (
        <>
          {/* CẢNH BÁO HÀNG ĐỢI KHI CÓ LÔ HÀNG KHÁC ĐANG CHẠY (CHỈ HIỂN THỊ VỚI TÀI XẾ) */}
          {isAnotherBatchRunning && (
            <div className="rounded-lg border-2 border-amber-500/40 bg-amber-500/10 p-5 flex items-start gap-3.5 text-amber-900 dark:text-amber-200 shadow-sm animate-in fade-in">
              <AlertTriangle size={24} className="shrink-0 text-amber-600 mt-0.5" />
              <div className="flex-1 text-xs sm:text-sm">
                <div className="font-bold text-sm sm:text-base uppercase tracking-wide">
                  QUY TẮC ĐƠN NHIỆM: TÀI XẾ ĐANG VẬN CHUYỂN LÔ {runningBatch.batch_code}
                </div>
                <p className="mt-1 leading-relaxed">
                  Một tài xế không thể vận chuyển 2 lô hàng cùng một lúc. Lô hàng hiện tại{' '}
                  <strong className="font-bold underline">
                    {selectedBatch?.batch_code} ({selectedBatch?.product_name})
                  </strong>{' '}
                  đang nằm trong{' '}
                  <span className="font-bold text-amber-700 dark:text-amber-300 uppercase">
                    Hàng Đợi Vận Chuyển
                  </span>
                  . Bạn phải hoàn thành chuyến xe của lô{' '}
                  <strong className="font-bold">{runningBatch.batch_code}</strong> trước khi có thể bắt đầu vận chuyển chuyến tiếp theo!
                </p>
                {onSelectBatch && (
                  <button
                    type="button"
                    onClick={() => onSelectBatch(runningBatch)}
                    className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
                  >
                    &rarr; Chuyển ngay đến lô đang chạy: {runningBatch.batch_code} (
                    {runningBatch.product_name})
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 1. GREETING & PRIMARY ACTION HEADER (NEXTPAY STYLE) */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h2 className="font-heading text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                {isDriver
                  ? `Xin chào, ${displayDriverName !== 'Chưa chọn lô hàng' && displayDriverName !== 'Chưa có tài xế nhận' ? displayDriverName : (currentUser?.fullName || currentUser?.username || 'Tài xế')}`
                  : 'Điều phối xe lạnh & IoT'}
              </h2>
              <p className="text-[13.5px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {hasSelectedBatch
                  ? `Lô ${selectedBatch.batch_code} • ${selectedBatch.product_name}`
                  : 'Chưa chọn lô hàng'}
              </p>
            </div>

            {/* Cụm nút hành động chính ngay trên tiêu đề */}
            <div className="flex flex-wrap items-center gap-2.5">
              {!hasSelectedBatch ? (
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white dark:bg-[#0F171A] text-slate-500 dark:text-slate-400 text-[13px] font-medium border border-slate-200 dark:border-slate-800 shadow-sm">
                  <span>Chưa chọn lô hàng</span>
                </div>
              ) : !isBatchAssigned ? (
                isAdmin ? (
                  <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#0F171A] p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
                    <select
                      value={selectedDriverToAssign}
                      onChange={(e) => setSelectedDriverToAssign(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060B0D] px-3 py-2 text-[13px] font-medium text-slate-900 dark:text-white focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                    >
                      {driverRoster.map((d) => (
                        <option key={d.username} value={d.username}>
                          {d.fullName} ({d.vehiclePlate})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleAdminAssignBatch}
                      disabled={actionLoading}
                      className="px-4 py-2 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] hover:bg-[#0F3D3A] text-white text-[13px] font-semibold shadow-sm transition-all cursor-pointer"
                    >
                      + Giao lô cho tài xế
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white dark:bg-[#0F171A] text-slate-500 text-[13px] font-medium border border-slate-200 dark:border-slate-800">
                    <span>Chưa có tài xế nhận lô hàng</span>
                  </div>
                )
              ) : isAdmin ? (
                <div className="flex flex-wrap items-center gap-2">
                  {isPendingDriverAcceptance && (
                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[13px] font-medium border border-slate-200 dark:border-slate-700">
                      <Clock size={15} />
                      <span>Đã giao lô • Chờ tài xế xác nhận</span>
                    </div>
                  )}
                  {isReady && (
                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[13px] font-medium border border-slate-200 dark:border-slate-700">
                      <Clock size={15} />
                      <span>Tài xế đã nhận lô</span>
                    </div>
                  )}
                  {isTripRunning && (
                    <div className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#6EE7B7] text-[13px] font-semibold border border-[#134E4A]/20 dark:border-[#134E4A]/30">
                      <Truck size={15} />
                      <span>Đang vận chuyển</span>
                    </div>
                  )}
                  {isTripDelivered && (
                    <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#6EE7B7] text-[13px] font-semibold border border-[#134E4A]/20 dark:border-[#134E4A]/30">
                      <CheckCircle size={15} />
                      <span>Đã hoàn thành</span>
                    </div>
                  )}
                  {(isPendingDriverAcceptance || isReady) && (
                    <button
                      type="button"
                      onClick={handleAdminRevokeBatch}
                      disabled={actionLoading}
                      className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F171A] hover:bg-slate-100 text-slate-700 dark:text-slate-200 text-[13px] font-semibold transition-all cursor-pointer"
                    >
                      Thu hồi phân công
                    </button>
                  )}
                  {(isTripRunning || isTripDelivered) && (
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={actionLoading}
                      className="px-3.5 py-2 rounded-lg bg-white hover:bg-slate-100 dark:bg-[#0F171A] dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[13px] font-semibold transition-all cursor-pointer shadow-sm"
                    >
                      Đặt lại chuyến xe
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2.5">
                  {isPendingDriverAcceptance && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleDriverRespondBatch(selectedBatch.batch_code, 'ACCEPT')}
                        disabled={actionLoading}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#134E4A] hover:bg-[#0F3D3A] text-white text-[13px] font-semibold shadow-sm transition-all cursor-pointer"
                      >
                        <CheckCircle size={15} /> Xác nhận
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDriverRespondBatch(selectedBatch.batch_code, 'REJECT')}
                        disabled={actionLoading}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 dark:bg-[#0F171A] dark:border-slate-700 dark:text-slate-200 text-[13px] font-semibold transition-all cursor-pointer shadow-sm"
                      >
                        Từ chối
                      </button>
                    </>
                  )}

                  {isRecalled && (
                    <div className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[13px] font-semibold shadow-sm border border-rose-500/40">
                      <AlertTriangle size={15} className="text-rose-400" /> Lô hàng đã có lệnh thu hồi khẩn cấp
                    </div>
                  )}

                  {isReady && (
                    <button
                      type="button"
                      onClick={handleStart}
                      disabled={
                        actionLoading ||
                        isAnotherBatchRunning ||
                        !isLoadingConfirmed ||
                        isDoorOpen
                      }
                      className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-[13px] font-semibold transition-all shadow-sm ${isAnotherBatchRunning || !isLoadingConfirmed || isDoorOpen
                        ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                        : 'bg-[#134E4A] hover:bg-[#0F3D3A] text-white cursor-pointer'
                        }`}
                    >
                      <Truck size={16} />
                      {actionLoading
                        ? 'Đang khởi hành...'
                        : isAnotherBatchRunning
                          ? `Đang chở ${runningBatch.batch_code}`
                          : isDoorOpen
                            ? 'Đóng cửa để xuất bến'
                            : !isLoadingConfirmed
                              ? 'Mở & xác nhận bốc hàng trước'
                              : 'Bắt đầu chuyến xe'}
                    </button>
                  )}

                  {isTripRunning && (
                    <button
                      type="button"
                      onClick={handleComplete}
                      disabled={!isAtDestination || actionLoading}
                      className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-[13px] font-semibold transition-all shadow-sm ${isAtDestination
                        ? 'bg-[#134E4A] hover:bg-[#0F3D3A] dark:bg-[#1B6B5C] dark:hover:bg-[#24826F] text-white cursor-pointer'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                    >
                      <CheckCircle size={15} />
                      {actionLoading ? 'Đang lưu hồ sơ...' : 'Đã hoàn thành chuyến xe'}
                    </button>
                  )}

                  {!isPendingDriverAcceptance && (
                    <button
                      type="button"
                      onClick={handleClickDoorButton}
                      disabled={doorSubmitting || (isTripDelivered && !isDoorOpen)}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-[13px] font-semibold transition-all shadow-sm ${isTripDelivered && !isDoorOpen
                        ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                        : isReady && isDoorOpen
                          ? 'bg-[#134E4A] hover:bg-[#0F3D3A] text-white cursor-pointer'
                          : isDoorOpen
                            ? 'bg-slate-800 hover:bg-slate-900 text-white cursor-pointer'
                            : 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 dark:bg-[#0F171A] dark:border-slate-700 dark:text-white cursor-pointer'
                        }`}
                    >
                      {isDoorOpen || (isTripDelivered && !isDoorOpen) ? <Lock size={15} /> : <Unlock size={15} />}
                      <span>
                        {isTripDelivered && !isDoorOpen
                          ? 'Cửa thùng đã khóa'
                          : isReady && isDoorOpen
                            ? 'Xác nhận vận chuyển & Đóng cửa'
                            : isReady && !isLoadingConfirmed
                              ? '1. Mở cửa thùng xe nhận hàng'
                              : isDoorOpen
                                ? 'Đóng cửa thùng xe'
                                : doorRequestStatus === 'APPROVED'
                                  ? 'Mở cửa xe (Đã duyệt)'
                                  : 'Mở cửa thùng xe'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 2. BENTO GRID CHÍNH: 8 CỘT TRÁI (4 KPI CARDS + BIỂU ĐỒ) | 4 CỘT PHẢI (XE & LÔ HÀNG + THIẾT BỊ IOT) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            {/* CỘT TRÁI (8 CỘT) */}
            <div className="xl:col-span-8 flex flex-col gap-4">
              {/* Hàng 4 Thẻ Chỉ Số Đồng Bộ Màu Sắc */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85">
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A] text-white dark:bg-[#1B6B5C]">
                      <Box size={18} />
                    </span>
                    <span className="text-[12px] font-medium text-slate-400">
                      {hasSelectedBatch ? `${Number(selectedBatch.package_count || 0)} thùng` : '—'}
                    </span>
                  </div>
                  <div className="mt-3 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {hasSelectedBatch
                      ? `${Number(selectedBatch.total_weight_kg || selectedBatch.weight_kg || 0).toFixed(0)} kg`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium text-slate-500 dark:text-slate-400">
                    Tải trọng lô hàng
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85">
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A] text-white dark:bg-[#1B6B5C]">
                      <Thermometer size={18} />
                    </span>
                    <span className="text-[12px] font-medium text-slate-400">
                      {isTripRunning && currentTemp != null ? `Hiện tại ${Number(currentTemp).toFixed(1)}°C` : 'Quy chuẩn'}
                    </span>
                  </div>
                  <div className="mt-3 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {hasSelectedBatch && selectedProfile?.minTemp != null && selectedProfile?.maxTemp != null
                      ? `${selectedProfile.minTemp}–${selectedProfile.maxTemp}°C`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium text-slate-500 dark:text-slate-400">
                    Dải nhiệt yêu cầu
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85">
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A] text-white dark:bg-[#1B6B5C]">
                      <MapPin size={18} />
                    </span>
                    <span className="text-[12px] font-medium text-slate-400">
                      {isBatchAssigned && !isPendingDriverAcceptance ? `Tổng ${totalKm} km` : 'Chưa chạy'}
                    </span>
                  </div>
                  <div className="mt-3 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {hasSelectedBatch && isBatchAssigned && !isPendingDriverAcceptance ? `${remainingKm} km` : '—'}
                  </div>
                  <div className="mt-0.5 text-[13px] font-medium text-slate-500 dark:text-slate-400">
                    Cự ly còn lại
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85">
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#134E4A] text-white dark:bg-[#1B6B5C]">
                      <ShieldCheck size={18} />
                    </span>
                    <span className="text-[12px] font-medium text-slate-400">Chứng nhận</span>
                  </div>
                  <div className="mt-3 text-[15px] font-bold text-slate-900 dark:text-white leading-snug line-clamp-1">
                    {hasSelectedBatch
                      ? (Array.isArray(selectedBatch.standards) && selectedBatch.standards.length > 0
                        ? selectedBatch.standards.join(' • ')
                        : selectedBatch.certification || 'KryosBC')
                      : '—'}
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-500 dark:text-slate-400 truncate">
                    {hasSelectedBatch ? (selectedBatch.farm_name || 'Tiêu chuẩn chất lượng') : 'Tiêu chuẩn'}
                  </div>
                </div>
              </div>

              {/* Biểu Đồ Kép Vi Khí Hậu Thời Gian Thực */}
              <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-5 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85 flex-1 flex flex-col">
                <div className="flex items-center justify-between mb-3 shrink-0">
                  <h3 className="font-heading text-[16px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <Activity size={18} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                    Biểu đồ kép vi khí hậu thời gian thực
                  </h3>
                  <span className="text-[12.5px] font-medium px-3 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {hasSelectedBatch && isBatchAssigned && (isTripRunning || isTripDelivered)
                      ? `${telemetryList.length} mẫu đo`
                      : 'Chế độ chờ'}
                  </span>
                </div>

                <div className="flex-1 min-h-[340px] w-full flex items-center justify-center">
                  {hasSelectedBatch && isBatchAssigned && (isTripRunning || isTripDelivered) ? (
                    <DualAxisTelemetryChart
                      telemetryList={telemetryList}
                      profile={selectedProfile}
                      isDark={isDark}
                    />
                  ) : (
                    <div className="flex-1 min-h-[340px] w-full flex flex-col items-center justify-center p-6 text-center bg-slate-50/80 dark:bg-[#060B0D]/60 rounded-xl border border-slate-200/80 dark:border-slate-800">
                      <div className="w-12 h-12 rounded-xl bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#6EE7B7] flex items-center justify-center mb-3">
                        <Activity size={24} />
                      </div>
                      <div className="text-[15px] font-semibold text-slate-800 dark:text-slate-100">
                        {!hasSelectedBatch ? 'Chưa chọn lô hàng' : 'Chưa có dữ liệu vi khí hậu'}
                      </div>
                      {hasSelectedBatch && (
                        <div className="text-[13px] text-slate-500 dark:text-slate-400 mt-1">
                          {selectedBatch.farm_name} &bull; {selectedBatch.batch_code}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* CỘT PHẢI (4 CỘT): THẺ PHƯƠNG TIỆN & LỘ TRÌNH + GIÁM SÁT THIẾT BỊ IOT */}
            <div className="xl:col-span-4 flex flex-col gap-4">
              {/* Thẻ Phương Tiện & Lộ Trình (Kiểu Dark Teal Card + Embedded White Panel của NextPay) */}
              <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85">
                <div className="rounded-xl bg-gradient-to-br from-[#0F2933] via-[#134E4A] to-[#1D4F38] p-4 text-white relative overflow-hidden">
                  <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-white/10 blur-2xl" />

                  <div className="relative z-10 flex items-center justify-between gap-2">
                    {!hasSelectedBatch ? (
                      <span className="font-mono text-sm font-semibold px-3 py-1 rounded-md bg-white/10 text-slate-200">
                        Chưa chọn lô
                      </span>
                    ) : isBatchAssigned ? (
                      <div className="inline-flex flex-col items-center bg-white/95 border border-white/60 rounded-md px-3 py-1 shadow-sm">
                        <span className="text-[8.5px] font-bold tracking-widest text-slate-500 uppercase leading-none">
                          VIỆT NAM
                        </span>
                        <span className="font-mono text-[15px] font-bold tracking-wider text-slate-900 leading-tight">
                          {displayPlate}
                        </span>
                      </div>
                    ) : (
                      <span className="font-mono text-xs font-semibold px-3 py-1 rounded-md bg-white/10 text-slate-200">
                        CHƯA GÁN XE
                      </span>
                    )}

                    {hasSelectedBatch && (
                      <span className="font-mono text-[12.5px] font-semibold px-2.5 py-1 rounded-md bg-white/15 text-white border border-white/15">
                        {selectedBatch.batch_code}
                      </span>
                    )}
                  </div>

                  <div className="relative z-10 mt-3.5">
                    <div className="text-[16px] font-semibold text-white leading-snug">
                      {hasSelectedBatch ? selectedBatch.product_name : 'Chưa chọn lô hàng'}
                    </div>
                    <div className="text-[13px] text-slate-200/80 mt-1 truncate">
                      {hasSelectedBatch ? (selectedBatch.farm_name || '—') : 'Vui lòng chọn lô trong Quản lý lô hàng'}
                    </div>
                  </div>

                  {/* Thẻ trạng thái & tuyến nhúng bên trong */}
                  <div className="relative z-10 mt-4 rounded-lg bg-white text-slate-900 dark:bg-[#060B0D] dark:text-white p-3.5 shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-[13px] font-semibold">
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${!hasSelectedBatch || !isBatchAssigned
                            ? 'bg-slate-400'
                            : isRecalled
                              ? 'bg-rose-500'
                              : isTripRunning
                                ? 'bg-[#134E4A] animate-pulse'
                                : 'bg-[#134E4A] dark:bg-[#60A5FA]'
                            }`}
                        />
                        <span>
                          {!hasSelectedBatch
                            ? 'Chưa chọn lô hàng'
                            : isRecalled
                              ? 'Đã thu hồi / Từ chối'
                              : !isBatchAssigned
                                ? 'Chưa có tài xế nhận'
                                : isPendingDriverAcceptance
                                  ? 'Chờ xác nhận nhận lô'
                                  : isTripDelivered
                                    ? 'Đã bàn giao siêu thị'
                                    : isTripRunning
                                      ? 'Đang vận chuyển'
                                      : isAnotherBatchRunning
                                        ? 'Trong hàng đợi'
                                        : 'Chờ xuất bến'}
                        </span>
                      </span>

                      {hasSelectedBatch && isBatchAssigned && !isPendingDriverAcceptance && (
                        <span className="font-mono text-[12px] font-bold text-[#134E4A] dark:text-[#6EE7B7]">
                          {Math.min(100, Math.max(0, 100 - remainingPercent))}%
                        </span>
                      )}
                    </div>

                    {hasSelectedBatch && isBatchAssigned && !isPendingDriverAcceptance ? (
                      <div className="mt-2.5 space-y-2">
                        <div className="text-[13px] font-medium text-slate-700 dark:text-slate-300 truncate">
                          {currentRoute.routeName}
                        </div>
                        <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-[#134E4A] dark:bg-[#1B6B5C] h-full rounded-full transition-all duration-300"
                            style={{ width: `${Math.min(100, Math.max(0, 100 - remainingPercent))}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[12px] text-slate-500 dark:text-slate-400">
                          <span>Đã chạy: {drivenKm} km</span>
                          <span className="font-mono">
                            {currentLat.toFixed(3)}°N, {currentLng.toFixed(3)}°E
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-1.5 text-[12.5px] text-slate-500 dark:text-slate-400">
                        {isPendingDriverAcceptance ? 'Chờ xác nhận nhận lô hàng' : 'Tuyến đường chưa kích hoạt'}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Giám Sát Thiết Bị & Cảm Biến IoT */}
              <div className="rounded-xl border border-slate-200/80 bg-white/90 backdrop-blur-md p-4 shadow-sm dark:border-white/[0.08] dark:bg-[#0F171A]/85 flex-1 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-heading text-[15.5px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <Cpu size={17} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                      Cảm biến &amp; IoT xe lạnh
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 mt-3">
                    <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#060B0D]/70">
                      <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Cảm biến DHT22</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {hasSelectedBatch &&
                          isBatchAssigned &&
                          (isTripRunning || isTripDelivered) &&
                          currentTemp != null
                          ? `${Number(currentTemp).toFixed(1)}°C${(currentHumidity ?? latestTelemetry?.humidity) != null
                            ? ` • ${Number(currentHumidity ?? latestTelemetry.humidity).toFixed(0)}%`
                            : ''
                          }`
                          : '—'}
                      </div>
                      {hasSelectedBatch && isBatchAssigned && (isTripRunning || isTripDelivered) && (
                        <div className="text-[11.5px] text-slate-600 dark:text-slate-300 mt-0.5 font-medium truncate">
                          {tempStatusText}
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#060B0D]/70">
                      <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Khí MQ-4/135</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {hasSelectedBatch &&
                          isBatchAssigned &&
                          (isTripRunning || isTripDelivered) &&
                          currentGas != null
                          ? `${Number(currentGas).toFixed(1)} ppm`
                          : '—'}
                      </div>
                      {hasSelectedBatch && isBatchAssigned && (isTripRunning || isTripDelivered) && selectedProfile?.maxGas != null && (
                        <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
                          Ngưỡng ≤ {selectedProfile.maxGas} ppm
                        </div>
                      )}
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#060B0D]/70">
                      <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Load Cell</div>
                      <div className="font-mono text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                        {hasSelectedBatch
                          ? `${Number(selectedBatch.total_weight_kg || selectedBatch.weight_kg || 0).toFixed(0)} kg`
                          : '—'}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#060B0D]/70">
                      <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Khóa cửa</div>
                      <div
                        className={`text-[13.5px] font-bold mt-1.5 ${!hasSelectedBatch || !isBatchAssigned
                          ? 'text-slate-400'
                          : isDoorOpen
                            ? 'text-[#134E4A]'
                            : 'text-[#134E4A] dark:text-[#6EE7B7]'
                          }`}
                      >
                        {!hasSelectedBatch || !isBatchAssigned
                          ? '—'
                          : isDoorOpen
                            ? 'CỬA THÙNG MỞ'
                            : 'KHÓA ĐÓNG'}
                      </div>
                    </div>
                  </div>
                </div>

                {hasSelectedBatch && isBatchAssigned && !isPendingDriverAcceptance && (
                  <div className="mt-3.5 pt-3 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleOtaSync}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060B0D] hover:border-[#134E4A] text-[12px] font-semibold text-slate-700 dark:text-slate-200 transition-all cursor-pointer"
                    >
                      <Repeat size={13} className="text-[#134E4A] dark:text-[#6EE7B7]" />
                      Nạp OTA
                    </button>
                    <button
                      type="button"
                      disabled={!isTripRunning || actionLoading}
                      onClick={handleToggleOfflineMode}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-all disabled:opacity-40 cursor-pointer ${isSimulatedOffline
                        ? 'bg-[#134E4A] text-white'
                        : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060B0D] text-slate-700 dark:text-slate-200'
                        }`}
                    >
                      <WifiOff size={13} />
                      {isSimulatedOffline ? 'Đồng bộ 4G' : 'Mất mạng 4G'}
                    </button>
                    <button
                      type="button"
                      disabled={!isTripRunning || actionLoading}
                      onClick={handleToggleRelay}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-semibold text-white transition-all disabled:opacity-40 cursor-pointer ml-auto ${relayState ? 'bg-slate-800 hover:bg-slate-900' : 'bg-[#134E4A] hover:bg-[#0F3D3A] dark:bg-[#1B6B5C]'
                        }`}
                    >
                      <Power size={13} />
                      {relayState ? 'Tắt lốc phụ' : 'Bật lốc phụ'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 3. BẢN ĐỒ ĐỊNH VỊ VỆ TINH GPS */}
          <div className={CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2.5">
                <h3 className="font-heading text-[16px] font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <MapPin size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                  Định vị vệ tinh GPS
                </h3>
                {hasSelectedBatch && isBatchAssigned && !isPendingDriverAcceptance && (
                  <span className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                    &bull; {currentRoute.highway}
                  </span>
                )}
              </div>
              {(!hasSelectedBatch || !isPendingDriverAcceptance) && (
                <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                  <span
                    className={`h-2 w-2 rounded-full ${!hasSelectedBatch || !isBatchAssigned
                      ? 'bg-slate-400'
                      : isRecalled
                        ? 'bg-rose-500'
                        : isTripDelivered
                          ? 'bg-emerald-500'
                          : isTripRunning
                            ? 'bg-[#134E4A] dark:bg-[#1B6B5C] animate-pulse'
                            : 'bg-amber-500'
                      }`}
                  />
                  {!hasSelectedBatch
                    ? 'Chưa chọn lô hàng'
                    : isRecalled
                      ? 'Đã thu hồi / Từ chối'
                      : !isBatchAssigned
                        ? 'Chưa có tài xế nhận'
                        : isTripRunning
                          ? 'Đang vận chuyển'
                          : isTripDelivered
                            ? 'Đã bàn giao'
                            : 'Chờ xuất bến'}
                </span>
              )}
            </div>
            <div className="min-h-[380px] w-full">
              <VietnamColdChainMap
                latestTelemetry={simulatedTelemetry}
                batchCode={selectedBatch?.batch_code || ''}
                batch={selectedBatch}
                profile={selectedProfile}
                blockchainVerification={blockchainVerification}
                vehiclePlate={hasSelectedBatch && isBatchAssigned ? displayPlate : ''}
                isTripStarted={isTripRunning}
                isTripDelivered={isTripDelivered}
                isAtDestination={isAtDestination}
                isBatchAssigned={isBatchAssigned && !isPendingDriverAcceptance}
                currentLat={currentLat}
                currentLng={currentLng}
                tripProgress={tripProgress}
              />
            </div>
          </div>
        </>
      )}

      {/* 6. LỊCH SỬ CÁC CHUYẾN XE ĐÃ VẬN CHUYỂN (PHÂN TRANG TỐI ĐA 10 CHUYẾN / 1 TRANG) */}
      {showHistory && (
        <div className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] flex items-center gap-2">
                <Clock size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
                Lịch sử các chuyến xe đã vận chuyển & tuân thủ chuỗi lạnh
              </h3>
              {isAdmin && (
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Giám sát toàn bộ {filteredTrips.length} chuyến xe trong cơ sở dữ liệu • Trang {safeTripPage} / {totalTripPages} (Tối đa 10 chuyến/trang)
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[280px]">
                <Search
                  size={14}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400"
                />
                <input
                  type="text"
                  value={tripSearchQuery}
                  onChange={(e) => setTripSearchQuery(e.target.value)}
                  placeholder="Tìm mã chuyến, mã lô, tài xế, biển số, siêu thị..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-neutral-100 dark:bg-white/5 border border-slate-200/90 dark:border-slate-800 text-xs font-medium text-[#1A1A1A] dark:text-[#F5F5F5] placeholder:text-neutral-400 focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40] transition-colors"
                />
                {tripSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTripSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <span className="text-xs font-bold px-3 py-1.5 rounded-md bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] whitespace-nowrap">
                Hiển thị {paginatedTrips.length}/{filteredTrips.length}
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200/90 dark:border-slate-800 text-neutral-400 uppercase text-[10.5px]">
                  <th className="pb-3 font-bold">Mã chuyến & Lô</th>
                  <th className="pb-3 font-bold">Hàng hóa</th>
                  <th className="pb-3 font-bold">Tài xế & Biển số</th>
                  <th className="pb-3 font-bold">Điểm đến & Tuyến đường</th>
                  <th className="pb-3 font-bold">Khởi hành &rarr; Bàn giao</th>
                  <th className="pb-3 font-bold text-center">Nhiệt độ TB</th>
                  <th className="pb-3 font-bold text-center">Tuân thủ chuỗi lạnh</th>
                  <th className="pb-3 font-bold">Mã băm blockchain</th>
                  <th className="pb-3 font-bold text-center">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {paginatedTrips.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-neutral-400">
                      Không tìm thấy chuyến xe nào phù hợp.
                    </td>
                  </tr>
                ) : (
                  paginatedTrips.map((t, idx) => (
                    <tr
                      key={t.tripId || idx}
                      onClick={() => setSelectedTripDetail(t)}
                      className="hover:bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 transition-colors cursor-pointer group"
                    >
                      <td className="py-3 font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                        <div className="group-hover:underline flex items-center gap-1">
                          <span>{t.tripId}</span>
                        </div>
                        <div className="text-[10px] text-neutral-400 font-normal">{t.batchCode}</div>
                      </td>
                      <td className="py-3 font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] max-w-[180px] truncate">
                        {t.productName}
                      </td>
                      <td className="py-3">
                        <div className="font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                          {t.driverName}
                        </div>
                        <div className="font-mono text-[10px] text-neutral-500">
                          {t.vehiclePlate}
                        </div>
                      </td>
                      <td className="py-3 text-neutral-600 dark:text-neutral-300 max-w-[220px]">
                        <div className="font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                          {t.supermarket}
                        </div>
                        <div className="text-[10px] text-neutral-400 truncate">{t.route}</div>
                      </td>
                      <td className="py-3 text-neutral-500 whitespace-nowrap">
                        <div>{t.departureTime}</div>
                        <div className="text-[10px] text-neutral-400">&rarr; {t.arrivalTime}</div>
                      </td>
                      <td className="py-3 text-center font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                        {t.avgTemp}°C
                      </td>
                      <td className="py-3 text-center">
                        {(() => {
                          const score = Number(t.complianceScore ?? 0);
                          const isLow = score < 80;
                          const isWarn = score >= 80 && score < 100;
                          return (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold text-[11px] ${isLow
                                ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                                : isWarn
                                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                                  : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                }`}
                            >
                              <CheckCircle size={11} />
                              {score}% {isLow ? 'Vi phạm' : isWarn ? 'Cảnh báo' : 'Đạt'}
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-3 font-mono text-[11px] text-neutral-400">
                        <span
                          title={t.blockchainHash}
                          className="group-hover:text-[#134E4A] dark:text-[#5EEAD4] transition-colors"
                        >
                          {t.blockchainHash
                            ? `${t.blockchainHash.slice(0, 8)}...${t.blockchainHash.slice(-6)}`
                            : '0x...'}
                        </span>
                      </td>
                      <td className="py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setSelectedTripDetail(t)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 hover:bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] font-bold text-[11px] transition-colors cursor-pointer"
                        >
                          Chi tiết
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Phân trang lịch sử chuyến xe (10 chuyến / 1 trang) */}
          {totalTripPages > 1 && (
            <div className="mt-5 pt-4 border-t border-slate-200/90 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs text-neutral-500 dark:text-neutral-400">
                Đang xem chuyến thứ <strong>{(safeTripPage - 1) * TRIPS_PER_PAGE + 1}</strong> đến{' '}
                <strong>{Math.min(safeTripPage * TRIPS_PER_PAGE, filteredTrips.length)}</strong> trong tổng số{' '}
                <strong>{filteredTrips.length}</strong> chuyến xe lịch sử
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTripPage((p) => Math.max(1, p - 1))}
                  disabled={safeTripPage <= 1}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  <ChevronLeft size={14} /> Trang trước
                </button>
                {Array.from({ length: totalTripPages }, (_, i) => i + 1).map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setTripPage(pageNum)}
                    className={`w-9 h-9 rounded-xl text-xs font-bold transition-all cursor-pointer ${pageNum === safeTripPage
                      ? 'bg-[#134E4A] dark:bg-[#1B6B5C] text-white shadow-md shadow-slate-900/10'
                      : 'border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-neutral-600 dark:text-neutral-300 hover:border-[#134E4A] dark:border-[#2E6F40]'
                      }`}
                  >
                    {pageNum}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setTripPage((p) => Math.min(totalTripPages, p + 1))}
                  disabled={safeTripPage >= totalTripPages}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-[#0F171A] text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:border-[#134E4A] dark:border-[#2E6F40] hover:text-[#134E4A] dark:text-[#5EEAD4] disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                >
                  Trang tiếp theo <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. MODAL MỞ CỬA THÙNG XE & XIN LỆNH MỞ CỬA KHẨN CẤP TỪ ADMIN */}
      {showDoorModal && hasSelectedBatch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="max-w-lg w-full rounded-xl bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800 shadow-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center font-bold ${isAtDestination
                    ? 'bg-emerald-500/15 text-emerald-600'
                    : 'bg-red-500/15 text-red-500'
                    }`}
                >
                  <Unlock size={20} />
                </div>
                <div>
                  <h4 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
                    {isAtDestination
                      ? 'Xác nhận mở cửa thùng xe & Bàn giao'
                      : 'Cảnh báo an ninh khóa cửa thùng xe lạnh'}
                  </h4>
                  <p className="text-xs text-neutral-400">
                    Phương tiện {displayPlate} &bull; Lô {selectedBatch.batch_code}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDoorModal(false)}
                className="w-8 h-8 rounded-full bg-neutral-100 dark:bg-white/10 flex items-center justify-center text-neutral-500 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {isReady ? (
              /* TRƯỜNG HỢP TRƯỚC KHI KHỞI HÀNH (isReady): MỞ CỬA BỐC HÀNG, XÁC NHẬN VẬN CHUYỂN & ĐÓNG CỬA THÙNG XE */
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-slate-200 dark:border-slate-700 text-xs text-[#134E4A] dark:text-[#6EE7B7] text-[#134E4A] dark:text-[#6EE7B7] leading-relaxed">
                  <strong className="block text-sm font-bold text-[#134E4A] dark:text-[#5EEAD4] mb-1">
                    Quy trình bắt buộc trước khi khởi hành chuyến xe
                  </strong>
                  Để đảm bảo an toàn chuỗi lạnh cho lô hàng <strong>{selectedBatch.batch_code} ({selectedBatch.product_name})</strong>, tài xế bắt buộc phải:
                  <ul className="list-disc pl-5 mt-1.5 space-y-1">
                    <li>
                      Mở cửa thùng xe <strong>{displayPlate}</strong> tại kho xuất phát:{' '}
                      <strong className={isDoorOpen ? 'text-emerald-600' : 'text-amber-600'}>
                        {isDoorOpen ? 'Đã mở cửa thùng xe' : 'Chưa mở cửa'}
                      </strong>
                    </li>
                    <li>
                      Xác nhận vận chuyển lô hàng, đóng kín cửa thùng xe và đồng bộ cấu hình cảm biến xuống thiết bị Wokwi ESP32 trước khi bấm <strong>"Bắt đầu chuyến xe"</strong>.
                    </li>
                  </ul>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowDoorModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  >
                    Đóng hộp thoại
                  </button>
                  {!isDoorOpen && (
                    <button
                      type="button"
                      disabled={doorSubmitting}
                      onClick={async () => {
                        setDoorSubmitting(true);
                        try {
                          await openTruckDoor({
                            batchCode: selectedBatch.batch_code,
                            action: 'OPEN_FOR_LOADING',
                            driverName: displayDriverName,
                            vehiclePlate: displayPlate,
                          });
                          if (refreshCoreData) await refreshCoreData();
                        } finally {
                          setDoorSubmitting(false);
                        }
                      }}
                      className="px-4 py-2.5 rounded-xl bg-[#134E4A] dark:bg-[#1B6B5C] hover:bg-[#0F3D3A] text-white text-xs font-bold shadow-md cursor-pointer"
                    >
                      1. Mở cửa thùng xe bốc hàng
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={doorSubmitting}
                    onClick={handleConfirmLoadingAndCloseDoor}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-md cursor-pointer"
                  >
                    {doorSubmitting
                      ? 'Đang xác nhận & đóng cửa...'
                      : 'Xác nhận vận chuyển lô hàng & Đóng cửa thùng xe'}
                  </button>
                </div>
              </div>
            ) : isAtDestination ? (
              /* TRƯỜNG HỢP ĐÃ ĐẾN ĐÍCH: MỞ CỬA AN TOÀN VÀ HOÀN TẤT CHUYẾN */
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-900 dark:text-emerald-200 leading-relaxed">
                  Phương tiện <strong>{displayPlate}</strong> đã đến đúng vị trí điểm đích giao hàng. Bạn có xác nhận mở khóa cửa thùng xe để bốc dỡ và hoàn thành bàn giao lô hàng{' '}
                  <strong>{selectedBatch.batch_code}</strong> không?
                </div>
                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowDoorModal(false)}
                    className="px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={doorSubmitting}
                    onClick={handleConfirmOpenDoorAtDestination}
                    className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
                  >
                    {doorSubmitting
                      ? 'Đang xử lý...'
                      : 'Xác nhận mở cửa & Hoàn thành chuyến xe'}
                  </button>
                </div>
              </div>
            ) : (
              /* TRƯỜNG HỢP CHƯA ĐẾN ĐÍCH: CẢNH BÁO + XIN LỆNH ADMIN HOẶC CƯỠNG BỨC MỞ CỬA (BÁO ĐỘNG ĐỎ) */
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  <strong className="block text-sm font-bold text-amber-700 dark:text-amber-300 mb-1">
                    Bạn có chắc muốn mở cửa thùng xe khi chưa hoàn thành chuyến không?
                  </strong>
                  Phương tiện hiện còn cách điểm đích <strong>{remainingKm} km</strong>. Theo quy định an ninh chuỗi lạnh, tài xế cần <strong>xin lệnh phê duyệt từ Quản trị viên (Admin)</strong> trước khi mở cửa giữa đường. Nếu tự ý mở cửa khi chưa được Admin phê duyệt, hệ thống sẽ lập tức phát báo động đỏ vi phạm!
                </div>

                {/* Khu vực nhập lý do xin lệnh mở cửa gửi Admin */}
                <div className="p-4 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-slate-200 dark:border-slate-700 space-y-2.5">
                  <label className="text-xs font-semibold text-[#134E4A] dark:text-[#5EEAD4] block">
                    1. Xin lệnh mở cửa khẩn cấp gửi đến Admin
                  </label>
                  <textarea
                    rows={2}
                    value={doorOpenReason}
                    onChange={(e) => setDoorOpenReason(e.target.value)}
                    placeholder="Nhập lý do cần mở cửa thùng xe khi chưa đến nơi (VD: Kiểm tra sự cố quạt gió lốc lạnh, gia cố lại kiện hàng bị nghiêng...)"
                    className="w-full rounded-lg border border-slate-200/90 bg-white dark:bg-[#0F171A] p-2.5 text-xs focus:outline-none focus:border-[#134E4A] dark:border-[#2E6F40]"
                  />
                  <button
                    type="button"
                    disabled={doorSubmitting}
                    onClick={handleSendDoorRequestToAdmin}
                    className="w-full py-2.5 rounded-lg bg-[#134E4A] dark:bg-[#1B6B5C] hover:bg-[#0F3D3A] text-white text-xs font-semibold shadow-sm transition-all cursor-pointer"
                  >
                    Gửi yêu cầu xin lệnh mở cửa đến Admin
                  </button>
                </div>

                {/* Tùy chọn vẫn cưỡng bức mở cửa khi chưa có lệnh -> Báo động đỏ cho Admin */}
                <div className="pt-3 border-t border-slate-200/90 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDoorModal(false)}
                    className="px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 cursor-pointer"
                  >
                    Đóng lại
                  </button>
                  <button
                    type="button"
                    disabled={doorSubmitting}
                    onClick={handleForceUnauthorizedDoorOpen}
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
                  >
                    Vẫn mở cửa ngay (Không chờ lệnh Admin)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 8. MODAL XEM CHI TIẾT TOÀN DIỆN CHUYẾN XE (TRIP DETAIL MODAL) */}
      {selectedTripDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="max-w-2xl w-full rounded-xl bg-white dark:bg-[#0F171A] border border-slate-200/90 dark:border-slate-800 shadow-2xl p-6 sm:p-8 animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200/90 dark:border-slate-800">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 text-[#134E4A] dark:text-[#5EEAD4] flex items-center justify-center font-bold">
                  <Truck size={20} />
                </div>
                <div>
                  <div className="text-xs font-bold text-neutral-400 uppercase">
                    Hồ sơ chuyến xe chi tiết
                  </div>
                  <div className="text-lg sm:text-xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5] font-mono">
                    {selectedTripDetail.tripId}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTripDetail(null)}
                className="w-9 h-9 rounded-full bg-neutral-100 hover:bg-neutral-200 dark:bg-white/10 dark:hover:bg-white/15 flex items-center justify-center text-neutral-500 dark:text-neutral-300 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div className="p-4 rounded-lg bg-[#134E4A]/10 dark:bg-[#1B6B5C]/15 border border-slate-200 dark:border-slate-700">
                <div className="text-[11px] font-extrabold uppercase text-[#134E4A] dark:text-[#5EEAD4]">
                  Lô hàng vận chuyển
                </div>
                <div className="text-base sm:text-lg font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5">
                  {selectedTripDetail.productName}
                </div>
                <div className="flex items-center gap-2 mt-1 text-xs">
                  <span className="font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">
                    {selectedTripDetail.batchCode}
                  </span>
                  <span className="text-neutral-400">&bull;</span>
                  <span className="text-neutral-500">
                    {selectedTripDetail.category || 'Nông sản chuỗi lạnh'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-neutral-200 dark:border-white/5">
                  <div className="text-neutral-400 font-bold uppercase text-[10px]">
                    Tài xế phụ trách
                  </div>
                  <div className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5">
                    {selectedTripDetail.driverName}
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-neutral-200 dark:border-white/5">
                  <div className="text-neutral-400 font-bold uppercase text-[10px]">
                    Biển số phương tiện
                  </div>
                  <div className="text-sm font-bold font-mono text-[#134E4A] dark:text-[#5EEAD4] mt-0.5">
                    {selectedTripDetail.vehiclePlate}
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-neutral-200 dark:border-white/5">
                  <div className="text-neutral-400 font-bold uppercase text-[10px]">
                    Điểm đến bàn giao
                  </div>
                  <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    {selectedTripDetail.supermarket}
                  </div>
                </div>

                <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-neutral-200 dark:border-white/5">
                  <div className="text-neutral-400 font-bold uppercase text-[10px]">
                    Nhiệt độ TB & Tuân thủ
                  </div>
                  <div className="text-sm font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5 flex items-center gap-2">
                    <span>{selectedTripDetail.avgTemp}°C</span>
                    <span className="text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                      ({selectedTripDetail.complianceScore}% Đạt chuẩn)
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-lg bg-neutral-50 dark:bg-white/[0.02] border border-neutral-200 dark:border-white/5 text-xs">
                <div className="text-neutral-400 font-bold uppercase text-[10px]">
                  Lộ trình vận chuyển
                </div>
                <div className="text-sm font-semibold text-[#1A1A1A] dark:text-[#F5F5F5] mt-0.5">
                  {selectedTripDetail.route}
                </div>
                <div className="flex flex-wrap items-center gap-4 mt-2 pt-2 border-t border-neutral-200 dark:border-white/5 text-neutral-500">
                  <div>
                    <span className="text-neutral-400">Xuất phát:</span>{' '}
                    <strong className="text-neutral-700 dark:text-neutral-300 font-bold">
                      {selectedTripDetail.departureTime}
                    </strong>
                  </div>
                  <div>
                    <span className="text-neutral-400">Đến nơi:</span>{' '}
                    <strong className="text-neutral-700 dark:text-neutral-300 font-bold">
                      {selectedTripDetail.arrivalTime}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-emerald-500/[0.05] border border-emerald-500/20">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase">
                    <ShieldCheck size={16} /> Bằng chứng sổ cái Blockchain (TxHash)
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyTx(selectedTripDetail.blockchainHash)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <Copy size={13} />
                    {copiedTx ? 'Đã sao chép' : 'Sao chép mã TxHash'}
                  </button>
                </div>
                <div className="font-mono text-xs text-neutral-600 dark:text-neutral-300 break-all bg-white/70 dark:bg-black/30 p-2.5 rounded-lg border border-emerald-500/20 mt-2 select-all">
                  {selectedTripDetail.blockchainHash || 'Chưa có TxHash trên Sổ cái'}
                </div>
                <div className="text-[11px] text-neutral-400 mt-1.5 flex items-center gap-1">
                  <span>Đã xác thực chữ ký ECDSA &amp; đồng thuận khối chuỗi lạnh.</span>
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedTripDetail(null)}
                className="px-6 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white dark:bg-white dark:text-neutral-900 font-bold text-xs transition-all shadow-md active:scale-95 cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
