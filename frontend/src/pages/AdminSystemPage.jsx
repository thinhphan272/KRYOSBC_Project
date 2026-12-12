import React, { useState } from 'react';
import {
  Database,
  Layers,
  Lightning,
  Activity,
  Target,
  Thermometer,
} from '../components/MomentumIcons';
import { downloadCassandraCsv, downloadMongoJson } from '../services/api';

export default function AdminSystemPage({
  nosqlOverview = null,
  profiles = [],
  onRefreshNoSql = null,
}) {
  const [exportError, setExportError] = useState('');
  const [exportingType, setExportingType] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (!onRefreshNoSql || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshNoSql();
    } finally {
      setRefreshing(false);
    }
  };

  const handleAuthenticatedExport = async (type) => {
    setExportError('');
    setExportingType(type);
    try {
      const blob = type === 'cassandra' ? await downloadCassandraCsv() : await downloadMongoJson();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = type === 'cassandra' ? 'cassandra_telemetry.csv' : 'mongodb_batches_blocks.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setExportError(err?.response?.data?.message || err?.message || 'Xuất dữ liệu thất bại.');
    } finally {
      setExportingType(null);
    }
  };
  const CARD =
    'rounded-xl border border-slate-200/90 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]';

  const mysqlInfo = nosqlOverview?.mysql || {};
  const mongoInfo = nosqlOverview?.mongodb || {};
  const redisInfo = nosqlOverview?.redis || {};
  const cassandraInfo = nosqlOverview?.cassandra || {};
  const neo4jInfo = nosqlOverview?.neo4j || {};

  const hasOverview = Boolean(nosqlOverview);
  const dbCards = [
    {
      name: mysqlInfo.databaseProduct ? `MySQL (${mysqlInfo.databaseProduct})` : 'MySQL',
      role: 'RBAC, Profiles & POS Orders',
      status: !hasOverview ? 'ĐANG TẢI' : mysqlInfo.liveConnected === true ? 'LIVE' : 'OFFLINE',
      isLive: hasOverview && mysqlInfo.liveConnected === true,
      count: hasOverview && mysqlInfo.liveConnected === true
        ? `${mysqlInfo.storageProfilesCount ?? '—'} Profiles • ${mysqlInfo.usersCount ?? '—'} Users • ${mysqlInfo.orderItemsCount ?? '—'} POS`
        : (mysqlInfo.error || 'Chưa có dữ liệu kết nối'),
      icon: Database,
      tint: '#0284C7',
    },
    {
      name: mongoInfo.databaseProduct || 'MongoDB',
      role: 'Polymorphic Batches & Ledger',
      status: !hasOverview ? 'ĐANG TẢI' : mongoInfo.liveConnected ? 'LIVE' : (mongoInfo.mode || 'OFFLINE'),
      isLive: hasOverview && Boolean(mongoInfo.liveConnected),
      count: hasOverview && mongoInfo.liveConnected
        ? `${mongoInfo.foodBatchesCount ?? '—'} Lô • ${mongoInfo.blockchainBlocksCount ?? '—'} Blocks`
        : (mongoInfo.error || 'Chưa có dữ liệu kết nối'),
      icon: Layers,
      tint: '#10B981',
    },
    {
      name: redisInfo.databaseProduct || 'Redis',
      role: 'FEFO ZSET & Anti-Fraud Lock',
      status: !hasOverview ? 'ĐANG TẢI' : redisInfo.liveConnected ? 'LIVE' : (redisInfo.mode || 'OFFLINE'),
      isLive: hasOverview && Boolean(redisInfo.liveConnected),
      count: hasOverview && redisInfo.liveConnected
        ? `${redisInfo.posSoldQrCount ?? 0} POS Sold • ${redisInfo.recalledBlacklistCount ?? 0} Recalled`
        : (redisInfo.error || 'Chưa có dữ liệu kết nối'),
      icon: Lightning,
      tint: '#134E4A',
    },
    {
      name: cassandraInfo.databaseProduct || 'Apache Cassandra',
      role: 'Time-Series IoT Telemetry',
      status: !hasOverview ? 'ĐANG TẢI' : cassandraInfo.liveConnected ? 'LIVE' : (cassandraInfo.mode || 'OFFLINE'),
      isLive: hasOverview && Boolean(cassandraInfo.liveConnected),
      count: hasOverview && cassandraInfo.liveConnected
        ? `${cassandraInfo.totalRowsStored ?? '—'} Bản Ghi Đo`
        : (cassandraInfo.error || 'Chưa có dữ liệu kết nối'),
      icon: Activity,
      tint: '#8B5CF6',
    },
    {
      name: neo4jInfo.databaseProduct || 'Neo4j',
      role: 'Multi-Hop Recall Graph',
      status: !hasOverview ? 'ĐANG TẢI' : neo4jInfo.liveConnected ? 'LIVE' : (neo4jInfo.mode || 'OFFLINE'),
      isLive: hasOverview && Boolean(neo4jInfo.liveConnected),
      count: hasOverview && neo4jInfo.liveConnected
        ? `${neo4jInfo.nodesCount ?? '—'} Nodes • ${neo4jInfo.edgesCount ?? '—'} Edges (${neo4jInfo.queryTimeMs ?? 0}ms)`
        : (neo4jInfo.error || 'Chưa có dữ liệu kết nối'),
      icon: Target,
      tint: '#F59E0B',
    },
  ];

  const profileRows = Array.isArray(profiles)
    ? profiles.map((p) => ({
        code: p.categoryCode,
        name: p.categoryName,
        temp: `${p.minTemp}°C – ${p.maxTemp}°C`,
        gas: p.maxGas && Number(p.maxGas) > 0
          ? `${p.gasType || 'GAS'} ≤ ${p.maxGas} ppm`
          : (p.gasType || 'Không yêu cầu'),
        rule: `Độ ẩm ${p.minHumidity ?? 0}%–${p.maxHumidity ?? 100}% • HSD chuẩn ${p.shelfLifeDays ?? '—'} ngày`,
      }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[#1A1A1A] dark:text-[#F5F5F5]">
            Quản lý hệ thống
          </h2>
          <p className="text-xs text-neutral-400 mt-0.5">
            Tổng quan trạng thái kết nối thật và số liệu từ 5 cơ sở dữ liệu chuyên biệt
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap gap-2">
            {onRefreshNoSql && (
              <button
                type="button"
                disabled={refreshing}
                onClick={handleRefresh}
                className="px-3.5 py-1.5 rounded-md bg-[#134E4A] dark:bg-[#1B6B5C] text-xs font-bold text-white hover:brightness-105 transition-all cursor-pointer disabled:opacity-50"
              >
                {refreshing ? 'Đang làm mới...' : 'Làm mới 5-DB'}
              </button>
            )}
            <button
              type="button"
              disabled={exportingType === 'cassandra'}
              onClick={() => handleAuthenticatedExport('cassandra')}
              className="px-3.5 py-1.5 rounded-md border border-slate-200/90 dark:border-slate-800 text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:text-[#134E4A] dark:text-[#5EEAD4] transition-colors cursor-pointer disabled:opacity-50"
            >
              {exportingType === 'cassandra' ? 'Đang xuất CSV...' : 'Xuất CSV Cassandra'}
            </button>
            <button
              type="button"
              disabled={exportingType === 'mongodb'}
              onClick={() => handleAuthenticatedExport('mongodb')}
              className="px-3.5 py-1.5 rounded-md border border-slate-200/90 dark:border-slate-800 text-xs font-bold text-[#1A1A1A] dark:text-[#F5F5F5] hover:text-[#134E4A] dark:text-[#5EEAD4] transition-colors cursor-pointer disabled:opacity-50"
            >
              {exportingType === 'mongodb' ? 'Đang xuất JSON...' : 'Xuất JSON MongoDB'}
            </button>
          </div>
          {exportError && (
            <span className="text-[11px] font-semibold text-red-500">{exportError}</span>
          )}
        </div>
      </div>

      {/* 5 NoSQL Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        {dbCards.map((db) => (
          <div
            key={db.name}
            className="rounded-xl sm:rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-sm dark:border-slate-800 dark:bg-[#0F171A]"
          >
            <div className="flex items-center justify-between gap-1">
              <span
                className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-lg shrink-0"
                style={{ backgroundColor: `${db.tint}1A`, color: db.tint }}
              >
                <db.icon size={17} />
              </span>
              <span
                className={`text-[9.5px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full truncate ${
                  db.isLive
                    ? 'text-emerald-600 bg-emerald-500/10'
                    : 'text-amber-600 bg-amber-500/10'
                }`}
              >
                {db.status}
              </span>
            </div>
            <div className="text-[13px] sm:text-sm font-bold mt-2.5 sm:mt-3 text-[#1A1A1A] dark:text-[#F5F5F5] truncate">{db.name}</div>
            <div className="text-[10.5px] sm:text-[11px] text-neutral-400 mt-0.5 truncate">{db.role}</div>
            <div className="text-[10.5px] sm:text-[11px] font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4] mt-2 break-words">{db.count}</div>
          </div>
        ))}
      </div>

      {/* Storage Profiles Editor */}
      <div className={CARD}>
        <h3 className="text-base font-bold text-[#1A1A1A] dark:text-[#F5F5F5] mb-4 flex items-center gap-2">
          <Thermometer size={18} className="text-[#134E4A] dark:text-[#5EEAD4]" />
          Cấu hình {profileRows.length} quy chuẩn vi khí hậu (MySQL + Cache Redis)
        </h3>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-left text-xs min-w-[700px]">
            <thead>
              <tr className="border-b border-slate-200/90 dark:border-slate-800 text-neutral-400 font-bold uppercase tracking-wider text-[10px]">
                <th className="pb-3">Mã Ngành Hàng</th>
                <th className="pb-3">Tên Phân Hệ</th>
                <th className="pb-3">Dải Nhiệt Độ An Toàn</th>
                <th className="pb-3">Ngưỡng Khí Gas</th>
                <th className="pb-3">Quy Chuẩn Vi Khí Hậu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
              {profileRows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-neutral-400">
                    Đang tải cấu hình quy chuẩn từ MySQL...
                  </td>
                </tr>
              ) : (
                profileRows.map((cat) => (
                  <tr key={cat.code} className="hover:bg-slate-50 dark:hover:bg-white/[0.01]">
                    <td className="py-3 font-mono font-bold text-[#134E4A] dark:text-[#5EEAD4]">{cat.code}</td>
                    <td className="py-3 font-semibold">{cat.name}</td>
                    <td className="py-3 font-mono">{cat.temp}</td>
                    <td className="py-3 font-mono text-amber-500">{cat.gas}</td>
                    <td className="py-3 text-neutral-400">{cat.rule}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

