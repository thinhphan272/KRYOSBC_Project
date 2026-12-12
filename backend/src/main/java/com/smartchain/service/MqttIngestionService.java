package com.smartchain.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartchain.dto.SensorTelemetryDto;
import com.smartchain.entity.StorageProfile;
import com.smartchain.model.FoodBatchDocument;
import com.smartchain.repository.mysql.StorageProfileRepository;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.eclipse.paho.client.mqttv3.*;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class MqttIngestionService implements MqttCallbackExtended {

    private static final Logger log = LoggerFactory.getLogger(MqttIngestionService.class);

    public static class ActiveTripContext {
        public String batchCode;
        public String categoryCode;
        public String vehicleId;
        public String deviceId;
        public String productName;
        public double weightKg = 0.0;
        public long departedAtMs = System.currentTimeMillis();
        public double[] originCoords = new double[] { 11.9404, 108.4583 };
        public double[] destCoords = new double[] { 10.7295, 106.7068 };
        public double distanceKm = 0.0;
        public long estimatedDurationMs = 240000L;
        public double progress = 0.0;
        public String demoScenario = "NORMAL";
        public boolean manualRelayOverride = false;
        public boolean autoCoolingActive = false;
        public long lastRealTelemetryReceived = 0L;
        public long lastOtaSyncSentTime = 0L;
    }

    @Value("${mqtt.broker:tcp://localhost:1883}")
    private String brokerUrl;

    @Value("${mqtt.clientId:smartchain-backend-service}")
    private String clientId;

    @Value("${mqtt.username:}")
    private String mqttUsername;

    @Value("${mqtt.password:}")
    private String mqttPassword;

    @Value("${mqtt.defaultTopic:smartchain/telemetry/#}")
    private String defaultTopic;

    @Value("${mqtt.simulator-enabled:false}")
    private boolean simulatorEnabled;

    private final ObjectMapper objectMapper;
    private final SimpMessagingTemplate messagingTemplate;
    private final StorageProfileRepository profileRepository;
    private final CassandraTelemetryService cassandraTelemetryService;
    private final RedisPolyglotService redisPolyglotService;
    private final BlockchainLedgerService blockchainLedgerService;

    private MqttClient mqttClient;
    private final Map<String, ActiveTripContext> activeTrips = new ConcurrentHashMap<>();
    private volatile String latestOtaBatchCode = null;
    private final Map<String, Boolean> manualRelayOverrideByDevice = new ConcurrentHashMap<>();
    private final Map<String, Boolean> autoCoolingByDevice = new ConcurrentHashMap<>();

    public MqttIngestionService(ObjectMapper objectMapper,
            SimpMessagingTemplate messagingTemplate,
            StorageProfileRepository profileRepository,
            CassandraTelemetryService cassandraTelemetryService,
            RedisPolyglotService redisPolyglotService,
            BlockchainLedgerService blockchainLedgerService) {
        this.objectMapper = objectMapper;
        this.messagingTemplate = messagingTemplate;
        this.profileRepository = profileRepository;
        this.cassandraTelemetryService = cassandraTelemetryService;
        this.redisPolyglotService = redisPolyglotService;
        this.blockchainLedgerService = blockchainLedgerService;
    }

    private String toAsciiSafe(String input) {
        if (input == null || input.isBlank())
            return "Nong san Chuoi lanh";
        String normalized = java.text.Normalizer.normalize(input, java.text.Normalizer.Form.NFD)
                .replaceAll("\\p{InCombiningDiacriticalMarks}+", "")
                .replace('đ', 'd')
                .replace('Đ', 'D');
        return normalized.replaceAll("[^\\x20-\\x7E]", "").trim();
    }

    public static String deriveDeviceId(String requestedDeviceId, String vehiclePlate, String batchCode) {
        if (requestedDeviceId != null && !requestedDeviceId.isBlank()
                && !"AUTO".equalsIgnoreCase(requestedDeviceId.trim())) {
            return requestedDeviceId.trim();
        }
        if (vehiclePlate != null && !vehiclePlate.isBlank()) {
            String cleanPlate = vehiclePlate.trim().toUpperCase().replaceAll("[^A-Z0-9]", "");
            if (!cleanPlate.isEmpty()) {
                return "ESP32-" + cleanPlate;
            }
        }
        if (batchCode != null && !batchCode.isBlank()) {
            return "ESP32-" + batchCode.trim().toUpperCase().replaceAll("[^A-Z0-9]", "");
        }
        return "";
    }

    private double haversineKm(double[] from, double[] to) {
        if (from == null || to == null || from.length < 2 || to.length < 2)
            return 30.0;
        double r = 6371.0;
        double dLat = Math.toRadians(to[0] - from[0]);
        double dLon = Math.toRadians(to[1] - from[1]);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(from[0])) * Math.cos(Math.toRadians(to[0]))
                        * Math.sin(dLon / 2) * Math.sin(dLon / 2);
        double dist = 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return Math.max(5.0, Math.round(dist * 10.0) / 10.0);
    }

    private long resolveTripDurationMs(double distanceKm) {
        double km = distanceKm > 0 ? distanceKm : 30.0;
        // Tỷ lệ thời lượng mô phỏng tỷ lệ thuận với quãng đường thực tế (~1.5 giây/km,
        // tối thiểu 60s, tối đa 900s)
        return Math.max(60_000L, Math.min(900_000L, Math.round(km * 1500.0)));
    }

    private double[] resolveFarmCoordinates(String farmName, String batchCode) {
        if (farmName == null)
            return new double[] { 11.9404, 108.4583 };
        String fn = farmName.toLowerCase();
        if (fn.contains("đơn dương") || fn.contains("don duong") || fn.contains("organik"))
            return new double[] { 11.7820, 108.5630 };
        if (fn.contains("bảo lộc") || fn.contains("bao loc"))
            return new double[] { 11.5479, 107.8077 };
        if (fn.contains("đà lạt") || fn.contains("langbiang") || fn.contains("tuyền lâm") || fn.contains("bio-fresh")
                || fn.contains("lâm đồng"))
            return new double[] { 11.9404, 108.4583 };
        if (fn.contains("nha trang") || fn.contains("vân phong") || fn.contains("khánh hòa"))
            return new double[] { 12.2388, 109.1967 };
        if (fn.contains("đắk lắk") || fn.contains("cư m'gar"))
            return new double[] { 12.6667, 108.0500 };
        if (fn.contains("ninh thuận") || fn.contains("ninh phước"))
            return new double[] { 11.5643, 108.9886 };
        if (fn.contains("bình phước") || fn.contains("cpv"))
            return new double[] { 11.7512, 106.9048 };
        if (fn.contains("tây ninh") || fn.contains("baf"))
            return new double[] { 11.3100, 106.0980 };
        if (fn.contains("long an") || fn.contains("bến lức") || fn.contains("meatdeli"))
            return new double[] { 10.6433, 106.4950 };
        if (fn.contains("bình dương") || fn.contains("thuận an") || fn.contains("central kitchen"))
            return new double[] { 10.9320, 106.6980 };
        if (fn.contains("đồng nai") || fn.contains("long thành"))
            return new double[] { 10.7925, 106.9538 };
        if (fn.contains("tân phú") || fn.contains("cầu tre"))
            return new double[] { 10.7750, 106.6270 };
        if (fn.contains("tân sơn nhất") || fn.contains("tân bình"))
            return new double[] { 10.8185, 106.6588 };
        if (fn.contains("tiền giang") || fn.contains("mekong") || fn.contains("cần thơ"))
            return new double[] { 10.3540, 106.3650 };
        if (fn.contains("cát lái") || fn.contains("biển đông"))
            return new double[] { 10.7626, 106.7865 };
        return new double[] { 11.9404, 108.4583 };
    }

    private double[] resolveStoreCoordinates(String storeName) {
        if (storeName == null)
            return new double[] { 10.7295, 106.7068 };
        String s = storeName.toLowerCase();
        if (s.contains("quang trung") || s.contains("gò vấp"))
            return new double[] { 10.8350, 106.6620 };
        if (s.contains("tân bình"))
            return new double[] { 10.7992, 106.6528 };
        if (s.contains("thủ đức"))
            return new double[] { 10.8494, 106.7717 };
        if (s.contains("quận 1") || s.contains("cống quỳnh"))
            return new double[] { 10.7684, 106.6870 };
        if (s.contains("quận 3"))
            return new double[] { 10.7798, 106.6820 };
        if (s.contains("huỳnh tấn phát"))
            return new double[] { 10.7420, 106.7320 };
        return new double[] { 10.7295, 106.7068 };
    }

    private double[] calculateRoutePosition(ActiveTripContext ctx) {
        if (ctx.departedAtMs > 0) {
            long elapsed = Math.max(0L, System.currentTimeMillis() - ctx.departedAtMs);
            long dur = ctx.estimatedDurationMs > 0 ? ctx.estimatedDurationMs : resolveTripDurationMs(ctx.distanceKm);
            ctx.progress = Math.min(1.0, (double) elapsed / (double) dur);
        } else {
            ctx.progress = Math.min(1.0, ctx.progress + 0.01);
        }

        double lat = ctx.originCoords[0] + ctx.progress * (ctx.destCoords[0] - ctx.originCoords[0]);
        double lng = ctx.originCoords[1] + ctx.progress * (ctx.destCoords[1] - ctx.originCoords[1]);
        return new double[] { Math.round(lat * 10000.0) / 10000.0, Math.round(lng * 10000.0) / 10000.0 };
    }

    private ActiveTripContext resolveOrCreateTripContext(String batchCode) {
        return activeTrips.computeIfAbsent(batchCode, code -> {
            ActiveTripContext ctx = new ActiveTripContext();
            ctx.batchCode = code;
            blockchainLedgerService.findBatchByCode(code).ifPresent(b -> {
                ctx.categoryCode = b.getCategory();
                ctx.productName = toAsciiSafe(b.getProductName());
                ctx.weightKg = b.getTotalWeightKg() != null && b.getTotalWeightKg() > 0 ? b.getTotalWeightKg() : 0.0;
                ctx.vehicleId = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", ""));
                Object devObj = b.getTransportJourney().get("iot_device_id");
                ctx.deviceId = deriveDeviceId(devObj != null ? String.valueOf(devObj) : null, ctx.vehicleId, code);
                String destStore = String.valueOf(b.getTransportJourney().getOrDefault("destination_store", ""));
                ctx.originCoords = extractCoords(b.getTransportJourney().get("origin_coords"),
                        () -> resolveFarmCoordinates(b.getFarmName(), code));
                ctx.destCoords = extractCoords(b.getTransportJourney().get("dest_coords"),
                        () -> resolveStoreCoordinates(destStore));
                Object distObj = b.getTransportJourney().get("distance_km");
                double parsedDist = 0.0;
                if (distObj instanceof Number n) {
                    parsedDist = n.doubleValue();
                } else if (distObj != null) {
                    try {
                        parsedDist = Double.parseDouble(String.valueOf(distObj));
                    } catch (Exception ignored) {
                    }
                }
                ctx.distanceKm = parsedDist > 0 ? parsedDist : haversineKm(ctx.originCoords, ctx.destCoords);
                ctx.estimatedDurationMs = resolveTripDurationMs(ctx.distanceKm);
                Object depObj = b.getTransportJourney().get("departed_at");
                if (depObj != null) {
                    try {
                        ctx.departedAtMs = Instant.parse(String.valueOf(depObj)).toEpochMilli();
                    } catch (Exception ignored) {
                    }
                }
            });
            return ctx;
        });
    }

    private MqttConnectOptions buildConnectOptions() {
        MqttConnectOptions options = new MqttConnectOptions();
        options.setAutomaticReconnect(true);
        options.setCleanSession(false);
        options.setConnectionTimeout(5);
        if (mqttUsername != null && !mqttUsername.isBlank()) {
            options.setUserName(mqttUsername.trim());
            options.setPassword(mqttPassword != null ? mqttPassword.toCharArray() : new char[0]);
        }
        return options;
    }

    @Override
    public void connectComplete(boolean reconnect, String serverURI) {
        try {
            if (mqttClient != null && mqttClient.isConnected()) {
                mqttClient.subscribe(defaultTopic, 1);
                log.info("[MQTT-INGESTION] {} to {} and subscribed to {}",
                        reconnect ? "Reconnected" : "Connected", serverURI, defaultTopic);
            }
        } catch (MqttException e) {
            log.warn("[MQTT-INGESTION] Failed to subscribe on connectComplete: {}", e.getMessage());
        }
    }

    @PostConstruct
    public void initMqtt() {
        try {
            mqttClient = new MqttClient(brokerUrl, clientId, new MemoryPersistence());
            mqttClient.setCallback(this);
            mqttClient.connect(buildConnectOptions());
            mqttClient.subscribe(defaultTopic, 1);
            log.info("[MQTT-INGESTION] Connected to broker {} and subscribed to {}", brokerUrl, defaultTopic);
        } catch (MqttException e) {
            log.info("[MQTT-INGESTION] Broker {} not reachable yet.", brokerUrl);
        }
    }

    @Scheduled(fixedRate = 10000, initialDelay = 5000)
    public void ensureMqttConnection() {
        if (mqttClient == null || !mqttClient.isConnected()) {
            try {
                if (mqttClient == null) {
                    mqttClient = new MqttClient(brokerUrl, clientId, new MemoryPersistence());
                    mqttClient.setCallback(this);
                }
                mqttClient.connect(buildConnectOptions());
                mqttClient.subscribe(defaultTopic, 1);
                log.info("[MQTT-INGESTION] Reconnected to broker {} and subscribed to {}", brokerUrl, defaultTopic);
            } catch (Exception e) {
                log.debug("[MQTT-INGESTION] Reconnect retry: {}", e.getMessage());
            }
        }
    }

    /**
     * Đồng bộ danh sách các chuyến xe IN_TRANSIT đang hoạt động.
     * Chỉ phát telemetry dự phòng khi bật mqtt.simulator-enabled=true hoặc đang
     * kích hoạt kịch bản demo,
     * tránh tự sinh dữ liệu giả ghi vào Cassandra khi không có thiết bị thật.
     */
    @Scheduled(fixedRate = 2500, initialDelay = 2000)
    public void autoStreamLiveTelemetryWhenTripActive() {
        for (FoodBatchDocument b : blockchainLedgerService.findAllBatches()) {
            if ("IN_TRANSIT".equalsIgnoreCase(b.getStatus())) {
                resolveOrCreateTripContext(b.getBatchCode());
            } else {
                activeTrips.remove(b.getBatchCode());
            }
        }

        if (activeTrips.isEmpty() || !simulatorEnabled) {
            return;
        }

        long now = System.currentTimeMillis();
        for (ActiveTripContext ctx : activeTrips.values()) {
            if (ctx.batchCode == null || "STANDBY".equalsIgnoreCase(ctx.batchCode)) {
                continue;
            }
            if (now - ctx.lastRealTelemetryReceived < 4500) {
                continue;
            }
            String activeScenario = (ctx.demoScenario != null && !ctx.demoScenario.isBlank()) ? ctx.demoScenario
                    : "NORMAL";

            SensorTelemetryDto dto = buildScenarioTelemetry(ctx, activeScenario);
            dto.setTimestamp(Instant.now());
            evaluateAndEnforceThresholds(dto, ctx);

            try {
                if (mqttClient != null && mqttClient.isConnected()) {
                    String topic = "smartchain/telemetry/" + ctx.batchCode;
                    @SuppressWarnings("unchecked")
                    Map<String, Object> payloadMap = objectMapper.convertValue(dto, Map.class);
                    payloadMap.put("source", "SIMULATED_HEARTBEAT");
                    byte[] bytes = objectMapper.writeValueAsBytes(payloadMap);
                    MqttMessage msg = new MqttMessage(bytes);
                    msg.setQos(1);
                    mqttClient.publish(topic, msg);
                }
            } catch (Exception ignored) {
            }
        }
    }

    public SensorTelemetryDto triggerDemoScenarioNow(String scenarioMode) {
        return triggerDemoScenarioNow(scenarioMode, null);
    }

    public SensorTelemetryDto triggerDemoScenarioNow(String scenarioMode, String requestedBatchCode) {
        String mode = scenarioMode != null ? scenarioMode.toUpperCase() : "NORMAL";
        String targetCategory = switch (mode) {
            case "DEMO2_VEG_CHILLING_INJURY" -> "VEG_FRUIT";
            case "DEMO3_SEAFOOD_GAS" -> "FRESH_SEAFOOD";
            case "DEMO4_FROZEN_DEFROST" -> "DEEP_FROZEN";
            default -> null;
        };

        String resolvedBatchCode = requestedBatchCode;
        if (resolvedBatchCode == null || resolvedBatchCode.isBlank()) {
            if (targetCategory != null) {
                resolvedBatchCode = activeTrips.values().stream()
                        .filter(c -> targetCategory.equalsIgnoreCase(c.categoryCode))
                        .map(c -> c.batchCode)
                        .findFirst()
                        .orElseGet(() -> blockchainLedgerService.findAllBatches().stream()
                                .filter(b -> targetCategory.equalsIgnoreCase(b.getCategory()))
                                .filter(b -> "IN_TRANSIT".equalsIgnoreCase(b.getStatus()))
                                .map(FoodBatchDocument::getBatchCode)
                                .findFirst()
                                .orElseGet(() -> blockchainLedgerService.findAllBatches().stream()
                                        .filter(b -> targetCategory.equalsIgnoreCase(b.getCategory()))
                                        .map(FoodBatchDocument::getBatchCode)
                                        .findFirst()
                                        .orElse(latestOtaBatchCode != null ? latestOtaBatchCode : "")));
            } else {
                resolvedBatchCode = latestOtaBatchCode != null ? latestOtaBatchCode
                        : activeTrips.keySet().stream().findFirst().orElse("");
            }
        }

        if (resolvedBatchCode == null || resolvedBatchCode.isBlank()) {
            throw new IllegalArgumentException("Không tìm thấy lô hàng phù hợp để kích hoạt kịch bản " + mode);
        }

        ActiveTripContext ctx = resolveOrCreateTripContext(resolvedBatchCode);
        ctx.demoScenario = mode;
        SensorTelemetryDto dto = buildScenarioTelemetry(ctx, mode);
        evaluateAndEnforceThresholds(dto, ctx);
        return dto;
    }

    public Map<String, Object> syncDynamicProfileToEsp32(String batchCode, String categoryCode, String vehicleId,
            String deviceId) {
        return syncDynamicProfileToEsp32(batchCode, categoryCode, vehicleId, deviceId, null);
    }

    public Map<String, Object> syncDynamicProfileToEsp32(String batchCode, String categoryCode, String vehicleId,
            String deviceId, String productName) {
        return syncDynamicProfileToEsp32(batchCode, categoryCode, vehicleId, deviceId, productName, null, 0L);
    }

    public static String normalizeCategoryAlias(String categoryCode) {
        if (categoryCode == null) {
            return "VEG_FRUIT";
        }
        String norm = categoryCode.trim().toUpperCase();
        if (norm.isEmpty()) {
            return "VEG_FRUIT";
        }
        return switch (norm) {
            case "FROZEN_FOOD" -> "DEEP_FROZEN";
            case "DAIRY_PROD" -> "DAIRY";
            case "DELI_READY" -> "DELI_HOT";
            case "MEAT_POULTRY" -> "CHILLED_MEAT";
            case "SEAFOOD" -> "FRESH_SEAFOOD";
            default -> norm;
        };
    }

    public Map<String, Object> syncDynamicProfileToEsp32(String batchCode, String categoryCode, String vehicleId,
            String deviceId, String productName, Double totalWeightKg, long departedAtMs) {
        Optional<FoodBatchDocument> batchOpt = (batchCode != null && !batchCode.isBlank())
                ? blockchainLedgerService.findBatchByCode(batchCode)
                : Optional.empty();
        boolean isRunning = batchOpt.map(b -> {
            String st = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
            return "IN_TRANSIT".equals(st) || "READY_FOR_PICKUP".equals(st);
        }).orElse(departedAtMs > 0);

        ActiveTripContext ctx = isRunning ? resolveOrCreateTripContext(batchCode) : new ActiveTripContext();
        ctx.batchCode = batchCode;
        String rawCat = (categoryCode != null && !categoryCode.isBlank()) ? categoryCode
                : batchOpt.map(FoodBatchDocument::getCategory).orElse("VEG_FRUIT");
        ctx.categoryCode = normalizeCategoryAlias(rawCat);
        ctx.vehicleId = (vehicleId != null && !vehicleId.isBlank() && !"null".equalsIgnoreCase(vehicleId.trim()))
                ? vehicleId.trim() : ctx.vehicleId;
        String candidateDevId = (deviceId != null && !deviceId.isBlank()
                && !"null".equalsIgnoreCase(deviceId.trim())
                && !"SENSOR-STORAGE-FARM".equalsIgnoreCase(deviceId.trim()))
                ? deviceId.trim() : null;
        ctx.deviceId = deriveDeviceId(candidateDevId, ctx.vehicleId, batchCode);
        if (totalWeightKg != null && totalWeightKg > 0) {
            ctx.weightKg = totalWeightKg;
        }
        if (departedAtMs > 0) {
            ctx.departedAtMs = departedAtMs;
        }
        if (!isRunning || ctx.progress <= 0.0) {
            ctx.progress = 0.0;
        }
        batchOpt.ifPresent(b -> {
            ctx.originCoords = extractCoords(b.getTransportJourney().get("origin_coords"),
                    () -> resolveFarmCoordinates(b.getFarmName(), batchCode));
            ctx.destCoords = extractCoords(b.getTransportJourney().get("dest_coords"),
                    () -> resolveStoreCoordinates(
                            String.valueOf(b.getTransportJourney().getOrDefault("destination_store", ""))));
            Object distObj = b.getTransportJourney().get("distance_km");
            if (distObj instanceof Number n && n.doubleValue() > 0) {
                ctx.distanceKm = n.doubleValue();
            } else {
                ctx.distanceKm = haversineKm(ctx.originCoords, ctx.destCoords);
            }
            ctx.estimatedDurationMs = resolveTripDurationMs(ctx.distanceKm);
            if (ctx.weightKg <= 0 && b.getTotalWeightKg() != null) {
                ctx.weightKg = b.getTotalWeightKg();
            }
        });
        if (productName != null && !productName.isBlank()) {
            ctx.productName = toAsciiSafe(productName);
        }
        ctx.demoScenario = "NORMAL";

        StorageProfile profile = profileRepository.findById(ctx.categoryCode)
                .orElse(new StorageProfile(ctx.categoryCode, ctx.categoryCode, 0.0, 4.0, 80.0, 90.0, "NONE",
                        0.0, 7));

        redisPolyglotService.cacheStorageProfile(profile);

        String devId = ctx.deviceId != null ? ctx.deviceId.trim() : "";
        boolean validDeviceTarget = !devId.isEmpty()
                && !"NULL".equalsIgnoreCase(devId)
                && !"SENSOR-STORAGE-FARM".equalsIgnoreCase(devId);
        if (batchOpt.isPresent() && isRunning && validDeviceTarget) {
            this.latestOtaBatchCode = batchCode;
        }

        Map<String, Object> otaPayload = new LinkedHashMap<>();
        otaPayload.put("command", "SET_PROFILE");
        otaPayload.put("batch_code", batchCode);
        otaPayload.put("product_name", ctx.productName != null ? ctx.productName : "Thuc pham");
        otaPayload.put("category", ctx.categoryCode);
        otaPayload.put("min_temp", profile.getMinTemp());
        otaPayload.put("max_temp", profile.getMaxTemp());
        otaPayload.put("min_humidity", profile.getMinHumidity());
        otaPayload.put("max_humidity", profile.getMaxHumidity());
        otaPayload.put("gas_type", profile.getGasType());
        otaPayload.put("max_gas", profile.getMaxGas());
        otaPayload.put("weight_kg", ctx.weightKg > 0 ? ctx.weightKg : 0.0);
        otaPayload.put("vehicle_id", ctx.vehicleId != null ? ctx.vehicleId : "");
        otaPayload.put("device_id", validDeviceTarget ? devId : "");
        otaPayload.put("estimated_duration_ms", ctx.estimatedDurationMs);

        if (validDeviceTarget) {
            String cmdTopic = "smartchain/device/" + devId + "/cmd";
            try {
                if (mqttClient != null && mqttClient.isConnected()) {
                    byte[] bytes = objectMapper.writeValueAsBytes(otaPayload);
                    MqttMessage cmdMsg = new MqttMessage(bytes);
                    cmdMsg.setQos(1);
                    mqttClient.publish(cmdTopic, cmdMsg);
                    log.info("[MQTT] Published OTA profile for batch {} to {}: {}", batchCode, devId,
                            new String(bytes, StandardCharsets.UTF_8));
                }
            } catch (Exception e) {
                log.warn("[MQTT] Failed to publish OTA profile: {}", e.getMessage());
            }
            messagingTemplate.convertAndSend("/topic/ota-sync", otaPayload);
        } else {
            log.debug("[MQTT] Skipped OTA publish for batch {} due to non-vehicle deviceId '{}'", batchCode, devId);
        }

        // Chỉ tạo điểm đo khởi đầu nếu bật chế độ giả lập explicitly (mqtt.simulator-enabled=true)
        if (simulatorEnabled && isRunning && cassandraTelemetryService.getTelemetryByBatch(batchCode).isEmpty()) {
            try {
                ctx.demoScenario = "NORMAL";
                SensorTelemetryDto initialDto = buildScenarioTelemetry(ctx, "NORMAL");
                evaluateAndEnforceThresholds(initialDto, ctx);
            } catch (Exception e) {
                log.debug("[MQTT] Initial telemetry seed skipped for {}: {}", batchCode, e.getMessage());
            }
        }

        return otaPayload;
    }

    public void resetEsp32ToStandby(String deviceId) {
        resetEsp32ToStandby(deviceId, null);
    }

    public void resetEsp32ToStandby(String deviceId, String batchCode) {
        String resolvedDevId = deviceId;
        if (batchCode != null && !batchCode.isBlank()) {
            ActiveTripContext removed = activeTrips.remove(batchCode);
            if ((resolvedDevId == null || resolvedDevId.isBlank()) && removed != null) {
                resolvedDevId = removed.deviceId;
            }
            if (batchCode.equalsIgnoreCase(latestOtaBatchCode)) {
                latestOtaBatchCode = activeTrips.keySet().stream().findFirst().orElse(null);
            }
        } else if (deviceId != null && !deviceId.isBlank()) {
            activeTrips.entrySet().removeIf(e -> deviceId.equalsIgnoreCase(e.getValue().deviceId));
            if (activeTrips.isEmpty()) {
                latestOtaBatchCode = null;
            }
        }
        String devId = (resolvedDevId != null && !resolvedDevId.isBlank()) ? resolvedDevId.trim() : "";
        if (devId.isEmpty() || "NULL".equalsIgnoreCase(devId) || "SENSOR-STORAGE-FARM".equalsIgnoreCase(devId)) {
            return;
        }
        String devKey = devId.toUpperCase();
        manualRelayOverrideByDevice.remove(devKey);
        autoCoolingByDevice.remove(devKey);
        Map<String, Object> standbyPayload = new LinkedHashMap<>();
        standbyPayload.put("command", "END_TRIP");
        standbyPayload.put("action", "STANDBY");
        standbyPayload.put("device_id", devId);
        if (batchCode != null) {
            standbyPayload.put("batch_code", batchCode);
        }
        String cmdTopic = "smartchain/device/" + devId + "/cmd";
        try {
            if (mqttClient != null && mqttClient.isConnected()) {
                byte[] bytes = objectMapper.writeValueAsBytes(standbyPayload);
                MqttMessage cmdMsg = new MqttMessage(bytes);
                cmdMsg.setQos(1);
                mqttClient.publish(cmdTopic, cmdMsg);
                log.info("[MQTT] Reset ESP32 {} to STANDBY mode (batch={}).", devId, batchCode);
            }
        } catch (Exception e) {
            log.warn("[MQTT] Failed to send STANDBY command: {}", e.getMessage());
        }
        messagingTemplate.convertAndSend("/topic/ota-sync", standbyPayload);
    }

    private SensorTelemetryDto buildScenarioTelemetry(ActiveTripContext ctx, String scenario) {
        SensorTelemetryDto dto = new SensorTelemetryDto();
        dto.setDeviceId(ctx.deviceId != null ? ctx.deviceId : deriveDeviceId(null, ctx.vehicleId, ctx.batchCode));
        dto.setVehicleId(ctx.vehicleId);
        dto.setBatchCode(ctx.batchCode);
        dto.setCategoryCode(ctx.categoryCode);
        dto.setProductName(ctx.productName);
        dto.setWeightKg(ctx.weightKg > 0 ? ctx.weightKg : 0.0);
        dto.setTimestamp(Instant.now());

        double[] pos = calculateRoutePosition(ctx);
        dto.setLatitude(pos[0]);
        dto.setLongitude(pos[1]);

        String normCat = normalizeCategoryAlias(ctx.categoryCode);
        ctx.categoryCode = normCat;
        dto.setCategoryCode(normCat);
        StorageProfile profile = profileRepository.findById(normCat).orElse(null);

        switch (scenario) {
            case "DEMO2_VEG_CHILLING_INJURY":
                dto.setTemperature(3.0);
                dto.setHumidity(88.5);
                dto.setGasType(profile != null ? profile.getGasType() : "C2H4");
                dto.setGasPpm(16.0);
                dto.setDoorOpen(false);
                break;

            case "DEMO3_SEAFOOD_GAS":
                dto.setTemperature(5.8);
                dto.setHumidity(93.0);
                dto.setGasType(profile != null ? profile.getGasType() : "TMA");
                dto.setGasPpm(42.5);
                dto.setDoorOpen(false);
                break;

            case "DEMO4_FROZEN_DEFROST":
                dto.setTemperature(-10.0);
                dto.setHumidity(78.0);
                dto.setGasType("NONE");
                dto.setGasPpm(0.0);
                dto.setDoorOpen(true);
                break;

            default:
                if (profile != null) {
                    double midTemp = (profile.getMinTemp() + profile.getMaxTemp()) / 2.0;
                    double midHum = (profile.getMinHumidity() + profile.getMaxHumidity()) / 2.0;
                    dto.setTemperature(Math.round(midTemp * 10.0) / 10.0);
                    dto.setHumidity(Math.round(midHum * 10.0) / 10.0);
                    dto.setGasType(profile.getGasType());
                    if ("NONE".equalsIgnoreCase(profile.getGasType()) || profile.getMaxGas() == null
                            || profile.getMaxGas() <= 0) {
                        dto.setGasPpm(0.0);
                    } else {
                        double baseGas = profile.getMaxGas() * 0.35;
                        dto.setGasPpm(Math.max(0.5, Math.round(baseGas * 10.0) / 10.0));
                    }
                } else {
                    dto.setTemperature(9.5);
                    dto.setHumidity(89.0);
                    dto.setGasType("C2H4");
                    dto.setGasPpm(10.5);
                }
                dto.setDoorOpen(false);
                break;
        }
        return dto;
    }

    @Override
    public void connectionLost(Throwable cause) {
        log.warn("[MQTT] Connection lost: {}", cause != null ? cause.getMessage() : "unknown");
    }

    private Double sanitizeFinite(Double v) {
        return (v != null && Double.isFinite(v)) ? v : null;
    }

    @Override
    public void messageArrived(String topic, MqttMessage message) {
        try {
            String jsonPayload = new String(message.getPayload(), StandardCharsets.UTF_8);
            JsonNode root = objectMapper.readTree(jsonPayload);
            if (root == null || !root.isObject() || root.hasNonNull("command")
                    || "SIMULATED_HEARTBEAT".equalsIgnoreCase(root.path("source").asText(""))) {
                return;
            }
            SensorTelemetryDto telemetry = objectMapper.treeToValue(root, SensorTelemetryDto.class);

            if (telemetry == null || telemetry.getTemperature() == null
                    || !Double.isFinite(telemetry.getTemperature())
                    || "STANDBY".equalsIgnoreCase(telemetry.getBatchCode())) {
                log.debug("[MQTT] Ignoring non-telemetry/NaN/STANDBY payload: {}", jsonPayload);
                return;
            }
            telemetry.setHumidity(sanitizeFinite(telemetry.getHumidity()));
            telemetry.setGasPpm(sanitizeFinite(telemetry.getGasPpm()));
            telemetry.setWeightKg(sanitizeFinite(telemetry.getWeightKg()));
            telemetry.setLatitude(sanitizeFinite(telemetry.getLatitude()));
            telemetry.setLongitude(sanitizeFinite(telemetry.getLongitude()));

            log.info("[MQTT Inbound Real ESP32] Topic: {} -> Payload: {}", topic, jsonPayload);

            String resolvedCode = telemetry.getBatchCode() != null ? telemetry.getBatchCode().trim() : "";
            ActiveTripContext ctx = null;
            if (!resolvedCode.isEmpty() && !"null".equalsIgnoreCase(resolvedCode)) {
                Optional<FoodBatchDocument> batchOpt = blockchainLedgerService.findBatchByCode(resolvedCode);
                if (batchOpt.isEmpty()) {
                    activeTrips.remove(resolvedCode);
                    log.debug("[MQTT] Ignoring telemetry for unknown/deleted batch {}", resolvedCode);
                    return;
                }
                String st = batchOpt.get().getStatus() != null ? batchOpt.get().getStatus().trim().toUpperCase() : "";
                if (!"IN_TRANSIT".equals(st) && !"READY_FOR_PICKUP".equals(st)) {
                    activeTrips.remove(resolvedCode);
                    log.debug("[MQTT] Stopping stale telemetry ingestion for non-active batch {} ({})", resolvedCode, st);
                    return;
                }
                ctx = resolveOrCreateTripContext(resolvedCode);
            } else if (telemetry.getDeviceId() != null && !telemetry.getDeviceId().isBlank()) {
                String incomingDev = telemetry.getDeviceId().trim();
                List<ActiveTripContext> matches = activeTrips.values().stream()
                        .filter(c -> incomingDev.equalsIgnoreCase(c.deviceId))
                        .toList();
                if (matches.size() == 1) {
                    ctx = matches.get(0);
                    Optional<FoodBatchDocument> batchOpt = blockchainLedgerService.findBatchByCode(ctx.batchCode);
                    String st = batchOpt.map(b -> b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "").orElse("");
                    if (!"IN_TRANSIT".equals(st) && !"READY_FOR_PICKUP".equals(st)) {
                        activeTrips.remove(ctx.batchCode);
                        return;
                    }
                    telemetry.setBatchCode(ctx.batchCode);
                    telemetry.setCategoryCode(ctx.categoryCode);
                }
            }
            if (ctx == null) {
                log.debug("[MQTT] Ignoring telemetry without resolvable active IN_TRANSIT trip");
                return;
            }
            ctx.lastRealTelemetryReceived = System.currentTimeMillis();

            if (telemetry.getDeviceId() == null || telemetry.getDeviceId().isBlank()) {
                telemetry.setDeviceId(ctx.deviceId);
            }
            if (telemetry.getVehicleId() == null || telemetry.getVehicleId().isBlank()) {
                telemetry.setVehicleId(ctx.vehicleId);
            }
            if (ctx.weightKg > 0 && (telemetry.getWeightKg() == null || telemetry.getWeightKg() <= 0.0)) {
                telemetry.setWeightKg(ctx.weightKg);
            }
            // Giữ nguyên GPS thực từ thiết bị nếu có; chỉ nội suy tuyến nếu gói tin thiếu tọa độ GPS
            if (telemetry.getLatitude() == null || telemetry.getLongitude() == null
                    || (telemetry.getLatitude() == 0.0 && telemetry.getLongitude() == 0.0)) {
                double[] pos = calculateRoutePosition(ctx);
                telemetry.setLatitude(pos[0]);
                telemetry.setLongitude(pos[1]);
            }

            if (telemetry.getTimestamp() == null
                    || telemetry.getTimestamp().isBefore(Instant.parse("2020-01-01T00:00:00Z"))) {
                telemetry.setTimestamp(Instant.now());
            }

            evaluateAndEnforceThresholds(telemetry, ctx);
        } catch (Exception e) {
            log.error("[MQTT] Failed to parse incoming telemetry: {}", e.getMessage());
        }
    }

    public void evaluateAndEnforceThresholds(SensorTelemetryDto dto) {
        evaluateAndEnforceThresholds(dto, null);
    }

    private void publishRelayHardwareCommand(String deviceId, String commandJson, boolean isAutoTrigger, boolean turnOn) {
        if (deviceId == null || deviceId.isBlank()) return;
        String dev = deviceId.trim();
        String devKey = dev.toUpperCase();
        if (isAutoTrigger) {
            autoCoolingByDevice.put(devKey, turnOn);
            activeTrips.values().stream()
                    .filter(c -> dev.equalsIgnoreCase(c.deviceId) || dev.equalsIgnoreCase(c.batchCode))
                    .forEach(c -> c.autoCoolingActive = turnOn);
        }
        try {
            if (mqttClient != null && mqttClient.isConnected()) {
                byte[] cmdBytes = (commandJson != null ? commandJson : "").getBytes(StandardCharsets.UTF_8);
                MqttMessage msg = new MqttMessage(cmdBytes);
                msg.setQos(1);
                mqttClient.publish("smartchain/device/" + dev + "/cmd", msg);
            }
        } catch (MqttException e) {
            log.warn("[MQTT-DOWNLINK] Failed downlink to {}: {}", dev, e.getMessage());
        }
    }

    private void evaluateAndEnforceThresholds(SensorTelemetryDto dto, ActiveTripContext ctx) {
        if (dto == null) return;
        dto.setTemperature(sanitizeFinite(dto.getTemperature()));
        dto.setHumidity(sanitizeFinite(dto.getHumidity()));
        dto.setGasPpm(sanitizeFinite(dto.getGasPpm()));
        dto.setWeightKg(sanitizeFinite(dto.getWeightKg()));
        dto.setLatitude(sanitizeFinite(dto.getLatitude()));
        dto.setLongitude(sanitizeFinite(dto.getLongitude()));
        if (dto.getTimestamp() == null) {
            dto.setTimestamp(Instant.now());
        }

        String catCode = normalizeCategoryAlias(dto.getCategoryCode());
        dto.setCategoryCode(catCode);
        Optional<StorageProfile> profileOpt = profileRepository.findById(catCode);
        String rawDev = dto.getDeviceId() != null && !dto.getDeviceId().isBlank() ? dto.getDeviceId()
                : (ctx != null && ctx.deviceId != null ? ctx.deviceId
                        : deriveDeviceId(null, dto.getVehicleId(), dto.getBatchCode()));
        String resolvedDevKey = rawDev != null ? rawDev.trim().toUpperCase() : "";
        boolean relayOverride = (ctx != null && ctx.manualRelayOverride)
                || Boolean.TRUE.equals(manualRelayOverrideByDevice.getOrDefault(resolvedDevKey, false));
        boolean autoCoolingWasActive = (ctx != null && ctx.autoCoolingActive)
                || Boolean.TRUE.equals(autoCoolingByDevice.getOrDefault(resolvedDevKey, false));

        if (dto.getTemperature() == null) {
            dto.setAlertTriggered("SENSOR_FAULT_NAN");
            dto.setIsBreached(false);
            dto.setRelayCooling(relayOverride || autoCoolingWasActive);
        } else if (profileOpt.isPresent()) {
            StorageProfile profile = profileOpt.get();
            boolean tempHigh = dto.getTemperature() != null && profile.getMaxTemp() != null
                    && dto.getTemperature() > profile.getMaxTemp();
            boolean tempLow = dto.getTemperature() != null && profile.getMinTemp() != null
                    && dto.getTemperature() < profile.getMinTemp();
            boolean humHigh = dto.getHumidity() != null && profile.getMaxHumidity() != null
                    && dto.getHumidity() > profile.getMaxHumidity();
            boolean humLow = dto.getHumidity() != null && profile.getMinHumidity() != null
                    && dto.getHumidity() < profile.getMinHumidity();
            boolean gasHigh = dto.getGasPpm() != null && profile.getMaxGas() != null
                    && !"NONE".equalsIgnoreCase(profile.getGasType())
                    && dto.getGasPpm() > profile.getMaxGas();
            boolean doorOpen = Boolean.TRUE.equals(dto.getDoorOpen());

            if (tempHigh || tempLow || humHigh || humLow || gasHigh || doorOpen) {
                String breachType = "THRESHOLD_BREACH";
                if (tempLow && "VEG_FRUIT".equalsIgnoreCase(catCode)) {
                    breachType = "CHILLING_INJURY_RISK (Tổn thương lạnh Rau củ < " + profile.getMinTemp() + "°C)";
                } else if (tempHigh && "DEEP_FROZEN".equalsIgnoreCase(catCode)) {
                    breachType = "DEFROST_HAZARD (Nguy cơ rã đông > " + profile.getMaxTemp() + "°C)";
                } else if (tempLow && "DELI_HOT".equalsIgnoreCase(catCode)) {
                    breachType = "BACTERIAL_GROWTH_ZONE (Thực phẩm nóng < " + profile.getMinTemp() + "°C)";
                } else if (gasHigh) {
                    breachType = "SPOILAGE_GAS_BREACH (" + profile.getGasType() + " > " + profile.getMaxGas() + " ppm)";
                } else if (tempHigh) {
                    breachType = "HIGH_TEMP_BREACH (> " + profile.getMaxTemp() + "°C)";
                } else if (humHigh || humLow) {
                    breachType = "HUMIDITY_BREACH (Độ ẩm " + dto.getHumidity() + "% ngoài dải "
                            + profile.getMinHumidity() + "%–" + profile.getMaxHumidity() + "%)";
                } else if (doorOpen) {
                    breachType = "CONTAINER_DOOR_OPEN (Mở cửa thùng lạnh)";
                }
                dto.setAlertTriggered(breachType);
                dto.setIsBreached(true);

                boolean shouldAutoCool = (!"DELI_HOT".equalsIgnoreCase(catCode) && tempHigh) || gasHigh;
                dto.setRelayCooling(relayOverride || shouldAutoCool);
                if (shouldAutoCool && !autoCoolingWasActive && !relayOverride) {
                    publishRelayHardwareCommand(rawDev, "{\"action\": \"RELAY_ON\"}", true, true);
                }

                redisPolyglotService.incrementRiskScore(catCode, dto.getBatchCode(), 10.0);

                Map<String, Object> alertMsg = new LinkedHashMap<>();
                alertMsg.put("batchCode", dto.getBatchCode());
                alertMsg.put("deviceId", dto.getDeviceId());
                alertMsg.put("vehicleId", dto.getVehicleId());
                alertMsg.put("categoryCode", catCode);
                alertMsg.put("breachType", breachType);
                alertMsg.put("currentTemp", dto.getTemperature());
                alertMsg.put("currentHumidity", dto.getHumidity());
                alertMsg.put("allowedRange", profile.getMinTemp() + "°C .. " + profile.getMaxTemp() + "°C");
                alertMsg.put("allowedHumidityRange",
                        profile.getMinHumidity() + "% .. " + profile.getMaxHumidity() + "%");
                alertMsg.put("currentGasPpm", dto.getGasPpm());
                alertMsg.put("gasLimitPpm", profile.getMaxGas());
                alertMsg.put("relayAutoActivated", dto.getRelayCooling());
                alertMsg.put("timestamp", Instant.now().toString());
                messagingTemplate.convertAndSend("/topic/alerts", alertMsg);
            } else {
                dto.setAlertTriggered("NORMAL");
                dto.setIsBreached(false);
                if (autoCoolingWasActive && !relayOverride) {
                    publishRelayHardwareCommand(rawDev, "{\"action\": \"RELAY_OFF\"}", true, false);
                    dto.setRelayCooling(false);
                } else {
                    dto.setRelayCooling(relayOverride);
                }
            }
        } else {
            dto.setAlertTriggered("MISSING_PROFILE");
            dto.setIsBreached(false);
            dto.setRelayCooling(relayOverride);
        }

        try {
            redisPolyglotService.cacheLatestTelemetry(dto.getBatchCode(), objectMapper.writeValueAsString(dto));
        } catch (Exception ignored) {
        }

        cassandraTelemetryService.appendTelemetryRow(dto);
        messagingTemplate.convertAndSend("/topic/telemetry", dto);
    }

    public void sendDownlinkCommand(String deviceId, String commandJson) {
        String upper = commandJson != null ? commandJson.toUpperCase() : "";
        boolean relayOn = upper.contains("RELAY_ON") || upper.contains("COOLING_ON");
        boolean relayOff = upper.contains("RELAY_OFF") || upper.contains("COOLING_OFF");
        String normalizedJson = commandJson;
        if (relayOn && !upper.contains("RELAY_ON")) {
            normalizedJson = commandJson.replace("COOLING_ON", "RELAY_ON");
        } else if (relayOff && !upper.contains("RELAY_OFF")) {
            normalizedJson = commandJson.replace("COOLING_OFF", "RELAY_OFF");
        }
        if (deviceId != null && !deviceId.isBlank()) {
            String devKey = deviceId.trim().toUpperCase();
            if (relayOn) {
                manualRelayOverrideByDevice.put(devKey, true);
                autoCoolingByDevice.put(devKey, false);
            } else if (relayOff) {
                manualRelayOverrideByDevice.put(devKey, false);
                autoCoolingByDevice.put(devKey, false);
            }
            activeTrips.values().stream()
                    .filter(c -> deviceId.equalsIgnoreCase(c.deviceId) || deviceId.equalsIgnoreCase(c.batchCode))
                    .forEach(c -> {
                        if (relayOn) {
                            c.manualRelayOverride = true;
                            c.autoCoolingActive = false;
                        } else if (relayOff) {
                            c.manualRelayOverride = false;
                            c.autoCoolingActive = false;
                        }
                    });
        }
        publishRelayHardwareCommand(deviceId, normalizedJson, false, relayOn);
    }

    private double[] extractCoords(Object rawObj, java.util.function.Supplier<double[]> fallbackSupplier) {
        if (rawObj instanceof List<?> list && list.size() >= 2
                && list.get(0) instanceof Number lat && list.get(1) instanceof Number lng) {
            return new double[] { lat.doubleValue(), lng.doubleValue() };
        }
        return fallbackSupplier.get();
    }

    @Override
    public void deliveryComplete(IMqttDeliveryToken token) {
    }

    @PreDestroy
    public void disconnect() {
        try {
            if (mqttClient != null && mqttClient.isConnected()) {
                mqttClient.disconnect();
            }
        } catch (MqttException ignored) {
        }
    }
}
