use agy_suite::builder::{build_payload, list_themes, percent_encode_svg, BuildOptions, DEFAULT_MAX_DIM};
use agy_suite::cdp::{
    evaluate_once, fetch_targets, filter_antigravity_pages, CdpTarget,
};
use agy_suite::config::{read_config, save_config_merge};
use agy_suite::ws::compute_accept_key;
use serde_json::{json, Map, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn mock_ws_accept(stream: &mut TcpStream) {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 512];
    loop {
        let n = stream.read(&mut tmp).unwrap();
        buf.extend_from_slice(&tmp[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    let req = String::from_utf8_lossy(&buf);
    let key = req
        .lines()
        .find_map(|l| {
            let (k, v) = l.split_once(':')?;
            if k.trim().eq_ignore_ascii_case("sec-websocket-key") {
                Some(v.trim().to_string())
            } else {
                None
            }
        })
        .expect("Sec-WebSocket-Key header");
    let accept = compute_accept_key(&key);
    let resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    );
    stream.write_all(resp.as_bytes()).unwrap();
}

fn mock_ws_read_client_text(stream: &mut TcpStream) -> String {
    let mut hdr = [0u8; 2];
    stream.read_exact(&mut hdr).unwrap();
    let masked = (hdr[1] & 0x80) != 0;
    assert!(masked, "client frames must be masked per RFC 6455");
    let len7 = (hdr[1] & 0x7F) as usize;
    let len = match len7 {
        0..=125 => len7,
        126 => {
            let mut b = [0u8; 2];
            stream.read_exact(&mut b).unwrap();
            u16::from_be_bytes(b) as usize
        }
        127 => {
            let mut b = [0u8; 8];
            stream.read_exact(&mut b).unwrap();
            u64::from_be_bytes(b) as usize
        }
        _ => unreachable!(),
    };
    let mut mask = [0u8; 4];
    stream.read_exact(&mut mask).unwrap();
    let mut payload = vec![0u8; len];
    stream.read_exact(&mut payload).unwrap();
    for (i, b) in payload.iter_mut().enumerate() {
        *b ^= mask[i & 3];
    }
    String::from_utf8(payload).unwrap()
}

fn mock_ws_send_server_text(stream: &mut TcpStream, text: &str) {
    let bytes = text.as_bytes();
    let mut hdr = Vec::with_capacity(10);
    hdr.push(0x81);
    if bytes.len() <= 125 {
        hdr.push(bytes.len() as u8);
    } else if bytes.len() <= 65_535 {
        hdr.push(126);
        hdr.extend_from_slice(&(bytes.len() as u16).to_be_bytes());
    } else {
        hdr.push(127);
        hdr.extend_from_slice(&(bytes.len() as u64).to_be_bytes());
    }
    stream.write_all(&hdr).unwrap();
    stream.write_all(bytes).unwrap();
}

#[test]
fn test_rfc6455_accept_key_vector() {
    // Official RFC 6455 Section 1.3 test vector
    assert_eq!(
        compute_accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
        "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
    );
}

#[test]
fn test_svg_percent_encoding_matches_browser_data_uri() {
    let encoded = percent_encode_svg("<svg viewBox=\"0 0 10 10\"></svg>");
    assert!(encoded.starts_with(
        "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%2010%2010%22%3E%3C/svg%3E"
    ));
}

#[test]
fn test_build_payload_preserves_order_and_inlines_assets() {
    let root = repo_root();
    let out_path = std::env::temp_dir().join(format!(
        "agy_suite_test_payload_{}.js",
        std::process::id()
    ));
    let _ = fs::remove_file(&out_path);

    let report = build_payload(&BuildOptions {
        themes_path: root.join("themes").join("themes.json"),
        engine_path: root.join("engine").join("core.js"),
        out_path: out_path.clone(),
        max_dim: DEFAULT_MAX_DIM,
    })
    .expect("build_payload should succeed");

    assert_eq!(report.theme_names.first().map(String::as_str), Some("Moonlit Aurora Shore"));
    assert!(report.theme_names.len() >= 5);

    let compiled = fs::read_to_string(&out_path).expect("compiled payload readable");
    assert!(!compiled.contains("/*__THEMES_PLACEHOLDER__*/{}"));
    assert!(compiled.contains("data:image/webp;base64,"));
    assert!(compiled.contains("data:image/svg+xml,"));
    assert!(compiled.contains("Kyoto Matcha Light"));

    let _ = fs::remove_file(&out_path);
}

#[test]
fn test_powertools_bundled_and_real_db_smoke() {
    let root = repo_root();
    let out_path = std::env::temp_dir().join(format!(
        "agy_suite_pt_payload_{}.js",
        std::process::id()
    ));
    let _ = fs::remove_file(&out_path);
    build_payload(&BuildOptions {
        themes_path: root.join("themes").join("themes.json"),
        engine_path: root.join("engine").join("core.js"),
        out_path: out_path.clone(),
        max_dim: DEFAULT_MAX_DIM,
    })
    .expect("build_payload with powertools.js should succeed");
    let compiled = fs::read_to_string(&out_path).unwrap();
    assert!(compiled.contains("__ANTIGRAVITY_SET_SESSION_STATS__"));
    assert!(compiled.contains("__ANTIGRAVITY_SET_DASHBOARD__"));
    let _ = fs::remove_file(&out_path);

    let data_dir = agy_suite::paths::resolve_antigravity_data_dir();
    if data_dir.join("conversations").is_dir() {
        let mut cache = agy_suite::telemetry::DashboardCache::default();
        let dash = cache.build_dashboard(&data_dir, 365, 420, true);
        assert!(dash.ok);
        assert_eq!(dash.heatmap.len(), 371);
        println!(
            "REAL_DB_SMOKE: requests={} (desktop={}, cli={}), tokens={}, models={}, anomalies={}, cost={:?}",
            dash.summary.total_requests,
            dash.summary.desktop_requests,
            dash.summary.cli_requests,
            dash.summary.total_tokens,
            dash.models.len(),
            dash.summary.anomaly_count,
            dash.summary.total_cost_usd
        );
        if let Some(first_req) = dash.requests.first() {
            let tel = agy_suite::telemetry::build_session_telemetry(&data_dir, &first_req.conversation_id);
            assert!(tel.ok);
            println!(
                "REAL_SESSION_SMOKE: conv={}, ctx_pct={:?}, compactions={:?}, cache_hit={:?}, tps={:?}",
                tel.conversation_id,
                tel.context.as_ref().and_then(|c| c.used_percent),
                tel.context.as_ref().map(|c| c.compactions),
                tel.speed.cache_hit_percent,
                tel.speed.latest_tps
            );
        }
    }
}

#[test]
fn test_list_themes_reports_all_presets() {
    let themes = list_themes(&repo_root().join("themes").join("themes.json"))
        .expect("list_themes should succeed");
    assert_eq!(themes[0].name, "Moonlit Aurora Shore");
    assert!(themes[0].has_wallpaper);
    assert!(themes.iter().any(|t| t.name == "Kyoto Matcha Light" && t.is_light));
}

#[test]
fn test_config_atomic_merge_roundtrip() {
    let cfg_path = std::env::temp_dir().join(format!(
        "agy_suite_test_cfg_{}.json",
        std::process::id()
    ));
    let _ = fs::remove_file(&cfg_path);

    let mut first = Map::new();
    first.insert("themeName".into(), json!("WLOP Cosmic"));
    first.insert("dimming".into(), json!(55));
    save_config_merge(&cfg_path, &first).expect("save first");

    let mut second = Map::new();
    second.insert("glassBlur".into(), json!(6));
    let merged = save_config_merge(&cfg_path, &second).expect("save merge");
    assert_eq!(merged.get("themeName"), Some(&json!("WLOP Cosmic")));
    assert_eq!(merged.get("dimming"), Some(&json!(55)));
    assert_eq!(merged.get("glassBlur"), Some(&json!(6)));

    let loaded = read_config(&cfg_path);
    assert_eq!(loaded, merged);
    let _ = fs::remove_file(&cfg_path);
}

#[test]
fn test_filter_antigravity_pages() {
    let targets = vec![
        CdpTarget {
            id: "1".into(),
            target_type: "page".into(),
            title: "Antigravity".into(),
            url: "http://127.0.0.1:12345/workbench".into(),
            web_socket_debugger_url: "ws://127.0.0.1:9222/devtools/page/1".into(),
        },
        CdpTarget {
            id: "2".into(),
            target_type: "page".into(),
            title: "DevTools".into(),
            url: "devtools://devtools/bundled/inspector.html".into(),
            web_socket_debugger_url: "ws://127.0.0.1:9222/devtools/page/2".into(),
        },
        CdpTarget {
            id: "3".into(),
            target_type: "service_worker".into(),
            title: "SW".into(),
            url: "http://127.0.0.1:12345/sw.js".into(),
            web_socket_debugger_url: "ws://127.0.0.1:9222/devtools/sw/3".into(),
        },
        CdpTarget {
            id: "4".into(),
            target_type: "page".into(),
            title: "User Local Dev Server".into(),
            url: "http://127.0.0.1:3000/".into(),
            web_socket_debugger_url: "ws://127.0.0.1:9222/devtools/page/4".into(),
        },
        CdpTarget {
            id: "5".into(),
            target_type: "page".into(),
            title: "Antigravity Manager".into(),
            url: "https://127.0.0.1:61534/c/abc".into(),
            web_socket_debugger_url: "ws://127.0.0.1:9222/devtools/page/5".into(),
        },
    ];
    let filtered = filter_antigravity_pages(targets);
    assert_eq!(filtered.len(), 2);
    assert_eq!(filtered[0].id, "1");
    assert_eq!(filtered[1].id, "5");
}

#[test]
fn test_filter_antigravity_pages_v240_http_hub_ports() {
    use agy_suite::cdp::filter_antigravity_pages_with_hub_ports;
    use std::collections::HashSet;
    let mk = |id: &str, title: &str, url: &str| CdpTarget {
        id: id.into(),
        target_type: "page".into(),
        title: title.into(),
        url: url.into(),
        web_socket_debugger_url: format!("ws://127.0.0.1:9222/devtools/page/{id}"),
    };
    let make = || {
        vec![
            mk("a", "Chat - Antigravity", "http://127.0.0.1:57062/c/033bfb73?project=x"),
            mk("b", "Docs - Antigravity", "http://127.0.0.1:3000/"),
            mk("c", "", "data:text/html,<html></html>"),
        ]
    };
    let hubs: HashSet<u16> = [57061u16, 57062u16].into_iter().collect();
    let f = filter_antigravity_pages_with_hub_ports(make(), &hubs);
    assert_eq!(f.len(), 1);
    assert_eq!(f[0].id, "a");

    let empty: HashSet<u16> = HashSet::new();
    let mut t = vec![
        mk("a", "Chat - Antigravity", "http://127.0.0.1:57062/c/abc"),
        mk("d", "User Local Dev Server", "http://127.0.0.1:3000/"),
    ];
    t.extend(make().into_iter().filter(|x| x.id == "c"));
    let f2 = filter_antigravity_pages_with_hub_ports(t, &empty);
    assert_eq!(f2.len(), 1);
    assert_eq!(f2[0].id, "a");
}

#[test]
fn test_mock_cdp_http_and_websocket_evaluate() {
    let http_listener = TcpListener::bind("127.0.0.1:0").expect("bind mock http");
    let http_port = http_listener.local_addr().unwrap().port();

    let ws_listener = TcpListener::bind("127.0.0.1:0").expect("bind mock ws");
    let ws_port = ws_listener.local_addr().unwrap().port();
    let ws_url = format!("ws://127.0.0.1:{ws_port}/devtools/page/MOCK1");
    let ws_url_for_http = ws_url.clone();

    let http_handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = http_listener.accept() {
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let body = json!([{
                "id": "MOCK1",
                "type": "page",
                "title": "Antigravity Mock",
                "url": "http://127.0.0.1:9999/launchpad",
                "webSocketDebuggerUrl": ws_url_for_http
            }])
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: keep-alive\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes());
            // Keep socket open (simulates Chromium DevTools HTTP keep-alive behavior!)
            thread::sleep(Duration::from_millis(500));
        }
    });

    let ws_handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = ws_listener.accept() {
            mock_ws_accept(&mut stream);
            let txt = mock_ws_read_client_text(&mut stream);
            let req: Value = serde_json::from_str(&txt).unwrap();
            let id = req["id"].as_u64().unwrap();
            let reply = json!({
                "id": id,
                "result": {
                    "result": {
                        "type": "object",
                        "value": { "themeActive": true, "hasLiveBlurRule": false }
                    }
                }
            });
            mock_ws_send_server_text(&mut stream, &reply.to_string());
        }
    });

    let targets = fetch_targets(http_port, Duration::from_secs(2)).expect("fetch_targets");
    let pages = filter_antigravity_pages(targets);
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].web_socket_debugger_url, ws_url);

    let val = evaluate_once(&ws_url, "1+1", true, true, Duration::from_secs(2))
        .expect("evaluate_once");
    assert_eq!(val["themeActive"], json!(true));
    assert_eq!(val["hasLiveBlurRule"], json!(false));

    let _ = http_handle.join();
    let _ = ws_handle.join();
}

#[test]
fn test_raster_downscale_and_alpha_avatar_encoding() {
    use base64::engine::general_purpose::STANDARD as BASE64;
    use base64::Engine;
    use image::{ImageBuffer, ImageFormat, Rgb, Rgba};

    let tmp = std::env::temp_dir().join(format!("agy_img_test_{}", std::process::id()));
    let assets_dir = tmp.join("themes").join("assets");
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&assets_dir).unwrap();

    // 1. Oversized opaque wallpaper (1200x800, built with max_dim = 600 -> resized to 600x400 JPEG)
    let wp_img = ImageBuffer::from_fn(1200, 800, |x, y| {
        Rgb([(x % 255) as u8, (y % 255) as u8, ((x + y) % 255) as u8])
    });
    wp_img
        .save_with_format(assets_dir.join("big_wp.png"), ImageFormat::Png)
        .unwrap();

    // 2. Oversized transparent avatar (400x400 RGBA -> resized to 256x256 lossless WebP/PNG)
    let av_img = ImageBuffer::from_fn(400, 400, |x, y| {
        Rgba([(x % 255) as u8, (y % 255) as u8, 180, if x < 200 { 255 } else { 128 }])
    });
    av_img
        .save_with_format(assets_dir.join("avatar.png"), ImageFormat::Png)
        .unwrap();

    let themes_json = tmp.join("themes").join("themes.json");
    fs::write(
        &themes_json,
        json!({
            "Test Theme": {
                "concept": "Synthetic",
                "wallpaper": "assets/big_wp.png",
                "userAvatar": "assets/avatar.png"
            }
        })
        .to_string(),
    )
    .unwrap();

    let engine_js = tmp.join("core.js");
    fs::write(&engine_js, "const THEMES = /*__THEMES_PLACEHOLDER__*/{};").unwrap();
    let out_js = tmp.join("dist").join("theme_payload.js");

    build_payload(&BuildOptions {
        themes_path: themes_json,
        engine_path: engine_js,
        out_path: out_js.clone(),
        max_dim: 600,
    })
    .expect("build with synthetic rasters");

    let compiled = fs::read_to_string(&out_js).unwrap();
    let json_part = compiled
        .strip_prefix("const THEMES = ")
        .unwrap()
        .strip_suffix(';')
        .unwrap();
    let v: Value = serde_json::from_str(json_part).unwrap();

    // Verify resized wallpaper dimensions == 600x400
    let wp_uri = v["Test Theme"]["wallpaper"].as_str().unwrap();
    assert!(wp_uri.starts_with("data:image/jpeg;base64,"));
    let wp_bytes = BASE64
        .decode(wp_uri.split_once(',').unwrap().1)
        .unwrap();
    let wp_dec = image::load_from_memory(&wp_bytes).unwrap();
    assert_eq!((wp_dec.width(), wp_dec.height()), (600, 400));

    // Verify resized avatar dimensions == 256x256 and retains alpha
    let av_uri = v["Test Theme"]["userAvatar"].as_str().unwrap();
    assert!(
        av_uri.starts_with("data:image/webp;base64,")
            || av_uri.starts_with("data:image/png;base64,")
    );
    let av_bytes = BASE64
        .decode(av_uri.split_once(',').unwrap().1)
        .unwrap();
    let av_dec = image::load_from_memory(&av_bytes).unwrap();
    assert_eq!((av_dec.width(), av_dec.height()), (256, 256));
    assert!(av_dec.color().has_alpha());

    let _ = fs::remove_dir_all(&tmp);
}

#[test]
fn test_quota_parse_hub_discovery_json() {
    use agy_suite::quota::parse_hub_discovery_json;

    let valid = r#"{
        "pid": 12345,
        "httpsPort": 51001,
        "httpPort": 51002,
        "lsVersion": "2.35.2",
        "csrfToken": "abc-123"
    }"#;
    let info = parse_hub_discovery_json(valid, None).expect("valid hub json");
    assert_eq!(info.pid, Some(12345));
    assert_eq!(info.https_port, Some(51001));
    assert_eq!(info.http_port, Some(51002));
    assert_eq!(info.csrf_token, "abc-123");

    // Expected PID mismatch should reject
    assert!(parse_hub_discovery_json(valid, Some(99999)).is_none());
    // Missing csrfToken should reject
    assert!(parse_hub_discovery_json(r#"{"pid": 123, "httpPort": 51002}"#, None).is_none());
}

#[test]
fn test_quota_parse_summary_groups() {
    use agy_suite::quota::parse_quota_response;

    let status = json!({
        "userStatus": {
            "userTier": { "name": "Google AI Pro" }
        }
    });
    let summary = json!({
        "response": {
            "groups": [
                {
                    "id": "gemini-models",
                    "displayName": "Gemini Models",
                    "buckets": [
                        { "bucketId": "gemini-weekly", "window": "weekly", "remainingFraction": 0.76, "resetTime": "2026-12-03T15:00:00Z" },
                        { "bucketId": "gemini-5h", "window": "5h", "remainingFraction": 0.95, "resetTime": "2026-11-27T10:30:00Z" },
                        { "bucketId": "amount-only", "remainingAmount": 100 }
                    ]
                }
            ]
        }
    });

    let snap = parse_quota_response(Some(&status), Some(&summary));
    assert!(snap.ok);
    assert_eq!(snap.tier, "Google AI Pro");
    assert_eq!(snap.groups.len(), 1);
    assert_eq!(snap.groups[0].title, "Gemini Models");
    // 5h should sort before weekly, and amount-only bucket should be skipped
    assert_eq!(snap.groups[0].quotas.len(), 2);
    assert_eq!(snap.groups[0].quotas[0].window, "5h");
    assert_eq!(snap.groups[0].quotas[0].remaining, 95);
    assert_eq!(snap.groups[0].quotas[1].window, "weekly");
    assert_eq!(snap.groups[0].quotas[1].remaining, 76);
}

#[test]
fn test_quota_parse_fallback_client_model_configs() {
    use agy_suite::quota::parse_quota_response;

    let status = json!({
        "userStatus": {
            "planStatus": { "planInfo": { "planName": "Free" } },
            "cascadeModelConfigData": {
                "clientModelConfigs": [
                    {
                        "label": "Gemini 4 Neon",
                        "modelId": "gemini-4-neon",
                        "quotaInfo": { "remainingFraction": 0.80, "resetTime": "Ready" }
                    },
                    {
                        "label": "Claude Sonnet 5.5",
                        "modelId": "claude-sonnet-5-5",
                        "quotaInfo": { "remainingFraction": 1.0, "resetTime": "Ready" }
                    },
                    {
                        "label": "Disabled Model",
                        "modelId": "gemini-old",
                        "disabled": true,
                        "quotaInfo": { "remainingFraction": 0.1 }
                    }
                ]
            }
        }
    });

    let snap = parse_quota_response(Some(&status), None);
    assert!(snap.ok);
    assert_eq!(snap.tier, "Free");
    assert_eq!(snap.groups.len(), 2);
    assert_eq!(snap.groups[0].title, "Gemini Models");
    assert_eq!(snap.groups[0].quotas[0].remaining, 80);
    assert_eq!(snap.groups[1].title, "Claude and GPT models");
    assert_eq!(snap.groups[1].quotas[0].remaining, 100);
}

#[test]
fn test_daemon_pid_verification_ignores_non_suite_processes() {
    use agy_suite::installer::{read_running_pid, stop_daemon};
    use agy_suite::paths::AppPaths;
    use agy_suite::sys::{is_daemon_pid_alive, is_suite_exe_name, process_exe_name};

    assert!(is_suite_exe_name("agy-suite-daemon.exe"));
    assert!(is_suite_exe_name("AGY-SUITE-DAEMON.EXE"));
    assert!(is_suite_exe_name("agy-suite-daemon"));
    assert!(is_suite_exe_name("agy-suite.exe"));
    assert!(is_suite_exe_name("agy-suite"));
    assert!(!is_suite_exe_name("pythonw.exe"));
    assert!(!is_suite_exe_name("Antigravity.exe"));
    assert!(!is_suite_exe_name("agy-suite-other.exe"));
    assert!(!is_suite_exe_name(""));

    let my_pid = std::process::id();
    let exe_name = process_exe_name(my_pid).expect("process_exe_name for self");
    assert!(!exe_name.is_empty());
    assert!(!is_daemon_pid_alive(my_pid));

    let tmp = std::env::temp_dir().join(format!("agy_pid_verify_test_{my_pid}"));
    let _ = fs::remove_dir_all(&tmp);
    fs::create_dir_all(&tmp).unwrap();
    let paths = AppPaths::discover(Some(&tmp));
    fs::write(&paths.pid_file, my_pid.to_string()).unwrap();

    assert_eq!(read_running_pid(&paths), None);
    let stopped = stop_daemon(&paths).expect("stop_daemon should succeed");
    assert_eq!(stopped, None);
    assert!(!paths.pid_file.exists());

    let _ = fs::remove_dir_all(&tmp);
}
