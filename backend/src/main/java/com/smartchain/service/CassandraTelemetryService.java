package com.smartchain.service;

import com.datastax.oss.driver.api.core.CqlSession;
import com.datastax.oss.driver.api.core.cql.PreparedStatement;
import com.datastax.oss.driver.api.core.cql.ResultSet;
import com.datastax.oss.driver.api.core.cql.Row;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import com.mongodb.client.model.Filters;
import com.mongodb.client.model.Sorts;
import com.smartchain.dto.SensorTelemetryDto;
import jakarta.annotation.PostConstruct;
import org.bson.Document;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.stream.Collectors;

@Service
public class CassandraTelemetryService {

    private static final Logger log = LoggerFactory.getLogger(CassandraTelemetryService.class);
    private static final int MAX_ROWS_PER_BATCH_QUERY = 2000;
    private static final int MONTHS_LOOKBACK = 24;

    private final Map<String, List<SensorTelemetryDto>> wideColumnPartitions = new ConcurrentHashMap<>();
    private final List<String> recentCqlQueries = new CopyOnWriteArrayList<>();

    @Value("${CASSANDRA_KEYSPACE:${spring.data.cassandra.keyspace-name:supermarket_telemetry_ks}}")
    private String keyspace = "supermarket_telemetry_ks";

    @Autowired(required = false)
    private CqlSession cqlSession;

    @Autowired(required = false)
    private MongoClient mongoClient;

    @Value("${MONGO_DATABASE:${spring.data.mongodb.database:supermarket_mongo}}")
    private String mongoDbName = "supermarket_mongo";

    private PreparedStatement insertPrepared;
    private PreparedStatement selectByBatchPrepared;
    private PreparedStatement deleteByBatchPrepared;
    private volatile boolean schemaReady = false;
    private volatile String lastError = null;
    private volatile boolean mongoLoadedOnce = false;

    @PostConstruct
    public void initCassandraSchema() {
        if (cqlSession == null) {
            loadExistingFromMongo();
            return;
        }
        try {
            cqlSession.execute(String.format(
                    "CREATE KEYSPACE IF NOT EXISTS %s WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}",
                    keyspace
            ));
            cqlSession.execute(String.format(
                    "CREATE TABLE IF NOT EXISTS %s.sensor_telemetry (" +
                    "batch_code text, year_month text, recorded_at timestamp, device_id text, vehicle_id text, " +
                    "category text, temperature double, humidity double, gas_value double, gas_type text, " +
                    "weight_kg double, door_open boolean, is_breached boolean, relay_cooling boolean, " +
                    "alert_triggered text, latitude double, longitude double, " +
                    "PRIMARY KEY ((batch_code, year_month), recorded_at)) WITH CLUSTERING ORDER BY (recorded_at DESC)",
                    keyspace
            ));
            List<String> alterCols = List.of(
                    "vehicle_id text", "relay_cooling boolean", "alert_triggered text",
                    "latitude double", "longitude double"
            );
            for (String colDef : alterCols) {
                try {
                    cqlSession.execute(String.format("ALTER TABLE %s.sensor_telemetry ADD %s", keyspace, colDef));
                } catch (Exception ignored) {
                }
            }
            insertPrepared = cqlSession.prepare(String.format(
                    "INSERT INTO %s.sensor_telemetry (batch_code, year_month, recorded_at, device_id, vehicle_id, " +
                    "category, temperature, humidity, gas_value, gas_type, weight_kg, door_open, is_breached, relay_cooling, alert_triggered, latitude, longitude) " +
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    keyspace
            ));
            selectByBatchPrepared = cqlSession.prepare(String.format(
                    "SELECT batch_code, year_month, recorded_at, device_id, vehicle_id, category, " +
                    "temperature, humidity, gas_value, gas_type, weight_kg, door_open, is_breached, relay_cooling, alert_triggered, latitude, longitude " +
                    "FROM %s.sensor_telemetry WHERE batch_code = ? AND year_month = ? LIMIT %d",
                    keyspace, MAX_ROWS_PER_BATCH_QUERY
            ));
            deleteByBatchPrepared = cqlSession.prepare(String.format(
                    "DELETE FROM %s.sensor_telemetry WHERE batch_code = ? AND year_month = ?",
                    keyspace
            ));
            schemaReady = (insertPrepared != null && selectByBatchPrepared != null);
            lastError = null;
            log.info("[CASSANDRA-INIT] Keyspace '{}' and table 'sensor_telemetry' ready (schemaReady={}).", keyspace, schemaReady);
        } catch (Exception e) {
            schemaReady = false;
            lastError = e.getMessage();
            log.error("[CASSANDRA-INIT] Error preparing schema: {}", e.getMessage());
        }
        if (!schemaReady) {
            loadExistingFromMongo();
        }
    }

    private synchronized void recordCql(String cql) {
        recentCqlQueries.add(0, cql);
        while (recentCqlQueries.size() > 25) {
            recentCqlQueries.remove(recentCqlQueries.size() - 1);
        }
    }

    public void appendTelemetryRow(SensorTelemetryDto dto) {
        if (dto == null || dto.getBatchCode() == null || dto.getBatchCode().isBlank()) {
            log.warn("[CASSANDRA-WRITE] Ignored telemetry row with missing batchCode.");
            return;
        }
        if (dto.getTimestamp() == null) {
            dto.setTimestamp(Instant.now().truncatedTo(ChronoUnit.MILLIS));
        } else {
            dto.setTimestamp(dto.getTimestamp().truncatedTo(ChronoUnit.MILLIS));
        }

        List<SensorTelemetryDto> partition = wideColumnPartitions.computeIfAbsent(
                dto.getBatchCode(), k -> new CopyOnWriteArrayList<>()
        );
        synchronized (partition) {
            partition.add(0, dto);
            while (partition.size() > 200) {
                partition.remove(partition.size() - 1);
            }
        }
        if (wideColumnPartitions.size() > 200) {
            String firstKey = wideColumnPartitions.keySet().stream().findFirst().orElse(null);
            if (firstKey != null && !firstKey.equals(dto.getBatchCode())) {
                wideColumnPartitions.remove(firstKey);
            }
        }

        String yearMonth = YearMonth.from(dto.getTimestamp().atZone(ZoneOffset.UTC)).toString();

        String cql = String.format(Locale.US,
                "INSERT INTO %s.sensor_telemetry (batch_code, year_month, recorded_at, device_id, category, temperature, humidity, gas_value, gas_type, weight_kg, door_open, is_breached, latitude, longitude) " +
                "VALUES ('%s', '%s', '%s', '%s', '%s', %s, %s, %s, '%s', %s, %s, %s, %s, %s);",
                keyspace,
                dto.getBatchCode(), yearMonth, dto.getTimestamp().toString(),
                dto.getDeviceId(), dto.getCategoryCode(),
                dto.getTemperature(), dto.getHumidity(), dto.getGasPpm(),
                dto.getGasType() != null ? dto.getGasType() : "NONE",
                dto.getWeightKg(),
                dto.getDoorOpen(), dto.getIsBreached(),
                dto.getLatitude(), dto.getLongitude()
        );
        recordCql(cql);

        if (cqlSession != null && insertPrepared != null) {
            try {
                cqlSession.execute(insertPrepared.bind(
                        dto.getBatchCode(),
                        yearMonth,
                        dto.getTimestamp(),
                        dto.getDeviceId() != null ? dto.getDeviceId() : "",
                        dto.getVehicleId() != null ? dto.getVehicleId() : "",
                        dto.getCategoryCode() != null ? dto.getCategoryCode() : "",
                        dto.getTemperature(),
                        dto.getHumidity(),
                        dto.getGasPpm(),
                        dto.getGasType() != null ? dto.getGasType() : "NONE",
                        dto.getWeightKg(),
                        Boolean.TRUE.equals(dto.getDoorOpen()),
                        Boolean.TRUE.equals(dto.getIsBreached()),
                        Boolean.TRUE.equals(dto.getRelayCooling()),
                        dto.getAlertTriggered() != null ? dto.getAlertTriggered() : "NORMAL",
                        dto.getLatitude(),
                        dto.getLongitude()
                ));
                schemaReady = true;
                lastError = null;
            } catch (Exception e) {
                schemaReady = false;
                lastError = e.getMessage();
                log.error("[CASSANDRA-WRITE] Failed writing row to Cassandra for {}: {}", dto.getBatchCode(), e.getMessage());
            }
        }

        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("sensor_telemetry");
                Document doc = new Document()
                        .append("batch_code", dto.getBatchCode())
                        .append("device_id", dto.getDeviceId())
                        .append("vehicle_id", dto.getVehicleId())
                        .append("category", dto.getCategoryCode())
                        .append("temperature", dto.getTemperature())
                        .append("humidity", dto.getHumidity())
                        .append("gas_value", dto.getGasPpm())
                        .append("gas_type", dto.getGasType())
                        .append("weight_kg", dto.getWeightKg())
                        .append("door_open", dto.getDoorOpen())
                        .append("is_breached", dto.getIsBreached())
                        .append("relay_cooling", dto.getRelayCooling())
                        .append("alert_triggered", dto.getAlertTriggered())
                        .append("latitude", dto.getLatitude())
                        .append("longitude", dto.getLongitude())
                        .append("recorded_at", dto.getTimestamp().toString());
                col.insertOne(doc);
            } catch (Exception e) {
                log.debug("[MONGO-TELEMETRY] Save error: {}", e.getMessage());
            }
        }
    }

    public void clearTelemetryForBatch(String batchCode) {
        if (batchCode == null || batchCode.isBlank()) return;
        wideColumnPartitions.remove(batchCode);
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                db.getCollection("sensor_telemetry").deleteMany(Filters.eq("batch_code", batchCode));
            } catch (Exception ignored) {}
        }
        if (cqlSession != null) {
            try {
                YearMonth nowYm = YearMonth.now(ZoneOffset.UTC);
                for (int m = 0; m < MONTHS_LOOKBACK; m++) {
                    String ym = nowYm.minusMonths(m).toString();
                    if (deleteByBatchPrepared != null) {
                        cqlSession.execute(deleteByBatchPrepared.bind(batchCode, ym));
                    }
                }
            } catch (Exception e) {
                log.warn("[CASSANDRA-CLEAR] Error clearing telemetry for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public synchronized void loadExistingFromMongo() {
        if (mongoLoadedOnce || mongoClient == null) {
            return;
        }
        try {
            MongoDatabase db = mongoClient.getDatabase(mongoDbName);
            MongoCollection<Document> col = db.getCollection("sensor_telemetry");
            long count = col.countDocuments();
            if (count > 0) {
                wideColumnPartitions.clear();
                int loaded = 0;
                for (Document doc : col.find().sort(Sorts.descending("recorded_at")).limit(5000)) {
                    SensorTelemetryDto dto = mapDocToDto(doc);
                    if (dto.getBatchCode() == null || dto.getBatchCode().isBlank()) continue;
                    wideColumnPartitions.computeIfAbsent(dto.getBatchCode(), k -> new CopyOnWriteArrayList<>()).add(dto);
                    loaded++;
                }
                mongoLoadedOnce = true;
                log.info("[TELEMETRY-SYNC] Loaded {} telemetry records from MongoDB 'sensor_telemetry'", loaded);
            }
        } catch (Exception e) {
            log.warn("[TELEMETRY-SYNC] Error loading from MongoDB: {}", e.getMessage());
        }
    }

    private SensorTelemetryDto mapDocToDto(Document doc) {
        SensorTelemetryDto dto = new SensorTelemetryDto();
        dto.setBatchCode(doc.getString("batch_code"));
        dto.setDeviceId(doc.getString("device_id"));
        dto.setVehicleId(doc.getString("vehicle_id"));
        dto.setCategoryCode(doc.getString("category"));
        dto.setTemperature(doc.get("temperature") instanceof Number n ? n.doubleValue() : null);
        dto.setHumidity(doc.get("humidity") instanceof Number n ? n.doubleValue() : null);
        dto.setGasPpm(doc.get("gas_value") instanceof Number n ? n.doubleValue() : null);
        dto.setGasType(doc.getString("gas_type"));
        dto.setWeightKg(doc.get("weight_kg") instanceof Number n ? n.doubleValue() : null);
        dto.setDoorOpen(doc.getBoolean("door_open") != null ? doc.getBoolean("door_open") : Boolean.FALSE);
        dto.setIsBreached(doc.getBoolean("is_breached") != null ? doc.getBoolean("is_breached") : Boolean.FALSE);
        dto.setRelayCooling(doc.getBoolean("relay_cooling") != null ? doc.getBoolean("relay_cooling") : Boolean.FALSE);
        dto.setAlertTriggered(doc.getString("alert_triggered"));
        dto.setLatitude(doc.get("latitude") instanceof Number n ? n.doubleValue() : null);
        dto.setLongitude(doc.get("longitude") instanceof Number n ? n.doubleValue() : null);
        Object recordedAt = doc.get("recorded_at");
        Instant parsedTs = null;
        if (recordedAt instanceof Date d) {
            parsedTs = d.toInstant();
        } else if (recordedAt instanceof String s && !s.isBlank()) {
            try {
                parsedTs = Instant.parse(s.trim());
            } catch (Exception ignored) {
            }
        }
        dto.setTimestamp(parsedTs != null ? parsedTs.truncatedTo(ChronoUnit.MILLIS) : null);
        return dto;
    }

    public List<SensorTelemetryDto> getTelemetryByBatch(String batchCode) {
        if (batchCode == null || batchCode.isBlank()) {
            return Collections.emptyList();
        }
        if (cqlSession != null && schemaReady && selectByBatchPrepared != null) {
            try {
                List<SensorTelemetryDto> dbRows = new ArrayList<>();
                YearMonth nowYm = YearMonth.now(ZoneOffset.UTC);
                for (int m = 0; m < MONTHS_LOOKBACK; m++) {
                    String ym = nowYm.minusMonths(m).toString();
                    ResultSet rs = cqlSession.execute(selectByBatchPrepared.bind(batchCode, ym));
                    for (Row row : rs) {
                        dbRows.add(mapRowToDto(row));
                    }
                    if (dbRows.size() >= MAX_ROWS_PER_BATCH_QUERY) {
                        break;
                    }
                }
                if (!dbRows.isEmpty()) {
                    dbRows.sort(Comparator.comparing(SensorTelemetryDto::getTimestamp, Comparator.nullsLast(Comparator.naturalOrder())).reversed());
                    return dbRows.stream().limit(MAX_ROWS_PER_BATCH_QUERY).collect(Collectors.toList());
                }
                return Collections.emptyList();
            } catch (Exception e) {
                schemaReady = false;
                lastError = e.getMessage();
                log.warn("[CASSANDRA-READ] Query failed for {}: {}", batchCode, e.getMessage());
            }
        }
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                MongoCollection<Document> col = db.getCollection("sensor_telemetry");
                List<SensorTelemetryDto> list = new ArrayList<>();
                for (Document doc : col.find(Filters.eq("batch_code", batchCode)).sort(Sorts.descending("recorded_at")).limit(MAX_ROWS_PER_BATCH_QUERY)) {
                    list.add(mapDocToDto(doc));
                }
                if (!list.isEmpty()) {
                    return list;
                }
            } catch (Exception e) {
                log.warn("[MONGODB-TELEMETRY-READ] Error reading telemetry for {}: {}", batchCode, e.getMessage());
            }
        }
        if (cqlSession == null && mongoClient == null) {
            List<SensorTelemetryDto> cached = wideColumnPartitions.get(batchCode);
            if (cached != null && !cached.isEmpty()) {
                return new ArrayList<>(cached);
            }
        }
        return Collections.emptyList();
    }

    public List<SensorTelemetryDto> getAllRecentTelemetry(int limit) {
        int safeLimit = Math.max(1, limit);
        if (cqlSession != null && schemaReady) {
            try {
                ResultSet rs = cqlSession.execute(String.format(
                        "SELECT batch_code, year_month, recorded_at, device_id, vehicle_id, category, " +
                        "temperature, humidity, gas_value, gas_type, weight_kg, door_open, is_breached, relay_cooling, alert_triggered, latitude, longitude " +
                        "FROM %s.sensor_telemetry LIMIT %d", keyspace, Math.max(2000, safeLimit * 10)));
                List<SensorTelemetryDto> dbRows = new ArrayList<>();
                for (Row row : rs) {
                    dbRows.add(mapRowToDto(row));
                }
                dbRows.sort(Comparator.comparing(SensorTelemetryDto::getTimestamp, Comparator.nullsLast(Comparator.naturalOrder())).reversed());
                return dbRows.stream().limit(safeLimit).collect(Collectors.toList());
            } catch (Exception e) {
                log.error("[CASSANDRA-READ-ALL] Query error: {}", e.getMessage());
                return Collections.emptyList();
            }
        }
        if (mongoClient != null) {
            try {
                MongoDatabase db = mongoClient.getDatabase(mongoDbName);
                List<SensorTelemetryDto> list = new ArrayList<>();
                for (Document doc : db.getCollection("sensor_telemetry").find().sort(Sorts.descending("recorded_at")).limit(safeLimit)) {
                    list.add(mapDocToDto(doc));
                }
                return list;
            } catch (Exception e) {
                log.warn("[MONGODB-TELEMETRY-ALL] Error: {}", e.getMessage());
                return Collections.emptyList();
            }
        }
        return wideColumnPartitions.values().stream()
                .flatMap(List::stream)
                .sorted(Comparator.comparing(SensorTelemetryDto::getTimestamp, Comparator.nullsLast(Comparator.naturalOrder())).reversed())
                .limit(safeLimit)
                .collect(Collectors.toList());
    }

    private SensorTelemetryDto mapRowToDto(Row row) {
        SensorTelemetryDto dto = new SensorTelemetryDto();
        dto.setBatchCode(row.getString("batch_code"));
        dto.setTimestamp(!row.isNull("recorded_at") ? row.getInstant("recorded_at") : null);
        dto.setDeviceId(!row.isNull("device_id") ? row.getString("device_id") : null);
        if (row.getColumnDefinitions().contains("vehicle_id") && !row.isNull("vehicle_id")) {
            dto.setVehicleId(row.getString("vehicle_id"));
        }
        if (row.getColumnDefinitions().contains("category") && !row.isNull("category")) {
            dto.setCategoryCode(row.getString("category"));
        } else if (row.getColumnDefinitions().contains("category_code") && !row.isNull("category_code")) {
            dto.setCategoryCode(row.getString("category_code"));
        }
        if (!row.isNull("temperature")) {
            dto.setTemperature(row.getDouble("temperature"));
        }
        if (!row.isNull("humidity")) {
            dto.setHumidity(row.getDouble("humidity"));
        }
        if (!row.isNull("gas_type")) {
            dto.setGasType(row.getString("gas_type"));
        }
        if (row.getColumnDefinitions().contains("gas_value") && !row.isNull("gas_value")) {
            dto.setGasPpm(row.getDouble("gas_value"));
        } else if (row.getColumnDefinitions().contains("gas_ppm") && !row.isNull("gas_ppm")) {
            dto.setGasPpm(row.getDouble("gas_ppm"));
        }
        if (row.getColumnDefinitions().contains("weight_kg") && !row.isNull("weight_kg")) {
            dto.setWeightKg(row.getDouble("weight_kg"));
        }
        if (!row.isNull("door_open")) {
            dto.setDoorOpen(row.getBoolean("door_open"));
        }
        if (row.getColumnDefinitions().contains("is_breached") && !row.isNull("is_breached")) {
            dto.setIsBreached(row.getBoolean("is_breached"));
        }
        if (row.getColumnDefinitions().contains("relay_cooling") && !row.isNull("relay_cooling")) {
            dto.setRelayCooling(row.getBoolean("relay_cooling"));
        }
        if (row.getColumnDefinitions().contains("alert_triggered") && !row.isNull("alert_triggered")) {
            dto.setAlertTriggered(row.getString("alert_triggered"));
        }
        if (row.getColumnDefinitions().contains("latitude") && !row.isNull("latitude")) {
            dto.setLatitude(row.getDouble("latitude"));
        }
        if (row.getColumnDefinitions().contains("longitude") && !row.isNull("longitude")) {
            dto.setLongitude(row.getDouble("longitude"));
        }
        return dto;
    }

    public List<String> buildMerkleLeavesForBatch(String batchCode) {
        return getTelemetryByBatch(batchCode).stream()
                .sorted(Comparator
                        .comparing(SensorTelemetryDto::getTimestamp, Comparator.nullsLast(Comparator.naturalOrder()))
                        .thenComparingDouble(t -> t.getTemperature() != null ? t.getTemperature() : 0.0)
                        .thenComparingDouble(t -> t.getGasPpm() != null ? t.getGasPpm() : 0.0))
                .map(t -> String.format(Locale.US, "%s|%s|%.2f|%.2f|%s|%.2f|%s",
                        t.getBatchCode(),
                        (t.getTimestamp() != null ? t.getTimestamp() : Instant.EPOCH).truncatedTo(ChronoUnit.MILLIS).toString(),
                        t.getTemperature() != null ? t.getTemperature() : 0.0,
                        t.getHumidity() != null ? t.getHumidity() : 0.0,
                        t.getGasType() != null ? t.getGasType() : "NONE",
                        t.getGasPpm() != null ? t.getGasPpm() : 0.0,
                        t.getAlertTriggered() != null ? t.getAlertTriggered() : "NORMAL"))
                .collect(Collectors.toList());
    }

    public boolean isLiveConnected() {
        return cqlSession != null && !cqlSession.isClosed() && schemaReady;
    }

    public Map<String, Object> getCassandraClusterOverview() {
        boolean live = isLiveConnected();
        long totalRows = 0;
        Map<String, Integer> partitionCounts = new LinkedHashMap<>();
        if (cqlSession != null && !cqlSession.isClosed()) {
            try {
                ResultSet rs = cqlSession.execute(String.format("SELECT batch_code, year_month FROM %s.sensor_telemetry LIMIT 10000", keyspace));
                for (Row r : rs) {
                    totalRows++;
                    String pk = r.getString("batch_code") + " (" + r.getString("year_month") + ")";
                    partitionCounts.merge(pk, 1, Integer::sum);
                }
                if (schemaReady) {
                    live = true;
                    lastError = null;
                }
            } catch (Exception e) {
                live = false;
                lastError = e.getMessage();
                log.warn("[CASSANDRA-OVERVIEW] Query failed: {}", e.getMessage());
            }
        } else if (mongoClient != null) {
            try {
                totalRows = mongoClient.getDatabase(mongoDbName).getCollection("sensor_telemetry").countDocuments();
            } catch (Exception ignored) {
            }
        } else {
            String currentYm = YearMonth.now(ZoneOffset.UTC).toString();
            totalRows = wideColumnPartitions.values().stream().mapToInt(List::size).sum();
            wideColumnPartitions.forEach((k, v) -> partitionCounts.put(k + " (" + currentYm + ")", v.size()));
        }

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("liveConnected", live);
        res.put("mode", live ? "LIVE" : (cqlSession != null ? "SCHEMA_ERROR_DEGRADED" : (mongoClient != null ? "MONGODB_BACKED" : "IN_MEMORY_FALLBACK")));
        res.put("databaseProduct", "Apache Cassandra 4.1");
        if (lastError != null) {
            res.put("error", lastError);
        }
        res.put("keyspace", keyspace);
        res.put("table", "sensor_telemetry");
        res.put("partitionKey", "(batch_code, year_month)");
        res.put("clusteringKey", "recorded_at DESC");
        res.put("totalPartitions", partitionCounts.size());
        res.put("totalRowsStored", totalRows);
        res.put("partitionRowCounts", partitionCounts);
        res.put("recentCqlQueries", new ArrayList<>(recentCqlQueries));
        return res;
    }
}
