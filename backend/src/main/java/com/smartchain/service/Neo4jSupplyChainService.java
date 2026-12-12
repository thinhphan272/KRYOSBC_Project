package com.smartchain.service;

import com.smartchain.model.FoodBatchDocument;
import org.neo4j.driver.Driver;
import org.neo4j.driver.Record;
import org.neo4j.driver.Result;
import org.neo4j.driver.Session;
import org.neo4j.driver.Values;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

@Service
public class Neo4jSupplyChainService {

    private static final Logger log = LoggerFactory.getLogger(Neo4jSupplyChainService.class);

    public static class BatchGraphTopology {
        public String batchCode;
        public String productName;
        public String category;
        public String farmName;
        public String vehiclePlate;
        public List<String> supermarkets = new CopyOnWriteArrayList<>();
        public List<String> shelves = new CopyOnWriteArrayList<>();
        public List<String> itemSerials = new CopyOnWriteArrayList<>();
        public List<String> posReceipts = new CopyOnWriteArrayList<>();
        public boolean recalled = false;
    }

    private final Map<String, BatchGraphTopology> graphStore = new ConcurrentHashMap<>();
    private final List<String> recentCypherQueries = new CopyOnWriteArrayList<>();

    @Autowired(required = false)
    private Driver neo4jDriver;

    private synchronized void recordCypher(String cypher) {
        recentCypherQueries.add(0, cypher);
        while (recentCypherQueries.size() > 20) {
            recentCypherQueries.remove(recentCypherQueries.size() - 1);
        }
    }

    public void upsertBatchToGraph(String batchCode, String productName, String category,
                                   String farmName, String vehiclePlate,
                                   List<String> supermarkets, List<String> shelves, List<String> itemSerials) {
        if (batchCode == null || batchCode.isBlank()) return;
        BatchGraphTopology topo = graphStore.computeIfAbsent(batchCode, k -> new BatchGraphTopology());
        topo.batchCode = batchCode;
        topo.productName = productName;
        topo.category = category;
        topo.farmName = farmName;
        topo.vehiclePlate = vehiclePlate;
        if (supermarkets != null) {
            topo.supermarkets.clear();
            topo.supermarkets.addAll(supermarkets);
        }
        if (shelves != null) {
            topo.shelves.clear();
            topo.shelves.addAll(shelves);
        }
        if (itemSerials != null) {
            for (String s : itemSerials) {
                if (s != null && !topo.itemSerials.contains(s)) {
                    topo.itemSerials.add(s);
                }
            }
        }

        boolean hasVehicle = vehiclePlate != null && !vehiclePlate.isBlank();
        recordCypher(String.format(
                "MERGE (f:Producer {name: '%s'}) SET f:Farm MERGE (b:Batch {code: '%s'}) %s",
                farmName, batchCode, hasVehicle ? ("-> Vehicle(" + vehiclePlate + ")") : "(no vehicle)"));

        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                // Xóa các cạnh cũ trước khi ghi lại nếu farm hoặc vehicle thay đổi
                session.run(
                        "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                        "OPTIONAL MATCH ()-[rf:HARVESTS|PRODUCED]->(b) DELETE rf " +
                        "WITH b OPTIONAL MATCH (b)-[rv:TRANSPORTED_BY|LOADED_ON]->(:Vehicle) DELETE rv",
                        Values.parameters("batchCode", batchCode)
                );

                if (hasVehicle) {
                    session.run(
                            "MERGE (f:Producer {name: $farmName}) SET f:Farm " +
                            "MERGE (b:Batch {code: $batchCode}) SET b.id = $batchCode, b.product = $productName, b.name = $productName, b.category = $category " +
                            "MERGE (v:Vehicle {plate: $vehiclePlate}) " +
                            "MERGE (f)-[:HARVESTS]->(b) MERGE (f)-[:PRODUCED]->(b) " +
                            "MERGE (b)-[:TRANSPORTED_BY]->(v) MERGE (b)-[:LOADED_ON]->(v)",
                            Values.parameters(
                                    "farmName", farmName != null && !farmName.isBlank() ? farmName : "Farm",
                                    "batchCode", batchCode,
                                    "productName", productName != null ? productName : batchCode,
                                    "category", category != null ? category : "",
                                    "vehiclePlate", vehiclePlate.trim()
                            )
                    );
                } else {
                    session.run(
                            "MERGE (f:Producer {name: $farmName}) SET f:Farm " +
                            "MERGE (b:Batch {code: $batchCode}) SET b.id = $batchCode, b.product = $productName, b.name = $productName, b.category = $category " +
                            "MERGE (f)-[:HARVESTS]->(b) MERGE (f)-[:PRODUCED]->(b)",
                            Values.parameters(
                                    "farmName", farmName != null && !farmName.isBlank() ? farmName : "Farm",
                                    "batchCode", batchCode,
                                    "productName", productName != null ? productName : batchCode,
                                    "category", category != null ? category : ""
                            )
                    );
                }

                // Đồng bộ đầy đủ Supermarkets, Shelves và Items vào Neo4j
                if (supermarkets != null) {
                    for (String store : supermarkets) {
                        if (store == null || store.isBlank()) continue;
                        session.run(
                                "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                                "MERGE (s:Supermarket {name: $store}) " +
                                "MERGE (b)-[:DELIVERED_TO]->(s) " +
                                "WITH b, s OPTIONAL MATCH (b)-[:LOADED_ON]->(v:Vehicle) " +
                                "FOREACH (_ IN CASE WHEN v IS NOT NULL THEN [1] ELSE [] END | MERGE (v)-[:DELIVERED_TO]->(s))",
                                Values.parameters("batchCode", batchCode, "store", store.trim())
                        );
                    }
                }
                if (shelves != null) {
                    for (String shelf : shelves) {
                        if (shelf == null || shelf.isBlank()) continue;
                        session.run(
                                "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                                "MERGE (sh:ShelfSection {name: $shelf}) SET sh:Shelf " +
                                "MERGE (b)-[:STOCKED_AT]->(sh)",
                                Values.parameters("batchCode", batchCode, "shelf", shelf.trim())
                        );
                    }
                }
                if (itemSerials != null) {
                    for (String serial : itemSerials) {
                        if (serial == null || serial.isBlank()) continue;
                        session.run(
                                "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                                "MERGE (i:Item {serial: $serial}) " +
                                "MERGE (b)-[:CONTAINS]->(i) MERGE (b)-[:CONTAINS_ITEM]->(i)",
                                Values.parameters("batchCode", batchCode, "serial", serial.trim())
                        );
                    }
                }
            } catch (Exception e) {
                log.warn("[NEO4J-WRITE] Error executing parameterized Cypher for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public void detachVehicleAndDeliveryEdges(String batchCode) {
        if (batchCode == null || batchCode.isBlank()) return;
        BatchGraphTopology topo = graphStore.get(batchCode);
        if (topo != null) {
            topo.vehiclePlate = null;
            topo.supermarkets.clear();
            topo.shelves.clear();
            topo.recalled = false;
        }
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                session.run(
                        "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                        "REMOVE b.status, b.recall_reason " +
                        "WITH b OPTIONAL MATCH (b)-[r1:TRANSPORTED_BY|LOADED_ON|DELIVERED_TO|STOCKED_AT]->() DELETE r1",
                        Values.parameters("batchCode", batchCode)
                );
            } catch (Exception e) {
                log.warn("[NEO4J-DETACH] Failed detaching edges for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public void hydrateIfEmptyFromBatches(List<FoodBatchDocument> batches) {
        if (neo4jDriver == null || batches == null || batches.isEmpty()) return;
        try (Session session = neo4jDriver.session()) {
            Result cnt = session.run("MATCH (b:Batch) RETURN count(b) AS c");
            long count = cnt.hasNext() ? cnt.next().get("c").asLong() : 0L;
            if (count > 0) return;
        } catch (Exception e) {
            log.warn("[NEO4J-HYDRATE] Connectivity check failed: {}", e.getMessage());
            return;
        }
        log.info("[NEO4J-HYDRATE] Neo4j graph empty at startup; hydrating {} batches from MongoDB...", batches.size());
        for (FoodBatchDocument b : batches) {
            if (b.getBatchCode() == null) continue;
            String plate = b.getTransportJourney() != null ? String.valueOf(b.getTransportJourney().getOrDefault("vehicle_plate", "")) : "";
            String store = b.getTransportJourney() != null ? String.valueOf(b.getTransportJourney().getOrDefault("destination_store", "")) : "";
            String shelf = b.getShelfAllocation() != null ? String.valueOf(b.getShelfAllocation().getOrDefault("shelf_name", "")) : "";
            List<String> stores = (store != null && !store.isBlank() && !"null".equals(store)) ? List.of(store) : List.of();
            List<String> shelves = (shelf != null && !shelf.isBlank() && !"null".equals(shelf)) ? List.of(shelf) : List.of();
            List<String> serials = b.getItemQrSerials() != null
                    ? b.getItemQrSerials().stream().map(FoodBatchDocument.ItemQrSerial::getSerialCode).filter(Objects::nonNull).toList()
                    : List.of();
            upsertBatchToGraph(b.getBatchCode(), b.getProductName(), b.getCategory(), b.getFarmName(), plate, stores, shelves, serials);
        }
    }

    public void recordTruckDeliveryToStore(String batchCode, String vehiclePlate, String supermarketName) {
        BatchGraphTopology topo = graphStore.get(batchCode);
        if (topo != null) {
            topo.vehiclePlate = vehiclePlate;
            if (supermarketName != null && !supermarketName.isBlank() && !topo.supermarkets.contains(supermarketName)) {
                topo.supermarkets.add(supermarketName);
            }
        }
        recordCypher(String.format(
                "MATCH (b:Batch) WHERE b.code = '%s' MERGE (v:Vehicle {plate: '%s'}) MERGE (s:Supermarket {name: '%s'}) MERGE (b)-[:DELIVERED_TO]->(s);",
                batchCode, vehiclePlate, supermarketName
        ));
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                session.run(
                        "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                        "OPTIONAL MATCH (b)-[oldD:DELIVERED_TO]->(:Supermarket) DELETE oldD " +
                        "WITH b " +
                        "MERGE (v:Vehicle {plate: $vehiclePlate}) " +
                        "MERGE (s:Supermarket {name: $supermarketName}) " +
                        "MERGE (b)-[:LOADED_ON]->(v) " +
                        "MERGE (b)-[:TRANSPORTED_BY]->(v) " +
                        "MERGE (v)-[:DELIVERED_TO]->(s) " +
                        "MERGE (b)-[:DELIVERED_TO]->(s)",
                        Values.parameters(
                                "batchCode", batchCode,
                                "vehiclePlate", vehiclePlate != null ? vehiclePlate : "",
                                "supermarketName", supermarketName != null ? supermarketName : "Supermarket"
                        )
                );
            } catch (Exception e) {
                log.warn("[NEO4J-WRITE] Failed recording delivery for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public void recordBatchStockedOnShelf(String batchCode, String shelfName, List<String> itemSerials) {
        BatchGraphTopology topo = graphStore.get(batchCode);
        if (topo != null) {
            topo.shelves.clear();
            if (shelfName != null && !shelfName.isBlank()) topo.shelves.add(shelfName);
            if (itemSerials != null) {
                for (String s : itemSerials) {
                    if (!topo.itemSerials.contains(s)) topo.itemSerials.add(s);
                }
            }
        }
        recordCypher(String.format(
                "MATCH (b:Batch) WHERE b.code = '%s' MERGE (sh:ShelfSection {name: '%s'}) SET sh:Shelf MERGE (b)-[:STOCKED_AT]->(sh);",
                batchCode, shelfName
        ));
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                session.run(
                        "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                        "OPTIONAL MATCH (b)-[oldSh:STOCKED_AT]->(:Shelf) DELETE oldSh " +
                        "WITH b MERGE (sh:ShelfSection {name: $shelfName}) SET sh:Shelf " +
                        "MERGE (b)-[:STOCKED_AT]->(sh)",
                        Values.parameters("batchCode", batchCode, "shelfName", shelfName)
                );
                if (itemSerials != null) {
                    for (String serial : itemSerials) {
                        session.run(
                                "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                                "MERGE (i:Item {serial: $serial}) " +
                                "SET i.status = CASE WHEN i.status = 'SOLD' THEN 'SOLD' ELSE 'ON_SHELF' END " +
                                "MERGE (b)-[:CONTAINS]->(i) " +
                                "MERGE (b)-[:CONTAINS_ITEM]->(i)",
                                Values.parameters("batchCode", batchCode, "serial", serial)
                        );
                    }
                }
            } catch (Exception e) {
                log.warn("[NEO4J-WRITE] Failed recording shelf stocking for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public void recordPosCheckoutItem(String batchCode, String serialCode, String receiptId) {
        BatchGraphTopology topo = graphStore.get(batchCode);
        if (topo != null && !topo.posReceipts.contains(receiptId)) {
            topo.posReceipts.add(receiptId);
        }
        recordCypher(String.format(
                "MATCH (b:Batch) WHERE b.code = '%s' MERGE (i:Item {serial: '%s'}) SET i.status = 'SOLD' MERGE (r:POSReceipt {id: '%s'}) MERGE (i)-[:PURCHASED_IN]->(r);",
                batchCode, serialCode, receiptId
        ));
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                session.run(
                        "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                        "MERGE (i:Item {serial: $serialCode}) SET i.status = 'SOLD' " +
                        "MERGE (r:POSReceipt {id: $receiptId}) " +
                        "MERGE (b)-[:CONTAINS]->(i) " +
                        "MERGE (b)-[:CONTAINS_ITEM]->(i) " +
                        "MERGE (i)-[:PURCHASED_IN]->(r)",
                        Values.parameters("batchCode", batchCode, "serialCode", serialCode, "receiptId", receiptId)
                );
            } catch (Exception e) {
                log.warn("[NEO4J-WRITE] Failed recording POS receipt for {}: {}", batchCode, e.getMessage());
            }
        }
    }

    public Map<String, Object> executeEmergencyRecall(String batchCode, String reason) {
        long startNano = System.nanoTime();
        BatchGraphTopology topo = graphStore.get(batchCode);

        String recallCypher =
                "MATCH (b:Batch) WHERE b.code = $batchCode OR b.id = $batchCode " +
                "OPTIONAL MATCH (f)-[:HARVESTS|CATCHES|SLAUGHTERS|PRODUCED]->(b) " +
                "OPTIONAL MATCH (b)-[:LOADED_ON|TRANSPORTED_BY]->(v:Vehicle) " +
                "OPTIONAL MATCH (b)-[:DELIVERED_TO|DISTRIBUTED_TO*1..3]->(s:Supermarket) " +
                "OPTIONAL MATCH (v)-[:DELIVERED_TO|DISTRIBUTED_TO*1..3]->(s2:Supermarket) " +
                "OPTIONAL MATCH (b)-[:STOCKED_AT]->(sh:Shelf) " +
                "OPTIONAL MATCH (b)-[:CONTAINS|CONTAINS_ITEM]->(i:Item) " +
                "SET b.status = 'RECALLED', " +
                "    b.recall_reason = CASE WHEN b.recall_reason IS NULL OR b.recall_reason = '' THEN $reason ELSE b.recall_reason END " +
                "RETURN f.name AS farmName, " +
                "coalesce(b.product, b.name, $batchCode) AS productName, " +
                "v.plate AS vehiclePlate, " +
                "collect(DISTINCT s.name) AS directStores, collect(DISTINCT s2.name) AS vehicleStores, " +
                "collect(DISTINCT sh.name) AS shelves, collect(DISTINCT i.serial) AS serials;";
        recordCypher(recallCypher.replace("$batchCode", "'" + batchCode + "'").replace("$reason", "'" + reason + "'"));

        String farmName = "";
        String productName = batchCode;
        String vehiclePlate = "";
        List<String> affectedStores = new ArrayList<>();
        List<String> affectedShelves = new ArrayList<>();
        List<String> affectedSerials = new ArrayList<>();

        int posReceiptsCount = 0;
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                Result result = session.run(
                        recallCypher,
                        Values.parameters("batchCode", batchCode, "reason", reason != null ? reason : "Emergency Recall")
                );
                if (result.hasNext()) {
                    Record rec = result.next();
                    if (!rec.get("farmName").isNull()) farmName = rec.get("farmName").asString();
                    if (!rec.get("productName").isNull()) productName = rec.get("productName").asString();
                    if (!rec.get("vehiclePlate").isNull()) vehiclePlate = rec.get("vehiclePlate").asString();
                    Set<String> storeSet = new LinkedHashSet<>();
                    rec.get("directStores").asList(v -> v.isNull() ? null : v.asString()).stream().filter(Objects::nonNull).forEach(storeSet::add);
                    rec.get("vehicleStores").asList(v -> v.isNull() ? null : v.asString()).stream().filter(Objects::nonNull).forEach(storeSet::add);
                    affectedStores = new ArrayList<>(storeSet);
                    affectedShelves = new ArrayList<>(rec.get("shelves").asList(v -> v.isNull() ? null : v.asString())
                            .stream().filter(Objects::nonNull).toList());
                    affectedSerials = new ArrayList<>(rec.get("serials").asList(v -> v.isNull() ? null : v.asString())
                            .stream().filter(Objects::nonNull).toList());
                }
                Result receiptRes = session.run(
                        "MATCH (b:Batch)-[:CONTAINS|CONTAINS_ITEM]->(i:Item)-[:PURCHASED_IN]->(r:POSReceipt) " +
                        "WHERE b.code = $batchCode OR b.id = $batchCode RETURN count(DISTINCT r) AS receiptCount",
                        Values.parameters("batchCode", batchCode)
                );
                if (receiptRes.hasNext()) {
                    posReceiptsCount = (int) receiptRes.next().get("receiptCount").asLong();
                }
            } catch (Exception e) {
                log.warn("[NEO4J-RECALL] Error executing recall query: {}", e.getMessage());
            }
        } else {
            farmName = topo != null && topo.farmName != null ? topo.farmName : "";
            productName = topo != null && topo.productName != null ? topo.productName : batchCode;
            vehiclePlate = topo != null && topo.vehiclePlate != null ? topo.vehiclePlate : "";
            affectedStores = topo != null ? new ArrayList<>(topo.supermarkets) : new ArrayList<>();
            affectedShelves = topo != null ? new ArrayList<>(topo.shelves) : new ArrayList<>();
            affectedSerials = topo != null ? new ArrayList<>(topo.itemSerials) : new ArrayList<>();
            posReceiptsCount = topo != null ? topo.posReceipts.size() : 0;
        }

        if (topo != null) {
            topo.recalled = true;
        }

        double elapsedSec = Math.round(((System.nanoTime() - startNano) / 1_000_000_000.0) * 10000.0) / 10000.0;

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("batchCode", batchCode);
        result.put("productName", productName);
        result.put("recallReason", reason);
        result.put("cypherQueryExecuted", recallCypher);
        result.put("executionTimeSeconds", elapsedSec);
        result.put("originFarm", farmName);
        result.put("transportVehicle", vehiclePlate);
        result.put("affectedSupermarkets", affectedStores);
        result.put("affectedShelves", affectedShelves);
        result.put("affectedItemSerials", affectedSerials);
        result.put("posSoldReceiptsCount", posReceiptsCount);
        result.put("recalledAt", Instant.now().toString());
        return result;
    }

    public boolean isLiveConnected() {
        return neo4jDriver != null;
    }

    public Map<String, Object> getGraphOverview() {
        long startNano = System.nanoTime();
        List<Map<String, Object>> nodes = new ArrayList<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        boolean live = false;
        long totalBatchesCount = 0;
        String errorMsg = null;

        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                Result countRes = session.run("MATCH (b:Batch) RETURN count(b) AS cnt");
                if (countRes.hasNext()) {
                    totalBatchesCount = countRes.next().get("cnt").asLong();
                }
                Result result = session.run(
                        "MATCH (n)-[r]->(m) " +
                        "RETURN coalesce(n.name, n.id, n.code, n.plate, 'Node') AS srcId, " +
                        "       labels(n)[0] AS srcType, " +
                        "       type(r) AS relType, " +
                        "       coalesce(m.name, m.id, m.code, m.plate, 'Node') AS tgtId, " +
                        "       labels(m)[0] AS tgtType ORDER BY srcId, relType LIMIT 500"
                );
                live = true;
                Set<String> seenNodes = new HashSet<>();
                while (result.hasNext()) {
                    Record rec = result.next();
                    String srcLabel = rec.get("srcId").asString();
                    String srcType = !rec.get("srcType").isNull() ? rec.get("srcType").asString().toUpperCase() : "NODE";
                    String srcNodeId = srcType + ":" + srcLabel;
                    String relType = rec.get("relType").asString();
                    String tgtLabel = rec.get("tgtId").asString();
                    String tgtType = !rec.get("tgtType").isNull() ? rec.get("tgtType").asString().toUpperCase() : "NODE";
                    String tgtNodeId = tgtType + ":" + tgtLabel;

                    if (seenNodes.add(srcNodeId)) {
                        nodes.add(Map.of("id", srcNodeId, "label", srcLabel, "type", srcType));
                    }
                    if (seenNodes.add(tgtNodeId)) {
                        nodes.add(Map.of("id", tgtNodeId, "label", tgtLabel, "type", tgtType));
                    }
                    edges.add(Map.of("from", srcNodeId, "to", tgtNodeId, "relation", relType));
                }
            } catch (Exception e) {
                live = false;
                errorMsg = e.getMessage();
                log.warn("[NEO4J-OVERVIEW] Error querying real Neo4j graph: {}", e.getMessage());
            }
        }

        if (!live && nodes.isEmpty()) {
            totalBatchesCount = graphStore.size();
            Set<String> seenFallbackNodes = new HashSet<>();
            for (BatchGraphTopology t : graphStore.values()) {
                if (t.farmName != null && !t.farmName.isBlank() && seenFallbackNodes.add("FARM:" + t.farmName)) {
                    nodes.add(Map.of("id", "FARM:" + t.farmName, "label", t.farmName, "type", "FARM"));
                }
                if (t.batchCode != null && seenFallbackNodes.add("BATCH:" + t.batchCode)) {
                    nodes.add(Map.of("id", "BATCH:" + t.batchCode, "label", t.productName != null ? t.productName : t.batchCode, "type", "BATCH", "recalled", t.recalled));
                }
                if (t.farmName != null && !t.farmName.isBlank() && t.batchCode != null) {
                    edges.add(Map.of("from", "FARM:" + t.farmName, "to", "BATCH:" + t.batchCode, "relation", "PRODUCED"));
                }

                boolean hasPlate = t.vehiclePlate != null && !t.vehiclePlate.isBlank();
                if (hasPlate) {
                    if (seenFallbackNodes.add("VEHICLE:" + t.vehiclePlate)) {
                        nodes.add(Map.of("id", "VEHICLE:" + t.vehiclePlate, "label", "Truck " + t.vehiclePlate, "type", "VEHICLE"));
                    }
                    edges.add(Map.of("from", "BATCH:" + t.batchCode, "to", "VEHICLE:" + t.vehiclePlate, "relation", "LOADED_ON"));
                }

                for (String store : t.supermarkets) {
                    if (store == null || store.isBlank()) continue;
                    if (seenFallbackNodes.add("SUPERMARKET:" + store)) {
                        nodes.add(Map.of("id", "SUPERMARKET:" + store, "label", store, "type", "SUPERMARKET"));
                    }
                    edges.add(Map.of("from", hasPlate ? "VEHICLE:" + t.vehiclePlate : "BATCH:" + t.batchCode, "to", "SUPERMARKET:" + store, "relation", "DELIVERED_TO"));
                }
                for (String shelf : t.shelves) {
                    if (shelf == null || shelf.isBlank()) continue;
                    if (seenFallbackNodes.add("SHELF:" + shelf)) {
                        nodes.add(Map.of("id", "SHELF:" + shelf, "label", shelf, "type", "SHELF"));
                    }
                    edges.add(Map.of("from", "BATCH:" + t.batchCode, "to", "SHELF:" + shelf, "relation", "STOCKED_AT"));
                }
            }
        }

        double queryTimeMs = Math.round(((System.nanoTime() - startNano) / 1_000_000.0) * 100.0) / 100.0;

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("liveConnected", live);
        res.put("mode", live ? "LIVE" : "IN_MEMORY_FALLBACK");
        if (errorMsg != null) {
            res.put("error", errorMsg);
        }
        res.put("databaseProduct", "Neo4j 5.x");
        res.put("database", "Neo4j 5.x Graph Engine (Bolt Protocol 7687)");
        res.put("totalBatchesTracked", totalBatchesCount);
        res.put("nodesCount", nodes.size());
        res.put("edgesCount", edges.size());
        res.put("queryTimeMs", queryTimeMs);
        res.put("nodes", nodes);
        res.put("edges", edges);
        res.put("recentCypherQueries", new ArrayList<>(recentCypherQueries));
        return res;
    }

    public Map<String, Object> getBatchLineageSubgraph(String batchCode) {
        List<Map<String, Object>> nodes = new ArrayList<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        boolean live = false;
        if (batchCode != null && !batchCode.isBlank() && neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                Result res = session.run(
                        "MATCH (b:Batch {code: $code}) " +
                        "OPTIONAL MATCH (n)-[r]->(m) " +
                        "WHERE n = b OR m = b OR EXISTS { MATCH (b)-[*1..2]-(n) } AND EXISTS { MATCH (b)-[*1..2]-(m) } " +
                        "WITH b, n, r, m WHERE r IS NOT NULL " +
                        "RETURN coalesce(n.name, n.id, n.code, n.plate, 'Node') AS srcId, " +
                        "       labels(n)[0] AS srcType, " +
                        "       type(r) AS relType, " +
                        "       coalesce(m.name, m.id, m.code, m.plate, 'Node') AS tgtId, " +
                        "       labels(m)[0] AS tgtType LIMIT 150",
                        Values.parameters("code", batchCode));
                live = true;
                Set<String> seen = new HashSet<>();
                while (res.hasNext()) {
                    Record rec = res.next();
                    String srcLabel = rec.get("srcId").asString();
                    String srcType = !rec.get("srcType").isNull() ? rec.get("srcType").asString().toUpperCase() : "NODE";
                    String srcId = srcType + ":" + srcLabel;
                    String relType = rec.get("relType").asString();
                    String tgtLabel = rec.get("tgtId").asString();
                    String tgtType = !rec.get("tgtType").isNull() ? rec.get("tgtType").asString().toUpperCase() : "NODE";
                    String tgtId = tgtType + ":" + tgtLabel;
                    if (seen.add(srcId)) {
                        nodes.add(Map.of("id", srcId, "label", srcLabel, "type", srcType));
                    }
                    if (seen.add(tgtId)) {
                        nodes.add(Map.of("id", tgtId, "label", tgtLabel, "type", tgtType));
                    }
                    edges.add(Map.of("from", srcId, "to", tgtId, "relation", relType));
                }
            } catch (Exception e) {
                log.debug("[NEO4J-SUBGRAPH] Fallback for {}: {}", batchCode, e.getMessage());
            }
        }
        if (nodes.isEmpty() && batchCode != null) {
            BatchGraphTopology t = graphStore.get(batchCode);
            if (t != null) {
                Set<String> seen = new HashSet<>();
                if (t.farmName != null && !t.farmName.isBlank()) {
                    String fId = "FARM:" + t.farmName;
                    seen.add(fId);
                    nodes.add(Map.of("id", fId, "label", t.farmName, "type", "FARM"));
                    edges.add(Map.of("from", fId, "to", "BATCH:" + t.batchCode, "relation", "PRODUCED"));
                }
                String bId = "BATCH:" + t.batchCode;
                seen.add(bId);
                nodes.add(Map.of("id", bId, "label", t.productName != null ? t.productName : t.batchCode, "type", "BATCH", "recalled", t.recalled));
                boolean hasPlate = t.vehiclePlate != null && !t.vehiclePlate.isBlank();
                if (hasPlate) {
                    String vId = "VEHICLE:" + t.vehiclePlate;
                    if (seen.add(vId)) nodes.add(Map.of("id", vId, "label", "Truck " + t.vehiclePlate, "type", "VEHICLE"));
                    edges.add(Map.of("from", bId, "to", vId, "relation", "LOADED_ON"));
                }
                for (String store : t.supermarkets) {
                    if (store == null || store.isBlank()) continue;
                    String sId = "SUPERMARKET:" + store;
                    if (seen.add(sId)) nodes.add(Map.of("id", sId, "label", store, "type", "SUPERMARKET"));
                    edges.add(Map.of("from", hasPlate ? "VEHICLE:" + t.vehiclePlate : bId, "to", sId, "relation", "DELIVERED_TO"));
                }
                for (String shelf : t.shelves) {
                    if (shelf == null || shelf.isBlank()) continue;
                    String shId = "SHELF:" + shelf;
                    if (seen.add(shId)) nodes.add(Map.of("id", shId, "label", shelf, "type", "SHELF"));
                    edges.add(Map.of("from", bId, "to", shId, "relation", "STOCKED_AT"));
                }
                for (String ser : t.itemSerials) {
                    if (ser == null || ser.isBlank()) continue;
                    String iId = "ITEM:" + ser;
                    if (seen.add(iId)) nodes.add(Map.of("id", iId, "label", ser, "type", "ITEM"));
                    edges.add(Map.of("from", bId, "to", iId, "relation", "PACKAGED_AS"));
                }
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("batchCode", batchCode);
        out.put("liveConnected", live);
        out.put("mode", live ? "LIVE" : "IN_MEMORY_FALLBACK");
        out.put("nodesCount", nodes.size());
        out.put("edgesCount", edges.size());
        out.put("nodes", nodes);
        out.put("edges", edges);
        return out;
    }

    public void purgeTestNodes() {
        graphStore.keySet().removeIf(k -> k != null && (k.startsWith("LOT-TEST-") || k.startsWith("LOT-CRYPTO-TEST-")));
        if (neo4jDriver != null) {
            try (Session session = neo4jDriver.session()) {
                session.run(
                        "MATCH (b:Batch) WHERE b.code STARTS WITH 'LOT-TEST-' OR b.code STARTS WITH 'LOT-CRYPTO-TEST-' " +
                        "OPTIONAL MATCH (b)-[:PACKAGED_AS]->(i:Item) " +
                        "DETACH DELETE b, i");
            } catch (Exception e) {
                log.debug("[NEO4J-PURGE] Test node cleanup skipped: {}", e.getMessage());
            }
        }
    }
}
