use crate::sys::is_pid_alive;
use crate::Result;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const API_STATUS_PATH: &str = "/exa.language_server_pb.LanguageServerService/GetUserStatus";
const API_QUOTA_SUMMARY_PATH: &str =
    "/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary";
const REQUEST_BODY: &str =
    r#"{"metadata":{"ideName":"antigravity","extensionName":"antigravity","locale":"en"}}"#;
const APP_DATA_DIRS: [&str; 2] = ["antigravity", "antigravity-ide"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HubDiscoveryInfo {
    pub pid: Option<u32>,
    pub https_port: Option<u16>,
    pub http_port: Option<u16>,
    pub ls_version: Option<String>,
    pub csrf_token: String,
}

#[derive(Debug, Clone)]
pub struct HubDiscoveryCandidate {
    pub info: HubDiscoveryInfo,
    pub mtime: SystemTime,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaItem {
    pub window: String,
    pub label: String,
    pub remaining: u8,
    pub reset_time: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroup {
    pub id: String,
    pub title: String,
    pub quotas: Vec<QuotaItem>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QuotaSnapshot {
    pub ok: bool,
    pub updated_at_ms: u64,
    pub tier: String,
    pub groups: Vec<QuotaGroup>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn parse_port(val: Option<&Value>) -> Option<u16> {
    let n = val?.as_u64()?;
    if n > 0 && n <= 65_535 {
        Some(n as u16)
    } else {
        None
    }
}

pub fn parse_hub_discovery_json(raw: &str, expected_pid: Option<u32>) -> Option<HubDiscoveryInfo> {
    let data: Value = serde_json::from_str(raw).ok()?;
    let obj = data.as_object()?;

    let csrf_token = obj
        .get("csrfToken")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();

    let pid = obj
        .get("pid")
        .and_then(Value::as_u64)
        .and_then(|p| if p > 0 && p <= u32::MAX as u64 { Some(p as u32) } else { None });

    if let (Some(exp), Some(actual)) = (expected_pid, pid) {
        if exp > 0 && actual != exp {
            return None;
        }
    }

    let https_port = parse_port(obj.get("httpsPort"));
    let http_port = parse_port(obj.get("httpPort"));
    let ls_version = obj
        .get("lsVersion")
        .and_then(Value::as_str)
        .map(|s| s.to_string());

    Some(HubDiscoveryInfo {
        pid,
        https_port,
        http_port,
        ls_version,
        csrf_token,
    })
}

fn is_hub_filename(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("hub_") else {
        return false;
    };
    let Some(digits) = rest.strip_suffix(".json") else {
        return false;
    };
    !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
}

fn user_home_dir() -> Option<PathBuf> {
    env::var_os("USERPROFILE")
        .filter(|v| !v.is_empty())
        .or_else(|| env::var_os("HOME").filter(|v| !v.is_empty()))
        .map(PathBuf::from)
}

#[derive(Default)]
struct HubPortsCache {
    dir_mtimes: [Option<SystemTime>; 2],
    live_pids: Vec<u32>,
    ports: HashSet<u16>,
    last_refresh: Option<Instant>,
}

static HUB_PORTS_CACHE: OnceLock<Mutex<HubPortsCache>> = OnceLock::new();

pub fn discover_live_hub_ports_cached() -> HashSet<u16> {
    let Some(home) = user_home_dir() else {
        return HashSet::new();
    };
    let gemini_root = home.join(".gemini");
    let cur_mtimes = [
        fs::metadata(gemini_root.join(APP_DATA_DIRS[0]).join("daemon"))
            .and_then(|m| m.modified())
            .ok(),
        fs::metadata(gemini_root.join(APP_DATA_DIRS[1]).join("daemon"))
            .and_then(|m| m.modified())
            .ok(),
    ];

    let cache_lock = HUB_PORTS_CACHE.get_or_init(|| Mutex::new(HubPortsCache::default()));
    {
        let cache = cache_lock.lock().unwrap();
        let fresh = cache
            .last_refresh
            .is_some_and(|t| t.elapsed() < Duration::from_secs(60));
        let pids_ok =
            cache.ports.is_empty() || cache.live_pids.iter().all(|&pid| is_pid_alive(pid));
        if fresh && cache.dir_mtimes == cur_mtimes && pids_ok {
            return cache.ports.clone();
        }
    }

    let entries = discover_hub_entries_in(&gemini_root);
    let mut ports = HashSet::new();
    let mut live_pids = Vec::new();
    for c in entries {
        if let Some(p) = c.info.http_port {
            ports.insert(p);
        }
        if let Some(p) = c.info.https_port {
            ports.insert(p);
        }
        if let Some(pid) = c.info.pid {
            if !live_pids.contains(&pid) {
                live_pids.push(pid);
            }
        }
    }

    let mut cache = cache_lock.lock().unwrap();
    cache.dir_mtimes = cur_mtimes;
    cache.live_pids = live_pids;
    cache.ports = ports.clone();
    cache.last_refresh = Some(Instant::now());
    ports
}

pub fn discover_hub_entries() -> Vec<HubDiscoveryCandidate> {
    let Some(home) = user_home_dir() else {
        return Vec::new();
    };
    discover_hub_entries_in(&home.join(".gemini"))
}

pub fn discover_hub_entries_in(gemini_root: &Path) -> Vec<HubDiscoveryCandidate> {
    let mut entries = Vec::new();
    for app_dir in APP_DATA_DIRS {
        let daemon_dir = gemini_root.join(app_dir).join("daemon");
        let Ok(read_dir) = fs::read_dir(&daemon_dir) else {
            continue;
        };
        for entry in read_dir.flatten() {
            let file_name = entry.file_name();
            let Some(name_str) = file_name.to_str() else {
                continue;
            };
            if !is_hub_filename(name_str) {
                continue;
            }
            let path = entry.path();
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let Some(info) = parse_hub_discovery_json(&raw, None) else {
                continue;
            };
            if info.http_port.is_none() && info.https_port.is_none() {
                continue;
            }
            if let Some(pid) = info.pid {
                if !is_pid_alive(pid) {
                    continue;
                }
            }
            let mtime = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(UNIX_EPOCH);
            entries.push(HubDiscoveryCandidate { info, mtime });
        }
    }
    entries.sort_by(|a, b| b.mtime.cmp(&a.mtime));
    entries
}

fn decode_chunked(mut data: &[u8]) -> Result<Vec<u8>> {
    let mut out = Vec::with_capacity(data.len());
    loop {
        let crlf = data
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or("Invalid chunked encoding: missing chunk size CRLF")?;
        let size_str = std::str::from_utf8(&data[..crlf])?
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        let chunk_len = usize::from_str_radix(size_str, 16)?;
        data = &data[crlf + 2..];
        if chunk_len == 0 {
            break;
        }
        if data.len() < chunk_len + 2 {
            return Err("Invalid chunked encoding: truncated chunk".into());
        }
        out.extend_from_slice(&data[..chunk_len]);
        data = &data[chunk_len + 2..];
    }
    Ok(out)
}

fn http_post_local(port: u16, api_path: &str, token: &str, body: &str, timeout: Duration) -> Result<Value> {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut stream = TcpStream::connect_timeout(&addr, timeout)?;
    stream.set_read_timeout(Some(timeout))?;
    stream.set_write_timeout(Some(timeout))?;
    let _ = stream.set_nodelay(true);

    let req = format!(
        "POST {api_path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-Codeium-Csrf-Token: {token}\r\nConnect-Protocol-Version: 1\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(req.as_bytes())?;

    let mut raw = Vec::with_capacity(4096);
    let mut tmp = [0u8; 4096];
    let header_end = loop {
        let n = stream.read(&mut tmp)?;
        if n == 0 {
            return Err("Local RPC closed before HTTP headers completed".into());
        }
        raw.extend_from_slice(&tmp[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if raw.len() > 64 * 1024 {
            return Err("Local RPC response headers too large".into());
        }
    };

    let headers = String::from_utf8_lossy(&raw[..header_end]).into_owned();
    let status_line = headers.lines().next().unwrap_or("");
    if !status_line.contains(" 200") {
        return Err(format!("Local RPC returned non-200 status: {status_line}").into());
    }

    let content_length: Option<usize> = headers.lines().find_map(|line| {
        let (k, v) = line.split_once(':')?;
        if k.trim().eq_ignore_ascii_case("content-length") {
            v.trim().parse::<usize>().ok()
        } else {
            None
        }
    });
    let is_chunked = headers.lines().any(|line| {
        let lower = line.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    });

    let body_start = header_end + 4;
    let body_bytes = if let Some(expected_len) = content_length {
        let mut out = Vec::with_capacity(expected_len);
        let already = &raw[body_start..];
        let take = already.len().min(expected_len);
        out.extend_from_slice(&already[..take]);
        if out.len() < expected_len {
            let cur = out.len();
            out.resize(expected_len, 0);
            stream.read_exact(&mut out[cur..])?;
        }
        out
    } else if is_chunked {
        let mut chunk_buf = raw[body_start..].to_vec();
        while !chunk_buf.windows(5).any(|w| w == b"0\r\n\r\n") {
            let n = stream.read(&mut tmp)?;
            if n == 0 {
                break;
            }
            chunk_buf.extend_from_slice(&tmp[..n]);
        }
        decode_chunked(&chunk_buf)?
    } else {
        let mut out = raw[body_start..].to_vec();
        let _ = stream.read_to_end(&mut out);
        out
    };

    Ok(serde_json::from_slice(&body_bytes)?)
}

fn https_post_local_curl(port: u16, api_path: &str, token: &str, body: &str) -> Option<Value> {
    let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let url = format!("https://127.0.0.1:{port}{api_path}");
    let token_hdr = format!("X-Codeium-Csrf-Token: {token}");
    let mut cmd = Command::new(curl_bin);
    cmd.args([
        "-sSk",
        "--max-time",
        "4",
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "-H",
        &token_hdr,
        "-H",
        "Connect-Protocol-Version: 1",
        "-d",
        body,
        &url,
    ])
    .stdin(Stdio::null())
    .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let out = cmd.output().ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    serde_json::from_slice::<Value>(&out.stdout).ok()
}

fn post_local_rpc(info: &HubDiscoveryInfo, api_path: &str) -> Option<Value> {
    if let Some(http_port) = info.http_port {
        if let Ok(val) = http_post_local(
            http_port,
            api_path,
            &info.csrf_token,
            REQUEST_BODY,
            Duration::from_millis(2500),
        ) {
            return Some(val);
        }
    }
    if let Some(https_port) = info.https_port {
        return https_post_local_curl(https_port, api_path, &info.csrf_token, REQUEST_BODY);
    }
    None
}

fn slugify_group_id(raw: &str, fallback_idx: usize) -> String {
    let mut slug = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            slug.push(lower);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        format!("ag-group-{}", fallback_idx + 1)
    } else {
        slug
    }
}

fn to_title_case(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut cap_next = true;
    for ch in s.chars() {
        if ch.is_whitespace() {
            out.push(ch);
            cap_next = true;
        } else if cap_next {
            for up in ch.to_uppercase() {
                out.push(up);
            }
            cap_next = false;
        } else {
            out.push(ch);
        }
    }
    out
}

fn derive_title_from_buckets(buckets: &[Value], fallback_idx: usize) -> String {
    let bucket_ids: Vec<&str> = buckets
        .iter()
        .filter_map(|b| {
            b.get("bucketId")
                .or_else(|| b.get("id"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .collect();

    let joined = bucket_ids.join(" ").to_ascii_lowercase();
    if joined.contains("3p-")
        || joined.contains("3p_")
        || joined.contains("claude")
        || joined.contains("gpt")
    {
        return "Claude and GPT models".to_string();
    }
    if joined.contains("argon") {
        return "Gemini Argon".to_string();
    }
    if joined.contains("gemini-") || joined.contains("gemini_") {
        return "Gemini Models".to_string();
    }

    if let Some(first) = bucket_ids.first() {
        let mut cleaned = first.to_string();
        for suffix in ["-wtu-weekly", "-five-hour", "-weekly", "-5h"] {
            if let Some(stripped) = cleaned.strip_suffix(suffix) {
                cleaned = stripped.to_string();
                break;
            }
        }
        let spaced = cleaned.replace(['-', '_'], " ").trim().to_string();
        if !spaced.is_empty() {
            return to_title_case(&spaced);
        }
    }

    format!("Quota Group {}", fallback_idx + 1)
}

fn detect_window_key(bucket: &Value) -> &'static str {
    let raw_win = bucket
        .get("window")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    if raw_win == "5h" {
        return "5h";
    }
    if raw_win == "weekly" {
        return "weekly";
    }
    let combined = format!(
        "{} {} {} {}",
        bucket.get("bucketId").and_then(Value::as_str).unwrap_or(""),
        bucket.get("id").and_then(Value::as_str).unwrap_or(""),
        bucket
            .get("displayName")
            .and_then(Value::as_str)
            .unwrap_or(""),
        bucket.get("name").and_then(Value::as_str).unwrap_or("")
    )
    .to_ascii_lowercase();

    if combined.contains("5h") || combined.contains("five hour") || combined.contains("5 hour") {
        return "5h";
    }
    if combined.contains("weekly") || combined.contains("7d") || combined.contains("week") {
        return "weekly";
    }
    "other"
}

fn normalize_reset_time(val: Option<&Value>) -> String {
    let Some(v) = val else {
        return "Ready".to_string();
    };
    if let Some(s) = v.as_str() {
        let trimmed = s.trim();
        if trimmed.is_empty() || trimmed == "Ready" {
            return "Ready".to_string();
        }
        return trimmed.to_string();
    }
    "Ready".to_string()
}

fn parse_bucket(bucket: &Value) -> Option<QuotaItem> {
    let obj = bucket.as_object()?;
    let fraction_val = obj
        .get("remainingFraction")
        .or_else(|| obj.get("remaining_fraction"));
    if fraction_val.is_none()
        && (obj.contains_key("remainingAmount") || obj.contains_key("remaining_amount"))
    {
        return None;
    }

    let fraction = fraction_val.and_then(Value::as_f64).unwrap_or(0.0);
    let remaining = (fraction * 100.0).round().clamp(0.0, 100.0) as u8;
    let reset_time = normalize_reset_time(obj.get("resetTime").or_else(|| obj.get("reset_time")));
    let window = detect_window_key(bucket);
    let label = match window {
        "5h" => "5h limit".to_string(),
        "weekly" => "Weekly limit".to_string(),
        _ => obj
            .get("displayName")
            .or_else(|| obj.get("name"))
            .or_else(|| obj.get("window"))
            .and_then(Value::as_str)
            .unwrap_or("Quota")
            .to_string(),
    };

    Some(QuotaItem {
        window: window.to_string(),
        label,
        remaining,
        reset_time,
    })
}

pub fn parse_quota_response(
    status_resp: Option<&Value>,
    summary_resp: Option<&Value>,
) -> QuotaSnapshot {
    let user = status_resp.and_then(|s| s.get("userStatus"));
    let tier = user
        .and_then(|u| {
            u.pointer("/userTier/name")
                .or_else(|| u.pointer("/planStatus/planInfo/planName"))
                .or_else(|| u.pointer("/planStatus/planInfo/teamsTier"))
                .and_then(Value::as_str)
        })
        .unwrap_or("")
        .to_string();

    let summary_groups = summary_resp.and_then(|s| {
        s.pointer("/response/groups")
            .or_else(|| s.get("groups"))
            .or_else(|| s.pointer("/userQuotaSummary/groups"))
            .and_then(Value::as_array)
    });

    let mut groups: Vec<QuotaGroup> = Vec::new();
    let window_order = |w: &str| match w {
        "5h" => 0u8,
        "weekly" => 1u8,
        _ => 2u8,
    };

    if let Some(raw_groups) = summary_groups {
        for (idx, g) in raw_groups.iter().enumerate() {
            let Some(raw_buckets) = g.get("buckets").and_then(Value::as_array) else {
                continue;
            };
            if raw_buckets.is_empty() {
                continue;
            }
            let raw_title = g
                .get("displayName")
                .or_else(|| g.get("name"))
                .or_else(|| g.get("description"))
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let title = if raw_title.is_empty() {
                derive_title_from_buckets(raw_buckets, idx)
            } else {
                raw_title.to_string()
            };
            let raw_id = g
                .get("groupId")
                .or_else(|| g.get("id"))
                .and_then(Value::as_str)
                .unwrap_or(&title);
            let id = slugify_group_id(raw_id, groups.len());

            let mut parsed_buckets = Vec::new();
            let mut seen = HashSet::new();
            for b in raw_buckets {
                if let Some(item) = parse_bucket(b) {
                    let dedupe = format!("{}:{}", item.window, item.label);
                    if seen.insert(dedupe) {
                        parsed_buckets.push(item);
                    }
                }
            }
            if parsed_buckets.is_empty() {
                continue;
            }
            parsed_buckets.sort_by_key(|q| window_order(&q.window));
            groups.push(QuotaGroup {
                id,
                title,
                quotas: parsed_buckets,
            });
        }
    }

    // Fallback when summary groups are absent: group clientModelConfigs by shared quota
    if groups.is_empty() {
        if let Some(configs) = user
            .and_then(|u| u.pointer("/cascadeModelConfigData/clientModelConfigs"))
            .and_then(Value::as_array)
        {
            struct GroupAcc<'a> {
                configs: Vec<&'a Value>,
                explicit_title: Option<String>,
            }
            let mut order: Vec<String> = Vec::new();
            let mut acc: std::collections::HashMap<String, GroupAcc<'_>> =
                std::collections::HashMap::new();

            for m in configs {
                if m.get("disabled").and_then(Value::as_bool) == Some(true) {
                    continue;
                }
                let Some(q_info) = m.get("quotaInfo") else {
                    continue;
                };
                if q_info.is_null() {
                    continue;
                }
                let model_id = m
                    .get("modelId")
                    .or_else(|| m.pointer("/modelOrAlias/model"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let explicit_group = m
                    .get("quotaGroupId")
                    .or_else(|| m.get("quotaGroup"))
                    .or_else(|| q_info.get("groupId"))
                    .or_else(|| q_info.get("bucketId"))
                    .and_then(Value::as_str);

                let (key, explicit_title) = if let Some(eg) = explicit_group {
                    let t = m
                        .get("quotaGroupName")
                        .or_else(|| q_info.get("groupName"))
                        .and_then(Value::as_str)
                        .map(|s| s.to_string());
                    (format!("explicit:{eg}"), t)
                } else {
                    let reset_str = normalize_reset_time(q_info.get("resetTime"));
                    if reset_str != "Ready" {
                        let frac = q_info
                            .get("remainingFraction")
                            .and_then(Value::as_f64)
                            .map(|v| format!("{v:.4}"))
                            .unwrap_or_else(|| "none".to_string());
                        (format!("reset:{reset_str}|{frac}"), None)
                    } else {
                        let ident = format!(
                            "{} {}",
                            m.get("label").and_then(Value::as_str).unwrap_or(""),
                            model_id
                        )
                        .to_ascii_lowercase();
                        if ident.contains("gemini") {
                            ("family:gemini".to_string(), Some("Gemini Models".to_string()))
                        } else if ident.contains("claude")
                            || ident.contains("gpt")
                            || ident.contains("openai")
                            || ident.contains("anthropic")
                        {
                            (
                                "family:claude-gpt".to_string(),
                                Some("Claude and GPT models".to_string()),
                            )
                        } else {
                            let fallback_title = m
                                .get("label")
                                .and_then(Value::as_str)
                                .unwrap_or(model_id)
                                .trim();
                            let title = if fallback_title.is_empty() {
                                "Other Models".to_string()
                            } else {
                                fallback_title.to_string()
                            };
                            (format!("model:{}", title.to_ascii_lowercase()), Some(title))
                        }
                    }
                };

                if let Some(existing) = acc.get_mut(&key) {
                    existing.configs.push(m);
                    if existing.explicit_title.is_none() && explicit_title.is_some() {
                        existing.explicit_title = explicit_title;
                    }
                } else {
                    order.push(key.clone());
                    acc.insert(
                        key,
                        GroupAcc {
                            configs: vec![m],
                            explicit_title,
                        },
                    );
                }
            }

            for key in order {
                let Some(entry) = acc.remove(&key) else {
                    continue;
                };
                let title = if let Some(t) = entry.explicit_title {
                    t
                } else {
                    let idents: Vec<String> = entry
                        .configs
                        .iter()
                        .map(|c| {
                            format!(
                                "{} {}",
                                c.get("label").and_then(Value::as_str).unwrap_or(""),
                                c.get("modelId")
                                    .or_else(|| c.pointer("/modelOrAlias/model"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("")
                            )
                            .to_ascii_lowercase()
                        })
                        .collect();
                    if idents.iter().all(|s| s.contains("gemini")) {
                        "Gemini Models".to_string()
                    } else if idents.iter().all(|s| {
                        s.contains("claude")
                            || s.contains("gpt")
                            || s.contains("openai")
                            || s.contains("anthropic")
                    }) {
                        "Claude and GPT models".to_string()
                    } else {
                        let mut labels = Vec::new();
                        for c in &entry.configs {
                            let lbl = c
                                .get("label")
                                .or_else(|| c.get("modelId"))
                                .or_else(|| c.pointer("/modelOrAlias/model"))
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim();
                            if !lbl.is_empty() && !labels.contains(&lbl) {
                                labels.push(lbl);
                            }
                            if labels.len() == 2 {
                                break;
                            }
                        }
                        if labels.is_empty() {
                            format!("Quota Group {}", groups.len() + 1)
                        } else {
                            labels.join(" & ")
                        }
                    }
                };

                let id = slugify_group_id(&title, groups.len());
                let q_info = &entry.configs[0]["quotaInfo"];
                let frac = q_info
                    .get("remainingFraction")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let remaining = (frac * 100.0).round().clamp(0.0, 100.0) as u8;
                let reset_time = normalize_reset_time(q_info.get("resetTime"));

                groups.push(QuotaGroup {
                    id,
                    title,
                    quotas: vec![QuotaItem {
                        window: "5h".to_string(),
                        label: "5h limit".to_string(),
                        remaining,
                        reset_time,
                    }],
                });
            }
        }
    }

    QuotaSnapshot {
        ok: !groups.is_empty() || status_resp.is_some() || summary_resp.is_some(),
        updated_at_ms: now_ms(),
        tier,
        groups,
        error: None,
    }
}

pub fn fetch_quota_snapshot() -> QuotaSnapshot {
    let candidates = discover_hub_entries();
    if candidates.is_empty() {
        return QuotaSnapshot {
            ok: false,
            updated_at_ms: now_ms(),
            tier: String::new(),
            groups: Vec::new(),
            error: Some("noHub".to_string()),
        };
    }

    for candidate in &candidates {
        let summary_resp = post_local_rpc(&candidate.info, API_QUOTA_SUMMARY_PATH);
        let status_resp = post_local_rpc(&candidate.info, API_STATUS_PATH);
        if summary_resp.is_some() || status_resp.is_some() {
            return parse_quota_response(status_resp.as_ref(), summary_resp.as_ref());
        }
    }

    QuotaSnapshot {
        ok: false,
        updated_at_ms: now_ms(),
        tier: String::new(),
        groups: Vec::new(),
        error: Some("noServerResponse".to_string()),
    }
}

pub fn fetch_quota_snapshot_json() -> String {
    serde_json::to_string(&fetch_quota_snapshot())
        .unwrap_or_else(|_| r#"{"ok":false,"updatedAtMs":0,"tier":"","groups":[],"error":"serialize"}"#.to_string())
}
