// Khởi tạo Indexes cho toàn bộ các MongoDB Collections đang hoạt động
db = db.getSiblingDB('supermarket_mongo');

// 1. Indexes cho collection Lô hàng thực phẩm đa hình & truy xuất QR
db.food_batches.createIndex({ "batch_code": 1 }, { unique: true });
db.food_batches.createIndex({ "batch_qr_code": 1 });
db.food_batches.createIndex({ "item_qr_serials.serial_code": 1 });
db.food_batches.createIndex({ "category": 1 });
db.food_batches.createIndex({ "status": 1 });
db.food_batches.createIndex({ "created_at": -1 });

// 2. Indexes cho collection Sổ cái khối Blockchain
db.blockchain_ledger.createIndex({ "batch_code": 1, "index": 1 }, { unique: true });
db.blockchain_ledger.createIndex({ "current_hash": 1 }, { unique: true });
db.blockchain_ledger.createIndex({ "timestamp": -1 });

// 3. Indexes cho collection Telemetry fallback / lịch sử IoT
db.sensor_telemetry.createIndex({ "batch_code": 1, "recorded_at": -1 });

// 4. Indexes cho collection Lịch sử chuyến xe lạnh
db.driver_trips.createIndex({ "tripId": 1 }, { unique: true });
db.driver_trips.createIndex({ "batchCode": 1 });
db.driver_trips.createIndex({ "vehiclePlate": 1, "completedAt": -1 });

// 5. Indexes cho collection Sổ tay khách hàng
db.consumer_bookmarks.createIndex({ "username": 1 }, { unique: true });

// 6. Indexes cho collection PKI Actor Keypairs
db.pki_actor_keys.createIndex({ "actor_key": 1 }, { unique: true });

print("Khoi tao Indexes cho toan bo MongoDB supermarket_mongo thanh cong!");
