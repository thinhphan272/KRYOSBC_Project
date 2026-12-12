import React, { useState, useEffect } from 'react';
import {
  SafeAreaView,
  ScrollView,
  View,
  Text,
  TextInput,
  StatusBar,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';

// Modular Theme & Services
import { getThemeTokens } from './src/theme/colors';
import {
  DEFAULT_API_BASE,
  fetchAllBatchesMobile,
  fetchTraceData,
  fetchQcAuditData,
  approveQcGateMobile,
  performPosCheckout,
  stockShelfMobile,
  fetchFefoQueuesMobile,
  fetchPosReceiptsMobile,
  saveConsumerHistoryMobile,
  createFoodBatchMobile,
  confirmRecallProducerMobile,
} from './src/services/api';

// Modular UI Components
import Header from './src/components/Header';
import QrInputCard from './src/components/QrInputCard';
import TraceResultCard from './src/components/TraceResultCard';
import QcResultCard from './src/components/QcResultCard';
import PosResultCard from './src/components/PosResultCard';
import MobileAuthScreen from './src/components/MobileAuthScreen';
import UserProfileCard from './src/components/UserProfileCard';
import ConsumerHistoryCard from './src/components/ConsumerHistoryCard';
import DriverTelemetryCard from './src/components/DriverTelemetryCard';

export default function App() {
  const [isDark, setIsDark] = useState(true);
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_BASE);

  // Authentication State: Bắt buộc đăng nhập khi mở app, mặc định null
  const [currentUser, setCurrentUser] = useState(null);
  const [jwtToken, setJwtToken] = useState(null);

  // Active view tab (tailored to role)
  const [activeTab, setActiveTab] = useState('trace'); // trace | history | profile | telemetry | qc | pos

  // Shared inputs & results: để trống ban đầu, không gán cứng mã lô
  const [qrInput, setQrInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [traceResult, setTraceResult] = useState(null);
  const [posStatus, setPosStatus] = useState(null);
  const [qcAuditResult, setQcAuditResult] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [batches, setBatches] = useState([]);
  const [shelfStatusMsg, setShelfStatusMsg] = useState('');
  const [fefoQueues, setFefoQueues] = useState([]);
  const [posReceipts, setPosReceipts] = useState([]);
  const [serverUrlDraft, setServerUrlDraft] = useState(DEFAULT_API_BASE);
  const [prodBatchCode, setProdBatchCode] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('VEG_FRUIT');
  const [prodWeight, setProdWeight] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodStatusMsg, setProdStatusMsg] = useState('');

  const reloadBatches = () => {
    if (!currentUser || !jwtToken) return;
    const role = String(currentUser.role || '').toUpperCase();
    fetchAllBatchesMobile(apiBaseUrl, jwtToken)
      .then((list) => {
        if (!Array.isArray(list)) return;
        const filtered = list.filter((b) => {
          const st = String(b.status || '').toUpperCase();
          if (role === 'QC_INSPECTOR') {
            return ['IN_TRANSIT', 'DELIVERED', 'ARRIVED_AT_STORE', 'QC_ACCEPTED', 'QC_REJECTED', 'ON_SHELF', 'SOLD', 'RECALL_PENDING_PRODUCER', 'RECALLED'].includes(st);
          }
          if (role === 'CASHIER') {
            return ['ON_SHELF', 'SOLD', 'RECALL_PENDING_PRODUCER', 'RECALLED'].includes(st);
          }
          if (role === 'SHELF_OPERATOR') {
            return ['QC_ACCEPTED', 'ON_SHELF', 'SOLD', 'RECALL_PENDING_PRODUCER', 'RECALLED'].includes(st);
          }
          return true;
        });
        setBatches(filtered);
      })
      .catch(() => {});

    if (role === 'SHELF_OPERATOR' || role === 'ADMIN') {
      fetchFefoQueuesMobile(apiBaseUrl, jwtToken)
        .then((qData) => {
          const flat = [];
          if (qData && typeof qData === 'object') {
            Object.entries(qData).forEach(([k, entries]) => {
              const cat = String(k).replace(/^fefo:shelf:/i, '');
              if (Array.isArray(entries)) {
                entries.forEach((e) => flat.push({ ...e, category: cat }));
              }
            });
          }
          flat.sort((a, b) => Number(a.remainingHours ?? a.score ?? 0) - Number(b.remainingHours ?? b.score ?? 0));
          setFefoQueues(flat);
        })
        .catch(() => {});
    }

    if (role === 'CASHIER' || role === 'ADMIN') {
      fetchPosReceiptsMobile(apiBaseUrl, jwtToken)
        .then((rows) => {
          if (Array.isArray(rows)) setPosReceipts(rows.slice(0, 15));
        })
        .catch(() => {});
    }
  };

  useEffect(() => {
    if (!currentUser || !jwtToken) {
      setBatches([]);
      return;
    }
    reloadBatches();
  }, [currentUser, jwtToken, apiBaseUrl]);

  // Active theme tokens
  const theme = getThemeTokens(isDark);

  // Default tab based on role
  const getTabsForRole = (role) => {
    switch (role) {
      case 'CONSUMER':
        return [
          { id: 'trace', label: 'Tra Cứu Tem QR' },
          { id: 'history', label: 'Lịch Sử Mua' },
          { id: 'profile', label: 'Thẻ VIP' },
        ];
      case 'LOGISTICS_DRIVER':
        return [
          { id: 'telemetry', label: 'Xe Lạnh IoT' },
          { id: 'trace', label: 'Tra Cứu Lô' },
          { id: 'profile', label: 'Hồ Sơ Tài Xế' },
        ];
      case 'QC_INSPECTOR':
        return [
          { id: 'qc', label: 'Kiểm Định KCS' },
          { id: 'trace', label: 'Hộ Chiếu Lô' },
          { id: 'profile', label: 'Hồ Sơ KCS' },
        ];
      case 'CASHIER':
        return [
          { id: 'pos', label: 'Thu Ngân POS' },
          { id: 'trace', label: 'Tra Cứu Tem' },
          { id: 'profile', label: 'Hồ Sơ Nhân Sự' },
        ];
      case 'PRODUCER':
        return [
          { id: 'producer', label: 'Nông Trại' },
          { id: 'trace', label: 'Tra Cứu Lô' },
          { id: 'profile', label: 'Hồ Sơ Nông Trại' },
        ];
      case 'SHELF_OPERATOR':
        return [
          { id: 'shelf', label: 'Xếp Kệ FEFO' },
          { id: 'trace', label: 'Tra Cứu Lô' },
          { id: 'profile', label: 'Hồ Sơ Kệ' },
        ];
      case 'ADMIN':
        return [
          { id: 'trace', label: 'Tra Cứu' },
          { id: 'producer', label: 'Nông Trại' },
          { id: 'telemetry', label: 'Xe Lạnh' },
          { id: 'qc', label: 'KCS' },
          { id: 'shelf', label: 'Kệ FEFO' },
          { id: 'pos', label: 'POS' },
          { id: 'profile', label: 'Admin' },
        ];
      default:
        return [
          { id: 'trace', label: 'Tra Cứu' },
          { id: 'profile', label: 'Hồ Sơ' },
        ];
    }
  };

  // Login handler
  const handleLoginSuccess = ({ user, token }) => {
    setCurrentUser(user);
    setJwtToken(token);
    setErrorMsg('');
    if (user.role === 'LOGISTICS_DRIVER') {
      setActiveTab('telemetry');
    } else if (user.role === 'PRODUCER') {
      setActiveTab('producer');
    } else if (user.role === 'QC_INSPECTOR') {
      setActiveTab('qc');
    } else if (user.role === 'SHELF_OPERATOR') {
      setActiveTab('shelf');
    } else if (user.role === 'CASHIER') {
      setActiveTab('pos');
    } else {
      setActiveTab('trace');
    }
  };

  // Logout handler
  const handleLogout = () => {
    setCurrentUser(null);
    setJwtToken(null);
    setTraceResult(null);
    setQcAuditResult(null);
    setPosStatus(null);
    setErrorMsg('');
    setActiveTab('trace');
  };

  const extractQrCode = (rawInput) => {
    let target = String(rawInput || '').trim();
    if (!target) return '';
    if (target.includes('/trace/')) {
      target = target.split('/trace/').pop().split('?')[0].split('#')[0];
    } else if (target.includes('=')) {
      target = target.split('=').pop();
    }
    try { target = decodeURIComponent(target); } catch (e) {}
    return target.trim();
  };

  // Trace handler
  const handleScanTrace = async (customCode) => {
    const code = extractQrCode(customCode || qrInput);
    if (!code || loading) return;
    setLoading(true);
    setPosStatus(null);
    setQcAuditResult(null);
    setErrorMsg('');
    try {
      const data = await fetchTraceData(apiBaseUrl, code);
      setTraceResult(data);
    } catch (e) {
      setTraceResult(null);
      setErrorMsg(e.message || `Không thể kết nối tới ${apiBaseUrl}. Vui lòng kiểm tra backend.`);
    } finally {
      setLoading(false);
    }
  };

  // QC Audit handler
  const handleRunQcAudit = async () => {
    const code = extractQrCode(qrInput);
    if (!code || loading) {
      if (!code) setErrorMsg('Vui lòng nhập hoặc quét mã lô hàng trước khi kiểm toán QC!');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const data = await fetchQcAuditData(apiBaseUrl, code, jwtToken);
      setQcAuditResult(data);
    } catch (e) {
      setErrorMsg(`Lỗi kiểm toán QC: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Shelf FEFO handler
  const handleStockShelfMobile = async (batch) => {
    if (!batch?.batch_code || loading) return;
    setLoading(true);
    setShelfStatusMsg('');
    setErrorMsg('');
    try {
      const cat = String(batch.category || batch.category_code || 'FRESH').toUpperCase();
      const shelfName = `KE-${cat}-01`;
      const staffName = currentUser?.fullName || currentUser?.username || 'Nhân viên kệ';
      await stockShelfMobile(apiBaseUrl, batch.batch_code, shelfName, staffName, jwtToken);
      setShelfStatusMsg(`✓ Đã xếp lô ${batch.batch_code} lên ${shelfName} (FEFO ON_SHELF)!`);
      reloadBatches();
    } catch (e) {
      setErrorMsg(`Lỗi xếp kệ FEFO: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleApproveQcMobile = async (decision) => {
    const targetCode = qcAuditResult?.batch?.batch_code || extractQrCode(qrInput);
    if (!targetCode || loading) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const inspectorName = currentUser?.fullName || currentUser?.username || 'QC Mobile';
      await approveQcGateMobile(
        apiBaseUrl,
        targetCode,
        {
          decision,
          inspector: inspectorName,
          actorRole: currentUser?.role || 'QC_INSPECTOR',
          inspectorNotes: decision === 'ACCEPT' ? 'Đạt chuẩn kiểm định từ Mobile KCS' : 'Không đạt chuẩn kiểm định từ Mobile KCS',
        },
        jwtToken
      );
      const updatedAudit = await fetchQcAuditData(apiBaseUrl, targetCode, jwtToken);
      setQcAuditResult(updatedAudit);
      setShelfStatusMsg(`✓ Smart Contract: Đã ký ${decision} lô ${targetCode}!`);
      reloadBatches();
    } catch (e) {
      setErrorMsg(`Lỗi ký duyệt KCS: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveConsumerHistoryMobile = async (traceRes) => {
    const batch = traceRes?.batch;
    if (!batch?.batch_code || !currentUser?.username || loading) return;
    setLoading(true);
    try {
      await saveConsumerHistoryMobile(
        apiBaseUrl,
        currentUser.username,
        {
          batchCode: batch.batch_code,
          productName: batch.product_name || batch.productName,
          farmName: batch.farm_name || batch.farmName,
          unitPrice: batch.unit_price || batch.unitPrice || 0,
          status: batch.status || 'ON_SHELF',
          emergencyRecalled: Boolean(traceRes?.emergencyRecalled),
        },
        jwtToken
      );
      setShelfStatusMsg(`✓ Đã lưu lô ${batch.batch_code} vào Sổ tay tiêu dùng (+10 điểm)!`);
    } catch (e) {
      setErrorMsg(`Lỗi lưu Sổ tay: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleProducerCreateMobile = async () => {
    if (loading) return;
    const code = prodBatchCode.trim();
    const name = prodName.trim();
    const weight = Number(prodWeight);
    const price = Number(prodPrice);
    if (!code || !name || !(weight > 0) || !(price > 0)) {
      setErrorMsg('Vui lòng nhập đầy đủ Mã lô, Tên sản phẩm, Khối lượng (>0) và Đơn giá (>0).');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    setProdStatusMsg('');
    try {
      await createFoodBatchMobile(
        apiBaseUrl,
        {
          batchCode: code,
          categoryCode: prodCategory,
          productName: name,
          farmOrigin: currentUser?.assignedEntity || currentUser?.fullName || 'Nông trại Liên kết',
          createdBy: currentUser?.username || '',
          weightKg: weight,
          total_weight_kg: weight,
          unitPrice: price,
          unit_price: price,
        },
        jwtToken
      );
      setProdStatusMsg(`✓ Đã khai báo thành công lô ${code} & đúc Genesis #0!`);
      setProdBatchCode('');
      setProdName('');
      setProdWeight('');
      setProdPrice('');
      reloadBatches();
    } catch (e) {
      setErrorMsg(`Lỗi tạo lô hàng: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleProducerConfirmRecallMobile = async (batchCode) => {
    if (loading) return;
    setLoading(true);
    setErrorMsg('');
    try {
      await confirmRecallProducerMobile(
        apiBaseUrl,
        batchCode,
        { producerName: currentUser?.assignedEntity || currentUser?.fullName || 'Nông trại' },
        jwtToken
      );
      setProdStatusMsg(`✓ Đã xác nhận thu hồi lô ${batchCode} về nông trại!`);
      reloadBatches();
    } catch (e) {
      setErrorMsg(`Lỗi xác nhận thu hồi: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  // POS Checkout handler
  const handlePosCheckoutMobile = async () => {
    const cleanSerial = extractQrCode(qrInput);
    if (!cleanSerial || loading) {
      if (!cleanSerial) setErrorMsg('Vui lòng nhập hoặc quét mã tem sản phẩm cần thanh toán!');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const cashierName = currentUser?.fullName || currentUser?.username || 'MOBILE-POS';
      const res = await performPosCheckout(apiBaseUrl, cleanSerial, jwtToken, cashierName);
      setPosStatus(res);
      if (res?.httpCode === 200 || res?.status === 200 || res?.httpStatus === 200) {
        reloadBatches();
      }
    } catch (e) {
      setPosStatus({
        httpCode: 503,
        error: 'NETWORK_ERROR',
        message: `Không kết nối được tới Backend (${apiBaseUrl})`,
      });
    } finally {
      setLoading(false);
    }
  };

  // Nếu chưa đăng nhập: Luôn hiển thị màn hình Đăng Nhập / Đăng Ký Mobile
  if (!currentUser || !jwtToken) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.bg} />
        <Header isDark={isDark} setIsDark={setIsDark} theme={theme} />
        <MobileAuthScreen
          apiBaseUrl={apiBaseUrl}
          onUpdateApiBaseUrl={(nextUrl) => {
            setApiBaseUrl(nextUrl);
            setServerUrlDraft(nextUrl);
          }}
          onLoginSuccess={handleLoginSuccess}
          theme={theme}
        />
      </SafeAreaView>
    );
  }

  const roleTabs = getTabsForRole(currentUser.role);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.bg} />

      {/* Header với thông tin người dùng và nút Đăng Xuất */}
      <Header
        currentUser={currentUser}
        onLogout={handleLogout}
        isDark={isDark}
        setIsDark={setIsDark}
        theme={theme}
      />

      {/* Navigation Tabs theo đúng vai trò */}
      <View style={[styles.tabBar, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.tabsRow}>
          {roleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                onPress={() => setActiveTab(tab.id)}
                style={[
                  styles.tabBtn,
                  active
                    ? { backgroundColor: theme.accent }
                    : { backgroundColor: theme.accentLight },
                ]}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.tabBtnText,
                    active
                      ? { color: '#FFFFFF', fontWeight: '800' }
                      : { color: theme.sub, fontWeight: '600' },
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.scrollBody} showsVerticalScrollIndicator={false}>
        {/* Global Error Banner */}
        {errorMsg !== '' && (
          <View style={[styles.errorCard, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        {/* ============================================================ */}
        {/* VIEW 1: DRIVER TELEMETRY (Dành cho tài xế xe lạnh)            */}
        {/* ============================================================ */}
        {activeTab === 'telemetry' && (
          <DriverTelemetryCard
            theme={theme}
            currentUser={currentUser}
            apiBaseUrl={apiBaseUrl}
            jwtToken={jwtToken}
          />
        )}

        {/* ============================================================ */}
        {/* VIEW 2: TRA CỨU TEM QR (Dành cho Khách hàng & Tất cả vai trò) */}
        {/* ============================================================ */}
        {activeTab === 'trace' && (
          <>
            <QrInputCard
              qrInput={qrInput}
              setQrInput={setQrInput}
              activeRole="TRACE"
              loading={loading}
              batches={batches}
              onScanTrace={() => handleScanTrace(qrInput)}
              onRunQcAudit={handleRunQcAudit}
              onPosCheckout={handlePosCheckoutMobile}
              theme={theme}
            />
            {shelfStatusMsg !== '' && (
              <Text style={{ color: '#10B981', fontSize: 12, fontWeight: '700', textAlign: 'center' }}>
                {shelfStatusMsg}
              </Text>
            )}
            <TraceResultCard
              traceResult={traceResult}
              theme={theme}
              onSaveHistory={currentUser.role === 'CONSUMER' ? handleSaveConsumerHistoryMobile : undefined}
            />
          </>
        )}

        {/* VIEW 2B: NÔNG TRẠI SẢN XUẤT (Dành cho PRODUCER & ADMIN) */}
        {activeTab === 'producer' && (
          <View style={[styles.tabBar, { backgroundColor: theme.card, borderColor: theme.border, borderRadius: 20, padding: 16, gap: 10 }]}>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800' }}>
              Khai báo lô nông sản mới &amp; Xác nhận thu hồi
            </Text>
            {prodStatusMsg !== '' && (
              <Text style={{ color: '#10B981', fontSize: 12, fontWeight: '700' }}>{prodStatusMsg}</Text>
            )}
            <TextInput
              value={prodBatchCode}
              onChangeText={(t) => setProdBatchCode(t.toUpperCase())}
              placeholder="Mã lô hàng (VD: LOT-VEG-2026-888)"
              placeholderTextColor={theme.sub}
              style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, color: theme.text, backgroundColor: theme.bg, fontSize: 12 }}
            />
            <TextInput
              value={prodName}
              onChangeText={setProdName}
              placeholder="Tên sản phẩm tươi sống..."
              placeholderTextColor={theme.sub}
              style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, color: theme.text, backgroundColor: theme.bg, fontSize: 12 }}
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['VEG_FRUIT', 'CHILLED_MEAT', 'FRESH_SEAFOOD'].map((cat) => (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setProdCategory(cat)}
                  style={{
                    flex: 1,
                    paddingVertical: 7,
                    borderRadius: 10,
                    alignItems: 'center',
                    backgroundColor: prodCategory === cat ? theme.accent : theme.bg,
                    borderWidth: 1,
                    borderColor: theme.border,
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: '800', color: prodCategory === cat ? '#FFF' : theme.sub }}>
                    {cat === 'VEG_FRUIT' ? 'Rau củ' : cat === 'CHILLED_MEAT' ? 'Thịt mát' : 'Hải sản'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={prodWeight}
                onChangeText={setProdWeight}
                placeholder="Khối lượng (kg)"
                keyboardType="numeric"
                placeholderTextColor={theme.sub}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, color: theme.text, backgroundColor: theme.bg, fontSize: 12 }}
              />
              <TextInput
                value={prodPrice}
                onChangeText={setProdPrice}
                placeholder="Đơn giá (VNĐ)"
                keyboardType="numeric"
                placeholderTextColor={theme.sub}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, color: theme.text, backgroundColor: theme.bg, fontSize: 12 }}
              />
            </View>
            <TouchableOpacity
              onPress={handleProducerCreateMobile}
              disabled={loading}
              style={{ backgroundColor: theme.accent, paddingVertical: 12, borderRadius: 14, alignItems: 'center' }}
            >
              <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>Tạo Lô &amp; Đúc Genesis #0</Text>
            </TouchableOpacity>

            {batches.filter((b) => String(b.status || '').toUpperCase() === 'RECALL_PENDING_PRODUCER').map((rb) => (
              <View key={rb.batch_code} style={{ marginTop: 6, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#EF4444', backgroundColor: 'rgba(239,68,68,0.1)' }}>
                <Text style={{ color: '#EF4444', fontWeight: '900', fontSize: 12 }}>YÊU CẦU THU HỒI: {rb.batch_code}</Text>
                <Text style={{ color: theme.text, fontSize: 11, marginVertical: 4 }}>{rb.product_name || rb.productName}</Text>
                <TouchableOpacity
                  onPress={() => handleProducerConfirmRecallMobile(rb.batch_code)}
                  style={{ backgroundColor: '#EF4444', paddingVertical: 8, borderRadius: 10, alignItems: 'center', marginTop: 4 }}
                >
                  <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Xác Nhận Thu Hồi Về Nông Trại</Text>
                </TouchableOpacity>
              </View>
            ))}

            <Text style={{ color: theme.sub, fontSize: 11, fontWeight: '800', marginTop: 8 }}>
              Lô hàng của nông trại ({batches.length})
            </Text>
            {batches.slice(0, 10).map((b) => (
              <View key={b.batch_code} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: theme.border, flexDirection: 'row', justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12 }}>{b.batch_code}</Text>
                  <Text style={{ color: theme.text, fontSize: 11 }}>{b.product_name || b.productName}</Text>
                </View>
                <Text style={{ color: theme.sub, fontWeight: '700', fontSize: 11 }}>{b.status}</Text>
              </View>
            ))}
          </View>
        )}

        {/* ============================================================ */}
        {/* VIEW 3: LỊCH SỬ MUA HÀNG (Dành cho Khách hàng)               */}
        {/* ============================================================ */}
        {activeTab === 'history' && (
          <ConsumerHistoryCard
            currentUser={currentUser}
            apiBaseUrl={apiBaseUrl}
            jwtToken={jwtToken}
            onSelectBatch={(batchCode) => {
              setQrInput(batchCode);
              setActiveTab('trace');
              handleScanTrace(batchCode);
            }}
            theme={theme}
          />
        )}

        {/* ============================================================ */}
        {/* VIEW 4: KIỂM ĐỊNH KCS (Dành cho QC Inspector)                 */}
        {/* ============================================================ */}
        {activeTab === 'qc' && (
          <>
            <QrInputCard
              qrInput={qrInput}
              setQrInput={setQrInput}
              activeRole="QC_INSPECTOR"
              loading={loading}
              batches={batches}
              onScanTrace={() => handleScanTrace(qrInput)}
              onRunQcAudit={handleRunQcAudit}
              onPosCheckout={handlePosCheckoutMobile}
              theme={theme}
            />
            <QcResultCard
              qcAuditResult={qcAuditResult}
              theme={theme}
              loading={loading}
              onApprove={() => handleApproveQcMobile('ACCEPT')}
              onReject={() => handleApproveQcMobile('REJECT')}
            />
            {shelfStatusMsg !== '' && (
              <Text style={{ color: '#10B981', fontSize: 12, fontWeight: '700', textAlign: 'center' }}>
                {shelfStatusMsg}
              </Text>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* VIEW 4B: QUẢN LÝ KỆ FEFO (Dành cho SHELF_OPERATOR & ADMIN)   */}
        {/* ============================================================ */}
        {activeTab === 'shelf' && (
          <View style={[styles.tabBar, { backgroundColor: theme.card, borderColor: theme.border, borderRadius: 20, padding: 16 }]}>
            <Text style={{ color: theme.text, fontSize: 15, fontWeight: '800', marginBottom: 8 }}>
              Xếp hàng lên quầy kệ thông minh (FEFO)
            </Text>
            {shelfStatusMsg !== '' && (
              <Text style={{ color: '#10B981', fontSize: 12, fontWeight: '700', marginBottom: 8 }}>
                {shelfStatusMsg}
              </Text>
            )}
            {batches.filter((b) => ['QC_ACCEPTED', 'ON_SHELF', 'SOLD', 'RECALLED', 'RECALL_PENDING_PRODUCER'].includes(String(b.status || '').toUpperCase())).length === 0 ? (
              <Text style={{ color: theme.sub, fontSize: 12 }}>
                Chưa có lô hàng đạt KCS (QC_ACCEPTED) chờ xếp kệ.
              </Text>
            ) : (
              batches
                .filter((b) => ['QC_ACCEPTED', 'ON_SHELF', 'SOLD', 'RECALLED', 'RECALL_PENDING_PRODUCER'].includes(String(b.status || '').toUpperCase()))
                .map((b) => {
                  const stUp = String(b.status || '').toUpperCase();
                  const isWaiting = stUp === 'QC_ACCEPTED';
                  const isSold = stUp === 'SOLD';
                  const isRecalled = stUp.includes('RECALL');
                  return (
                    <View
                      key={b.batch_code}
                      style={{
                        paddingVertical: 10,
                        borderBottomWidth: 1,
                        borderBottomColor: theme.border,
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: isRecalled ? '#EF4444' : theme.accent, fontWeight: '800', fontSize: 12, fontFamily: 'monospace' }}>
                          {b.batch_code}
                        </Text>
                        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                          {b.product_name || b.productName}
                        </Text>
                        <Text style={{ color: theme.sub, fontSize: 11 }}>
                          Trạng thái: {b.status}
                        </Text>
                      </View>
                      {isWaiting ? (
                        <TouchableOpacity
                          onPress={() => handleStockShelfMobile(b)}
                          disabled={loading}
                          style={{ backgroundColor: theme.accent, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 }}
                        >
                          <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Xếp lên kệ</Text>
                        </TouchableOpacity>
                      ) : isRecalled ? (
                        <Text style={{ color: '#EF4444', fontWeight: '900', fontSize: 11 }}>Đã thu hồi</Text>
                      ) : isSold ? (
                        <Text style={{ color: theme.sub, fontWeight: '800', fontSize: 11 }}>Đã bán hết</Text>
                      ) : (
                        <Text style={{ color: '#10B981', fontWeight: '800', fontSize: 11 }}>Đang bày bán</Text>
                      )}
                    </View>
                  );
                })
            )}

            {fefoQueues.length > 0 && (
              <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: theme.border, gap: 6 }}>
                <Text style={{ color: theme.accent, fontWeight: '900', fontSize: 12 }}>
                  Hàng đợi ưu tiên FEFO Redis ({fefoQueues.length})
                </Text>
                {fefoQueues.slice(0, 8).map((fq, idx) => (
                  <View key={`${fq.batchCode || fq.item_code}-${idx}`} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>
                      #{idx + 1} {fq.batchCode || fq.item_code} ({fq.category})
                    </Text>
                    <Text style={{ color: theme.accent, fontSize: 11, fontWeight: '800' }}>
                      Còn {Number(fq.remainingHours ?? fq.score ?? 0).toFixed(1)}h
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}

        {/* ============================================================ */}
        {/* VIEW 5: QUẦY THU NGÂN POS (Dành cho Cashier)                 */}
        {/* ============================================================ */}
        {activeTab === 'pos' && (
          <>
            <QrInputCard
              qrInput={qrInput}
              setQrInput={setQrInput}
              activeRole="CASHIER"
              loading={loading}
              batches={batches}
              onScanTrace={() => handleScanTrace(qrInput)}
              onRunQcAudit={handleRunQcAudit}
              onPosCheckout={handlePosCheckoutMobile}
              theme={theme}
            />
            <PosResultCard posStatus={posStatus} theme={theme} />
            {posReceipts.length > 0 && (
              <View style={[styles.tabBar, { backgroundColor: theme.card, borderColor: theme.border, borderRadius: 20, padding: 14, gap: 6 }]}>
                <Text style={{ color: theme.text, fontSize: 13, fontWeight: '800' }}>
                  Biên lai thu ngân gần đây từ MySQL ({posReceipts.length})
                </Text>
                {posReceipts.map((r, i) => (
                  <View key={r.id || r.serialCode || i} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.border, flexDirection: 'row', justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 11 }}>{r.serialCode}</Text>
                      <Text style={{ color: theme.text, fontSize: 11 }}>{r.productName}</Text>
                    </View>
                    <Text style={{ color: '#10B981', fontWeight: '800', fontSize: 11 }}>
                      {r.finalPrice != null ? `${Number(r.finalPrice).toLocaleString('vi-VN')} đ` : '—'}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </>
        )}

        {/* ============================================================ */}
        {/* VIEW 6: THÔNG TIN HỒ SƠ CÁ NHÂN & THẺ THÀNH VIÊN            */}
        {/* ============================================================ */}
        {activeTab === 'profile' && (
          <>
            <UserProfileCard
              currentUser={currentUser}
              onLogout={handleLogout}
              theme={theme}
            />
            <View style={[styles.tabBar, { backgroundColor: theme.card, borderColor: theme.border, borderRadius: 20, padding: 14, gap: 8 }]}>
              <Text style={{ color: theme.text, fontSize: 12, fontWeight: '800' }}>
                Cấu hình địa chỉ Backend API Server
              </Text>
              <TextInput
                value={serverUrlDraft}
                onChangeText={setServerUrlDraft}
                placeholder="http://192.168.x.x:8080/api/v1"
                placeholderTextColor={theme.sub}
                autoCapitalize="none"
                style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, color: theme.text, backgroundColor: theme.bg, fontSize: 12 }}
              />
              <TouchableOpacity
                onPress={() => {
                  const cleaned = serverUrlDraft.trim().replace(/\/+$/, '');
                  if (cleaned) {
                    setApiBaseUrl(cleaned);
                    setShelfStatusMsg(`✓ Đã cập nhật Server URL: ${cleaned}`);
                  }
                }}
                style={{ backgroundColor: theme.accent, paddingVertical: 10, borderRadius: 12, alignItems: 'center' }}
              >
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 11 }}>Áp dụng URL máy chủ</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  tabBar: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  tabsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBtnText: {
    fontSize: 11,
  },
  scrollBody: {
    padding: 16,
    gap: 14,
  },
  errorCard: {
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
  },
  errorText: {
    color: '#EF4444',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
});
