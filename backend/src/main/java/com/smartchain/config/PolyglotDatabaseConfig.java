package com.smartchain.config;

import com.datastax.oss.driver.api.core.CqlSession;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.bson.Document;
import org.neo4j.driver.AuthTokens;
import org.neo4j.driver.Driver;
import org.neo4j.driver.GraphDatabase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

import javax.sql.DataSource;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

@Configuration
public class PolyglotDatabaseConfig {

    private static final Logger log = LoggerFactory.getLogger(PolyglotDatabaseConfig.class);

    // MySQL Configuration (hỗ trợ cả SPRING_DATASOURCE_* từ docker-compose.prod.yml và MYSQL_* từ .env)
    @Value("${SPRING_DATASOURCE_URL:}")
    private String springDatasourceUrl;

    @Value("${MYSQL_HOST:localhost}")
    private String mysqlHost;

    @Value("${MYSQL_PORT:3306}")
    private int mysqlPort;

    @Value("${MYSQL_DATABASE:supermarket_db}")
    private String mysqlDb;

    @Value("${SPRING_DATASOURCE_USERNAME:${MYSQL_USER:superuser}}")
    private String mysqlUser;

    @Value("${SPRING_DATASOURCE_PASSWORD:${MYSQL_PASSWORD:superpassword}}")
    private String mysqlPassword;

    // MongoDB Configuration (hỗ trợ cả SPRING_DATA_MONGODB_URI và MONGO_*)
    @Value("${SPRING_DATA_MONGODB_URI:}")
    private String springMongoUri;

    @Value("${MONGO_HOST:localhost}")
    private String mongoHost;

    @Value("${MONGO_PORT:27017}")
    private int mongoPort;

    @Value("${MONGO_USER:${MONGO_INITDB_ROOT_USERNAME:mongoadmin}}")
    private String mongoUser;

    @Value("${MONGO_PASSWORD:${MONGO_INITDB_ROOT_PASSWORD:mongopassword}}")
    private String mongoPassword;

    @Value("${MONGO_DATABASE:supermarket_mongo}")
    private String mongoDb;

    // Cassandra Configuration
    @Value("${CASSANDRA_HOST:${SPRING_CASSANDRA_CONTACT_POINTS:localhost}}")
    private String cassandraHost;

    @Value("${CASSANDRA_PORT:${SPRING_CASSANDRA_PORT:9042}}")
    private int cassandraPort;

    // Neo4j Configuration (hỗ trợ cả NEO4J_URI và NEO4J_HOST/PORT)
    @Value("${NEO4J_URI:}")
    private String springNeo4jUri;

    @Value("${NEO4J_HOST:localhost}")
    private String neo4jHost;

    @Value("${NEO4J_BOLT_PORT:7687}")
    private int neo4jPort;

    @Value("${NEO4J_USER:neo4j}")
    private String neo4jUser;

    @Value("${NEO4J_PASSWORD:neo4jpassword}")
    private String neo4jPassword;

    public static boolean isPortOpen(String host, int port, int timeoutMs) {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(host, port), timeoutMs);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static HostPort extractHostPortFromUri(String rawUri, String fallbackHost, int fallbackPort) {
        if (rawUri == null || rawUri.isBlank()) {
            return new HostPort(fallbackHost, fallbackPort);
        }
        try {
            String normalized = rawUri.startsWith("jdbc:") ? rawUri.substring(5) : rawUri;
            URI uri = URI.create(normalized);
            String h = (uri.getHost() != null && !uri.getHost().isBlank()) ? uri.getHost() : fallbackHost;
            int p = uri.getPort() > 0 ? uri.getPort() : fallbackPort;
            return new HostPort(h, p);
        } catch (Exception ignored) {
            return new HostPort(fallbackHost, fallbackPort);
        }
    }

    private record HostPort(String host, int port) {}

    @Bean
    @Primary
    public DataSource dataSource() {
        HostPort hp = extractHostPortFromUri(springDatasourceUrl, mysqlHost, mysqlPort);
        HikariConfig config = new HikariConfig();
        config.setMaximumPoolSize(15);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(5000);

        if (isPortOpen(hp.host(), hp.port(), 2500)) {
            String url = (springDatasourceUrl != null && !springDatasourceUrl.isBlank())
                    ? springDatasourceUrl
                    : String.format(
                            "jdbc:mysql://%s:%d/%s?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC&characterEncoding=UTF-8",
                            hp.host(), hp.port(), mysqlDb);
            config.setDriverClassName("com.mysql.cj.jdbc.Driver");
            config.setJdbcUrl(url);
            config.setUsername(mysqlUser);
            config.setPassword(mysqlPassword);
            log.info(">>> [MySQL 8.0] Connected (HikariCP) to LIVE Docker MySQL at {}:{}", hp.host(), hp.port());
        } else {
            config.setDriverClassName("org.h2.Driver");
            config.setJdbcUrl("jdbc:h2:mem:supermarket_db;MODE=MySQL;DB_CLOSE_DELAY=-1;DATABASE_TO_UPPER=FALSE");
            config.setUsername("sa");
            config.setPassword("");
            log.error(">>> [MySQL 8.0 DEGRADED] MySQL {}:{} unreachable -> Falling back to H2 embedded DB!", hp.host(), hp.port());
        }
        return new HikariDataSource(config);
    }

    @Bean
    public MongoClient mongoClient() {
        HostPort hp = extractHostPortFromUri(springMongoUri, mongoHost, mongoPort);
        if (isPortOpen(hp.host(), hp.port(), 2500)) {
            MongoClient authClient = null;
            try {
                String uri;
                if (springMongoUri != null && !springMongoUri.isBlank()) {
                    uri = springMongoUri.contains("serverSelectionTimeoutMS")
                            ? springMongoUri
                            : springMongoUri + (springMongoUri.contains("?") ? "&" : "?") + "serverSelectionTimeoutMS=2000";
                } else {
                    String encUser = URLEncoder.encode(mongoUser, StandardCharsets.UTF_8);
                    String encPass = URLEncoder.encode(mongoPassword, StandardCharsets.UTF_8);
                    uri = String.format("mongodb://%s:%s@%s:%d/%s?authSource=admin&serverSelectionTimeoutMS=2000",
                            encUser, encPass, hp.host(), hp.port(), mongoDb);
                }
                authClient = MongoClients.create(uri);
                authClient.getDatabase("admin").runCommand(new Document("ping", 1));
                log.info(">>> [MongoDB 6.0] Connected to LIVE MongoDB with auth at {}:{}", hp.host(), hp.port());
                return authClient;
            } catch (Exception e) {
                if (authClient != null) {
                    try { authClient.close(); } catch (Exception ignored) {}
                }
                log.info(">>> [MongoDB 6.0] Auth connection failed: {}. Trying no-auth connection...", e.getMessage());
                MongoClient noAuthClient = null;
                try {
                    String uriNoAuth = String.format("mongodb://%s:%d/%s?serverSelectionTimeoutMS=2000",
                            hp.host(), hp.port(), mongoDb);
                    noAuthClient = MongoClients.create(uriNoAuth);
                    noAuthClient.getDatabase(mongoDb).runCommand(new Document("ping", 1));
                    log.info(">>> [MongoDB 6.0] Connected to LIVE MongoDB (no auth) at {}:{}", hp.host(), hp.port());
                    return noAuthClient;
                } catch (Exception ex) {
                    if (noAuthClient != null) {
                        try { noAuthClient.close(); } catch (Exception ignored) {}
                    }
                    log.warn(">>> [MongoDB 6.0] No-auth connection failed: {}. Operating in fallback mode.", ex.getMessage());
                }
            }
        } else {
            log.error(">>> [MongoDB 6.0 DEGRADED] MongoDB {}:{} unreachable -> Returning null client!", hp.host(), hp.port());
        }
        return null;
    }

    @Bean
    public CqlSession cqlSession() {
        if (isPortOpen(cassandraHost, cassandraPort, 2500)) {
            try {
                CqlSession session = CqlSession.builder()
                        .addContactPoint(new InetSocketAddress(cassandraHost, cassandraPort))
                        .withLocalDatacenter("datacenter1")
                        .build();
                log.info(">>> [Cassandra 4.1] Connected to LIVE Docker Cassandra at {}:{}", cassandraHost, cassandraPort);
                return session;
            } catch (Exception e) {
                log.error(">>> [Cassandra 4.1 DEGRADED] Connection attempt failed: {}", e.getMessage());
            }
        } else {
            log.error(">>> [Cassandra 4.1 DEGRADED] Cassandra {}:{} unreachable -> Returning null session!", cassandraHost, cassandraPort);
        }
        return null;
    }

    @Bean
    public Driver neo4jDriver() {
        HostPort hp = extractHostPortFromUri(springNeo4jUri, neo4jHost, neo4jPort);
        if (isPortOpen(hp.host(), hp.port(), 2500)) {
            Driver driver = null;
            try {
                String uri = (springNeo4jUri != null && !springNeo4jUri.isBlank())
                        ? springNeo4jUri
                        : String.format("bolt://%s:%d", hp.host(), hp.port());
                driver = GraphDatabase.driver(uri, AuthTokens.basic(neo4jUser, neo4jPassword));
                driver.verifyConnectivity();
                log.info(">>> [Neo4j 5.x] Connected to LIVE Docker Neo4j Bolt at {}", uri);
                return driver;
            } catch (Exception e) {
                if (driver != null) {
                    try { driver.close(); } catch (Exception ignored) {}
                }
                log.error(">>> [Neo4j 5.x DEGRADED] Connection attempt failed: {}", e.getMessage());
            }
        } else {
            log.error(">>> [Neo4j 5.x DEGRADED] Neo4j {}:{} unreachable -> Returning null driver!", hp.host(), hp.port());
        }
        return null;
    }
}
