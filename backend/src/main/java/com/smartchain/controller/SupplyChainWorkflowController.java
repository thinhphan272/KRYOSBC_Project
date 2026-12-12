package com.smartchain.controller;

import com.smartchain.dto.SensorTelemetryDto;
import com.smartchain.entity.OrderItem;
import com.smartchain.entity.StorageProfile;
import com.smartchain.model.BlockchainBlock;
import com.smartchain.model.FoodBatchDocument;
import com.smartchain.repository.mysql.OrderItemRepository;
import com.smartchain.repository.mysql.RoleRepository;
import com.smartchain.repository.mysql.StorageProfileRepository;
import com.smartchain.repository.mysql.UserRepository;
import com.smartchain.service.*;
import javax.sql.DataSource;
import java.sql.Connection;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Bộ điều khiển trung tâm phục vụ 100% quy trình 6 Giai đoạn của Hệ thống Truy
 * xuất Nguồn gốc Siêu thị
 * và Bảng điều khiển 5 Cơ sở dữ liệu NoSQL Polyglot.
 */
@RestController
@RequestMapping("/api/v1")
@CrossOrigin(origins = "*")
public class SupplyChainWorkflowController {

    private final StorageProfileRepository profileRepository;
    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final OrderItemRepository orderItemRepository;
    private final DataSource dataSource;
    private final BlockchainLedgerService blockchainService;
    private final CassandraTelemetryService cassandraService;
    private final RedisPolyglotService redisService;
    private final Neo4jSupplyChainService neo4jService;
    private final AiShelfLifePredictionService aiService;
    private final MqttIngestionService mqttService;
    private final SimpMessagingTemplate messagingTemplate;
    private final ObjectMapper objectMapper;

    @Value("${MYSQL_HOST:localhost}")
    private String mysqlHost;

    @Value("${MYSQL_PORT:3306}")
    private String mysqlPort;

    @Value("${MYSQL_DATABASE:supermarket_db}")
    private String mysqlDatabase;

    @Value("${spring.data.redis.host:${REDIS_HOST:localhost}}")
    private String redisHost;

    @Value("${spring.data.redis.port:${REDIS_PORT:6379}}")
    private String redisPort;

    @Value("${MONGO_HOST:localhost}")
    private String mongoHost;

    @Value("${MONGO_PORT:27017}")
    private String mongoPort;

    @Value("${MONGO_DATABASE:supermarket_mongo}")
    private String mongoDatabase;

    @Value("${spring.cassandra.contact-points:${CASSANDRA_CONTACT_POINTS:${CASSANDRA_HOST:localhost}}}")
    private String cassandraHost;

    @Value("${spring.cassandra.port:${CASSANDRA_PORT:9042}}")
    private String cassandraPort;

    @Value("${NEO4J_HOST:localhost}")
    private String neo4jHost;

    @Value("${NEO4J_BOLT_PORT:7687}")
    private String neo4jPort;

    public SupplyChainWorkflowController(StorageProfileRepository profileRepository,
            UserRepository userRepository,
            RoleRepository roleRepository,
            OrderItemRepository orderItemRepository,
            DataSource dataSource,
            BlockchainLedgerService blockchainService,
            CassandraTelemetryService cassandraService,
            RedisPolyglotService redisService,
            Neo4jSupplyChainService neo4jService,
            AiShelfLifePredictionService aiService,
            MqttIngestionService mqttService,
            SimpMessagingTemplate messagingTemplate,
            ObjectMapper objectMapper) {
        this.profileRepository = profileRepository;
        this.userRepository = userRepository;
        this.roleRepository = roleRepository;
        this.orderItemRepository = orderItemRepository;
        this.dataSource = dataSource;
        this.blockchainService = blockchainService;
        this.cassandraService = cassandraService;
        this.redisService = redisService;
        this.neo4jService = neo4jService;
        this.aiService = aiService;
        this.mqttService = mqttService;
        this.messagingTemplate = messagingTemplate;
        this.objectMapper = objectMapper;
    }

    private String safeTrim(Map<?, ?> map, String key, String fallback) {
        if (map == null || key == null) return fallback;
        Object val = map.get(key);
        if (val == null) return fallback;
        String s = String.valueOf(val).trim();
        return (s.isEmpty() || "null".equalsIgnoreCase(s)) ? fallback : s;
    }

    private String safeTrim(Map<?, ?> map, String key) {
        return safeTrim(map, key, "");
    }

    private String safeTrimFirst(Map<?, ?> map, String fallback, String... keys) {
        if (map == null || keys == null) return fallback;
        for (String k : keys) {
            String v = safeTrim(map, k, "");
            if (!v.isEmpty()) return v;
        }
        return fallback;
    }

    private boolean isAuthenticated(Authentication auth) {
        return auth != null && auth.isAuthenticated() && !"anonymousUser".equalsIgnoreCase(auth.getName());
    }

    private boolean hasRole(Authentication auth, String role) {
        if (!isAuthenticated(auth) || auth.getAuthorities() == null) return false;
        String prefixed = "ROLE_" + role;
        return auth.getAuthorities().stream()
                .anyMatch(a -> role.equalsIgnoreCase(a.getAuthority()) || prefixed.equalsIgnoreCase(a.getAuthority()));
    }

    private boolean isAdmin(Authentication auth) {
        return hasRole(auth, "ADMIN");
    }

    private String resolveCallerRole(Authentication auth, String defaultRole) {
        if (isAdmin(auth)) return "ADMIN";
        for (String r : List.of("PRODUCER", "LOGISTICS_DRIVER", "QC_INSPECTOR", "SHELF_OPERATOR", "CASHIER", "CONSUMER")) {
            if (hasRole(auth, r)) return r;
        }
        return defaultRole;
    }

    private boolean isProducerOwner(Authentication auth, FoodBatchDocument batch) {
        if (batch == null) return false;
        if (isAdmin(auth)) return true;
        if (!hasRole(auth, "PRODUCER")) return false;
        String uname = auth.getName() != null ? auth.getName().trim().toLowerCase() : "";
        String createdBy = batch.getCreatedBy() != null ? batch.getCreatedBy().trim().toLowerCase() : "";
        if (!createdBy.isEmpty()) return createdBy.equals(uname);
        com.smartchain.entity.User u = userRepository.findByUsernameIgnoreCase(uname).orElse(null);
        String entityLower = (u != null && u.getAssignedEntity() != null) ? u.getAssignedEntity().trim().toLowerCase() : "";
        String fName = batch.getFarmName() != null ? batch.getFarmName().trim().toLowerCase() : "";
        return !entityLower.isEmpty() && !fName.isEmpty() && (fName.contains(entityLower) || entityLower.contains(fName));
    }

    private boolean isDriverAssigned(Authentication auth, FoodBatchDocument batch) {
        if (batch == null) return false;
        if (isAdmin(auth)) return true;
        if (!hasRole(auth, "LOGISTICS_DRIVER")) return false;
        String uname = auth.getName() != null ? auth.getName().trim().toLowerCase() : "";
        Map<String, Object> tj = batch.getTransportJourney();
        if (tj == null) return false;
        String tjUser = safeTrim(tj, "driver_username", "").toLowerCase();
        if (!tjUser.isEmpty()) return tjUser.equals(uname);
        com.smartchain.entity.User drv = userRepository.findByUsernameIgnoreCase(uname).orElse(null);
        String drvPlate = (drv != null && drv.getAssignedEntity() != null)
                ? drv.getAssignedEntity().replaceAll("^Xe[^0-9A-Z]*", "").trim().toUpperCase() : "";
        String drvFull = (drv != null && drv.getFullName() != null) ? drv.getFullName().trim().toLowerCase() : "";
        String tjPlate = safeTrim(tj, "vehicle_plate", "").toUpperCase();
        String tjDriver = safeTrim(tj, "driver_name", "").toLowerCase();
        return (!drvPlate.isEmpty() && !tjPlate.isEmpty() && tjPlate.contains(drvPlate))
                || (!drvFull.isEmpty() && !tjDriver.isEmpty() && tjDriver.equals(drvFull));
    }

    @GetMapping("/system/health")
    public ResponseEntity<Map<String, Object>> systemHealth() {
        boolean mysqlLive = false;
        try (Connection conn = dataSource.getConnection()) {
            mysqlLive = conn != null && !conn.isClosed();
        } catch (Exception ignored) {
        }
        return ResponseEntity.ok(Map.of(
                "status", "UP",
                "mysqlLive", mysqlLive,
                "mongoLive", blockchainService.isLiveConnected(),
                "redisLive", redisService.isLiveConnected(),
                "cassandraLive", cassandraService.isLiveConnected(),
                "neo4jLive", neo4jService.isLiveConnected(),
                "timestamp", Instant.now().toString()
        ));
    }

    // Phase 1: Batch Genesis, Dual QR Serialization & Merkle Ledger
    @GetMapping("/batches")
    public ResponseEntity<List<FoodBatchDocument>> getAllBatches() {
        List<FoodBatchDocument> all = blockchainService.findAllBatches();
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || "anonymousUser".equalsIgnoreCase(auth.getName())) {
            return ResponseEntity.ok(all.stream()
                    .filter(b -> "ON_SHELF".equalsIgnoreCase(b.getStatus()))
                    .toList());
        }
        boolean isAdmin = auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        if (isAdmin) {
            return ResponseEntity.ok(all);
        }
        String uname = auth.getName() != null ? auth.getName().trim().toLowerCase() : "";
        boolean isProducer = auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_PRODUCER".equals(a.getAuthority()) || "PRODUCER".equals(a.getAuthority()));
        boolean isDriver = auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_LOGISTICS_DRIVER".equals(a.getAuthority()) || "LOGISTICS_DRIVER".equals(a.getAuthority()));
        boolean isConsumer = auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_CONSUMER".equals(a.getAuthority()) || "CONSUMER".equals(a.getAuthority()));

        if (isProducer) {
            com.smartchain.entity.User user = userRepository.findByUsername(uname).orElse(null);
            String entityLower = user != null && user.getAssignedEntity() != null
                    ? user.getAssignedEntity().trim().toLowerCase() : "";
            return ResponseEntity.ok(all.stream().filter(b -> {
                String cBy = b.getCreatedBy() != null ? b.getCreatedBy().trim().toLowerCase() : "";
                if (!cBy.isEmpty()) return cBy.equals(uname);
                String fName = b.getFarmName() != null ? b.getFarmName().trim().toLowerCase() : "";
                return !entityLower.isEmpty() && (fName.contains(entityLower) || entityLower.contains(fName));
            }).toList());
        }
        if (isDriver) {
            com.smartchain.entity.User user = userRepository.findByUsername(uname).orElse(null);
            String driverFull = user != null && user.getFullName() != null ? user.getFullName().trim().toLowerCase() : "";
            String driverPlate = user != null && user.getAssignedEntity() != null
                    ? user.getAssignedEntity().replaceAll("^Xe[^0-9A-Z]*", "").trim().toUpperCase() : "";
            return ResponseEntity.ok(all.stream().filter(b -> {
                Map<String, Object> tj = b.getTransportJourney();
                if (tj == null) return false;
                String tjUser = String.valueOf(tj.getOrDefault("driver_username", "")).trim().toLowerCase();
                if (!tjUser.isEmpty()) return tjUser.equals(uname);
                String tjPlate = String.valueOf(tj.getOrDefault("vehicle_plate", "")).trim().toUpperCase();
                String tjDriver = String.valueOf(tj.getOrDefault("driver_name", "")).trim().toLowerCase();
                return (!driverPlate.isEmpty() && !tjPlate.isEmpty() && tjPlate.contains(driverPlate))
                        || (!driverFull.isEmpty() && !tjDriver.isEmpty() && tjDriver.equals(driverFull));
            }).toList());
        }
        if (isConsumer) {
            return ResponseEntity.ok(all.stream()
                    .filter(b -> "ON_SHELF".equalsIgnoreCase(b.getStatus()))
                    .toList());
        }
        return ResponseEntity.ok(all);
    }

    @GetMapping("/batches/{batchCode}")
    public ResponseEntity<?> getBatchDetail(@PathVariable String batchCode) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean unauthenticated = auth == null || !auth.isAuthenticated()
                || "anonymousUser".equalsIgnoreCase(auth.getName());
        boolean hasEnterpriseRole = !unauthenticated && auth.getAuthorities().stream().anyMatch(a -> {
            String au = a.getAuthority();
            return "ROLE_ADMIN".equals(au) || "ADMIN".equals(au)
                    || "ROLE_PRODUCER".equals(au) || "PRODUCER".equals(au)
                    || "ROLE_LOGISTICS_DRIVER".equals(au) || "LOGISTICS_DRIVER".equals(au)
                    || "ROLE_QC_INSPECTOR".equals(au) || "QC_INSPECTOR".equals(au)
                    || "ROLE_SHELF_OPERATOR".equals(au) || "SHELF_OPERATOR".equals(au)
                    || "ROLE_CASHIER".equals(au) || "CASHIER".equals(au);
        });
        if (!hasEnterpriseRole) {
            String st = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
            if (!"ON_SHELF".equals(st) && !"SOLD".equals(st)) {
                return ResponseEntity.status(403).body(Map.of(
                        "error", "ACCESS_DENIED",
                        "message", "Người tiêu dùng chỉ được xem thông tin lô hàng đã lên kệ (ON_SHELF / SOLD)."));
            }
        } else if (!isAdmin(auth)) {
            if (hasRole(auth, "PRODUCER") && !hasRole(auth, "QC_INSPECTOR")
                    && !hasRole(auth, "SHELF_OPERATOR") && !hasRole(auth, "CASHIER")
                    && !isProducerOwner(auth, batch)) {
                return ResponseEntity.status(403).body(Map.of(
                        "error", "ACCESS_DENIED",
                        "message", "Bạn không có quyền truy cập lô hàng thuộc nông trại khác!"));
            }
            if (hasRole(auth, "LOGISTICS_DRIVER") && !hasRole(auth, "QC_INSPECTOR")
                    && !hasRole(auth, "SHELF_OPERATOR") && !hasRole(auth, "CASHIER")
                    && !isDriverAssigned(auth, batch)) {
                return ResponseEntity.status(403).body(Map.of(
                        "error", "ACCESS_DENIED",
                        "message", "Bạn không có quyền xem lô hàng không thuộc chuyến xe của mình!"));
            }
        }
        return ResponseEntity.ok(batch);
    }

    @SuppressWarnings("unchecked")
    @PostMapping("/batches")
    public ResponseEntity<?> createPolymorphicBatch(@RequestBody Map<String, Object> body) {
        String batchCode = safeTrimFirst(body, "LOT-NEW-" + (System.currentTimeMillis() % 10000), "batch_code", "batchCode");

        if (blockchainService.findBatchByCode(batchCode).isPresent()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "DUPLICATE_BATCH_CODE",
                    "message",
                    "Mã lô hàng '" + batchCode + "' đã tồn tại trên Sổ cái Blockchain! Vui lòng nhập mã lô khác."));
        }
        String productName = safeTrimFirst(body, "Thực phẩm Tươi sống", "product_name", "productName");
        String rawCategory = safeTrimFirst(body, "VEG_FRUIT", "category", "categoryCode").toUpperCase();
        String category = MqttIngestionService.normalizeCategoryAlias(rawCategory);
        String farmName = safeTrimFirst(body, "Nông trại Liên kết VietGAP", "farm_name", "farmName", "farmOrigin");

        for (String numKey : List.of("total_weight_kg", "totalWeightKg", "weightKg", "weight_kg",
                "package_count", "packageCount", "weight_per_package_kg", "weightPerPackageKg",
                "units_per_package", "unitsPerPackage", "unit_count", "unitCount", "unit_weight_kg", "unitWeightKg")) {
            if (body != null && body.get(numKey) instanceof Number numVal && numVal.doubleValue() <= 0) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_QUANTITY",
                        "message", "Trường " + numKey + " phải lớn hơn 0!"));
            }
        }
        if (body != null && ((body.get("unit_price") instanceof Number np1 && np1.doubleValue() < 0)
                || (body.get("unitPrice") instanceof Number np2 && np2.doubleValue() < 0))) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_PRICE",
                    "message", "Đơn giá sản phẩm không được âm!"));
        }

        double explicitTotalWeight = body.get("total_weight_kg") instanceof Number tw1 ? tw1.doubleValue()
                : (body.get("totalWeightKg") instanceof Number tw2 ? tw2.doubleValue()
                        : (body.get("weightKg") instanceof Number w1 ? w1.doubleValue()
                                : (body.get("weight_kg") instanceof Number w2 ? w2.doubleValue() : 0.0)));

        boolean hasExplicitPackageCount = body.get("package_count") instanceof Number
                || body.get("packageCount") instanceof Number;
        boolean hasExplicitWeightPerPkg = body.get("weight_per_package_kg") instanceof Number
                || body.get("weightPerPackageKg") instanceof Number;

        double weightPerPackage = body.get("weight_per_package_kg") instanceof Number wp1 ? wp1.doubleValue()
                : (body.get("weightPerPackageKg") instanceof Number wp2 ? wp2.doubleValue() : 10.0);
        int packageCount;
        double totalWeight;

        if (hasExplicitPackageCount) {
            packageCount = body.get("package_count") instanceof Number p1 ? p1.intValue()
                    : ((Number) body.get("packageCount")).intValue();
            packageCount = Math.max(1, packageCount);
            if (explicitTotalWeight > 0) {
                totalWeight = explicitTotalWeight;
                if (!hasExplicitWeightPerPkg) {
                    weightPerPackage = Math.round((totalWeight / packageCount) * 100.0) / 100.0;
                }
            } else {
                totalWeight = Math.max(1.0, packageCount * weightPerPackage);
            }
        } else if (explicitTotalWeight > 0) {
            totalWeight = explicitTotalWeight;
            if (!hasExplicitWeightPerPkg) {
                weightPerPackage = totalWeight >= 10.0 ? 10.0 : totalWeight;
            }
            packageCount = Math.max(1, (int) Math.round(totalWeight / Math.max(0.1, weightPerPackage)));
            weightPerPackage = Math.round((totalWeight / packageCount) * 100.0) / 100.0;
        } else {
            packageCount = 10;
            weightPerPackage = 10.0;
            totalWeight = 100.0;
        }

        String packageUnit = String.valueOf(
                body.getOrDefault("package_unit", body.getOrDefault("packageUnit", "Thùng carton tiêu chuẩn")));
        int unitsPerPackage = body.get("units_per_package") instanceof Number up1 ? up1.intValue()
                : (body.get("unitsPerPackage") instanceof Number up2 ? up2.intValue()
                        : Math.max(1, (int) Math.round(weightPerPackage / 0.5)));

        int unitCount = body.get("unit_count") instanceof Number n1 ? n1.intValue()
                : (body.get("unitCount") instanceof Number n2 ? n2.intValue()
                        : Math.max(1, packageCount * unitsPerPackage));
        double weightKg = totalWeight > 0 ? Math.max(0.1, Math.round((totalWeight / unitCount) * 100.0) / 100.0)
                : (body.get("unit_weight_kg") instanceof Number u1 ? u1.doubleValue()
                        : (body.get("unitWeightKg") instanceof Number u2 ? u2.doubleValue() : 0.5));
        double price = body.get("unit_price") instanceof Number p1 && p1.doubleValue() > 0 ? p1.doubleValue()
                : (body.get("unitPrice") instanceof Number p2 && p2.doubleValue() > 0 ? p2.doubleValue() : 0.0);
        String vehiclePlate = safeTrimFirst(body, "", "transportVehiclePlate", "vehicle_plate", "vehiclePlate").toUpperCase();
        String destinationStore = safeTrimFirst(body, "Kho Tiếp Nhận Siêu Thị", "destinationStore", "destination_store");
        double explicitDistanceKm = body.get("distanceKm") instanceof Number d1 ? d1.doubleValue()
                : (body.get("distance_km") instanceof Number d2 ? d2.doubleValue() : 0.0);

        FoodBatchDocument doc = new FoodBatchDocument();
        doc.setBatchCode(batchCode);
        doc.setBatchQrCode("QR-BATCH-" + batchCode);
        doc.setProductName(productName);
        doc.setCategory(category);
        doc.setFarmName(farmName);
        Authentication createAuth = SecurityContextHolder.getContext().getAuthentication();
        String creatorUsername;
        if (isAuthenticated(createAuth) && !isAdmin(createAuth)) {
            creatorUsername = createAuth.getName();
        } else {
            creatorUsername = safeTrimFirst(body, "", "createdBy", "created_by");
            if (creatorUsername.isEmpty() && isAuthenticated(createAuth)) {
                creatorUsername = createAuth.getName();
            }
        }
        doc.setCreatedBy(creatorUsername);
        doc.setHarvestDate(Instant.now());
        doc.setStatus(vehiclePlate.isEmpty() ? "CREATED" : "READY_FOR_PICKUP");
        doc.setPackageCount(packageCount);
        doc.setWeightPerPackageKg(weightPerPackage);
        doc.setPackageUnit(packageUnit);
        doc.setUnitsPerPackage(unitsPerPackage);
        doc.setTotalWeightKg(totalWeight);
        doc.setUnitCount(unitCount);
        doc.setUnitWeightKg(weightKg);
        doc.setUnitPrice(price);

        doc.getTransportJourney().put("vehicle_plate", vehiclePlate);
        doc.getTransportJourney().put("destination_store",
                destinationStore.isEmpty() ? "Kho Tiếp Nhận Siêu Thị" : destinationStore);
        if (body.get("originCoords") instanceof List<?> oc && oc.size() >= 2) {
            doc.getTransportJourney().put("origin_coords", oc);
        } else if (body.get("origin_coords") instanceof List<?> oc2 && oc2.size() >= 2) {
            doc.getTransportJourney().put("origin_coords", oc2);
        }
        if (body.get("destCoords") instanceof List<?> dc && dc.size() >= 2) {
            doc.getTransportJourney().put("dest_coords", dc);
        } else if (body.get("dest_coords") instanceof List<?> dc2 && dc2.size() >= 2) {
            doc.getTransportJourney().put("dest_coords", dc2);
        }
        int initialDistanceKm = explicitDistanceKm > 0
                ? (int) Math.max(1, Math.round(explicitDistanceKm))
                : resolveBatchDistanceKm(doc);
        doc.getTransportJourney().put("distance_km", initialDistanceKm);
        doc.getTransportJourney().put("route", resolveBatchRoute(doc));
        if (!vehiclePlate.isEmpty()) {
            com.smartchain.entity.User matchedUser = userRepository.findAll().stream()
                    .filter(u -> Boolean.TRUE.equals(u.getIsActive())
                            && u.getRole() != null && "LOGISTICS_DRIVER".equalsIgnoreCase(u.getRole().getRoleName())
                            && u.getAssignedEntity() != null
                            && u.getAssignedEntity().toUpperCase().contains(vehiclePlate.toUpperCase()))
                    .findFirst()
                    .orElse(null);
            doc.getTransportJourney().put("driver_name", matchedUser != null ? matchedUser.getFullName() : "");
            doc.getTransportJourney().put("driver_username", matchedUser != null ? matchedUser.getUsername() : "");
        } else {
            doc.getTransportJourney().put("driver_name", "");
            doc.getTransportJourney().put("driver_username", "");
        }

        if (body.get("standards") instanceof List<?> stds) {
            doc.setStandards(stds.stream().map(String::valueOf).collect(Collectors.toList()));
        } else {
            doc.setStandards(List.of("VietGAP", "HACCP"));
        }

        if (body.get("certifications") instanceof List<?> certs) {
            doc.setCertifications((List<Map<String, Object>>) certs);
        }
        if (body.get("cultivation_details") instanceof Map<?, ?> cult) {
            doc.setCultivationDetails((Map<String, Object>) cult);
        }
        Map<String, Object> rawDyn = null;
        if (body.get("dynamic_attributes") instanceof Map<?, ?> dyn) {
            rawDyn = (Map<String, Object>) dyn;
        } else if (body.get("dynamicAttributes") instanceof Map<?, ?> dyn2) {
            rawDyn = (Map<String, Object>) dyn2;
        } else if (body.get("polymorphicMetadata") instanceof Map<?, ?> poly) {
            rawDyn = (Map<String, Object>) poly;
        }
        if (rawDyn != null) {
            doc.setDynamicAttributes(sanitizePolymorphicAttributes(category, rawDyn));
        }

        List<FoodBatchDocument.ItemQrSerial> items = blockchainService.appendItemQrSerialsOnBatch(doc, 5, weightKg, price);
        blockchainService.saveFoodBatch(doc);

        // Đúc Khối Genesis #0 trên Sổ cái Blockchain
        BlockchainBlock genesisBlock = blockchainService.mintBlock(
                batchCode,
                "GENESIS_BATCH_CREATED",
                farmName,
                "PRODUCER",
                Map.of(
                        "batchQrCode", doc.getBatchQrCode(),
                        "productName", productName,
                        "category", category,
                        "unitCount", unitCount,
                        "packageCount", packageCount,
                        "totalWeightKg", totalWeight,
                        "unitPrice", price,
                        "dynamicAttributes", doc.getDynamicAttributes(),
                        "cultivationDetails", doc.getCultivationDetails()),
                List.of("GENESIS|" + batchCode + "|" + Instant.now()));

        // Ghi nhận nút Nông trại & Lô hàng vào Đồ thị Neo4j
        neo4jService.upsertBatchToGraph(
                batchCode, productName, category, farmName, vehiclePlate,
                Collections.emptyList(),
                Collections.emptyList(),
                items.stream().map(FoodBatchDocument.ItemQrSerial::getSerialCode).collect(Collectors.toList()));

        // Phát sự kiện đồng bộ toàn hệ thống qua WebSocket để Admin, Tài xế, Quản lý lô
        // thấy ngay lập tức
        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", doc.getStatus());
        wsPayload.put("event", "BATCH_CREATED");
        wsPayload.put("productName", productName);
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", doc.getStatus());
        response.put("batchCode", batchCode);
        response.put("batch_code", batchCode);
        response.put("txHash", genesisBlock.getCurrentHash());
        response.put("batch", doc);
        response.put("genesisBlock", genesisBlock);
        response.put("generatedItemQrs", items);
        return ResponseEntity.status(201).body(response);
    }

    @SuppressWarnings("unchecked")
    @PutMapping("/batches/{batchCode}")
    public ResponseEntity<?> updateFoodBatch(@PathVariable String batchCode, @RequestBody Map<String, Object> body) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument doc = batchOpt.get();

        String currentSt = doc.getStatus() != null ? doc.getStatus().trim().toUpperCase() : "CREATED";
        if (!"CREATED".equals(currentSt) && !"ASSIGNED_PENDING".equals(currentSt)
                && !"READY_FOR_PICKUP".equals(currentSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "BATCH_LIFECYCLE_LOCKED",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + currentSt
                            + "], đã khóa chỉnh sửa thông tin gốc sau khi xuất bến để bảo toàn sổ cái Blockchain!"));
        }

        Authentication callerAuth = SecurityContextHolder.getContext().getAuthentication();
        boolean callerIsAdmin = callerAuth != null && callerAuth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        boolean callerIsProducer = callerAuth != null && callerAuth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_PRODUCER".equals(a.getAuthority()) || "PRODUCER".equals(a.getAuthority()));
        if (callerIsProducer && !callerIsAdmin) {
            String uname = callerAuth.getName() != null ? callerAuth.getName().trim().toLowerCase() : "";
            String owner = doc.getCreatedBy() != null ? doc.getCreatedBy().trim().toLowerCase() : "";
            if (!owner.isEmpty() && !owner.equals(uname)) {
                return ResponseEntity.status(403).body(Map.of(
                        "error", "ACCESS_DENIED",
                        "message", "Bạn không có quyền chỉnh sửa lô hàng thuộc nông trại khác!"));
            }
        }

        boolean categoryChanged = false;
        if (body.containsKey("productName") || body.containsKey("product_name")) {
            String pName = safeTrimFirst(body, "", "productName", "product_name");
            if (!pName.isEmpty())
                doc.setProductName(pName);
        }
        if (body.containsKey("category") || body.containsKey("categoryCode")) {
            String cat = safeTrimFirst(body, "", "category", "categoryCode").toUpperCase();
            if (!cat.isEmpty()) {
                String normCat = MqttIngestionService.normalizeCategoryAlias(cat);
                if (!normCat.equalsIgnoreCase(doc.getCategory())) {
                    categoryChanged = true;
                }
                doc.setCategory(normCat);
            }
        }
        boolean farmChanged = false;
        boolean destChanged = false;
        double prevTotalWeight = doc.getTotalWeightKg() != null ? doc.getTotalWeightKg() : 0.0;
        double prevWeightPerPkg = doc.getWeightPerPackageKg() != null ? doc.getWeightPerPackageKg() : 0.0;
        int prevPkgCount = doc.getPackageCount() != null ? doc.getPackageCount() : 0;

        if (body.containsKey("farmName") || body.containsKey("farmOrigin") || body.containsKey("farm_name")) {
            String fName = safeTrimFirst(body, "", "farmName", "farmOrigin", "farm_name");
            if (!fName.isEmpty() && !fName.equals(doc.getFarmName())) {
                doc.setFarmName(fName);
                farmChanged = true;
            }
        }
        if (body.containsKey("destinationStore") || body.containsKey("destination_store")) {
            String dest = safeTrimFirst(body, "", "destinationStore", "destination_store");
            if (!dest.isEmpty()) {
                Object oldDest = doc.getTransportJourney().get("destination_store");
                if (!dest.equals(oldDest != null ? String.valueOf(oldDest) : "")) {
                    doc.getTransportJourney().put("destination_store", dest);
                    destChanged = true;
                }
            }
        }
        for (String numKey : List.of("packageCount", "package_count", "weightPerPackageKg", "weight_per_package_kg",
                "unitsPerPackage", "units_per_package", "totalWeightKg", "total_weight_kg", "weightKg",
                "unitCount", "unit_count")) {
            if (body.get(numKey) instanceof Number nv && nv.doubleValue() <= 0) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_QUANTITY",
                        "message", "Trường " + numKey + " phải > 0!"));
            }
        }
        if ((body.get("unitPrice") instanceof Number upChk && upChk.doubleValue() < 0)
                || (body.get("unit_price") instanceof Number upChk2 && upChk2.doubleValue() < 0)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_PRICE",
                    "message", "Đơn giá sản phẩm không được âm!"));
        }
        boolean packagingUpdated = false;
        boolean unitCountUpdated = false;
        if (body.get("packageCount") instanceof Number pc && pc.intValue() > 0) {
            doc.setPackageCount(pc.intValue());
            packagingUpdated = true;
        } else if (body.get("package_count") instanceof Number pc2 && pc2.intValue() > 0) {
            doc.setPackageCount(pc2.intValue());
            packagingUpdated = true;
        }

        if (body.get("weightPerPackageKg") instanceof Number wp && wp.doubleValue() > 0) {
            doc.setWeightPerPackageKg(wp.doubleValue());
            packagingUpdated = true;
        } else if (body.get("weight_per_package_kg") instanceof Number wp2 && wp2.doubleValue() > 0) {
            doc.setWeightPerPackageKg(wp2.doubleValue());
            packagingUpdated = true;
        }

        if (body.get("unitsPerPackage") instanceof Number upp && upp.intValue() > 0) {
            doc.setUnitsPerPackage(upp.intValue());
            packagingUpdated = true;
        } else if (body.get("units_per_package") instanceof Number upp2 && upp2.intValue() > 0) {
            doc.setUnitsPerPackage(upp2.intValue());
            packagingUpdated = true;
        }

        String pUnit = safeTrimFirst(body, "", "packageUnit", "package_unit");
        if (!pUnit.isEmpty()) {
            doc.setPackageUnit(pUnit);
        }

        if (body.get("totalWeightKg") instanceof Number tw && tw.doubleValue() > 0) {
            doc.setTotalWeightKg(tw.doubleValue());
            packagingUpdated = true;
        } else if (body.get("total_weight_kg") instanceof Number tw2 && tw2.doubleValue() > 0) {
            doc.setTotalWeightKg(tw2.doubleValue());
            packagingUpdated = true;
        } else if (body.get("weightKg") instanceof Number wKg && wKg.doubleValue() > 0) {
            doc.setTotalWeightKg(wKg.doubleValue());
            packagingUpdated = true;
        } else if (packagingUpdated && doc.getPackageCount() != null && doc.getWeightPerPackageKg() != null) {
            doc.setTotalWeightKg(doc.getPackageCount() * doc.getWeightPerPackageKg());
        }

        if (body.get("unitCount") instanceof Number uc && uc.intValue() > 0) {
            doc.setUnitCount(uc.intValue());
            unitCountUpdated = true;
        } else if (body.get("unit_count") instanceof Number uc2 && uc2.intValue() > 0) {
            doc.setUnitCount(uc2.intValue());
            unitCountUpdated = true;
        } else if (packagingUpdated && doc.getPackageCount() != null && doc.getPackageCount() > 0) {
            int upp = doc.getUnitsPerPackage() != null && doc.getUnitsPerPackage() > 0 ? doc.getUnitsPerPackage() : 20;
            doc.setUnitCount(doc.getPackageCount() * upp);
            unitCountUpdated = true;
        }

        if (packagingUpdated && doc.getPackageCount() != null && doc.getPackageCount() > 0) {
            double curTotal = doc.getTotalWeightKg() != null ? doc.getTotalWeightKg() : 0.0;
            double curWpp = doc.getWeightPerPackageKg() != null ? doc.getWeightPerPackageKg() : 0.0;
            boolean totalWeightModified = Math.abs(curTotal - prevTotalWeight) > 0.01;
            boolean pkgDimsModified = doc.getPackageCount() != prevPkgCount || Math.abs(curWpp - prevWeightPerPkg) > 0.01;
            if (curTotal > 0 && Math.abs(doc.getPackageCount() * curWpp - curTotal) > 0.05) {
                if (totalWeightModified && !pkgDimsModified) {
                    doc.setWeightPerPackageKg(Math.round((curTotal / doc.getPackageCount()) * 100.0) / 100.0);
                } else if (curWpp > 0) {
                    doc.setTotalWeightKg(Math.round((doc.getPackageCount() * curWpp) * 100.0) / 100.0);
                }
            }
        }
        if ((packagingUpdated || unitCountUpdated) && doc.getTotalWeightKg() != null && doc.getTotalWeightKg() > 0
                && doc.getUnitCount() != null && doc.getUnitCount() > 0) {
            doc.setUnitWeightKg(
                    Math.max(0.05, Math.round((doc.getTotalWeightKg() / doc.getUnitCount()) * 100.0) / 100.0));
        }

        if (body.get("unitPrice") instanceof Number up && up.doubleValue() > 0) {
            doc.setUnitPrice(up.doubleValue());
        } else if (body.get("unit_price") instanceof Number up2 && up2.doubleValue() > 0) {
            doc.setUnitPrice(up2.doubleValue());
        }

        // Đồng bộ giá bán lẻ và khối lượng gói lẻ xuống các tem QR CHƯA BÁN của lô hàng
        // Tuyệt đối không sửa giá tem đã bán (SOLD_SEAL_VOID) hoặc hóa đơn lịch sử trong MySQL order_items
        if (doc.getItemQrSerials() != null) {
            for (FoodBatchDocument.ItemQrSerial item : doc.getItemQrSerials()) {
                String itSt = item.getStatus() != null ? item.getStatus().toUpperCase() : "";
                boolean isSoldOrVoid = itSt.contains("SOLD") || itSt.contains("VOID");
                if (!isSoldOrVoid && !itSt.contains("RECALL")) {
                    if (doc.getUnitPrice() != null && doc.getUnitPrice() > 0) {
                        item.setPrice(doc.getUnitPrice());
                    }
                    if (doc.getUnitWeightKg() != null && doc.getUnitWeightKg() > 0) {
                        item.setWeightKg(doc.getUnitWeightKg());
                    }
                }
            }
        }
        if (body.containsKey("vehiclePlate") || body.containsKey("transportVehiclePlate")) {
            String plate = safeTrimFirst(body, "", "vehiclePlate", "transportVehiclePlate").toUpperCase();
            doc.getTransportJourney().put("vehicle_plate", plate);
            if (plate.isEmpty()) {
                doc.getTransportJourney().put("driver_name", "");
                doc.getTransportJourney().put("driver_username", "");
                doc.getTransportJourney().put("iot_device_id", "");
                if ("READY_FOR_PICKUP".equals(doc.getStatus()) || "ASSIGNED_PENDING".equals(doc.getStatus())) {
                    doc.setStatus("CREATED");
                    doc.getTransportJourney().put("status", "CREATED");
                }
                neo4jService.detachVehicleAndDeliveryEdges(batchCode);
            } else {
                com.smartchain.entity.User matchedUser = userRepository.findAll().stream()
                        .filter(u -> Boolean.TRUE.equals(u.getIsActive())
                                && u.getRole() != null && "LOGISTICS_DRIVER".equalsIgnoreCase(u.getRole().getRoleName())
                                && u.getAssignedEntity() != null
                                && u.getAssignedEntity().toUpperCase().contains(plate))
                        .findFirst()
                        .orElse(null);
                String matchedDriver = matchedUser != null ? matchedUser.getFullName() : "";
                doc.getTransportJourney().put("driver_name", matchedDriver);
                doc.getTransportJourney().put("driver_username", matchedUser != null ? matchedUser.getUsername() : "");
                if ("CREATED".equalsIgnoreCase(doc.getStatus())) {
                    doc.setStatus("READY_FOR_PICKUP");
                    doc.getTransportJourney().put("status", "READY_FOR_PICKUP");
                }
            }
        }
        double explicitUpdateDist = body.get("distanceKm") instanceof Number d1 ? d1.doubleValue()
                : (body.get("distance_km") instanceof Number d2 ? d2.doubleValue() : 0.0);
        int resolvedUpdateDistKm = explicitUpdateDist > 0
                ? (int) Math.max(1, Math.round(explicitUpdateDist))
                : ((farmChanged || destChanged) ? resolveDistanceKmByFarmLocation(doc) : resolveBatchDistanceKm(doc));
        doc.getTransportJourney().put("distance_km", resolvedUpdateDistKm);
        doc.getTransportJourney().put("route", resolveBatchRoute(doc));

        if (body.get("polymorphicMetadata") instanceof Map<?, ?> poly) {
            doc.setDynamicAttributes(sanitizePolymorphicAttributes(doc.getCategory(), (Map<String, Object>) poly));
        } else if (body.get("dynamicAttributes") instanceof Map<?, ?> dyn) {
            doc.setDynamicAttributes(sanitizePolymorphicAttributes(doc.getCategory(), (Map<String, Object>) dyn));
        } else if (categoryChanged && doc.getDynamicAttributes() != null) {
            doc.setDynamicAttributes(sanitizePolymorphicAttributes(doc.getCategory(), doc.getDynamicAttributes()));
        }

        blockchainService.saveFoodBatch(doc);

        // Đồng bộ lại Đồ thị Neo4j để lệnh thu hồi & truy vết luôn khớp tên sản phẩm,
        // nông trại, biển số xe mới
        String updatedPlate = String.valueOf(doc.getTransportJourney().getOrDefault("vehicle_plate", ""));
        neo4jService.upsertBatchToGraph(
                batchCode,
                doc.getProductName(),
                doc.getCategory(),
                doc.getFarmName(),
                updatedPlate,
                null,
                null,
                doc.getItemQrSerials().stream().map(FoodBatchDocument.ItemQrSerial::getSerialCode)
                        .collect(Collectors.toList()));

        // Ghi nhận khối cập nhật thông tin trên Sổ cái Blockchain để minh bạch lịch sử
        // thay đổi
        String editorName = doc.getFarmName();
        String editorRole = "PRODUCER";
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.isAuthenticated() && !"anonymousUser".equalsIgnoreCase(auth.getName())) {
            editorName = auth.getName();
            boolean isAdmin = auth.getAuthorities().stream()
                    .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
            if (isAdmin)
                editorRole = "ADMIN";
        }
        Map<String, Object> updatePayload = new LinkedHashMap<>();
        updatePayload.put("action", "METADATA_UPDATED");
        updatePayload.put("productName", doc.getProductName());
        updatePayload.put("category", doc.getCategory());
        updatePayload.put("farmName", doc.getFarmName());
        updatePayload.put("packageCount", doc.getPackageCount());
        updatePayload.put("totalWeightKg", doc.getTotalWeightKg());
        updatePayload.put("unitCount", doc.getUnitCount());
        updatePayload.put("unitPrice", doc.getUnitPrice());
        updatePayload.put("vehiclePlate", updatedPlate);
        blockchainService.mintBlock(
                batchCode,
                "BATCH_METADATA_UPDATED",
                editorName,
                editorRole,
                updatePayload,
                List.of("UPDATE|" + batchCode + "|" + Instant.now()));

        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", doc.getStatus(),
                "event", "BATCH_UPDATED",
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(Map.of(
                "status", "UPDATED",
                "batchCode", batchCode,
                "message", "Đã cập nhật thông tin lô hàng " + batchCode + " và đồng bộ Neo4j/Blockchain thành công!",
                "batch", doc));
    }

    @PostMapping("/batches/{batchCode}/generate-qr")
    public ResponseEntity<?> generateMoreItemQrs(@PathVariable String batchCode,
            @RequestBody(required = false) Map<String, Object> body) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication qrAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(qrAuth, "PRODUCER") && !isAdmin(qrAuth) && !isProducerOwner(qrAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền cấp thêm tem QR cho lô hàng thuộc nông trại khác!"));
        }
        String batchStatusUpper = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (batchStatusUpper.contains("RECALL") || "QC_REJECTED".equals(batchStatusUpper)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "BATCH_RECALLED",
                    "message", "Lô hàng " + batchCode + " đã bị thu hồi hoặc từ chối KCS, không thể cấp thêm tem QR!"));
        }
        int count = body != null && body.get("quantity") instanceof Number q
                ? q.intValue()
                : (body != null && body.get("itemCount") instanceof Number ic
                        ? ic.intValue()
                        : (body != null && body.get("count") instanceof Number c ? c.intValue() : 5));
        count = Math.max(1, Math.min(200, count));
        double weight = body != null && body.get("weightKg") instanceof Number w
                ? w.doubleValue()
                : (batch.getUnitWeightKg() != null ? batch.getUnitWeightKg() : 0.5);
        double price = body != null && body.get("price") instanceof Number p && p.doubleValue() > 0
                ? p.doubleValue()
                : (batch.getUnitPrice() != null && batch.getUnitPrice() > 0 ? batch.getUnitPrice()
                        : resolveDefaultCategoryPrice(batch.getCategory()));

        List<FoodBatchDocument.ItemQrSerial> newItems = blockchainService.appendItemQrSerialsOnBatch(batch, count, weight, price);
        if ("SOLD".equalsIgnoreCase(batch.getStatus())) {
            batch.setStatus("ON_SHELF");
            newItems.forEach(it -> it.setStatus("ON_SHELF"));
            double remHours = batch.getShelfAllocation() != null
                    && batch.getShelfAllocation().get("remaining_hours") instanceof Number rh
                            ? rh.doubleValue()
                            : 24.0;
            redisService.updateFefoPriorityQueue(batch.getCategory(), batchCode, remHours);
        }
        blockchainService.saveFoodBatch(batch);

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("batchCode", batchCode);
        response.put("batchQrCode", batch.getBatchQrCode());
        response.put("generatedCount", newItems.size());
        response.put("total_items", newItems.size());
        response.put("items", newItems);
        response.put("batch", batch);
        return ResponseEntity.ok(response);
    }

    // Phase 2 & 3: Logistics Telemetry & OTA Sync
    @GetMapping("/driver/trips")
    public ResponseEntity<?> getDriverTrips(
            @RequestParam(value = "vehiclePlate", required = false) String vehiclePlate) {
        List<FoodBatchDocument> allBatches = blockchainService.findAllBatches();

        boolean filterByPlate = vehiclePlate != null && !vehiclePlate.isEmpty()
                && !vehiclePlate.equalsIgnoreCase("all");

        Authentication preAuth = SecurityContextHolder.getContext().getAuthentication();
        boolean preCallerIsDriver = preAuth != null && preAuth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_LOGISTICS_DRIVER".equals(a.getAuthority()) || "LOGISTICS_DRIVER".equals(a.getAuthority()))
                && preAuth.getAuthorities().stream().noneMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        String callerDrvPlate = "";
        String callerDrvUser = preAuth != null && preAuth.getName() != null ? preAuth.getName().trim().toLowerCase() : "";
        if (preCallerIsDriver && !callerDrvUser.isEmpty()) {
            com.smartchain.entity.User drvUser = userRepository.findByUsernameIgnoreCase(callerDrvUser).orElse(null);
            if (drvUser != null && drvUser.getAssignedEntity() != null) {
                callerDrvPlate = drvUser.getAssignedEntity().replaceAll("^Xe[^0-9A-Z]*", "").trim().toUpperCase();
            }
            if (filterByPlate) {
                String reqP = vehiclePlate.trim().toUpperCase();
                if (callerDrvPlate.isEmpty() || (!callerDrvPlate.equalsIgnoreCase(reqP) && !reqP.contains(callerDrvPlate))) {
                    return ResponseEntity.status(403).body(Map.of(
                            "error", "ACCESS_DENIED",
                            "message", "Tài xế chỉ được xem chuyến xe của chính phương tiện được cấp phép (" + callerDrvPlate + ")!"));
                }
            }
        }
        final String effectiveDriverPlate = filterByPlate ? vehiclePlate.trim().toUpperCase() : callerDrvPlate;

        FoodBatchDocument activeBatch = allBatches.stream()
                .filter(b -> {
                    String v = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim().toUpperCase();
                    String du = String.valueOf(b.getTransportJourney().getOrDefault("driver_username", "")).trim().toLowerCase();
                    boolean statusActive = "IN_TRANSIT".equalsIgnoreCase(b.getStatus())
                            || "READY_FOR_PICKUP".equalsIgnoreCase(b.getStatus())
                            || (filterByPlate && "ASSIGNED_PENDING".equalsIgnoreCase(b.getStatus()))
                            || (preCallerIsDriver && "ASSIGNED_PENDING".equalsIgnoreCase(b.getStatus()));
                    if (!statusActive) {
                        return false;
                    }
                    if (!effectiveDriverPlate.isEmpty()) {
                        return (!v.isBlank() && v.contains(effectiveDriverPlate))
                                || (!callerDrvUser.isEmpty() && du.equals(callerDrvUser));
                    }
                    if (preCallerIsDriver) {
                        return !callerDrvUser.isEmpty() && du.equals(callerDrvUser);
                    }
                    return "IN_TRANSIT".equalsIgnoreCase(b.getStatus())
                            || "READY_FOR_PICKUP".equalsIgnoreCase(b.getStatus());
                })
                .findFirst()
                .orElse(null);

        Map<String, Object> activeTrip = new LinkedHashMap<>();
        if (activeBatch != null) {
            String vPlate = String.valueOf(activeBatch.getTransportJourney().getOrDefault("vehicle_plate", ""));
            String dName = String.valueOf(activeBatch.getTransportJourney().getOrDefault("driver_name", ""));
            String destStore = String.valueOf(activeBatch.getTransportJourney().getOrDefault("destination_store", ""));
            String deviceId = String.valueOf(activeBatch.getTransportJourney().getOrDefault("iot_device_id", ""));
            StorageProfile activeProf = activeBatch.getCategory() != null
                    ? profileRepository.findById(MqttIngestionService.normalizeCategoryAlias(activeBatch.getCategory())).orElse(null)
                    : null;
            String targetTempRange = activeProf != null
                    ? String.format(Locale.US, "%.1f°C - %.1f°C", activeProf.getMinTemp(), activeProf.getMaxTemp())
                    : "Chưa cấu hình";
            activeTrip.put("batchCode", activeBatch.getBatchCode());
            activeTrip.put("productName", activeBatch.getProductName());
            activeTrip.put("category", activeBatch.getCategory());
            activeTrip.put("vehiclePlate", vPlate);
            activeTrip.put("driverName", dName);
            activeTrip.put("origin", activeBatch.getFarmName());
            activeTrip.put("destination", destStore.isBlank() ? "Kho Tiếp Nhận Siêu Thị" : destStore);
            activeTrip.put("route", String
                    .valueOf(activeBatch.getTransportJourney().getOrDefault("route", resolveBatchRoute(activeBatch))));
            activeTrip.put("status", activeBatch.getStatus());
            activeTrip.put("weightKg", activeBatch.getTotalWeightKg() != null ? activeBatch.getTotalWeightKg() : 0.0);
            activeTrip.put("packageCount", activeBatch.getPackageCount() != null ? activeBatch.getPackageCount() : 0);
            activeTrip.put("weightPerPackageKg",
                    activeBatch.getWeightPerPackageKg() != null ? activeBatch.getWeightPerPackageKg() : 0.0);
            activeTrip.put("packageUnit",
                    activeBatch.getPackageUnit() != null ? activeBatch.getPackageUnit() : "");
            activeTrip.put("targetTemp", targetTempRange);
            activeTrip.put("departedAt", activeBatch.getTransportJourney().get("departed_at"));
            activeTrip.put("arrivedAt", activeBatch.getTransportJourney().get("arrived_at"));
            activeTrip.put("iotDeviceId", deviceId);
        }

        // 1. Đọc lịch sử các chuyến xe đã lưu bền vững trong MongoDB collection
        // 'driver_trips'
        List<Map<String, Object>> tripHistory = new ArrayList<>(blockchainService.loadDriverTrips());
        Set<String> seenBatchCodes = tripHistory.stream()
                .map(t -> String.valueOf(t.getOrDefault("batchCode", "")).toUpperCase())
                .collect(Collectors.toSet());

        // 2. Tổng hợp thêm các lô hàng trong DB đã hoàn tất vận chuyển
        // (ARRIVED_AT_STORE / DELIVERED / QC_ACCEPTED / ON_SHELF / SOLD)
        Set<String> deliveredStatuses = Set.of("ARRIVED_AT_STORE", "DELIVERED", "QC_ACCEPTED", "ON_SHELF", "SOLD");
        java.time.format.DateTimeFormatter dateFmt = java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy")
                .withZone(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        java.time.format.DateTimeFormatter timeFmt = java.time.format.DateTimeFormatter.ofPattern("HH:mm")
                .withZone(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));

        for (FoodBatchDocument b : allBatches) {
            String st = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
            if (!deliveredStatuses.contains(st))
                continue;
            if (seenBatchCodes.contains(b.getBatchCode().toUpperCase()))
                continue;

            String plate = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim();
            String driver = String.valueOf(b.getTransportJourney().getOrDefault("driver_name", "")).trim();
            if (plate.isEmpty() && driver.isEmpty())
                continue;

            List<SensorTelemetryDto> tList = cassandraService.getTelemetryByBatch(b.getBatchCode());
            long totalSamples = tList.size();
            Double avgTemp = null;
            Integer complianceScore = null;
            if (totalSamples > 0) {
                OptionalDouble optAvg = tList.stream()
                        .filter(t -> t.getTemperature() != null)
                        .mapToDouble(SensorTelemetryDto::getTemperature)
                        .average();
                if (optAvg.isPresent()) {
                    avgTemp = Math.round(optAvg.getAsDouble() * 10.0) / 10.0;
                }
                long breachedSamples = tList.stream().filter(t -> Boolean.TRUE.equals(t.getIsBreached())).count();
                complianceScore = (int) Math.max(0, Math.round(((totalSamples - breachedSamples) * 100.0) / totalSamples));
            }

            List<BlockchainBlock> chain = blockchainService.getChainByBatch(b.getBatchCode());
            String txHash = chain.isEmpty() ? "" : chain.get(chain.size() - 1).getCurrentHash();

            String departedRaw = String.valueOf(b.getTransportJourney().getOrDefault("departed_at", ""));
            String arrivedRaw = String.valueOf(b.getTransportJourney().getOrDefault("arrived_at", ""));
            Instant baseTs = b.getCreatedAt();
            String tripDate = baseTs != null ? dateFmt.format(baseTs) : "—";
            String depTime = formatInstantTimeOrRaw(departedRaw, timeFmt, baseTs);
            String arrTime = formatInstantTimeOrRaw(arrivedRaw, timeFmt, baseTs);
            String destStore = String.valueOf(b.getTransportJourney().getOrDefault("destination_store",
                    b.getQcInspection().getOrDefault("supermarketName", "Kho Tiếp Nhận Siêu Thị")));
            String route = String.valueOf(b.getTransportJourney().getOrDefault("route", resolveBatchRoute(b)));

            String statusText = switch (st) {
                case "ON_SHELF" -> "Đã hoàn thành bàn giao & đang bày bán";
                case "SOLD" -> "Đã hoàn thành bàn giao & đã bán lẻ";
                case "QC_ACCEPTED" -> "Đã hoàn thành bàn giao & KCS duyệt đạt";
                default -> "Đã đến cổng kho tiếp nhận, chờ KCS kiểm định";
            };

            Map<String, Object> derivedTrip = createTripRecord(
                    "TRIP-" + b.getBatchCode().replace("LOT-", ""),
                    b.getBatchCode(),
                    b.getProductName(),
                    route,
                    tripDate,
                    depTime,
                    arrTime,
                    complianceScore,
                    avgTemp,
                    "ARRIVED_AT_STORE",
                    statusText,
                    txHash,
                    driver,
                    plate,
                    destStore);
            derivedTrip.put("category", b.getCategory());
            tripHistory.add(derivedTrip);
        }

        Authentication tripAuth = SecurityContextHolder.getContext().getAuthentication();
        boolean tripCallerIsDriver = tripAuth != null && tripAuth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_LOGISTICS_DRIVER".equals(a.getAuthority()) || "LOGISTICS_DRIVER".equals(a.getAuthority()))
                && tripAuth.getAuthorities().stream().noneMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        if (tripCallerIsDriver && !filterByPlate) {
            String uname = tripAuth.getName() != null ? tripAuth.getName().trim().toLowerCase() : "";
            com.smartchain.entity.User drv = userRepository.findByUsername(uname).orElse(null);
            String drvPlate = drv != null && drv.getAssignedEntity() != null
                    ? drv.getAssignedEntity().replaceAll("^Xe[^0-9A-Z]*", "").trim() : "";
            if (!drvPlate.isEmpty()) {
                final String dp = drvPlate;
                tripHistory = tripHistory.stream()
                        .filter(t -> dp.equalsIgnoreCase(String.valueOf(t.get("vehiclePlate")).trim()))
                        .toList();
            }
        }
        if (filterByPlate) {
            final String plate = vehiclePlate.trim();
            tripHistory = tripHistory.stream()
                    .filter(t -> plate.equalsIgnoreCase(String.valueOf(t.get("vehiclePlate")).trim()))
                    .toList();
        }

        return ResponseEntity.ok(Map.of(
                "vehiclePlate", vehiclePlate != null ? vehiclePlate : "ALL",
                "activeTrip", activeTrip,
                "tripHistory", tripHistory));
    }

    private String formatInstantTimeOrRaw(String raw, java.time.format.DateTimeFormatter fmt, Instant fallback) {
        if (raw == null || raw.isBlank() || "null".equalsIgnoreCase(raw)) {
            return fallback != null ? fmt.format(fallback) : "—";
        }
        try {
            return fmt.format(Instant.parse(raw));
        } catch (Exception e) {
            return raw;
        }
    }

    private double resolveDefaultCategoryPrice(String category) {
        if (category == null)
            return 45000.0;
        return switch (category.trim().toUpperCase()) {
            case "FRESH_SEAFOOD" -> 320000.0;
            case "CHILLED_MEAT" -> 165000.0;
            case "DEEP_FROZEN" -> 89000.0;
            case "DAIRY" -> 42000.0;
            case "DELI_HOT" -> 149000.0;
            default -> 45000.0;
        };
    }

    private Map<String, Object> sanitizePolymorphicAttributes(String category, Map<String, Object> rawAttrs) {
        if (rawAttrs == null)
            return new LinkedHashMap<>();
        String cat = category != null ? category.trim().toUpperCase() : "VEG_FRUIT";
        Set<String> unrelatedKeys = new HashSet<>(Set.of(
                "brix", "neemPpm", "ph", "tmaPpm", "lacticAcidPct", "coreTemp", "cookingTemp"));
        switch (cat) {
            case "VEG_FRUIT" -> {
                unrelatedKeys.remove("brix");
                unrelatedKeys.remove("neemPpm");
            }
            case "CHILLED_MEAT" -> unrelatedKeys.remove("ph");
            case "FRESH_SEAFOOD" -> unrelatedKeys.remove("tmaPpm");
            case "DAIRY" -> unrelatedKeys.remove("lacticAcidPct");
            case "DEEP_FROZEN" -> unrelatedKeys.remove("coreTemp");
            case "DELI_HOT" -> unrelatedKeys.remove("cookingTemp");
        }
        Map<String, Object> clean = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : rawAttrs.entrySet()) {
            if (!unrelatedKeys.contains(entry.getKey())) {
                clean.put(entry.getKey(), entry.getValue());
            }
        }
        return clean;
    }

    private int resolveBatchDistanceKm(FoodBatchDocument batch) {
        if (batch == null)
            return 0;
        Object savedDist = batch.getTransportJourney() != null ? batch.getTransportJourney().get("distance_km") : null;
        if (savedDist instanceof Number n && n.intValue() > 0) {
            return n.intValue();
        }
        return resolveDistanceKmByFarmLocation(batch);
    }

    private int resolveDistanceKmByFarmLocation(FoodBatchDocument batch) {
        if (batch == null)
            return 60;
        String farm = batch.getFarmName() != null ? batch.getFarmName().toLowerCase() : "";
        if (farm.contains("đà lạt") || farm.contains("langbiang") || farm.contains("tuyền lâm")
                || farm.contains("bio-fresh"))
            return 308;
        if (farm.contains("đơn dương"))
            return 295;
        if (farm.contains("bảo lộc"))
            return 190;
        if (farm.contains("nha trang") || farm.contains("vân phong") || farm.contains("khánh hòa"))
            return 435;
        if (farm.contains("ninh thuận") || farm.contains("ninh phước"))
            return 340;
        if (farm.contains("đắk lắk") || farm.contains("cư m'gar"))
            return 352;
        if (farm.contains("bình phước") || farm.contains("cpv"))
            return 118;
        if (farm.contains("tây ninh") || farm.contains("baf"))
            return 98;
        if (farm.contains("long thành") || farm.contains("đồng nai"))
            return 52;
        if (farm.contains("long an") || farm.contains("bến lức") || farm.contains("meatdeli"))
            return 48;
        if (farm.contains("bình dương") || farm.contains("thuận an") || farm.contains("central kitchen"))
            return 38;
        if (farm.contains("cát lái") || farm.contains("biển đông"))
            return 28;
        if (farm.contains("tân phú") || farm.contains("cầu tre"))
            return 22;
        if (farm.contains("tân sơn nhất") || farm.contains("tân bình"))
            return 18;
        return 60;
    }

    private String resolveBatchRoute(FoodBatchDocument batch) {
        if (batch == null)
            return "";
        String origin = batch.getFarmName() != null && !batch.getFarmName().isBlank()
                ? batch.getFarmName().trim()
                : "Cơ sở sản xuất";
        String dest = batch.getTransportJourney() != null
                ? String.valueOf(batch.getTransportJourney().getOrDefault("destination_store", "")).trim()
                : "";
        if (dest.isEmpty() || "null".equalsIgnoreCase(dest)) {
            dest = batch.getQcInspection() != null
                    ? String.valueOf(batch.getQcInspection().getOrDefault("supermarketName", "")).trim()
                    : "";
        }
        if (dest.isEmpty() || "null".equalsIgnoreCase(dest)) {
            dest = "Kho Tiếp Nhận Siêu Thị";
        }
        int distKm = resolveBatchDistanceKm(batch);
        return origin + " -> " + dest + " (" + distKm + " km)";
    }

    private Map<String, Object> createTripRecord(String tripId, String batchCode, String productName, String route,
            String date, String departureTime, String arrivalTime, Integer complianceScore,
            Double avgTemp, String status, String statusText, String blockchainHash,
            String driverName, String vehiclePlate, String supermarket) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("tripId", tripId);
        map.put("batchCode", batchCode);
        map.put("productName", productName);
        map.put("route", route);
        map.put("date", date);
        map.put("departureTime", departureTime);
        map.put("arrivalTime", arrivalTime);
        map.put("complianceScore", complianceScore);
        map.put("avgTemp", avgTemp);
        map.put("status", status);
        map.put("statusText", statusText);
        map.put("blockchainHash", blockchainHash);
        map.put("driverName", driverName != null ? driverName : "");
        map.put("vehiclePlate", vehiclePlate != null ? vehiclePlate : "");
        map.put("supermarket", supermarket != null ? supermarket : "Kho Tiếp Nhận Siêu Thị");
        return map;
    }

    @PostMapping("/driver/start-trip")
    public ResponseEntity<?> startDriverTrip(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        if (batchCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng cần khởi hành!"));
        }
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication drvAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(drvAuth, "LOGISTICS_DRIVER") && !isAdmin(drvAuth) && !isDriverAssigned(drvAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không được phân công vận chuyển lô hàng " + batchCode + "!"));
        }
        String batchStartSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"ASSIGNED_PENDING".equals(batchStartSt) && !"READY_FOR_PICKUP".equals(batchStartSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "INVALID_BATCH_STATE",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + batchStartSt
                            + "], chỉ có thể bắt đầu chuyến khi ở trạng thái [READY_FOR_PICKUP] hoặc [ASSIGNED_PENDING]!"));
        }
        String existingPlate = safeTrim(batch.getTransportJourney(), "vehicle_plate");
        String existingDriver = safeTrim(batch.getTransportJourney(), "driver_name");
        String vehiclePlate = safeTrim(body, "vehiclePlate");
        if (vehiclePlate.isEmpty())
            vehiclePlate = existingPlate;
        if (vehiclePlate.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "VEHICLE_PLATE_REQUIRED",
                    "message", "Không thể khởi hành chuyến xe khi chưa gán biển số xe tải lạnh!"));
        }
        String driverName = safeTrim(body, "driverName");
        if (driverName.isEmpty())
            driverName = existingDriver;
        if (driverName.isEmpty() && isAuthenticated(drvAuth)) {
            driverName = drvAuth.getName();
        }

        // Kiểm tra quy tắc đơn nhiệm: 1 tài xế / 1 phương tiện chỉ được chở 1 lô hàng
        // cùng lúc
        // Hai tài xế khác nhau trên hai phương tiện khác nhau hoàn toàn được phép chạy
        // song song độc lập
        List<FoodBatchDocument> allBatches = blockchainService.findAllBatches();
        final String targetPlate = vehiclePlate.trim().toUpperCase();
        final String targetDriver = driverName.trim().toLowerCase();

        Optional<FoodBatchDocument> alreadyRunning = allBatches.stream()
                .filter(b -> "IN_TRANSIT".equalsIgnoreCase(b.getStatus())
                        && !batchCode.equalsIgnoreCase(b.getBatchCode()))
                .filter(b -> {
                    String v = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim()
                            .toUpperCase();
                    String d = String.valueOf(b.getTransportJourney().getOrDefault("driver_name", "")).trim()
                            .toLowerCase();
                    boolean matchVehicle = !targetPlate.isEmpty() && !v.isEmpty()
                            && (v.equals(targetPlate) || targetPlate.contains(v) || v.contains(targetPlate));
                    boolean matchDriver = !targetDriver.isEmpty() && !d.isEmpty()
                            && (d.contains(targetDriver) || targetDriver.contains(d));
                    return matchVehicle || matchDriver;
                })
                .findFirst();

        if (alreadyRunning.isPresent()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "DRIVER_CONCURRENCY_VIOLATION",
                    "message",
                    "Phương tiện / Tài xế đang vận chuyển lô hàng " + alreadyRunning.get().getBatchCode() + " ("
                            + alreadyRunning.get().getProductName()
                            + "). Phải hoàn thành chuyến xe hiện tại trước khi bắt đầu chở lô tiếp theo trong hàng đợi!",
                    "activeBatchCode", alreadyRunning.get().getBatchCode()));
        }

        // Xóa dữ liệu cảm biến lưu kho cũ (nếu có) để chỉ ghi nhận dữ liệu hành trình
        // xe lạnh thực tế
        cassandraService.clearTelemetryForBatch(batchCode);

        Instant departedNow = Instant.now();
        String resolvedRoute = resolveBatchRoute(batch);
        int resolvedDistKm = resolveBatchDistanceKm(batch);
        long estimatedDurationMs = Math.max(60_000L, Math.min(900_000L, Math.round(resolvedDistKm * 1500.0)));
        String existingDev = safeTrim(batch.getTransportJourney(), "iot_device_id");
        String requestedDev = safeTrim(body, "deviceId", existingDev);
        String resolvedDeviceId = MqttIngestionService.deriveDeviceId(
                "SENSOR-STORAGE-FARM".equalsIgnoreCase(requestedDev) ? null : requestedDev,
                vehiclePlate,
                batchCode);

        batch.setStatus("IN_TRANSIT");
        batch.getTransportJourney().put("vehicle_plate", vehiclePlate);
        batch.getTransportJourney().put("driver_name", driverName);
        if (safeTrim(batch.getTransportJourney(), "driver_username").isEmpty()) {
            if (hasRole(drvAuth, "LOGISTICS_DRIVER") && isAuthenticated(drvAuth)) {
                batch.getTransportJourney().put("driver_username", drvAuth.getName());
            }
        }
        batch.getTransportJourney().put("route", resolvedRoute);
        batch.getTransportJourney().put("distance_km", resolvedDistKm);
        batch.getTransportJourney().put("estimated_duration_ms", estimatedDurationMs);
        batch.getTransportJourney().put("departed_at", departedNow.toString());
        batch.getTransportJourney().put("status", "IN_TRANSIT");
        batch.getTransportJourney().put("door_open", false);
        batch.getTransportJourney().put("loading_confirmed", true);
        batch.getTransportJourney().put("iot_device_id", resolvedDeviceId);
        blockchainService.saveFoodBatch(batch);

        BlockchainBlock block = blockchainService.mintBlock(
                batchCode,
                "DRIVER_DEPARTED_IN_TRANSIT",
                driverName + (vehiclePlate.isEmpty() ? "" : " (" + vehiclePlate + ")"),
                "LOGISTICS_DRIVER",
                Map.of(
                        "action", "TRUCK_DEPARTED",
                        "route", resolvedRoute,
                        "distanceKm", resolvedDistKm,
                        "departedAt", departedNow.toString(),
                        "iotDeviceId", resolvedDeviceId,
                        "telemetryActive", true),
                cassandraService.buildMerkleLeavesForBatch(batchCode));

        try {
            mqttService.syncDynamicProfileToEsp32(batchCode, batch.getCategory(), vehiclePlate, resolvedDeviceId,
                    batch.getProductName(), batch.getTotalWeightKg(), departedNow.toEpochMilli());
        } catch (Exception e) {
            // MQTT optional
        }

        Map<String, Object> wsPayload = Map.of(
                "batchCode", batchCode,
                "status", "IN_TRANSIT",
                "event", "DRIVER_DEPARTED",
                "vehiclePlate", vehiclePlate,
                "driverName", driverName,
                "timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        return ResponseEntity.ok(Map.of(
                "status", "IN_TRANSIT",
                "batchCode", batchCode,
                "message", "Chuyến xe đã khởi hành! Dữ liệu giám sát chuỗi lạnh bắt đầu kích hoạt.",
                "block", block,
                "batch", batch));
    }

    @PostMapping("/driver/complete-trip")
    public ResponseEntity<?> completeDriverTrip(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        if (batchCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng cần bàn giao!"));
        }

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }

        FoodBatchDocument batch = batchOpt.get();
        Authentication compAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(compAuth, "LOGISTICS_DRIVER") && !isAdmin(compAuth) && !isDriverAssigned(compAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền bàn giao chuyến xe không thuộc phân công của mình!"));
        }
        String prevSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"IN_TRANSIT".equals(prevSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "INVALID_BATCH_STATE",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + prevSt
                            + "]. Chỉ chuyến xe đang vận chuyển (IN_TRANSIT) mới có thể xác nhận đến kho!"));
        }
        String existingDest = safeTrim(batch.getTransportJourney(), "destination_store");
        String existingDriver = safeTrim(batch.getTransportJourney(), "driver_name");
        String supermarket = safeTrim(body, "supermarketName");
        if (supermarket.isEmpty()) {
            supermarket = existingDest.isEmpty() ? "Kho Tiếp Nhận Siêu Thị" : existingDest;
        }
        String driverName = safeTrim(body, "driverName");
        if (driverName.isEmpty()) {
            driverName = existingDriver;
        }

        batch.setStatus("ARRIVED_AT_STORE");
        batch.getTransportJourney().put("arrived_at", Instant.now().toString());
        batch.getTransportJourney().put("status", "ARRIVED_AT_STORE");
        batch.getTransportJourney().put("destination_store", supermarket);
        batch.getTransportJourney().put("route", resolveBatchRoute(batch));
        batch.getTransportJourney().put("distance_km", resolveBatchDistanceKm(batch));
        blockchainService.saveFoodBatch(batch);

        String vPlateForGraph = String.valueOf(batch.getTransportJourney().getOrDefault("vehicle_plate", "")).trim();
        if (!vPlateForGraph.isEmpty() && !supermarket.isEmpty()) {
            try {
                neo4jService.recordTruckDeliveryToStore(batchCode, vPlateForGraph, supermarket);
            } catch (Exception ignored) {
            }
        }

        // Dừng thiết bị IoT & activeTrip NGAY TRƯỚC khi neo Merkle Root để tránh gói tin trễ làm lệch Merkle Tree
        try {
            String devId = MqttIngestionService.deriveDeviceId(
                    String.valueOf(batch.getTransportJourney().getOrDefault("iot_device_id", "")),
                    vPlateForGraph,
                    batchCode);
            mqttService.resetEsp32ToStandby(devId, batchCode);
        } catch (Exception ignored) {
        }

        BlockchainBlock block = blockchainService.mintBlock(
                batchCode,
                "TRUCK_ARRIVED_AT_SUPERMARKET",
                driverName.isEmpty() ? "Tài xế vận tải" : driverName,
                "LOGISTICS_DRIVER",
                Map.of(
                        "action", "ARRIVED_AT_SUPERMARKET",
                        "supermarket", supermarket,
                        "arrivedAt", Instant.now().toString()),
                cassandraService.buildMerkleLeavesForBatch(batchCode));

        // Tính nhiệt độ trung bình thực tế từ lịch sử cảm biến của chuyến xe (null nếu chưa có dữ liệu đo)
        List<SensorTelemetryDto> tripTelemetry = cassandraService.getTelemetryByBatch(batchCode);
        Double realAvgTemp = null;
        long totalSamples = tripTelemetry.size();
        Integer realComplianceScore = null;
        if (totalSamples > 0) {
            OptionalDouble avgOpt = tripTelemetry.stream()
                    .filter(t -> t.getTemperature() != null)
                    .mapToDouble(SensorTelemetryDto::getTemperature)
                    .average();
            if (avgOpt.isPresent()) {
                realAvgTemp = Math.round(avgOpt.getAsDouble() * 10.0) / 10.0;
            }
            long breachedSamples = tripTelemetry.stream().filter(t -> Boolean.TRUE.equals(t.getIsBreached())).count();
            realComplianceScore = (int) Math.max(0, Math.round(((totalSamples - breachedSamples) * 100.0) / totalSamples));
        }
        String completedRoute = resolveBatchRoute(batch);
        String vehiclePlate = vPlateForGraph;
        java.time.ZoneId vnZone = java.time.ZoneId.of("Asia/Ho_Chi_Minh");
        java.time.format.DateTimeFormatter timeFmt = java.time.format.DateTimeFormatter.ofPattern("HH:mm")
                .withZone(vnZone);
        java.time.format.DateTimeFormatter dateFmt = java.time.format.DateTimeFormatter.ofPattern("dd/MM/yyyy")
                .withZone(vnZone);
        Instant nowTs = Instant.now();
        String departedDisplay = formatInstantTimeOrRaw(
                String.valueOf(batch.getTransportJourney().getOrDefault("departed_at", "")), timeFmt, nowTs);
        Map<String, Object> savedTrip = createTripRecord(
                "TRIP-VN-" + (System.currentTimeMillis() % 10000),
                batchCode,
                batch.getProductName(),
                completedRoute,
                dateFmt.format(nowTs),
                departedDisplay,
                timeFmt.format(nowTs),
                realComplianceScore,
                realAvgTemp,
                "ARRIVED_AT_STORE",
                "Đã đến cổng kho tiếp nhận, chờ KCS kiểm định",
                block.getCurrentHash(),
                driverName,
                vehiclePlate,
                supermarket);
        savedTrip.put("category", batch.getCategory());
        blockchainService.saveDriverTrip(savedTrip);

        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", batch.getStatus(),
                "event", "DRIVER_ARRIVED",
                "supermarket", supermarket,
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(Map.of(
                "status", batch.getStatus(),
                "batchCode", batchCode,
                "message",
                "Xe lạnh đã đến cổng kho tiếp nhận an toàn! Đang chờ kiểm định viên KCS nghiệm thu chất lượng.",
                "block", block,
                "batch", batch,
                "completedTrip", savedTrip,
                "tripHistory", blockchainService.loadDriverTrips()));
    }

    @PostMapping("/driver/reset-trip")
    public ResponseEntity<?> resetDriverTrip(@RequestBody(required = false) Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        if (batchCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng cần đặt lại!"));
        }
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication rstAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(rstAuth, "LOGISTICS_DRIVER") && !isAdmin(rstAuth) && !isDriverAssigned(rstAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền đặt lại chuyến xe của tài xế khác!"));
        }
        String curSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"READY_FOR_PICKUP".equals(curSt) && !"IN_TRANSIT".equals(curSt) && !"ARRIVED_AT_STORE".equals(curSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "INVALID_BATCH_STATE_FOR_RESET",
                    "message", "Không thể đặt lại chuyến xe khi lô hàng đang ở trạng thái [" + curSt + "]!"));
        }
        batch.setStatus("READY_FOR_PICKUP");
        batch.getTransportJourney().put("status", "READY_FOR_PICKUP");
        batch.getTransportJourney().remove("departed_at");
        batch.getTransportJourney().remove("arrived_at");
        batch.getTransportJourney().put("door_open", false);
        batch.getTransportJourney().put("loading_confirmed", false);
        batch.getTransportJourney().remove("door_locked_after_delivery");
        batch.getTransportJourney().remove("door_request_status");
        batch.getTransportJourney().remove("door_request_reason");
        blockchainService.saveFoodBatch(batch);
        blockchainService.removeDriverTripByBatchCode(batchCode);
        try {
            String devId = MqttIngestionService.deriveDeviceId(
                    safeTrim(batch.getTransportJourney(), "iot_device_id"),
                    safeTrim(batch.getTransportJourney(), "vehicle_plate"),
                    batchCode);
            mqttService.resetEsp32ToStandby(devId, batchCode);
        } catch (Exception ignored) {
        }
        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", "READY_FOR_PICKUP",
                "event", "DRIVER_RESET",
                "timestamp", Instant.now().toString()));
        return ResponseEntity.ok(Map.of(
                "status", "READY_FOR_PICKUP",
                "batchCode", batchCode,
                "message", "Đã đặt lại trạng thái chờ khởi hành"));
    }

    // Driver Assignment & Sensor Operations
    @PostMapping("/driver/assign-batch")
    public ResponseEntity<?> assignBatchToDriver(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        String driverUsername = safeTrim(body, "driverUsername");
        String driverName = safeTrim(body, "driverName");
        String vehiclePlate = safeTrim(body, "vehiclePlate").toUpperCase();

        if (batchCode.isEmpty() || (driverUsername.isEmpty() && driverName.isEmpty() && vehiclePlate.isEmpty())) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Vui lòng chọn lô hàng và tài xế cần giao!"));
        }
        if (!driverUsername.isEmpty()) {
            Optional<com.smartchain.entity.User> targetDrv = userRepository.findByUsernameIgnoreCase(driverUsername);
            if (targetDrv.isEmpty() || !Boolean.TRUE.equals(targetDrv.get().getIsActive())
                    || targetDrv.get().getRole() == null
                    || !"LOGISTICS_DRIVER".equalsIgnoreCase(targetDrv.get().getRole().getRoleName())) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_OR_INACTIVE_DRIVER",
                        "message", "Tài khoản tài xế '" + driverUsername + "' không tồn tại, đang bị khóa hoặc không phải LOGISTICS_DRIVER!"));
            }
            if (driverName.isEmpty()) {
                driverName = targetDrv.get().getFullName();
            }
            if (vehiclePlate.isEmpty() && targetDrv.get().getAssignedEntity() != null) {
                vehiclePlate = targetDrv.get().getAssignedEntity().replaceAll("^Xe[^0-9A-Z]*", "").trim().toUpperCase();
            }
        }

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        String assignSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"CREATED".equals(assignSt) && !"ASSIGNED_PENDING".equals(assignSt) && !"READY_FOR_PICKUP".equals(assignSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE_FOR_ASSIGNMENT",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + assignSt
                            + "], không thể điều phối gán tài xế lúc này!"));
        }

        // Kiểm tra xem tài xế này đã nhận/đang chờ tối đa 3 lô hàng chưa
        final String targetAssignPlate = vehiclePlate;
        final String targetAssignDriver = driverName;
        List<FoodBatchDocument> allBatches = blockchainService.findAllBatches();
        long currentDriverActiveCount = allBatches.stream()
                .filter(b -> !batchCode.equalsIgnoreCase(b.getBatchCode()))
                .filter(b -> {
                    String st = String.valueOf(b.getStatus()).toUpperCase();
                    return "ASSIGNED_PENDING".equals(st) || "READY_FOR_PICKUP".equals(st) || "IN_TRANSIT".equals(st);
                })
                .filter(b -> {
                    String v = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim()
                            .toUpperCase();
                    String d = String.valueOf(b.getTransportJourney().getOrDefault("driver_name", "")).trim()
                            .toLowerCase();
                    boolean matchPlate = !targetAssignPlate.isEmpty() && !v.isEmpty() && v.equals(targetAssignPlate);
                    boolean matchDriver = !targetAssignDriver.isEmpty() && !d.isEmpty() && d.equalsIgnoreCase(targetAssignDriver);
                    return matchPlate || matchDriver;
                })
                .count();

        if (currentDriverActiveCount >= 3) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "DRIVER_QUEUE_FULL",
                    "message", "Tài xế " + driverName + " (" + vehiclePlate
                            + ") đã có tối đa 3 lô hàng trong danh sách chờ/vận chuyển! Không thể giao thêm."));
        }

        batch.setStatus("ASSIGNED_PENDING");
        batch.getTransportJourney().put("driver_name", driverName);
        batch.getTransportJourney().put("driver_username", driverUsername);
        batch.getTransportJourney().put("vehicle_plate", vehiclePlate);
        batch.getTransportJourney().put("status", "ASSIGNED_PENDING");
        batch.getTransportJourney().put("assigned_at", Instant.now().toString());
        blockchainService.saveFoodBatch(batch);

        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", "ASSIGNED_PENDING");
        wsPayload.put("event", "BATCH_ASSIGNED");
        wsPayload.put("driverName", driverName);
        wsPayload.put("vehiclePlate", vehiclePlate);
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        return ResponseEntity.ok(Map.of(
                "status", "ASSIGNED_PENDING",
                "batchCode", batchCode,
                "driverName", driverName,
                "vehiclePlate", vehiclePlate,
                "message",
                "Đã giao lô hàng " + batchCode + " cho tài xế " + driverName + " (" + vehiclePlate
                        + "). Đang chờ tài xế xác nhận nhận lô!",
                "batch", batch));
    }

    @PostMapping("/driver/revoke-batch")
    public ResponseEntity<?> revokeBatchAssignment(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        String revSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"ASSIGNED_PENDING".equals(revSt) && !"READY_FOR_PICKUP".equals(revSt) && !"CREATED".equals(revSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE_FOR_REVOKE",
                    "message", "Không thể thu hồi phân công khi lô hàng đang ở trạng thái [" + revSt + "]!"));
        }

        String oldDriver = safeTrim(batch.getTransportJourney(), "driver_name");
        batch.setStatus("CREATED");
        batch.getTransportJourney().put("driver_name", "");
        batch.getTransportJourney().put("driver_username", "");
        batch.getTransportJourney().put("vehicle_plate", "");
        batch.getTransportJourney().put("iot_device_id", "");
        batch.getTransportJourney().put("status", "CREATED");
        blockchainService.saveFoodBatch(batch);
        neo4jService.detachVehicleAndDeliveryEdges(batchCode);

        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", "CREATED",
                "event", "BATCH_REVOKED",
                "driverName", "",
                "vehiclePlate", "",
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(Map.of(
                "status", "CREATED",
                "batchCode", batchCode,
                "message",
                "Đã thu hồi phân công lô hàng " + batchCode + " khỏi tài xế " + oldDriver
                        + ". Lô hàng đã trở về kho chờ điều phối!",
                "batch", batch));
    }

    @PostMapping("/driver/respond-batch")
    public ResponseEntity<?> respondToBatchAssignment(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        String decision = safeTrim(body, "decision", "ACCEPT").toUpperCase();
        String driverName = safeTrim(body, "driverName");
        String vehiclePlate = safeTrim(body, "vehiclePlate").toUpperCase();

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication respAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(respAuth, "LOGISTICS_DRIVER") && !isAdmin(respAuth) && !isDriverAssigned(respAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền phản hồi điều phối của lô hàng không giao cho mình!"));
        }
        String respSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"ASSIGNED_PENDING".equals(respSt) && !"READY_FOR_PICKUP".equals(respSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE_FOR_RESPOND",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + respSt
                            + "], chỉ có thể xác nhận nhận/từ chối khi đang ở trạng thái chờ nhận [ASSIGNED_PENDING]!"));
        }

        if ("REJECT".equals(decision) || "REJECTED".equals(decision)) {
            batch.setStatus("CREATED");
            batch.getTransportJourney().put("driver_name", "");
            batch.getTransportJourney().put("driver_username", "");
            batch.getTransportJourney().put("vehicle_plate", "");
            batch.getTransportJourney().put("iot_device_id", "");
            batch.getTransportJourney().put("status", "CREATED");
            blockchainService.saveFoodBatch(batch);
            neo4jService.detachVehicleAndDeliveryEdges(batchCode);

            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", "CREATED",
                    "event", "DRIVER_REJECTED_BATCH",
                    "driverName", driverName,
                    "vehiclePlate", vehiclePlate,
                    "timestamp", Instant.now().toString()));

            return ResponseEntity.ok(Map.of(
                    "status", "CREATED",
                    "batchCode", batchCode,
                    "message",
                    "Đã từ chối nhận lô hàng " + batchCode
                            + ". Lô hàng đã được trả về danh sách chờ điều phối của Quản trị viên.",
                    "batch", batch));
        }
        if (!"ACCEPT".equals(decision) && !"ACCEPTED".equals(decision)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_DECISION",
                    "message", "Trường decision chỉ chấp nhận ACCEPT hoặc REJECT!"));
        }

        // Nếu ACCEPT: Kiểm tra giới hạn tối đa 3 lô trong hàng đợi của tài xế
        List<FoodBatchDocument> allBatches = blockchainService.findAllBatches();
        long acceptedCount = allBatches.stream()
                .filter(b -> !batchCode.equalsIgnoreCase(b.getBatchCode()))
                .filter(b -> {
                    String st = String.valueOf(b.getStatus()).toUpperCase();
                    return "READY_FOR_PICKUP".equals(st) || "IN_TRANSIT".equals(st);
                })
                .filter(b -> {
                    String v = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim()
                            .toUpperCase();
                    String d = String.valueOf(b.getTransportJourney().getOrDefault("driver_name", "")).trim()
                            .toLowerCase();
                    return (!vehiclePlate.isEmpty() && v.equals(vehiclePlate))
                            || (!driverName.isEmpty() && d.equalsIgnoreCase(driverName));
                })
                .count();

        if (acceptedCount >= 3) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "DRIVER_QUEUE_FULL",
                    "message",
                    "Bạn chỉ được nhận tối đa 3 lô hàng vào hàng đợi vận chuyển! Vui lòng hoàn thành bớt chuyến trước khi nhận thêm."));
        }

        batch.setStatus("READY_FOR_PICKUP");
        if (!driverName.isEmpty())
            batch.getTransportJourney().put("driver_name", driverName);
        if (!vehiclePlate.isEmpty())
            batch.getTransportJourney().put("vehicle_plate", vehiclePlate);
        batch.getTransportJourney().put("status", "READY_FOR_PICKUP");
        batch.getTransportJourney().put("loading_confirmed", false);
        batch.getTransportJourney().put("door_open", false);
        batch.getTransportJourney().remove("door_locked_after_delivery");
        batch.getTransportJourney().put("accepted_at", Instant.now().toString());
        blockchainService.saveFoodBatch(batch);

        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", "READY_FOR_PICKUP",
                "event", "DRIVER_ACCEPTED_BATCH",
                "driverName", String.valueOf(batch.getTransportJourney().getOrDefault("driver_name", driverName)),
                "vehiclePlate", String.valueOf(batch.getTransportJourney().getOrDefault("vehicle_plate", vehiclePlate)),
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(Map.of(
                "status", "READY_FOR_PICKUP",
                "batchCode", batchCode,
                "message", "Đã tiếp nhận thành công lô hàng " + batchCode + " vào hàng đợi vận chuyển!",
                "batch", batch));
    }

    @PostMapping("/driver/request-door-open")
    public ResponseEntity<?> requestEmergencyDoorOpen(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        String driverName = safeTrim(body, "driverName", "Tài xế");
        String vehiclePlate = safeTrim(body, "vehiclePlate");
        String reason = safeTrim(body, "reason", "Kiểm tra sự cố kỹ thuật thùng lạnh trên đường");

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication reqAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(reqAuth, "LOGISTICS_DRIVER") && !isAdmin(reqAuth) && !isDriverAssigned(reqAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền xin mở cửa cho lô hàng không thuộc chuyến xe của mình!"));
        }
        String reqSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"IN_TRANSIT".equals(reqSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE",
                    "message", "Chỉ chuyến xe đang chạy (IN_TRANSIT) mới cần xin phép mở cửa khẩn cấp!"));
        }
        batch.getTransportJourney().put("door_request_status", "PENDING");
        batch.getTransportJourney().put("door_request_reason", reason);
        batch.getTransportJourney().put("door_request_time", Instant.now().toString());
        batch.getTransportJourney().put("door_request_driver", driverName);
        blockchainService.saveFoodBatch(batch);

        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", batch.getStatus());
        wsPayload.put("event", "DOOR_OPEN_REQUESTED");
        wsPayload.put("driverName", driverName);
        wsPayload.put("vehiclePlate", vehiclePlate);
        wsPayload.put("reason", reason);
        wsPayload.put("doorRequestStatus", "PENDING");
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        return ResponseEntity.ok(Map.of(
                "status", "PENDING",
                "batchCode", batchCode,
                "message",
                "Đã gửi yêu cầu xin mở cửa thùng xe kèm lý do đến Quản trị viên (Admin). Vui lòng chờ phê duyệt!",
                "batch", batch));
    }

    @PostMapping("/driver/approve-door-open")
    public ResponseEntity<?> approveEmergencyDoorOpen(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        String decision = safeTrim(body, "decision", "APPROVED").toUpperCase();
        if (!"APPROVED".equals(decision) && !"REJECTED".equals(decision)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_DECISION",
                    "message", "Trường decision chỉ chấp nhận APPROVED hoặc REJECTED!"));
        }
        String adminNote = safeTrim(body, "adminNote", "Quản trị viên đã xác minh và xử lý yêu cầu mở cửa");

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        batch.getTransportJourney().put("door_request_status", decision);
        batch.getTransportJourney().put("door_admin_note", adminNote);
        batch.getTransportJourney().put("door_approved_time", Instant.now().toString());
        blockchainService.saveFoodBatch(batch);

        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", batch.getStatus());
        wsPayload.put("event", "APPROVED".equals(decision) ? "DOOR_OPEN_APPROVED" : "DOOR_OPEN_REJECTED");
        wsPayload.put("doorRequestStatus", decision);
        wsPayload.put("adminNote", adminNote);
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        return ResponseEntity.ok(Map.of(
                "status", decision,
                "batchCode", batchCode,
                "message", "APPROVED".equals(decision)
                        ? "Đã phê duyệt cho phép tài xế mở cửa thùng xe lô " + batchCode + "!"
                        : "Đã từ chối yêu cầu mở cửa thùng xe lô " + batchCode + "!",
                "batch", batch));
    }

    @PostMapping("/driver/open-door")
    public ResponseEntity<?> handleTruckDoorOpen(@RequestBody Map<String, Object> body) {
        String batchCode = safeTrim(body, "batchCode");
        boolean isAtDestination = Boolean.TRUE.equals(body != null ? body.get("isAtDestination") : null);
        boolean forceOpen = Boolean.TRUE.equals(body != null ? body.get("forceOpen") : null);
        String action = safeTrim(body, "action", "OPEN").toUpperCase();
        String driverName = safeTrim(body, "driverName", "Tài xế");
        String vehiclePlate = safeTrim(body, "vehiclePlate");

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication doorAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(doorAuth, "LOGISTICS_DRIVER") && !isAdmin(doorAuth) && !isDriverAssigned(doorAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền thao tác cửa thùng xe của lô hàng không thuộc chuyến của mình!"));
        }
        String currentStatus = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if ("CREATED".equals(currentStatus) || "QC_REJECTED".equals(currentStatus) || currentStatus.contains("RECALL")) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE_FOR_DOOR",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + currentStatus
                            + "], không thể thao tác cửa thùng xe!"));
        }
        boolean isDeliveredBatch = "ARRIVED_AT_STORE".equals(currentStatus)
                || "DELIVERED".equals(currentStatus)
                || "QC_ACCEPTED".equals(currentStatus)
                || "ON_SHELF".equals(currentStatus)
                || "SOLD".equals(currentStatus);

        if ("CLOSE".equals(action)) {
            batch.getTransportJourney().put("door_open", false);
            if (isDeliveredBatch) {
                batch.getTransportJourney().put("door_locked_after_delivery", true);
            }
            blockchainService.saveFoodBatch(batch);
            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", batch.getStatus(),
                    "event", "DOOR_CLOSED",
                    "doorOpen", false,
                    "doorLockedAfterDelivery", isDeliveredBatch,
                    "timestamp", Instant.now().toString()));
            return ResponseEntity.ok(Map.of(
                    "status", "DOOR_CLOSED",
                    "doorOpen", false,
                    "doorLockedAfterDelivery", isDeliveredBatch,
                    "message", isDeliveredBatch
                            ? "Đã đóng cửa thùng xe sau bàn giao! Cửa thùng xe đã khóa an toàn cho đến khi chọn lô tiếp theo."
                            : "Đã đóng khóa bảo mật cửa thùng xe lạnh.",
                    "batch", batch));
        }

        // BƯỚC 1 TRƯỚC KHI XUẤT BẾN: Mở cửa thùng xe tại kho để bốc hàng lên xe
        if ("OPEN_FOR_LOADING".equals(action)) {
            if (!"ASSIGNED_PENDING".equals(currentStatus) && !"READY_FOR_PICKUP".equals(currentStatus)) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_BATCH_STATE_FOR_LOADING",
                        "message", "Chỉ lô hàng ở trạng thái chờ xuất bến (READY_FOR_PICKUP / ASSIGNED_PENDING) mới mở cửa bốc hàng!"));
            }
            batch.getTransportJourney().put("door_open", true);
            batch.getTransportJourney().put("loading_confirmed", false);
            blockchainService.saveFoodBatch(batch);
            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", batch.getStatus(),
                    "event", "DOOR_OPENED_FOR_LOADING",
                    "doorOpen", true,
                    "timestamp", Instant.now().toString()));
            return ResponseEntity.ok(Map.of(
                    "status", "DOOR_OPENED_FOR_LOADING",
                    "doorOpen", true,
                    "loadingConfirmed", false,
                    "message",
                    "Đã mở cửa thùng xe tại điểm tập kết! Vui lòng kiểm tra bốc hàng và bấm Xác nhận vận chuyển lô hàng & Đóng cửa thùng xe.",
                    "batch", batch));
        }

        // BƯỚC 2 TRƯỚC KHI XUẤT BẾN: Xác nhận đã bốc lô hàng lên xe & đóng kín cửa niêm phong để mở khóa nút Bắt đầu chuyến xe
        if ("CONFIRM_LOADING_AND_CLOSE".equals(action)) {
            if (!"ASSIGNED_PENDING".equals(currentStatus) && !"READY_FOR_PICKUP".equals(currentStatus)) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_BATCH_STATE_FOR_LOADING",
                        "message", "Chỉ lô hàng chờ xuất bến (READY_FOR_PICKUP / ASSIGNED_PENDING) mới xác nhận đóng cửa bốc hàng!"));
            }
            String resolvedPlate = vehiclePlate.isEmpty()
                    ? safeTrim(batch.getTransportJourney(), "vehicle_plate")
                    : vehiclePlate;
            batch.getTransportJourney().put("door_open", false);
            batch.getTransportJourney().put("loading_confirmed", true);
            if (!resolvedPlate.isEmpty()) {
                String existingDev = safeTrim(batch.getTransportJourney(), "iot_device_id");
                String devId = MqttIngestionService.deriveDeviceId(
                        "SENSOR-STORAGE-FARM".equalsIgnoreCase(existingDev) ? null : existingDev,
                        resolvedPlate,
                        batchCode);
                batch.getTransportJourney().put("iot_device_id", devId);
                blockchainService.saveFoodBatch(batch);
                try {
                    mqttService.syncDynamicProfileToEsp32(
                            batchCode,
                            batch.getCategory(),
                            resolvedPlate,
                            devId,
                            batch.getProductName());
                } catch (Exception ignored) {
                }
            } else {
                blockchainService.saveFoodBatch(batch);
            }

            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", batch.getStatus(),
                    "event", "LOADING_CONFIRMED_DOOR_CLOSED",
                    "doorOpen", false,
                    "loadingConfirmed", true,
                    "timestamp", Instant.now().toString()));
            return ResponseEntity.ok(Map.of(
                    "status", "LOADING_CONFIRMED",
                    "doorOpen", false,
                    "loadingConfirmed", true,
                    "message",
                    "Đã xác nhận bốc lô hàng " + batchCode
                            + " lên xe, đồng bộ cấu hình thiết bị IoT và đóng niêm phong cửa thùng xe! Bạn có thể bấm Bắt đầu chuyến xe.",
                    "batch", batch));
        }

        // Nếu lô hàng đã bàn giao và đã đóng cửa -> Khóa không cho mở lại nữa cho tới khi chọn lô tiếp theo!
        if (isDeliveredBatch && (Boolean.TRUE.equals(batch.getTransportJourney().get("door_locked_after_delivery"))
                || !Boolean.TRUE.equals(batch.getTransportJourney().get("door_open")))) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "DOOR_LOCKED_AFTER_DELIVERY",
                    "message",
                    "Lô hàng đã được bàn giao và đóng cửa thùng xe! Bạn không thể mở lại cửa thùng xe cho tới khi chọn lô hàng tiếp theo."));
        }

        String requestStatus = safeTrim(batch.getTransportJourney(), "door_request_status", "NONE");
        boolean isApproved = "APPROVED".equalsIgnoreCase(requestStatus);

        if (!isAtDestination && !isApproved && !forceOpen) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "CONFIRMATION_REQUIRED",
                    "message", "Xe chưa đến điểm đích và chưa có lệnh phê duyệt của Admin!"));
        }

        batch.getTransportJourney().put("door_open", true);
        if (isApproved) {
            batch.getTransportJourney().put("door_request_status", "CONSUMED");
        }
        blockchainService.saveFoodBatch(batch);

        if (isAtDestination) {
            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", batch.getStatus(),
                    "event", "DOOR_OPENED_AT_DESTINATION",
                    "doorOpen", true,
                    "driverName", driverName,
                    "vehiclePlate", vehiclePlate,
                    "timestamp", Instant.now().toString()));
            return ResponseEntity.ok(Map.of(
                    "status", "DOOR_OPENED_SAFE",
                    "doorOpen", true,
                    "unauthorized", false,
                    "message", "Đã mở cửa thùng xe tại điểm đích để bốc dỡ & bàn giao lô hàng!",
                    "batch", batch));
        }

        if (isApproved) {
            messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                    "batchCode", batchCode,
                    "status", batch.getStatus(),
                    "event", "DOOR_OPENED_APPROVED",
                    "doorOpen", true,
                    "driverName", driverName,
                    "vehiclePlate", vehiclePlate,
                    "timestamp", Instant.now().toString()));
            return ResponseEntity.ok(Map.of(
                    "status", "DOOR_OPENED_APPROVED",
                    "doorOpen", true,
                    "unauthorized", false,
                    "message", "Đã mở cửa thùng xe theo lệnh phê duyệt khẩn cấp của Quản trị viên.",
                    "batch", batch));
        }

        // TRƯỜNG HỢP MỞ CỬA KHI CHƯA ĐẾN NƠI VÀ CHƯA ĐƯỢC ADMIN PHÊ DUYỆT -> PHÁT CẢNH BÁO ĐỎ KHẨN CẤP!
        blockchainService.mintBlock(
                batchCode,
                "UNAUTHORIZED_DOOR_OPEN_BREACH",
                driverName + " (" + vehiclePlate + ")",
                "LOGISTICS_DRIVER",
                Map.of(
                        "alert", "CẢNH BÁO MỞ CỬA THÙNG XE TRÁI PHÉP KHI CHƯA TỚI ĐÍCH",
                        "driverName", driverName,
                        "vehiclePlate", vehiclePlate,
                        "timestamp", Instant.now().toString()),
                cassandraService.buildMerkleLeavesForBatch(batchCode));

        Map<String, Object> alertPayload = new LinkedHashMap<>();
        alertPayload.put("batchCode", batchCode);
        alertPayload.put("status", batch.getStatus());
        alertPayload.put("event", "UNAUTHORIZED_DOOR_OPEN");
        alertPayload.put("doorOpen", true);
        alertPayload.put("driverName", driverName);
        alertPayload.put("vehiclePlate", vehiclePlate);
        alertPayload.put("message",
                "CẢNH BÁO KHẨN CẤP: Tài xế " + driverName + " (" + vehiclePlate + ") đã tự ý mở cửa thùng xe lô "
                        + batchCode + " khi chưa tới điểm đích và chưa có lệnh phê duyệt của Admin!");
        alertPayload.put("timestamp", Instant.now().toString());

        messagingTemplate.convertAndSend("/topic/batch-status", alertPayload);
        messagingTemplate.convertAndSend("/topic/alerts", alertPayload);

        return ResponseEntity.ok(Map.of(
                "status", "UNAUTHORIZED_DOOR_OPEN",
                "doorOpen", true,
                "unauthorized", true,
                "message",
                "CẢNH BÁO VI PHẠM AN NINH CHUỖI LẠNH: Đã ghi nhận hành vi mở cửa thùng xe khi chưa được phép và gửi báo động khẩn cấp đến Admin!",
                "batch", batch));
    }

    @PostMapping("/iot/sync-profile")
    public ResponseEntity<?> syncProfileToTruckAndEsp32(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        if (batchCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng cần đồng bộ OTA!"));
        }
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of(
                    "error", "BATCH_NOT_FOUND",
                    "message", "Không tìm thấy lô hàng " + batchCode + " để đồng bộ cấu hình ESP32!"));
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication syncAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(syncAuth, "PRODUCER") && !isAdmin(syncAuth) && !isProducerOwner(syncAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of("error", "ACCESS_DENIED"));
        }
        if (hasRole(syncAuth, "LOGISTICS_DRIVER") && !isAdmin(syncAuth) && !isDriverAssigned(syncAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of("error", "ACCESS_DENIED"));
        }
        String categoryCode = batch.getCategory() != null ? batch.getCategory() : safeTrim(body, "categoryCode");
        String vehiclePlate = safeTrim(batch.getTransportJourney(), "vehicle_plate");
        if (vehiclePlate.isEmpty()) {
            vehiclePlate = safeTrim(body, "vehiclePlate");
        }
        String existingDev = safeTrim(batch.getTransportJourney(), "iot_device_id");
        String requestedDev = safeTrim(body, "deviceId", existingDev);
        if ("SENSOR-STORAGE-FARM".equalsIgnoreCase(requestedDev) || "NULL".equalsIgnoreCase(requestedDev)) {
            requestedDev = "";
        }
        if (vehiclePlate.isEmpty() && requestedDev.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "NO_VEHICLE_DEVICE_ASSIGNED",
                    "message", "Lô hàng " + batchCode + " chưa được gán xe tải lạnh hoặc mã thiết bị IoT nên không thể đồng bộ OTA!"));
        }
        String deviceId = MqttIngestionService.deriveDeviceId(requestedDev, vehiclePlate, batchCode);
        batch.getTransportJourney().put("iot_device_id", deviceId);
        blockchainService.saveFoodBatch(batch);

        Map<String, Object> otaCommand = mqttService.syncDynamicProfileToEsp32(batchCode, categoryCode, vehiclePlate,
                deviceId, batch.getProductName());

        return ResponseEntity.ok(Map.of(
                "status", "OTA_SYNCED",
                "categoryCode", categoryCode,
                "mqttTopic", "smartchain/device/" + deviceId + "/cmd",
                "otaPayload", otaCommand));
    }

    @PostMapping("/iot/scenario/{scenarioMode}")
    public ResponseEntity<?> triggerWokwiDemoScenario(@PathVariable String scenarioMode) {
        SensorTelemetryDto telemetry = mqttService.triggerDemoScenarioNow(scenarioMode);
        return ResponseEntity.ok(Map.of(
                "status", "SCENARIO_ACTIVATED",
                "scenarioMode", scenarioMode.toUpperCase(),
                "telemetry", telemetry));
    }

    @PostMapping("/iot/command")
    public ResponseEntity<?> sendDownlinkRelayCommand(@RequestBody Map<String, String> payload) {
        String deviceId = safeTrim(payload, "deviceId");
        if (deviceId.isEmpty() || "SENSOR-STORAGE-FARM".equalsIgnoreCase(deviceId)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "DEVICE_ID_REQUIRED",
                    "message", "Lô hàng chưa được gán thiết bị IoT hợp lệ (iot_device_id)!"));
        }
        String action = safeTrim(payload, "action", "RELAY_ON").toUpperCase();
        String reason = safeTrim(payload, "reason", "Manual Remote Actuation from Dashboard");

        String cmdJson;
        try {
            Map<String, Object> cmdMap = new LinkedHashMap<>();
            cmdMap.put("command", action);
            cmdMap.put("action", action);
            cmdMap.put("reason", reason);
            cmdMap.put("timestamp", Instant.now().toString());
            cmdJson = objectMapper.writeValueAsString(cmdMap);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body(Map.of("error", "INVALID_COMMAND_PAYLOAD"));
        }
        mqttService.sendDownlinkCommand(deviceId, cmdJson);

        return ResponseEntity.ok(Map.of(
                "status", "COMMAND_DISPATCHED",
                "deviceId", deviceId,
                "action", action,
                "mqttTopic", "smartchain/device/" + deviceId + "/cmd",
                "timestamp", Instant.now().toString()));
    }

    @GetMapping("/telemetry/{batchCode}")
    public ResponseEntity<List<SensorTelemetryDto>> getTelemetryByBatch(@PathVariable String batchCode) {
        return ResponseEntity.ok(cassandraService.getTelemetryByBatch(batchCode));
    }

    @GetMapping("/telemetry/latest/{batchCode}")
    public ResponseEntity<?> getLatestTelemetryByBatch(@PathVariable String batchCode) {
        List<SensorTelemetryDto> list = cassandraService.getTelemetryByBatch(batchCode);
        if (list.isEmpty()) {
            Map<String, Object> emptyRes = new LinkedHashMap<>();
            emptyRes.put("batchCode", batchCode);
            emptyRes.put("hasData", false);
            emptyRes.put("temperature", null);
            emptyRes.put("humidity", null);
            emptyRes.put("gasPpm", null);
            emptyRes.put("message", "Chưa có dữ liệu cảm biến cho lô hàng " + batchCode);
            return ResponseEntity.ok(emptyRes);
        }
        return ResponseEntity.ok(list.get(0));
    }

    @GetMapping("/blockchain/verify/{batchCode}")
    public ResponseEntity<?> verifyBlockchainIntegrity(@PathVariable String batchCode) {
        return ResponseEntity.ok(blockchainService.verifyChainIntegrity(batchCode));
    }

    // Phase 4: Inbound QC Audit & AI TTI Engine
    @GetMapping("/qc/audit/{batchCode}")
    public ResponseEntity<?> auditBatchAtInboundGate(@PathVariable String batchCode) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        StorageProfile profile = profileRepository
                .findById(MqttIngestionService.normalizeCategoryAlias(batch.getCategory())).orElse(null);
        List<SensorTelemetryDto> history = cassandraService.getTelemetryByBatch(batchCode);
        List<String> merkleLeaves = cassandraService.buildMerkleLeavesForBatch(batchCode);
        String merkleRoot = blockchainService.computeMerkleRoot(merkleLeaves);

        Map<String, Object> aiEvaluation = aiService.evaluateBatchFreshnessAndTti(batchCode, profile, history);
        Map<String, Object> chainVerify = blockchainService.verifyChainIntegrity(batchCode);
        boolean chainValid = Boolean.TRUE.equals(chainVerify.get("chainValid"));

        // Kiểm tra Merkle Root thực tế với khối neo dữ liệu chuỗi lạnh trên Sổ cái Blockchain
        List<BlockchainBlock> chainBlocks = blockchainService.getChainByBatch(batchCode);
        Optional<BlockchainBlock> anchoredBlock = chainBlocks.stream()
                .filter(b -> "TRUCK_ARRIVED_AT_SUPERMARKET".equals(b.getEventType())
                        || "COLD_CHAIN_IOT_SYNCED".equals(b.getEventType())
                        || "INBOUND_QC_SMART_CONTRACT_APPROVED".equals(b.getEventType()))
                .reduce((first, second) -> second);
        boolean merkleAnchored = anchoredBlock.isPresent() && !history.isEmpty();
        Boolean merkleValid = merkleAnchored
                ? (chainValid && merkleRoot.equals(anchoredBlock.get().getMerkleRoot()))
                : null;

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("batch", batch);
        res.put("storageProfile", profile);
        res.put("telemetryCount", history.size());
        res.put("merkleRoot", merkleRoot);
        res.put("merkle_root", merkleRoot);
        res.put("merkleAnchored", merkleAnchored);
        res.put("merkle_valid", merkleValid);
        res.put("merkleValid", merkleValid);
        res.put("ttiScore", aiEvaluation.get("ttiFreshnessScore"));
        res.put("freshness_score", aiEvaluation.get("ttiFreshnessScore"));
        res.put("remainingShelfLifeHours", aiEvaluation.get("remainingShelfLifeHours"));
        res.put("remaining_hours", aiEvaluation.get("remainingShelfLifeHours"));
        res.put("recommendation", aiEvaluation.get("qcRecommendation"));
        res.put("breachCount", aiEvaluation.get("breachSamplesCount"));
        res.put("violations_count", aiEvaluation.get("breachSamplesCount"));
        res.put("history", history.stream().limit(25).collect(Collectors.toList()));
        res.put("aiTtiEvaluation", aiEvaluation);
        res.put("recentTelemetry", history.stream().limit(25).collect(Collectors.toList()));
        res.put("blockchainVerification", chainVerify);
        return ResponseEntity.ok(res);
    }

    @PostMapping("/qc/approve/{batchCode}")
    public ResponseEntity<?> approveOrRejectBatchSmartContract(@PathVariable String batchCode,
            @RequestBody Map<String, Object> qcPayload) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        String currentSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if ("CREATED".equals(currentSt) || "ASSIGNED_PENDING".equals(currentSt)
                || "READY_FOR_PICKUP".equals(currentSt) || "IN_TRANSIT".equals(currentSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "BATCH_NOT_ARRIVED_YET",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + currentSt
                            + "] (chưa bàn giao tới cổng kho siêu thị). Vui lòng chờ tài xế hoàn tất chuyến xe trước khi KCS nghiệm thu!"));
        }
        if ("ON_SHELF".equals(currentSt) || "SOLD".equals(currentSt)
                || "QC_ACCEPTED".equals(currentSt) || "QC_REJECTED".equals(currentSt)
                || currentSt.contains("RECALL")) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "BATCH_ALREADY_PROCESSED",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + currentSt
                            + "], không thể ký nghiệm thu lại!"));
        }

        String inspector = safeTrim(qcPayload, "inspector");
        if (inspector.isEmpty()) {
            Authentication qcAuth = SecurityContextHolder.getContext().getAuthentication();
            inspector = isAuthenticated(qcAuth) ? qcAuth.getName() : "KCS Inspector";
        }
        String decision = safeTrim(qcPayload, "decision", "ACCEPTED").toUpperCase();
        boolean accepted;
        if ("ACCEPTED".equals(decision) || "ACCEPT".equals(decision)
                || "APPROVE".equals(decision) || "APPROVED".equals(decision)) {
            accepted = true;
        } else if ("REJECTED".equals(decision) || "REJECT".equals(decision)) {
            accepted = false;
        } else {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_QC_DECISION",
                    "message", "Quyết định kiểm định (decision) chỉ chấp nhận ACCEPTED hoặc REJECTED!"));
        }
        String existingDest = safeTrim(batch.getTransportJourney(), "destination_store");
        String supermarketName = safeTrim(qcPayload, "supermarketName",
                existingDest.isEmpty() ? "Kho Tiếp Nhận Siêu Thị" : existingDest);

        StorageProfile profile = profileRepository
                .findById(MqttIngestionService.normalizeCategoryAlias(batch.getCategory())).orElse(null);
        List<SensorTelemetryDto> history = cassandraService.getTelemetryByBatch(batchCode);
        Map<String, Object> aiEval = aiService.evaluateBatchFreshnessAndTti(batchCode, profile, history);

        if (accepted) {
            if (profile == null) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "MISSING_STORAGE_PROFILE",
                        "message", "Không tìm thấy cấu hình StorageProfile cho danh mục " + batch.getCategory()
                                + " để xác thực ngưỡng TTI!"));
            }
            if (history.isEmpty()) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "MISSING_COLD_CHAIN_TELEMETRY",
                        "message", "Smart Contract từ chối ký duyệt: Lô hàng " + batchCode
                                + " chưa có bất kỳ dữ liệu cảm biến chuỗi lạnh nào (0 mẫu đo)!"));
            }
            Map<String, Object> chainCheck = blockchainService.verifyChainIntegrity(batchCode);
            if (!Boolean.TRUE.equals(chainCheck.get("chainValid"))) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "LEDGER_INTEGRITY_FAILED",
                        "message", "Smart Contract từ chối ký duyệt: Chuỗi khối Blockchain / chữ ký số lô "
                                + batchCode + " không hợp lệ!"));
            }
            List<String> merkleLeaves = cassandraService.buildMerkleLeavesForBatch(batchCode);
            String currentMerkleRoot = blockchainService.computeMerkleRoot(merkleLeaves);
            Optional<BlockchainBlock> anchoredBlock = blockchainService.getChainByBatch(batchCode).stream()
                    .filter(b -> "TRUCK_ARRIVED_AT_SUPERMARKET".equals(b.getEventType())
                            || "COLD_CHAIN_IOT_SYNCED".equals(b.getEventType()))
                    .reduce((first, second) -> second);
            if (anchoredBlock.isEmpty() || !currentMerkleRoot.equals(anchoredBlock.get().getMerkleRoot())) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "MERKLE_INTEGRITY_FAILED",
                        "message", "Smart Contract từ chối ký duyệt: Merkle Root dữ liệu cảm biến không khớp khối neo hành trình xe lạnh!"));
            }
            Object ttiObj = aiEval.get("ttiFreshnessScore");
            if (!(ttiObj instanceof Number ttiVal) || ttiVal.doubleValue() < 50.0) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "SMART_CONTRACT_TTI_BELOW_THRESHOLD",
                        "ttiFreshnessScore", ttiObj,
                        "message", "Smart Contract tự động KHÓA ký duyệt nhập kho: Độ tươi TTI ("
                                + ttiObj + "%) không đạt ngưỡng an toàn 50%! Vui lòng phát lệnh thu hồi."));
            }
        }
        batch.setStatus(accepted ? "QC_ACCEPTED" : "RECALL_PENDING_PRODUCER");

        String microbioResult = qcPayload.containsKey("microbiologicalTest")
                ? String.valueOf(qcPayload.get("microbiologicalTest"))
                : (accepted ? "Đạt chuẩn An toàn Vi sinh & Cảm quan QCVN"
                        : "Không đạt tiêu chuẩn nhập kho (Phát lệnh thu hồi)");

        Map<String, Object> qcRecord = new LinkedHashMap<>();
        qcRecord.put("inspector", inspector);
        qcRecord.put("decision", accepted ? "ACCEPTED" : "REJECTED");
        qcRecord.put("supermarketName", supermarketName);
        if (qcPayload.get("nitratePpm") instanceof Number nPpm) {
            qcRecord.put("nitrateTestPpm", nPpm.doubleValue());
        } else if (qcPayload.get("nitrateTestPpm") instanceof Number nPpm2) {
            qcRecord.put("nitrateTestPpm", nPpm2.doubleValue());
        }
        qcRecord.put("microbiologicalTest", microbioResult);
        qcRecord.put("ttiFreshnessScore", aiEval.get("ttiFreshnessScore"));
        qcRecord.put("remainingShelfLifeHours", aiEval.get("remainingShelfLifeHours"));
        String defaultReason = accepted
                ? "Đạt chuẩn chuỗi lạnh & Merkle Root hợp lệ - Cho phép nhập kho xếp kệ FEFO"
                : "Kiểm định không đạt chuẩn chất lượng / vi phạm an toàn chuỗi lạnh";
        String reason = String
                .valueOf(qcPayload.getOrDefault("reason", qcPayload.getOrDefault("inspectorNotes", defaultReason)))
                .trim();
        if (reason.isEmpty()) {
            reason = defaultReason;
        }
        qcRecord.put("reason", reason);
        qcRecord.put("signedAt", Instant.now().toString());
        batch.setQcInspection(qcRecord);
        if (!accepted) {
            if (batch.getDynamicAttributes() == null) {
                batch.setDynamicAttributes(new LinkedHashMap<>());
            }
            batch.getDynamicAttributes().put("recall_reason", reason);
            List<String> rejectedSerials = new ArrayList<>();
            for (FoodBatchDocument.ItemQrSerial item : batch.getItemQrSerials()) {
                item.setStatus("RECALLED_BLACKLISTED");
                rejectedSerials.add(item.getSerialCode());
            }
            redisService.blacklistRecalledSerials(batchCode, rejectedSerials);
            redisService.removeFromFefoQueue(batch.getCategory(), batchCode);
            neo4jService.executeEmergencyRecall(batchCode, reason);
            for (OrderItem oi : orderItemRepository.findByBatchCode(batchCode)) {
                oi.setStatus("RECALLED_BLACKLISTED");
                orderItemRepository.save(oi);
            }
        }
        blockchainService.saveFoodBatch(batch);

        String resolvedActorRole = String.valueOf(qcPayload.getOrDefault("actorRole", "")).trim().toUpperCase();
        if (resolvedActorRole.isEmpty()) {
            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth != null && auth.getAuthorities() != null) {
                if (auth.getAuthorities().stream()
                        .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()))) {
                    resolvedActorRole = "ADMIN";
                }
            }
        }
        if (resolvedActorRole.isEmpty()) {
            resolvedActorRole = "QC_INSPECTOR";
        }

        List<String> merkleLeaves = cassandraService.buildMerkleLeavesForBatch(batchCode);
        BlockchainBlock qcBlock = blockchainService.mintBlock(
                batchCode,
                accepted ? "INBOUND_QC_SMART_CONTRACT_APPROVED" : "INBOUND_QC_SMART_CONTRACT_REJECTED",
                inspector,
                resolvedActorRole,
                qcRecord,
                merkleLeaves);

        String vehiclePlate = String.valueOf(batch.getTransportJourney().getOrDefault("vehicle_plate", "")).trim();
        if (accepted && !vehiclePlate.isEmpty()) {
            neo4jService.recordTruckDeliveryToStore(batchCode, vehiclePlate, supermarketName);
        }

        // Phát sự kiện đồng bộ toàn hệ thống qua WebSocket để Quản lý Kệ và Nông trại
        // tự động cập nhật ngay
        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", batch.getStatus());
        wsPayload.put("event", accepted ? "QC_APPROVED" : "QC_REJECTED_RECALL_SENT");
        wsPayload.put("decision", accepted ? "ACCEPTED" : "REJECTED");
        wsPayload.put("inspector", inspector);
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        return ResponseEntity.ok(Map.of(
                "batchCode", batchCode,
                "status", batch.getStatus(),
                "accepted", accepted,
                "qcInspection", qcRecord,
                "block", qcBlock));
    }

    @PostMapping("/batches/{batchCode}/confirm-recall")
    public ResponseEntity<?> confirmRecallByProducer(@PathVariable String batchCode,
            @RequestBody(required = false) Map<String, String> body) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        Authentication recallAuth = SecurityContextHolder.getContext().getAuthentication();
        if (hasRole(recallAuth, "PRODUCER") && !isAdmin(recallAuth) && !isProducerOwner(recallAuth, batch)) {
            return ResponseEntity.status(403).body(Map.of(
                    "error", "ACCESS_DENIED",
                    "message", "Bạn không có quyền xác nhận thu hồi cho lô hàng thuộc nông trại khác!"));
        }
        String producerName = safeTrim(body, "producerName",
                batch.getFarmName() != null && !batch.getFarmName().isBlank() ? batch.getFarmName() : "Nông trại gốc");
        String farmNote = safeTrim(body, "note",
                "Nông trại đã xác nhận lệnh thu hồi và tiếp nhận xử lý lô hàng tại gốc.");

        batch.setStatus("RECALLED");
        if (batch.getDynamicAttributes() == null) {
            batch.setDynamicAttributes(new LinkedHashMap<>());
        }
        batch.getDynamicAttributes().put("recall_confirmed_by_farm", true);
        batch.getDynamicAttributes().put("recall_confirmed_at", Instant.now().toString());
        batch.getDynamicAttributes().put("farm_recall_note", farmNote);
        if (batch.getTransportJourney() != null) {
            batch.getTransportJourney().put("status", "RECALLED");
        }

        List<String> recalledSerials = new ArrayList<>();
        for (FoodBatchDocument.ItemQrSerial item : batch.getItemQrSerials()) {
            item.setStatus("RECALLED_BLACKLISTED");
            recalledSerials.add(item.getSerialCode());
        }
        blockchainService.saveFoodBatch(batch);
        redisService.blacklistRecalledSerials(batchCode, recalledSerials);
        redisService.removeFromFefoQueue(batch.getCategory(), batchCode);
        neo4jService.executeEmergencyRecall(batchCode, farmNote);
        for (OrderItem oi : orderItemRepository.findByBatchCode(batchCode)) {
            oi.setStatus("RECALLED_BLACKLISTED");
            orderItemRepository.save(oi);
        }
        blockchainService.removeDriverTripByBatchCode(batchCode);
        try {
            String devId = MqttIngestionService.deriveDeviceId(
                    batch.getTransportJourney() != null
                            ? String.valueOf(batch.getTransportJourney().getOrDefault("iot_device_id", ""))
                            : "",
                    batch.getTransportJourney() != null
                            ? String.valueOf(batch.getTransportJourney().getOrDefault("vehicle_plate", ""))
                            : "",
                    batchCode);
            mqttService.resetEsp32ToStandby(devId, batchCode);
        } catch (Exception ignored) {
        }

        BlockchainBlock block = blockchainService.mintBlock(
                batchCode,
                "CONFIRM_RECALL_ACCEPTED",
                producerName,
                "PRODUCER",
                Map.of(
                        "action", "RECALL_CONFIRMED_BY_FARM",
                        "batchCode", batchCode,
                        "farmName", batch.getFarmName(),
                        "note", farmNote,
                        "confirmedAt", Instant.now().toString()),
                cassandraService.buildMerkleLeavesForBatch(batchCode));

        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", "RECALLED");
        wsPayload.put("event", "RECALL_CONFIRMED_BY_FARM");
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);
        messagingTemplate.convertAndSend("/topic/alerts", Map.of(
                "batchCode", batchCode,
                "breachType", "RECALL_CONFIRMED_BY_FARM (" + farmNote + ")",
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(Map.of(
                "status", "RECALLED",
                "batchCode", batchCode,
                "message", "Nông trại đã xác nhận lệnh thu hồi lô hàng " + batchCode + " thành công!",
                "block", block));
    }

    // Phase 5: Smart Shelf Allocation (Redis ZSET) & POS Checkout (Redlock)
    @PostMapping("/shelf/stock/{batchCode}")
    public ResponseEntity<?> stockBatchOnSmartShelfFefo(@PathVariable String batchCode,
            @RequestBody Map<String, Object> body) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        FoodBatchDocument batch = batchOpt.get();
        String currentSt = batch.getStatus() != null ? batch.getStatus().trim().toUpperCase() : "";
        if (!"QC_ACCEPTED".equals(currentSt) && !"ON_SHELF".equals(currentSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_BATCH_STATE_FOR_SHELF",
                    "message", "Lô hàng " + batchCode + " đang ở trạng thái [" + currentSt
                            + "]. Chỉ các lô hàng đã qua KCS nghiệm thu đạt (QC_ACCEPTED) mới được xếp lên quầy kệ!"));
        }
        String shelfName = String
                .valueOf(body.getOrDefault("shelfName", "Kệ Lạnh Thông Minh FEFO #" + batch.getCategory()));
        String staffName = String
                .valueOf(body.getOrDefault("staffName", body.getOrDefault("operatorName", ""))).trim();
        if (staffName.isEmpty()) {
            Authentication shelfAuth = SecurityContextHolder.getContext().getAuthentication();
            staffName = (shelfAuth != null && shelfAuth.isAuthenticated() && !"anonymousUser".equalsIgnoreCase(shelfAuth.getName()))
                    ? shelfAuth.getName() : "Shelf Operator";
        }
        String actorDisplay = staffName + " (Kệ hàng " + shelfName + ")";

        StorageProfile profile = profileRepository
                .findById(MqttIngestionService.normalizeCategoryAlias(batch.getCategory())).orElse(null);
        List<SensorTelemetryDto> history = cassandraService.getTelemetryByBatch(batchCode);
        Map<String, Object> aiEval = aiService.evaluateBatchFreshnessAndTti(batchCode, profile, history);
        double remHours = aiEval.get("remainingShelfLifeHours") instanceof Number n
                ? n.doubleValue()
                : (profile != null && profile.getBaseShelfLifeHours() != null
                        ? profile.getBaseShelfLifeHours().doubleValue() : 168.0);

        batch.setStatus("ON_SHELF");
        batch.getShelfAllocation().put("shelf_name", shelfName);
        batch.getShelfAllocation().put("staff_name", staffName);
        batch.getShelfAllocation().put("stocked_at", Instant.now().toString());
        batch.getShelfAllocation().put("remaining_hours", remHours);
        List<String> serials = new ArrayList<>();
        for (FoodBatchDocument.ItemQrSerial item : batch.getItemQrSerials()) {
            if ("GENERATED".equals(item.getStatus())) {
                item.setStatus("ON_SHELF");
            }
            serials.add(item.getSerialCode());
        }
        blockchainService.saveFoodBatch(batch);

        // Cập nhật Redis Sorted Set `fefo:shelf:{category}`
        redisService.updateFefoPriorityQueue(batch.getCategory(), batchCode, remHours);

        // Cập nhật Neo4j `(Batch)-[:STOCKED_AT]->(Shelf)`
        neo4jService.recordBatchStockedOnShelf(batchCode, shelfName, serials);

        // Đúc Block #3 trên Sổ cái Blockchain
        BlockchainBlock shelfBlock = blockchainService.mintBlock(
                batchCode,
                "SHELF_STOCKED_FEFO_ACTIVE",
                actorDisplay,
                "SHELF_OPERATOR",
                Map.of(
                        "shelfName", shelfName,
                        "staffName", staffName,
                        "remainingShelfLifeHours", remHours,
                        "unitCount", batch.getUnitCount() != null ? batch.getUnitCount() : serials.size(),
                        "packageCount", batch.getPackageCount() != null ? batch.getPackageCount() : 1,
                        "stockedItemCount", serials.size()),
                cassandraService.buildMerkleLeavesForBatch(batchCode));

        // Phát sự kiện đồng bộ toàn hệ thống qua WebSocket để Quản lý Kệ, POS, Admin tự
        // động cập nhật
        Map<String, Object> wsPayload = new LinkedHashMap<>();
        wsPayload.put("batchCode", batchCode);
        wsPayload.put("status", "ON_SHELF");
        wsPayload.put("shelfName", shelfName);
        wsPayload.put("event", "SHELF_STOCKED");
        wsPayload.put("timestamp", Instant.now().toString());
        messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

        double nominalHoursForShelf = (profile != null && profile.getBaseShelfLifeHours() != null)
                ? profile.getBaseShelfLifeHours().doubleValue()
                : ((profile != null && profile.getShelfLifeDays() != null) ? profile.getShelfLifeDays() * 24.0 : 168.0);
        return ResponseEntity.ok(Map.of(
                "batchCode", batchCode,
                "shelfName", shelfName,
                "remainingShelfLifeHours", remHours,
                "fefoQueueForCategory", redisService.getFefoSortedBatches(batch.getCategory(), nominalHoursForShelf),
                "stockedSerials", serials,
                "block", shelfBlock));
    }

    private Map<String, List<Map<String, Object>>> buildProfileAwareFefoQueues() {
        Map<String, List<Map<String, Object>>> raw = redisService.getAllFefoQueues();
        Map<String, StorageProfile> profMap = profileRepository.findAll().stream()
                .collect(Collectors.toMap(p -> p.getCategoryCode().toUpperCase(), p -> p, (a, b) -> a));
        if (raw.isEmpty()) {
            for (FoodBatchDocument b : blockchainService.findAllBatches()) {
                if ("ON_SHELF".equalsIgnoreCase(b.getStatus())) {
                    String cat = MqttIngestionService.normalizeCategoryAlias(b.getCategory());
                    StorageProfile prof = profMap.get(cat);
                    double remH = (b.getShelfAllocation() != null && b.getShelfAllocation().get("remaining_hours") instanceof Number rh)
                            ? rh.doubleValue()
                            : (prof != null && prof.getBaseShelfLifeHours() != null ? prof.getBaseShelfLifeHours().doubleValue() : 168.0);
                    redisService.updateFefoPriorityQueue(cat, b.getBatchCode(), remH);
                }
            }
            raw = redisService.getAllFefoQueues();
        }
        Map<String, List<Map<String, Object>>> enriched = new LinkedHashMap<>();
        for (Map.Entry<String, List<Map<String, Object>>> entry : raw.entrySet()) {
            String key = entry.getKey();
            String cat = MqttIngestionService.normalizeCategoryAlias(key.replace("fefo:shelf:", ""));
            StorageProfile prof = profMap.get(cat);
            double nominalHours = (prof != null && prof.getBaseShelfLifeHours() != null)
                    ? prof.getBaseShelfLifeHours().doubleValue()
                    : ((prof != null && prof.getShelfLifeDays() != null) ? prof.getShelfLifeDays() * 24.0 : 0.0);
            enriched.put(key, redisService.getFefoSortedBatches(cat, nominalHours));
        }
        return enriched;
    }

    @GetMapping("/shelf/fefo")
    public ResponseEntity<Map<String, List<Map<String, Object>>>> getAllFefoShelfQueues() {
        return ResponseEntity.ok(buildProfileAwareFefoQueues());
    }

    @PostMapping("/pos/checkout")
    public ResponseEntity<?> posCheckoutItemWithRedlock(@RequestBody Map<String, String> body) {
        String serialCode = safeTrim(body, "serialCode");
        if (serialCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "success", false,
                    "httpStatus", 400,
                    "error", "SERIAL_CODE_REQUIRED",
                    "message", "Vui lòng nhập hoặc quét mã tem sản phẩm (QR-ITEM-...)!"));
        }
        String cashierId = safeTrim(body, "cashierId");
        if (cashierId.isEmpty()) {
            Authentication posAuth = SecurityContextHolder.getContext().getAuthentication();
            cashierId = isAuthenticated(posAuth) ? posAuth.getName() : "CASHIER";
        }
        if (cashierId.length() > 100) {
            cashierId = cashierId.substring(0, 100);
        }

        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByQrOrSerial(serialCode);
        Optional<FoodBatchDocument.ItemQrSerial> itemOpt = batchOpt
                .flatMap(b -> b.getItemQrSerials() != null ? b.getItemQrSerials().stream()
                        .filter(it -> serialCode.equalsIgnoreCase(it.getSerialCode())).findFirst() : Optional.empty())
                .or(() -> blockchainService.findItemSerial(serialCode));
        if (batchOpt.isEmpty() && itemOpt.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of(
                    "success", false,
                    "httpStatus", 404,
                    "fraudDetected", false,
                    "error", "ITEM_NOT_FOUND",
                    "serialCode", serialCode,
                    "message", "Không tìm thấy mã tem sản phẩm '" + serialCode + "' trong cơ sở dữ liệu!"));
        }
        // Chặn quét Mã Lô Tổng (LOT-...) tại quầy thu ngân bán lẻ POS
        if (itemOpt.isEmpty()) {
            String detectedBatch = batchOpt.map(FoodBatchDocument::getBatchCode).orElse(serialCode);
            return ResponseEntity.status(400).body(Map.of(
                    "success", false,
                    "httpStatus", 400,
                    "fraudDetected", false,
                    "error", "MASTER_BATCH_QR_NOT_FOR_RETAIL_POS",
                    "serialCode", serialCode,
                    "batchCode", detectedBatch,
                    "message", "Mã '" + serialCode
                            + "' là Mã Lô Tổng (Master Batch QR), không phải tem bán lẻ! Vui lòng quét mã Tem Đơn Vị (QR-ITEM-...) trên từng khay/gói sản phẩm để thanh toán tại POS."));
        }
        String batchCode = batchOpt.map(FoodBatchDocument::getBatchCode)
                .orElseGet(() -> itemOpt.map(FoodBatchDocument.ItemQrSerial::getBatchCode).orElse(""));
        String productName = batchOpt.map(FoodBatchDocument::getProductName).orElse("Sản phẩm Siêu thị");
        String categoryCode = batchOpt.map(FoodBatchDocument::getCategory).orElse("VEG_FRUIT");
        double defaultCatPrice = resolveDefaultCategoryPrice(categoryCode);
        double originalPrice = batchOpt.map(FoodBatchDocument::getUnitPrice)
                .filter(p -> p != null && p > 0)
                .orElseGet(() -> itemOpt.map(FoodBatchDocument.ItemQrSerial::getPrice)
                        .filter(p -> p != null && p > 0)
                        .orElse(defaultCatPrice));
        StorageProfile posProfile = profileRepository.findById(MqttIngestionService.normalizeCategoryAlias(categoryCode)).orElse(null);
        List<SensorTelemetryDto> posTelemetry = cassandraService.getTelemetryByBatch(batchCode);
        Map<String, Object> posAiEval = aiService.evaluateBatchFreshnessAndTti(batchCode, posProfile, posTelemetry);
        Object ttiScoreObj = posAiEval.get("ttiFreshnessScore");
        double discountPercent = posAiEval.get("suggestedDiscountPercent") instanceof Number dn ? dn.doubleValue() : 0.0;
        double price = (discountPercent > 0 && discountPercent < 100.0)
                ? Math.round(originalPrice * (1.0 - discountPercent / 100.0))
                : originalPrice;
        double itemWeightKg = batchOpt.map(FoodBatchDocument::getUnitWeightKg)
                .filter(w -> w != null && w > 0)
                .orElseGet(() -> itemOpt.map(FoodBatchDocument.ItemQrSerial::getWeightKg)
                        .filter(w -> w != null && w > 0)
                        .orElse(0.5));

        boolean recalledInDb = batchOpt.map(b -> {
            String st = b.getStatus() != null ? b.getStatus().toUpperCase() : "";
            return st.contains("RECALL") || "QC_REJECTED".equals(st);
        }).orElse(false) || itemOpt.map(it -> {
            String ist = it.getStatus() != null ? it.getStatus().toUpperCase() : "";
            return ist.contains("RECALL") || ist.contains("BLACKLIST");
        }).orElse(false);

        if (recalledInDb) {
            redisService.blacklistRecalledSerials(batchCode, List.of(serialCode));
            Map<String, Object> recallBlockRes = new LinkedHashMap<>();
            recallBlockRes.put("success", false);
            recallBlockRes.put("httpStatus", 403);
            recallBlockRes.put("fraudDetected", true);
            recallBlockRes.put("error", "RECALLED_ITEM_POS_LOCKED");
            recallBlockRes.put("serialCode", serialCode);
            recallBlockRes.put("batchCode", batchCode);
            recallBlockRes.put("message", "KHẨN CẤP: Sản phẩm '" + serialCode + "' thuộc lô thu hồi " + batchCode + ". POS ĐÃ KHÓA THANH TOÁN!");
            messagingTemplate.convertAndSend("/topic/pos-alerts", recallBlockRes);
            return ResponseEntity.status(403).body(recallBlockRes);
        }

        if (ttiScoreObj instanceof Number ttiVal && ttiVal.doubleValue() < 50.0) {
            Map<String, Object> spoiledRes = new LinkedHashMap<>();
            spoiledRes.put("success", false);
            spoiledRes.put("httpStatus", 422);
            spoiledRes.put("fraudDetected", true);
            spoiledRes.put("error", "TTI_SPOILED_REJECTED");
            spoiledRes.put("serialCode", serialCode);
            spoiledRes.put("batchCode", batchCode);
            spoiledRes.put("ttiFreshnessScore", ttiVal.doubleValue());
            spoiledRes.put("message", "Cảnh báo AI TTI (" + ttiVal.doubleValue()
                    + "% < 50%): Thực phẩm đã suy giảm chất lượng dưới ngưỡng an toàn! Quầy POS TỪ CHỐI bán hàng.");
            messagingTemplate.convertAndSend("/topic/pos-alerts", spoiledRes);
            return ResponseEntity.status(422).body(spoiledRes);
        }

        boolean soldInOrderTable = orderItemRepository.findBySerialCode(serialCode)
                .map(oi -> {
                    String st = oi.getStatus() != null ? oi.getStatus().toUpperCase() : "";
                    return st.contains("SOLD") || st.contains("VOID");
                }).orElse(false);
        boolean soldInDb = itemOpt.map(it -> {
            String ist = it.getStatus() != null ? it.getStatus().toUpperCase() : "";
            return ist.contains("SOLD") || ist.contains("VOID");
        }).orElse(false) || soldInOrderTable;

        if (soldInDb) {
            redisService.hydratePersistedSerials(List.of(serialCode), Collections.emptyList());
            Map<String, Object> alreadySoldRes = new LinkedHashMap<>();
            alreadySoldRes.put("success", false);
            alreadySoldRes.put("httpStatus", 409);
            alreadySoldRes.put("fraudDetected", true);
            alreadySoldRes.put("error", "ALREADY_SOLD");
            alreadySoldRes.put("serialCode", serialCode);
            alreadySoldRes.put("batchCode", batchCode);
            alreadySoldRes.put("message", "Cảnh báo: Tem sản phẩm '" + serialCode + "' đã được thanh toán và vô hiệu hóa (SOLD_SEAL_VOID) trước đó!");
            messagingTemplate.convertAndSend("/topic/pos-alerts", alreadySoldRes);
            return ResponseEntity.status(409).body(alreadySoldRes);
        }

        // Khóa chặt quy trình nghiệp vụ: Chỉ cho phép POS thanh toán lô hàng ON_SHELF / STOCKED_SHELF / SOLD (còn tem)
        if (batchOpt.isPresent()) {
            String bSt = batchOpt.get().getStatus() != null ? batchOpt.get().getStatus().trim().toUpperCase() : "";
            if (!"ON_SHELF".equals(bSt) && !"STOCKED_SHELF".equals(bSt) && !"SOLD".equals(bSt)) {
                return ResponseEntity.status(400).body(Map.of(
                        "success", false,
                        "httpStatus", 400,
                        "fraudDetected", false,
                        "error", "BATCH_NOT_ON_SHELF",
                        "serialCode", serialCode,
                        "batchCode", batchCode,
                        "message", "Sản phẩm thuộc lô hàng " + batchCode + " hiện đang ở trạng thái [" + bSt
                                + "], chưa được xếp lên quầy kệ siêu thị (ON_SHELF) nên chưa thể quét thanh toán tại quầy POS!"));
            }
        }

        // Giai đoạn 1 Redlock: Khóa phân tán và kiểm tra trạng thái Redis mà CHƯA ghi pos:sold_qrs
        Map<String, Object> lockCheck = redisService.acquirePosLockAndCheckState(serialCode, batchCode, cashierId);
        if (!Boolean.TRUE.equals(lockCheck.get("success"))) {
            int lockHttp = (int) lockCheck.getOrDefault("httpStatus", 409);
            messagingTemplate.convertAndSend("/topic/pos-alerts", lockCheck);
            return ResponseEntity.status(lockHttp).body(lockCheck);
        }

        Map<String, Object> posResult = new LinkedHashMap<>();
        try {
            Instant soldNow = Instant.now();

            // 1. Lưu hóa đơn vào MySQL trước
            OrderItem orderItem = orderItemRepository.findBySerialCode(serialCode)
                    .orElseGet(() -> new OrderItem(
                            UUID.randomUUID().toString(),
                            serialCode,
                            batchCode,
                            categoryCode,
                            productName,
                            itemWeightKg,
                            price,
                            "SOLD_SEAL_VOID"));
            orderItem.setPrice(price);
            orderItem.setStatus("SOLD_SEAL_VOID");
            orderItem.setCashierId(cashierId);
            orderItem.setSoldAt(soldNow);
            orderItemRepository.save(orderItem);

            // 2. Cập nhật trực tiếp trên đúng instance batchOpt trong MongoDB (tránh Reference Aliasing)
            boolean[] allSoldHolder = new boolean[] { false };
            FoodBatchDocument.ItemQrSerial updatedItem = null;
            if (batchOpt.isPresent()) {
                FoodBatchDocument b = batchOpt.get();
                if (b.getItemQrSerials() != null) {
                    for (FoodBatchDocument.ItemQrSerial it : b.getItemQrSerials()) {
                        if (serialCode.equalsIgnoreCase(it.getSerialCode())) {
                            it.setStatus("SOLD_SEAL_VOID");
                            it.setPrice(price);
                            it.setSoldAt(soldNow);
                            updatedItem = it;
                            break;
                        }
                    }
                    long unsold = b.getItemQrSerials().stream()
                            .filter(it -> !"SOLD_SEAL_VOID".equalsIgnoreCase(it.getStatus())
                                    && !"VOID".equalsIgnoreCase(it.getStatus())
                                    && !"RECALLED_BLACKLISTED".equalsIgnoreCase(it.getStatus()))
                            .count();
                    long soldCount = b.getItemQrSerials().stream()
                            .filter(it -> "SOLD_SEAL_VOID".equalsIgnoreCase(it.getStatus())
                                    || "VOID".equalsIgnoreCase(it.getStatus()))
                            .count();
                    int declaredUnits = b.getUnitCount() != null && b.getUnitCount() > 0
                            ? b.getUnitCount()
                            : b.getItemQrSerials().size();
                    if ((unsold == 0 && !b.getItemQrSerials().isEmpty())
                            || (declaredUnits > 0 && soldCount >= declaredUnits)) {
                        b.setStatus("SOLD");
                        allSoldHolder[0] = true;
                        redisService.removeFromFefoQueue(b.getCategory(), b.getBatchCode());
                    }
                }
                blockchainService.saveFoodBatch(b);
            }

            // 3. Chốt trạng thái SOLD_SEAL_VOID & biên lai vào Redis sau khi MySQL & MongoDB đã bền vững
            posResult.putAll(redisService.commitPosCheckoutToRedis(serialCode, batchCode, productName, price, cashierId));
            if (updatedItem != null) {
                posResult.put("item", updatedItem);
            }
            posResult.put("originalPriceVnd", originalPrice);
            posResult.put("discountPercent", discountPercent);
            posResult.put("finalPriceVnd", price);

            @SuppressWarnings("unchecked")
            Map<String, Object> receipt = (Map<String, Object>) posResult.get("receipt");
            String receiptId = receipt != null ? String.valueOf(receipt.get("receiptId")) : ("POS-" + System.currentTimeMillis());

            neo4jService.recordPosCheckoutItem(batchCode, serialCode, receiptId);

            BlockchainBlock posBlock = blockchainService.mintBlock(
                    batchCode,
                    "POS_ITEM_SOLD_SEAL_VOID",
                    "Quầy Thu Ngân " + cashierId,
                    "CASHIER",
                    Map.of("serialCode", serialCode, "receiptId", receiptId, "priceVnd", price, "sealStatus", "VOID"),
                    List.of("POS_SOLD|" + serialCode + "|" + receiptId));
            posResult.put("block", posBlock);
            posResult.put("isBatchSoldOut", allSoldHolder[0]);

            Map<String, Object> wsPayload = new LinkedHashMap<>();
            wsPayload.put("batchCode", batchCode);
            wsPayload.put("serialCode", serialCode);
            wsPayload.put("status", allSoldHolder[0] ? "SOLD" : "ON_SHELF");
            wsPayload.put("event", allSoldHolder[0] ? "BATCH_SOLD_OUT" : "POS_ITEM_SOLD");
            wsPayload.put("isSoldOut", allSoldHolder[0]);
            wsPayload.put("timestamp", Instant.now().toString());
            messagingTemplate.convertAndSend("/topic/batch-status", wsPayload);

            return ResponseEntity.status(200).body(posResult);
        } finally {
            redisService.releasePosCheckoutLock(serialCode);
        }
    }

    @GetMapping("/pos/receipts")
    public ResponseEntity<List<Map<String, Object>>> getPosReceipts() {
        List<OrderItem> items = orderItemRepository.findAll();
        Map<String, FoodBatchDocument> batchMap = blockchainService.findAllBatches().stream()
                .filter(b -> b.getBatchCode() != null)
                .collect(Collectors.toMap(b -> b.getBatchCode().toUpperCase(), b -> b, (a, b) -> a));
        List<Map<String, Object>> result = items.stream()
                .sorted(Comparator.comparing(OrderItem::getSoldAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(50)
                .map(o -> {
                    FoodBatchDocument batch = o.getBatchCode() != null
                            ? batchMap.get(o.getBatchCode().toUpperCase())
                            : null;
                    if (batch != null) {
                        if (batch.getShelfAllocation() != null && batch.getShelfAllocation().get("shelf_name") != null) {
                            o.setShelfSection(String.valueOf(batch.getShelfAllocation().get("shelf_name")));
                        }
                        Object remObj = batch.getShelfAllocation() != null
                                ? batch.getShelfAllocation().get("remaining_hours")
                                : null;
                        if (remObj == null && batch.getQcInspection() != null) {
                            remObj = batch.getQcInspection().get("remainingShelfLifeHours");
                        }
                        if (remObj instanceof Number rn) {
                            o.setRemainingShelfLifeHours(rn.doubleValue());
                        }
                    }
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", o.getItemId());
                    m.put("serialCode", o.getSerialCode());
                    m.put("batchCode", o.getBatchCode());
                    m.put("categoryCode", o.getCategoryCode());
                    m.put("productName", o.getProductName());
                    m.put("weightKg", o.getWeightKg());
                    m.put("priceVnd", o.getPrice());
                    m.put("finalPrice", o.getPrice());
                    m.put("status", o.getStatus());
                    m.put("cashierId", o.getCashierId());
                    m.put("soldAt", o.getSoldAt() != null ? o.getSoldAt().toString() : null);
                    m.put("shelfSection", o.getShelfSection());
                    m.put("remainingShelfLifeHours", o.getRemainingShelfLifeHours());
                    return m;
                })
                .collect(Collectors.toList());
        return ResponseEntity.ok(result);
    }

    private boolean canAccessConsumerHistory(String targetUsername) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || "anonymousUser".equalsIgnoreCase(auth.getName())) {
            return false;
        }
        boolean isAdmin = auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        return isAdmin || (targetUsername != null && targetUsername.trim().equalsIgnoreCase(auth.getName()));
    }

    @GetMapping("/consumer/history/{username}")
    public ResponseEntity<Map<String, Object>> getConsumerHistory(@PathVariable String username) {
        if (!canAccessConsumerHistory(username)) {
            return ResponseEntity.status(403).body(Map.of("error", "FORBIDDEN_RBAC"));
        }
        List<Map<String, Object>> rawItems = blockchainService.getConsumerHistory(username);
        List<Map<String, Object>> enriched = new ArrayList<>();
        for (Map<String, Object> item : rawItems) {
            Map<String, Object> copy = new LinkedHashMap<>(item);
            String bCode = String.valueOf(copy.getOrDefault("batchCode", "")).trim();
            if (!bCode.isEmpty()) {
                blockchainService.findBatchByCode(bCode).ifPresent(b -> {
                    copy.put("status", b.getStatus());
                    copy.put("productName", b.getProductName());
                    copy.put("farmName", b.getFarmName());
                    copy.put("unitPrice", b.getUnitPrice());
                    boolean isRec = b.getStatus() != null && (b.getStatus().toUpperCase().contains("RECALL")
                            || "QC_REJECTED".equalsIgnoreCase(b.getStatus()));
                    copy.put("emergencyRecalled", isRec);
                });
            }
            enriched.add(copy);
        }
        return ResponseEntity.ok(Map.of(
                "username", username,
                "points", enriched.size() * 10,
                "items", enriched,
                "history", enriched));
    }

    @PostMapping("/consumer/history/{username}")
    public ResponseEntity<Map<String, Object>> saveConsumerHistory(@PathVariable String username,
            @RequestBody Map<String, Object> record) {
        if (!canAccessConsumerHistory(username)) {
            return ResponseEntity.status(403).body(Map.of("error", "FORBIDDEN_RBAC"));
        }
        String bCode = safeTrimFirst(record, "", "batchCode", "scannedCode");
        if (bCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng hoặc mã QR hợp lệ để lưu vào Sổ tay!"));
        }
        Optional<FoodBatchDocument> found = blockchainService.findBatchByQrOrSerial(bCode);
        if (found.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of(
                    "error", "BATCH_NOT_FOUND",
                    "message", "Không tìm thấy mã sản phẩm/lô hàng '" + bCode + "' trong hệ thống!"));
        }
        String bSt = found.get().getStatus() != null ? found.get().getStatus().trim().toUpperCase() : "";
        if (!"ON_SHELF".equals(bSt) && !"SOLD".equals(bSt)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_NOT_ELIGIBLE_FOR_BOOKMARK",
                    "message", "Lô hàng " + found.get().getBatchCode() + " đang ở trạng thái [" + bSt
                            + "], không thể lưu vào Sổ tay tích điểm người tiêu dùng!"));
        }
        return ResponseEntity.ok(blockchainService.saveConsumerHistoryItem(username, record));
    }

    @DeleteMapping("/consumer/history/{username}/{batchCode}")
    public ResponseEntity<Map<String, Object>> removeConsumerHistoryItem(@PathVariable String username,
            @PathVariable String batchCode) {
        if (!canAccessConsumerHistory(username)) {
            return ResponseEntity.status(403).body(Map.of("error", "FORBIDDEN_RBAC"));
        }
        return ResponseEntity.ok(blockchainService.removeConsumerHistoryItem(username, batchCode));
    }

    @DeleteMapping("/consumer/history/{username}")
    public ResponseEntity<Map<String, Object>> clearConsumerHistory(@PathVariable String username) {
        if (!canAccessConsumerHistory(username)) {
            return ResponseEntity.status(403).body(Map.of("error", "FORBIDDEN_RBAC"));
        }
        return ResponseEntity.ok(blockchainService.clearConsumerHistory(username));
    }

    // Phase 6: Consumer Traceability & Neo4j Emergency Recall
    @GetMapping("/trace/{code}")
    public ResponseEntity<?> traceProductByQrOrSerial(@PathVariable String code,
            @RequestParam(value = "readonly", required = false) Boolean readonly,
            HttpServletRequest request) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByQrOrSerial(code);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of(
                    "found", false,
                    "code", code,
                    "message", "Không tìm thấy Lô hàng hoặc Mã QR sản phẩm trong hệ thống!"));
        }

        FoodBatchDocument batch = batchOpt.get();
        String batchCode = batch.getBatchCode();
        String batchStUpper = batch.getStatus() != null ? batch.getStatus().toUpperCase() : "";

        Authentication traceAuth = SecurityContextHolder.getContext().getAuthentication();
        boolean hasEnterpriseRole = isAuthenticated(traceAuth) && (isAdmin(traceAuth)
                || hasRole(traceAuth, "PRODUCER") || hasRole(traceAuth, "LOGISTICS_DRIVER")
                || hasRole(traceAuth, "QC_INSPECTOR") || hasRole(traceAuth, "SHELF_OPERATOR")
                || hasRole(traceAuth, "CASHIER"));
        boolean isPublicVisible = "ON_SHELF".equals(batchStUpper) || "SOLD".equals(batchStUpper)
                || batchStUpper.contains("RECALL") || "QC_REJECTED".equals(batchStUpper);
        if (!hasEnterpriseRole && !isPublicVisible) {
            return ResponseEntity.status(403).body(Map.of(
                    "found", false,
                    "code", code,
                    "error", "BATCH_NOT_PUBLIC_YET",
                    "message", "Sản phẩm thuộc lô nội bộ chưa xuất bán ra quầy siêu thị!"));
        }

        StorageProfile profile = profileRepository
                .findById(MqttIngestionService.normalizeCategoryAlias(batch.getCategory())).orElse(null);
        List<SensorTelemetryDto> telemetry = cassandraService.getTelemetryByBatch(batchCode);
        Map<String, Object> aiEval = aiService.evaluateBatchFreshnessAndTti(batchCode, profile, telemetry);
        List<BlockchainBlock> chain = blockchainService.getChainByBatch(batchCode);
        Map<String, Object> chainVerify = blockchainService.verifyChainIntegrity(batchCode);

        Optional<FoodBatchDocument.ItemQrSerial> itemOpt = batch.getItemQrSerials() != null
                ? batch.getItemQrSerials().stream()
                        .filter(it -> code.equalsIgnoreCase(it.getSerialCode()))
                        .findFirst()
                : Optional.empty();
        boolean isSold = redisService.isSerialSold(code)
                || itemOpt.map(it -> {
                    String ist = it.getStatus() != null ? it.getStatus().toUpperCase() : "";
                    return ist.contains("SOLD") || ist.contains("VOID");
                }).orElse(false)
                || orderItemRepository.findBySerialCode(code)
                        .map(oi -> oi.getStatus() != null && (oi.getStatus().toUpperCase().contains("SOLD")
                                || oi.getStatus().toUpperCase().contains("VOID")))
                        .orElse(false);
        boolean isRecalled = redisService.isSerialRecalled(code)
                || batchStUpper.contains("RECALL")
                || "QC_REJECTED".equals(batchStUpper)
                || itemOpt.map(it -> {
                    String ist = it.getStatus() != null ? it.getStatus().toUpperCase() : "";
                    return ist.contains("RECALL") || ist.contains("BLACKLIST");
                }).orElse(false);

        boolean shouldRecordScan = !Boolean.TRUE.equals(readonly) && !hasEnterpriseRole;
        int scanCount;
        if (itemOpt.isPresent()) {
            FoodBatchDocument.ItemQrSerial itm = itemOpt.get();
            if (shouldRecordScan) {
                itm.setScanCount(itm.getScanCount() + 1);
                itm.setLastScannedAt(Instant.now());
            }
            scanCount = itm.getScanCount();
        } else {
            Object currentBCount = batch.getDynamicAttributes().get("batchScanCount");
            int curVal = currentBCount instanceof Number n ? n.intValue() : 0;
            if (shouldRecordScan) {
                curVal++;
                batch.getDynamicAttributes().put("batchScanCount", curVal);
            }
            scanCount = curVal;
        }

        if (shouldRecordScan) {
            String ua = request != null ? request.getHeader("User-Agent") : "";
            String device = "Trình duyệt Máy tính";
            if (ua != null) {
                if (ua.contains("iPhone")) device = "Apple iPhone (iOS Safari)";
                else if (ua.contains("iPad")) device = "Apple iPad (iPadOS)";
                else if (ua.contains("Android")) device = "Smartphone Android (Mobile)";
                else if (ua.contains("Mobile")) device = "Thiết bị Di động";
                else if (ua.contains("Macintosh")) device = "Apple Mac (macOS)";
                else if (ua.contains("Windows")) device = "Máy tính Windows";
            }
            String clientIp = request != null ? request.getRemoteAddr() : "127.0.0.1";
            if (request != null && request.getHeader("X-Forwarded-For") != null) {
                clientIp = request.getHeader("X-Forwarded-For").split(",")[0].trim();
            }

            Map<String, Object> scanRecord = new LinkedHashMap<>();
            scanRecord.put("scannedCode", code);
            scanRecord.put("batchCode", batchCode);
            scanRecord.put("timestamp", Instant.now().toString());
            scanRecord.put("clientIp", clientIp);
            scanRecord.put("device", device);
            scanRecord.put("scanCount", scanCount);
            scanRecord.put("statusAtScan",
                    isSold ? "SEAL_VOID" : (itemOpt.isPresent() ? itemOpt.get().getStatus() : "ACTIVE"));
            scanRecord.put("isWarning", isSold);
            batch.getScanHistory().add(0, scanRecord);
            if (batch.getScanHistory().size() > 100) {
                batch.setScanHistory(new ArrayList<>(batch.getScanHistory().subList(0, 100)));
            }
            blockchainService.saveFoodBatch(batch);
        }

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("found", true);
        res.put("scannedCode", code);
        res.put("scanType", itemOpt.isPresent() ? "ITEM_UNIT_QR" : "MASTER_BATCH_QR");
        res.put("itemUnit", itemOpt.orElse(null));
        res.put("sealVoidAlreadySold", isSold);
        res.put("emergencyRecalled", isRecalled);
        res.put("scanCount", scanCount);
        res.put("scanHistory", batch.getScanHistory());
        res.put("batch", batch);
        res.put("storageProfile", profile);
        res.put("aiFreshnessEvaluation", aiEval);
        res.put("coldChainTelemetry", telemetry.stream().limit(30).collect(Collectors.toList()));
        res.put("blockchainLedger", chain);
        res.put("blockchainVerification", chainVerify);
        res.put("neo4jGraph", neo4jService.getBatchLineageSubgraph(batchCode));
        return ResponseEntity.ok(res);
    }

    @GetMapping("/batches/{batchCode}/scan-history")
    public ResponseEntity<?> getBatchScanHistory(@PathVariable String batchCode) {
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        return batchOpt
                .map(b -> ResponseEntity.ok(b.getScanHistory()))
                .orElse(ResponseEntity.ok(Collections.emptyList()));
    }

    @PostMapping({ "/recall", "/admin/recall" })
    public ResponseEntity<?> triggerEmergencyRecallNeo4j(@RequestBody Map<String, String> body) {
        String batchCode = safeTrim(body, "batchCode");
        if (batchCode.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "BATCH_CODE_REQUIRED",
                    "message", "Vui lòng cung cấp mã lô hàng cần thu hồi khẩn cấp!"));
        }
        Optional<FoodBatchDocument> batchOpt = blockchainService.findBatchByCode(batchCode);
        if (batchOpt.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of(
                    "error", "BATCH_NOT_FOUND",
                    "message", "Không tìm thấy lô hàng " + batchCode + " trong hệ thống để phát lệnh thu hồi!"));
        }
        FoodBatchDocument b = batchOpt.get();
        String existingSt = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
        if ("RECALLED".equals(existingSt) || "RECALLED_BLACKLISTED".equals(existingSt)) {
            return ResponseEntity.status(409).body(Map.of(
                    "error", "ALREADY_RECALLED",
                    "batchCode", batchCode,
                    "message", "Lô hàng " + batchCode + " đã được thu hồi trước đó!"));
        }
        String reason = safeTrim(body, "reason",
                "Phát hiện vi phạm chuỗi lạnh / Cảnh báo An toàn Thực phẩm khẩn cấp");
        Authentication recallAuth = SecurityContextHolder.getContext().getAuthentication();
        String actorName = safeTrimFirst(body,
                isAuthenticated(recallAuth) ? recallAuth.getName() : "Trung Tâm Kiểm Soát An Toàn Thực Phẩm (Admin/QC)",
                "actorName", "inspector");
        String actorRole = resolveCallerRole(recallAuth, "ADMIN");

        Map<String, Object> neo4jRecallReport = neo4jService.executeEmergencyRecall(batchCode, reason);

        @SuppressWarnings("unchecked")
        List<String> serials = new ArrayList<>((List<String>) neo4jRecallReport.getOrDefault("affectedItemSerials",
                Collections.emptyList()));

        b.setStatus("RECALLED");
        if (b.getDynamicAttributes() == null) {
            b.setDynamicAttributes(new LinkedHashMap<>());
        }
        b.getDynamicAttributes().put("recall_reason", reason);
        if (b.getTransportJourney() != null) {
            b.getTransportJourney().put("status", "RECALLED");
        }
        for (FoodBatchDocument.ItemQrSerial item : b.getItemQrSerials()) {
            item.setStatus("RECALLED_BLACKLISTED");
            if (!serials.contains(item.getSerialCode())) {
                serials.add(item.getSerialCode());
            }
        }
        blockchainService.saveFoodBatch(b);
        redisService.removeFromFefoQueue(b.getCategory(), b.getBatchCode());
        try {
            String devId = MqttIngestionService.deriveDeviceId(
                    safeTrim(b.getTransportJourney(), "iot_device_id"),
                    safeTrim(b.getTransportJourney(), "vehicle_plate"),
                    batchCode);
            mqttService.resetEsp32ToStandby(devId, batchCode);
        } catch (Exception ignored) {
        }

        for (OrderItem oi : orderItemRepository.findByBatchCode(batchCode)) {
            oi.setStatus("RECALLED_BLACKLISTED");
            orderItemRepository.save(oi);
        }
        blockchainService.removeDriverTripByBatchCode(batchCode);

        redisService.blacklistRecalledSerials(batchCode, serials);

        BlockchainBlock recallBlock = blockchainService.mintBlock(
                batchCode,
                "EMERGENCY_RECALL_ISSUED",
                actorName,
                actorRole,
                Map.of("reason", reason, "blacklistedItemCount", serials.size(), "neo4jExecTimeSec",
                        neo4jRecallReport.get("executionTimeSeconds")),
                List.of("RECALL|" + batchCode + "|" + reason));

        double execSec = neo4jRecallReport.get("executionTimeSeconds") instanceof Number n ? n.doubleValue() : 0.0;
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", "EMERGENCY_RECALL_COMPLETED");
        response.put("executionTimeSeconds", execSec);
        response.put("executionTimeMs", Math.round(execSec * 1000.0 * 100.0) / 100.0);
        response.put("affectedStores", neo4jRecallReport.get("affectedSupermarkets"));
        response.put("neo4jRecallReport", neo4jRecallReport);
        response.put("redisBlacklistedSerials", serials);
        response.put("block", recallBlock);

        messagingTemplate.convertAndSend("/topic/alerts", Map.of(
                "batchCode", batchCode,
                "breachType", "EMERGENCY_RECALL (" + reason + ")",
                "timestamp", Instant.now().toString()));

        // Phát sự kiện đồng bộ toàn hệ thống qua WebSocket để mọi trang (Admin, Shelf,
        // POS, Consumer) lập tức khóa hàng thu hồi
        messagingTemplate.convertAndSend("/topic/batch-status", Map.of(
                "batchCode", batchCode,
                "status", "RECALLED",
                "event", "EMERGENCY_RECALL",
                "reason", reason,
                "timestamp", Instant.now().toString()));

        return ResponseEntity.ok(response);
    }

    // Polyglot Overview & Metric APIs
    @GetMapping("/nosql/overview")
    public ResponseEntity<Map<String, Object>> getPolyglotNoSqlOverview() {
        Map<String, Object> res = new LinkedHashMap<>();

        boolean mysqlLive = false;
        String dbProduct = "H2 Embedded";
        try (Connection conn = dataSource.getConnection()) {
            dbProduct = conn.getMetaData().getDatabaseProductName();
            mysqlLive = dbProduct != null && dbProduct.toLowerCase().contains("mysql");
        } catch (Exception ignored) {
        }

        // 1. MySQL Relational (Config & RBAC)
        Map<String, Object> mysqlOverview = new LinkedHashMap<>();
        mysqlOverview.put("liveConnected", mysqlLive);
        mysqlOverview.put("mode", mysqlLive ? "LIVE" : "H2_FALLBACK");
        mysqlOverview.put("databaseProduct", dbProduct);
        mysqlOverview.put("engine", mysqlLive ? "MySQL 8.0 Relational DB (ACID)" : "H2 MySQL-Mode Fallback");
        mysqlOverview.put("host", "jdbc:mysql://" + mysqlHost + ":" + mysqlPort + "/" + mysqlDatabase);
        mysqlOverview.put("tables", List.of("roles", "users", "storage_profiles", "order_items"));
        mysqlOverview.put("rolesCount", roleRepository.count());
        mysqlOverview.put("usersCount", userRepository.count());
        mysqlOverview.put("storageProfilesCount", profileRepository.count());
        mysqlOverview.put("orderItemsCount", orderItemRepository.count());
        mysqlOverview.put("profiles", profileRepository.findAll());
        res.put("mysql", mysqlOverview);

        // 2. MongoDB Document Store (Polymorphic Batches & Blockchain Ledger)
        boolean mongoLive = blockchainService.isLiveConnected();
        Map<String, Object> mongoOverview = new LinkedHashMap<>();
        mongoOverview.put("liveConnected", mongoLive);
        mongoOverview.put("mode", mongoLive ? "LIVE" : "IN_MEMORY_FALLBACK");
        mongoOverview.put("databaseProduct", "MongoDB 6.0");
        if (blockchainService.getLastMongoError() != null) {
            mongoOverview.put("error", blockchainService.getLastMongoError());
        }
        mongoOverview.put("engine", "MongoDB 6.0 Document Store (BSON Schema-less)");
        mongoOverview.put("uri", "mongodb://" + mongoHost + ":" + mongoPort + "/" + mongoDatabase);
        mongoOverview.put("collections",
                List.of("food_batches", "blockchain_ledger", "driver_trips", "consumer_bookmarks", "pki_actor_keys"));
        mongoOverview.put("foodBatchesCount", blockchainService.findAllBatches().size());
        mongoOverview.put("blockchainBlocksCount", blockchainService.getAllBlocks().size());
        mongoOverview.put("recentBlocks", blockchainService.getAllBlocks().stream()
                .sorted(Comparator.comparing(BlockchainBlock::getTimestamp, Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(8)
                .collect(Collectors.toList()));
        res.put("mongodb", mongoOverview);

        // 3. Redis In-Memory Data Structure Store (Hash, Sorted Set, Set, Redlock)
        boolean redisLive = redisService.isLiveConnected();
        Map<String, Object> redisOverview = new LinkedHashMap<>();
        redisOverview.put("liveConnected", redisLive);
        redisOverview.put("mode", redisLive ? "LIVE" : "IN_MEMORY_FALLBACK");
        redisOverview.put("databaseProduct", "Redis 7.x");
        redisOverview.put("engine", "Redis 7.2 In-Memory (Hash + ZSET FEFO + Set + Redlock NX EX)");
        redisOverview.put("endpoint", redisHost + ":" + redisPort);
        redisOverview.put("profileHashesCount", redisService.getAllProfileHashes().size());
        redisOverview.put("fefoQueues", buildProfileAwareFefoQueues());
        redisOverview.put("posSoldQrCount", redisService.getPosSoldQrSet().size());
        redisOverview.put("posSoldQrs", redisService.getPosSoldQrSet());
        redisOverview.put("recalledBlacklistCount", redisService.getRecalledBlacklistQrSet().size());
        redisOverview.put("recalledBlacklistedQrs", redisService.getRecalledBlacklistQrSet());
        redisOverview.put("recentCommands", redisService.getRecentRedisCommands());
        res.put("redis", redisOverview);

        // 4. Apache Cassandra Wide-Column Time-Series Store
        Map<String, Object> cassandraOverview = new LinkedHashMap<>(cassandraService.getCassandraClusterOverview());
        cassandraOverview.put("contactPoint", cassandraHost + ":" + cassandraPort);
        res.put("cassandra", cassandraOverview);

        // 5. Neo4j Graph Database
        Map<String, Object> neo4jOverview = new LinkedHashMap<>(neo4jService.getGraphOverview());
        neo4jOverview.put("boltUri", "bolt://" + neo4jHost + ":" + neo4jPort);
        res.put("neo4j", neo4jOverview);

        return ResponseEntity.ok(res);
    }

    private String csvSafe(Object val) {
        if (val == null) return "\"\"";
        String s = String.valueOf(val);
        if (!s.isEmpty()) {
            char c = s.charAt(0);
            if (c == '=' || c == '+' || c == '-' || c == '@' || c == '\t' || c == '\r') {
                s = "'" + s;
            }
        }
        return "\"" + s.replace("\"", "\"\"") + "\"";
    }

    @GetMapping("/nosql/export/cassandra")
    public ResponseEntity<byte[]> exportCassandraTelemetryCsv() {
        List<SensorTelemetryDto> allRows = cassandraService.getAllRecentTelemetry(500);
        StringBuilder csv = new StringBuilder();
        csv.append(
                "batch_code,year_month,recorded_at,device_id,vehicle_id,category_code,temperature_c,humidity_pct,gas_type,gas_ppm,door_open,relay_cooling,alert_triggered,latitude,longitude\n");
        for (SensorTelemetryDto r : allRows) {
            Instant ts = r.getTimestamp() != null ? r.getTimestamp() : Instant.now();
            String ym = YearMonth.from(ts.atZone(ZoneOffset.UTC)).toString();
            csv.append(csvSafe(r.getBatchCode())).append(',')
               .append(csvSafe(ym)).append(',')
               .append(csvSafe(ts)).append(',')
               .append(csvSafe(r.getDeviceId())).append(',')
               .append(csvSafe(r.getVehicleId())).append(',')
               .append(csvSafe(r.getCategoryCode())).append(',')
               .append(String.format(Locale.US, "%.2f", r.getTemperature() != null ? r.getTemperature() : 0.0)).append(',')
               .append(String.format(Locale.US, "%.2f", r.getHumidity() != null ? r.getHumidity() : 0.0)).append(',')
               .append(csvSafe(r.getGasType())).append(',')
               .append(String.format(Locale.US, "%.2f", r.getGasPpm() != null ? r.getGasPpm() : 0.0)).append(',')
               .append(r.getDoorOpen()).append(',')
               .append(r.getRelayCooling()).append(',')
               .append(csvSafe(r.getAlertTriggered() != null ? r.getAlertTriggered() : "NORMAL")).append(',')
               .append(String.format(Locale.US, "%.5f", r.getLatitude() != null ? r.getLatitude() : 0.0)).append(',')
               .append(String.format(Locale.US, "%.5f", r.getLongitude() != null ? r.getLongitude() : 0.0)).append('\n');
        }
        byte[] bytes = csv.toString().getBytes(StandardCharsets.UTF_8);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"cassandra_sensor_telemetry.csv\"")
                .contentType(MediaType.parseMediaType("text/csv; charset=UTF-8"))
                .body(bytes);
    }

    @GetMapping("/nosql/export/mongodb")
    public ResponseEntity<Map<String, Object>> exportMongoDbCollectionsJson() {
        Map<String, Object> dump = new LinkedHashMap<>();
        dump.put("exportedAt", Instant.now().toString());
        dump.put("database", mongoDatabase);
        dump.put("food_batches", blockchainService.findAllBatches());
        dump.put("blockchain_ledger", blockchainService.getAllBlocks());
        dump.put("driver_trips", blockchainService.loadDriverTrips());
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"mongodb_" + mongoDatabase + ".json\"")
                .body(dump);
    }
}
