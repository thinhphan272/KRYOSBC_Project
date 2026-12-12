#!/usr/bin/env python3
"""
Wokwi Serial-to-MQTT Bridge for SmartChain IoT Cold-Chain
Connects to Wokwi RFC2217 Serial Port (localhost:4000) and bridges:
1. ESP32 Serial -> HiveMQ broker (broker.hivemq.com:1883) -> Spring Boot Backend
2. HiveMQ Commands -> ESP32 Serial (Downlink: RELAY_ON, RELAY_OFF, SET_PROFILE)
"""

from collections import deque
import json
import os
import re
import socket
import threading
import time
import paho.mqtt.client as mqtt
import unicodedata

# Ensure unbuffered stdout
import functools
print = functools.partial(print, flush=True)

MQTT_BROKER = os.environ.get("SMARTCHAIN_MQTT_HOST", "broker.hivemq.com")
MQTT_PORT = int(os.environ.get("SMARTCHAIN_MQTT_PORT", "1883"))
RFC2217_HOST = os.environ.get("SMARTCHAIN_RFC2217_HOST", "127.0.0.1")
RFC2217_PORT = int(os.environ.get("SMARTCHAIN_RFC2217_PORT", "4000"))

serial_sock = None
serial_lock = threading.Lock()
pending_mqtt_queue = deque(maxlen=200)
pending_queue_lock = threading.Lock()
last_profile_payload = None
last_sent_payload = None
last_sent_time = 0

def clean_ascii(s):
    if not s:
        return ""
    text = "".join(
        c for c in unicodedata.normalize('NFKD', str(s))
        if not unicodedata.combining(c)
    )
    return text.replace("Đ", "D").replace("đ", "d").strip()

def send_to_wokwi(payload_str):
    with serial_lock:
        if serial_sock:
            try:
                line = payload_str.strip() + "\n"
                serial_sock.sendall(line.encode('utf-8'))
                return True
            except Exception as e:
                print(f"[BRIDGE SEND ERR] {e}")
    return False

def on_mqtt_connect(client, userdata, flags, rc, properties=None):
    print(f"[MQTT] Connected to {MQTT_BROKER}:{MQTT_PORT} (rc={rc})")
    client.subscribe("smartchain/device/#")
    print("[MQTT] Subscribed to downlink command topics: smartchain/device/#")
    with pending_queue_lock:
        while pending_mqtt_queue:
            q_topic, q_payload = pending_mqtt_queue[0]
            info = client.publish(q_topic, q_payload, qos=1)
            if info.rc == mqtt.MQTT_ERR_SUCCESS:
                pending_mqtt_queue.popleft()
                print(f"[BRIDGE FLUSH] Published queued telemetry -> {q_topic}")
            else:
                break

def on_mqtt_message(client, userdata, msg):
    global last_profile_payload, last_sent_payload, last_sent_time
    payload = msg.payload.decode('utf-8', errors='ignore').strip()
    if not payload:
        return
    now = time.time()
    if payload == last_sent_payload and (now - last_sent_time) < 2.0:
        return
    last_sent_payload = payload
    last_sent_time = now

    print(f"[HIVEMQ -> WOKWI CMD] {msg.topic}: {payload}")
    if "END_TRIP" in payload or "RESET_PROFILE" in payload or '"STANDBY"' in payload:
        last_profile_payload = None
        send_to_wokwi(payload)
    elif "SET_PROFILE" in payload or "batch_code" in payload:
        # Làm sạch các ký tự tiếng Việt có dấu để Wokwi SSD1306 và UART parse an toàn
        try:
            parsed = json.loads(payload)
            if "product_name" in parsed:
                parsed["product_name"] = clean_ascii(parsed["product_name"])[:25]
            clean_payload = json.dumps(parsed)
        except Exception:
            clean_payload = payload
        last_profile_payload = clean_payload
        send_to_wokwi(clean_payload)
    else:
        send_to_wokwi(payload)

if hasattr(mqtt, "CallbackAPIVersion"):
    mqtt_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
else:
    mqtt_client = mqtt.Client()
mqtt_client.on_connect = on_mqtt_connect
mqtt_client.on_message = on_mqtt_message

def start_mqtt():
    while True:
        try:
            print(f"[MQTT] Connecting to {MQTT_BROKER}...")
            mqtt_client.connect(MQTT_BROKER, MQTT_PORT, 60)
            mqtt_client.loop_forever()
        except Exception as e:
            print(f"[MQTT ERROR] {e}. Retrying in 5s...")
            time.sleep(5)

def run_bridge():
    global serial_sock
    mqtt_thread = threading.Thread(target=start_mqtt, daemon=True)
    mqtt_thread.start()

    print(f"============================================================")
    print(f"  SMARTCHAIN WOKWI <-> HIVEMQ SERIAL BRIDGE STARTED")
    print(f"  Listening on Wokwi RFC2217: {RFC2217_HOST}:{RFC2217_PORT}")
    print(f"  Target Broker: {MQTT_BROKER}:{MQTT_PORT}")
    print(f"============================================================")

    json_pattern = re.compile(r'\{.*"batch_code".*\}')
    last_wait_log = 0

    while True:
        try:
            now = time.time()
            if now - last_wait_log > 6.0:
                print(f"[BRIDGE] Waiting for Wokwi simulation on {RFC2217_HOST}:{RFC2217_PORT}... (Click Play button in diagram.json)")
                last_wait_log = now
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.settimeout(2.0)
            s.connect((RFC2217_HOST, RFC2217_PORT))
            s.settimeout(None)
            with serial_lock:
                serial_sock = s
            print("[BRIDGE] Connected to Wokwi Serial Port (RFC2217)! Thiết bị ở chế độ STANDBY chờ tài xế bấm Bắt đầu chuyến xe trên Web.")
            if last_profile_payload:
                send_to_wokwi(last_profile_payload)
                print("[BRIDGE] Re-synced active OTA profile to Wokwi after serial connect.")

            buffer = ""
            while True:
                data = s.recv(1024)
                if not data:
                    print("[BRIDGE] Wokwi disconnected.")
                    break
                # Filter RFC2217 / Telnet IAC (0xFF) sequences properly (including SB..SE subnegotiation)
                clean_bytes = bytearray()
                i = 0
                while i < len(data):
                    if data[i] == 0xFF:
                        if i + 1 >= len(data):
                            break
                        cmd = data[i + 1]
                        if cmd == 0xFA:  # IAC SB ... IAC SE
                            i += 2
                            while i + 1 < len(data):
                                if data[i] == 0xFF and data[i + 1] == 0xF0:
                                    i += 2
                                    break
                                i += 1
                            else:
                                i = len(data)
                        elif cmd in (0xFB, 0xFC, 0xFD, 0xFE):  # WILL/WONT/DO/DONT
                            i += 3
                        elif cmd == 0xFF:  # Escaped literal 0xFF
                            clean_bytes.append(0xFF)
                            i += 2
                        else:
                            i += 2
                    else:
                        clean_bytes.append(data[i])
                        i += 1

                chunk = clean_bytes.decode('utf-8', errors='ignore')
                buffer += chunk

                while "\n" in buffer:
                    line, buffer = buffer.split("\n", 1)
                    line = line.strip()
                    if not line:
                        continue

                    # Print firmware logs
                    if "[STANDBY]" in line:
                        print(f"[WOKWI STANDBY] {line}")
                    elif "[MQTT Direct Sent]" in line or "[Offline Backfill Direct]" in line:
                        # ESP32 already published directly to HiveMQ; do not duplicate publish via Serial Bridge
                        print(f"[WOKWI MQTT DIRECT] {line}")
                    elif ("[Telemetry Sent]" in line or "[Telemetry Fallback]" in line or "[Offline Backfill]" in line or "batch_code" in line) and "[MQTT Inbound]" not in line:
                        match = json_pattern.search(line)
                        if match:
                            raw_json = match.group(0)
                            try:
                                parsed = json.loads(raw_json)
                                if parsed.get("command") or parsed.get("temperature") is None:
                                    continue
                                batch = parsed.get("batch_code", "STANDBY")
                                if batch == "STANDBY":
                                    continue
                                topic = f"smartchain/telemetry/{batch}"
                                pub_info = mqtt_client.publish(topic, raw_json, qos=1)
                                if pub_info.rc != mqtt.MQTT_ERR_SUCCESS:
                                    with pending_queue_lock:
                                        pending_mqtt_queue.append((topic, raw_json))
                                    print(f"[MQTT BUFFER] Broker disconnected (rc={pub_info.rc}), queued packet for {batch}")
                                    continue
                                temp = parsed.get("temperature", "?")
                                gas = parsed.get("gas_value", "?")
                                is_offline = parsed.get("buffered", False) or parsed.get("offline", False)
                                breached = parsed.get("is_breached", False)
                                status_str = "CANH BAO" if breached else "AN TOAN"
                                if is_offline:
                                    print(f"[OFFLINE BACKFILL -> HIVEMQ] Synced buffered record! Temp={temp}C | Gas={gas}ppm | Batch={batch} -> Pushed to Blockchain & Cassandra")
                                else:
                                    print(f"[LIVE ESP32 -> WEB] Temp={temp}C | Gas={gas}ppm | Batch={batch} [{status_str}] -> Sent to HiveMQ!")
                            except Exception as parse_err:
                                print(f"[JSON PARSE WARN] {parse_err}: {raw_json}")
                    elif "[OFFLINE" in line or "[ONLINE" in line or "[ACTUATION]" in line or "[OLED]" in line or "Ket noi" in line or "[SYSTEM]" in line:
                        print(f"[WOKWI LOG] {line}")
                    else:
                        print(f"[WOKWI RAW] {line}")

        except ConnectionRefusedError:
            time.sleep(2)
        except Exception as e:
            print(f"[BRIDGE EXCEPTION] {e}")
            time.sleep(2)
        finally:
            with serial_lock:
                if serial_sock:
                    try:
                        serial_sock.close()
                    except Exception:
                        pass
                    serial_sock = None

if __name__ == "__main__":
    run_bridge()
