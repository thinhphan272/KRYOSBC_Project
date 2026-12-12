import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { commonStyles } from '../styles/commonStyles';

export default function QrInputCard({
  qrInput,
  setQrInput,
  activeRole,
  loading,
  batches = [],
  onScanTrace,
  onRunQcAudit,
  onPosCheckout,
  theme,
}) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanLockedRef = React.useRef(false);

  const handleToggleCamera = async () => {
    if (cameraOpen) {
      setCameraOpen(false);
      return;
    }
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res?.granted) return;
    }
    scanLockedRef.current = false;
    setCameraOpen(true);
  };

  const quickCodes = React.useMemo(() => {
    const list = Array.isArray(batches) ? batches : [];
    if (activeRole === 'CASHIER' || activeRole === 'POS_CASHIER') {
      const serials = [];
      for (const b of list) {
        if (String(b.status || '').toUpperCase() !== 'ON_SHELF') continue;
        const items = b.item_qr_serials || b.itemQrSerials || [];
        for (const it of items) {
          const st = String(it.status || '').toUpperCase();
          if (!st.includes('SOLD') && !st.includes('VOID') && !st.includes('RECALL')) {
            serials.push(it.serial_code || it.serialCode);
            if (serials.length >= 3) return serials;
          }
        }
      }
      return serials;
    }
    return list
      .map((b) => b.batch_code || b.batchCode)
      .filter(Boolean)
      .slice(0, 3);
  }, [batches, activeRole]);

  return (
    <View style={[commonStyles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text style={[commonStyles.cardTitle, { color: theme.text }]}>
        Mã QR lô hàng / tem sản phẩm
      </Text>
      <Text style={[commonStyles.cardDesc, { color: theme.sub }]}>
        Nhập hoặc quét mã vạch / tem QR từ camera di động:
      </Text>

      {/* Input + Camera Toggle */}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <TextInput
          style={[
            styles.input,
            {
              flex: 1,
              marginBottom: 0,
              color: theme.text,
              borderColor: theme.border,
              backgroundColor: theme.bg,
            },
          ]}
          value={qrInput}
          onChangeText={setQrInput}
          placeholder="Nhập mã lô hoặc mã tem QR..."
          placeholderTextColor={theme.sub}
          autoCapitalize="characters"
        />
        <TouchableOpacity
          onPress={handleToggleCamera}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 11,
            borderRadius: 14,
            backgroundColor: cameraOpen ? '#EF4444' : theme.accentLight,
          }}
        >
          <Text style={{ color: cameraOpen ? '#FFF' : theme.accent, fontWeight: '800', fontSize: 11 }}>
            {cameraOpen ? 'Đóng' : '📷 Quét'}
          </Text>
        </TouchableOpacity>
      </View>

      {cameraOpen && (
        <View style={{ height: 220, borderRadius: 16, overflow: 'hidden', marginBottom: 10 }}>
          <CameraView
            style={{ flex: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (data && !scanLockedRef.current) {
                scanLockedRef.current = true;
                let cleaned = String(data).trim();
                if (cleaned.includes('/trace/')) {
                  cleaned = cleaned.split('/trace/').pop().split('?')[0].split('#')[0];
                }
                try { cleaned = decodeURIComponent(cleaned); } catch (e) {}
                setQrInput(cleaned.trim());
                setCameraOpen(false);
              }
            }}
          />
        </View>
      )}

      {/* Quick Select Chips (từ CSDL thật) */}
      {quickCodes.length > 0 && (
        <View style={styles.chipsRow}>
          {quickCodes.map((code) => (
            <TouchableOpacity
              key={code}
              onPress={() => setQrInput(code)}
              style={[styles.chip, { backgroundColor: theme.accentLight }]}
            >
              <Text style={[styles.chipText, { color: theme.accent }]}>{code}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {/* Action Button */}
      <View style={styles.actionRow}>
        {activeRole !== 'QC_INSPECTOR' && activeRole !== 'CASHIER' && activeRole !== 'INBOUND_QC' && activeRole !== 'POS_CASHIER' && (
          <TouchableOpacity
            onPress={onScanTrace}
            disabled={loading}
            style={[commonStyles.primaryBtn, { backgroundColor: theme.accent }]}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={commonStyles.btnText}>Tra cứu hộ chiếu số</Text>
            )}
          </TouchableOpacity>
        )}

        {(activeRole === 'QC_INSPECTOR' || activeRole === 'INBOUND_QC') && (
          <TouchableOpacity
            onPress={onRunQcAudit}
            disabled={loading}
            style={[commonStyles.primaryBtn, { backgroundColor: theme.accent }]}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={commonStyles.btnText}>Kiểm toán TTI 72h</Text>
            )}
          </TouchableOpacity>
        )}

        {(activeRole === 'CASHIER' || activeRole === 'POS_CASHIER') && (
          <TouchableOpacity
            onPress={onPosCheckout}
            disabled={loading}
            style={[commonStyles.primaryBtn, { backgroundColor: theme.accent }]}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={commonStyles.btnText}>Thanh toán & hủy tem</Text>
            )}
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  input: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 8,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  chipText: {
    fontSize: 10.5,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  actionRow: {
    flexDirection: 'row',
  },
});

