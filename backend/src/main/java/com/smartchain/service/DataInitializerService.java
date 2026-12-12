package com.smartchain.service;

import com.smartchain.dto.SensorTelemetryDto;
import com.smartchain.entity.Role;
import com.smartchain.entity.StorageProfile;
import com.smartchain.entity.User;
import com.smartchain.model.BlockchainBlock;
import com.smartchain.model.FoodBatchDocument;
import com.smartchain.repository.mysql.OrderItemRepository;
import com.smartchain.repository.mysql.RoleRepository;
import com.smartchain.repository.mysql.StorageProfileRepository;
import com.smartchain.repository.mysql.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.CommandLineRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Khởi tạo dữ liệu mẫu chuẩn chỉnh cho toàn bộ 5 Cơ sở dữ liệu Polyglot:
 * 1. MySQL: 8 Vai trò RBAC + 8 Tài khoản Demo + 6 Cấu hình Ngưỡng Bảo quản Động
 * 2. Redis: Cache Hash 6 Profile + Hàng đợi FEFO Sorted Set
 * 3. MongoDB: 6 Lô hàng Đa hình (Polymorphic) + Chuỗi khối Blockchain SHA-256 +
 * ECDSA
 * 4. Cassandra: Lịch sử Telemetry 72h cho các lô hàng
 * 5. Neo4j: Đồ thị liên kết Nông trại -> Lô hàng -> Xe lạnh -> Siêu thị -> Kệ
 * hàng -> Sản phẩm QR
 */
@Service
public class DataInitializerService implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(DataInitializerService.class);

    private final RoleRepository roleRepository;
    private final UserRepository userRepository;
    private final StorageProfileRepository profileRepository;
    private final OrderItemRepository orderItemRepository;
    private final PasswordEncoder passwordEncoder;
    private final RedisPolyglotService redisPolyglotService;
    private final BlockchainLedgerService blockchainLedgerService;
    private final CassandraTelemetryService cassandraTelemetryService;
    private final Neo4jSupplyChainService neo4jSupplyChainService;
    private final AiShelfLifePredictionService aiShelfLifePredictionService;

    public DataInitializerService(RoleRepository roleRepository,
            UserRepository userRepository,
            StorageProfileRepository profileRepository,
            OrderItemRepository orderItemRepository,
            PasswordEncoder passwordEncoder,
            RedisPolyglotService redisPolyglotService,
            BlockchainLedgerService blockchainLedgerService,
            CassandraTelemetryService cassandraTelemetryService,
            Neo4jSupplyChainService neo4jSupplyChainService,
            AiShelfLifePredictionService aiShelfLifePredictionService) {
        this.roleRepository = roleRepository;
        this.userRepository = userRepository;
        this.profileRepository = profileRepository;
        this.orderItemRepository = orderItemRepository;
        this.passwordEncoder = passwordEncoder;
        this.redisPolyglotService = redisPolyglotService;
        this.blockchainLedgerService = blockchainLedgerService;
        this.cassandraTelemetryService = cassandraTelemetryService;
        this.neo4jSupplyChainService = neo4jSupplyChainService;
        this.aiShelfLifePredictionService = aiShelfLifePredictionService;
    }

    @Override
    public void run(String... args) {
        initMySqlRolesAndUsers();
        initMySqlAndRedisStorageProfiles();
        blockchainLedgerService.loadExistingFromMongo();
        cassandraTelemetryService.loadExistingFromMongo();
        initPolyglotBatchesBlockchainCassandraAndNeo4j();
        reconcileBatchConsistency();
        upgradeAllLegacyBlockchainSchemas();
        reconcileLegacyBlockchainChains();
        neo4jSupplyChainService.hydrateIfEmptyFromBatches(blockchainLedgerService.findAllBatches());
        hydrateRedisFromPersistedState();
        log.info("================================================================================");
        log.info("  SMARTCHAIN POLYGLOT 5-DB ENGINE READY ON PORT 8080 (ONLINE / HYBRID MODE)");
        log.info("  Demo Accounts (Password: '123'): admin, farm_dalat, qc_gate, driver_01,");
        log.info("                                   shelf_staff, pos_01, customer");
        log.info("================================================================================");
    }

    private void initMySqlRolesAndUsers() {
        Map<String, String> roleDefs = new LinkedHashMap<>();
        roleDefs.put("ADMIN", "Quản trị viên Hệ thống & Thiết lập Ngưỡng Bảo quản Động");
        roleDefs.put("PRODUCER", "Nông trại / Nhà máy Chế biến & Đóng gói Gốc");
        roleDefs.put("QC_INSPECTOR", "Kiểm định viên Chất lượng & Cổng Tiếp nhận KCS (QA/QC)");
        roleDefs.put("LOGISTICS_DRIVER", "Tài xế Xe tải Lạnh Đa Vùng Nhiệt (IoT Cold-Chain)");
        roleDefs.put("SHELF_OPERATOR", "Nhân viên Quản lý Kệ hàng & Tối ưu hạn dùng FEFO");
        roleDefs.put("CASHIER", "Thu ngân Quầy POS (Kiểm khóa phân tán Redlock & Hủy tem QR)");
        roleDefs.put("CONSUMER", "Khách hàng Tiêu dùng Quét mã QR Truy xuất Nguồn gốc");

        Map<String, Role> savedRoles = new HashMap<>();
        for (Map.Entry<String, String> entry : roleDefs.entrySet()) {
            Role role = roleRepository.findByRoleName(entry.getKey())
                    .orElseGet(() -> roleRepository.save(new Role(entry.getKey(), entry.getValue())));
            savedRoles.put(entry.getKey(), role);
        }

        // Chỉ tạo demo users khi thiếu tài khoản demo cốt lõi, tuyệt đối không xóa dữ liệu người dùng hiện có
        createOrUpdateDemoUser("admin", "123", "Nguyễn Quản Trị", "IT & Security", savedRoles.get("ADMIN"),
                "0909-001-001", "079090001111", "Trung Tâm Điều Hành Chuỗi Lạnh");
        createOrUpdateDemoUser("farm_dalat", "123", "Vũ Đình Trọng", "Farm & Processing", savedRoles.get("PRODUCER"),
                "0912-345-678", "068090002222", "Nông Trại Công Nghệ Cao LangBiang");
        createOrUpdateDemoUser("farm_mekong", "123", "Lý Hoàng Khang", "Farm & Processing", savedRoles.get("PRODUCER"),
                "0913-456-789", "092091003333", "HTX Nông Sản Hữu Cơ Tiền Giang");
        createOrUpdateDemoUser("farm_seafood", "123", "Bùi Thanh Hải", "Seafood Processing", savedRoles.get("PRODUCER"),
                "0914-567-890", "056092004444", "Nhà Máy Thủy Sản Biển Đông Cát Lái");

        createOrUpdateDemoUser("driver_01", "123", "Lê Hoàng Nam", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0918-234-567", "049092001234", "49C-567.89");
        createOrUpdateDemoUser("driver_02", "123", "Phạm Tài Xế", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0908-111-222", "079092008888", "51D-998.12");
        createOrUpdateDemoUser("driver_03", "123", "Trần Văn Lái", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0907-333-444", "062091005566", "62C-334.55");
        createOrUpdateDemoUser("driver_04", "123", "Võ Thành Đạt", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0906-555-666", "079093007788", "51C-777.99");
        createOrUpdateDemoUser("driver_05", "123", "Đặng Quốc Huy", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0905-777-888", "049094009900", "49C-112.33");
        createOrUpdateDemoUser("driver_06", "123", "Hoàng Gia Bảo", "Cold-Chain Logistics",
                savedRoles.get("LOGISTICS_DRIVER"), "0904-999-000", "074095001122", "61C-889.01");

        createOrUpdateDemoUser("qc_gate", "123", "Trần Minh Khoa", "Quality Assurance", savedRoles.get("QC_INSPECTOR"),
                "0903-888-999", "079091005678", "Trạm Kiểm Định KCS Cổng Tiếp Nhận 1");
        createOrUpdateDemoUser("qc_tuduc", "123", "Phan Thanh Thảo", "Quality Assurance",
                savedRoles.get("QC_INSPECTOR"), "0902-666-777", "079096002233", "Trạm Kiểm Định KCS Cổng Tiếp Nhận 2");
        createOrUpdateDemoUser("shelf_staff", "123", "Đỗ Quốc Bảo", "Store Operations",
                savedRoles.get("SHELF_OPERATOR"), "0945-667-788", "079094004455", "Quầy Kệ Mát FEFO A1 & B2 Quận 7");
        createOrUpdateDemoUser("pos_01", "123", "Nguyễn Mai Anh", "POS Checkout", savedRoles.get("CASHIER"),
                "0934-567-890", "079095009876", "Quầy Thu Ngân POS-01 Quận 7");
        createOrUpdateDemoUser("customer", "123", "Lê Minh Tuấn", "Public Consumer", savedRoles.get("CONSUMER"),
                "0988-123-456", "079098007788", "Khách Hàng Thành Viên Bạch Kim");

        // Ánh xạ lại user từ legacy ROLE_* sang role chuẩn (nếu có), rồi xóa role thừa không còn ai dùng
        for (User u : userRepository.findAll()) {
            if (u.getRole() != null) {
                String rName = u.getRole().getRoleName();
                Role mapped = null;
                if ("ROLE_ADMIN".equals(rName)) mapped = savedRoles.get("ADMIN");
                else if ("ROLE_SUPPLIER".equals(rName)) mapped = savedRoles.get("PRODUCER");
                else if ("ROLE_POS".equals(rName)) mapped = savedRoles.get("CASHIER");
                else if ("ROLE_DRIVER".equals(rName)) mapped = savedRoles.get("LOGISTICS_DRIVER");
                else if ("ROLE_QC".equals(rName) || "INBOUND_GATE".equals(rName)) mapped = savedRoles.get("QC_INSPECTOR");
                if (mapped != null) {
                    u.setRole(mapped);
                    userRepository.save(u);
                }
            }
        }
        Set<String> referencedRoles = userRepository.findAll().stream()
                .filter(u -> u.getRole() != null && u.getRole().getRoleName() != null)
                .map(u -> u.getRole().getRoleName())
                .collect(Collectors.toSet());
        for (String legacyRole : List.of("ROLE_ADMIN", "ROLE_SUPPLIER", "ROLE_POS", "ROLE_DRIVER", "ROLE_QC", "INBOUND_GATE")) {
            if (!referencedRoles.contains(legacyRole)) {
                roleRepository.findByRoleName(legacyRole).ifPresent(roleRepository::delete);
            }
        }
    }

    private void createOrUpdateDemoUser(String username, String rawPass, String fullName, String dept, Role role,
            String phone, String identityCard, String assignedEntity) {
        Optional<User> existing = userRepository.findByUsername(username);
        if (existing.isEmpty()) {
            User u = new User(username, passwordEncoder.encode(rawPass), fullName, dept, role);
            u.setPhone(phone);
            u.setIdentityCard(identityCard);
            u.setAssignedEntity(assignedEntity);
            u.setIsActive(true);
            userRepository.save(u);
        } else {
            // Bảo tồn mật khẩu, trạng thái isActive và thông tin do Admin/User tự cập nhật
            User u = existing.get();
            boolean changed = false;
            if (u.getFullName() == null || u.getFullName().isBlank()) {
                u.setFullName(fullName);
                changed = true;
            }
            if (u.getDepartment() == null || u.getDepartment().isBlank()) {
                u.setDepartment(dept);
                changed = true;
            }
            if (u.getRole() == null) {
                u.setRole(role);
                changed = true;
            }
            if ((u.getPhone() == null || u.getPhone().isBlank()) && phone != null) {
                u.setPhone(phone);
                changed = true;
            }
            if ((u.getIdentityCard() == null || u.getIdentityCard().isBlank()) && identityCard != null) {
                u.setIdentityCard(identityCard);
                changed = true;
            }
            if ((u.getAssignedEntity() == null || u.getAssignedEntity().isBlank()) && assignedEntity != null) {
                u.setAssignedEntity(assignedEntity);
                changed = true;
            }
            if (u.getPasswordHash() == null || u.getPasswordHash().isBlank()) {
                u.setPasswordHash(passwordEncoder.encode(rawPass));
                changed = true;
            }
            if (changed) {
                userRepository.save(u);
            }
        }
    }

    private void initMySqlAndRedisStorageProfiles() {
        List<StorageProfile> defaults = List.of(
                new StorageProfile("CHILLED_MEAT", "Thịt Tươi Sống Mát", 0.0, 4.0, 80.0, 85.0, "NH3", 40.0, 120, 65.5),
                new StorageProfile("FRESH_SEAFOOD", "Thủy Hải Sản Tươi Ướp Đá", 0.0, 2.0, 90.0, 98.0, "TMA", 25.0, 72,
                        85.2),
                new StorageProfile("VEG_FRUIT", "Rau Củ Quả & Trái Cây Tươi", 8.0, 12.0, 85.0, 95.0, "C2H4", 30.0, 168,
                        50.0),
                new StorageProfile("DAIRY", "Sữa Tươi & Bơ Sữa Thanh Trùng", 2.0, 6.0, 60.0, 70.0, "NONE", 0.0, 240,
                        75.0),
                new StorageProfile("DEEP_FROZEN", "Thực Phẩm Đông Lạnh Sâu", -30.0, -18.0, 70.0, 85.0, "NONE", 0.0,
                        2160, 40.0),
                new StorageProfile("DELI_HOT", "Thực Phẩm Nóng Chế Biến Sẵn", 60.0, 85.0, 40.0, 60.0, "NONE", 0.0, 12,
                        30.0));

        for (StorageProfile p : defaults) {
            Optional<StorageProfile> existingOpt = profileRepository.findById(p.getCategoryCode());
            if (existingOpt.isEmpty()) {
                profileRepository.save(p);
            } else {
                StorageProfile ex = existingOpt.get();
                boolean repaired = false;
                if (ex.getBaseShelfLifeHours() == null && p.getBaseShelfLifeHours() != null) {
                    ex.setBaseShelfLifeHours(p.getBaseShelfLifeHours());
                    repaired = true;
                }
                if (ex.getShelfLifeDays() == null || ex.getShelfLifeDays() <= 0
                        || (ex.getShelfLifeDays() == 7 && ex.getBaseShelfLifeHours() != null && ex.getBaseShelfLifeHours() != 168)) {
                    ex.setShelfLifeDays(p.getShelfLifeDays());
                    repaired = true;
                }
                if (repaired) {
                    profileRepository.save(ex);
                }
            }
        }
        // Đồng bộ toàn bộ cấu hình hiện hành từ MySQL (bao gồm các chỉnh sửa của Admin)
        // lên Redis
        for (StorageProfile existing : profileRepository.findAll()) {
            redisPolyglotService.cacheStorageProfile(existing);
        }
    }

    private void initPolyglotBatchesBlockchainCassandraAndNeo4j() {
        // Giữ nguyên toàn bộ lô hàng người dùng tạo (LOT-WEB-*, LOT-MOB-*, v.v.) qua các lần restart

        // 1. Lô Rau củ quả Đà Lạt (LOT-VEG-2026-001) - Đã phân cho Tài xế Lê Hoàng Nam
        // (Chờ xuất bến)
        seedBatchIfMissingOrClean(
                "LOT-VEG-2026-001",
                "Xà Lách Thủy Canh Đà Lạt VietGAP",
                "VEG_FRUIT",
                "Nông trại Công nghệ cao LangBiang - Đà Lạt",
                "49C-567.89",
                "Lê Hoàng Nam",
                List.of("Siêu Thị Co.opmart Quận 7", "Siêu Thị Co.opmart Quận 1", "Siêu Thị Co.opmart Thủ Đức"),
                List.of("Kệ Mát Rau Củ A1 (8°C - 12°C)", "Kệ Mát Rau Củ B2"),
                45000.0,
                0.5,
                Map.of(
                        "growing_method", "Thủy canh hồi lưu NFT trong nhà kính",
                        "nutrient_solution_ec", "1.6 mS/cm",
                        "pesticide_Test", "0.00 ppm (An toàn tuyệt đối)",
                        "harvest_time", "2026-10-18T05:30:00Z"),
                9.5, 89.0, "C2H4", 12.4, "READY_FOR_PICKUP");

        // 2. Lô Cá Hồi Phi Lê Tươi (LOT-FISH-2026-001) - Đã phân cho Tài xế Phạm Tài Xế
        // (Chờ xuất bến)
        seedBatchIfMissingOrClean(
                "LOT-FISH-2026-001",
                "Cá Hồi Nauy Phi Lê Tươi Sashimi",
                "FRESH_SEAFOOD",
                "Nhà máy Chế biến Thủy sản Biển Đông - Cát Lái",
                "51D-998.12",
                "Phạm Tài Xế",
                List.of("Siêu Thị Co.opmart Quận 1", "Siêu Thị Co.opmart Quận 3", "Siêu Thị Co.opmart Phú Mỹ Hưng"),
                List.of("Quầy Hải Sản Tươi Sống S1 (0°C - 2°C)"),
                320000.0,
                0.4,
                Map.of(
                        "catch_origin", "Nhập khẩu đường hàng không (Oslo -> SGN)",
                        "histamine_ppm", "4.2 ppm (Chuẩn < 50 ppm)",
                        "parasite_screening", "Âm tính (Soi chiếu UV)",
                        "fillet_date", "2026-10-18T03:00:00Z"),
                1.2, 91.0, "TMA", 14.8, "READY_FOR_PICKUP");

        // 3. Lô Thịt Bò Wagyu Úc Mát (LOT-MEAT-2026-002) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-MEAT-2026-002",
                "Thịt Thăn Ngoại Bò Wagyu Úc Chilled",
                "CHILLED_MEAT",
                "Tổ hợp Chế biến Thịt Mát MEATDeli Long An",
                "62C-334.55",
                "Trần Văn Lái",
                List.of("Siêu Thị Co.opmart Quận 7", "Siêu Thị Co.opmart Gò Vấp"),
                List.of("Tủ Thịt Mát Chuyên Dụng M2 (0°C - 4°C)"),
                195000.0,
                0.5,
                Map.of(
                        "veterinary_cert", "VN-VET-2026-99281",
                        "slaughter_method", "Làm mát Chilled 24h ở 0°C..4°C",
                        "ph_level", "5.65 (Chuẩn thịt tươi)",
                        "antibiotic_residue", "Không phát hiện"),
                2.1, 85.0, "NH3", 11.0, "ON_SHELF");

        // 4. Lô Há Cảo Đông Lạnh Sâu (LOT-FROZEN-2026-001) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-FROZEN-2026-001",
                "Há Cảo Tôm Thượng Hạng Cấp Đông IQF",
                "DEEP_FROZEN",
                "Nhà máy Thực phẩm Đông lạnh Cầu Tre - Tân Phú",
                "51C-777.99",
                "Võ Thành Đạt",
                List.of("Siêu Thị Co.opmart Quang Trung (Gò Vấp)", "Siêu Thị Co.opmart Tân Bình"),
                List.of("Tủ Đông Âm Sâu F1 (-25°C đến -18°C)"),
                89000.0,
                0.5,
                Map.of(
                        "freezing_technology", "Cấp đông siêu tốc IQF ở -35°C",
                        "core_temperature", "-21.5°C",
                        "packaging_integrity", "Hút chân không 2 lớp PA/PE"),
                -20.5, 78.0, "NONE", 0.0, "ON_SHELF");

        // 5. Lô Sữa Tươi Thanh Trùng Đà Lạt (LOT-DAIRY-2026-005) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-DAIRY-2026-005",
                "Sữa Tươi Thanh Trùng Đà Lạt Milk 100% Nguyên Chất",
                "DAIRY",
                "Trang trại Bò sữa Công nghệ cao Đơn Dương - Lâm Đồng",
                "49C-112.33",
                "Đặng Quốc Huy",
                List.of("Siêu Thị Co.opmart Quận 7", "Siêu Thị Co.opmart Quận 1"),
                List.of("Tủ Mát Sữa Thanh Trùng D1 (2°C - 6°C)"),
                42000.0,
                1.0,
                Map.of(
                        "pasteurization_temp", "72°C trong 15 giây (HTST)",
                        "somatic_cell_count", "< 150,000 cells/ml (Chuẩn A)",
                        "melamine_test", "Âm tính",
                        "fat_content", "3.8%"),
                3.8, 65.0, "NONE", 0.0, "ON_SHELF");

        // 6. Lô Gà Quay Thảo Mộc Deli Giữ Nóng (LOT-DELI-2026-006) - Đã lên kệ
        // (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-DELI-2026-006",
                "Gà Quay Thảo Mộc Nguyên Con Quầy Deli Nóng",
                "DELI_HOT",
                "Bếp Trung Tâm Central Kitchen Co.op - Bình Dương",
                "61C-889.01",
                "Hoàng Gia Bảo",
                List.of("Siêu Thị Co.opmart Huỳnh Tấn Phát", "Siêu Thị Co.opmart Quận 1"),
                List.of("Tủ Giữ Nóng Hồng Ngoại Deli H1 (60°C - 75°C)"),
                149000.0,
                1.2,
                Map.of(
                        "roasting_core_temp", "85°C trong 45 phút",
                        "holding_temperature", ">= 63°C liên tục",
                        "microbiological_test", "Salmonella / E.coli: Âm tính"),
                66.5, 58.0, "NONE", 0.0, "ON_SHELF");

        // 7. Lô Dâu Tây Đà Lạt (LOT-VEG-2026-007) - Admin đã giao cho Lê Hoàng Nam, chờ
        // tài xế bấm Nhận lô (ASSIGNED_PENDING)
        seedBatchIfMissingOrClean(
                "LOT-VEG-2026-007",
                "Dâu Tây New Zealand Thủy Canh Đà Lạt",
                "VEG_FRUIT",
                "Nông trại Bio-Fresh Hồ Tuyền Lâm - Đà Lạt",
                "49C-567.89",
                "Lê Hoàng Nam",
                List.of("Siêu Thị Co.opmart Quận 7", "Siêu Thị Co.opmart Phú Mỹ Hưng"),
                List.of("Kệ Trái Cây Cao Cấp A2 (8°C - 12°C)"),
                185000.0,
                0.5,
                Map.of("brix_degree", "12.5 °Bx", "pesticide_Test", "0.00 ppm"),
                9.2, 88.0, "C2H4", 10.5, "ASSIGNED_PENDING");

        // 8. Lô Tôm Hùm Bông Nha Trang (LOT-SEA-2026-008) - Admin đã giao cho Phạm Tài
        // Xế, chờ tài xế bấm Nhận lô (ASSIGNED_PENDING)
        seedBatchIfMissingOrClean(
                "LOT-SEA-2026-008",
                "Tôm Hùm Bông Nha Trang Sống Giao Nhanh",
                "FRESH_SEAFOOD",
                "Vùng Nuôi Lồng Bè Vịnh Vân Phong - Khánh Hòa",
                "51D-998.12",
                "Phạm Tài Xế",
                List.of("Siêu Thị Co.opmart Quận 1", "Siêu Thị Co.opmart Quận 3"),
                List.of("Quầy Hải Sản Sống Cao Cấp S2 (0°C - 2°C)"),
                890000.0,
                1.2,
                Map.of("oxygen_saturation", "98%", "antibiotic_test", "Âm tính"),
                1.5, 92.0, "TMA", 9.8, "ASSIGNED_PENDING");

        // 9. Lô Nho Xanh Ninh Thuận (LOT-VEG-2026-009) - Chưa phân công tài xế
        // (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-VEG-2026-009",
                "Nho Xanh Không Hạt Ninh Thuận VietGAP",
                "VEG_FRUIT",
                "Hợp Tác Xã Nho Sạch Ninh Phước - Ninh Thuận",
                "",
                "",
                List.of("Siêu Thị Co.opmart Thủ Đức"),
                List.of("Kệ Trái Cây Nội Địa A3"),
                95000.0,
                1.0,
                Map.of("brix_degree", "16.0 °Bx", "globalgap_cert", "GGN-405988312"),
                9.8, 87.0, "C2H4", 8.2, "CREATED");

        // 10. Lô Thịt Heo Thảo Mộc BaF (LOT-MEAT-2026-010) - Chưa phân công tài xế
        // (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-MEAT-2026-010",
                "Thịt Ba Rọi Heo Thảo Mộc Chilled VietGAP",
                "CHILLED_MEAT",
                "Trang trại Chăn nuôi Sinh học BaF Tây Ninh",
                "",
                "",
                List.of("Siêu Thị Co.opmart Tân Bình"),
                List.of("Tủ Thịt Mát M1"),
                135000.0,
                0.5,
                Map.of("ph_level", "5.72", "herbal_feed", "100% Thảo mộc tự nhiên"),
                2.0, 84.0, "NH3", 7.5, "CREATED");

        // 11. Lô Phô Mai Mozzarella Bảo Lộc (LOT-DAIRY-2026-011) - Chưa phân công tài
        // xế (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-DAIRY-2026-011",
                "Phô Mai Mozzarella Tươi Thủ Công Bảo Lộc",
                "DAIRY",
                "Nhà máy Chế biến Bơ Sữa Cao Nguyên Bảo Lộc",
                "",
                "",
                List.of("Siêu Thị Co.opmart Quận 7"),
                List.of("Tủ Bơ Sữa D2"),
                115000.0,
                0.25,
                Map.of("milk_origin", "100% Sữa bò tươi Bảo Lộc", "lactic_acid", "0.14%"),
                4.0, 64.0, "NONE", 0.0, "CREATED");

        // 12. Lô Cá Tuyết Đại Tây Dương (LOT-FROZEN-2026-012) - Chưa phân công tài xế
        // (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-FROZEN-2026-012",
                "Phi Lê Cá Tuyết Đại Tây Dương Cấp Đông Sâu",
                "DEEP_FROZEN",
                "Kho Lạnh Ngoại Quan Cảng Cát Lái - TP.HCM",
                "",
                "",
                List.of("Siêu Thị Co.opmart Phú Mỹ Hưng"),
                List.of("Tủ Đông Hải Sản Nhập Khẩu F2"),
                420000.0,
                0.5,
                Map.of("core_temp", "-22.0°C", "glazing_ratio", "< 5%"),
                -21.0, 70.0, "NONE", 0.0, "CREATED");

        // 13. Lô Vịt Quay Bắc Kinh Da Giòn (LOT-DELI-2026-013) - Chưa phân công tài xế
        // (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-DELI-2026-013",
                "Vịt Quay Bắc Kinh Da Giòn Quầy Deli Nóng",
                "DELI_HOT",
                "Bếp Trung Tâm Central Kitchen Co.op - Bình Dương",
                "",
                "",
                List.of("Siêu Thị Co.opmart Quận 1"),
                List.of("Tủ Giữ Nóng Deli H2"),
                245000.0,
                1.5,
                Map.of("roasting_temp", "90°C", "holding_temp", ">= 65°C"),
                67.0, 55.0, "NONE", 0.0, "CREATED");

        // 14. Lô Bơ Sáp 034 Đắk Lắk (LOT-VEG-2026-014) - Chưa phân công tài xế
        // (CREATED)
        seedBatchIfMissingOrClean(
                "LOT-VEG-2026-014",
                "Bơ Sáp 034 Đắk Lắk Tuyển Chọn Loại 1",
                "VEG_FRUIT",
                "HTX Nông Nghiệp Bền Vững Cư M'gar - Đắk Lắk",
                "",
                "",
                List.of("Siêu Thị Co.opmart Gò Vấp"),
                List.of("Kệ Trái Cây Đặc Sản Tây Nguyên A4"),
                78000.0,
                1.0,
                Map.of("dry_matter", "26.5%", "pesticide_residue", "0.00 ppm"),
                10.2, 86.0, "C2H4", 11.0, "CREATED");

        // 15. Lô Cà Chua Beef Hữu Cơ (LOT-VEG-2026-015) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-VEG-2026-015",
                "Cà Chua Beef Hữu Cơ Đơn Dương Lâm Đồng",
                "VEG_FRUIT",
                "Trang trại Hữu cơ Organik Đơn Dương - Lâm Đồng",
                "49C-112.33",
                "Đặng Quốc Huy",
                List.of("Siêu Thị Co.opmart Quận 7"),
                List.of("Kệ Rau Hữu Cơ A1"),
                55000.0,
                0.5,
                Map.of("usda_organic", "USDA-ORG-2026", "brix", "6.8 °Bx"),
                9.6, 88.0, "C2H4", 10.2, "ON_SHELF");

        // 16. Lô Cua Hoàng Đế Alaska (LOT-SEA-2026-016) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-SEA-2026-016",
                "Cua Hoàng Đế Alaska Tươi Sống Nhập Khẩu",
                "FRESH_SEAFOOD",
                "Trung tâm Hải sản Nhập khẩu Tân Sơn Nhất Cargo",
                "51D-998.12",
                "Phạm Tài Xế",
                List.of("Siêu Thị Co.opmart Quận 1"),
                List.of("Bể Hải Sản Lạnh S1"),
                1650000.0,
                2.5,
                Map.of("water_temp", "1.0°C", "salinity", "32 ppt"),
                1.1, 93.0, "TMA", 8.5, "ON_SHELF");

        // 17. Lô Ức Gà Phi Lê Hữu Cơ (LOT-MEAT-2026-017) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-MEAT-2026-017",
                "Ức Gà Phi Lê Hữu Cơ VietGAP Bình Phước",
                "CHILLED_MEAT",
                "Nhà máy Chế biến Gia cầm CPV Bình Phước",
                "61C-889.01",
                "Hoàng Gia Bảo",
                List.of("Siêu Thị Co.opmart Thủ Đức"),
                List.of("Tủ Thịt Mát Gia Cầm M3"),
                88000.0,
                0.5,
                Map.of("salmonella_test", "Âm tính", "chill_temp", "1.8°C"),
                1.8, 83.0, "NH3", 9.0, "ON_SHELF");

        // 18. Lô Sữa Chua Hy Lạp Mộc Châu (LOT-DAIRY-2026-018) - Đã lên kệ (ON_SHELF)
        seedBatchIfMissingOrClean(
                "LOT-DAIRY-2026-018",
                "Sữa Chua Hy Lạp Men Sống Cao Cấp",
                "DAIRY",
                "Nhà máy Sữa Thanh Trùng Long Thành - Đồng Nai",
                "62C-334.55",
                "Trần Văn Lái",
                List.of("Siêu Thị Co.opmart Quận 3"),
                List.of("Tủ Lạnh Sữa Chua D3"),
                68000.0,
                0.4,
                Map.of("probiotic_cfu", "> 10^9 CFU/g", "protein", "9.5g/100g"),
                3.5, 66.0, "NONE", 0.0, "ON_SHELF");

        repairPersistedBatchesMetadataIfIncomplete();
    }

    private void repairPersistedBatchesMetadataIfIncomplete() {
        for (FoodBatchDocument b : blockchainLedgerService.findAllBatches()) {
            if (b == null || b.getBatchCode() == null) {
                continue;
            }
            boolean dirty = false;
            String code = b.getBatchCode();

            if (b.getStatus() == null || b.getStatus().isBlank()) {
                String tjStatus = b.getTransportJourney() != null
                        ? String.valueOf(b.getTransportJourney().getOrDefault("status", "")).trim().toUpperCase()
                        : "";
                String repairedStatus;
                if ("DELIVERED".equals(tjStatus) || "ARRIVED".equals(tjStatus) || "ARRIVED_AT_STORE".equals(tjStatus)) {
                    repairedStatus = "ARRIVED_AT_STORE";
                } else if ("IN_TRANSIT".equals(tjStatus)) {
                    repairedStatus = "IN_TRANSIT";
                } else {
                    String vp = b.getTransportJourney() != null
                            ? String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim()
                            : "";
                    repairedStatus = !vp.isEmpty() ? "READY_FOR_PICKUP" : "CREATED";
                }
                b.setStatus(repairedStatus);
                dirty = true;
            }

            if ((b.getUnitPrice() == null || b.getUnitPrice() <= 0) && "LOT-VEG-2026-001".equals(code)) {
                b.setUnitPrice(45000.0);
                dirty = true;
            }

            String resolvedCreator = resolveDefaultCreatedBy(b.getFarmName(), b.getCategory());
            if (b.getCreatedBy() == null || b.getCreatedBy().isBlank()) {
                b.setCreatedBy(resolvedCreator);
                dirty = true;
            }

            if (b.getTransportJourney() != null) {
                Object originCoords = b.getTransportJourney().get("origin_coords");
                Object destCoords = b.getTransportJourney().get("dest_coords");
                if (originCoords == null || destCoords == null) {
                    String destStore = String.valueOf(b.getTransportJourney().getOrDefault("destination_store", "Kho Tiếp Nhận Siêu Thị"));
                    double[] fCoords = resolveFarmCoordinates(b.getFarmName(), b.getCategory());
                    double[] sCoords = resolveStoreCoordinates(destStore);
                    b.getTransportJourney().put("origin_coords", List.of(fCoords[0], fCoords[1]));
                    b.getTransportJourney().put("dest_coords", List.of(sCoords[0], sCoords[1]));
                    if (b.getTransportJourney().get("distance_km") == null) {
                        b.getTransportJourney().put("distance_km", resolveRegionalDistanceKm(b.getFarmName(), fCoords, sCoords));
                    }
                    dirty = true;
                }
                String curDev = String.valueOf(b.getTransportJourney().getOrDefault("iot_device_id", ""));
                if ("SENSOR-STORAGE-FARM".equalsIgnoreCase(curDev)) {
                    String vp = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", ""));
                    String mappedDev = !vp.isBlank() ? MqttIngestionService.deriveDeviceId(null, vp, code) : "";
                    b.getTransportJourney().put("iot_device_id", mappedDev);
                    dirty = true;
                }
                String drvUser = String.valueOf(b.getTransportJourney().getOrDefault("driver_username", "")).trim();
                String drvName = String.valueOf(b.getTransportJourney().getOrDefault("driver_name", "")).trim();
                String vp = String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")).trim();
                if ((drvUser.isEmpty() || "null".equalsIgnoreCase(drvUser)) && (!drvName.isEmpty() || !vp.isEmpty())) {
                    String resolvedDrvUser = resolveDriverUsername(drvName, vp);
                    if (!resolvedDrvUser.isEmpty()) {
                        b.getTransportJourney().put("driver_username", resolvedDrvUser);
                        dirty = true;
                    }
                }
                String stUpper = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
                boolean pastDeparture = "IN_TRANSIT".equals(stUpper) || "ARRIVED_AT_STORE".equals(stUpper)
                        || "QC_ACCEPTED".equals(stUpper) || "ON_SHELF".equals(stUpper) || "SOLD".equals(stUpper);
                if (pastDeparture) {
                    if (b.getTransportJourney().get("departed_at") == null) {
                        b.getTransportJourney().put("departed_at", Instant.now().minus(6, ChronoUnit.HOURS).toString());
                        dirty = true;
                    }
                    if (!"IN_TRANSIT".equals(stUpper) && b.getTransportJourney().get("arrived_at") == null) {
                        b.getTransportJourney().put("arrived_at", Instant.now().minus(3, ChronoUnit.HOURS).toString());
                        dirty = true;
                    }
                }
            }

            if (b.getQcInspection() != null && !b.getQcInspection().isEmpty()) {
                Object inspectedAt = b.getQcInspection().get("inspectedAt");
                Object signedAt = b.getQcInspection().get("signedAt");
                if (signedAt == null && inspectedAt != null) {
                    b.getQcInspection().put("signedAt", inspectedAt);
                    dirty = true;
                } else if (inspectedAt == null && signedAt != null) {
                    b.getQcInspection().put("inspectedAt", signedAt);
                    dirty = true;
                }
            }

            if (dirty) {
                log.info("[DATA-REPAIR] Repaired missing persisted metadata for batch {} (status={})", code, b.getStatus());
                blockchainLedgerService.saveFoodBatch(b);
            }
        }
    }

    private String resolveDefaultCreatedBy(String farmName, String category) {
        String fn = farmName != null ? farmName.toLowerCase() : "";
        if (fn.contains("langbiang") || (fn.contains("đà lạt") && !fn.contains("đơn dương"))) {
            return "farm_dalat";
        }
        if (fn.contains("biển đông") || (fn.contains("thủy sản") && fn.contains("cát lái"))) {
            return "farm_seafood";
        }
        if (fn.contains("tiền giang") || fn.contains("mekong")) {
            return "farm_mekong";
        }
        return "admin";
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
        return new double[] { 10.7295, 106.7068 }; // Co.opmart Quận 7 / Phú Mỹ Hưng
    }

    private double[] resolveFarmCoordinates(String farmName, String category) {
        if (farmName == null)
            return new double[] { 11.9404, 108.4583 };
        String fn = farmName.toLowerCase();
        if (fn.contains("đơn dương") || fn.contains("don duong") || fn.contains("organik")) {
            return new double[] { 11.7820, 108.5630 };
        } else if (fn.contains("bảo lộc") || fn.contains("bao loc")) {
            return new double[] { 11.5479, 107.8077 };
        } else if (fn.contains("đà lạt") || fn.contains("langbiang") || fn.contains("tuyền lâm")
                || fn.contains("bio-fresh") || fn.contains("lâm đồng")) {
            return new double[] { 11.9404, 108.4583 };
        } else if (fn.contains("nha trang") || fn.contains("vân phong") || fn.contains("khánh hòa")) {
            return new double[] { 12.2388, 109.1967 };
        } else if (fn.contains("đắk lắk") || fn.contains("cư m'gar")) {
            return new double[] { 12.6667, 108.0500 };
        } else if (fn.contains("ninh thuận") || fn.contains("ninh phước")) {
            return new double[] { 11.5643, 108.9886 };
        } else if (fn.contains("bình phước") || fn.contains("cpv")) {
            return new double[] { 11.7512, 106.9048 };
        } else if (fn.contains("tây ninh") || fn.contains("baf")) {
            return new double[] { 11.3100, 106.0980 };
        } else if (fn.contains("long an") || fn.contains("bến lức") || fn.contains("meatdeli")) {
            return new double[] { 10.6433, 106.4950 };
        } else if (fn.contains("bình dương") || fn.contains("thuận an") || fn.contains("central kitchen")) {
            return new double[] { 10.9320, 106.6980 };
        } else if (fn.contains("đồng nai") || fn.contains("long thành")) {
            return new double[] { 10.7925, 106.9538 };
        } else if (fn.contains("tân phú") || fn.contains("cầu tre")) {
            return new double[] { 10.7750, 106.6270 };
        } else if (fn.contains("tân sơn nhất") || fn.contains("tân bình")) {
            return new double[] { 10.8185, 106.6588 };
        } else if (fn.contains("tiền giang") || fn.contains("mekong") || fn.contains("cần thơ")) {
            return new double[] { 10.3540, 106.3650 };
        } else if (fn.contains("cát lái") || fn.contains("biển đông")) {
            return new double[] { 10.7626, 106.7865 };
        }
        return new double[] { 11.9404, 108.4583 };
    }

    private void seedBatchIfMissingOrClean(
            String batchCode,
            String productName,
            String category,
            String farmName,
            String vehiclePlate,
            String driverName,
            List<String> supermarkets,
            List<String> shelves,
            double price,
            double weightKg,
            Map<String, Object> dynamicAttrs,
            double avgTemp,
            double avgHum,
            String gasType,
            double avgGas,
            String finalStatus) {
        Optional<FoodBatchDocument> existingOpt = blockchainLedgerService.findBatchByCode(batchCode);
        List<BlockchainBlock> existingChain = blockchainLedgerService.getChainByBatch(batchCode);

        // Bảo tồn nguyên vẹn 100% trạng thái thực tế trong DB: nếu lô đã tồn tại thì không xóa telemetry hay đúc lại Blockchain!
        if (existingOpt.isPresent()) {
            return;
        }

        // Chỉ khởi tạo mẫu khi lô hàng hoàn toàn chưa có trong CSDL
        seedBatchWithFullWorkflow(
                batchCode, productName, category, farmName, vehiclePlate, driverName,
                supermarkets, shelves, price, weightKg, dynamicAttrs, avgTemp, avgHum, gasType, avgGas, finalStatus);
    }

    private void seedBatchWithFullWorkflow(
            String batchCode,
            String productName,
            String category,
            String farmName,
            String vehiclePlate,
            String driverName,
            List<String> supermarkets,
            List<String> shelves,
            double price,
            double weightKg,
            Map<String, Object> dynamicAttrs,
            double avgTemp,
            double avgHum,
            String gasType,
            double avgGas,
            String finalStatus) {

        // KIỂM TRA NẾU LÔ HÀNG ĐÃ TỒN TẠI TRONG CƠ SỞ DỮ LIỆU THÌ TUYỆT ĐỐI KHÔNG GHI
        // ĐÈ!
        // Giữ nguyên toàn bộ trạng thái tiến độ người dùng đã thực hiện (DELIVERED,
        // IN_TRANSIT, các khối Blockchain đã đúc, dữ liệu cảm biến Cassandra...)
        Optional<FoodBatchDocument> existing = blockchainLedgerService.findBatchByCode(batchCode);
        if (existing.isPresent()) {
            log.info(
                    "[DATA-INIT] Lô hàng {} đã tồn tại trong CSDL (Trạng thái: {}). Giữ nguyên trạng thái và dữ liệu thực tế, không ghi đè lại!",
                    batchCode, existing.get().getStatus());
            return;
        }

        // 1. Chỉ làm sạch dữ liệu sổ cái và dữ liệu cảm biến khi lô hàng chưa từng tồn
        // tại
        blockchainLedgerService.clearChainForBatch(batchCode);
        cassandraTelemetryService.clearTelemetryForBatch(batchCode);

        boolean isDeliveredAndStocked = "ON_SHELF".equals(finalStatus) || "QC_ACCEPTED".equals(finalStatus)
                || "DELIVERED".equals(finalStatus);

        FoodBatchDocument batch = new FoodBatchDocument();
        batch.setBatchCode(batchCode);
        batch.setBatchQrCode("QR-BATCH-" + batchCode);
        batch.setProductName(productName);
        batch.setCategory(category);
        batch.setFarmName(farmName);
        batch.setCreatedBy(resolveDefaultCreatedBy(farmName, category));
        batch.setHarvestDate(Instant.now().minus(18, ChronoUnit.HOURS));
        batch.setStatus(finalStatus);
        batch.setUnitPrice(price);
        applyPackagingProfile(batch, batchCode, category, price, weightKg);
        batch.setStandards(List.of("VietGAP", "HACCP", "ISO-22000:2018"));
        batch.getDynamicAttributes().putAll(dynamicAttrs);

        Map<String, Object> cert = new LinkedHashMap<>();
        cert.put("name", "Chứng nhận An toàn Chuỗi thực phẩm TP.HCM");
        cert.put("cert_no", "SAFE-FOOD-2026-" + batchCode.substring(batchCode.length() - 3));
        cert.put("issuer", "Sở An Toàn Thực Phẩm TP.HCM");
        cert.put("valid_until", "2027-12-31");
        batch.getCertifications().add(cert);

        String primaryStore = (supermarkets != null && !supermarkets.isEmpty())
                ? supermarkets.get(0)
                : "Kho Tiếp Nhận Siêu Thị";
        String driverUsername = resolveDriverUsername(driverName, vehiclePlate);
        batch.getTransportJourney().put("vehicle_plate", vehiclePlate != null ? vehiclePlate : "");
        batch.getTransportJourney().put("driver_name", driverName != null ? driverName : "");
        batch.getTransportJourney().put("driver_username", driverUsername);
        batch.getTransportJourney().put("destination_store", primaryStore);
        batch.getTransportJourney().put("door_open", false);

        double[] farmCoordsInit = resolveFarmCoordinates(farmName, category);
        double[] storeCoordsInit = resolveStoreCoordinates(primaryStore);
        int initDistanceKm = resolveRegionalDistanceKm(farmName, farmCoordsInit, storeCoordsInit);
        batch.getTransportJourney().put("origin_coords", List.of(farmCoordsInit[0], farmCoordsInit[1]));
        batch.getTransportJourney().put("dest_coords", List.of(storeCoordsInit[0], storeCoordsInit[1]));
        batch.getTransportJourney().put("distance_km", initDistanceKm);

        String resolvedDevId = (vehiclePlate != null && !vehiclePlate.isBlank())
                ? MqttIngestionService.deriveDeviceId(null, vehiclePlate, batchCode)
                : "";
        if (isDeliveredAndStocked) {
            batch.getTransportJourney().put("iot_device_id", resolvedDevId);
            batch.getTransportJourney().put("route", farmName + " -> " + primaryStore);
            batch.getTransportJourney().put("status", "DELIVERED");
            batch.getTransportJourney().put("loading_confirmed", true);
            batch.getTransportJourney().put("departed_at", Instant.now().minus(6, ChronoUnit.HOURS).toString());
            batch.getTransportJourney().put("arrived_at", Instant.now().minus(3, ChronoUnit.HOURS).toString());
        } else {
            batch.getTransportJourney().put("iot_device_id", resolvedDevId);
            batch.getTransportJourney().put("route", "Đang lưu kho ban đầu tại " + farmName);
            batch.getTransportJourney().put("status", finalStatus);
            batch.getTransportJourney().put("loading_confirmed", false);
            batch.getQcInspection().clear();
        }

        // Sinh 5 mã QR Đơn vị sản phẩm trực tiếp trên instance batch hiện hành (tránh Reference Aliasing)
        List<FoodBatchDocument.ItemQrSerial> items = blockchainLedgerService.appendItemQrSerialsOnBatch(
                batch, 5, batch.getUnitWeightKg() != null ? batch.getUnitWeightKg() : weightKg, price);
        if (isDeliveredAndStocked) {
            items.forEach(i -> i.setStatus("ON_SHELF"));
        }
        blockchainLedgerService.saveFoodBatch(batch);

        double[] coords = resolveFarmCoordinates(farmName, category);
        double farmLat = coords[0];
        double farmLon = coords[1];
        double[] destCoords = resolveStoreCoordinates(primaryStore);
        double destLat = destCoords[0];
        double destLon = destCoords[1];

        List<SensorTelemetryDto> seededTelemetry = new ArrayList<>();
        if (isDeliveredAndStocked) {
            // Lô đã bàn giao & lên kệ: Sinh 15 điểm hành trình trên xe tải lạnh dọc đúng
            // tuyến nông trại -> siêu thị
            double batchTotalWt = batch.getTotalWeightKg() != null && batch.getTotalWeightKg() > 0
                    ? batch.getTotalWeightKg()
                    : 0.0;
            for (int i = 15; i >= 1; i--) {
                SensorTelemetryDto t = new SensorTelemetryDto();
                t.setBatchCode(batchCode);
                t.setCategoryCode(category);
                t.setDeviceId(resolvedDevId);
                t.setVehicleId(vehiclePlate);
                t.setProductName(productName);
                double progress = (15 - i) / 14.0;
                t.setTemperature(Math.round(avgTemp * 10.0) / 10.0);
                t.setHumidity(Math.round(avgHum * 10.0) / 10.0);
                t.setGasType(gasType);
                t.setGasPpm("NONE".equals(gasType) ? 0.0 : Math.max(0.0, Math.round(avgGas * 10.0) / 10.0));
                t.setWeightKg(batchTotalWt);
                t.setDoorOpen(false);
                t.setRelayCooling(false);
                t.setAlertTriggered("NORMAL");
                t.setLatitude(Math.round((farmLat + progress * (destLat - farmLat)) * 10000.0) / 10000.0);
                t.setLongitude(Math.round((farmLon + progress * (destLon - farmLon)) * 10000.0) / 10000.0);
                t.setTimestamp(Instant.now().minus(i * 15L, ChronoUnit.MINUTES));
                cassandraTelemetryService.appendTelemetryRow(t);
                seededTelemetry.add(t);
            }
        }
        // Lô chưa vận chuyển (CREATED / ASSIGNED_PENDING / READY_FOR_PICKUP):
        // Tuyệt đối KHÔNG sinh bản ghi telemetry ảo trước khi xe khởi hành.

        // Đúc Khối Block #0: GENESIS_BATCH_CREATED (Chứng thực xuất xứ nguồn gốc nông
        // trại)
        blockchainLedgerService.mintBlock(
                batchCode,
                "GENESIS_BATCH_CREATED",
                farmName,
                "PRODUCER",
                Map.of(
                        "productName", productName,
                        "category", category,
                        "unitCount", batch.getUnitCount(),
                        "packageCount", batch.getPackageCount(),
                        "totalWeightKg", batch.getTotalWeightKg(),
                        "unitPrice", batch.getUnitPrice(),
                        "attributes", dynamicAttrs),
                List.of("GENESIS|" + batchCode));

        // NẾU LÔ ĐÃ LÊN KỆ: Mới đúc tiếp các khối Block #1 (IoT xe lạnh), Block #2
        // (Inbound QC), Block #3 (Shelf FEFO)
        if (isDeliveredAndStocked) {
            List<String> merkleLeaves = cassandraTelemetryService.buildMerkleLeavesForBatch(batchCode);
            double realAvgTemp = Math.round(seededTelemetry.stream().filter(t -> t.getTemperature() != null)
                    .mapToDouble(SensorTelemetryDto::getTemperature).average().orElse(avgTemp) * 10.0) / 10.0;
            double realAvgHum = Math.round(seededTelemetry.stream().filter(t -> t.getHumidity() != null)
                    .mapToDouble(SensorTelemetryDto::getHumidity).average().orElse(avgHum) * 10.0) / 10.0;
            double realAvgGas = Math.round(seededTelemetry.stream().filter(t -> t.getGasPpm() != null)
                    .mapToDouble(SensorTelemetryDto::getGasPpm).average().orElse(avgGas) * 10.0) / 10.0;

            blockchainLedgerService.mintBlock(
                    batchCode,
                    "COLD_CHAIN_IOT_SYNCED",
                    "Xe tải lạnh " + vehiclePlate + " (" + resolvedDevId + ")",
                    "LOGISTICS_DRIVER",
                    Map.of("vehiclePlate", vehiclePlate, "avgTempC", realAvgTemp, "avgHumidity", realAvgHum, "gasType",
                            gasType, "avgGasPpm", realAvgGas),
                    merkleLeaves);

            String canonicalCat = MqttIngestionService.normalizeCategoryAlias(category);
            StorageProfile profile = profileRepository.findById(canonicalCat).orElse(null);
            List<SensorTelemetryDto> history = cassandraTelemetryService.getTelemetryByBatch(batchCode);
            Map<String, Object> aiEval = aiShelfLifePredictionService.evaluateBatchFreshnessAndTti(batchCode, profile,
                    history);

            batch.getQcInspection().put("inspector", "Trần Minh Khoa (QA/QC)");
            batch.getQcInspection().put("ttiFreshnessScore", aiEval.get("ttiFreshnessScore"));
            batch.getQcInspection().put("remainingShelfLifeHours", aiEval.get("remainingShelfLifeHours"));
            batch.getQcInspection().put("decision", "ACCEPTED");
            String inspectedTs = Instant.now().minus(2, ChronoUnit.HOURS).toString();
            batch.getQcInspection().put("inspectedAt", inspectedTs);
            batch.getQcInspection().put("signedAt", inspectedTs);
            blockchainLedgerService.saveFoodBatch(batch);

            blockchainLedgerService.mintBlock(
                    batchCode,
                    "INBOUND_QC_SMART_CONTRACT_APPROVED",
                    "Trần Minh Khoa (Cổng Nhập Kho Siêu Thị)",
                    "QC_INSPECTOR",
                    Map.of(
                            "decision", "ACCEPTED",
                            "ttiFreshnessScore", aiEval.get("ttiFreshnessScore"),
                            "remainingShelfLifeHours", aiEval.get("remainingShelfLifeHours"),
                            "telemetrySamplesVerified", history.size()),
                    merkleLeaves);

            String shelfName = (shelves != null && !shelves.isEmpty()) ? shelves.get(0) : ("Kệ " + category);
            double remHours = (aiEval.get("remainingShelfLifeHours") instanceof Number rn)
                    ? rn.doubleValue()
                    : (profile != null && profile.getBaseShelfLifeHours() != null
                            ? profile.getBaseShelfLifeHours().doubleValue() : 168.0);
            batch.getShelfAllocation().put("shelf_name", shelfName);
            batch.getShelfAllocation().put("staff_name", "Đỗ Quốc Bảo");
            batch.getShelfAllocation().put("stocked_at", Instant.now().minus(1, ChronoUnit.HOURS).toString());
            batch.getShelfAllocation().put("remaining_hours", remHours);
            blockchainLedgerService.saveFoodBatch(batch);

            blockchainLedgerService.mintBlock(
                    batchCode,
                    "SHELF_STOCKED_FEFO_ACTIVE",
                    "Đỗ Quốc Bảo (" + shelfName + ")",
                    "SHELF_OPERATOR",
                    Map.of("shelf", shelfName, "staffName", "Đỗ Quốc Bảo", "unitCount", batch.getUnitCount(),
                            "itemQrCount", items.size(), "fefoRemainingHours", remHours),
                    merkleLeaves);

            redisPolyglotService.updateFefoPriorityQueue(category, batchCode, remHours);

            List<String> serialCodes = items.stream().map(FoodBatchDocument.ItemQrSerial::getSerialCode)
                    .collect(Collectors.toList());
            neo4jSupplyChainService.upsertBatchToGraph(
                    batchCode,
                    productName,
                    category,
                    farmName,
                    vehiclePlate,
                    List.of(primaryStore),
                    List.of(shelfName),
                    serialCodes);
        } else {
            List<String> serialCodes = items.stream().map(FoodBatchDocument.ItemQrSerial::getSerialCode)
                    .collect(Collectors.toList());
            neo4jSupplyChainService.upsertBatchToGraph(
                    batchCode,
                    productName,
                    category,
                    farmName,
                    vehiclePlate,
                    Collections.emptyList(),
                    Collections.emptyList(),
                    serialCodes);
        }
    }

    private void applyPackagingProfile(FoodBatchDocument batch, String batchCode, String category, double price,
            double unitWeightKg) {
        int packageCount;
        double weightPerPackageKg;
        String packageUnit;
        int unitsPerPackage;

        switch (batchCode) {
            case "LOT-VEG-2026-001":
                packageCount = 60;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng carton VietGAP 5 lớp";
                unitsPerPackage = 20;
                break;
            case "LOT-FISH-2026-001":
                packageCount = 40;
                weightPerPackageKg = 12.0;
                packageUnit = "Thùng xốp bảo ôn ướp đá gel";
                unitsPerPackage = 30;
                break;
            case "LOT-MEAT-2026-002":
                packageCount = 50;
                weightPerPackageKg = 15.0;
                packageUnit = "Thùng bảo ôn chân không Chilled";
                unitsPerPackage = 30;
                break;
            case "LOT-FROZEN-2026-001":
                packageCount = 80;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng carton đông lạnh sâu IQF";
                unitsPerPackage = 20;
                break;
            case "LOT-DAIRY-2026-005":
                packageCount = 70;
                weightPerPackageKg = 12.0;
                packageUnit = "Két bơ sữa chuyên dụng tiêu chuẩn";
                unitsPerPackage = 12;
                break;
            case "LOT-DELI-2026-006":
                packageCount = 30;
                weightPerPackageKg = 12.0;
                packageUnit = "Thùng giữ nhiệt chân không Deli";
                unitsPerPackage = 10;
                break;
            case "LOT-VEG-2026-007":
                packageCount = 50;
                weightPerPackageKg = 8.0;
                packageUnit = "Thùng carton lạnh lót mút chống dập";
                unitsPerPackage = 16;
                break;
            case "LOT-SEA-2026-008":
                packageCount = 25;
                weightPerPackageKg = 12.0;
                packageUnit = "Thùng oxy giữ ẩm bọc xốp";
                unitsPerPackage = 10;
                break;
            case "LOT-VEG-2026-009":
                packageCount = 50;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng carton đục lỗ thông khí";
                unitsPerPackage = 10;
                break;
            case "LOT-MEAT-2026-010":
                packageCount = 60;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng bảo ôn Chilled MEATDeli";
                unitsPerPackage = 20;
                break;
            case "LOT-DAIRY-2026-011":
                packageCount = 40;
                weightPerPackageKg = 8.0;
                packageUnit = "Thùng xốp lạnh mini cách nhiệt";
                unitsPerPackage = 32;
                break;
            case "LOT-FROZEN-2026-012":
                packageCount = 50;
                weightPerPackageKg = 12.0;
                packageUnit = "Thùng carton xuất khẩu IQF";
                unitsPerPackage = 24;
                break;
            case "LOT-DELI-2026-013":
                packageCount = 25;
                weightPerPackageKg = 15.0;
                packageUnit = "Thùng giữ nhiệt nhôm inox cách nhiệt";
                unitsPerPackage = 10;
                break;
            case "LOT-VEG-2026-014":
                packageCount = 70;
                weightPerPackageKg = 12.0;
                packageUnit = "Thùng carton lót rơm bảo quản";
                unitsPerPackage = 12;
                break;
            case "LOT-VEG-2026-015":
                packageCount = 60;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng giấy carton Kraft hữu cơ";
                unitsPerPackage = 20;
                break;
            case "LOT-SEA-2026-016":
                packageCount = 20;
                weightPerPackageKg = 15.0;
                packageUnit = "Thùng xốp bảo ôn chuyên dụng sống";
                unitsPerPackage = 6;
                break;
            case "LOT-MEAT-2026-017":
                packageCount = 80;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng bảo ôn Chilled kháng khuẩn";
                unitsPerPackage = 20;
                break;
            case "LOT-DAIRY-2026-018":
                packageCount = 60;
                weightPerPackageKg = 8.0;
                packageUnit = "Thùng xốp lót đá khô bảo quản men";
                unitsPerPackage = 20;
                break;
            default:
                packageCount = 50;
                weightPerPackageKg = 10.0;
                packageUnit = "Thùng carton tiêu chuẩn";
                unitsPerPackage = 20;
                break;
        }

        double totalWeight = packageCount * weightPerPackageKg;
        batch.setPackageCount(packageCount);
        batch.setWeightPerPackageKg(weightPerPackageKg);
        batch.setPackageUnit(packageUnit);
        batch.setUnitsPerPackage(unitsPerPackage);
        batch.setTotalWeightKg(totalWeight);
        batch.setUnitCount(packageCount * unitsPerPackage);
        batch.setUnitWeightKg(
                unitWeightKg > 0 ? unitWeightKg : Math.round((weightPerPackageKg / unitsPerPackage) * 100.0) / 100.0);
    }

    /**
     * Đồng bộ lại trạng thái Redis (FEFO Sorted Set, POS Sold Set, Recall Blacklist
     * Set)
     * từ dữ liệu bền vững đang lưu trong MongoDB và MySQL sau mỗi lần khởi động lại
     * backend.
     */
    private void hydrateRedisFromPersistedState() {
        try {
            Set<String> soldSerials = new LinkedHashSet<>();
            Set<String> recalledSerials = new LinkedHashSet<>();

            List<com.smartchain.entity.OrderItem> allOrderItems = orderItemRepository.findAll();
            for (com.smartchain.entity.OrderItem o : allOrderItems) {
                String sCode = o.getSerialCode() != null ? o.getSerialCode().trim() : "";
                String oSt = o.getStatus() != null ? o.getStatus().toUpperCase() : "";
                if (!sCode.isEmpty() && (oSt.contains("SOLD") || oSt.contains("VOID"))) {
                    soldSerials.add(sCode);
                }
            }

            List<FoodBatchDocument> allBatches = blockchainLedgerService.findAllBatches();
            for (FoodBatchDocument b : allBatches) {
                String st = b.getStatus() != null ? b.getStatus().trim().toUpperCase() : "";
                boolean batchRecalled = st.contains("RECALL") || "QC_REJECTED".equals(st);

                if (b.getItemQrSerials() != null) {
                    for (FoodBatchDocument.ItemQrSerial item : b.getItemQrSerials()) {
                        String ist = item.getStatus() != null ? item.getStatus().toUpperCase() : "";
                        if (ist.contains("SOLD") || ist.contains("VOID")) {
                            soldSerials.add(item.getSerialCode());
                        }
                        if (batchRecalled || ist.contains("RECALL") || ist.contains("BLACKLIST")) {
                            recalledSerials.add(item.getSerialCode());
                        }
                    }
                }

                if ("ON_SHELF".equals(st)) {
                    String normCat = b.getCategory() != null
                            ? MqttIngestionService.normalizeCategoryAlias(b.getCategory())
                            : null;
                    StorageProfile profile = normCat != null
                            ? profileRepository.findById(normCat).orElse(null)
                            : null;
                    List<SensorTelemetryDto> history = cassandraTelemetryService.getTelemetryByBatch(b.getBatchCode());
                    Map<String, Object> aiEval = aiShelfLifePredictionService
                            .evaluateBatchFreshnessAndTti(b.getBatchCode(), profile, history);
                    double remHours = aiEval.get("remainingShelfLifeHours") instanceof Number n
                            ? n.doubleValue()
                            : (profile != null && profile.getBaseShelfLifeHours() != null
                                    ? profile.getBaseShelfLifeHours().doubleValue() : 0.0);
                    redisPolyglotService.updateFefoPriorityQueue(b.getCategory(), b.getBatchCode(), remHours);
                } else {
                    redisPolyglotService.removeFromFefoQueue(b.getCategory(), b.getBatchCode());
                }
            }

            redisPolyglotService.hydratePersistedSerials(soldSerials, recalledSerials);
            log.info("[REDIS-HYDRATE] Synced {} sold serials & {} recalled serials from persistent DBs.",
                    soldSerials.size(), recalledSerials.size());
        } catch (Exception e) {
            log.warn("[REDIS-HYDRATE] Non-fatal error hydrating Redis state: {}", e.getMessage());
        }
    }

    private int resolveRegionalDistanceKm(String farmName, double[] fromCoords, double[] toCoords) {
        String farm = farmName != null ? farmName.toLowerCase() : "";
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
        if (fromCoords != null && toCoords != null && fromCoords.length >= 2 && toCoords.length >= 2) {
            double r = 6371.0;
            double dLat = Math.toRadians(toCoords[0] - fromCoords[0]);
            double dLon = Math.toRadians(toCoords[1] - fromCoords[1]);
            double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                    + Math.cos(Math.toRadians(fromCoords[0])) * Math.cos(Math.toRadians(toCoords[0]))
                            * Math.sin(dLon / 2) * Math.sin(dLon / 2);
            double straight = 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            return (int) Math.max(10, Math.round(straight * 1.25));
        }
        return 60;
    }

    private void reconcileBatchConsistency() {
        int normalizedCount = 0;
        for (FoodBatchDocument batch : blockchainLedgerService.findAllBatches()) {
            boolean modified = false;
            Integer pkgCount = batch.getPackageCount();
            Double wpp = batch.getWeightPerPackageKg();
            Double totalWt = batch.getTotalWeightKg();
            if (pkgCount != null && pkgCount > 0 && totalWt != null && totalWt > 0) {
                double expectedTotal = pkgCount * (wpp != null ? wpp : 0.0);
                if (Math.abs(expectedTotal - totalWt) > 0.05) {
                    batch.setWeightPerPackageKg(Math.round((totalWt / pkgCount) * 100.0) / 100.0);
                    modified = true;
                }
            }
            if (batch.getUnitCount() != null && batch.getUnitCount() > 0 && totalWt != null && totalWt > 0) {
                double expectedUnitWt = Math.max(0.05, Math.round((totalWt / batch.getUnitCount()) * 100.0) / 100.0);
                if (batch.getUnitWeightKg() == null || Math.abs(batch.getUnitWeightKg() - expectedUnitWt) > 0.05) {
                    batch.setUnitWeightKg(expectedUnitWt);
                    modified = true;
                }
            }
            if (batch.getTransportJourney() == null) {
                batch.setTransportJourney(new LinkedHashMap<>());
                modified = true;
            }
            String dest = String.valueOf(batch.getTransportJourney().getOrDefault("destination_store", "")).trim();
            if (dest.isEmpty() || "null".equalsIgnoreCase(dest)) {
                dest = "Kho Tiếp Nhận Siêu Thị";
                batch.getTransportJourney().put("destination_store", dest);
                modified = true;
            }
            Object distObj = batch.getTransportJourney().get("distance_km");
            int distKm = distObj instanceof Number n ? n.intValue() : 0;
            if (distKm <= 0) {
                double[] originCoords = resolveFarmCoordinates(batch.getFarmName(), batch.getCategory());
                double[] destCoords = resolveStoreCoordinates(dest);
                distKm = resolveRegionalDistanceKm(batch.getFarmName(), originCoords, destCoords);
                batch.getTransportJourney().put("distance_km", distKm);
                modified = true;
            }
            String route = String.valueOf(batch.getTransportJourney().getOrDefault("route", "")).trim();
            if (route.isEmpty() || "null".equalsIgnoreCase(route)) {
                String originName = batch.getFarmName() != null && !batch.getFarmName().isBlank()
                        ? batch.getFarmName().trim()
                        : "Cơ sở sản xuất";
                batch.getTransportJourney().put("route", originName + " -> " + dest + " (" + distKm + " km)");
                modified = true;
            }
            if (modified) {
                blockchainLedgerService.saveFoodBatch(batch);
                normalizedCount++;
            }
        }
        if (normalizedCount > 0) {
            log.info("[BATCH-RECONCILE] Normalized weight & route consistency for {} persisted batch(es).",
                    normalizedCount);
        }
    }

    private String resolveDriverUsername(String driverName, String vehiclePlate) {
        String name = driverName != null ? driverName.trim().toLowerCase() : "";
        String plate = vehiclePlate != null ? vehiclePlate.trim().toUpperCase() : "";
        if (name.contains("hoàng nam") || "49C-567.89".equals(plate)) return "driver_01";
        if (name.contains("phạm tài xế") || "51D-998.12".equals(plate)) return "driver_02";
        if (name.contains("trần văn lái") || "62C-334.55".equals(plate)) return "driver_03";
        if (name.contains("thành đạt") || "51C-777.99".equals(plate)) return "driver_04";
        if (name.contains("quốc huy") || "49C-112.33".equals(plate)) return "driver_05";
        if (name.contains("gia bảo") || "61C-889.01".equals(plate)) return "driver_06";
        if (!plate.isEmpty()) {
            return userRepository.findAll().stream()
                    .filter(u -> u.getRole() != null && "LOGISTICS_DRIVER".equalsIgnoreCase(u.getRole().getRoleName()))
                    .filter(u -> plate.equalsIgnoreCase(u.getAssignedEntity() != null ? u.getAssignedEntity().trim() : ""))
                    .map(User::getUsername)
                    .findFirst()
                    .orElse("");
        }
        return "";
    }

    private void upgradeAllLegacyBlockchainSchemas() {
        int upgraded = 0;
        for (FoodBatchDocument batch : blockchainLedgerService.findAllBatches()) {
            try {
                if (blockchainLedgerService.upgradeLegacySchemaChainIfIntact(batch.getBatchCode())) {
                    upgraded++;
                }
            } catch (Exception e) {
                log.debug("[CHAIN-UPGRADE] Skipped batch {}: {}", batch.getBatchCode(), e.getMessage());
            }
        }
        if (upgraded > 0) {
            log.info("[CHAIN-UPGRADE] Upgraded {} legacy Blockchain ledger chain(s) to include actorRole in block hashes.", upgraded);
        }
    }

    private void reconcileLegacyBlockchainChains() {
        int repairedCount = 0;
        for (FoodBatchDocument batch : blockchainLedgerService.findAllBatches()) {
            try {
                List<String> leaves = cassandraTelemetryService.buildMerkleLeavesForBatch(batch.getBatchCode());
                if (blockchainLedgerService.reconcileLegacyChainAndMerkleAnchor(batch, leaves)) {
                    repairedCount++;
                }
            } catch (Exception e) {
                log.debug("[CHAIN-RECONCILE] Skipped batch {}: {}", batch.getBatchCode(), e.getMessage());
            }
        }
        if (repairedCount > 0) {
            log.info("[CHAIN-RECONCILE] Re-anchored and verified {} legacy Blockchain ledger chains.", repairedCount);
        }
    }
}
