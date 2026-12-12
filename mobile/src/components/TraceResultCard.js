import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { commonStyles } from '../styles/commonStyles';

export default function TraceResultCard({ traceResult, theme, onSaveHistory }) {
  if (!traceResult) return null;

  const batch = traceResult?.batch || {};
  const ai = traceResult?.aiTtiEvaluation || traceResult?.aiFreshnessEvaluation || {};
  const verify = traceResult?.blockchainVerification || {};
  const profile = traceResult?.storageProfile || {};
  const tj = batch.transportJourney || batch.transport_journey || {};

  const batchStatusUpper = String(batch.status || '').toUpperCase();
  const itemStatusUpper = String(
    traceResult?.itemUnit?.status || traceResult?.itemStatus || ''
  ).toUpperCase();
  const isRecalled =
    Boolean(traceResult?.emergencyRecalled) ||
    batchStatusUpper.includes('RECALL') ||
    batchStatusUpper === 'QC_REJECTED' ||
    itemStatusUpper.includes('RECALL') ||
    itemStatusUpper.includes('BLACKLIST');
  const isSealVoid =
    Boolean(traceResult?.sealVoidAlreadySold) ||
    Boolean(traceResult?.antiCounterfeitAlert) ||
    itemStatusUpper.includes('SOLD') ||
    itemStatusUpper.includes('VOID');

  const ttiScore = ai.ttiFreshnessScore ?? ai.freshness_score ?? null;
  const remainingHours = ai.remainingShelfLifeHours ?? ai.remaining_shelf_life_hours ?? null;
  const isChainValid = verify.chainValid ?? verify.valid ?? null;
  const productName = batch.product_name || batch.productName || 'Chưa có tên sản phẩm';
  const farmOrigin = batch.farm_name || batch.farmName || batch.farm_origin || 'Chưa cập nhật';
  const vehiclePlate = tj.vehicle_plate || batch.transport_vehicle_plate || batch.vehicle_plate || 'Chưa phân công';

  return (
    <View style={styles.container}>
      {(isRecalled || isSealVoid) && (
        <View
          style={{
            borderRadius: 20,
            padding: 14,
            backgroundColor: 'rgba(239, 68, 68, 0.14)',
            borderWidth: 1.5,
            borderColor: '#EF4444',
          }}
        >
          <Text style={{ color: '#EF4444', fontWeight: '900', fontSize: 13 }}>
            {isRecalled
              ? '🚨 CẢNH BÁO THU HỒI KHẨN CẤP (SEAL_VOID)'
              : '⚠️ CẢNH BÁO TEM ĐÃ HỦY / ĐÃ BÁN TRƯỚC ĐÓ'}
          </Text>
          <Text style={{ color: theme.text, fontSize: 11.5, marginTop: 4 }}>
            {traceResult?.warningMessage ||
              batch.qc_inspection?.notes ||
              'Sản phẩm này không còn hiệu lực lưu hành hoặc tem niêm phong đã bị hủy trên hệ thống POS.'}
          </Text>
        </View>
      )}
      {/* Hero Card */}
      <View style={[styles.heroCard, { backgroundColor: theme.heroGrad }]}>
        <Text style={styles.heroSub}>BLOCKCHAIN VERIFIED • SỔ CÁI MINH BẠCH</Text>
        <Text style={styles.heroTitle}>{productName}</Text>
        <Text style={styles.heroBatch}>Mã lô: {batch.batch_code || '—'}</Text>

        <View style={styles.heroBadgeRow}>
          <View style={styles.heroPill}>
            <Text style={styles.heroPillText}>
              TTI: {ttiScore != null ? `${Number(ttiScore).toFixed(1)}%` : 'Đang tính'}
            </Text>
          </View>
          <View style={styles.heroPill}>
            <Text style={styles.heroPillText}>
              {isChainValid === true
                ? 'SỔ CÁI HỢP LỆ'
                : isChainValid === false
                ? 'CẢNH BÁO SAI LỆCH'
                : 'CHƯA XÁC THỰC'}
            </Text>
          </View>
        </View>
      </View>

      {/* Chi Tiết Vi Khí Hậu & Nguồn Gốc */}
      <View style={[commonStyles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[commonStyles.cardTitle, { color: theme.text }]}>
          Thông tin vi khí hậu chuỗi lạnh
        </Text>
        <View style={commonStyles.detailRow}>
          <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Nguồn gốc:</Text>
          <Text style={[commonStyles.detailVal, { color: theme.text }]}>{farmOrigin}</Text>
        </View>
        <View style={commonStyles.detailRow}>
          <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Phương tiện vận chuyển:</Text>
          <Text style={[commonStyles.detailVal, { color: theme.accent, fontFamily: 'monospace' }]}>
            {vehiclePlate}
          </Text>
        </View>
        <View style={commonStyles.detailRow}>
          <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Dải nhiệt độ an toàn:</Text>
          <Text style={[commonStyles.detailVal, { color: theme.accent }]}>
            {profile.minTemp != null && profile.maxTemp != null
              ? `${profile.minTemp}°C – ${profile.maxTemp}°C`
              : 'Chưa có quy chuẩn'}
          </Text>
        </View>
        <View style={commonStyles.detailRow}>
          <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Khí chỉ thị hư hỏng:</Text>
          <Text style={[commonStyles.detailVal, { color: theme.text }]}>
            {profile.gasType && profile.gasType !== 'NONE'
              ? `${profile.gasType}${profile.maxGas > 0 ? ` ≤ ${profile.maxGas} ppm` : ''}`
              : 'Không yêu cầu'}
          </Text>
        </View>
        <View style={commonStyles.detailRow}>
          <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Thời gian lưu kệ dự kiến:</Text>
          <Text style={[commonStyles.detailVal, { color: theme.text }]}>
            {remainingHours != null ? `${Number(remainingHours).toFixed(1)} giờ (Mô hình Arrhenius)` : 'Chưa tính toán'}
          </Text>
        </View>
        {onSaveHistory && batch.batch_code && (
          <TouchableOpacity
            onPress={() => onSaveHistory(traceResult)}
            style={{
              marginTop: 12,
              backgroundColor: theme.accent,
              paddingVertical: 11,
              borderRadius: 14,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>
              ★ Lưu vào Sổ tay tiêu dùng (+10 điểm)
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  heroCard: {
    borderRadius: 24,
    padding: 20,
    shadowColor: '#F95716',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
    elevation: 4,
  },
  heroSub: {
    color: 'rgba(255, 255, 255, 0.85)',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '800',
    marginTop: 6,
    letterSpacing: -0.3,
  },
  heroBatch: {
    color: 'rgba(255, 255, 255, 0.9)',
    fontSize: 12,
    fontFamily: 'monospace',
    marginTop: 2,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  heroPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  heroPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
});

