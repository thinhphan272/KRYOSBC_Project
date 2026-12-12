import React from 'react';
import { View, Text } from 'react-native';
import { commonStyles } from '../styles/commonStyles';

export default function PosResultCard({ posStatus, theme }) {
  if (!posStatus) return null;

  const code = posStatus.httpCode;
  const isSuccess = code === 200;
  const isRecalled = code === 423;
  const isConflict = code === 409;
  const isNotFound = code === 404;

  const title = isSuccess
    ? 'THANH TOÁN THÀNH CÔNG (200 OK)'
    : isRecalled
    ? 'CHẶN GIAO DỊCH: LÔ HÀNG ĐANG BỊ THU HỒI (423 LOCKED)'
    : isConflict
    ? 'CẢNH BÁO: TEM ĐÃ TỪNG THANH TOÁN (409 CONFLICT)'
    : isNotFound
    ? 'KHÔNG TÌM THẤY MÃ TEM TRÊN HỆ THỐNG (404)'
    : `LỖI THANH TOÁN POS (HTTP ${code || 'ERR'})`;

  const subNotice = isRecalled
    ? 'Sản phẩm thuộc lô hàng có lệnh thu hồi an toàn thực phẩm. Thu ngân bắt buộc giữ lại hàng và không cho phép thanh toán!'
    : isConflict
    ? 'Cơ chế khóa phân tán đã phát hiện và chặn thành công hành vi quét lại tem đã bán!'
    : isNotFound
    ? 'Vui lòng kiểm tra lại mã tem QR trên bao bì sản phẩm.'
    : 'Vui lòng kiểm tra kết nối máy chủ hoặc thử lại.';

  return (
    <View
      style={[
        commonStyles.card,
        {
          backgroundColor: theme.card,
          borderColor: isSuccess ? theme.success : theme.danger,
        },
      ]}
    >
      <Text
        style={[
          commonStyles.cardTitle,
          { color: isSuccess ? theme.success : theme.danger },
        ]}
      >
        {title}
      </Text>
      <Text style={[commonStyles.cardDesc, { color: theme.text, marginTop: 4 }]}>
        {posStatus.message || JSON.stringify(posStatus)}
      </Text>
      {!isSuccess && (
        <Text style={{ color: theme.danger, fontSize: 11, fontWeight: '700', marginTop: 4 }}>
          {subNotice}
        </Text>
      )}
    </View>
  );
}

