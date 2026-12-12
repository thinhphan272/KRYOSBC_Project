package com.smartchain.controller;

import com.smartchain.entity.Role;
import com.smartchain.entity.User;
import com.smartchain.model.FoodBatchDocument;
import com.smartchain.repository.mysql.RoleRepository;
import com.smartchain.repository.mysql.UserRepository;
import com.smartchain.service.BlockchainLedgerService;
import com.smartchain.service.JwtService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/v1/auth")
@CrossOrigin(origins = "*")
public class AuthController {

    private static final Logger log = LoggerFactory.getLogger(AuthController.class);
    private static final Set<String> CANONICAL_ROLES = Set.of(
            "ADMIN", "PRODUCER", "QC_INSPECTOR", "LOGISTICS_DRIVER",
            "SHELF_OPERATOR", "CASHIER", "CONSUMER"
    );
    private static final Set<String> ACTIVE_TRANSIT_STATUSES = Set.of(
            "ASSIGNED_PENDING", "READY_FOR_PICKUP", "IN_TRANSIT"
    );

    @Value("${google.oauth.client-id:${VITE_GOOGLE_CLIENT_ID:}}")
    private String configuredGoogleClientId;

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final BlockchainLedgerService blockchainLedgerService;

    public AuthController(UserRepository userRepository,
                          RoleRepository roleRepository,
                          PasswordEncoder passwordEncoder,
                          JwtService jwtService,
                          BlockchainLedgerService blockchainLedgerService) {
        this.userRepository = userRepository;
        this.roleRepository = roleRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.blockchainLedgerService = blockchainLedgerService;
    }

    private static String safeStr(Map<?, ?> payload, String key) {
        if (payload == null) return "";
        Object val = payload.get(key);
        return val != null ? String.valueOf(val).trim() : "";
    }

    private static String safeRawPassword(Map<?, ?> payload, String key) {
        if (payload == null) return "";
        Object val = payload.get(key);
        return val != null ? String.valueOf(val) : "";
    }

    private static String clamp(String val, int maxLen) {
        if (val == null) return "";
        return val.length() > maxLen ? val.substring(0, maxLen) : val;
    }

    private static boolean isEmailVerified(Map<?, ?> gData) {
        if (gData == null) return false;
        Object ev = gData.get("email_verified");
        if (ev instanceof Boolean b) return b;
        if (ev != null) return "true".equalsIgnoreCase(String.valueOf(ev).trim());
        return false;
    }

    private List<String> findActiveBatchesOwnedByUser(User user) {
        String uname = user.getUsername() != null ? user.getUsername().trim().toLowerCase() : "";
        String plate = user.getAssignedEntity() != null
                ? user.getAssignedEntity().replaceAll("(?i)^Xe\\s*(tải|đông\\s*lạnh)?\\s*", "").trim().toUpperCase()
                : "";
        String role = user.getRoleName();
        return blockchainLedgerService.findAllBatches().stream()
                .filter(b -> {
                    String st = b.getStatus() != null ? b.getStatus().toUpperCase() : "";
                    if (!ACTIVE_TRANSIT_STATUSES.contains(st)) return false;
                    if ("LOGISTICS_DRIVER".equalsIgnoreCase(role)) {
                        Map<String, Object> tj = b.getTransportJourney();
                        String drvU = tj != null ? String.valueOf(tj.getOrDefault("driver_username", "")).trim().toLowerCase() : "";
                        String vp = tj != null ? String.valueOf(tj.getOrDefault("vehicle_plate", "")).trim().toUpperCase() : "";
                        return (!uname.isEmpty() && uname.equals(drvU)) || (!plate.isEmpty() && plate.equals(vp));
                    }
                    if ("PRODUCER".equalsIgnoreCase(role)) {
                        String cb = b.getCreatedBy() != null ? b.getCreatedBy().trim().toLowerCase() : "";
                        return !uname.isEmpty() && uname.equals(cb);
                    }
                    return false;
                })
                .map(FoodBatchDocument::getBatchCode)
                .toList();
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@RequestBody(required = false) Map<String, Object> payload) {
        String username = safeStr(payload, "username");
        String password = safeRawPassword(payload, "password");

        if (username.isEmpty() || password.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "MISSING_CREDENTIALS",
                    "message", "Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu!"
            ));
        }

        Optional<User> userOpt = userRepository.findByUsernameIgnoreCase(username);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(401).body(Map.of(
                    "status", "ERROR",
                    "error", "USER_NOT_FOUND",
                    "message", "Tài khoản không tồn tại trên hệ thống!"
            ));
        }

        User user = userOpt.get();
        if (!Boolean.TRUE.equals(user.getIsActive())) {
            return ResponseEntity.status(403).body(Map.of(
                    "status", "ERROR",
                    "error", "ACCOUNT_DISABLED",
                    "message", "Tài khoản đã bị tạm khóa hoặc vô hiệu hóa bởi Quản trị viên!"
            ));
        }

        boolean passwordValid = passwordEncoder.matches(password, user.getPasswordHash());
        if (!passwordValid) {
            return ResponseEntity.status(401).body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_CREDENTIALS",
                    "message", "Mật khẩu không chính xác!"
            ));
        }

        String roleName = user.getRole() != null ? user.getRole().getRoleName() : "CONSUMER";
        String token = jwtService.generateToken(user.getUsername(), roleName, user.getFullName());

        Map<String, Object> response = new HashMap<>();
        response.put("status", "SUCCESS");
        response.put("token", token);
        response.put("userId", user.getUserId());
        response.put("username", user.getUsername());
        response.put("fullName", user.getFullName());
        response.put("department", user.getDepartment());
        response.put("phone", user.getPhone() != null ? user.getPhone() : "");
        response.put("identityCard", user.getIdentityCard() != null ? user.getIdentityCard() : "");
        response.put("assignedEntity", user.getAssignedEntity() != null ? user.getAssignedEntity() : "");
        response.put("notes", user.getNotes() != null ? user.getNotes() : "");
        response.put("role", roleName);
        response.put("roleDescription", user.getRole() != null ? user.getRole().getDescription() : "");
        response.put("createdAt", user.getCreatedAt());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/google")
    public ResponseEntity<?> googleSignIn(@RequestBody(required = false) Map<String, Object> payload) {
        String email = "";
        String name = safeStr(payload, "name");
        String picture = safeStr(payload, "picture");
        String accessToken = safeStr(payload, "accessToken");
        String idToken = safeStr(payload, "idToken");
        if (idToken.isEmpty()) {
            idToken = safeStr(payload, "credential");
        }

        boolean verifiedByGoogle = false;
        if (!accessToken.isEmpty()) {
            try {
                RestTemplate rest = new RestTemplate();
                HttpHeaders headers = new HttpHeaders();
                headers.setBearerAuth(accessToken);
                HttpEntity<Void> req = new HttpEntity<>(headers);
                ResponseEntity<Map> gRes = rest.exchange(
                        "https://www.googleapis.com/oauth2/v3/userinfo",
                        HttpMethod.GET,
                        req,
                        Map.class
                );
                if (gRes.getStatusCode().is2xxSuccessful() && gRes.getBody() != null) {
                    Map<?, ?> gData = gRes.getBody();
                    if (gData.get("email") != null && isEmailVerified(gData)) {
                        email = String.valueOf(gData.get("email")).trim().toLowerCase();
                        verifiedByGoogle = !email.isEmpty();
                    }
                    if (gData.get("name") != null) {
                        name = String.valueOf(gData.get("name")).trim();
                    }
                    if (gData.get("picture") != null) {
                        picture = String.valueOf(gData.get("picture")).trim();
                    }
                }
            } catch (Exception ex) {
                log.warn("[GOOGLE-AUTH] Không thể gọi Google UserInfo API với accessToken: {}", ex.getMessage());
            }
        }
        if (!verifiedByGoogle && !idToken.isEmpty()) {
            try {
                RestTemplate rest = new RestTemplate();
                String encodedToken = URLEncoder.encode(idToken, StandardCharsets.UTF_8);
                ResponseEntity<Map> gRes = rest.getForEntity(
                        "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodedToken,
                        Map.class
                );
                if (gRes.getStatusCode().is2xxSuccessful() && gRes.getBody() != null) {
                    Map<?, ?> gData = gRes.getBody();
                    String aud = gData.get("aud") != null ? String.valueOf(gData.get("aud")).trim() : "";
                    String azp = gData.get("azp") != null ? String.valueOf(gData.get("azp")).trim() : "";
                    boolean audienceOk = configuredGoogleClientId == null || configuredGoogleClientId.isBlank()
                            || configuredGoogleClientId.equals(aud) || configuredGoogleClientId.equals(azp);
                    if (audienceOk && gData.get("email") != null && isEmailVerified(gData)) {
                        email = String.valueOf(gData.get("email")).trim().toLowerCase();
                        verifiedByGoogle = !email.isEmpty();
                    } else if (!audienceOk) {
                        log.warn("[GOOGLE-AUTH] Client ID audience mismatch: aud={}", aud);
                    }
                    if (gData.get("name") != null) {
                        name = String.valueOf(gData.get("name")).trim();
                    }
                    if (gData.get("picture") != null) {
                        picture = String.valueOf(gData.get("picture")).trim();
                    }
                }
            } catch (Exception ex) {
                log.warn("[GOOGLE-AUTH] Không thể xác thực id_token qua Google TokenInfo API: {}", ex.getMessage());
            }
        }

        if (!verifiedByGoogle || email.isEmpty()) {
            return ResponseEntity.status(401).body(Map.of(
                    "status", "ERROR",
                    "error", "GOOGLE_TOKEN_INVALID",
                    "message", "Xác thực Google OAuth thất bại, email chưa được Google xác minh hoặc token không khớp Client ID!"
            ));
        }

        String baseUsername = email.split("@")[0].replaceAll("[^a-z0-9_]", "_");
        if (baseUsername.isEmpty()) {
            baseUsername = "user";
        }
        String emailSuffix = Integer.toHexString(email.hashCode());
        String expectedNotes = "Google OAuth: " + email;
        String baseClamped = clamp(baseUsername, 38);
        String googleScopedUsername = clamp("g_" + baseClamped + "_" + emailSuffix, 50);

        User user = null;
        Optional<User> scopedOpt = userRepository.findByUsernameIgnoreCase(googleScopedUsername);
        if (scopedOpt.isPresent()) {
            user = scopedOpt.get();
        } else {
            Optional<User> legacyOpt = userRepository.findByUsernameIgnoreCase(clamp(baseUsername, 50));
            if (legacyOpt.isPresent()) {
                User candidate = legacyOpt.get();
                String existingRole = candidate.getRoleName();
                String existingNotes = candidate.getNotes() != null ? candidate.getNotes() : "";
                boolean isGenuineGoogleConsumer = "CONSUMER".equalsIgnoreCase(existingRole)
                        && existingNotes.equalsIgnoreCase(expectedNotes);
                if (isGenuineGoogleConsumer) {
                    user = candidate;
                }
            }
        }

        String finalUsername = (user != null) ? user.getUsername() : googleScopedUsername;

        if (user != null) {
            if (!Boolean.TRUE.equals(user.getIsActive())) {
                return ResponseEntity.status(403).body(Map.of(
                        "status", "ERROR",
                        "error", "ACCOUNT_DISABLED",
                        "message", "Tài khoản đã bị tạm khóa hoặc vô hiệu hóa!"
                ));
            }
            if (!name.isEmpty() && (user.getFullName() == null || user.getFullName().contains("Google User"))) {
                user.setFullName(clamp(name, 100));
                userRepository.save(user);
            }
        } else {
            Role consumerRole = roleRepository.findByRoleName("CONSUMER")
                    .orElseGet(() -> roleRepository.save(new Role("CONSUMER", "Khách hàng Tiêu dùng Quét mã QR")));
            user = new User(
                    finalUsername,
                    passwordEncoder.encode("google_oauth_" + UUID.randomUUID()),
                    clamp(name.isEmpty() ? ("Google User (" + finalUsername + ")") : name, 100),
                    "Public Consumer",
                    consumerRole
            );
            user.setPhone(clamp(safeStr(payload, "phone"), 30));
            user.setAssignedEntity(clamp(email, 100));
            user.setIsActive(true);
            user.setNotes(clamp(expectedNotes, 255));
            user = userRepository.save(user);
        }

        String roleName = user.getRole() != null ? user.getRole().getRoleName() : "CONSUMER";
        String token = jwtService.generateToken(user.getUsername(), roleName, user.getFullName());

        Map<String, Object> response = new HashMap<>();
        response.put("status", "SUCCESS");
        response.put("token", token);
        response.put("userId", user.getUserId());
        response.put("username", user.getUsername());
        response.put("fullName", user.getFullName());
        response.put("department", user.getDepartment());
        response.put("phone", user.getPhone() != null ? user.getPhone() : "");
        response.put("identityCard", user.getIdentityCard() != null ? user.getIdentityCard() : "");
        response.put("assignedEntity", user.getAssignedEntity() != null ? user.getAssignedEntity() : email);
        response.put("notes", user.getNotes() != null ? user.getNotes() : "");
        response.put("email", email);
        response.put("picture", picture);
        response.put("role", roleName);
        response.put("roleDescription", user.getRole() != null ? user.getRole().getDescription() : "");
        response.put("authProvider", "GOOGLE_GMAIL");
        response.put("createdAt", user.getCreatedAt());
        return ResponseEntity.ok(response);
    }

    @PostMapping("/register")
    public ResponseEntity<?> register(@RequestBody(required = false) Map<String, Object> payload) {
        String username = safeStr(payload, "username");
        String password = safeRawPassword(payload, "password");
        String rawFullName = safeStr(payload, "fullName");
        String fullName = rawFullName.isEmpty() ? username : rawFullName;
        String rawDept = safeStr(payload, "department");
        String department = rawDept.isEmpty() ? "Public Consumer" : rawDept;
        String rawRole = safeStr(payload, "role").toUpperCase();
        final String roleName = rawRole.isEmpty() ? "CONSUMER" : rawRole;

        if (username.isEmpty() || password.length() < 3) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Tên đăng nhập không được trống và mật khẩu phải có ít nhất 3 ký tự!"
            ));
        }
        if (username.length() > 50 || fullName.length() > 100) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Tên đăng nhập tối đa 50 ký tự và Họ tên tối đa 100 ký tự!"
            ));
        }

        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdminCaller = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));

        if (!"CONSUMER".equalsIgnoreCase(roleName) && !isAdminCaller) {
            if ("ADMIN".equalsIgnoreCase(roleName)) {
                return ResponseEntity.status(403).body(Map.of(
                        "status", "ERROR",
                        "error", "ADMIN_SELF_REGISTRATION_FORBIDDEN",
                        "message", "Nghiêm cấm tự đăng ký tài khoản Quản trị viên (ADMIN)!"
                ));
            }
            return ResponseEntity.status(403).body(Map.of(
                    "status", "ERROR",
                    "error", "ENTERPRISE_ROLE_RESTRICTED",
                    "message", "Chỉ được phép tự đăng ký tài khoản Khách hàng (CONSUMER). Tài khoản Doanh nghiệp phải do Quản trị viên (ADMIN) cấp phát!"
            ));
        }

        if (userRepository.existsByUsernameIgnoreCase(username)) {
            return ResponseEntity.status(409).body(Map.of(
                    "status", "ERROR",
                    "error", "USERNAME_ALREADY_EXISTS",
                    "message", "Tài khoản '" + username + "' đã tồn tại trên hệ thống, vui lòng chọn tên đăng nhập khác!"
            ));
        }

        if (!CANONICAL_ROLES.contains(roleName)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_ROLE",
                    "message", "Vai trò không hợp lệ: " + roleName
            ));
        }

        Role role = roleRepository.findByRoleName(roleName)
                .orElseGet(() -> roleRepository.save(new Role(roleName, "Vai trò " + roleName)));

        User newUser = new User(
                username,
                passwordEncoder.encode(password),
                fullName,
                clamp(department, 50),
                role
        );
        newUser.setPhone(clamp(safeStr(payload, "phone"), 30));
        newUser.setIdentityCard(clamp(safeStr(payload, "identityCard"), 30));
        // Chống chiếm quyền Google OAuth Pre-Account-Hijacking: Người tự đăng ký không được tự gán assignedEntity/notes kiểu Google OAuth
        if (isAdminCaller) {
            newUser.setAssignedEntity(clamp(safeStr(payload, "assignedEntity"), 100));
            newUser.setNotes(clamp(safeStr(payload, "notes"), 255));
        } else {
            newUser.setAssignedEntity("Khách Hàng Tự Đăng Ký");
            newUser.setNotes("Self Registered Consumer");
        }
        newUser.setIsActive(true);
        newUser.setCreatedAt(Instant.now());
        User saved = userRepository.save(newUser);

        String token = jwtService.generateToken(saved.getUsername(), role.getRoleName(), saved.getFullName());

        Map<String, Object> response = new HashMap<>();
        response.put("status", "SUCCESS");
        response.put("message", "Đăng ký tài khoản mới thành công trên MySQL (users & roles)!");
        response.put("token", token);
        response.put("userId", saved.getUserId());
        response.put("username", saved.getUsername());
        response.put("fullName", saved.getFullName());
        response.put("department", saved.getDepartment());
        response.put("phone", saved.getPhone());
        response.put("identityCard", saved.getIdentityCard());
        response.put("assignedEntity", saved.getAssignedEntity());
        response.put("notes", saved.getNotes());
        response.put("role", role.getRoleName());
        return ResponseEntity.status(201).body(response);
    }

    @PostMapping("/users")
    public ResponseEntity<?> adminCreateUser(@RequestBody(required = false) Map<String, Object> payload) {
        String username = safeStr(payload, "username");
        String password = safeRawPassword(payload, "password");
        String fullName = safeStr(payload, "fullName");
        String department = safeStr(payload, "department");
        String roleName = safeStr(payload, "role").toUpperCase();

        if (username.isEmpty() || password.length() < 3 || fullName.isEmpty() || roleName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Vui lòng nhập đầy đủ Tên đăng nhập, Mật khẩu (>= 3 ký tự), Họ tên và Vai trò!"
            ));
        }
        if (username.length() > 50 || fullName.length() > 100) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Tên đăng nhập tối đa 50 ký tự và Họ tên tối đa 100 ký tự!"
            ));
        }

        if (!CANONICAL_ROLES.contains(roleName)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "INVALID_ROLE",
                    "message", "Vai trò không hợp lệ: " + roleName
            ));
        }
        if (userRepository.existsByUsernameIgnoreCase(username)) {
            return ResponseEntity.status(409).body(Map.of(
                    "status", "ERROR",
                    "error", "USERNAME_ALREADY_EXISTS",
                    "message", "Tài khoản '" + username + "' đã tồn tại trên hệ thống, vui lòng chọn tên đăng nhập khác!"
            ));
        }

        Role role = roleRepository.findByRoleName(roleName)
                .orElseGet(() -> roleRepository.save(new Role(roleName, "Vai trò " + roleName)));

        User newUser = new User(
                username,
                passwordEncoder.encode(password),
                fullName,
                clamp(department.isEmpty() ? roleName : department, 50),
                role
        );
        newUser.setPhone(clamp(safeStr(payload, "phone"), 30));
        newUser.setIdentityCard(clamp(safeStr(payload, "identityCard"), 30));
        newUser.setAssignedEntity(clamp(safeStr(payload, "assignedEntity"), 100));
        newUser.setNotes(clamp(safeStr(payload, "notes"), 255));
        newUser.setIsActive(true);
        newUser.setCreatedAt(Instant.now());
        User saved = userRepository.save(newUser);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "SUCCESS");
        response.put("message", "Cấp phát tài khoản mới thành công trên MySQL!");
        response.put("userId", saved.getUserId());
        response.put("username", saved.getUsername());
        response.put("fullName", saved.getFullName());
        response.put("department", saved.getDepartment());
        response.put("phone", saved.getPhone());
        response.put("identityCard", saved.getIdentityCard());
        response.put("assignedEntity", saved.getAssignedEntity());
        response.put("notes", saved.getNotes());
        response.put("role", role.getRoleName());
        response.put("isActive", saved.getIsActive());
        response.put("createdAt", saved.getCreatedAt());
        return ResponseEntity.status(201).body(response);
    }

    @PatchMapping("/users/{userId}/status")
    public ResponseEntity<?> updateUserStatus(@PathVariable String userId,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        Optional<User> userOpt = userRepository.findById(userId);
        if (userOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        User user = userOpt.get();
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        String callerName = auth != null ? auth.getName() : "";

        Boolean isActive;
        if (payload != null && payload.containsKey("isActive") && payload.get("isActive") != null) {
            Object raw = payload.get("isActive");
            isActive = (raw instanceof Boolean b) ? b : Boolean.parseBoolean(String.valueOf(raw));
        } else {
            isActive = !Boolean.TRUE.equals(user.getIsActive());
        }

        if (!isActive && ("admin".equalsIgnoreCase(user.getUsername()) || user.getUsername().equalsIgnoreCase(callerName))) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "error", "SELF_OR_ROOT_LOCK_FORBIDDEN",
                    "message", "Không thể tự khóa tài khoản đang đăng nhập hoặc tài khoản quản trị gốc (admin)!"
            ));
        }

        user.setIsActive(isActive);
        userRepository.save(user);

        return ResponseEntity.ok(Map.of(
                "status", "SUCCESS",
                "userId", user.getUserId(),
                "username", user.getUsername(),
                "isActive", user.getIsActive(),
                "message", isActive ? "Đã kích hoạt lại tài khoản" : "Đã khóa tài khoản"
        ));
    }

    @PostMapping("/change-password")
    public ResponseEntity<?> changePassword(@RequestBody(required = false) Map<String, Object> payload) {
        String username = safeStr(payload, "username");
        String oldPassword = safeRawPassword(payload, "oldPassword");
        String newPassword = safeRawPassword(payload, "newPassword");

        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isAdminCaller = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()) || "ADMIN".equals(a.getAuthority()));
        if (username.isEmpty() && auth != null) {
            username = auth.getName();
        }
        if (auth == null || (!isAdminCaller && !username.equalsIgnoreCase(auth.getName()))) {
            return ResponseEntity.status(403).body(Map.of(
                    "status", "ERROR",
                    "error", "FORBIDDEN_RBAC",
                    "message", "Không có quyền đổi mật khẩu cho tài khoản khác!"
            ));
        }

        Optional<User> userOpt = userRepository.findByUsernameIgnoreCase(username);
        if (userOpt.isEmpty()) {
            return ResponseEntity.status(404).body(Map.of("status", "ERROR", "message", "Không tìm thấy người dùng!"));
        }
        User user = userOpt.get();
        if (!isAdminCaller && !passwordEncoder.matches(oldPassword, user.getPasswordHash())) {
            return ResponseEntity.status(401).body(Map.of("status", "ERROR", "message", "Mật khẩu hiện tại không đúng!"));
        }
        if (newPassword.length() < 3) {
            return ResponseEntity.badRequest().body(Map.of("status", "ERROR", "message", "Mật khẩu mới phải từ 3 ký tự trở lên!"));
        }
        user.setPasswordHash(passwordEncoder.encode(newPassword));
        userRepository.save(user);
        return ResponseEntity.ok(Map.of("status", "SUCCESS", "message", "Đổi mật khẩu BCrypt thành công!"));
    }

    @PutMapping("/users/{userId}")
    public ResponseEntity<?> updateUser(@PathVariable String userId,
                                        @RequestBody(required = false) Map<String, Object> payload) {
        Optional<User> userOpt = userRepository.findById(userId);
        if (userOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        User user = userOpt.get();
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        String callerName = auth != null ? auth.getName() : "";
        boolean isRootAdmin = "admin".equalsIgnoreCase(user.getUsername());
        boolean isSelf = user.getUsername().equalsIgnoreCase(callerName);

        String fullName = safeStr(payload, "fullName");
        if (!fullName.isEmpty()) {
            user.setFullName(clamp(fullName, 100));
        }
        if (payload != null && payload.containsKey("department") && payload.get("department") != null) {
            user.setDepartment(clamp(safeStr(payload, "department"), 50));
        }
        if (payload != null && payload.containsKey("phone") && payload.get("phone") != null) {
            user.setPhone(clamp(safeStr(payload, "phone"), 30));
        }
        if (payload != null && payload.containsKey("identityCard") && payload.get("identityCard") != null) {
            user.setIdentityCard(clamp(safeStr(payload, "identityCard"), 30));
        }
        String newAssignedEntity = null;
        if (payload != null && payload.containsKey("assignedEntity") && payload.get("assignedEntity") != null) {
            newAssignedEntity = clamp(safeStr(payload, "assignedEntity"), 100);
            user.setAssignedEntity(newAssignedEntity);
        }
        if (payload != null && payload.containsKey("notes") && payload.get("notes") != null) {
            user.setNotes(clamp(safeStr(payload, "notes"), 255));
        }
        String newPassword = safeRawPassword(payload, "password");
        if (!newPassword.isEmpty()) {
            if (newPassword.length() < 3) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "message", "Mật khẩu mới phải từ 3 ký tự trở lên!"
                ));
            }
            user.setPasswordHash(passwordEncoder.encode(newPassword));
        }
        String oldRole = user.getRoleName();
        String newRole = safeStr(payload, "role").toUpperCase();
        if (!newRole.isEmpty()) {
            if (!CANONICAL_ROLES.contains(newRole)) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "error", "INVALID_ROLE",
                        "message", "Vai trò không hợp lệ: " + newRole
                ));
            }
            if ((isRootAdmin || isSelf) && !"ADMIN".equals(newRole)) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "message", "Không thể hạ quyền tài khoản Quản trị gốc hoặc tài khoản đang đăng nhập!"
                ));
            }
            if (!oldRole.equalsIgnoreCase(newRole)) {
                List<String> activeBatches = findActiveBatchesOwnedByUser(user);
                if (!activeBatches.isEmpty()) {
                    return ResponseEntity.status(409).body(Map.of(
                            "status", "ERROR",
                            "error", "ACTIVE_BATCHES_EXIST",
                            "message", "Không thể đổi vai trò khi nhân sự đang giữ các lô hàng vận hành: " + String.join(", ", activeBatches)
                    ));
                }
            }
            Role role = roleRepository.findByRoleName(newRole)
                    .orElseGet(() -> roleRepository.save(new Role(newRole, "Vai trò " + newRole)));
            user.setRole(role);
        }
        if (payload != null && payload.containsKey("isActive") && payload.get("isActive") != null) {
            Object raw = payload.get("isActive");
            boolean nextActive = (raw instanceof Boolean b) ? b : Boolean.parseBoolean(String.valueOf(raw));
            if (!nextActive && (isRootAdmin || isSelf)) {
                return ResponseEntity.badRequest().body(Map.of(
                        "status", "ERROR",
                        "message", "Không thể vô hiệu hóa tài khoản Quản trị gốc hoặc tài khoản đang đăng nhập!"
                ));
            }
            user.setIsActive(nextActive);
        }
        userRepository.save(user);

        // Nếu cập nhật biển số cho tài xế, đồng bộ các lô tiền hành trình (ASSIGNED_PENDING / READY_FOR_PICKUP)
        if ("LOGISTICS_DRIVER".equalsIgnoreCase(user.getRoleName()) && newAssignedEntity != null && !newAssignedEntity.isBlank()) {
            String cleanPlate = newAssignedEntity.replaceAll("(?i)^Xe\\s*(tải|đông\\s*lạnh)?\\s*", "").trim().toUpperCase();
            if (!cleanPlate.isEmpty() && !cleanPlate.contains("CHƯA")) {
                for (FoodBatchDocument b : blockchainLedgerService.findAllBatches()) {
                    String st = b.getStatus() != null ? b.getStatus().toUpperCase() : "";
                    if ("ASSIGNED_PENDING".equals(st) || "READY_FOR_PICKUP".equals(st)) {
                        String drvU = String.valueOf(b.getTransportJourney().getOrDefault("driver_username", ""));
                        if (user.getUsername().equalsIgnoreCase(drvU)) {
                            b.getTransportJourney().put("vehicle_plate", cleanPlate);
                            b.getTransportJourney().put("driver_name", user.getFullName());
                            b.getTransportJourney().put("iot_device_id", "ESP32-" + cleanPlate.replaceAll("[^A-Z0-9]", ""));
                            blockchainLedgerService.saveFoodBatch(b);
                        }
                    }
                }
            }
        }

        return ResponseEntity.ok(Map.of(
                "status", "SUCCESS",
                "message", "Cập nhật hồ sơ tài khoản thành công!",
                "userId", user.getUserId()
        ));
    }

    @DeleteMapping("/users/{userId}")
    public ResponseEntity<?> deleteUser(@PathVariable String userId) {
        Optional<User> userOpt = userRepository.findById(userId);
        if (userOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        User user = userOpt.get();
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        String callerName = auth != null ? auth.getName() : "";

        if ("admin".equalsIgnoreCase(user.getUsername()) || user.getUsername().equalsIgnoreCase(callerName)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "status", "ERROR",
                    "message", "Không thể xóa tài khoản Quản trị viên tối cao hoặc tài khoản đang đăng nhập!"
            ));
        }

        List<String> activeBatches = findActiveBatchesOwnedByUser(user);
        if (!activeBatches.isEmpty()) {
            return ResponseEntity.status(409).body(Map.of(
                    "status", "ERROR",
                    "error", "ACTIVE_BATCHES_EXIST",
                    "message", "Không thể xóa nhân sự khi vẫn còn lô hàng đang vận hành (" + String.join(", ", activeBatches) + "). Hãy bàn giao/thu hồi lô trước!"
            ));
        }

        userRepository.delete(user);
        return ResponseEntity.ok(Map.of(
                "status", "SUCCESS",
                "message", "Đã xóa tài khoản " + user.getUsername() + " thành công!"
        ));
    }

    @GetMapping("/users")
    public ResponseEntity<List<Map<String, Object>>> getAllUsers() {
        List<Map<String, Object>> list = userRepository.findAll().stream().map(u -> {
            Map<String, Object> m = new HashMap<>();
            m.put("userId", u.getUserId());
            m.put("username", u.getUsername());
            m.put("fullName", u.getFullName());
            m.put("department", u.getDepartment());
            m.put("phone", u.getPhone() != null ? u.getPhone() : "");
            m.put("identityCard", u.getIdentityCard() != null ? u.getIdentityCard() : "");
            m.put("assignedEntity", u.getAssignedEntity() != null ? u.getAssignedEntity() : "");
            m.put("notes", u.getNotes() != null ? u.getNotes() : "");
            m.put("role", u.getRole() != null ? u.getRole().getRoleName() : "CONSUMER");
            m.put("roleDescription", u.getRole() != null ? u.getRole().getDescription() : "");
            m.put("isActive", u.getIsActive());
            m.put("createdAt", u.getCreatedAt());
            return m;
        }).toList();
        return ResponseEntity.ok(list);
    }

    @GetMapping("/roles")
    public ResponseEntity<List<Role>> getAllRoles() {
        return ResponseEntity.ok(
                roleRepository.findAll().stream()
                        .filter(r -> r.getRoleName() != null && CANONICAL_ROLES.contains(r.getRoleName().toUpperCase()))
                        .toList()
        );
    }
}
