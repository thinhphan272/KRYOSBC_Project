package com.smartchain.controller;

import com.smartchain.dto.SensorTelemetryDto;
import com.smartchain.entity.StorageProfile;
import com.smartchain.model.FoodBatchDocument;
import com.smartchain.repository.mysql.StorageProfileRepository;
import com.smartchain.service.AiShelfLifePredictionService;
import com.smartchain.service.BlockchainLedgerService;
import com.smartchain.service.CassandraTelemetryService;
import com.smartchain.service.MqttIngestionService;
import com.smartchain.service.RedisPolyglotService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/v1/profiles")
@CrossOrigin(origins = "*")
public class StorageProfileController {

    private final StorageProfileRepository profileRepository;
    private final RedisPolyglotService redisPolyglotService;
    private final BlockchainLedgerService blockchainService;
    private final CassandraTelemetryService cassandraService;
    private final AiShelfLifePredictionService aiService;
    private final MqttIngestionService mqttService;

    public StorageProfileController(StorageProfileRepository profileRepository,
                                    RedisPolyglotService redisPolyglotService,
                                    BlockchainLedgerService blockchainService,
                                    CassandraTelemetryService cassandraService,
                                    AiShelfLifePredictionService aiService,
                                    MqttIngestionService mqttService) {
        this.profileRepository = profileRepository;
        this.redisPolyglotService = redisPolyglotService;
        this.blockchainService = blockchainService;
        this.cassandraService = cassandraService;
        this.aiService = aiService;
        this.mqttService = mqttService;
    }

    @GetMapping
    public ResponseEntity<List<StorageProfile>> getAllProfiles() {
        return ResponseEntity.ok(profileRepository.findAll());
    }

    @GetMapping("/{categoryCode}")
    public ResponseEntity<StorageProfile> getProfileByCode(@PathVariable String categoryCode) {
        return profileRepository.findById(categoryCode.toUpperCase())
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    private ResponseEntity<Map<String, Object>> validationError(String error, String message) {
        return ResponseEntity.badRequest().body(Map.of(
                "status", "ERROR",
                "error", error,
                "message", message
        ));
    }

    private Double parseDoubleField(Object val) {
        if (val == null) return null;
        if (val instanceof Number n) {
            double d = n.doubleValue();
            return Double.isFinite(d) ? d : null;
        }
        String s = String.valueOf(val).trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s)) return null;
        try {
            double d = Double.parseDouble(s);
            return Double.isFinite(d) ? d : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private Integer parseIntField(Object val) {
        if (val == null) return null;
        if (val instanceof Number n) {
            return (int) Math.round(n.doubleValue());
        }
        String s = String.valueOf(val).trim();
        if (s.isEmpty() || "null".equalsIgnoreCase(s)) return null;
        try {
            return (int) Math.round(Double.parseDouble(s));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private String validateProfileConstraints(StorageProfile p) {
        if (p.getCategoryName() == null || p.getCategoryName().isBlank()) {
            return "Tên nhóm thực phẩm (categoryName) không được để trống.";
        }
        if (p.getMinTemp() == null || p.getMaxTemp() == null || !Double.isFinite(p.getMinTemp()) || !Double.isFinite(p.getMaxTemp())) {
            return "Nhiệt độ tối thiểu/tối đa (minTemp, maxTemp) bắt buộc hợp lệ.";
        }
        if (p.getMinTemp() > p.getMaxTemp()) {
            return "Nhiệt độ tối thiểu (minTemp) không được lớn hơn nhiệt độ tối đa (maxTemp).";
        }
        if (p.getMinHumidity() == null || p.getMaxHumidity() == null || !Double.isFinite(p.getMinHumidity()) || !Double.isFinite(p.getMaxHumidity())) {
            return "Độ ẩm tối thiểu/tối đa (minHumidity, maxHumidity) bắt buộc hợp lệ.";
        }
        if (p.getMinHumidity() < 0.0 || p.getMaxHumidity() > 100.0 || p.getMinHumidity() > p.getMaxHumidity()) {
            return "Dải độ ẩm (minHumidity..maxHumidity) phải nằm trong 0..100% và min <= max.";
        }
        if (p.getMaxGas() != null && (!Double.isFinite(p.getMaxGas()) || p.getMaxGas() < 0.0)) {
            return "Ngưỡng khí (maxGas) không được âm.";
        }
        if (p.getBaseShelfLifeHours() != null && p.getBaseShelfLifeHours() <= 0) {
            return "Thời hạn bảo quản chuẩn (baseShelfLifeHours) phải > 0 giờ.";
        }
        if (p.getShelfLifeDays() != null && p.getShelfLifeDays() < 0) {
            return "Số ngày bảo quản (shelfLifeDays) không được âm.";
        }
        if (p.getArrheniusActivationEnergy() != null && (!Double.isFinite(p.getArrheniusActivationEnergy()) || p.getArrheniusActivationEnergy() <= 0.0)) {
            return "Năng lượng hoạt hóa Arrhenius (Ea) phải > 0.";
        }
        return null;
    }

    @PostMapping
    public ResponseEntity<?> createProfile(@RequestBody StorageProfile newProfile) {
        if (newProfile == null || newProfile.getCategoryCode() == null || newProfile.getCategoryCode().isBlank()) {
            return validationError("INVALID_CATEGORY_CODE", "Mã danh mục (categoryCode) không được để trống.");
        }
        String code = MqttIngestionService.normalizeCategoryAlias(newProfile.getCategoryCode().trim());
        newProfile.setCategoryCode(code);
        if (profileRepository.existsById(code)) {
            return ResponseEntity.status(409).body(Map.of(
                    "status", "ERROR",
                    "error", "PROFILE_ALREADY_EXISTS",
                    "message", "Danh mục bảo quản " + code + " đã tồn tại. Vui lòng dùng PUT /api/v1/profiles/" + code + " để cập nhật."
            ));
        }
        if (newProfile.getGasType() == null || newProfile.getGasType().isBlank()) {
            newProfile.setGasType("NONE");
        } else {
            newProfile.setGasType(newProfile.getGasType().trim().toUpperCase());
        }
        if (newProfile.getMaxGas() == null) {
            newProfile.setMaxGas(0.0);
        }
        if (newProfile.getArrheniusActivationEnergy() == null) {
            newProfile.setArrheniusActivationEnergy(65.5);
        }
        Integer reqHours = newProfile.getBaseShelfLifeHours();
        Integer reqDays = newProfile.getShelfLifeDays();
        if (reqHours != null) {
            if (reqDays == null) {
                newProfile.setShelfLifeDays(Math.max(0, (int) Math.round(reqHours / 24.0)));
            }
        } else if (reqDays != null) {
            newProfile.setBaseShelfLifeHours(Math.max(1, reqDays * 24));
        } else {
            newProfile.setShelfLifeDays(7);
            newProfile.setBaseShelfLifeHours(168);
        }
        String err = validateProfileConstraints(newProfile);
        if (err != null) {
            return validationError("INVALID_STORAGE_PROFILE", err);
        }
        newProfile.setUpdatedAt(LocalDateTime.now());
        StorageProfile saved = profileRepository.save(newProfile);
        redisPolyglotService.cacheStorageProfile(saved);
        return ResponseEntity.status(201).body(saved);
    }

    @PutMapping("/{categoryCode}")
    public ResponseEntity<?> updateProfile(@PathVariable String categoryCode,
                                           @RequestBody Map<String, Object> updates) {
        String code = MqttIngestionService.normalizeCategoryAlias(categoryCode);
        Optional<StorageProfile> opt = profileRepository.findById(code);
        if (opt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        StorageProfile existing = opt.get();
        if (updates == null) {
            return ResponseEntity.ok(existing);
        }

        if (updates.containsKey("categoryName") || updates.containsKey("category_name")) {
            Object v = updates.containsKey("categoryName") ? updates.get("categoryName") : updates.get("category_name");
            existing.setCategoryName(v != null ? String.valueOf(v).trim() : null);
        }
        if (updates.containsKey("minTemp") || updates.containsKey("min_temp")) {
            Double v = parseDoubleField(updates.containsKey("minTemp") ? updates.get("minTemp") : updates.get("min_temp"));
            if (v == null) return validationError("INVALID_MIN_TEMP", "minTemp phải là số hợp lệ.");
            existing.setMinTemp(v);
        }
        if (updates.containsKey("maxTemp") || updates.containsKey("max_temp")) {
            Double v = parseDoubleField(updates.containsKey("maxTemp") ? updates.get("maxTemp") : updates.get("max_temp"));
            if (v == null) return validationError("INVALID_MAX_TEMP", "maxTemp phải là số hợp lệ.");
            existing.setMaxTemp(v);
        }
        if (updates.containsKey("minHumidity") || updates.containsKey("min_humidity")) {
            Double v = parseDoubleField(updates.containsKey("minHumidity") ? updates.get("minHumidity") : updates.get("min_humidity"));
            if (v == null) return validationError("INVALID_MIN_HUMIDITY", "minHumidity phải là số hợp lệ.");
            existing.setMinHumidity(v);
        }
        if (updates.containsKey("maxHumidity") || updates.containsKey("max_humidity")) {
            Double v = parseDoubleField(updates.containsKey("maxHumidity") ? updates.get("maxHumidity") : updates.get("max_humidity"));
            if (v == null) return validationError("INVALID_MAX_HUMIDITY", "maxHumidity phải là số hợp lệ.");
            existing.setMaxHumidity(v);
        }
        if (updates.containsKey("gasType") || updates.containsKey("gas_type") || updates.containsKey("gasSensorType")) {
            Object v = updates.containsKey("gasType") ? updates.get("gasType")
                    : (updates.containsKey("gas_type") ? updates.get("gas_type") : updates.get("gasSensorType"));
            existing.setGasType(v != null && !String.valueOf(v).isBlank() ? String.valueOf(v).trim().toUpperCase() : "NONE");
        }
        if (updates.containsKey("maxGas") || updates.containsKey("max_gas") || updates.containsKey("maxGasPpm")) {
            Object raw = updates.containsKey("maxGas") ? updates.get("maxGas")
                    : (updates.containsKey("max_gas") ? updates.get("max_gas") : updates.get("maxGasPpm"));
            Double v = parseDoubleField(raw);
            if (v == null || v < 0.0) return validationError("INVALID_MAX_GAS", "maxGas phải là số >= 0.");
            existing.setMaxGas(v);
        }

        boolean hasHours = updates.containsKey("baseShelfLifeHours") || updates.containsKey("base_shelf_life_hours");
        boolean hasDays = updates.containsKey("shelfLifeDays") || updates.containsKey("shelf_life_days") || updates.containsKey("maxAllowedMinutesOut");
        if (hasDays) {
            Object rawD = updates.containsKey("shelfLifeDays") ? updates.get("shelfLifeDays")
                    : (updates.containsKey("shelf_life_days") ? updates.get("shelf_life_days") : updates.get("maxAllowedMinutesOut"));
            Integer days = parseIntField(rawD);
            if (days == null || days < 0) return validationError("INVALID_SHELF_LIFE_DAYS", "shelfLifeDays phải >= 0.");
            existing.setShelfLifeDays(days);
            if (!hasHours && days > 0) {
                existing.setBaseShelfLifeHours(days * 24);
            }
        }
        if (hasHours) {
            Object rawH = updates.containsKey("baseShelfLifeHours") ? updates.get("baseShelfLifeHours") : updates.get("base_shelf_life_hours");
            Integer hours = parseIntField(rawH);
            if (hours == null || hours <= 0) return validationError("INVALID_BASE_HOURS", "baseShelfLifeHours phải > 0.");
            existing.setBaseShelfLifeHours(hours);
            if (!hasDays) {
                existing.setShelfLifeDays(Math.max(0, (int) Math.round(hours / 24.0)));
            }
        }
        if (updates.containsKey("arrheniusActivationEnergy") || updates.containsKey("arrhenius_activation_energy") || updates.containsKey("activationEnergy")) {
            Object rawEa = updates.containsKey("arrheniusActivationEnergy") ? updates.get("arrheniusActivationEnergy")
                    : (updates.containsKey("arrhenius_activation_energy") ? updates.get("arrhenius_activation_energy") : updates.get("activationEnergy"));
            Double ea = parseDoubleField(rawEa);
            if (ea == null || ea <= 0.0) return validationError("INVALID_EA", "arrheniusActivationEnergy (Ea) phải > 0.");
            existing.setArrheniusActivationEnergy(ea);
        }

        String err = validateProfileConstraints(existing);
        if (err != null) {
            return validationError("INVALID_STORAGE_PROFILE", err);
        }

        existing.setUpdatedAt(LocalDateTime.now());
        StorageProfile saved = profileRepository.save(existing);

        // Đồng bộ tức thời lên Redis Hash profile:{categoryCode}, FEFO ZSET, MongoDB shelf_allocation và xe lạnh đang chạy
        redisPolyglotService.cacheStorageProfile(saved);
        String catUpper = saved.getCategoryCode().toUpperCase();
        for (FoodBatchDocument b : blockchainService.findAllBatches()) {
            if (b.getCategory() != null && catUpper.equalsIgnoreCase(MqttIngestionService.normalizeCategoryAlias(b.getCategory()))) {
                String st = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
                if ("ON_SHELF".equals(st)) {
                    List<SensorTelemetryDto> hist = cassandraService.getTelemetryByBatch(b.getBatchCode());
                    Map<String, Object> aiEval = aiService.evaluateBatchFreshnessAndTti(b.getBatchCode(), saved, hist);
                    if (aiEval.get("remainingShelfLifeHours") instanceof Number rn) {
                        double remHours = rn.doubleValue();
                        redisPolyglotService.updateFefoPriorityQueue(catUpper, b.getBatchCode(), remHours);
                        b.getShelfAllocation().put("remaining_hours", remHours);
                        blockchainService.saveFoodBatch(b);
                    }
                } else if ("IN_TRANSIT".equals(st) || "READY_FOR_PICKUP".equals(st)) {
                    String vPlate = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", ""));
                    String devId = String.valueOf(b.getTransportJourney().getOrDefault("iot_device_id", ""));
                    if (!vPlate.isBlank() || !devId.isBlank()) {
                        mqttService.syncDynamicProfileToEsp32(b.getBatchCode(), catUpper, vPlate, devId, b.getProductName());
                    }
                }
            }
        }
        return ResponseEntity.ok(saved);
    }

    @DeleteMapping("/{categoryCode}")
    public ResponseEntity<Map<String, Object>> deleteProfile(@PathVariable String categoryCode) {
        String code = MqttIngestionService.normalizeCategoryAlias(categoryCode);
        if (!profileRepository.existsById(code)) {
            return ResponseEntity.notFound().build();
        }
        List<String> activeBatchesUsing = blockchainService.findAllBatches().stream()
                .filter(b -> b.getCategory() != null && code.equalsIgnoreCase(MqttIngestionService.normalizeCategoryAlias(b.getCategory())))
                .filter(b -> {
                    String st = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
                    return !"SOLD".equals(st) && !"RECALLED_BLACKLISTED".equals(st) && !"QC_REJECTED".equals(st);
                })
                .map(FoodBatchDocument::getBatchCode)
                .toList();
        if (!activeBatchesUsing.isEmpty()) {
            return ResponseEntity.status(409).body(Map.of(
                    "status", "ERROR",
                    "error", "PROFILE_IN_USE",
                    "message", "Không thể xóa danh mục " + code + " vì đang có " + activeBatchesUsing.size()
                            + " lô hàng hoạt động (" + String.join(", ", activeBatchesUsing.subList(0, Math.min(3, activeBatchesUsing.size()))) + ").",
                    "activeBatchCount", activeBatchesUsing.size()
            ));
        }
        profileRepository.deleteById(code);
        redisPolyglotService.evictStorageProfile(code);
        redisPolyglotService.removeAllBatchesForCategoryFromFefo(code);
        return ResponseEntity.ok(Map.of(
                "status", "SUCCESS",
                "deletedCategoryCode", code,
                "message", "Đã xóa cấu hình bảo quản " + code
        ));
    }
}
