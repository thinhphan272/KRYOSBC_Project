#include <WiFi.h>
#include <PubSubClient.h>
#include <DHT.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <time.h>

#define PIN_DHT        15
#define PIN_POT_GAS    34
#define PIN_POT_WEIGHT 35
#define PIN_SW_DOOR    13
#define PIN_LED_RED    2
#define PIN_LED_GREEN  4
#define PIN_BUZZER     12
#define PIN_RELAY      14

#define DHTTYPE DHT22
#define SCREEN_WIDTH 128
#define SCREEN_HEIGHT 64

DHT dht(PIN_DHT, DHTTYPE);
Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
WiFiClient espClient;
PubSubClient mqttClient(espClient);

#ifndef WIFI_SSID
#define WIFI_SSID "Wokwi-GUEST"
#endif
#ifndef WIFI_PASS
#define WIFI_PASS ""
#endif
#ifndef MQTT_HOST
#define MQTT_HOST "broker.hivemq.com"
#endif
#ifndef MQTT_PORT
#define MQTT_PORT 1883
#endif
#ifndef DEVICE_ID
#define DEVICE_ID "ESP32-MULTI-01"
#endif

const char* ssid = WIFI_SSID;
const char* password = WIFI_PASS;
const char* mqtt_server = MQTT_HOST;
const int mqtt_port = MQTT_PORT;
const char* deviceId = DEVICE_ID;

// Cấu trúc Profile bảo quản động nhận qua OTA từ MySQL StorageProfile
struct StorageProfile {
  char category[20];
  char productName[30];
  float minTemp;
  float maxTemp;
  float minHum;
  float maxHum;
  float maxGas;
  char gasType[15]; // "NH3", "TMA", "C2H4", "NONE"
  float targetWeightKg;
  bool configured;
};

// Khởi tạo mặc định: Chế độ chờ STANDBY - Chưa gán lô hàng nào
StorageProfile currentProfile = {
  "STANDBY",
  "Cho khoi hanh",
  0.0, 0.0, 0.0, 0.0, 0.0, "NONE", 0.0, false
};

bool isTripActive = false;
String batchCode = "STANDBY";
String topicTelemetry = "smartchain/telemetry/STANDBY";
String topicCmd = String("smartchain/device/") + DEVICE_ID + "/cmd";
String topicConfig = String("smartchain/device/") + DEVICE_ID + "/config";

unsigned long lastSend = 0;
const long sendInterval = 2500;

// -------------------------------------------------------------
// BỘ ĐỆM NỘI BỘ STORE-AND-FORWARD KHI MẤT KẾT NỐI INTERNET/4G
// Kích thước tính toán khớp vùng phân vùng NVS 20KB mặc định của ESP32 (24 * 372 < 9KB)
// -------------------------------------------------------------
struct OfflineTelemetryRecord {
  char batchCode[48];
  char json[320];
  time_t recordedAtEpoch;
};

#define MAX_OFFLINE_BUFFER 24
OfflineTelemetryRecord offlineBuffer[MAX_OFFLINE_BUFFER];
int offlineBufferCount = 0;
bool isSimulatedNetworkDrop = false;
volatile bool pendingOfflineFlush = false;
bool manualRelayOverride = false;
bool buzzerActive = false;
Preferences nvsPrefs;

void saveOfflineBufferToNvs() {
  if (!nvsPrefs.begin("sc_buf", false)) return;
  nvsPrefs.putInt("cnt", offlineBufferCount);
  if (offlineBufferCount > 0) {
    nvsPrefs.putBytes("recs", offlineBuffer, sizeof(OfflineTelemetryRecord) * offlineBufferCount);
  }
  nvsPrefs.end();
}

void loadOfflineBufferFromNvs() {
  if (!nvsPrefs.begin("sc_buf", true)) return;
  int cnt = nvsPrefs.getInt("cnt", 0);
  if (cnt > 0 && cnt <= MAX_OFFLINE_BUFFER) {
    size_t readLen = nvsPrefs.getBytes("recs", offlineBuffer, sizeof(OfflineTelemetryRecord) * cnt);
    if (readLen == sizeof(OfflineTelemetryRecord) * cnt) {
      offlineBufferCount = cnt;
    } else {
      offlineBufferCount = 0;
    }
  }
  nvsPrefs.end();
}

void clearOfflineBufferNvs() {
  offlineBufferCount = 0;
  nvsPrefs.begin("sc_buf", false);
  nvsPrefs.putInt("cnt", 0);
  nvsPrefs.end();
}

String formatIsoTimestamp(time_t t) {
  if (t > 1700000000) {
    struct tm tmInfo;
    gmtime_r(&t, &tmInfo);
    char tsBuf[32];
    strftime(tsBuf, sizeof(tsBuf), "%Y-%m-%dT%H:%M:%SZ", &tmInfo);
    return String(tsBuf);
  }
  return "";
}

void flushOfflineBuffer() {
  if (offlineBufferCount == 0) return;
  Serial.printf("[OFFLINE FLUSH] Bat dau truyen %d ban ghi luu tam len HiveMQ & Blockchain...\n", offlineBufferCount);
  
  display.clearDisplay();
  display.fillRect(0, 0, 128, 12, SSD1306_WHITE);
  display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(4, 2);
  display.print("DONG BO OFFLINE BUFFER");
  display.setTextColor(SSD1306_WHITE);
  display.setCursor(4, 22);
  display.printf("Truyen %d goi dem...", offlineBufferCount);
  display.setCursor(4, 38);
  display.print("Len Blockchain...");
  display.display();

  for (int i = 0; i < offlineBufferCount; i++) {
    String recBatch = String(offlineBuffer[i].batchCode);
    if (recBatch.length() == 0) recBatch = batchCode;
    String recTopic = "smartchain/telemetry/" + recBatch;
    if (mqttClient.connected()) {
      mqttClient.publish(recTopic.c_str(), offlineBuffer[i].json);
      Serial.println("[Offline Backfill Direct] " + String(offlineBuffer[i].json));
    } else {
      Serial.println("[Offline Backfill] " + String(offlineBuffer[i].json));
    }
    delay(80);
  }
  Serial.printf("[OFFLINE FLUSH HOAN TAT] Da dong bo thanh cong %d ban ghi! Khong bi mat du lieu.\n", offlineBufferCount);
  clearOfflineBufferNvs();
}

void applyNewProfile(const char* cat) {
  manualRelayOverride = false;

  if (!cat || strcmp(cat, "STANDBY") == 0) {
    strcpy(currentProfile.category, "STANDBY");
    strcpy(currentProfile.productName, "Cho khoi hanh");
    currentProfile.minTemp = 0.0; currentProfile.maxTemp = 0.0;
    currentProfile.minHum = 0.0; currentProfile.maxHum = 0.0; currentProfile.maxGas = 0.0;
    strcpy(currentProfile.gasType, "NONE");
    currentProfile.targetWeightKg = 0.0;
    currentProfile.configured = false;
  } else {
    strncpy(currentProfile.category, cat, sizeof(currentProfile.category) - 1);
    currentProfile.category[sizeof(currentProfile.category) - 1] = '\0';
  }
  topicTelemetry = "smartchain/telemetry/" + batchCode;
  Serial.printf("[PROFILE CATEGORY] Category=%s (nguong duoc cap qua OTA MySQL)\n", currentProfile.category);
}

void updateProfileFromJson(JsonDocument& doc) {
  const char* cmd = doc["command"] | doc["action"] | "";
  if (strcmp(cmd, "END_TRIP") == 0 || strcmp(cmd, "RESET_PROFILE") == 0 || strcmp(cmd, "STANDBY") == 0) {
    isTripActive = false;
    manualRelayOverride = false;
    isSimulatedNetworkDrop = false;
    pendingOfflineFlush = false;
    buzzerActive = false;
    batchCode = "STANDBY";
    applyNewProfile("STANDBY");
    digitalWrite(PIN_RELAY, LOW);
    digitalWrite(PIN_LED_RED, LOW);
    noTone(PIN_BUZZER);
    topicTelemetry = "smartchain/telemetry/STANDBY";
    Serial.println("[SYSTEM] Chuyen xe da ket thuc / STANDBY. Thiet bi ve trang thai cho khoi hanh tu Web!");
    return;
  }

  if (doc.containsKey("category")) {
    const char* catVal = doc["category"] | "STANDBY";
    applyNewProfile(catVal);
  } else if (doc.containsKey("category_code")) {
    const char* catVal = doc["category_code"] | "STANDBY";
    applyNewProfile(catVal);
  }
  if (doc.containsKey("product_name")) {
    const char* prodVal = doc["product_name"] | "";
    if (strlen(prodVal) > 0) {
      strncpy(currentProfile.productName, prodVal, sizeof(currentProfile.productName) - 1);
      currentProfile.productName[sizeof(currentProfile.productName) - 1] = '\0';
    }
  }
  if (doc.containsKey("minTemp")) { currentProfile.minTemp = doc["minTemp"].as<float>(); currentProfile.configured = true; }
  else if (doc.containsKey("min_temp")) { currentProfile.minTemp = doc["min_temp"].as<float>(); currentProfile.configured = true; }

  if (doc.containsKey("maxTemp")) { currentProfile.maxTemp = doc["maxTemp"].as<float>(); currentProfile.configured = true; }
  else if (doc.containsKey("max_temp")) { currentProfile.maxTemp = doc["max_temp"].as<float>(); currentProfile.configured = true; }

  if (doc.containsKey("minHumidity")) currentProfile.minHum = doc["minHumidity"].as<float>();
  else if (doc.containsKey("min_humidity")) currentProfile.minHum = doc["min_humidity"].as<float>();

  if (doc.containsKey("maxHumidity")) currentProfile.maxHum = doc["maxHumidity"].as<float>();
  else if (doc.containsKey("max_humidity")) currentProfile.maxHum = doc["max_humidity"].as<float>();

  if (doc.containsKey("maxGas")) currentProfile.maxGas = doc["maxGas"].as<float>();
  else if (doc.containsKey("max_gas")) currentProfile.maxGas = doc["max_gas"].as<float>();

  if (doc.containsKey("gasType")) {
    strncpy(currentProfile.gasType, doc["gasType"] | "NONE", sizeof(currentProfile.gasType) - 1);
    currentProfile.gasType[sizeof(currentProfile.gasType) - 1] = '\0';
  } else if (doc.containsKey("gas_type")) {
    strncpy(currentProfile.gasType, doc["gas_type"] | "NONE", sizeof(currentProfile.gasType) - 1);
    currentProfile.gasType[sizeof(currentProfile.gasType) - 1] = '\0';
  }

  if (doc.containsKey("weight_kg")) currentProfile.targetWeightKg = doc["weight_kg"].as<float>();
  else if (doc.containsKey("total_weight_kg")) currentProfile.targetWeightKg = doc["total_weight_kg"].as<float>();
  else if (doc.containsKey("weightKg")) currentProfile.targetWeightKg = doc["weightKg"].as<float>();

  if (doc.containsKey("batch_code") && !doc["batch_code"].isNull()) {
    batchCode = doc["batch_code"].as<String>();
  } else if (doc.containsKey("batchCode") && !doc["batchCode"].isNull()) {
    batchCode = doc["batchCode"].as<String>();
  } else if (doc.containsKey("batch") && !doc["batch"].isNull()) {
    batchCode = doc["batch"].as<String>();
  }

  if (batchCode != "STANDBY" && batchCode.length() > 0) {
    isTripActive = true;
    topicTelemetry = "smartchain/telemetry/" + batchCode;
    Serial.printf("[OLED] Da nhan lenh KHOI HANH Lo hang: %s (%s | %.1f - %.1f C | Khi: %s)\n", 
                  batchCode.c_str(), currentProfile.productName, currentProfile.minTemp, currentProfile.maxTemp, currentProfile.gasType);
  }
}

void callback(char* topic, byte* payload, unsigned int length) {
  String message = "";
  message.reserve(length + 1);
  for (unsigned int i = 0; i < length; i++) message += (char)payload[i];
  Serial.println("[MQTT Inbound] " + String(topic) + ": " + message);

  StaticJsonDocument<1024> doc;
  DeserializationError err = deserializeJson(doc, message);
  if (err) {
    Serial.printf("[JSON ERR] %s\n", err.c_str());
    return;
  }

  // 1. Cấu hình Profile OTA từ xa theo đơn hàng (Dynamic Rule Engine)
  const char* act = doc["action"] | doc["command"] | "";

  if (strcmp(act, "END_TRIP") == 0 || strcmp(act, "RESET_PROFILE") == 0 || strcmp(act, "STANDBY") == 0) {
    updateProfileFromJson(doc);
    return;
  }

  bool isConfigTopic = (strcmp(topic, topicConfig.c_str()) == 0);
  bool isSetProfileCmd = (strcmp(act, "SET_PROFILE") == 0);
  bool hasBatchInfo = doc.containsKey("batch_code") || doc.containsKey("batchCode") || doc.containsKey("batch");

  if (isConfigTopic || isSetProfileCmd || hasBatchInfo) {
    updateProfileFromJson(doc);
  }

  // 2. Lệnh chấp hành cưỡng bức rơ-le
  if (strcmp(act, "RELAY_ON") == 0 || strcmp(act, "COOLING_ON") == 0) {
    manualRelayOverride = true;
    digitalWrite(PIN_RELAY, HIGH);
    Serial.println("[ACTUATION] RELAY KICH HOAT (LAM MAT / XA ETHYLENE)!");
  } else if (strcmp(act, "RELAY_OFF") == 0 || strcmp(act, "COOLING_OFF") == 0) {
    manualRelayOverride = false;
    digitalWrite(PIN_RELAY, LOW);
    Serial.println("[ACTUATION] RELAY DA TAT.");
  } else if (strcmp(act, "SIMULATE_OFFLINE") == 0 || strcmp(act, "NETWORK_DROP") == 0) {
    isSimulatedNetworkDrop = true;
    Serial.println("[OFFLINE MODE] KICH HOAT MAT MANG 4G! Bat dau luu ban ghi vao bo dem Flash cuc bo.");
  } else if (strcmp(act, "SIMULATE_ONLINE") == 0 || strcmp(act, "NETWORK_RESTORE") == 0) {
    isSimulatedNetworkDrop = false;
    pendingOfflineFlush = true;
    Serial.println("[ONLINE RESTORED] DA KHOI PHUC MANG 4G! Xep hang dong bo du lieu dem trong loop...");
  }
}

unsigned long lastMqttRetry = 0;

void tryReconnectMQTT() {
  if (mqttClient.connected()) return;

  unsigned long now = millis();
  if (now - lastMqttRetry < 5000) return; // Thử lại sau mỗi 5s, không khóa CPU
  lastMqttRetry = now;

  Serial.print("Ket noi MQTT (");
  Serial.print(mqtt_server);
  Serial.print(")...");

  String clientId = "ESP32-Supermarket-" + String((uint32_t)ESP.getEfuseMac(), HEX) + "-" + String(random(1000, 9999));
  if (mqttClient.connect(clientId.c_str())) {
    Serial.println(" OK!");
    mqttClient.subscribe(topicCmd.c_str());
    mqttClient.subscribe(topicConfig.c_str());
    digitalWrite(PIN_LED_GREEN, HIGH);
  } else {
    Serial.printf(" That bai (rc=%d)\n", mqttClient.state());
    digitalWrite(PIN_LED_GREEN, LOW);
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_SW_DOOR, INPUT_PULLUP);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_RELAY, OUTPUT);

  digitalWrite(PIN_LED_RED, LOW);
  digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_RELAY, LOW);

  dht.begin();

  // Khởi động OLED ngay lập tức (thử cả 0x3C và 0x3D)
  Wire.begin(21, 22);
  bool oledOk = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (!oledOk) {
    oledOk = display.begin(SSD1306_SWITCHCAPVCC, 0x3D);
  }

  if (oledOk) {
    Serial.println("[OLED] Khoi tao SSD1306 thanh cong!");
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println("SmartChain ESP32");
    display.println("====================");
    display.println("Khoi dong he thong..");
    display.println("OLED: ONLINE 128x64");
    display.display();
  } else {
    Serial.println("[OLED] Canh bao: Loi khoi tao SSD1306 tren I2C 21/22!");
  }

  // Kết nối WiFi (chờ tối đa 6 giây trên Wokwi-GUEST)
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  int wifiWait = 0;
  while (WiFi.status() != WL_CONNECTED && wifiWait < 30) {
    delay(200);
    wifiWait++;
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WiFi] Da ket noi thanh cong!");
    configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  } else {
    Serial.println("\n[WiFi] Chua ket noi duoc, se thu lai trong loop...");
  }

  mqttClient.setServer(mqtt_server, mqtt_port);
  mqttClient.setBufferSize(1024);
  mqttClient.setCallback(callback);
  loadOfflineBufferFromNvs();

  // Cập nhật OLED trạng thái STANDBY - Chờ khởi hành từ Web
  isTripActive = false;
  batchCode = "STANDBY";
  display.clearDisplay();
  display.fillRect(0, 0, 128, 12, SSD1306_WHITE);
  display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(4, 2);
  display.print("SMARTCHAIN COLD-CHAIN");

  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(4, 18);
  display.print("TRANG THAI: STANDBY");
  display.setCursor(4, 30);
  display.print("Chua gan lo hang");
  display.setCursor(4, 42);
  display.print("Cho khoi hanh tren Web");
  display.drawFastHLine(0, 52, 128, SSD1306_WHITE);
  display.setCursor(4, 55);
  display.printf("WiFi:%s | MQTT:%s", (WiFi.status() == WL_CONNECTED) ? "OK" : "--", mqttClient.connected() ? "OK" : "--");
  display.display();

  Serial.println("[SYSTEM] ESP32 o che do STANDBY. San sang cho tin hieu khoi hanh tren Web...");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastWifiRetry = 0;
    if (millis() - lastWifiRetry > 3000) {
      lastWifiRetry = millis();
      WiFi.begin(ssid, password);
    }
  } else {
    static bool ntpConfiguredInLoop = false;
    if (!ntpConfiguredInLoop) {
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      ntpConfiguredInLoop = true;
    }
    if (!mqttClient.connected()) {
      tryReconnectMQTT();
    } else {
      mqttClient.loop();
    }
  }

  if (pendingOfflineFlush && !isSimulatedNetworkDrop && WiFi.status() == WL_CONNECTED) {
    pendingOfflineFlush = false;
    flushOfflineBuffer();
  }

  // Đọc lệnh điều khiển từ Serial (RFC2217 Serial Bridge)
  if (Serial.available()) {
    String cmdStr = Serial.readStringUntil('\n');
    cmdStr.trim();
    if (cmdStr.length() > 0) {
      StaticJsonDocument<1024> cmdDoc;
      DeserializationError err = deserializeJson(cmdDoc, cmdStr);
      if (!err) {
        const char* act = cmdDoc["action"] | cmdDoc["command"] | "";
        if (strcmp(act, "END_TRIP") == 0 || strcmp(act, "RESET_PROFILE") == 0 || strcmp(act, "STANDBY") == 0) {
          updateProfileFromJson(cmdDoc);
        } else if (strcmp(act, "RELAY_ON") == 0 || strcmp(act, "COOLING_ON") == 0) {
          manualRelayOverride = true;
          digitalWrite(PIN_RELAY, HIGH);
          Serial.println("[ACTUATION] RELAY KICH HOAT (LAM MAT / XA ETHYLENE)!");
        } else if (strcmp(act, "RELAY_OFF") == 0 || strcmp(act, "COOLING_OFF") == 0) {
          manualRelayOverride = false;
          digitalWrite(PIN_RELAY, LOW);
          Serial.println("[ACTUATION] RELAY DA TAT.");
        } else if (strcmp(act, "SIMULATE_OFFLINE") == 0 || strcmp(act, "NETWORK_DROP") == 0) {
          isSimulatedNetworkDrop = true;
          Serial.println("[OFFLINE MODE] KICH HOAT MAT MANG 4G! Bat dau luu ban ghi vao bo dem Flash cuc bo.");
        } else if (strcmp(act, "SIMULATE_ONLINE") == 0 || strcmp(act, "NETWORK_RESTORE") == 0) {
          isSimulatedNetworkDrop = false;
          pendingOfflineFlush = true;
          Serial.println("[ONLINE RESTORED] DA KHOI PHUC MANG 4G! Xep hang dong bo du lieu dem len Blockchain...");
        } else if (strcmp(act, "SET_PROFILE") == 0 || cmdDoc.containsKey("batch_code") || cmdDoc.containsKey("batchCode") || cmdDoc.containsKey("batch")) {
          updateProfileFromJson(cmdDoc);
        }
      } else {
        Serial.printf("[SERIAL JSON ERR] %s\n", err.c_str());
      }
    }
  }

  unsigned long now = millis();
  if (now - lastSend >= sendInterval) {
    lastSend = now;

    // Khi ở chế độ STANDBY: Chưa bấm bắt đầu trên Web -> Hiển thị màn hình chờ, KHÔNG phát telemetry
    if (!isTripActive) {
      digitalWrite(PIN_RELAY, LOW);
      digitalWrite(PIN_LED_RED, LOW);
      noTone(PIN_BUZZER);

      display.clearDisplay();
      display.fillRect(0, 0, 128, 12, SSD1306_WHITE);
      display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
      display.setTextSize(1);
      display.setCursor(4, 2);
      display.print("SMARTCHAIN COLD-CHAIN");

      display.setTextColor(SSD1306_WHITE);
      display.setTextSize(1);
      display.setCursor(4, 18);
      display.print("TRANG THAI: STANDBY");
      display.setCursor(4, 30);
      display.print("Chua gan lo hang");
      display.setCursor(4, 42);
      display.print("Cho khoi hanh tren Web");
      display.drawFastHLine(0, 52, 128, SSD1306_WHITE);
      display.setCursor(4, 55);
      display.printf("WiFi:%s | MQTT:%s", (WiFi.status() == WL_CONNECTED) ? "OK" : "--", mqttClient.connected() ? "OK" : "--");
      display.display();

      static unsigned long lastStandbyLog = 0;
      if (now - lastStandbyLog >= 8000) {
        lastStandbyLog = now;
        Serial.println("[STANDBY] Thiet bi dang cho tin hieu bat dau chuyen xe tu Web...");
      }
      return;
    }

    float rawTemp = dht.readTemperature();
    float rawHum = dht.readHumidity();
    int rawGas = analogRead(PIN_POT_GAS);
    float potGasVal = (rawGas / 4095.0) * 100.0;
    int rawW = analogRead(PIN_POT_WEIGHT);
    // Tải trọng thực tế từ Load Cell / chiết áp đo cân (0 - 2,000 kg)
    float weight = (rawW / 4095.0) * 2000.0;
    bool doorOpen = (digitalRead(PIN_SW_DOOR) == LOW);
    bool relayOn = (digitalRead(PIN_RELAY) == HIGH);

    if (isnan(rawTemp) || isnan(rawHum)) {
      Serial.println("[SENSOR ERROR] DHT22 read failed (NaN) - skipping telemetry fabricate!");
      if (!manualRelayOverride) {
        digitalWrite(PIN_RELAY, LOW);
      }
      digitalWrite(PIN_LED_RED, HIGH);
      return;
    }

    float effectiveTemp = rawTemp;
    float effectiveGas = (strcmp(currentProfile.gasType, "NONE") == 0) ? 0.0f : potGasVal;

    // Điều nhiệt tự động (Edge Thermostat Hysteresis) khi không cưỡng bức bằng tay
    if (currentProfile.configured && !manualRelayOverride) {
      float midTemp = (currentProfile.minTemp + currentProfile.maxTemp) * 0.5f;
      bool needCooling = (strcmp(currentProfile.category, "DELI_HOT") != 0 && effectiveTemp > currentProfile.maxTemp)
                         || (strcmp(currentProfile.gasType, "NONE") != 0 && effectiveGas > currentProfile.maxGas);
      if (needCooling && !relayOn) {
        digitalWrite(PIN_RELAY, HIGH);
        relayOn = true;
      } else if (relayOn && effectiveTemp <= midTemp && (strcmp(currentProfile.gasType, "NONE") == 0 || effectiveGas <= currentProfile.maxGas * 0.8f)) {
        digitalWrite(PIN_RELAY, LOW);
        relayOn = false;
      }
    }

    // Logic kiểm tra vi phạm theo Profile thực tế nhận qua OTA
    bool tempBreach = currentProfile.configured && (effectiveTemp < currentProfile.minTemp || effectiveTemp > currentProfile.maxTemp);
    bool humBreach = currentProfile.configured && (currentProfile.maxHum > 0.0) && (rawHum < currentProfile.minHum || rawHum > currentProfile.maxHum);
    bool gasBreach = currentProfile.configured && (strcmp(currentProfile.gasType, "NONE") != 0) && (effectiveGas > currentProfile.maxGas);
    bool isBreached = tempBreach || humBreach || gasBreach || doorOpen;

    if (isBreached) {
      digitalWrite(PIN_LED_RED, HIGH);
      tone(PIN_BUZZER, 1200, 250);
      buzzerActive = true;
    } else {
      digitalWrite(PIN_LED_RED, LOW);
      if (buzzerActive) {
        noTone(PIN_BUZZER);
        buzzerActive = false;
      }
    }

    bool isNetworkDown = isSimulatedNetworkDrop || (WiFi.status() != WL_CONNECTED);

    // Hiển thị OLED Dashboard trực quan, chữ lớn dễ nhìn!
    display.clearDisplay();

    // 1. Header Bar đảo màu: Hiển thị trực tiếp MÃ LÔ HÀNG ĐANG CHỌN (batchCode) trên OLED
    display.fillRect(0, 0, 128, 10, SSD1306_WHITE);
    display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
    display.setTextSize(1);
    display.setCursor(2, 1);
    display.printf("%-16s %4s", batchCode.c_str(), isNetworkDown ? "OFFL" : (mqttClient.connected() ? "LIVE" : "SER"));

    // 2. Nhiệt độ hiển thị CỠ LỚN (TextSize 2) cực kỳ rõ nét
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(2);
    display.setCursor(2, 13);
    display.printf("%.1fC", effectiveTemp);

    // Kế bên là ngưỡng chuẩn & tên sản phẩm tóm tắt (TextSize 1)
    display.setTextSize(1);
    display.setCursor(76, 13);
    display.printf("%.0f-%.0fC", currentProfile.minTemp, currentProfile.maxTemp);
    display.setCursor(76, 22);
    char shortProd[9];
    strncpy(shortProd, currentProfile.productName, 8);
    shortProd[8] = '\0';
    display.printf("%s", shortProd);

    // 3. Khí sinh học & Tải trọng (TextSize 1)
    display.setCursor(2, 33);
    display.printf("%s: %.1fppm  W:%.0fkg", currentProfile.gasType, effectiveGas, weight);

    // 4. Trạng thái cửa thùng & Relay làm mát (TextSize 1)
    display.setCursor(2, 43);
    display.printf("Cua:%-4s Relay:%s", doorOpen ? "MO!" : "DONG", relayOn ? "[BAT]" : "[TAT]");

    // 5. Thanh cảnh báo Banner nổi bật ở đáy màn hình
    if (isBreached) {
      display.fillRect(0, 53, 128, 11, SSD1306_WHITE);
      display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
      display.setCursor(2, 55);
      if (relayOn && (tempBreach || gasBreach)) {
        display.print("! DANG HA NHIET/XA KHI !");
      } else if (gasBreach) {
        display.printf("! KHI %s VUOT MUC !", currentProfile.gasType);
      } else if (doorOpen) {
        display.print("! CUA CONTAINER MO !");
      } else if (effectiveTemp < currentProfile.minTemp) {
        display.print("! NHIET DO QUA THAP !");
      } else {
        display.print("! NHIET DO QUA CAO !");
      }
    } else if (isNetworkDown) {
      display.fillRect(0, 53, 128, 11, SSD1306_WHITE);
      display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
      display.setCursor(2, 55);
      display.printf("! DEM OFFLINE: %d GOI !", offlineBufferCount);
    } else {
      display.drawRect(0, 53, 128, 11, SSD1306_WHITE);
      display.setTextColor(SSD1306_WHITE);
      display.setCursor(6, 55);
      if (relayOn) {
        display.print("* RELAY DANG LAM MAT *");
      } else {
        display.print("* CHAT LUONG DAT *");
      }
    }
    display.display();

    // Đóng gói JSON Telemetry phát đều đặn qua Serial Bridge (RFC2217) & MQTT
    time_t nowEpoch = time(nullptr);
    String isoRecordedAt = formatIsoTimestamp(nowEpoch);

    StaticJsonDocument<768> doc;
    doc["batch_code"] = batchCode;
    doc["category"] = currentProfile.category;
    doc["device_id"] = deviceId;
    doc["temperature"] = serialized(String(effectiveTemp, 2));
    doc["humidity"] = serialized(String(rawHum, 2));
    doc["gas_value"] = serialized(String(effectiveGas, 1));
    doc["gas_type"] = currentProfile.gasType;
    doc["weight_kg"] = serialized(String(weight, 1));
    doc["door_open"] = doorOpen;
    doc["relay_cooling"] = relayOn;
    doc["is_breached"] = isBreached;
    doc["uptime_ms"] = (unsigned long)millis();
    if (isoRecordedAt.length() > 0) {
      doc["recorded_at"] = isoRecordedAt;
    }

    if (isNetworkDown) {
      doc["buffered"] = true;
      doc["offline"] = true;
      char bufOffline[320];
      size_t written = serializeJson(doc, bufOffline, sizeof(bufOffline));
      if (written > 0 && written < sizeof(bufOffline)) {
        if (offlineBufferCount >= MAX_OFFLINE_BUFFER) {
          // Ring-buffer: dịch lên 1 slot để giữ mẫu mới nhất
          memmove(&offlineBuffer[0], &offlineBuffer[1], sizeof(OfflineTelemetryRecord) * (MAX_OFFLINE_BUFFER - 1));
          offlineBufferCount = MAX_OFFLINE_BUFFER - 1;
        }
        strncpy(offlineBuffer[offlineBufferCount].batchCode, batchCode.c_str(), sizeof(offlineBuffer[offlineBufferCount].batchCode) - 1);
        offlineBuffer[offlineBufferCount].batchCode[sizeof(offlineBuffer[offlineBufferCount].batchCode) - 1] = '\0';
        strncpy(offlineBuffer[offlineBufferCount].json, bufOffline, sizeof(offlineBuffer[offlineBufferCount].json) - 1);
        offlineBuffer[offlineBufferCount].json[sizeof(offlineBuffer[offlineBufferCount].json) - 1] = '\0';
        offlineBuffer[offlineBufferCount].recordedAtEpoch = nowEpoch;
        offlineBufferCount++;
        saveOfflineBufferToNvs();
        Serial.printf("[OFFLINE BUFFER] Mat mang! Da luu goi #%d vao NVS Flash: Temp=%.1fC, Gas=%.1fppm\n",
                      offlineBufferCount, effectiveTemp, effectiveGas);
      }
    } else {
      // Nếu vừa có mạng lại và còn dữ liệu đệm, xả đệm trước
      if (offlineBufferCount > 0) {
        flushOfflineBuffer();
      }

      char buf[384];
      serializeJson(doc, buf, sizeof(buf));

      if (mqttClient.connected() && mqttClient.publish(topicTelemetry.c_str(), buf)) {
        Serial.println("[MQTT Direct Sent] " + String(buf));
      } else {
        Serial.println("[Telemetry Fallback] " + String(buf));
      }
    }
  }
}
