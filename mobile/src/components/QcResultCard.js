import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { commonStyles } from '../styles/commonStyles';

export default function QcResultCard({ qcAuditResult, theme, onApprove, onReject, loading = false }) {
  if (!qcAuditResult) return null;

  const freshnessScore =
    qcAuditResult.aiTtiEvaluation?.ttiFreshnessScore ??
    qcAuditResult.aiFreshnessEvaluation?.ttiFreshnessScore ??
    qcAuditResult.ttiScore ??
    qcAuditResult.ttiFreshnessScore ??
    qcAuditResult.freshness_score ??
    null;
  const recommendation =
    qcAuditResult.recommendation ||
    qcAuditResult.aiTtiEvaluation?.qcRecommendation ||
    qcAuditResult.aiFreshnessEvaluation?.qcRecommendation ||
    'Chưa có khuyến nghị';
  const violationsCount =
    qcAuditResult.breachCount ??
    qcAuditResult.telemetryViolationsCount ??
    qcAuditResult.violations_count ??
    0;
  const merkleValid = qcAuditResult.merkle_valid;
  const hasTti = freshnessScore != null && Number.isFinite(Number(freshnessScore));
  const numericTti = hasTti ? Number(freshnessScore) : null;
  const batchStUp = String(qcAuditResult.batch?.status || '').toUpperCase();
  const fefoPriority = String(qcAuditResult.aiTtiEvaluation?.fefoPriority || qcAuditResult.fefoPriority || '').toUpperCase();
  const backendDiscount = Number(qcAuditResult.suggestedDiscountPercent ?? qcAuditResult.aiTtiEvaluation?.suggestedDiscountPercent ?? 0);
  const isQcLocked = merkleValid === false || (hasTti && numericTti < 50) || fefoPriority === 'CRITICAL_REJECT' || backendDiscount >= 100;
  const isAlreadyDone = ['QC_ACCEPTED', 'ON_SHELF', 'SOLD', 'RECALLED', 'RECALL_PENDING_PRODUCER', 'QC_REJECTED'].includes(batchStUp);
  const isApproved =
    !isQcLocked &&
    (recommendation.toUpperCase().includes('ACCEPT') ||
      recommendation.toUpperCase().includes('ĐẠT') ||
      recommendation.toUpperCase().includes('GIẢM GIÁ') ||
      (hasTti && numericTti >= 50));

  return (
    <View style={[commonStyles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text style={[commonStyles.cardTitle, { color: theme.text }]}>
        Kết quả kiểm toán 72 giờ QC
      </Text>
      <View style={commonStyles.detailRow}>
        <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Điểm TTI tươi ngon:</Text>
        <Text style={[commonStyles.detailVal, { color: theme.accent }]}>
          {freshnessScore != null ? `${Number(freshnessScore).toFixed(1)}%` : '—'}
        </Text>
      </View>
      <View style={commonStyles.detailRow}>
        <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Gốc Merkle Tree:</Text>
        <Text
          style={[
            commonStyles.detailVal,
            {
              color: merkleValid === true ? theme.success : merkleValid === false ? theme.danger : theme.accent,
              fontFamily: 'monospace',
            },
          ]}
        >
          {merkleValid === true
            ? 'KHỚP 100%'
            : merkleValid === false
            ? 'SAI LỆCH SỔ CÁI'
            : 'CHƯA ĐỐI SOÁT'}
        </Text>
      </View>
      <View style={commonStyles.detailRow}>
        <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Số lần vi phạm:</Text>
        <Text style={[commonStyles.detailVal, { color: theme.text }]}>
          {violationsCount} lần
        </Text>
      </View>
      <View style={commonStyles.detailRow}>
        <Text style={[commonStyles.detailLabel, { color: theme.sub }]}>Khuyến nghị:</Text>
        <Text
          style={[
            commonStyles.detailVal,
            { color: isApproved ? theme.success : theme.danger, fontWeight: 'bold' },
          ]}
        >
          {recommendation}
        </Text>
      </View>

      {(onApprove || onReject) && !isAlreadyDone && batchStUp !== 'IN_TRANSIT' && (
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          {onReject && (
            <TouchableOpacity
              onPress={onReject}
              disabled={loading}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: 14,
                backgroundColor: '#EF4444',
                alignItems: 'center',
              }}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>
                  {isQcLocked ? 'PHÁT LỆNH THU HỒI' : 'TỪ CHỐI NHẬN'}
                </Text>
              )}
            </TouchableOpacity>
          )}
          {onApprove && !isQcLocked && (
            <TouchableOpacity
              onPress={onApprove}
              disabled={loading}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: 14,
                backgroundColor: '#10B981',
                alignItems: 'center',
              }}
            >
              {loading ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={{ color: '#FFF', fontWeight: '800', fontSize: 12 }}>
                  KÝ DUYỆT NHẬN
                </Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
  );
}

