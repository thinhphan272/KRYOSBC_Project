#!/bin/bash
# Script tự động seed dữ liệu mẫu ban đầu cho 5 Database NoSQL
echo "=== DANG BOM DU LIEU MAU CHO HE THONG SMARTCHAIN TRACEABILITY ==="

# 1. Khởi tạo Cassandra Keyspace & Table
echo "1. Dang khoi tao Cassandra Keyspace..."
docker exec -i smartchain-cassandra cqlsh < docker/cassandra/init.cql

# 2. Khởi tạo MongoDB Indexes (Dữ liệu lô hàng & sổ cái ECDSA được DataInitializerService khởi tạo chuẩn xác)
echo "2. Dang khoi tao MongoDB Indexes..."
docker exec -i smartchain-mongodb mongosh -u mongoadmin -p mongopassword < docker/mongo/init-indexes.js

# 3. Bơm Node đồ thị vào Neo4j (Đồng bộ 100% với DataInitializerService)
echo "3. Dang khoi tao Do thi Neo4j..."
docker exec -i smartchain-neo4j cypher-shell -u neo4j -p neo4jpassword '
MERGE (p:Producer {name: "Nông trại Công nghệ cao LangBiang - Đà Lạt"}) SET p:Farm, p.type = "CROP_FARM"
MERGE (b:Batch {code: "LOT-VEG-2026-001"}) SET b.id = "LOT-VEG-2026-001", b.category = "VEG_FRUIT", b.name = "Xà Lách Thủy Canh Đà Lạt VietGAP", b.product = "Xà Lách Thủy Canh Đà Lạt VietGAP"
MERGE (p)-[:PRODUCED]->(b)
MERGE (p)-[:HARVESTS]->(b)
RETURN "Do thi khoi tao thanh cong!" AS result;
'

echo "=== DA HOAN TAT BOM DU LIEU MAU CHO TOAN HE THONG ==="
