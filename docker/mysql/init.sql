-- Khởi tạo Cơ sở Dữ liệu MySQL cho Hệ thống SmartChain Traceability
SET NAMES utf8mb4;
SET CHARACTER SET utf8mb4;
CREATE DATABASE IF NOT EXISTS supermarket_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE supermarket_db;

-- 1. Bảng phân quyền RBAC
CREATE TABLE IF NOT EXISTS roles (
    role_id INT AUTO_INCREMENT PRIMARY KEY,
    role_name VARCHAR(50) NOT NULL UNIQUE,
    description VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS users (
    user_id VARCHAR(36) PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    role_id INT NOT NULL,
    department VARCHAR(50),
    phone VARCHAR(30),
    identity_card VARCHAR(30),
    assigned_entity VARCHAR(100),
    notes VARCHAR(255),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id) REFERENCES roles(role_id)
);

-- 2. Bảng Cấu hình Ngưỡng Bảo Quản Vi Khí Hậu Chuẩn cho 6 ngành hàng thực phẩm (Mục 7.1)
CREATE TABLE IF NOT EXISTS storage_profiles (
    category_code VARCHAR(30) PRIMARY KEY, -- "CHILLED_MEAT", "FRESH_SEAFOOD", "VEG_FRUIT", "DAIRY", "DEEP_FROZEN", "DELI_HOT"
    category_name VARCHAR(100) NOT NULL,
    min_temp DECIMAL(5,2) NOT NULL,            -- Độ C (Hỗ trợ cả nhiệt độ âm sâu -30 C)
    max_temp DECIMAL(5,2) NOT NULL,
    min_humidity DECIMAL(5,2) NOT NULL,        -- % RH
    max_humidity DECIMAL(5,2) NOT NULL,
    gas_type VARCHAR(20) NOT NULL DEFAULT 'NONE', -- "NH3", "TMA", "C2H4", "NONE"
    max_gas DECIMAL(6,2) NOT NULL DEFAULT 0.0,   -- ppm
    shelf_life_days INT DEFAULT 7,
    base_shelf_life_hours INT NOT NULL DEFAULT 168, -- Giờ tuổi thọ tiêu chuẩn
    arrhenius_activation_energy DECIMAL(8,2),  -- Năng lượng hoạt hóa Ea (kJ/mol) dùng tính TTI
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 3. Bảng sản phẩm đơn vị bán lẻ tại quầy
CREATE TABLE IF NOT EXISTS order_items (
    item_id VARCHAR(36) PRIMARY KEY,
    serial_code VARCHAR(100) NOT NULL UNIQUE,
    batch_code VARCHAR(50) NOT NULL,
    category_code VARCHAR(30) NOT NULL,
    product_name VARCHAR(150) NOT NULL,
    weight_kg DECIMAL(10,3) NOT NULL,
    price DECIMAL(12,2) NOT NULL,
    status VARCHAR(30) DEFAULT 'PACKED', -- PACKED, ON_SHELF, SOLD, RECALLED
    cashier_id VARCHAR(100),
    sold_at TIMESTAMP NULL
);

-- Khởi tạo 7 Role chuẩn tách biệt trong chuỗi cung ứng siêu thị đa ngành hàng
INSERT IGNORE INTO roles (role_id, role_name, description) VALUES
(1, 'ADMIN', 'Quản trị viên hệ thống siêu thị'),
(2, 'PRODUCER', 'Nhà cung cấp nông trại / tàu cá'),
(3, 'QC_INSPECTOR', 'Kiểm định chất lượng & Cổng tiếp nhận KCS'),
(4, 'LOGISTICS_DRIVER', 'Tài xế xe lạnh đa nhiệt độ'),
(6, 'SHELF_OPERATOR', 'Nhân viên quản lý quầy kệ'),
(7, 'CASHIER', 'Thu ngân quầy POS'),
(8, 'CONSUMER', 'Người tiêu dùng tra cứu');

-- Khởi tạo tài khoản mẫu đồng bộ 100% với DataInitializerService (Mật khẩu chuẩn BCrypt cho chuỗi '123')
INSERT IGNORE INTO users (user_id, username, password_hash, full_name, role_id, department, phone, identity_card, assigned_entity, is_active) VALUES
('U001', 'admin', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Nguyễn Quản Trị', 1, 'IT & Security', '0909-001-001', '079090001111', 'Trung Tâm Điều Hành Chuỗi Lạnh', TRUE),
('U002', 'farm_dalat', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Vũ Đình Trọng', 2, 'Farm & Processing', '0912-345-678', '068090002222', 'Nông Trại Công Nghệ Cao LangBiang', TRUE),
('U003', 'qc_gate', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Trần Minh Khoa', 3, 'Quality Assurance', '0903-888-999', '079091005678', 'Trạm Kiểm Định KCS Cổng Tiếp Nhận 1', TRUE),
('U004', 'driver_01', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Lê Hoàng Nam', 4, 'Cold-Chain Logistics', '0918-234-567', '049092001234', '49C-567.89', TRUE),
('U006', 'shelf_staff', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Đỗ Quốc Bảo', 6, 'Store Operations', '0945-667-788', '079094004455', 'Quầy Kệ Mát FEFO A1 & B2 Quận 7', TRUE),
('U007', 'pos_01', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Nguyễn Mai Anh', 7, 'POS Checkout', '0934-567-890', '079095009876', 'Quầy Thu Ngân POS-01 Quận 7', TRUE),
('U008', 'customer', '$2a$10$Slqpc3cJ8HjA9PzHkobHV.L8ZG2ZuzEIPxYjvpmqpSwglBP5ALGze', 'Lê Minh Tuấn', 8, 'Public Consumer', '0988-123-456', '079098007788', 'Khách Hàng Thành Viên Bạch Kim', TRUE);

-- Khởi tạo dữ liệu chuẩn cho 6 ngành hàng thực phẩm siêu thị
INSERT IGNORE INTO storage_profiles (category_code, category_name, min_temp, max_temp, min_humidity, max_humidity, gas_type, max_gas, shelf_life_days, base_shelf_life_hours, arrhenius_activation_energy) VALUES
('CHILLED_MEAT', 'Thịt Tươi Sống Mát', 0.0, 4.0, 80.0, 85.0, 'NH3', 40.0, 5, 120, 65.5),
('FRESH_SEAFOOD', 'Thủy Hải Sản Tươi Ướp Đá', 0.0, 2.0, 90.0, 98.0, 'TMA', 25.0, 3, 72, 85.2),
('VEG_FRUIT', 'Rau Củ Quả & Trái Cây Tươi', 8.0, 12.0, 85.0, 95.0, 'C2H4', 30.0, 7, 168, 50.0),
('DAIRY', 'Sữa Tươi & Bơ Sữa Thanh Trùng', 2.0, 6.0, 60.0, 70.0, 'NONE', 0.0, 10, 240, 75.0),
('DEEP_FROZEN', 'Thực Phẩm Đông Lạnh Sâu', -30.0, -18.0, 70.0, 85.0, 'NONE', 0.0, 90, 2160, 40.0),
('DELI_HOT', 'Thực Phẩm Nóng Chế Biến Sẵn', 60.0, 85.0, 40.0, 60.0, 'NONE', 0.0, 1, 12, 30.0);
