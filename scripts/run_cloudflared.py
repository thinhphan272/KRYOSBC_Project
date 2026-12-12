import subprocess
import re
import json
import os
import sys
import time
import socket

import signal

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLOUDFLARED_PATH = os.path.join(BASE_DIR, "tools", "cloudflared.exe")
TARGET_PORT = int(os.environ.get("SMARTCHAIN_WEB_PORT", "5173"))
PUBLIC_JSON_PATH = os.path.join(BASE_DIR, "frontend", "public", "active_tunnel.json")
DIST_JSON_PATH = os.path.join(BASE_DIR, "frontend", "dist", "active_tunnel.json")
current_proc = None
should_stop = False

def clear_tunnel_info():
    data = {
        "tunnelUrl": "",
        "localWifiUrl": f"http://{get_real_local_wifi_ip()}:{TARGET_PORT}",
        "active": False,
        "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }
    for path in [PUBLIC_JSON_PATH, DIST_JSON_PATH]:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2)
        except Exception:
            pass

def handle_shutdown(signum, frame):
    global should_stop
    should_stop = True
    clear_tunnel_info()
    if current_proc:
        try:
            current_proc.terminate()
        except Exception:
            pass
    sys.exit(0)

def get_real_local_wifi_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"

def save_tunnel_info(tunnel_url, local_wifi_url):
    data = {
        "tunnelUrl": tunnel_url,
        "localWifiUrl": local_wifi_url,
        "active": True,
        "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    }
    for path in [PUBLIC_JSON_PATH, DIST_JSON_PATH]:
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2)
            print(f"[TUNNEL] Saved active tunnel URL to {path}")
        except Exception as e:
            print(f"[TUNNEL WARN] Could not write to {path}: {e}")

def run_tunnel():
    global current_proc, should_stop
    if not os.path.exists(CLOUDFLARED_PATH):
        print(f"[TUNNEL ERROR] cloudflared.exe not found at {CLOUDFLARED_PATH}")
        sys.exit(1)

    signal.signal(signal.SIGINT, handle_shutdown)
    signal.signal(signal.SIGTERM, handle_shutdown)
    clear_tunnel_info()

    local_ip = get_real_local_wifi_ip()
    local_wifi_url = f"http://{local_ip}:{TARGET_PORT}"

    print("=" * 70)
    print(f" [SMARTCHAIN CLOUDFLARE TUNNEL WATCHDOG]")
    print(f" Detected Local Wi-Fi IP: {local_ip}")
    print(f" Target Web Port: {TARGET_PORT}")
    print("=" * 70)

    url_regex = re.compile(r"https://[a-zA-Z0-9\-]+\.trycloudflare\.com")

    while not should_stop:
        local_ip = get_real_local_wifi_ip()
        local_wifi_url = f"http://{local_ip}:{TARGET_PORT}"
        cmd = [CLOUDFLARED_PATH, "tunnel", "--url", f"http://localhost:{TARGET_PORT}"]
        print(f"\n[TUNNEL LAUNCH] Starting cloudflared tunnel to http://localhost:{TARGET_PORT}...")
        
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
            encoding="utf-8",
            errors="replace"
        )
        current_proc = proc

        live_url = None

        try:
            for line in iter(proc.stdout.readline, ''):
                sys.stdout.write(line)
                sys.stdout.flush()

                if not live_url:
                    match = url_regex.search(line)
                    if match:
                        live_url = match.group(0)
                        print("\n" + "=" * 70)
                        print(f" [CLOUDFLARE TUNNEL IS LIVE!]")
                        print(f" Public Global Mobile URL: {live_url}")
                        print(f" Local Wi-Fi Intranet URL: {local_wifi_url}")
                        print("=" * 70 + "\n")
                        save_tunnel_info(live_url, local_wifi_url)

                if "Unauthorized: Tunnel not found" in line or "error register tunnel" in line.lower():
                    print("\n[TUNNEL WARN] Tunnel expired or dropped from Cloudflare. Restarting in 3 seconds...")
                    break
        except Exception as ex:
            print(f"[TUNNEL ERROR] {ex}")

        try:
            proc.terminate()
            proc.wait(timeout=3)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

        print("[TUNNEL] Re-establishing new active tunnel in 3s...")
        time.sleep(3)

if __name__ == "__main__":
    run_tunnel()
