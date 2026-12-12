package com.smartchain.service;

import com.smartchain.entity.StorageProfile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

@Service
public class RedisPolyglotService {

    private static final Logger log = LoggerFactory.getLogger(RedisPolyglotService.class);

    private final Map<String, Map<String, String>> profileHashes = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Double>> fefoSortedSets = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Double>> riskLeaderboards = new ConcurrentHashMap<>();
    private final Set<String> posSoldQrSet = ConcurrentHashMap.newKeySet();
    private final Set<String> recalledBlacklistQrSet = ConcurrentHashMap.newKeySet();
    private final Map<String, Long> redlockPosKeys = new ConcurrentHashMap<>();
    private final Map<String, Map<String, Object>> soldReceiptDetails = new ConcurrentHashMap<>();
    private final Map<String, String> latestTelemetryCache = new ConcurrentHashMap<>();
    private final Map<String, String> itemStatusMap = new ConcurrentHashMap<>();
    private final List<String> recentRedisCommands = new CopyOnWriteArrayList<>();

    @Value("${REDIS_HOST:${SPRING_DATA_REDIS_HOST:${SPRING_REDIS_HOST:localhost}}}")
    private String redisHost = "localhost";

    @Value("${REDIS_PORT:${SPRING_DATA_REDIS_PORT:${SPRING_REDIS_PORT:6379}}}")
    private int redisPort = 6379;

    @Value("${REDIS_PASSWORD:${SPRING_DATA_REDIS_PASSWORD:${SPRING_REDIS_PASSWORD:redispassword}}}")
    private String redisPassword = "redispassword";

    private static String canonicalCategory(String categoryCode) {
        return MqttIngestionService.normalizeCategoryAlias(categoryCode);
    }

    private static String escapeJson(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
    }

    private synchronized void recordCommand(String cmd) {
        recentRedisCommands.add(0, "[" + Instant.now().toString().substring(11, 19) + "] " + cmd);
        while (recentRedisCommands.size() > 30) {
            recentRedisCommands.remove(recentRedisCommands.size() - 1);
        }
    }

    private void authenticateIfRequired(OutputStream out, InputStream in) throws IOException {
        if (redisPassword != null && !redisPassword.isBlank()) {
            byte[] passBytes = redisPassword.getBytes(StandardCharsets.UTF_8);
            byte[] cmdPrefix = ("*2\r\n$4\r\nAUTH\r\n$" + passBytes.length + "\r\n").getBytes(StandardCharsets.UTF_8);
            out.write(cmdPrefix);
            out.write(passBytes);
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));
            out.flush();
            String authReply = readRespLine(in);
            if (authReply == null || authReply.startsWith("-")) {
                throw new IOException("Redis AUTH failed: " + authReply);
            }
        }
    }

    private String readRespLine(InputStream in) throws IOException {
        java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
        int b;
        int prev = -1;
        while ((b = in.read()) != -1) {
            if (b == '\n' && prev == '\r') {
                byte[] bytes = buf.toByteArray();
                return new String(bytes, 0, Math.max(0, bytes.length - 1), StandardCharsets.UTF_8);
            }
            buf.write(b);
            prev = b;
        }
        if (buf.size() == 0) {
            return null;
        }
        return buf.toString(StandardCharsets.UTF_8);
    }

    private String readRespBulkString(InputStream in, int length) throws IOException {
        if (length < 0) {
            return null;
        }
        byte[] data = in.readNBytes(length);
        if (data.length < length) {
            throw new IOException("Unexpected EOF reading Redis bulk string");
        }
        byte[] crlf = in.readNBytes(2);
        if (crlf.length < 2 || crlf[0] != '\r' || crlf[1] != '\n') {
            throw new IOException("Malformed CRLF after Redis bulk string");
        }
        return new String(data, StandardCharsets.UTF_8);
    }

    // 1. Storage Profiles Hash Operations
    public void cacheStorageProfile(StorageProfile profile) {
        if (profile == null || profile.getCategoryCode() == null) return;
        String cat = canonicalCategory(profile.getCategoryCode());
        String key = "profile:" + cat;
        Map<String, String> hash = new LinkedHashMap<>();
        hash.put("category_name", profile.getCategoryName());
        hash.put("min_temp", String.valueOf(profile.getMinTemp()));
        hash.put("max_temp", String.valueOf(profile.getMaxTemp()));
        hash.put("min_humidity", String.valueOf(profile.getMinHumidity()));
        hash.put("max_humidity", String.valueOf(profile.getMaxHumidity()));
        hash.put("gas_type", profile.getGasType());
        hash.put("max_gas", String.valueOf(profile.getMaxGas()));
        hash.put("shelf_life_days", String.valueOf(profile.getShelfLifeDays()));
        hash.put("base_shelf_life_hours", String.valueOf(profile.getBaseShelfLifeHours()));
        hash.put("synced_at", Instant.now().toString());
        profileHashes.put(key, hash);

        sendRespCommand(
                "HSET", key,
                "category_name", profile.getCategoryName(),
                "min_temp", String.valueOf(profile.getMinTemp()),
                "max_temp", String.valueOf(profile.getMaxTemp()),
                "min_humidity", String.valueOf(profile.getMinHumidity()),
                "max_humidity", String.valueOf(profile.getMaxHumidity()),
                "gas_type", String.valueOf(profile.getGasType()),
                "max_gas", String.valueOf(profile.getMaxGas()),
                "shelf_life_days", String.valueOf(profile.getShelfLifeDays()),
                "base_shelf_life_hours", String.valueOf(profile.getBaseShelfLifeHours()));
        recordCommand(String.format("HSET %s min_temp %s max_temp %s gas_type %s max_gas %s",
                key, profile.getMinTemp(), profile.getMaxTemp(), profile.getGasType(), profile.getMaxGas()));
    }

    public void evictStorageProfile(String categoryCode) {
        if (categoryCode == null || categoryCode.isBlank()) return;
        String cat = canonicalCategory(categoryCode);
        String key = "profile:" + cat;
        profileHashes.remove(key);
        sendRespCommand("DEL", key);
        recordCommand("DEL " + key);
    }

    public Map<String, String> getCachedProfile(String categoryCode) {
        String key = "profile:" + canonicalCategory(categoryCode);
        List<String> lines = sendRespCommandLines("HGETALL", key);
        if (lines != null && lines.size() >= 2 && lines.size() % 2 == 0) {
            Map<String, String> dbHash = new LinkedHashMap<>();
            for (int i = 0; i < lines.size(); i += 2) {
                if (lines.get(i) != null && lines.get(i + 1) != null) {
                    dbHash.put(lines.get(i), lines.get(i + 1));
                }
            }
            profileHashes.put(key, dbHash);
            return dbHash;
        }
        return new LinkedHashMap<>(profileHashes.getOrDefault(key, Collections.emptyMap()));
    }

    public boolean isLiveConnected() {
        String pong = sendRespCommand("PING");
        return "PONG".equalsIgnoreCase(pong);
    }

    public Map<String, Map<String, String>> getAllProfileHashes() {
        List<String> keys = sendRespCommandLines("KEYS", "profile:*");
        if (keys != null) {
            Map<String, Map<String, String>> fresh = new LinkedHashMap<>();
            for (String key : keys) {
                if (key != null && !key.startsWith("profile:batch:")) {
                    String cat = key.replace("profile:", "");
                    Map<String, String> h = getCachedProfile(cat);
                    if (!h.isEmpty()) {
                        fresh.put(key, h);
                    }
                }
            }
            profileHashes.clear();
            profileHashes.putAll(fresh);
            return fresh;
        }
        return new LinkedHashMap<>(profileHashes);
    }

    // 2. FEFO Sorted Set Operations
    public void updateFefoPriorityQueue(String categoryCode, String batchCode, double remainingShelfLifeHours) {
        if (batchCode == null || batchCode.isBlank()) return;
        String cat = canonicalCategory(categoryCode);
        String zsetKey = "fefo:shelf:" + cat;
        double roundedHours = Math.round(remainingShelfLifeHours * 10.0) / 10.0;
        fefoSortedSets.computeIfAbsent(zsetKey, k -> new ConcurrentHashMap<>()).put(batchCode, roundedHours);

        sendRespCommand("ZADD", zsetKey, String.valueOf(roundedHours), batchCode);
        recordCommand(String.format("ZADD %s %.1f %s", zsetKey, roundedHours, batchCode));
    }

    public void removeFromFefoQueue(String categoryCode, String batchCode) {
        if (batchCode == null || batchCode.isBlank()) return;
        if (categoryCode != null && !categoryCode.isBlank()) {
            String cat = canonicalCategory(categoryCode);
            String zsetKey = "fefo:shelf:" + cat;
            Map<String, Double> zmap = fefoSortedSets.get(zsetKey);
            if (zmap != null) zmap.remove(batchCode);
            sendRespCommand("ZREM", zsetKey, batchCode);
            recordCommand(String.format("ZREM %s %s", zsetKey, batchCode));
        } else {
            for (Map.Entry<String, Map<String, Double>> entry : fefoSortedSets.entrySet()) {
                if (entry.getValue().remove(batchCode) != null) {
                    sendRespCommand("ZREM", entry.getKey(), batchCode);
                    recordCommand(String.format("ZREM %s %s", entry.getKey(), batchCode));
                }
            }
        }
    }

    public void removeAllBatchesForCategoryFromFefo(String categoryCode) {
        if (categoryCode == null || categoryCode.isBlank()) return;
        String zsetKey = "fefo:shelf:" + canonicalCategory(categoryCode);
        fefoSortedSets.remove(zsetKey);
        sendRespCommand("DEL", zsetKey);
        recordCommand("DEL " + zsetKey);
    }

    public void hydratePersistedSerials(Collection<String> soldSerials, Collection<String> recalledSerials) {
        if (soldSerials != null && !soldSerials.isEmpty()) {
            posSoldQrSet.addAll(soldSerials);
            List<String> args = new ArrayList<>(List.of("SADD", "pos:sold_qrs"));
            args.addAll(soldSerials);
            sendRespCommand(args.toArray(new String[0]));
        }
        if (recalledSerials != null && !recalledSerials.isEmpty()) {
            recalledBlacklistQrSet.addAll(recalledSerials);
            List<String> args = new ArrayList<>(List.of("SADD", "recall:blacklisted_qrs"));
            args.addAll(recalledSerials);
            sendRespCommand(args.toArray(new String[0]));
        }
    }

    public List<Map<String, Object>> getFefoSortedBatches(String categoryCode, double nominalShelfLifeHours) {
        String cat = canonicalCategory(categoryCode);
        String zsetKey = "fefo:shelf:" + cat;
        List<String> zrangeLines = sendRespCommandLines("ZRANGE", zsetKey, "0", "-1", "WITHSCORES");
        if (zrangeLines != null) {
            Map<String, Double> dbMap = new LinkedHashMap<>();
            if (zrangeLines.size() % 2 == 0) {
                for (int i = 0; i < zrangeLines.size(); i += 2) {
                    String bCode = zrangeLines.get(i);
                    String scoreStr = zrangeLines.get(i + 1);
                    if (bCode != null && scoreStr != null) {
                        try {
                            dbMap.put(bCode, Double.parseDouble(scoreStr));
                        } catch (Exception ignored) {}
                    }
                }
            }
            fefoSortedSets.put(zsetKey, new ConcurrentHashMap<>(dbMap));
        }
        double effectiveNominal = nominalShelfLifeHours > 0 ? nominalShelfLifeHours : resolveNominalHoursFromCache(cat);
        Map<String, Double> zset = fefoSortedSets.getOrDefault(zsetKey, Collections.emptyMap());
        return zset.entrySet().stream()
                .sorted(Map.Entry.comparingByValue())
                .map(entry -> {
                    double remHours = entry.getValue();
                    double freshnessPct = effectiveNominal > 0
                            ? Math.max(0.0, Math.min(100.0, (remHours / effectiveNominal) * 100.0))
                            : 0.0;
                    double discount = AiShelfLifePredictionService.computeDiscountFromFreshness(freshnessPct);
                    String priority = AiShelfLifePredictionService.computeFefoPriorityFromFreshness(freshnessPct);
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("batchCode", entry.getKey());
                    item.put("remainingHours", remHours);
                    item.put("estimatedFreshnessPercent", Math.round(freshnessPct * 10.0) / 10.0);
                    item.put("suggestedDiscountPercent", discount);
                    item.put("fefoPriority", priority);
                    return item;
                })
                .collect(Collectors.toList());
    }

    private double resolveNominalHoursFromCache(String cat) {
        Map<String, String> cached = profileHashes.get("profile:" + cat);
        if (cached != null) {
            String hStr = cached.get("base_shelf_life_hours");
            if (hStr != null) {
                try {
                    double h = Double.parseDouble(hStr);
                    if (h > 0) return h;
                } catch (Exception ignored) {}
            }
            String dStr = cached.get("shelf_life_days");
            if (dStr != null) {
                try {
                    double d = Double.parseDouble(dStr);
                    if (d > 0) return d * 24.0;
                } catch (Exception ignored) {}
            }
        }
        return switch (cat) {
            case "CHILLED_MEAT" -> 120.0;
            case "FRESH_SEAFOOD" -> 72.0;
            case "DAIRY" -> 240.0;
            case "DEEP_FROZEN" -> 2160.0;
            case "DELI_HOT" -> 12.0;
            default -> 168.0;
        };
    }

    public Map<String, List<Map<String, Object>>> getAllFefoQueues() {
        Set<String> allKeys = new LinkedHashSet<>();
        List<String> redisKeys = sendRespCommandLines("KEYS", "fefo:shelf:*");
        if (redisKeys != null) {
            for (String k : redisKeys) {
                if (k != null) allKeys.add(k);
            }
        } else {
            allKeys.addAll(fefoSortedSets.keySet());
        }
        Map<String, List<Map<String, Object>>> result = new LinkedHashMap<>();
        for (String key : allKeys) {
            if (key == null) continue;
            String cat = key.replace("fefo:shelf:", "");
            result.put(key, getFefoSortedBatches(cat, 0.0));
        }
        return result;
    }

    // 3. POS Checkout & Anti-Counterfeit Redlock (2-phase: validate/lock -> confirm commit)
    public synchronized Map<String, Object> acquirePosLockAndCheckState(
            String serialCode, String batchCode, String cashierId) {
        String lockKey = "lock:pos:" + serialCode;

        String blReply = sendRespCommand("SISMEMBER", "recall:blacklisted_qrs", serialCode);
        if (recalledBlacklistQrSet.contains(serialCode) || "1".equals(blReply)) {
            recordCommand(String.format("SISMEMBER recall:blacklisted_qrs %s", serialCode));
            Map<String, Object> res = new LinkedHashMap<>();
            res.put("success", false);
            res.put("httpStatus", 423);
            res.put("fraudDetected", true);
            res.put("alertType", "EMERGENCY_RECALLED_ITEM");
            res.put("error", "RECALLED_ITEM_BLOCKED");
            res.put("serialCode", serialCode);
            res.put("batchCode", batchCode);
            res.put("message", "CẢNH BÁO AN TOÀN THỰC PHẨM: Sản phẩm thuộc lô hàng đang bị THU HỒI KHẨN CẤP! Cấm xuất bán tại POS!");
            return res;
        }

        String soldCheck = sendRespCommand("SISMEMBER", "pos:sold_qrs", serialCode);
        if (posSoldQrSet.contains(serialCode) || "1".equals(soldCheck)) {
            return buildAlreadySoldConflict(serialCode, batchCode);
        }

        String respLockReply = sendRespCommand("SET", lockKey, "LOCKED_BY_" + cashierId, "NX", "EX", "5");
        boolean redisAvailable = isLiveConnected();
        if (!redisAvailable || respLockReply == null || respLockReply.startsWith("-")) {
            Map<String, Object> errRes = new LinkedHashMap<>();
            errRes.put("success", false);
            errRes.put("httpStatus", 503);
            errRes.put("fraudDetected", false);
            errRes.put("error", "REDIS_LOCK_ERROR");
            errRes.put("serialCode", serialCode);
            errRes.put("message", "Không thể chiếm khóa phân tán Redis Redlock: " + (respLockReply != null ? respLockReply : "REDIS_OFFLINE"));
            return errRes;
        }
        if ("NIL".equals(respLockReply)) {
            recordCommand(String.format("SET %s LOCKED NX EX 5", lockKey));
            Map<String, Object> res = new LinkedHashMap<>();
            res.put("success", false);
            res.put("httpStatus", 409);
            res.put("fraudDetected", true);
            res.put("alertType", "CONCURRENT_REDLOCK_COLLISION");
            res.put("error", "ALREADY_SOLD");
            res.put("serialCode", serialCode);
            res.put("message", "CẢNH BÁO REDLOCK: Mã QR đang được quét đồng thời tại một quầy POS khác (Chặn Race Condition)!");
            return res;
        }
        redlockPosKeys.put(serialCode, System.currentTimeMillis());
        recordCommand(String.format("SET %s LOCKED NX EX 5", lockKey));

        String alreadySoldReply = sendRespCommand("SISMEMBER", "pos:sold_qrs", serialCode);
        if ("1".equals(alreadySoldReply)) {
            releasePosCheckoutLock(serialCode);
            return buildAlreadySoldConflict(serialCode, batchCode);
        }

        Map<String, Object> ok = new LinkedHashMap<>();
        ok.put("success", true);
        ok.put("redlockKey", lockKey);
        return ok;
    }

    public synchronized Map<String, Object> commitPosCheckoutToRedis(
            String serialCode, String batchCode, String productName, double price, String cashierId) {
        posSoldQrSet.add(serialCode);
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("receiptId", "POS-INV-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase());
        receipt.put("serialCode", serialCode);
        receipt.put("batchCode", batchCode);
        receipt.put("productName", productName);
        receipt.put("priceVnd", price);
        receipt.put("cashierId", cashierId);
        receipt.put("sealStatus", "SEAL_VOID (ĐÃ BÁN - KHÓA VĨNH VIỄN)");
        receipt.put("soldAt", Instant.now().toString());
        soldReceiptDetails.put(serialCode, receipt);

        sendRespCommand("SADD", "pos:sold_qrs", serialCode);
        sendRespCommand("SETEX", "pos:receipt:" + serialCode, "2592000",
                String.format(Locale.US,
                        "{\"receiptId\":\"%s\",\"batchCode\":\"%s\",\"cashierId\":\"%s\",\"priceVnd\":%.0f,\"soldAt\":\"%s\"}",
                        escapeJson(String.valueOf(receipt.get("receiptId"))),
                        escapeJson(batchCode),
                        escapeJson(cashierId),
                        price,
                        escapeJson(String.valueOf(receipt.get("soldAt")))));
        recordCommand(String.format("SADD pos:sold_qrs %s", serialCode));
        releasePosCheckoutLock(serialCode);

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", true);
        res.put("httpStatus", 200);
        res.put("fraudDetected", false);
        res.put("redlockKey", "lock:pos:" + serialCode);
        res.put("receipt", receipt);
        res.put("message", "Thanh toán POS thành công! Mã QR '" + serialCode + "' đã chuyển sang trạng thái SEAL_VOID.");
        return res;
    }

    public void releasePosCheckoutLock(String serialCode) {
        if (serialCode == null || serialCode.isBlank()) return;
        redlockPosKeys.remove(serialCode);
        sendRespCommand("DEL", "lock:pos:" + serialCode);
    }

    private Map<String, Object> buildAlreadySoldConflict(String serialCode, String batchCode) {
        Map<String, Object> prevReceipt = soldReceiptDetails.get(serialCode);
        if (prevReceipt == null) {
            String receiptJson = sendRespCommand("GET", "pos:receipt:" + serialCode);
            if (receiptJson != null && !receiptJson.isBlank() && !"NIL".equals(receiptJson) && !receiptJson.startsWith("-")) {
                prevReceipt = Map.of("receiptJson", receiptJson);
            } else {
                prevReceipt = Map.of("serialCode", serialCode, "status", "SEAL_VOID");
            }
        }
        recordCommand(String.format("SISMEMBER pos:sold_qrs %s", serialCode));

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("success", false);
        res.put("httpStatus", 409);
        res.put("fraudDetected", true);
        res.put("alertType", "SEAL_VOID_ALREADY_SOLD");
        res.put("error", "ALREADY_SOLD");
        res.put("serialCode", serialCode);
        res.put("batchCode", batchCode);
        res.put("previousSale", prevReceipt);
        res.put("message", "CẢNH BÁO GIAN LẬN (HTTP 409 CONFLICT): Mã QR '" + serialCode +
                "' ĐÃ ĐƯỢC BÁN VÀ VÔ HIỆU HÓA (SEAL_VOID)! Nghi vấn tem QR bị sao chép/tái sử dụng trái phép!");
        return res;
    }

    public synchronized Map<String, Object> processPosCheckoutWithRedlock(
            String serialCode, String batchCode, String productName, double price, String cashierId) {
        Map<String, Object> lockRes = acquirePosLockAndCheckState(serialCode, batchCode, cashierId);
        if (!Boolean.TRUE.equals(lockRes.get("success"))) {
            return lockRes;
        }
        return commitPosCheckoutToRedis(serialCode, batchCode, productName, price, cashierId);
    }

    public void cacheLatestTelemetry(String batchCode, String jsonTelemetry) {
        String key = "telemetry:latest:" + batchCode;
        latestTelemetryCache.put(batchCode, jsonTelemetry);
        sendRespCommand("SETEX", key, "30", jsonTelemetry);
        recordCommand(String.format("SETEX %s 30 %s", key,
                jsonTelemetry.length() > 50 ? jsonTelemetry.substring(0, 50) + "..." : jsonTelemetry));
    }

    public void incrementRiskScore(String categoryCode, String batchCode, double scoreIncrement) {
        String zsetKey = "risk:leaderboard:" + canonicalCategory(categoryCode);
        riskLeaderboards.computeIfAbsent(zsetKey, k -> new ConcurrentHashMap<>())
                .merge(batchCode, scoreIncrement, Double::sum);
        double newScore = riskLeaderboards.get(zsetKey).get(batchCode);
        sendRespCommand("ZINCRBY", zsetKey, String.valueOf(scoreIncrement), batchCode);
        recordCommand(String.format("ZINCRBY %s %.1f %s (Total: %.1f)", zsetKey, scoreIncrement, batchCode, newScore));
    }

    public Map<String, Double> getRiskLeaderboard(String categoryCode) {
        String zsetKey = "risk:leaderboard:" + canonicalCategory(categoryCode);
        List<String> zrangeLines = sendRespCommandLines("ZRANGE", zsetKey, "0", "-1", "WITHSCORES");
        if (zrangeLines != null) {
            Map<String, Double> dbMap = new LinkedHashMap<>();
            if (zrangeLines.size() % 2 == 0) {
                for (int i = 0; i < zrangeLines.size(); i += 2) {
                    if (zrangeLines.get(i) != null && zrangeLines.get(i + 1) != null) {
                        try {
                            dbMap.put(zrangeLines.get(i), Double.parseDouble(zrangeLines.get(i + 1)));
                        } catch (Exception ignored) {}
                    }
                }
            }
            riskLeaderboards.put(zsetKey, new ConcurrentHashMap<>(dbMap));
            return dbMap;
        }
        return new LinkedHashMap<>(riskLeaderboards.getOrDefault(zsetKey, Collections.emptyMap()));
    }

    public void setItemStatus(String serialCode, String status) {
        String key = "item:status:" + serialCode;
        itemStatusMap.put(serialCode, status);
        sendRespCommand("SET", key, status);
        recordCommand(String.format("SET %s %s", key, status));
    }

    public String getItemStatus(String serialCode) {
        String val = sendRespCommand("GET", "item:status:" + serialCode);
        if (val != null && !"NIL".equals(val) && !val.startsWith("-")) {
            itemStatusMap.put(serialCode, val);
            return val;
        }
        return itemStatusMap.getOrDefault(serialCode, "UNKNOWN");
    }

    public void mapBatchToProfile(String batchCode, String categoryCode) {
        String key = "profile:batch:" + batchCode;
        String cat = canonicalCategory(categoryCode);
        sendRespCommand("SETEX", key, "604800", cat);
        recordCommand(String.format("SETEX %s 604800 %s", key, cat));
    }

    public void blacklistRecalledSerials(String batchCode, List<String> serialCodes) {
        if (serialCodes == null || serialCodes.isEmpty()) return;
        recalledBlacklistQrSet.addAll(serialCodes);
        List<String> args1 = new ArrayList<>(List.of("SADD", "recall:blacklisted_qrs"));
        args1.addAll(serialCodes);
        sendRespCommand(args1.toArray(new String[0]));

        List<String> args2 = new ArrayList<>(List.of("SADD", "blacklist:items"));
        args2.addAll(serialCodes);
        sendRespCommand(args2.toArray(new String[0]));

        recordCommand(String.format("SADD blacklist:items %s", String.join(" ", serialCodes)));
        sendRespCommand("SETEX", "recall:lock:" + batchCode, "86400", "RECALLED");
        recordCommand(String.format("SETEX recall:lock:%s 86400 RECALLED", batchCode));

        for (String s : serialCodes) {
            setItemStatus(s, "RECALLED");
        }
    }

    public void clearRecalledSerials(String batchCode, List<String> serialCodes) {
        if (serialCodes != null && !serialCodes.isEmpty()) {
            recalledBlacklistQrSet.removeAll(serialCodes);
            List<String> args1 = new ArrayList<>(List.of("SREM", "recall:blacklisted_qrs"));
            args1.addAll(serialCodes);
            sendRespCommand(args1.toArray(new String[0]));
            List<String> args2 = new ArrayList<>(List.of("SREM", "blacklist:items"));
            args2.addAll(serialCodes);
            sendRespCommand(args2.toArray(new String[0]));
            for (String s : serialCodes) {
                itemStatusMap.remove(s);
                sendRespCommand("DEL", "item:status:" + s);
            }
        }
        if (batchCode != null && !batchCode.isBlank()) {
            sendRespCommand("DEL", "recall:lock:" + batchCode);
        }
    }

    public void purgeTestSerials(Collection<String> serialCodes) {
        if (serialCodes == null || serialCodes.isEmpty()) return;
        posSoldQrSet.removeAll(serialCodes);
        recalledBlacklistQrSet.removeAll(serialCodes);
        for (String s : serialCodes) {
            soldReceiptDetails.remove(s);
            itemStatusMap.remove(s);
            redlockPosKeys.remove(s);
            sendRespCommand("DEL", "pos:receipt:" + s);
            sendRespCommand("DEL", "item:status:" + s);
            sendRespCommand("DEL", "lock:pos:" + s);
        }
        List<String> remSold = new ArrayList<>(List.of("SREM", "pos:sold_qrs"));
        remSold.addAll(serialCodes);
        sendRespCommand(remSold.toArray(new String[0]));
        List<String> remBl1 = new ArrayList<>(List.of("SREM", "recall:blacklisted_qrs"));
        remBl1.addAll(serialCodes);
        sendRespCommand(remBl1.toArray(new String[0]));
        List<String> remBl2 = new ArrayList<>(List.of("SREM", "blacklist:items"));
        remBl2.addAll(serialCodes);
        sendRespCommand(remBl2.toArray(new String[0]));
    }

    public boolean isSerialSold(String serialCode) {
        String reply = sendRespCommand("SISMEMBER", "pos:sold_qrs", serialCode);
        if ("1".equals(reply)) {
            posSoldQrSet.add(serialCode);
            return true;
        }
        if ("0".equals(reply)) {
            posSoldQrSet.remove(serialCode);
            return false;
        }
        return posSoldQrSet.contains(serialCode);
    }

    public boolean isSerialRecalled(String serialCode) {
        String reply = sendRespCommand("SISMEMBER", "recall:blacklisted_qrs", serialCode);
        if ("1".equals(reply)) {
            recalledBlacklistQrSet.add(serialCode);
            return true;
        }
        if ("0".equals(reply)) {
            recalledBlacklistQrSet.remove(serialCode);
            return false;
        }
        return recalledBlacklistQrSet.contains(serialCode);
    }

    public Set<String> getPosSoldQrSet() {
        List<String> members = sendRespCommandLines("SMEMBERS", "pos:sold_qrs");
        if (members != null) {
            posSoldQrSet.clear();
            for (String m : members) {
                if (m != null) posSoldQrSet.add(m);
            }
        }
        return new LinkedHashSet<>(posSoldQrSet);
    }

    public Set<String> getRecalledBlacklistQrSet() {
        List<String> members = sendRespCommandLines("SMEMBERS", "recall:blacklisted_qrs");
        if (members != null) {
            recalledBlacklistQrSet.clear();
            for (String m : members) {
                if (m != null) recalledBlacklistQrSet.add(m);
            }
        }
        return new LinkedHashSet<>(recalledBlacklistQrSet);
    }

    public List<String> getRecentRedisCommands() {
        return new ArrayList<>(recentRedisCommands);
    }

    public String sendRespCommand(String... args) {
        if (args == null || args.length == 0) return null;
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(redisHost, redisPort), 500);
            socket.setSoTimeout(800);

            OutputStream out = socket.getOutputStream();
            InputStream in = socket.getInputStream();
            authenticateIfRequired(out, in);

            java.io.ByteArrayOutputStream reqBuf = new java.io.ByteArrayOutputStream();
            reqBuf.write(("*" + args.length + "\r\n").getBytes(StandardCharsets.UTF_8));
            for (String arg : args) {
                byte[] bytes = (arg != null ? arg : "").getBytes(StandardCharsets.UTF_8);
                reqBuf.write(("$" + bytes.length + "\r\n").getBytes(StandardCharsets.UTF_8));
                reqBuf.write(bytes);
                reqBuf.write("\r\n".getBytes(StandardCharsets.UTF_8));
            }
            out.write(reqBuf.toByteArray());
            out.flush();

            String firstLine = readRespLine(in);
            if (firstLine == null) return null;
            if (firstLine.startsWith("+") || firstLine.startsWith(":")) {
                return firstLine.substring(1);
            } else if (firstLine.startsWith("$-1")) {
                return "NIL";
            } else if (firstLine.startsWith("$")) {
                int len = Integer.parseInt(firstLine.substring(1));
                return readRespBulkString(in, len);
            }
            return firstLine;
        } catch (Exception e) {
            log.warn("[REDIS] RESP command failed ({}): {}", args[0], e.getMessage());
            return null;
        }
    }

    public List<String> sendRespCommandLines(String... args) {
        if (args == null || args.length == 0) return Collections.emptyList();
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(redisHost, redisPort), 500);
            socket.setSoTimeout(800);

            OutputStream out = socket.getOutputStream();
            InputStream in = socket.getInputStream();
            authenticateIfRequired(out, in);

            java.io.ByteArrayOutputStream reqBuf = new java.io.ByteArrayOutputStream();
            reqBuf.write(("*" + args.length + "\r\n").getBytes(StandardCharsets.UTF_8));
            for (String arg : args) {
                byte[] bytes = (arg != null ? arg : "").getBytes(StandardCharsets.UTF_8);
                reqBuf.write(("$" + bytes.length + "\r\n").getBytes(StandardCharsets.UTF_8));
                reqBuf.write(bytes);
                reqBuf.write("\r\n".getBytes(StandardCharsets.UTF_8));
            }
            out.write(reqBuf.toByteArray());
            out.flush();

            String line = readRespLine(in);
            if (line == null || line.startsWith("-") || line.equals("*-1") || !line.startsWith("*")) {
                return null;
            }
            int count = Integer.parseInt(line.substring(1));
            List<String> results = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                String lenLine = readRespLine(in);
                if (lenLine == null) {
                    return null;
                }
                if (lenLine.startsWith("$")) {
                    int len = Integer.parseInt(lenLine.substring(1));
                    results.add(readRespBulkString(in, len));
                } else if (lenLine.startsWith(":") || lenLine.startsWith("+")) {
                    results.add(lenLine.substring(1));
                }
            }
            return results;
        } catch (Exception e) {
            log.warn("[REDIS] RESP lines failed ({}): {}", args[0], e.getMessage());
            return null;
        }
    }
}
