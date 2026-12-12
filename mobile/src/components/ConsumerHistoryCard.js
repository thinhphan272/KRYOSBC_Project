import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import {
  DEFAULT_API_BASE,
  fetchConsumerHistoryMobile,
  deleteConsumerHistoryMobile,
} from '../services/api';

export default function ConsumerHistoryCard({
  currentUser,
  apiBaseUrl = DEFAULT_API_BASE,
  jwtToken = '',
  onSelectBatch,
  theme,
}) {
  const [items, setItems] = useState([]);
  const [points, setPoints] = useState(0);
  const [loading, setLoading] = useState(true);
  const [deletingBatch, setDeletingBatch] = useState(null);

  const userKey = currentUser?.username || currentUser?.email || 'guest_consumer';

  const loadHistory = () => {
    setLoading(true);
    fetchConsumerHistoryMobile(apiBaseUrl, userKey, jwtToken)
      .then((histVal) => {
        setPoints(Number(histVal?.points || 0));
        const list = [];
        const histItems = histVal?.items ?? histVal?.history;
        if (Array.isArray(histItems)) {
          histItems.forEach((h, idx) => {
            const parsedDate = h.verifiedAt ? new Date(h.verifiedAt) : null;
            list.push({
              id: `HIST-${h.batchCode || idx}`,
              name: h.productName || h.batchCode,
              batch: h.batchCode,
              date:
                parsedDate && !Number.isNaN(parsedDate.getTime())
                  ? parsedDate.toLocaleString('vi-VN')
                  : '',
              price: h.unitPrice && Number(h.unitPrice) > 0
                ? `${Number(h.unitPrice).toLocaleString('vi-VN')} đ`
                : (h.tempRange || ''),
              status: h.emergencyRecalled ? 'RECALLED' : (h.status || 'ĐÃ LƯU SỔ TAY'),
              store: h.farmName || 'Sổ tay tra cứu cá nhân',
            });
          });
        }
        setItems(list);
      })
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadHistory();
  }, [apiBaseUrl, userKey]);

  const handleRemove = async (batchCode) => {
    if (deletingBatch === batchCode) return;
    setDeletingBatch(batchCode);
    try {
      await deleteConsumerHistoryMobile(apiBaseUrl, userKey, batchCode, jwtToken);
      loadHistory();
    } catch (e) {} finally {
      setDeletingBatch(null);
    }
  };

  const tierLabel =
    points >= 1000 ? 'VIP Kim Cương' : points >= 500 ? 'Thành viên Vàng' : points >= 100 ? 'Thành viên Bạc' : 'Thành viên Mới';

  return (
    <View style={styles.container}>
      <View style={[styles.itemCard, { backgroundColor: theme.accentLight, borderColor: theme.border, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
        <View>
          <Text style={[styles.sectionTitle, { color: theme.accent, marginBottom: 2 }]}>{tierLabel}</Text>
          <Text style={[styles.storeText, { color: theme.sub }]}>Điểm tích lũy truy xuất minh bạch</Text>
        </View>
        <Text style={{ fontSize: 18, fontWeight: '900', color: theme.accent }}>{points} PTS</Text>
      </View>

      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        LỊCH SỬ TRA CỨU &amp; GIAO DỊCH ({items.length})
      </Text>

      {loading ? (
        <View style={[styles.itemCard, { backgroundColor: theme.card, borderColor: theme.border, alignItems: 'center' }]}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.storeText, { color: theme.sub }]}>Đang tải lịch sử từ cơ sở dữ liệu...</Text>
        </View>
      ) : items.length === 0 ? (
        <View style={[styles.itemCard, { backgroundColor: theme.card, borderColor: theme.border, alignItems: 'center' }]}>
          <Text style={[styles.itemName, { color: theme.text }]}>Chưa có dữ liệu lịch sử</Text>
          <Text style={[styles.storeText, { color: theme.sub, textAlign: 'center' }]}>
            Hãy quét mã QR sản phẩm hoặc thanh toán tại quầy POS để đồng bộ lịch sử từ CSDL.
          </Text>
        </View>
      ) : (
        items.map((item) => {
          const stUpper = String(item.status || '').toUpperCase();
          const isRecalledItem = stUpper.includes('RECALL') || stUpper === 'QC_REJECTED';
          return (
          <View
            key={item.id}
            style={[styles.itemCard, { backgroundColor: theme.card, borderColor: isRecalledItem ? '#EF4444' : theme.border }]}
          >
            <View style={styles.topRow}>
              <Text style={[styles.itemId, { color: theme.sub }]}>{item.id}</Text>
              <View style={[styles.badge, isRecalledItem && { backgroundColor: 'rgba(239, 68, 68, 0.16)' }]}>
                <Text style={[styles.badgeText, isRecalledItem && { color: '#EF4444' }]}>{item.status}</Text>
              </View>
            </View>

            <Text style={[styles.itemName, { color: theme.text }]}>{item.name}</Text>

            <View style={styles.infoRow}>
              <Text style={[styles.storeText, { color: theme.sub }]}>📍 {item.store}</Text>
              {item.price !== '' && (
                <Text style={[styles.priceText, { color: theme.accent }]}>{item.price}</Text>
              )}
            </View>

            {item.date !== '' && (
              <Text style={[styles.storeText, { color: theme.sub }]}>🕒 {item.date}</Text>
            )}

            <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
              <TouchableOpacity
                onPress={() => onSelectBatch && onSelectBatch(item.batch)}
                style={[styles.traceBtn, { backgroundColor: theme.accentLight, flex: 1, marginTop: 0 }]}
                activeOpacity={0.8}
              >
                <Text style={[styles.traceBtnText, { color: theme.accent }]}>
                  Tra Cứu Lô: {item.batch} ↗
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleRemove(item.batch)}
                style={[styles.traceBtn, { backgroundColor: 'rgba(239,68,68,0.12)', paddingHorizontal: 14, marginTop: 0 }]}
              >
                <Text style={[styles.traceBtnText, { color: '#EF4444' }]}>✕ Xóa</Text>
              </TouchableOpacity>
            </View>
          </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  itemCard: {
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  itemId: {
    fontSize: 11,
    fontWeight: '700',
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
  },
  badgeText: {
    color: '#10B981',
    fontSize: 10,
    fontWeight: '800',
  },
  itemName: {
    fontSize: 14,
    fontWeight: '800',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: 2,
  },
  storeText: {
    fontSize: 11,
    fontWeight: '500',
  },
  priceText: {
    fontSize: 13,
    fontWeight: '900',
  },
  traceBtn: {
    paddingVertical: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  traceBtnText: {
    fontSize: 11,
    fontWeight: '800',
  },
});

