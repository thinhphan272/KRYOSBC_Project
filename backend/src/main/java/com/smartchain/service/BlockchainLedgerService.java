package com.smartchain.service;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.Filters;
import com.mongodb.client.model.ReplaceOptions;
import com.mongodb.client.model.Sorts;
import com.smartchain.model.BlockchainBlock;
import com.smartchain.model.FoodBatchDocument;
import jakarta.annotation.PostConstruct;
import org.bson.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

@Service
public class BlockchainLedgerService {

    private static final Logger log = LoggerFactory.getLogger(BlockchainLedgerService.class);
    public static final String GENESIS_PREV_HASH = "0000000000000000000000000000000000000000000000000000000000000000";
    private static final String ENC_PREFIX = "ENC-GCM:";

    private final Map<String, FoodBatchDocument> batchCollection = new ConcurrentHashMap<>();
    private final Map<String, FoodBatchDocument.ItemQrSerial> qrSerialIndex = new ConcurrentHashMap<>();
    private final List<BlockchainBlock> ledgerCollection = new CopyOnWriteArrayList<>();
    private final List<Map<String, Object>> dynamicCompletedTrips = new CopyOnWriteArrayList<>();
    private final Map<String, List<Map<String, Object>>> consumerHistoryStore = new ConcurrentHashMap<>();
    private final Map<String, KeyPair> actorKeyPairs = new ConcurrentHashMap<>();

    @Autowired(required = false)
    private MongoClient mongoClient;

    @Value("${MONGO_DATABASE:supermarket_mongo}")
    private String mongoDbName;

    @Value("${jwt.secret:SmartChainDevOnlyKeyChangeInProdMinimum32Bytes2026!}")
    private String pkiWrappingSecret = "SmartChainDevOnlyKeyChangeInProdMinimum32Bytes2026!";

    private volatile String lastMongoError = null;

    public boolean isLiveConnected() {
        if (mongoClient == null) return false;
        try {
            mongoClient.getDatabase(mongoDbName).runCommand(new Document("ping", 1));
            lastMongoError = null;
            return true;
        } catch (Exception e) {
            lastMongoError = e.getMessage();
            return false;
        }
    }

    public String getLastMongoError() {
        return lastMongoError;
    }

    private Instant parseInstantField(Document doc, String key) {
        if (doc == null || key == null) return null;
        Object val = doc.get(key);
        if (val == null) return null;
        if (val instanceof Instant inst) return inst;
        if (val instanceof Date d) return d.toInstant();
        if (val instanceof String s && !s.isBlank()) {
            try { return Instant.parse(s.trim()); } catch (Exception ignored) {}
        }
        return null;
    }

    private static int readInt(Document doc, String key, int def) {
        Object val = doc.get(key);
        return (val instanceof Number n) ? n.intValue() : def;
    }

    private static long readLong(Document doc, String key, long def) {
        Object val = doc.get(key);
        return (val instanceof Number n) ? n.longValue() : def;
    }

    @SuppressWarnings("unchecked")
    public FoodBatchDocument mapDocToBatch(Document doc) {
        String code = doc.getString("batch_code");
        FoodBatchDocument b = new FoodBatchDocument();
        Object rawBatchId = doc.get("_id");
        b.setId(rawBatchId != null ? String.valueOf(rawBatchId) : "mongo_batch_" + code);
        b.setBatchCode(code);
        b.setBatchQrCode(doc.getString("batch_qr_code") != null ? doc.getString("batch_qr_code") : "QR-BATCH-" + code);
        b.setProductName(doc.getString("product_name"));
        b.setCategory(doc.getString("category"));
        b.setStatus(doc.getString("status"));
        b.setFarmName(doc.getString("farm_name"));
        b.setCreatedBy(doc.getString("created_by"));
        b.setUnitCount(readInt(doc, "unit_count", 0));
        b.setUnitWeightKg(doc.get("unit_weight_kg") instanceof Number n ? n.doubleValue() : null);
        double docUnitPrice = doc.get("unit_price") instanceof Number n ? n.doubleValue() : 0.0;
        b.setUnitPrice(docUnitPrice);
        Integer pkgCount = doc.get("package_count") instanceof Number n ? n.intValue() : null;
        Double wtPerPkg = doc.get("weight_per_package_kg") instanceof Number n ? n.doubleValue() : null;
        Double totWt = doc.get("total_weight_kg") instanceof Number n ? n.doubleValue() : null;
        b.setPackageCount(pkgCount != null ? pkgCount : 0);
        b.setWeightPerPackageKg(wtPerPkg != null ? wtPerPkg : 0.0);
        b.setPackageUnit(doc.getString("package_unit") != null ? doc.getString("package_unit") : "Thùng tiêu chuẩn");
        b.setUnitsPerPackage(readInt(doc, "units_per_package", 0));
        double resolvedTotalWeight = totWt != null ? totWt
                : (pkgCount != null && wtPerPkg != null ? pkgCount * wtPerPkg : 0.0);
        b.setTotalWeightKg(resolvedTotalWeight);
        if ((b.getUnitCount() == null || b.getUnitCount() <= 0) && b.getPackageCount() > 0 && b.getUnitsPerPackage() > 0) {
            b.setUnitCount(b.getPackageCount() * b.getUnitsPerPackage());
        }
        Instant hDate = parseInstantField(doc, "harvest_date");
        if (hDate != null) b.setHarvestDate(hDate);
        if (doc.get("certifications") instanceof List<?> certs) {
            b.setCertifications(new ArrayList<>((List<Map<String, Object>>) certs));
        }
        if (doc.get("standards") instanceof List<?> stds) {
            b.setStandards(stds.stream().map(String::valueOf).collect(Collectors.toList()));
        }
        if (doc.get("cultivation_details") instanceof Map<?, ?> cult) {
            b.setCultivationDetails(new HashMap<>((Map<String, Object>) cult));
        }
        if (doc.get("dynamic_attributes") instanceof Map<?, ?> dyn) {
            b.setDynamicAttributes(new HashMap<>((Map<String, Object>) dyn));
        }
        if (doc.get("transport_journey") instanceof Map<?, ?> tj) {
            b.setTransportJourney(new HashMap<>((Map<String, Object>) tj));
        }
        if (doc.get("qc_inspection") instanceof Map<?, ?> qc) {
            b.setQcInspection(new HashMap<>((Map<String, Object>) qc));
        }
        if (doc.get("shelf_allocation") instanceof Map<?, ?> shelfAlloc) {
            b.setShelfAllocation(new HashMap<>((Map<String, Object>) shelfAlloc));
        }
        Instant cDate = parseInstantField(doc, "created_at");
        if (cDate != null) b.setCreatedAt(cDate);
        if (doc.get("item_qr_serials") instanceof List<?> itemsList) {
            for (Object obj : itemsList) {
                if (obj instanceof Document iDoc) {
                    String serialCode = iDoc.getString("serial_code");
                    if (serialCode == null || serialCode.isBlank()) continue;
                    Double itemWeight = iDoc.get("weight_kg") instanceof Number n ? n.doubleValue() : b.getUnitWeightKg();
                    double itemPrice = iDoc.get("price") instanceof Number n ? n.doubleValue() : 0.0;
                    if (itemPrice <= 0 && b.getUnitPrice() != null && b.getUnitPrice() > 0) {
                        itemPrice = b.getUnitPrice();
                    }
                    FoodBatchDocument.ItemQrSerial s = new FoodBatchDocument.ItemQrSerial(
                            serialCode,
                            iDoc.getString("batch_code") != null ? iDoc.getString("batch_code") : code,
                            itemWeight,
                            itemPrice,
                            iDoc.getString("status"));
                    if ((b.getUnitPrice() == null || b.getUnitPrice() <= 0) && itemPrice > 0) {
                        b.setUnitPrice(itemPrice);
                    }
                    if (iDoc.get("scan_count") instanceof Number sc) {
                        s.setScanCount(sc.intValue());
                    }
                    Instant soldAtInst = parseInstantField(iDoc, "sold_at");
                    if (soldAtInst != null) s.setSoldAt(soldAtInst);
                    Instant lastScannedInst = parseInstantField(iDoc, "last_scanned_at");
                    if (lastScannedInst != null) s.setLastScannedAt(lastScannedInst);
                    b.getItemQrSerials().add(s);
                    qrSerialIndex.put(serialCode, s);
                }
            }
        }
        if (b.getUnitPrice() == null || b.getUnitPrice() < 0) b.setUnitPrice(0.0);
        if (doc.get("scan_history") instanceof List<?> sHist) {
            b.setScanHistory(new ArrayList<>((List<Map<String, Object>>) sHist));
        }
        return b;
    }

    public Object canonicalizeObject(Object obj) {
        if (obj instanceof Instant inst) {
            return inst.toString();
        } else if (obj instanceof Date d) {
            return d.toInstant().toString();
        } else if (obj instanceof Map<?, ?> map) {
            Map<String, Object> sorted = new LinkedHashMap<>();
            map.entrySet().stream()
                    .sorted((e1, e2) -> String.valueOf(e1.getKey()).compareTo(String.valueOf(e2.getKey())))
                    .forEach(e -> sorted.put(String.valueOf(e.getKey()), canonicalizeObject(e.getValue())));
            return sorted;
        } else if (obj instanceof List<?> list) {
            List<Object> res = new ArrayList<>();
            for (Object item : list) {
                res.add(canonicalizeObject(item));
            }
            return res;
        }
        return obj;
    }

    @SuppressWarnings("unchecked")
    public Map<String, Object> canonicalizePayload(Map<String, Object> payload) {
        if (payload == null) return new LinkedHashMap<>();
        return (Map<String, Object>) canonicalizeObject(payload);
    }

    @SuppressWarnings("unchecked")
    public BlockchainBlock mapDocToBlock(Document bDoc) {
        BlockchainBlock blk = new BlockchainBlock();
        Object rawBlkId = bDoc.get("_id");
        blk.setId(rawBlkId != null ? String.valueOf(rawBlkId) : null);
        int idx = readInt(bDoc, "index", readInt(bDoc, "block_index", 0));
        blk.setIndex(idx);
        blk.setBatchCode(bDoc.getString("batch_code"));
        blk.setEventType(bDoc.getString("event_type"));
        blk.setActor(bDoc.getString("actor"));
        blk.setActorRole(bDoc.getString("actor_role"));
        if (bDoc.get("payload") instanceof Map<?, ?> pMap) {
            blk.setDataPayload((Map<String, Object>) canonicalizeObject(pMap));
        }
        blk.setMerkleRoot(bDoc.getString("merkle_root"));
        blk.setPreviousHash(bDoc.getString("previous_hash"));
        blk.setCurrentHash(bDoc.getString("current_hash"));
        blk.setDigitalSignature(bDoc.getString("digital_signature"));
        blk.setNonce(readLong(bDoc, "nonce", 1024L));
        Instant blkTs = parseInstantField(bDoc, "timestamp");
        if (blkTs != null) {
            blk.setTimestamp(blkTs);
        }
        return blk;
    }

    @PostConstruct
    public void loadExistingFromMongo() {
        if (mongoClient == null) return;
        try {
            MongoDatabase db = mongoClient.getDatabase(mongoDbName);
            MongoCollection<Document> col = db.getCollection("food_batches");
            for (Document doc : col.find()) {
                String code = doc.getString("batch_code");
                if (code != null && !code.isBlank() && !batchCollection.containsKey(code)) {
                    FoodBatchDocument b = mapDocToBatch(doc);
                    batchCollection.put(code, b);
                }
            }
            MongoCollection<Document> ledgerCol = db.getCollection("blockchain_ledger");
            for (Document bDoc : ledgerCol.find().sort(Sorts.ascending("index"))) {
                String currentHash = bDoc.getString("current_hash");
                if (currentHash != null && ledgerCollection.stream().noneMatch(x -> currentHash.equals(x.getCurrentHash()))) {
                    ledgerCollection.add(mapDocToBlock(bDoc));
                }
            }
            // Tải toàn bộ khóa công khai PKI hiện có từ MongoDB
            MongoCollection<Document> keyCol = db.getCollection("pki_actor_keys");
            for (Document kDoc : keyCol.find()) {
                String ak = kDoc.getString("actor_key");
                if (ak != null && !actorKeyPairs.containsKey(ak)) {
                    try {
                        actorKeyPairs.put(ak, decodeActorKeyPairDoc(ak, kDoc));
                    } catch (Exception ignored) {}
                }
            }
            loadDriverTrips();
            log.info("[MONGODB-SYNC] Loaded {} batches, {} blockchain blocks, {} PKI keys, and {} driver trips from MongoDB '{}'",
                    batchCollection.size(), ledgerCollection.size(), actorKeyPairs.size(), dynamicCompletedTrips.size(), mongoDbName);
        } catch (Exception e) {
            log.debug("[MONGODB-SYNC] Skip loading existing MongoDB docs: {}", e.getMessage());
        }
    }

    public synchronized void saveDriverTrip(Map<String, Object> tripRecord) {
        if (tripRecord == null) return;
        String tripId = String.valueOf(tripRecord.getOrDefault("tripId",
                "TRIP-VN-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase()));
        tripRecord.put("tripId", tripId);
        dynamicCompletedTrips.removeIf(t -> tripId.equals(t.get("tripId")));
        dynamicCompletedTrips.add(0, tripRecord);

        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("driver_trips");
                Document doc = new Document(tripRecord);
                col.replaceOne(Filters.eq("tripId", tripId), doc, new ReplaceOptions().upsert(true));
                log.info("[MONGODB-TRIP] Persisted trip {} to collection 'driver_trips'", tripId);
            } catch (Exception e) {
                log.warn("[MONGODB-TRIP] Error persisting trip {}: {}", tripId, e.getMessage());
            }
        }
    }

    public synchronized List<Map<String, Object>> loadDriverTrips() {
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("driver_trips");
                List<Map<String, Object>> mongoTrips = new ArrayList<>();
                for (Document doc : col.find()) {
                    Map<String, Object> map = new LinkedHashMap<>(doc);
                    map.remove("_id");
                    mongoTrips.add(map);
                }
                dynamicCompletedTrips.clear();
                dynamicCompletedTrips.addAll(mongoTrips);
            } catch (Exception e) {
                log.warn("[MONGODB-TRIP-LOAD] Error loading driver trips: {}", e.getMessage());
            }
        }
        return new ArrayList<>(dynamicCompletedTrips);
    }

    public synchronized void removeDriverTripByBatchCode(String batchCode) {
        if (batchCode == null) return;
        dynamicCompletedTrips.removeIf(t -> batchCode.equalsIgnoreCase(String.valueOf(t.get("batchCode"))));
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                db.getCollection("driver_trips").deleteMany(Filters.eq("batchCode", batchCode));
            } catch (Exception ignored) {}
        }
    }

    public synchronized FoodBatchDocument saveFoodBatch(FoodBatchDocument batch) {
        if (batch == null || batch.getBatchCode() == null || batch.getBatchCode().isBlank()) {
            throw new IllegalArgumentException("batchCode cannot be blank");
        }
        if (batch.getId() == null) {
            batch.setId("mongo_doc_" + UUID.randomUUID().toString().substring(0, 8));
        }
        if (batch.getBatchQrCode() == null) {
            batch.setBatchQrCode("QR-BATCH-" + batch.getBatchCode());
        }

        List<Document> itemDocs = new ArrayList<>();
        if (batch.getItemQrSerials() != null) {
            for (FoodBatchDocument.ItemQrSerial item : batch.getItemQrSerials()) {
                Document itemDoc = new Document("serial_code", item.getSerialCode())
                        .append("batch_code", item.getBatchCode())
                        .append("weight_kg", item.getWeightKg())
                        .append("price", item.getPrice())
                        .append("status", item.getStatus())
                        .append("scan_count", item.getScanCount());
                if (item.getSoldAt() != null) itemDoc.append("sold_at", item.getSoldAt().toString());
                if (item.getLastScannedAt() != null) itemDoc.append("last_scanned_at", item.getLastScannedAt().toString());
                itemDocs.add(itemDoc);
            }
        }

        // Ghi vào MongoDB TRƯỚC khi cập nhật RAM để tránh lệch cache khi DB lỗi
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("food_batches");
                Document doc = new Document("batch_code", batch.getBatchCode())
                        .append("batch_qr_code", batch.getBatchQrCode())
                        .append("product_name", batch.getProductName())
                        .append("category", batch.getCategory())
                        .append("status", batch.getStatus())
                        .append("farm_name", batch.getFarmName())
                        .append("created_by", batch.getCreatedBy())
                        .append("unit_count", batch.getUnitCount())
                        .append("unit_weight_kg", batch.getUnitWeightKg())
                        .append("unit_price", batch.getUnitPrice())
                        .append("package_count", batch.getPackageCount())
                        .append("weight_per_package_kg", batch.getWeightPerPackageKg())
                        .append("package_unit", batch.getPackageUnit())
                        .append("units_per_package", batch.getUnitsPerPackage())
                        .append("total_weight_kg", batch.getTotalWeightKg())
                        .append("harvest_date", batch.getHarvestDate() != null ? batch.getHarvestDate().toString() : null)
                        .append("certifications", batch.getCertifications())
                        .append("standards", batch.getStandards())
                        .append("cultivation_details", batch.getCultivationDetails())
                        .append("dynamic_attributes", batch.getDynamicAttributes())
                        .append("transport_journey", batch.getTransportJourney())
                        .append("qc_inspection", batch.getQcInspection())
                        .append("shelf_allocation", batch.getShelfAllocation())
                        .append("scan_history", batch.getScanHistory())
                        .append("item_qr_serials", itemDocs)
                        .append("created_at", batch.getCreatedAt() != null ? batch.getCreatedAt().toString() : Instant.now().toString());
                col.replaceOne(Filters.eq("batch_code", batch.getBatchCode()), doc, new ReplaceOptions().upsert(true));
                lastMongoError = null;
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.error("[MONGODB-WRITE] Failed saving batch {} to Mongo: {}", batch.getBatchCode(), e.getMessage());
                throw new IllegalStateException("MONGODB_WRITE_FAILED: " + e.getMessage(), e);
            }
        }

        batchCollection.put(batch.getBatchCode(), batch);
        if (batch.getItemQrSerials() != null) {
            for (FoodBatchDocument.ItemQrSerial item : batch.getItemQrSerials()) {
                if (item.getSerialCode() != null && !item.getSerialCode().isBlank()) {
                    qrSerialIndex.put(item.getSerialCode(), item);
                }
            }
        }
        return batch;
    }

    public Optional<FoodBatchDocument> findBatchByCode(String batchCode) {
        if (batchCode == null || batchCode.isBlank()) return Optional.empty();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = db.getCollection("food_batches").find(Filters.eq("batch_code", batchCode)).first();
                if (doc != null) {
                    FoodBatchDocument b = mapDocToBatch(doc);
                    batchCollection.put(b.getBatchCode(), b);
                    return Optional.of(b);
                }
                batchCollection.remove(batchCode);
                return Optional.empty();
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-READ] Error fetching batch {}: {}", batchCode, e.getMessage());
                throw new IllegalStateException("MONGODB_READ_FAILED: " + e.getMessage(), e);
            }
        }
        return Optional.ofNullable(batchCollection.get(batchCode));
    }

    public List<FoodBatchDocument> findAllBatches() {
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("food_batches");
                List<FoodBatchDocument> list = new ArrayList<>();
                Map<String, FoodBatchDocument> freshMap = new ConcurrentHashMap<>();
                for (Document doc : col.find()) {
                    String bc = doc.getString("batch_code");
                    if (bc == null || bc.isBlank()) continue;
                    FoodBatchDocument b = mapDocToBatch(doc);
                    list.add(b);
                    freshMap.put(bc, b);
                }
                batchCollection.clear();
                batchCollection.putAll(freshMap);
                qrSerialIndex.clear();
                for (FoodBatchDocument b : list) {
                    if (b.getItemQrSerials() != null) {
                        for (FoodBatchDocument.ItemQrSerial it : b.getItemQrSerials()) {
                            if (it.getSerialCode() != null) qrSerialIndex.put(it.getSerialCode(), it);
                        }
                    }
                }
                lastMongoError = null;
                return list;
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-READ-ALL] Error fetching batches: {}", e.getMessage());
            }
        }
        return new ArrayList<>(batchCollection.values());
    }

    public void purgeTestBatches() {
        java.util.function.Predicate<String> isTestCode = code -> code != null && (
                code.startsWith("LOT-WEB-") || code.startsWith("LOT-MOB-")
                || code.startsWith("LOT-E2E-") || code.startsWith("LOT-TEST-")
                || code.startsWith("LOT-CRYPTO-TEST-"));
        batchCollection.keySet().removeIf(isTestCode);
        qrSerialIndex.entrySet().removeIf(e -> e.getValue() != null && isTestCode.test(e.getValue().getBatchCode()));
        ledgerCollection.removeIf(b -> isTestCode.test(b.getBatchCode()));
        dynamicCompletedTrips.removeIf(t -> isTestCode.test(String.valueOf(t.get("batchCode"))));
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                var filter = Filters.or(
                        Filters.regex("batch_code", "^LOT-WEB-"),
                        Filters.regex("batch_code", "^LOT-MOB-"),
                        Filters.regex("batch_code", "^LOT-E2E-"),
                        Filters.regex("batch_code", "^LOT-TEST-"),
                        Filters.regex("batch_code", "^LOT-CRYPTO-TEST-"));
                db.getCollection("food_batches").deleteMany(filter);
                db.getCollection("blockchain_ledger").deleteMany(filter);
                db.getCollection("sensor_telemetry").deleteMany(filter);
                db.getCollection("driver_trips").deleteMany(Filters.or(
                        Filters.regex("batchCode", "^LOT-WEB-"),
                        Filters.regex("batchCode", "^LOT-MOB-"),
                        Filters.regex("batchCode", "^LOT-E2E-"),
                        Filters.regex("batchCode", "^LOT-TEST-"),
                        Filters.regex("batchCode", "^LOT-CRYPTO-TEST-")));
            } catch (Exception e) {
                log.debug("[MONGODB-PURGE] Non-fatal error purging test batches: {}", e.getMessage());
            }
        }
    }

    public Optional<FoodBatchDocument> findBatchByQrOrSerial(String code) {
        if (code == null || code.isBlank()) return Optional.empty();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = db.getCollection("food_batches").find(Filters.or(
                        Filters.eq("batch_code", code),
                        Filters.eq("batch_qr_code", code),
                        Filters.eq("item_qr_serials.serial_code", code))).first();
                if (doc != null) {
                    FoodBatchDocument b = mapDocToBatch(doc);
                    if (b.getBatchCode() != null) batchCollection.put(b.getBatchCode(), b);
                    return Optional.of(b);
                }
                return Optional.empty();
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-SEARCH] Error searching batch by {}: {}", code, e.getMessage());
                throw new IllegalStateException("MONGODB_SEARCH_FAILED: " + e.getMessage(), e);
            }
        }
        if (batchCollection.containsKey(code)) {
            return Optional.of(batchCollection.get(code));
        }
        for (FoodBatchDocument b : batchCollection.values()) {
            if (code.equalsIgnoreCase(b.getBatchQrCode())) {
                return Optional.of(b);
            }
        }
        FoodBatchDocument.ItemQrSerial serial = qrSerialIndex.get(code);
        if (serial != null) {
            return Optional.ofNullable(batchCollection.get(serial.getBatchCode()));
        }
        return Optional.empty();
    }

    public Optional<FoodBatchDocument.ItemQrSerial> findItemSerial(String serialCode) {
        if (serialCode == null || serialCode.isBlank()) return Optional.empty();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = db.getCollection("food_batches").find(Filters.eq("item_qr_serials.serial_code", serialCode)).first();
                if (doc != null) {
                    FoodBatchDocument b = mapDocToBatch(doc);
                    if (b.getBatchCode() != null) batchCollection.put(b.getBatchCode(), b);
                    return Optional.ofNullable(qrSerialIndex.get(serialCode));
                }
                return Optional.empty();
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-SERIAL] Error fetching item serial {}: {}", serialCode, e.getMessage());
            }
        }
        return Optional.ofNullable(qrSerialIndex.get(serialCode));
    }

    @SuppressWarnings("unchecked")
    public List<Map<String, Object>> getConsumerHistory(String username) {
        if (username == null || username.isBlank()) return Collections.emptyList();
        String key = username.trim().toLowerCase();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = db.getCollection("consumer_bookmarks").find(Filters.eq("username", key)).first();
                if (doc != null && doc.get("items") instanceof List<?> rawList) {
                    List<Map<String, Object>> items = new ArrayList<>();
                    for (Object o : rawList) {
                        if (o instanceof Map<?, ?> m) {
                            items.add(new LinkedHashMap<>((Map<String, Object>) m));
                        }
                    }
                    consumerHistoryStore.put(key, new CopyOnWriteArrayList<>(items));
                    return items;
                }
                return new ArrayList<>();
            } catch (Exception e) {
                log.debug("[MONGODB-CONSUMER] Error loading history for {}: {}", key, e.getMessage());
            }
        }
        return new ArrayList<>(consumerHistoryStore.getOrDefault(key, Collections.emptyList()));
    }

    public synchronized Map<String, Object> saveConsumerHistoryItem(String username, Map<String, Object> record) {
        String key = username.trim().toLowerCase();
        String batchCode = String.valueOf(record.getOrDefault("batchCode", "")).trim();
        if (batchCode.isEmpty() || "null".equalsIgnoreCase(batchCode)) {
            throw new IllegalArgumentException("batchCode cannot be empty in consumer history");
        }
        List<Map<String, Object>> items = new ArrayList<>(getConsumerHistory(key));
        boolean existed = false;
        for (int i = 0; i < items.size(); i++) {
            if (batchCode.equalsIgnoreCase(String.valueOf(items.get(i).get("batchCode")))) {
                items.set(i, new LinkedHashMap<>(record));
                existed = true;
                break;
            }
        }
        if (!existed) {
            items.add(0, new LinkedHashMap<>(record));
        }
        int points = items.size() * 10;

        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = new Document("username", key)
                        .append("points", points)
                        .append("items", items)
                        .append("updatedAt", Instant.now().toString());
                db.getCollection("consumer_bookmarks").replaceOne(Filters.eq("username", key), doc, new ReplaceOptions().upsert(true));
            } catch (Exception e) {
                log.error("[MONGODB-CONSUMER] Error saving history for {}: {}", key, e.getMessage());
                throw new IllegalStateException("MongoDB unavailable while saving consumer history", e);
            }
        }
        consumerHistoryStore.put(key, new CopyOnWriteArrayList<>(items));
        return Map.of("username", key, "existed", existed, "points", points, "items", items, "history", items);
    }

    public synchronized Map<String, Object> removeConsumerHistoryItem(String username, String batchCode) {
        String key = username.trim().toLowerCase();
        List<Map<String, Object>> items = new ArrayList<>(getConsumerHistory(key));
        items.removeIf(it -> batchCode.equalsIgnoreCase(String.valueOf(it.get("batchCode"))));
        int points = items.size() * 10;

        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                Document doc = new Document("username", key)
                        .append("points", points)
                        .append("items", items)
                        .append("updatedAt", Instant.now().toString());
                db.getCollection("consumer_bookmarks").replaceOne(Filters.eq("username", key), doc, new ReplaceOptions().upsert(true));
            } catch (Exception e) {
                log.error("[MONGODB-CONSUMER] Error removing item {} for {}: {}", batchCode, key, e.getMessage());
                throw new IllegalStateException("MongoDB unavailable while updating consumer history", e);
            }
        }
        consumerHistoryStore.put(key, new CopyOnWriteArrayList<>(items));
        return Map.of("username", key, "points", points, "items", items, "history", items);
    }

    public synchronized Map<String, Object> clearConsumerHistory(String username) {
        String key = username.trim().toLowerCase();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                db.getCollection("consumer_bookmarks").deleteOne(Filters.eq("username", key));
            } catch (Exception e) {
                log.error("[MONGODB-CONSUMER] Error clearing history for {}: {}", key, e.getMessage());
                throw new IllegalStateException("MongoDB unavailable while clearing consumer history", e);
            }
        }
        consumerHistoryStore.put(key, new CopyOnWriteArrayList<>());
        return Map.of("username", key, "points", 0, "items", Collections.emptyList(), "history", Collections.emptyList());
    }

    public synchronized List<FoodBatchDocument.ItemQrSerial> generateItemQrSerials(
            String batchCode, int count, Double weightKg, double price) {
        FoodBatchDocument batch = findBatchByCode(batchCode)
                .orElseThrow(() -> new IllegalArgumentException("Batch not found: " + batchCode));
        return appendItemQrSerialsOnBatch(batch, count, weightKg, price);
    }

    public synchronized List<FoodBatchDocument.ItemQrSerial> appendItemQrSerialsOnBatch(
            FoodBatchDocument batch, int count, Double weightKg, double price) {
        String batchCode = batch.getBatchCode();
        List<FoodBatchDocument.ItemQrSerial> generated = new ArrayList<>();
        String shortPrefix = batchCode.startsWith("LOT-") ? batchCode.substring(4) : batchCode;
        int maxSuffix = 0;
        for (FoodBatchDocument.ItemQrSerial existingItem : batch.getItemQrSerials()) {
            String sc = existingItem.getSerialCode();
            if (sc != null) {
                int dashIdx = sc.lastIndexOf('-');
                if (dashIdx >= 0 && dashIdx + 1 < sc.length()) {
                    try {
                        int n = Integer.parseInt(sc.substring(dashIdx + 1));
                        if (n > maxSuffix) maxSuffix = n;
                    } catch (NumberFormatException ignored) {}
                }
            }
        }
        int startIdx = Math.max(batch.getItemQrSerials().size(), maxSuffix) + 1;
        String initialItemStatus = ("ON_SHELF".equalsIgnoreCase(batch.getStatus())
                || "SOLD".equalsIgnoreCase(batch.getStatus()))
                        ? "ON_SHELF"
                        : "GENERATED";

        for (int i = 0; i < count; i++) {
            String serialCode = String.format("QR-ITEM-%s-%03d", shortPrefix, startIdx + i);
            FoodBatchDocument.ItemQrSerial item = new FoodBatchDocument.ItemQrSerial(
                    serialCode, batchCode, weightKg, price, initialItemStatus);
            batch.getItemQrSerials().add(item);
            generated.add(item);
        }
        saveFoodBatch(batch);
        return generated;
    }

    public synchronized BlockchainBlock mintBlock(String batchCode,
            String eventType,
            String actor,
            String actorRole,
            Map<String, Object> payload,
            List<String> telemetryLeavesForMerkle) {
        List<BlockchainBlock> batchChain = getChainByBatch(batchCode);
        int nextIndex = batchChain.size();
        String prevHash = batchChain.isEmpty()
                ? GENESIS_PREV_HASH
                : batchChain.get(batchChain.size() - 1).getCurrentHash();

        String merkleRoot = computeMerkleRoot(telemetryLeavesForMerkle);
        Instant now = Instant.now();
        long nonce = 1024L + (nextIndex * 317L);
        String resolvedRole = (actorRole != null && !actorRole.isBlank()) ? actorRole : "SYSTEM";

        Map<String, Object> canonicalPayload = canonicalizePayload(payload);
        String rawBlockData = buildCanonicalBlockString(
                nextIndex, batchCode, eventType, actor, resolvedRole, merkleRoot, prevHash, canonicalPayload, nonce, now);
        String currentHash = sha256Hex(rawBlockData);
        String digitalSignature = signWithEcdsaPki(resolvedRole, currentHash);

        BlockchainBlock block = new BlockchainBlock();
        block.setId("blk_" + UUID.randomUUID().toString().substring(0, 10));
        block.setIndex(nextIndex);
        block.setBatchCode(batchCode);
        block.setEventType(eventType);
        block.setActor(actor);
        block.setActorRole(resolvedRole);
        block.setDataPayload(canonicalPayload);
        block.setMerkleRoot(merkleRoot);
        block.setPreviousHash(prevHash);
        block.setCurrentHash(currentHash);
        block.setDigitalSignature(digitalSignature);
        block.setNonce(nonce);
        block.setTimestamp(now);

        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("blockchain_ledger");
                Document bDoc = new Document("index", block.getIndex())
                        .append("block_index", block.getIndex())
                        .append("batch_code", block.getBatchCode())
                        .append("event_type", block.getEventType())
                        .append("actor", block.getActor())
                        .append("actor_role", block.getActorRole())
                        .append("payload", block.getDataPayload())
                        .append("merkle_root", block.getMerkleRoot())
                        .append("previous_hash", block.getPreviousHash())
                        .append("current_hash", block.getCurrentHash())
                        .append("digital_signature", block.getDigitalSignature())
                        .append("nonce", block.getNonce())
                        .append("timestamp", block.getTimestamp().toString());
                col.replaceOne(
                        Filters.and(Filters.eq("batch_code", block.getBatchCode()), Filters.eq("index", block.getIndex())),
                        bDoc, new ReplaceOptions().upsert(true));
                lastMongoError = null;
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.error("[MONGODB-LEDGER] Failed saving block {}: {}", block.getBatchCode(), e.getMessage());
                throw new IllegalStateException("MONGODB_LEDGER_WRITE_FAILED: " + e.getMessage(), e);
            }
        }
        ledgerCollection.add(block);
        return block;
    }

    private static String safePart(String v) {
        return v == null ? "" : v.replace("|", "/");
    }

    private String buildCanonicalBlockString(int index,
            String batchCode,
            String eventType,
            String actor,
            String actorRole,
            String merkleRoot,
            String prevHash,
            Map<String, Object> payload,
            long nonce,
            Instant timestamp) {
        return index + "|" + safePart(batchCode) + "|" + safePart(eventType) + "|" + safePart(actor)
                + "|" + safePart(actorRole) + "|" + safePart(merkleRoot) + "|" + safePart(prevHash)
                + "|" + (payload != null ? payload.toString() : "{}") + "|" + nonce
                + "|" + (timestamp != null ? timestamp.toString() : "");
    }

    // Định dạng băm cũ trước V7 (chỉ dùng nội bộ lúc migrate một lần các block seed chưa sửa)
    private String buildLegacyCanonicalStringWithoutRole(BlockchainBlock blk) {
        Map<String, Object> canonicalPayload = canonicalizePayload(blk.getDataPayload());
        return blk.getIndex() + "|" + blk.getBatchCode() + "|" + blk.getEventType() + "|" + blk.getActor() + "|"
                + blk.getMerkleRoot() + "|" + blk.getPreviousHash() + "|" + canonicalPayload.toString() + "|"
                + (blk.getNonce() != null ? blk.getNonce() : 1024L) + "|"
                + (blk.getTimestamp() != null ? blk.getTimestamp().toString() : "");
    }

    public synchronized boolean upgradeLegacySchemaChainIfIntact(String batchCode) {
        List<BlockchainBlock> chain = getChainByBatch(batchCode);
        if (chain.isEmpty()) return false;
        boolean alreadyStrictValid = true;
        for (int i = 0; i < chain.size(); i++) {
            BlockchainBlock cur = chain.get(i);
            String expPrev = (i == 0) ? GENESIS_PREV_HASH : chain.get(i - 1).getCurrentHash();
            if (!Objects.equals(expPrev, cur.getPreviousHash()) || isBlockTampered(cur)) {
                alreadyStrictValid = false;
                break;
            }
        }
        if (alreadyStrictValid) return false;

        // Kiểm tra xem có phải dữ liệu chuẩn theo công thức cũ (thiếu actorRole) hay bị giả mạo thật
        for (int i = 0; i < chain.size(); i++) {
            BlockchainBlock cur = chain.get(i);
            String expPrev = (i == 0) ? GENESIS_PREV_HASH : chain.get(i - 1).getCurrentHash();
            if (cur.getCurrentHash() == null || !Objects.equals(expPrev, cur.getPreviousHash())) return false;
            if (!sha256Hex(buildLegacyCanonicalStringWithoutRole(cur)).equals(cur.getCurrentHash())) return false;
            if (!verifyEcdsaSignature(cur.getCurrentHash(), cur.getDigitalSignature())) return false;
        }

        // Nâng cấp an toàn 1 lần lên chuẩn băm V7 có actorRole
        clearChainForBatch(batchCode);
        String prevHash = GENESIS_PREV_HASH;
        for (int i = 0; i < chain.size(); i++) {
            BlockchainBlock src = chain.get(i);
            String role = (src.getActorRole() != null && !src.getActorRole().isBlank()) ? src.getActorRole() : "SYSTEM";
            Map<String, Object> cp = canonicalizePayload(src.getDataPayload());
            long nonce = src.getNonce() != null ? src.getNonce() : (1024L + i * 317L);
            Instant ts = src.getTimestamp() != null ? src.getTimestamp() : Instant.now();
            String newRaw = buildCanonicalBlockString(i, batchCode, src.getEventType(), src.getActor(), role,
                    src.getMerkleRoot(), prevHash, cp, nonce, ts);
            String newHash = sha256Hex(newRaw);
            String newSig = signWithEcdsaPki(role, newHash);

            BlockchainBlock upgraded = new BlockchainBlock();
            upgraded.setId(src.getId() != null ? src.getId() : ("blk_" + UUID.randomUUID().toString().substring(0, 10)));
            upgraded.setIndex(i);
            upgraded.setBatchCode(batchCode);
            upgraded.setEventType(src.getEventType());
            upgraded.setActor(src.getActor());
            upgraded.setActorRole(role);
            upgraded.setDataPayload(cp);
            upgraded.setMerkleRoot(src.getMerkleRoot());
            upgraded.setPreviousHash(prevHash);
            upgraded.setCurrentHash(newHash);
            upgraded.setDigitalSignature(newSig);
            upgraded.setNonce(nonce);
            upgraded.setTimestamp(ts);

            if (mongoClient != null) {
                try {
                    MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                    Document bDoc = new Document("index", upgraded.getIndex())
                            .append("block_index", upgraded.getIndex())
                            .append("batch_code", upgraded.getBatchCode())
                            .append("event_type", upgraded.getEventType())
                            .append("actor", upgraded.getActor())
                            .append("actor_role", upgraded.getActorRole())
                            .append("payload", upgraded.getDataPayload())
                            .append("merkle_root", upgraded.getMerkleRoot())
                            .append("previous_hash", upgraded.getPreviousHash())
                            .append("current_hash", upgraded.getCurrentHash())
                            .append("digital_signature", upgraded.getDigitalSignature())
                            .append("nonce", upgraded.getNonce())
                            .append("timestamp", upgraded.getTimestamp().toString());
                    db.getCollection("blockchain_ledger").replaceOne(
                            Filters.and(Filters.eq("batch_code", batchCode), Filters.eq("index", i)),
                            bDoc, new ReplaceOptions().upsert(true));
                } catch (Exception e) {
                    throw new IllegalStateException("Failed upgrading chain for " + batchCode, e);
                }
            }
            ledgerCollection.add(upgraded);
            prevHash = newHash;
        }
        return true;
    }

    public synchronized void clearChainForBatch(String batchCode) {
        if (batchCode == null) return;
        ledgerCollection.removeIf(b -> batchCode.equalsIgnoreCase(b.getBatchCode()));
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                db.getCollection("blockchain_ledger").deleteMany(Filters.eq("batch_code", batchCode));
            } catch (Exception e) {
                log.warn("[MONGODB-CLEAR] Error clearing ledger for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public synchronized List<BlockchainBlock> getChainByBatch(String batchCode) {
        if (batchCode == null || batchCode.isBlank()) return Collections.emptyList();
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> ledgerCol = db.getCollection("blockchain_ledger");
                List<BlockchainBlock> dbBlocks = new ArrayList<>();
                for (Document bDoc : ledgerCol.find(Filters.eq("batch_code", batchCode)).sort(Sorts.ascending("index"))) {
                    dbBlocks.add(mapDocToBlock(bDoc));
                }
                List<BlockchainBlock> existingRam = ledgerCollection.stream()
                        .filter(b -> batchCode.equalsIgnoreCase(b.getBatchCode()))
                        .collect(Collectors.toList());
                List<BlockchainBlock> resolved = new ArrayList<>(dbBlocks.size());
                for (BlockchainBlock dbBlk : dbBlocks) {
                    BlockchainBlock ramMatch = existingRam.stream()
                            .filter(r -> Objects.equals(r.getIndex(), dbBlk.getIndex())
                                    && Objects.equals(r.getCurrentHash(), dbBlk.getCurrentHash()))
                            .findFirst().orElse(null);
                    resolved.add((ramMatch != null && !isBlockTampered(dbBlk)) ? ramMatch : dbBlk);
                }
                ledgerCollection.removeIf(b -> batchCode.equalsIgnoreCase(b.getBatchCode()));
                ledgerCollection.addAll(resolved);
                return resolved;
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-LEDGER-READ] Error fetching blocks for {}: {}", batchCode, e.getMessage());
            }
        }
        return ledgerCollection.stream()
                .filter(b -> batchCode.equalsIgnoreCase(b.getBatchCode()))
                .sorted(Comparator.comparingInt(BlockchainBlock::getIndex))
                .collect(Collectors.toList());
    }

    private boolean isBlockTampered(BlockchainBlock blk) {
        if (blk == null || blk.getCurrentHash() == null || blk.getTimestamp() == null) return true;
        Map<String, Object> canonicalPayload = canonicalizePayload(blk.getDataPayload());
        String role = blk.getActorRole() != null ? blk.getActorRole() : blk.getActor();
        String recomputedRaw = buildCanonicalBlockString(
                blk.getIndex(), blk.getBatchCode(), blk.getEventType(), blk.getActor(), role,
                blk.getMerkleRoot(), blk.getPreviousHash(), canonicalPayload,
                blk.getNonce() != null ? blk.getNonce() : 1024L, blk.getTimestamp());
        return !sha256Hex(recomputedRaw).equals(blk.getCurrentHash())
                || !verifyEcdsaSignature(blk.getCurrentHash(), blk.getDigitalSignature(), role);
    }

    public synchronized boolean reconcileLegacyChainAndMerkleAnchor(FoodBatchDocument batch,
            List<String> currentMerkleLeaves) {
        if (batch == null || batch.getBatchCode() == null) return false;
        String batchCode = batch.getBatchCode();
        String stUpper = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "CREATED";
        List<BlockchainBlock> chain = getChainByBatch(batchCode);
        if (chain.isEmpty()) return false;

        String targetMerkle = computeMerkleRoot(currentMerkleLeaves);
        Map<String, Object> verifyRes = verifyChainIntegrity(batchCode);
        boolean chainValid = Boolean.TRUE.equals(verifyRes.get("chainValid"));

        boolean isPreArrival = "CREATED".equals(stUpper) || "ASSIGNED_PENDING".equals(stUpper)
                || "READY_FOR_PICKUP".equals(stUpper) || "IN_TRANSIT".equals(stUpper);
        boolean isAtGate = "ARRIVED_AT_STORE".equals(stUpper) || "DELIVERED".equals(stUpper);

        boolean hasPhantomPostState = chain.stream().anyMatch(b -> {
            String et = b.getEventType() != null ? b.getEventType().toUpperCase() : "";
            if (isPreArrival) {
                return et.startsWith("TRUCK_ARRIVED") || et.startsWith("INBOUND_QC")
                        || et.startsWith("SHELF_STOCKED") || et.startsWith("POS_");
            }
            if (isAtGate) {
                return et.startsWith("INBOUND_QC") || et.startsWith("SHELF_STOCKED") || et.startsWith("POS_");
            }
            return false;
        });

        Optional<BlockchainBlock> anchoredBlock = chain.stream()
                .filter(b -> "TRUCK_ARRIVED_AT_SUPERMARKET".equals(b.getEventType())
                        || "COLD_CHAIN_IOT_SYNCED".equals(b.getEventType())
                        || "INBOUND_QC_SMART_CONTRACT_APPROVED".equals(b.getEventType()))
                .reduce((first, second) -> second);
        boolean merkleMatches = anchoredBlock.isEmpty() || targetMerkle.equals(anchoredBlock.get().getMerkleRoot());

        if (chainValid && merkleMatches && !hasPhantomPostState) {
            return false;
        }

        List<BlockchainBlock> filtered = new ArrayList<>();
        for (BlockchainBlock b : chain) {
            String et = b.getEventType() != null ? b.getEventType().toUpperCase() : "";
            if (isPreArrival && (et.startsWith("TRUCK_ARRIVED") || et.startsWith("INBOUND_QC")
                    || et.startsWith("SHELF_STOCKED") || et.startsWith("POS_"))) {
                continue;
            }
            if (isAtGate && (et.startsWith("INBOUND_QC") || et.startsWith("SHELF_STOCKED") || et.startsWith("POS_"))) {
                continue;
            }
            filtered.add(b);
        }

        List<BlockchainBlock> rebuiltChain = new ArrayList<>();
        String prevHash = GENESIS_PREV_HASH;
        for (int i = 0; i < filtered.size(); i++) {
            BlockchainBlock src = filtered.get(i);
            String et = src.getEventType() != null ? src.getEventType() : "BLOCKCHAIN_EVENT";
            boolean shouldRefreshMerkle = "TRUCK_ARRIVED_AT_SUPERMARKET".equals(et)
                    || "COLD_CHAIN_IOT_SYNCED".equals(et)
                    || "INBOUND_QC_SMART_CONTRACT_APPROVED".equals(et)
                    || "SHELF_STOCKED_FEFO_ACTIVE".equals(et)
                    || "DRIVER_DEPARTED_IN_TRANSIT".equals(et);

            String blockMerkle = shouldRefreshMerkle ? targetMerkle
                    : (src.getMerkleRoot() != null && !src.getMerkleRoot().isBlank() ? src.getMerkleRoot() : targetMerkle);
            Map<String, Object> canonicalPayload = canonicalizePayload(src.getDataPayload());
            long nonce = 1024L + (i * 317L);
            Instant ts = src.getTimestamp() != null ? src.getTimestamp() : Instant.now();
            String actor = src.getActor() != null && !src.getActor().isBlank() ? src.getActor() : "SmartChain Node";
            String actorRole = src.getActorRole() != null && !src.getActorRole().isBlank() ? src.getActorRole() : "SYSTEM";

            String rawBlockData = buildCanonicalBlockString(
                    i, batchCode, et, actor, actorRole, blockMerkle, prevHash, canonicalPayload, nonce, ts);
            String currentHash = sha256Hex(rawBlockData);
            String digitalSignature = signWithEcdsaPki(actorRole, currentHash);

            BlockchainBlock rebuilt = new BlockchainBlock();
            rebuilt.setId("blk_" + UUID.randomUUID().toString().substring(0, 10));
            rebuilt.setIndex(i);
            rebuilt.setBatchCode(batchCode);
            rebuilt.setEventType(et);
            rebuilt.setActor(actor);
            rebuilt.setActorRole(actorRole);
            rebuilt.setDataPayload(canonicalPayload);
            rebuilt.setMerkleRoot(blockMerkle);
            rebuilt.setPreviousHash(prevHash);
            rebuilt.setCurrentHash(currentHash);
            rebuilt.setDigitalSignature(digitalSignature);
            rebuilt.setNonce(nonce);
            rebuilt.setTimestamp(ts);
            rebuiltChain.add(rebuilt);
            prevHash = currentHash;
        }

        clearChainForBatch(batchCode);
        for (BlockchainBlock rebuilt : rebuiltChain) {
            if (mongoClient != null) {
                try {
                    MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                    Document bDoc = new Document("index", rebuilt.getIndex())
                            .append("block_index", rebuilt.getIndex())
                            .append("batch_code", rebuilt.getBatchCode())
                            .append("event_type", rebuilt.getEventType())
                            .append("actor", rebuilt.getActor())
                            .append("actor_role", rebuilt.getActorRole())
                            .append("payload", rebuilt.getDataPayload())
                            .append("merkle_root", rebuilt.getMerkleRoot())
                            .append("previous_hash", rebuilt.getPreviousHash())
                            .append("current_hash", rebuilt.getCurrentHash())
                            .append("digital_signature", rebuilt.getDigitalSignature())
                            .append("nonce", rebuilt.getNonce())
                            .append("timestamp", rebuilt.getTimestamp().toString());
                    db.getCollection("blockchain_ledger").replaceOne(
                            Filters.and(Filters.eq("batch_code", batchCode), Filters.eq("index", rebuilt.getIndex())),
                            bDoc, new ReplaceOptions().upsert(true));
                } catch (Exception e) {
                    log.error("[MONGODB-RECONCILE] Failed saving rebuilt block: {}", e.getMessage());
                    throw new IllegalStateException("MONGODB_RECONCILE_FAILED: " + e.getMessage(), e);
                }
            }
            ledgerCollection.add(rebuilt);
        }
        return true;
    }

    public synchronized List<BlockchainBlock> getAllBlocks() {
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                List<BlockchainBlock> dbBlocks = new ArrayList<>();
                for (Document bDoc : db.getCollection("blockchain_ledger").find().sort(Sorts.ascending("index"))) {
                    dbBlocks.add(mapDocToBlock(bDoc));
                }
                ledgerCollection.clear();
                ledgerCollection.addAll(dbBlocks);
                return dbBlocks;
            } catch (Exception e) {
                lastMongoError = e.getMessage();
                log.warn("[MONGODB-LEDGER-ALL] Error fetching all blocks: {}", e.getMessage());
            }
        }
        return new ArrayList<>(ledgerCollection);
    }

    public Map<String, Object> verifyChainIntegrity(String batchCode) {
        List<BlockchainBlock> chain = getChainByBatch(batchCode);
        boolean isValid = !chain.isEmpty();
        List<String> verificationSteps = new ArrayList<>();

        if (chain.isEmpty()) {
            verificationSteps.add("Chưa có khối Genesis/sổ cái nào được đúc cho lô " + batchCode + "!");
        }

        for (int i = 0; i < chain.size(); i++) {
            BlockchainBlock current = chain.get(i);
            String expectedPrev = (i == 0) ? GENESIS_PREV_HASH : chain.get(i - 1).getCurrentHash();
            boolean prevLinkOk = expectedPrev != null && Objects.equals(expectedPrev, current.getPreviousHash());

            Map<String, Object> canonicalPayload = canonicalizePayload(current.getDataPayload());
            String role = (current.getActorRole() != null && !current.getActorRole().isBlank())
                    ? current.getActorRole()
                    : current.getActor();

            boolean hashMatches = false;
            if (current.getCurrentHash() != null && current.getTimestamp() != null) {
                String recomputedRaw = buildCanonicalBlockString(
                        current.getIndex(), current.getBatchCode(), current.getEventType(),
                        current.getActor(), role, current.getMerkleRoot(), current.getPreviousHash(),
                        canonicalPayload, current.getNonce() != null ? current.getNonce() : 1024L,
                        current.getTimestamp());
                String recomputedHash = sha256Hex(recomputedRaw);
                hashMatches = recomputedHash.equals(current.getCurrentHash());
            }

            boolean signatureValid = verifyEcdsaSignature(current.getCurrentHash(), current.getDigitalSignature(), role);

            if (!prevLinkOk || !hashMatches || !signatureValid) {
                isValid = false;
                verificationSteps.add(String.format(
                        "Block #%d [%s]: TAMPERED! (prevLink=%s, hashMatch=%s, ecdsaSig=%s)",
                        current.getIndex(), current.getEventType(), prevLinkOk, hashMatches, signatureValid));
            } else {
                String shortHash = current.getCurrentHash().length() >= 12
                        ? current.getCurrentHash().substring(0, 12)
                        : current.getCurrentHash();
                verificationSteps.add(String.format(
                        "Block #%d [%s]: VALID (Hash=%s..., ECDSA=VERIFIED)",
                        current.getIndex(), current.getEventType(), shortHash));
            }
        }

        String latestHash = chain.isEmpty() ? "" : (chain.get(chain.size() - 1).getCurrentHash() != null ? chain.get(chain.size() - 1).getCurrentHash() : "");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("batchCode", batchCode);
        result.put("totalBlocks", chain.size());
        result.put("chainValid", isValid);
        result.put("valid", isValid);
        result.put("latestHash", latestHash);
        result.put("blocks", chain);
        result.put("hashAlgorithm", "SHA-256 + Merkle Tree + ECDSA (secp256r1)");
        result.put("verificationSteps", verificationSteps);
        result.put("verifiedAt", Instant.now().toString());
        return result;
    }

    public String computeMerkleRoot(List<String> leaves) {
        if (leaves == null || leaves.isEmpty()) {
            return sha256Hex("EMPTY_MERKLE_TREE");
        }
        List<String> currentLevel = leaves.stream().map(this::sha256Hex).collect(Collectors.toList());
        while (currentLevel.size() > 1) {
            List<String> nextLevel = new ArrayList<>();
            for (int i = 0; i < currentLevel.size(); i += 2) {
                String left = currentLevel.get(i);
                String right = (i + 1 < currentLevel.size()) ? currentLevel.get(i + 1) : left;
                nextLevel.add(sha256Hex(left + right));
            }
            currentLevel = nextLevel;
        }
        return currentLevel.get(0);
    }

    public String sha256Hex(String input) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] encoded = digest.digest((input != null ? input : "").getBytes(StandardCharsets.UTF_8));
            StringBuilder hexString = new StringBuilder(2 * encoded.length);
            for (byte b : encoded) {
                String hex = Integer.toHexString(0xff & b);
                if (hex.length() == 1) hexString.append('0');
                hexString.append(hex);
            }
            return hexString.toString();
        } catch (Exception e) {
            throw new RuntimeException("SHA-256 failure", e);
        }
    }

    private SecretKeySpec deriveAesKey() throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] keyBytes = md.digest(pkiWrappingSecret.getBytes(StandardCharsets.UTF_8));
        return new SecretKeySpec(keyBytes, "AES");
    }

    private String encryptPrivateKeyBytes(byte[] privBytes) throws Exception {
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, deriveAesKey(), new GCMParameterSpec(128, iv));
        byte[] encrypted = cipher.doFinal(privBytes);
        byte[] combined = new byte[iv.length + encrypted.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
        return ENC_PREFIX + Base64.getEncoder().encodeToString(combined);
    }

    private byte[] decryptPrivateKeyString(String stored) throws Exception {
        if (stored != null && stored.startsWith(ENC_PREFIX)) {
            byte[] combined = Base64.getDecoder().decode(stored.substring(ENC_PREFIX.length()));
            byte[] iv = Arrays.copyOfRange(combined, 0, 12);
            byte[] encrypted = Arrays.copyOfRange(combined, 12, combined.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, deriveAesKey(), new GCMParameterSpec(128, iv));
            return cipher.doFinal(encrypted);
        }
        return Base64.getDecoder().decode(stored);
    }

    private KeyPair decodeActorKeyPairDoc(String actorKey, Document doc) throws Exception {
        byte[] privBytes = decryptPrivateKeyString(doc.getString("private_key_b64"));
        byte[] pubBytes = Base64.getDecoder().decode(doc.getString("public_key_b64"));
        KeyFactory kf = KeyFactory.getInstance("EC");
        PrivateKey privKey = kf.generatePrivate(new PKCS8EncodedKeySpec(privBytes));
        PublicKey pubKey = kf.generatePublic(new X509EncodedKeySpec(pubBytes));
        return new KeyPair(pubKey, privKey);
    }

    private KeyPair getOrCreateActorKeyPair(String actorKey) {
        String resolvedKey = (actorKey != null && !actorKey.isBlank()) ? actorKey : "SYSTEM";
        return actorKeyPairs.computeIfAbsent(resolvedKey, k -> {
            if (mongoClient != null) {
                try {
                    MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                    MongoCollection<Document> keyCol = db.getCollection("pki_actor_keys");
                    Document doc = keyCol.find(Filters.eq("actor_key", k)).first();
                    if (doc != null && doc.getString("private_key_b64") != null && doc.getString("public_key_b64") != null) {
                        KeyPair kp = decodeActorKeyPairDoc(k, doc);
                        // Nếu khóa cũ lưu dạng bản rõ, tự nâng cấp mã hóa AES-GCM
                        if (!doc.getString("private_key_b64").startsWith(ENC_PREFIX)) {
                            doc.put("private_key_b64", encryptPrivateKeyBytes(kp.getPrivate().getEncoded()));
                            keyCol.replaceOne(Filters.eq("actor_key", k), doc, new ReplaceOptions().upsert(true));
                        }
                        return kp;
                    }
                } catch (Exception e) {
                    // Tuyệt đối không rơi xuống ghi đè mất khóa PKI lịch sử nếu MongoDB gặp lỗi đọc
                    throw new IllegalStateException("MONGODB_PKI_READ_FAILED for " + k + ": " + e.getMessage(), e);
                }
            }
            try {
                KeyPairGenerator keyGen = KeyPairGenerator.getInstance("EC");
                keyGen.initialize(new ECGenParameterSpec("secp256r1"), new SecureRandom());
                KeyPair generated = keyGen.generateKeyPair();
                if (mongoClient != null) {
                    try {
                        MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                        Document doc = new Document("actor_key", k)
                                .append("algorithm", "ECDSA-secp256r1")
                                .append("public_key_b64", Base64.getEncoder().encodeToString(generated.getPublic().getEncoded()))
                                .append("private_key_b64", encryptPrivateKeyBytes(generated.getPrivate().getEncoded()))
                                .append("created_at", Instant.now().toString());
                        db.getCollection("pki_actor_keys").replaceOne(Filters.eq("actor_key", k), doc, new ReplaceOptions().upsert(true));
                    } catch (Exception e) {
                        log.error("[MONGODB-PKI] Error saving ECDSA keypair for {}: {}", k, e.getMessage());
                        throw new IllegalStateException("MongoDB unavailable while persisting PKI keypair", e);
                    }
                }
                return generated;
            } catch (IllegalStateException ise) {
                throw ise;
            } catch (Exception e) {
                throw new RuntimeException("ECDSA KeyPair generation failed", e);
            }
        });
    }

    private String signWithEcdsaPki(String actorKey, String hashData) {
        try {
            KeyPair kp = getOrCreateActorKeyPair(actorKey != null ? actorKey : "SYSTEM");
            Signature ecdsaSign = Signature.getInstance("SHA256withECDSA");
            ecdsaSign.initSign(kp.getPrivate());
            ecdsaSign.update(hashData.getBytes(StandardCharsets.UTF_8));
            byte[] signatureBytes = ecdsaSign.sign();

            String sigB64 = Base64.getEncoder().encodeToString(signatureBytes);
            String pubB64 = Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());
            return "ECDSA-SHA256:" + sigB64 + ":" + pubB64;
        } catch (Exception e) {
            throw new RuntimeException("ECDSA signing error", e);
        }
    }

    public boolean verifyEcdsaSignature(String hashData, String formattedSignature) {
        return verifyEcdsaSignature(hashData, formattedSignature, null);
    }

    public boolean verifyEcdsaSignature(String hashData, String formattedSignature, String expectedActorKey) {
        if (hashData == null || formattedSignature == null || !formattedSignature.startsWith("ECDSA-SHA256:")) {
            return false;
        }
        try {
            String[] parts = formattedSignature.split(":");
            if (parts.length != 3) return false;
            byte[] sigBytes = Base64.getDecoder().decode(parts[1]);
            byte[] embeddedPubBytes = Base64.getDecoder().decode(parts[2]);

            // Đối chiếu PublicKey tin cậy từ hệ thống PKI thay vì tự tin khóa nhúng trong block
            PublicKey trustedPublicKey = null;
            if (expectedActorKey != null && !expectedActorKey.isBlank()) {
                KeyPair kp = getOrCreateActorKeyPair(expectedActorKey);
                if (kp != null && Arrays.equals(kp.getPublic().getEncoded(), embeddedPubBytes)) {
                    trustedPublicKey = kp.getPublic();
                }
            } else {
                for (KeyPair kp : actorKeyPairs.values()) {
                    if (kp != null && Arrays.equals(kp.getPublic().getEncoded(), embeddedPubBytes)) {
                        trustedPublicKey = kp.getPublic();
                        break;
                    }
                }
            }
            if (trustedPublicKey == null) {
                return false;
            }

            Signature verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(trustedPublicKey);
            verifier.update(hashData.getBytes(StandardCharsets.UTF_8));
            return verifier.verify(sigBytes);
        } catch (Exception e) {
            return false;
        }
    }
}
