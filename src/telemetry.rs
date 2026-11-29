use crate::paths::{resolve_usage_data_dirs, user_home_dir};
use crate::protobuf::ProtoFields;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const DAY_MS: i64 = 86_400_000;

fn known_model_name(model_enum: i64) -> Option<&'static str> {
    match model_enum {
        342 => Some("GPT-OSS 120B (Medium)"),
        1016 => Some("Gemini 3.1 Pro (High)"),
        1026 => Some("Claude Opus 4.6 (Thinking)"),
        1035 => Some("Claude Sonnet 4.6 (Thinking)"),
        1071 => Some("Gemini 3.6 Flash (High)"),
        1132 => Some("Gemini 3.5 Flash (High)"),
        1298 => Some("Gemini 3.7 Flash"),
        1318 => Some("Gemini 3.8 Flash"),
        1319 => Some("Gemini 3.8 Flash (Medium)"),
        1320 => Some("Gemini 3.8 Flash"),
        1401 => Some("Claude Opus 5.5 (Medium)"),
        1402 => Some("Claude Opus 5.5 (High)"),
        1417 => Some("Gemini 4 Argon (High)"),
        1418 => Some("Gemini 4 Argon (Medium)"),
        1419 => Some("Gemini 4 Argon (Low)"),
        1427 => Some("Gemini 4 Carbon (High)"),
        1437 => Some("Gemini 4 Carbon (Medium)"),
        1525 => Some("Gemini 4 Hydrogen (High)"),
        1526 => Some("Gemini 4 Hydrogen (Medium)"),
        1528 => Some("Gemini 4 Hydrogen (XHigh)"),
        1530 => Some("Gemini 4 Hydrogen (High)"),
        1532 => Some("Gemini 4 Neon (High)"),
        1533 => Some("Gemini 4 Neon (Medium)"),
        1535 => Some("Gemini 4 Neon (XHigh)"),
        1537 => Some("Orchestrator (Neon)"),
        1668 => Some("Orchestrator (Argon)"),
        1669 => Some("Gemini 4 Hydrogen (Orchestrator)"),
        _ => None,
    }
}

pub fn short_model_name(name: &str) -> String {
    // Strip parenthesized qualifiers like `(Medium)` or `(Thinking)`.
    let mut clean = String::with_capacity(name.len());
    let mut depth = 0u32;
    for ch in name.chars() {
        if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            depth = depth.saturating_sub(1);
        } else if depth == 0 {
            clean.push(ch);
        }
    }
    let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.is_empty() {
        return "Unknown".to_string();
    }
    let lower = clean.to_ascii_lowercase();
    let parts: Vec<&str> = lower.split([' ', '-']).filter(|s| !s.is_empty()).collect();
    if parts.len() >= 3 && parts[0] == "gemini" && parts[1] == "4" {
        let mut chars = parts[2].chars();
        if let Some(first) = chars.next() {
            return format!("{}{}", first.to_ascii_uppercase(), chars.as_str());
        }
    }
    if parts.len() >= 3 && parts[0] == "gemini" && (parts[2] == "pro" || parts[2] == "flash") {
        let mut chars = parts[2].chars();
        if let Some(first) = chars.next() {
            return format!(
                "{} {}{}",
                parts[1],
                first.to_ascii_uppercase(),
                chars.as_str()
            );
        }
    }
    clean
}

fn model_key(label: &str) -> String {
    let mut no_parens = String::with_capacity(label.len());
    let mut depth = 0u32;
    for ch in label.chars() {
        if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            depth = depth.saturating_sub(1);
        } else if depth == 0 {
            no_parens.push(ch);
        }
    }
    let dashed = no_parens
        .trim()
        .to_ascii_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("-");
    // Normalize `claude-opus-4.6` -> `claude-opus-4-6`.
    if dashed.starts_with("claude-") {
        dashed.replace('.', "-")
    } else {
        dashed
    }
}

fn pricing_key(model: &str, role: &str) -> String {
    let lower = model.trim().to_ascii_lowercase();
    if lower.contains("orchestrator") {
        if role == "execution" && lower.starts_with("orchestrator") {
            return "gemini-4-hydrogen".to_string();
        }
        if lower.contains("claude") {
            return model_key(model);
        }
        if lower.contains("hydrogen") {
            return "gemini-4-hydrogen".to_string();
        }
        if lower.contains("neon") {
            return "gemini-4-neon".to_string();
        }
        if lower.contains("argon") {
            return "gemini-4-argon".to_string();
        }
        if lower.contains("carbon") {
            return "gemini-4-carbon".to_string();
        }
        if role == "execution" {
            return "gemini-4-hydrogen".to_string();
        }
        return "gemini-4-carbon".to_string();
    }
    model_key(model)
}

#[derive(Clone, Copy)]
struct ModelRate {
    prefix: &'static str,
    input: f64,
    cache: f64,
    output: f64,
}

const PRICING_RATES: &[ModelRate] = &[
    ModelRate {
        prefix: "gemini-4-carbon",
        input: 2.0,
        cache: 0.1,
        output: 10.0,
    },
    ModelRate {
        prefix: "gemini-4-argon",
        input: 2.0,
        cache: 0.1,
        output: 10.0,
    },
    ModelRate {
        prefix: "gemini-4-neon",
        input: 3.0,
        cache: 0.15,
        output: 15.0,
    },
    ModelRate {
        prefix: "gemini-4-hydrogen",
        input: 1.5,
        cache: 0.075,
        output: 7.5,
    },
    ModelRate {
        prefix: "gemini-3.1-pro",
        input: 2.0,
        cache: 0.2,
        output: 12.0,
    },
    ModelRate {
        prefix: "gemini-3",
        input: 0.5,
        cache: 0.05,
        output: 3.0,
    },
    ModelRate {
        prefix: "claude-opus-5-5",
        input: 4.0,
        cache: 0.2,
        output: 20.0,
    },
    ModelRate {
        prefix: "claude-sonnet-5-5",
        input: 2.0,
        cache: 0.1,
        output: 10.0,
    },
    ModelRate {
        prefix: "claude-opus-4-6",
        input: 5.0,
        cache: 0.5,
        output: 25.0,
    },
    ModelRate {
        prefix: "claude-sonnet-4-6",
        input: 3.0,
        cache: 0.3,
        output: 15.0,
    },
    ModelRate {
        prefix: "claude-haiku-4-5",
        input: 1.0,
        cache: 0.1,
        output: 5.0,
    },
];

pub fn estimate_cost(
    model: &str,
    role: &str,
    input_tokens: u64,
    cache_read_tokens: u64,
    output_tokens: u64,
) -> Option<f64> {
    let key = pricing_key(model, role);
    let rate = PRICING_RATES
        .iter()
        .find(|r| key == r.prefix || key.starts_with(&format!("{}-", r.prefix)))?;
    let usd = (input_tokens as f64 * rate.input
        + cache_read_tokens as f64 * rate.cache
        + output_tokens as f64 * rate.output)
        / 1_000_000.0;
    Some(usd)
}

pub fn is_buffered_tail_flush(
    output_tokens: u64,
    streaming_ms: Option<f64>,
    duration_ms: Option<f64>,
) -> bool {
    let Some(dur) = duration_ms.filter(|d| *d > 0.0) else {
        return false;
    };
    let Some(stream) = streaming_ms else {
        return false;
    };
    stream < 1500.0 && (stream / dur) < 0.06 && output_tokens >= 500
}

pub struct RequestSpeed {
    pub duration_ms: Option<f64>,
    pub tps_duration_ms: Option<f64>,
    pub tps: Option<f64>,
    pub whole_tps: Option<f64>,
    pub is_streamed: bool,
}

pub fn resolve_request_speed(
    output_tokens: u64,
    ttft_ms: Option<f64>,
    streaming_ms: Option<f64>,
    duration_ms: Option<f64>,
) -> RequestSpeed {
    let resolved_duration = duration_ms.or_else(|| match (ttft_ms, streaming_ms) {
        (Some(t), Some(s)) => Some(t + s),
        _ => None,
    });
    let buffered_tail = is_buffered_tail_flush(output_tokens, streaming_ms, resolved_duration);
    let is_streamed =
        streaming_ms.is_some_and(|s| s >= 500.0) && output_tokens >= 20 && !buffered_tail;
    let tps_duration_ms = if is_streamed {
        streaming_ms
    } else {
        resolved_duration
    };
    let round1 = |v: f64| (v * 10.0).round() / 10.0;
    let tps = tps_duration_ms
        .filter(|d| *d > 0.0)
        .map(|d| round1(output_tokens as f64 * 1000.0 / d));
    let whole_tps = resolved_duration
        .filter(|d| *d > 0.0)
        .map(|d| round1(output_tokens as f64 * 1000.0 / d));
    RequestSpeed {
        duration_ms: resolved_duration,
        tps_duration_ms,
        tps,
        whole_tps,
        is_streamed,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextCategory {
    pub key: String,
    pub label: String,
    pub tokens: u64,
    pub percent: Option<f64>,
    pub tone: &'static str,
}

#[derive(Debug, Clone)]
pub struct DecodedContext {
    pub used_tokens: u64,
    pub max_tokens: u64,
    pub categories: Vec<ContextCategory>,
}

#[derive(Debug, Clone)]
pub struct DecodedGeneration {
    pub index: i64,
    pub execution_id: String,
    pub error: String,
    pub step_indices: Vec<i64>,
    pub model_name: String,
    pub model_enum: Option<i64>,
    pub execution_model_enum: Option<i64>,
    pub role: String,
    pub provider_input_tokens: Option<u64>,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub response_tokens: u64,
    pub request_id: String,
    pub retries: u64,
    pub retry_errors: Vec<String>,
    pub ttft_ms: Option<f64>,
    pub streaming_ms: Option<f64>,
    pub context: Option<DecodedContext>,
}

#[derive(Debug, Clone, Default)]
pub struct StepTiming {
    pub created_ms: Option<f64>,
    pub viewable_ms: Option<f64>,
    pub finished_ms: Option<f64>,
    pub completed_ms: Option<f64>,
    pub started_ms: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct CheckpointRequest {
    pub step_index: i64,
    pub model_name: String,
    pub request_id: String,
    pub timestamp_ms: Option<f64>,
    pub duration_ms: Option<f64>,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub is_compaction: bool,
}

#[derive(Debug, Clone)]
pub struct ConversationDb {
    pub generations: Vec<DecodedGeneration>,
    pub times: HashMap<i64, StepTiming>,
    pub checkpoint_steps: Vec<i64>,
    pub latest_checkpoint: Option<(i64, u64)>,
    pub checkpoint_requests: Vec<CheckpointRequest>,
}

fn estimate_text_tokens(text: &str) -> u64 {
    if text.is_empty() {
        return 0;
    }
    let mut cjk = 0usize;
    let mut total_chars = 0usize;
    for ch in text.chars() {
        total_chars += 1;
        let c = ch as u32;
        if (0x4E00..=0x9FFF).contains(&c)
            || (0x3400..=0x4DBF).contains(&c)
            || (0x3000..=0x303F).contains(&c)
            || (0xFF00..=0xFFEF).contains(&c)
        {
            cjk += 1;
        }
    }
    let other = total_chars.saturating_sub(cjk);
    ((cjk as f64) * 1.15 + (other as f64) / 3.8).ceil() as u64
}

fn classify_checkpoint(
    step_payload: Option<&[u8]>,
    status: Option<i64>,
    has_status: bool,
    has_payload: bool,
) -> (bool, u64) {
    if !has_payload {
        return (!has_status || status == Some(3) || status == Some(5), 0);
    }
    if let Some(bytes) = step_payload.filter(|b| !b.is_empty()) {
        if let Ok(payload) = ProtoFields::parse(bytes) {
            let cp = payload.nested(30);
            if !cp.is_empty() {
                let summary = cp.first_string(5);
                if !summary.is_empty() {
                    let mut tokens = estimate_text_tokens(&summary);
                    for req in cp.get_all(30) {
                        if let crate::protobuf::ProtoValue::Bytes(rb) = req {
                            if let Ok(rf) = ProtoFields::parse(rb) {
                                tokens += estimate_text_tokens(&rf.first_string(1));
                            }
                        }
                    }
                    let artifact_count = cp.get_all(14).len().min(200) as u64;
                    tokens += artifact_count * 35;
                    return (true, if tokens > 0 { tokens.max(500) } else { 0 });
                }
                return (false, 0);
            }
            if has_status && status == Some(5) {
                return (true, 0);
            }
            return (false, 0);
        }
        return (false, 0);
    }
    if has_status && status == Some(5) {
        return (true, 0);
    }
    (false, 0)
}

pub fn decode_generation(index: i64, bytes: &[u8]) -> Option<DecodedGeneration> {
    let gen = ProtoFields::parse(bytes).ok()?;
    let chat = gen.nested(1);
    let planner_cfg = gen.nested(3);
    let plan_execute = planner_cfg.nested(60);
    let usage = chat.nested(4);
    let start = chat.nested(9);
    let ctx = start.nested(10);
    let breakdown = ctx.nested(3);

    let model_enum = chat.first_i64(3).filter(|&v| v != 0);
    let execution_model_enum = plan_execute.first_i64(1).filter(|&v| v != 0);
    let mut model_name = chat.first_string(21);
    if model_name.is_empty() {
        model_name = chat.first_string(19);
    }
    if model_name.is_empty() {
        if let Some(me) = model_enum {
            if let Some(known) = known_model_name(me) {
                model_name = known.to_string();
            }
        }
    }

    let role = if let Some(exec_enum) = execution_model_enum {
        if model_enum == Some(exec_enum) {
            "execution".to_string()
        } else {
            "planner".to_string()
        }
    } else {
        String::new()
    };

    let input_tokens = usage.first_u64(2).unwrap_or(0);
    let cache_read_tokens = usage.first_u64(5).unwrap_or(0);
    let provider_input_tokens = if usage.has(2) || usage.has(5) {
        Some(input_tokens + cache_read_tokens)
    } else {
        None
    };

    let mut request_id = String::new();
    for val in chat.get_all(20) {
        if let crate::protobuf::ProtoValue::Bytes(eb) = val {
            if let Ok(entry) = ProtoFields::parse(eb) {
                if entry.first_string(1) == "request_id" {
                    request_id = entry.first_string(2);
                    break;
                }
            }
        }
    }

    let mut retry_errors = Vec::new();
    for val in chat.get_all(17) {
        if let crate::protobuf::ProtoValue::Bytes(eb) = val {
            if let Ok(entry) = ProtoFields::parse(eb) {
                let msg = entry.first_string(3);
                if !msg.is_empty() {
                    retry_errors.push(msg);
                }
            }
        }
    }

    let max_tokens = ctx.first_u64(4).unwrap_or(0);
    let context = if max_tokens > 0 {
        let used_tokens = ctx.first_u64(1).unwrap_or(0);
        let mut categories = Vec::new();
        for (idx, val) in breakdown.get_all(1).iter().enumerate() {
            if let crate::protobuf::ProtoValue::Bytes(gb) = val {
                if let Ok(group) = ProtoFields::parse(gb) {
                    let label = group.first_string(1);
                    let tokens = group.first_u64(4).unwrap_or(0);
                    let mut skills_tokens = 0u64;
                    if label == "System Prompt" {
                        for child_val in group.get_all(5) {
                            if let crate::protobuf::ProtoValue::Bytes(cb) = child_val {
                                if let Ok(child) = ProtoFields::parse(cb) {
                                    if child.first_string(1) == "skills" {
                                        skills_tokens = child.first_u64(3).unwrap_or(0);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    if skills_tokens > 0 {
                        let rem = tokens.saturating_sub(skills_tokens);
                        if rem > 0 {
                            categories.push(ContextCategory {
                                key: format!("group-{idx}"),
                                label,
                                tokens: rem,
                                percent: None,
                                tone: "active",
                            });
                        }
                        categories.push(ContextCategory {
                            key: "skills".to_string(),
                            label: "Skills".to_string(),
                            tokens: skills_tokens,
                            percent: None,
                            tone: "active",
                        });
                    } else if tokens > 0 {
                        categories.push(ContextCategory {
                            key: format!("group-{idx}"),
                            label,
                            tokens,
                            percent: None,
                            tone: "active",
                        });
                    }
                }
            }
        }
        Some(DecodedContext {
            used_tokens,
            max_tokens,
            categories,
        })
    } else {
        None
    };

    Some(DecodedGeneration {
        index,
        execution_id: gen.first_string(4),
        error: gen.first_string(5),
        step_indices: gen.packed_varints_i64(2),
        model_name,
        model_enum,
        execution_model_enum,
        role,
        provider_input_tokens,
        input_tokens,
        cache_read_tokens,
        output_tokens: usage.first_u64(3).unwrap_or(0),
        thinking_tokens: usage.first_u64(9).unwrap_or(0),
        response_tokens: usage.first_u64(10).unwrap_or(0),
        request_id,
        retries: chat.first_u64(14).unwrap_or(0),
        retry_errors,
        ttft_ms: chat.timestamp_ms(11),
        streaming_ms: chat.timestamp_ms(12),
        context,
    })
}

pub fn read_conversation_db(db_path: &Path) -> Option<ConversationDb> {
    if !db_path.is_file() {
        return None;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(db_path, flags).ok()?;
    let _ = conn.execute_batch("PRAGMA query_only=ON; PRAGMA busy_timeout=500;");

    let mut generations = Vec::new();
    let mut enum_to_name: HashMap<i64, String> = HashMap::new();
    let mut covered_steps: HashSet<i64> = HashSet::new();
    let mut covered_request_ids: HashSet<String> = HashSet::new();

    if let Ok(mut stmt) = conn.prepare("SELECT idx, data FROM gen_metadata ORDER BY idx") {
        if let Ok(rows) = stmt.query_map([], |row| {
            let idx: i64 = row.get(0)?;
            let data: Vec<u8> = row.get(1)?;
            Ok((idx, data))
        }) {
            for row in rows.flatten() {
                if let Some(g) = decode_generation(row.0, &row.1) {
                    if let Some(me) = g.model_enum {
                        if !g.model_name.is_empty() {
                            enum_to_name.insert(me, g.model_name.clone());
                        }
                    }
                    for &si in &g.step_indices {
                        covered_steps.insert(si);
                    }
                    if !g.request_id.is_empty() {
                        covered_request_ids.insert(g.request_id.clone());
                    }
                    generations.push(g);
                }
            }
        }
    }

    // Build fallback list of resolved model names by step for checkpoint rows lacking model_name.
    let gen_models_by_step: Vec<(i64, i64, String)> = generations
        .iter()
        .filter_map(|g| {
            let resolved = if !g.model_name.is_empty() {
                g.model_name.clone()
            } else if let Some(me) = g.model_enum {
                enum_to_name
                    .get(&me)
                    .cloned()
                    .or_else(|| known_model_name(me).map(str::to_string))?
            } else {
                return None;
            };
            let max_step = g.step_indices.iter().copied().max().unwrap_or(-1);
            Some((max_step, g.index, resolved))
        })
        .collect();

    let resolve_preceding_model = |step_idx: i64| -> String {
        let mut best: Option<&(i64, i64, String)> = None;
        for item in &gen_models_by_step {
            if item.0 >= 0 && item.0 < step_idx {
                if best
                    .map(|b| item.0 > b.0 || (item.0 == b.0 && item.1 > b.1))
                    .unwrap_or(true)
                {
                    best = Some(item);
                }
            }
        }
        best.or_else(|| gen_models_by_step.first())
            .map(|b| b.2.clone())
            .unwrap_or_default()
    };

    let mut cols: HashSet<String> = HashSet::new();
    if let Ok(mut stmt) = conn.prepare("PRAGMA table_info(steps)") {
        if let Ok(rows) = stmt.query_map([], |row| row.get::<_, String>(1)) {
            for col in rows.flatten() {
                cols.insert(col);
            }
        }
    }
    let has_step_type = cols.contains("step_type");
    let has_status = cols.contains("status");
    let has_payload = cols.contains("step_payload");

    let mut times: HashMap<i64, StepTiming> = HashMap::new();
    struct CheckpointRow {
        idx: i64,
        status: Option<i64>,
        metadata_bytes: Vec<u8>,
        timing: StepTiming,
    }
    let mut checkpoint_rows: Vec<CheckpointRow> = Vec::new();

    let step_sql = if has_step_type {
        if has_status {
            "SELECT idx, step_type, status, metadata FROM steps ORDER BY idx"
        } else {
            "SELECT idx, step_type, NULL as status, metadata FROM steps ORDER BY idx"
        }
    } else {
        "SELECT idx, NULL as step_type, NULL as status, metadata FROM steps ORDER BY idx"
    };

    if let Ok(mut stmt) = conn.prepare(step_sql) {
        if let Ok(rows) = stmt.query_map([], |row| {
            let idx: i64 = row.get(0)?;
            let step_type: Option<i64> = row.get(1)?;
            let status: Option<i64> = row.get(2)?;
            let metadata: Option<Vec<u8>> = row.get(3)?;
            Ok((idx, step_type, status, metadata.unwrap_or_default()))
        }) {
            for (idx, step_type, status, meta_bytes) in rows.flatten() {
                let timing = if let Ok(f) = ProtoFields::parse(&meta_bytes) {
                    StepTiming {
                        created_ms: f.timestamp_ms(1),
                        viewable_ms: f.timestamp_ms(6),
                        finished_ms: f.timestamp_ms(7),
                        completed_ms: f.timestamp_ms(8),
                        started_ms: f.timestamp_ms(32),
                    }
                } else {
                    StepTiming::default()
                };
                times.insert(idx, timing.clone());
                if step_type == Some(23) {
                    checkpoint_rows.push(CheckpointRow {
                        idx,
                        status,
                        metadata_bytes: meta_bytes,
                        timing,
                    });
                }
            }
        }
    }

    let mut checkpoint_steps = Vec::new();
    let mut latest_checkpoint: Option<(i64, u64)> = None;
    let mut checkpoint_requests = Vec::new();

    let mut payload_stmt = if has_payload && !checkpoint_rows.is_empty() {
        conn.prepare("SELECT step_payload FROM steps WHERE idx = ?1")
            .ok()
    } else {
        None
    };

    for row in checkpoint_rows {
        let step_payload: Option<Vec<u8>> = payload_stmt
            .as_mut()
            .and_then(|s| s.query_row([row.idx], |r| r.get(0)).ok());
        let (is_compaction, summary_tokens) = classify_checkpoint(
            step_payload.as_deref(),
            row.status,
            has_status,
            has_payload,
        );
        if is_compaction {
            checkpoint_steps.push(row.idx);
            if !has_status || row.status == Some(3) {
                latest_checkpoint = Some((row.idx, summary_tokens));
            }
        }
        if !covered_steps.contains(&row.idx) {
            if let Ok(f) = ProtoFields::parse(&row.metadata_bytes) {
                let usage9 = f.nested(9);
                let has_u9 = !usage9.is_empty()
                    && (usage9.first_u64(2).unwrap_or(0) > 0
                        || usage9.first_u64(3).unwrap_or(0) > 0
                        || usage9.first_u64(5).unwrap_or(0) > 0);
                let usage = if has_u9 {
                    usage9
                } else {
                    f.nested(28).nested(2)
                };
                if !usage.is_empty() {
                    let model_enum = usage.first_i64(1).filter(|&v| v != 0);
                    let input_tokens = usage.first_u64(2).unwrap_or(0);
                    let output_tokens = usage.first_u64(3).unwrap_or(0);
                    let cache_read_tokens = usage.first_u64(5).unwrap_or(0);
                    let thinking_tokens = usage.first_u64(9).unwrap_or(0);
                    let mut req_id = usage.first_string(7);
                    if req_id.is_empty() {
                        req_id = usage.first_string(11);
                    }
                    if req_id.is_empty() {
                        req_id = f.first_string(35);
                    }
                    if (input_tokens > 0 || output_tokens > 0 || cache_read_tokens > 0)
                        && (req_id.is_empty() || !covered_request_ids.contains(&req_id))
                    {
                        let end_ms = row.timing.completed_ms.or(row.timing.finished_ms);
                        let start_ms = row.timing.created_ms.or(row.timing.started_ms);
                        let duration_ms = match (start_ms, end_ms) {
                            (Some(s), Some(e)) if e >= s => Some(e - s),
                            _ => None,
                        };
                        let mut model_name = model_enum
                            .and_then(|me| {
                                enum_to_name
                                    .get(&me)
                                    .cloned()
                                    .or_else(|| known_model_name(me).map(str::to_string))
                            })
                            .unwrap_or_default();
                        if model_name.is_empty() {
                            model_name = resolve_preceding_model(row.idx);
                        }
                        if model_name.is_empty() {
                            if let Some(me) = model_enum {
                                model_name = format!("model-{me}");
                            }
                        }
                        checkpoint_requests.push(CheckpointRequest {
                            step_index: row.idx,
                            model_name,
                            request_id: req_id,
                            timestamp_ms: start_ms.or(end_ms),
                            duration_ms,
                            input_tokens,
                            cache_read_tokens,
                            output_tokens,
                            thinking_tokens,
                            is_compaction,
                        });
                    }
                }
            }
        }
    }

    Some(ConversationDb {
        generations,
        times,
        checkpoint_steps,
        latest_checkpoint,
        checkpoint_requests,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheAnomaly {
    pub kind: &'static str, // "cleared" | "dropped" | "missed"
    pub gap_ms: i64,
    pub prev_hit: f64,
    pub cur_hit: f64,
    pub prev_cache: u64,
    pub cur_cache: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestEvent {
    pub id: String,
    pub conversation_id: String,
    pub source: &'static str, // "desktop" | "cli"
    pub step_index: Option<i64>,
    pub timestamp_ms: Option<i64>,
    pub model: String,
    pub short_model: String,
    pub role: String,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub cache_hit_percent: Option<f64>,
    pub ttft_ms: Option<f64>,
    pub streaming_ms: Option<f64>,
    pub duration_ms: Option<f64>,
    pub tps_duration_ms: Option<f64>,
    pub tps: Option<f64>,
    pub whole_tps: Option<f64>,
    pub is_streamed: bool,
    pub cost_usd: Option<f64>,
    pub status: &'static str, // "success" | "error" | "recorded"
    pub error: String,
    pub retries: u64,
    pub retry_errors: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_anomaly: Option<CacheAnomaly>,
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

pub fn build_request_events(
    db: &ConversationDb,
    conversation_id: &str,
    source: &'static str,
) -> Vec<RequestEvent> {
    let known_exec_enum = db
        .generations
        .iter()
        .find_map(|g| g.execution_model_enum);

    let mut events = Vec::with_capacity(db.generations.len() + db.checkpoint_requests.len());

    for g in &db.generations {
        if g.model_name.is_empty() && g.error.is_empty() && g.output_tokens == 0 {
            continue;
        }
        let timestamp_ms = g
            .step_indices
            .iter()
            .filter_map(|si| db.times.get(si).and_then(|t| t.created_ms))
            .map(|ms| ms.round() as i64)
            .min();

        let role = if !g.role.is_empty() {
            g.role.clone()
        } else if let (Some(exec), Some(me)) = (known_exec_enum, g.model_enum) {
            if me == exec {
                "execution".to_string()
            } else {
                "planner".to_string()
            }
        } else {
            String::new()
        };

        let speed = resolve_request_speed(g.output_tokens, g.ttft_ms, g.streaming_ms, None);
        let step_index = g.step_indices.iter().copied().min();
        let total_in = g.input_tokens + g.cache_read_tokens;
        let cache_hit_percent = if total_in > 0 {
            Some(round1(g.cache_read_tokens as f64 / total_in as f64 * 100.0))
        } else {
            None
        };
        let cost_usd = estimate_cost(
            &g.model_name,
            &role,
            g.input_tokens,
            g.cache_read_tokens,
            g.output_tokens,
        );
        let status = if !g.error.is_empty() {
            "error"
        } else if g.output_tokens > 0 {
            "success"
        } else {
            "recorded"
        };
        let id = if !g.request_id.is_empty() {
            g.request_id.clone()
        } else {
            format!(
                "{}:{}:{}:{}",
                g.execution_id,
                g.index,
                timestamp_ms.unwrap_or(0),
                g.model_name
            )
        };
        events.push(RequestEvent {
            id,
            conversation_id: conversation_id.to_string(),
            source,
            step_index,
            timestamp_ms,
            short_model: short_model_name(&g.model_name),
            model: g.model_name.clone(),
            role,
            input_tokens: g.input_tokens,
            cache_read_tokens: g.cache_read_tokens,
            output_tokens: g.output_tokens,
            thinking_tokens: g.thinking_tokens,
            cache_hit_percent,
            ttft_ms: g.ttft_ms,
            streaming_ms: g.streaming_ms,
            duration_ms: speed.duration_ms,
            tps_duration_ms: speed.tps_duration_ms,
            tps: speed.tps,
            whole_tps: speed.whole_tps,
            is_streamed: speed.is_streamed,
            cost_usd,
            status,
            error: g.error.clone(),
            retries: g.retries,
            retry_errors: g.retry_errors.clone(),
            cache_anomaly: None,
        });
    }

    for cp in &db.checkpoint_requests {
        let role = if cp.is_compaction {
            "compaction".to_string()
        } else {
            "checkpoint".to_string()
        };
        let speed = resolve_request_speed(cp.output_tokens, None, None, cp.duration_ms);
        let total_in = cp.input_tokens + cp.cache_read_tokens;
        let cache_hit_percent = if total_in > 0 {
            Some(round1(
                cp.cache_read_tokens as f64 / total_in as f64 * 100.0,
            ))
        } else {
            None
        };
        let cost_usd = estimate_cost(
            &cp.model_name,
            &role,
            cp.input_tokens,
            cp.cache_read_tokens,
            cp.output_tokens,
        );
        let id = if !cp.request_id.is_empty() {
            cp.request_id.clone()
        } else {
            format!(
                "checkpoint:{}:{}:{}",
                conversation_id,
                cp.step_index,
                cp.timestamp_ms.unwrap_or(0.0) as i64
            )
        };
        events.push(RequestEvent {
            id,
            conversation_id: conversation_id.to_string(),
            source,
            step_index: Some(cp.step_index),
            timestamp_ms: cp.timestamp_ms.map(|v| v.round() as i64),
            short_model: short_model_name(&cp.model_name),
            model: cp.model_name.clone(),
            role,
            input_tokens: cp.input_tokens,
            cache_read_tokens: cp.cache_read_tokens,
            output_tokens: cp.output_tokens,
            thinking_tokens: cp.thinking_tokens,
            cache_hit_percent,
            ttft_ms: None,
            streaming_ms: None,
            duration_ms: speed.duration_ms,
            tps_duration_ms: speed.tps_duration_ms,
            tps: speed.tps,
            whole_tps: speed.whole_tps,
            is_streamed: false,
            cost_usd,
            status: if cp.output_tokens > 0 {
                "success"
            } else {
                "recorded"
            },
            error: String::new(),
            retries: 0,
            retry_errors: Vec::new(),
            cache_anomaly: None,
        });
    }

    events.sort_by(|a, b| {
        a.timestamp_ms
            .unwrap_or(0)
            .cmp(&b.timestamp_ms.unwrap_or(0))
            .then_with(|| a.step_index.unwrap_or(0).cmp(&b.step_index.unwrap_or(0)))
    });
    events
}

pub fn annotate_cache_anomalies(events: &mut [RequestEvent]) {
    const MAX_GAP_MS: i64 = 180_000;
    const MIN_PREV_CACHE: u64 = 4_000;
    const MIN_PREV_HIT: f64 = 50.0;
    const MIN_CUR_INPUT: u64 = 4_000;
    const MIN_MISSED_INPUT: u64 = 16_000;
    const MIN_KEEP_RATIO: f64 = 0.6;

    let mut order: Vec<usize> = events
        .iter()
        .enumerate()
        .filter(|(_, r)| !r.conversation_id.is_empty() && r.timestamp_ms.is_some() && r.status != "error")
        .map(|(i, _)| i)
        .collect();
    order.sort_by(|&a, &b| {
        events[a]
            .timestamp_ms
            .unwrap_or(0)
            .cmp(&events[b].timestamp_ms.unwrap_or(0))
            .then_with(|| events[a].id.cmp(&events[b].id))
    });

    let mut cached_models: HashSet<String> = HashSet::new();
    for &idx in &order {
        if events[idx].cache_read_tokens > 0 {
            cached_models.insert(model_key(&events[idx].model));
        }
    }

    struct PrevState {
        timestamp_ms: i64,
        cache: u64,
        hit: f64,
        total_in: u64,
        anomalous: bool,
    }
    let mut last_by_key: HashMap<String, PrevState> = HashMap::new();

    for idx in order {
        let r = &events[idx];
        if r.role == "compaction" {
            let prefix = format!("{}::{}::", r.source, r.conversation_id);
            last_by_key.retain(|k, _| !k.starts_with(&prefix));
            continue;
        }
        if r.role == "checkpoint" {
            continue;
        }
        let m_id = model_key(&r.model);
        let key = format!("{}::{}::{}", r.source, r.conversation_id, m_id);
        let cur_in = r.input_tokens;
        let cur_cache = r.cache_read_tokens;
        let cur_total = cur_in + cur_cache;
        let cur_hit = if cur_total > 0 {
            Some(round1(cur_cache as f64 / cur_total as f64 * 100.0))
        } else {
            None
        };
        let ts = r.timestamp_ms.unwrap_or(0);

        let mut anomaly: Option<CacheAnomaly> = None;
        let mut anomalous = false;

        if let (Some(prev), Some(ch)) = (last_by_key.get(&key), cur_hit) {
            if cur_total >= MIN_CUR_INPUT && (cur_total as f64) >= (prev.total_in as f64) * MIN_KEEP_RATIO {
                let gap_ms = ts - prev.timestamp_ms;
                if (0..=MAX_GAP_MS).contains(&gap_ms) {
                    if prev.cache >= MIN_PREV_CACHE && prev.hit >= MIN_PREV_HIT {
                        if cur_cache == 0 {
                            anomaly = Some(CacheAnomaly {
                                kind: "cleared",
                                gap_ms,
                                prev_hit: prev.hit,
                                cur_hit: 0.0,
                                prev_cache: prev.cache,
                                cur_cache: 0,
                            });
                            anomalous = true;
                        } else if prev.hit - ch >= 40.0
                            && ch < 20.0
                            && (cur_cache as f64) < (prev.cache as f64) * 0.5
                        {
                            anomaly = Some(CacheAnomaly {
                                kind: "dropped",
                                gap_ms,
                                prev_hit: prev.hit,
                                cur_hit: ch,
                                prev_cache: prev.cache,
                                cur_cache,
                            });
                            anomalous = true;
                        }
                    } else if cur_cache == 0
                        && cached_models.contains(&m_id)
                        && (prev.anomalous || prev.total_in >= MIN_MISSED_INPUT)
                    {
                        anomaly = Some(CacheAnomaly {
                            kind: "missed",
                            gap_ms,
                            prev_hit: prev.hit,
                            cur_hit: 0.0,
                            prev_cache: prev.cache,
                            cur_cache: 0,
                        });
                        anomalous = true;
                    }
                }
            }
        }

        if cur_total >= 2000 {
            if let Some(ch) = cur_hit {
                last_by_key.insert(
                    key,
                    PrevState {
                        timestamp_ms: ts,
                        cache: cur_cache,
                        hit: ch,
                        total_in: cur_total,
                        anomalous,
                    },
                );
            }
        }
        events[idx].cache_anomaly = anomaly;
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrchestratorModelInfo {
    pub role: String,
    pub short_name: String,
    pub full_name: String,
    pub used_tokens: u64,
    pub max_tokens: Option<u64>,
    pub used_percent: Option<f64>,
    pub compactions: u64,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionContextSnapshot {
    pub used_tokens: u64,
    pub max_tokens: Option<u64>,
    pub used_percent: Option<f64>,
    pub categories: Vec<ContextCategory>,
    pub compactions: u64,
    pub has_orchestrator: bool,
    pub orchestrator_models: Vec<OrchestratorModelInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSpeedStats {
    pub latest_tps: Option<f64>,
    pub avg_tps: Option<f64>,
    pub latest_ttft_ms: Option<f64>,
    pub avg_ttft_ms: Option<f64>,
    pub cache_hit_percent: Option<f64>,
    pub total_input_tokens: u64,
    pub new_input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub estimated_cost_usd: Option<f64>,
    pub request_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTurnSummary {
    pub turn_number: usize,
    pub step_index_start: i64,
    pub step_index_end: i64,
    pub status: &'static str,
    pub duration_ms: Option<f64>,
    pub tool_count: usize,
    pub reads: usize,
    pub edits: usize,
    pub commands: usize,
    pub searches: usize,
    pub other_tools: usize,
    pub tps: Option<f64>,
    pub cache_hit_percent: Option<f64>,
    pub cost_usd: Option<f64>,
    pub model: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionTelemetry {
    pub ok: bool,
    pub conversation_id: String,
    pub updated_at_ms: u64,
    pub context: Option<SessionContextSnapshot>,
    pub speed: SessionSpeedStats,
    pub turns: Vec<SessionTurnSummary>,
}

pub fn session_watch_paths(app_data_dir: &Path, conversation_id: &str) -> [PathBuf; 3] {
    [
        app_data_dir
            .join("conversations")
            .join(format!("{conversation_id}.db")),
        app_data_dir
            .join("conversations")
            .join(format!("{conversation_id}.db-wal")),
        app_data_dir
            .join("brain")
            .join(conversation_id)
            .join(".system_generated")
            .join("logs")
            .join("transcript.jsonl"),
    ]
}

pub fn build_session_telemetry(app_data_dir: &Path, conversation_id: &str) -> SessionTelemetry {
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    if !is_valid_conversation_id(conversation_id) {
        return SessionTelemetry {
            ok: false,
            conversation_id: conversation_id.to_string(),
            updated_at_ms: now_ms,
            context: None,
            speed: SessionSpeedStats {
                latest_tps: None,
                avg_tps: None,
                latest_ttft_ms: None,
                avg_ttft_ms: None,
                cache_hit_percent: None,
                total_input_tokens: 0,
                new_input_tokens: 0,
                cache_read_tokens: 0,
                output_tokens: 0,
                thinking_tokens: 0,
                estimated_cost_usd: None,
                request_count: 0,
            },
            turns: Vec::new(),
        };
    }

    let db_path = app_data_dir
        .join("conversations")
        .join(format!("{conversation_id}.db"));
    let db = read_conversation_db(&db_path);

    let transcript_path = app_data_dir
        .join("brain")
        .join(conversation_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    let mut turns = parse_transcript_turns(&transcript_path, db.as_ref());

    let mut latest_gen: Option<&DecodedGeneration> = None;
    let mut total_new_in = 0u64;
    let mut total_cache = 0u64;
    let mut total_out = 0u64;
    let mut total_thinking = 0u64;
    let mut sum_cost = 0.0f64;
    let mut any_priced = false;
    let mut sum_out_timed = 0u64;
    let mut sum_dur_timed = 0.0f64;
    let mut latest_tps: Option<f64> = None;
    let mut ttft_sum = 0.0f64;
    let mut ttft_cnt = 0usize;
    let mut latest_ttft_ms: Option<f64> = None;
    let mut request_count = 0usize;

    let mut orch_map: HashMap<String, OrchestratorModelInfo> = HashMap::new();
    let mut orch_order: Vec<String> = Vec::new();
    let mut last_orch_key = String::new();
    let mut has_orchestrator = false;

    if let Some(ref d) = db {
        let known_exec = d.generations.iter().find_map(|g| g.execution_model_enum);
        has_orchestrator = known_exec.is_some()
            || d.generations.iter().any(|g| {
                g.role == "execution"
                    || g.role == "planner"
                    || g.model_name.to_ascii_lowercase().contains("orchestrator")
            });

        for g in &d.generations {
            if g.model_name.is_empty() && g.output_tokens == 0 && g.provider_input_tokens.is_none()
            {
                continue;
            }
            request_count += 1;
            total_new_in += g.input_tokens;
            total_cache += g.cache_read_tokens;
            total_out += g.output_tokens;
            total_thinking += g.thinking_tokens;

            let role = if !g.role.is_empty() {
                g.role.clone()
            } else if let (Some(exec), Some(me)) = (known_exec, g.model_enum) {
                if me == exec {
                    "execution".to_string()
                } else {
                    "planner".to_string()
                }
            } else {
                String::new()
            };

            if let Some(c) = estimate_cost(
                &g.model_name,
                &role,
                g.input_tokens,
                g.cache_read_tokens,
                g.output_tokens,
            ) {
                sum_cost += c;
                any_priced = true;
            }

            if g.output_tokens > 0 {
                let speed = resolve_request_speed(g.output_tokens, g.ttft_ms, g.streaming_ms, None);
                if let Some(t) = speed.tps {
                    latest_tps = Some(t);
                }
                if let Some(dur) = speed.tps_duration_ms.filter(|&v| v > 0.0) {
                    sum_out_timed += g.output_tokens;
                    sum_dur_timed += dur;
                }
            }
            if let Some(ttft) = g.ttft_ms.filter(|&v| v > 0.0) {
                latest_ttft_ms = Some(ttft);
                ttft_sum += ttft;
                ttft_cnt += 1;
            }

            if g.context.is_some() || g.provider_input_tokens.is_some() {
                latest_gen = Some(g);
            }

            let used = g
                .provider_input_tokens
                .filter(|&v| v > 0)
                .or_else(|| g.context.as_ref().map(|c| c.used_tokens))
                .unwrap_or(0);
            if used > 0 && !g.model_name.is_empty() {
                let raw_max = g
                    .context
                    .as_ref()
                    .map(|c| c.max_tokens)
                    .filter(|&m| m >= used);
                let eff_role = if has_orchestrator {
                    if role.is_empty() {
                        "planner".to_string()
                    } else {
                        role.clone()
                    }
                } else {
                    String::new()
                };
                let short = short_model_name(&g.model_name);
                let key = format!("{eff_role}:{}", short.to_ascii_lowercase());
                if !orch_map.contains_key(&key) {
                    orch_order.push(key.clone());
                }
                let prev = orch_map.get(&key);
                let mut comp = prev.map(|p| p.compactions).unwrap_or(0);
                if let Some(p) = prev {
                    if p.used_tokens > 0
                        && (used as f64) < (p.used_tokens as f64) * 0.72
                        && p.used_tokens.saturating_sub(used) > 30_000
                    {
                        comp += 1;
                    }
                }
                let resolved_max = raw_max.or_else(|| prev.and_then(|p| p.max_tokens));
                let used_pct = resolved_max
                    .filter(|&m| m > 0)
                    .map(|m| round1(used as f64 / m as f64 * 100.0));
                orch_map.insert(
                    key.clone(),
                    OrchestratorModelInfo {
                        role: eff_role,
                        short_name: short,
                        full_name: g.model_name.clone(),
                        used_tokens: used,
                        max_tokens: resolved_max,
                        used_percent: used_pct,
                        compactions: comp,
                        is_current: false,
                    },
                );
                last_orch_key = key;
            }
        }

        // Attach generation stats to transcript turns.
        for g in &d.generations {
            let Some(min_si) = g.step_indices.iter().copied().min() else {
                continue;
            };
            let turn_idx = turns
                .iter()
                .position(|t| min_si >= t.step_index_start && min_si <= t.step_index_end)
                .or_else(|| turns.iter().rposition(|t| t.step_index_start <= min_si));
            if let Some(turn) = turn_idx.map(|i| &mut turns[i]) {
                let role = if !g.role.is_empty() {
                    g.role.as_str()
                } else if let (Some(exec), Some(me)) = (known_exec, g.model_enum) {
                    if me == exec { "execution" } else { "planner" }
                } else {
                    ""
                };
                if !g.model_name.is_empty() {
                    turn.model = short_model_name(&g.model_name);
                }
                if g.output_tokens > 0 {
                    let sp = resolve_request_speed(g.output_tokens, g.ttft_ms, g.streaming_ms, None);
                    if sp.tps.is_some() {
                        turn.tps = sp.tps;
                    }
                }
                let tin = g.input_tokens + g.cache_read_tokens;
                if tin > 0 {
                    turn.cache_hit_percent =
                        Some(round1(g.cache_read_tokens as f64 / tin as f64 * 100.0));
                }
                if let Some(c) = estimate_cost(
                    &g.model_name,
                    role,
                    g.input_tokens,
                    g.cache_read_tokens,
                    g.output_tokens,
                ) {
                    turn.cost_usd = Some(turn.cost_usd.unwrap_or(0.0) + c);
                }
            }
        }

        for cp in &d.checkpoint_requests {
            if let Some(c) = estimate_cost(
                &cp.model_name,
                if cp.is_compaction {
                    "compaction"
                } else {
                    "checkpoint"
                },
                cp.input_tokens,
                cp.cache_read_tokens,
                cp.output_tokens,
            ) {
                sum_cost += c;
                any_priced = true;
            }
        }
    }

    let detected_comp: u64 = orch_map.values().map(|m| m.compactions).sum();
    let db_comp = db
        .as_ref()
        .map(|d| d.checkpoint_steps.len() as u64)
        .unwrap_or(0);
    let compactions = db_comp.max(detected_comp);

    let mut orchestrator_models: Vec<OrchestratorModelInfo> = orch_order
        .into_iter()
        .filter_map(|k| {
            let mut info = orch_map.remove(&k)?;
            info.is_current = k == last_orch_key;
            Some(info)
        })
        .collect();
    if orchestrator_models.len() == 1 && compactions > orchestrator_models[0].compactions {
        orchestrator_models[0].compactions = compactions;
    }

    let context = latest_gen.map(|g| {
        let reported_max = g
            .context
            .as_ref()
            .map(|c| c.max_tokens)
            .filter(|&m| m > 0);
        let actual_used = g
            .provider_input_tokens
            .filter(|&v| v > 0)
            .or_else(|| g.context.as_ref().map(|c| c.used_tokens))
            .unwrap_or(0);
        let mut used_tokens = actual_used;
        let mut categories = g
            .context
            .as_ref()
            .map(|c| c.categories.clone())
            .unwrap_or_default();

        // Check post-compact pending estimate if latest compaction checkpoint happened after last generation.
        if let Some((cp_step, cp_tokens)) = db.as_ref().and_then(|d| d.latest_checkpoint) {
            let gen_max_step = g.step_indices.iter().copied().max().unwrap_or(-1);
            if gen_max_step >= 0 && cp_step > gen_max_step && actual_used > 0 {
                let summary_est = if cp_tokens > 0 {
                    cp_tokens
                } else {
                    ((actual_used as f64 * 0.12).round() as u64).min(12_000)
                };
                let non_msg: Vec<ContextCategory> = categories
                    .iter()
                    .filter(|c| {
                        let l = c.label.to_ascii_lowercase();
                        l != "messages" && l != "chat messages"
                    })
                    .cloned()
                    .collect();
                let fixed_tok: u64 = if !non_msg.is_empty() {
                    non_msg.iter().map(|c| c.tokens).sum()
                } else {
                    ((actual_used as f64 * 0.12).round() as u64).min(18_000)
                };
                let est_total = fixed_tok + summary_est;
                if est_total < actual_used {
                    used_tokens = est_total;
                    if !non_msg.is_empty() {
                        categories = non_msg;
                        categories.push(ContextCategory {
                            key: "messages-compacted".to_string(),
                            label: "Chat Messages".to_string(),
                            tokens: summary_est,
                            percent: None,
                            tone: "active",
                        });
                    } else {
                        categories.clear();
                    }
                }
            }
        }

        let max_tokens = reported_max.filter(|&m| used_tokens <= m);
        let cat_sum: u64 = categories.iter().map(|c| c.tokens).sum();
        if cat_sum > 0 {
            for cat in &mut categories {
                cat.tokens = ((used_tokens as f64) * (cat.tokens as f64) / (cat_sum as f64))
                    .round() as u64;
                cat.percent = max_tokens.map(|m| round1(cat.tokens as f64 / m as f64 * 100.0));
            }
        } else if used_tokens > 0 {
            categories.push(ContextCategory {
                key: "input".to_string(),
                label: "Input Context".to_string(),
                tokens: used_tokens,
                percent: max_tokens.map(|m| round1(used_tokens as f64 / m as f64 * 100.0)),
                tone: "active",
            });
        }
        if let Some(m) = max_tokens {
            let free = m.saturating_sub(used_tokens);
            categories.push(ContextCategory {
                key: "free".to_string(),
                label: "Free Space".to_string(),
                tokens: free,
                percent: Some(round1(free as f64 / m as f64 * 100.0)),
                tone: "free",
            });
        }

        SessionContextSnapshot {
            used_tokens,
            max_tokens,
            used_percent: max_tokens.map(|m| round1(used_tokens as f64 / m as f64 * 100.0)),
            categories,
            compactions,
            has_orchestrator,
            orchestrator_models,
        }
    });

    let total_in = total_new_in + total_cache;
    let cache_hit_percent = if total_in > 0 {
        Some(round1(total_cache as f64 / total_in as f64 * 100.0))
    } else {
        None
    };
    let avg_tps = if sum_dur_timed > 0.0 && sum_out_timed > 0 {
        Some(round1(sum_out_timed as f64 * 1000.0 / sum_dur_timed))
    } else {
        None
    };
    let avg_ttft_ms = if ttft_cnt > 0 {
        Some((ttft_sum / ttft_cnt as f64).round())
    } else {
        None
    };

    SessionTelemetry {
        ok: db.is_some() || !turns.is_empty(),
        conversation_id: conversation_id.to_string(),
        updated_at_ms: now_ms,
        context,
        speed: SessionSpeedStats {
            latest_tps,
            avg_tps,
            latest_ttft_ms: latest_ttft_ms.map(|v| v.round()),
            avg_ttft_ms,
            cache_hit_percent,
            total_input_tokens: total_in,
            new_input_tokens: total_new_in,
            cache_read_tokens: total_cache,
            output_tokens: total_out,
            thinking_tokens: total_thinking,
            estimated_cost_usd: if any_priced { Some(sum_cost) } else { None },
            request_count,
        },
        turns,
    }
}

fn parse_transcript_turns(
    transcript_path: &Path,
    db: Option<&ConversationDb>,
) -> Vec<SessionTurnSummary> {
    let Ok(file) = File::open(transcript_path) else {
        return Vec::new();
    };
    let reader = BufReader::new(file);
    let mut turns: Vec<SessionTurnSummary> = Vec::new();

    for line in reader.lines().map_while(std::result::Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(step) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let step_type = step.get("type").and_then(Value::as_str).unwrap_or("");
        let step_index = step.get("step_index").and_then(Value::as_i64).unwrap_or(-1);

        if step_type == "USER_INPUT" {
            let content = step.get("content").and_then(Value::as_str).unwrap_or("");
            if content.starts_with("Error: The stream was interrupted") {
                continue;
            }
            if let Some(prev) = turns.last_mut() {
                if prev.status == "running" {
                    prev.status = "stopped";
                }
            }
            let num = turns.len() + 1;
            turns.push(SessionTurnSummary {
                turn_number: num,
                step_index_start: step_index,
                step_index_end: step_index,
                status: "running",
                duration_ms: None,
                tool_count: 0,
                reads: 0,
                edits: 0,
                commands: 0,
                searches: 0,
                other_tools: 0,
                tps: None,
                cache_hit_percent: None,
                cost_usd: None,
                model: String::new(),
            });
            continue;
        }

        let Some(turn) = turns.last_mut() else {
            continue;
        };
        if step_index >= 0 {
            turn.step_index_end = step_index;
        }

        if step_type == "PLANNER_RESPONSE" {
            let calls = step
                .get("tool_calls")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            for call in calls {
                let name = call.get("name").and_then(Value::as_str).unwrap_or("tool");
                turn.tool_count += 1;
                if name.contains("run_command") || name.contains("command_status") {
                    turn.commands += 1;
                } else if name.contains("read_file")
                    || name.contains("view_file")
                    || name.contains("list_dir")
                {
                    turn.reads += 1;
                } else if name.contains("write_file")
                    || name.contains("edit_file")
                    || name.contains("replace_file")
                {
                    turn.edits += 1;
                } else if name.contains("search") || name.contains("find_by_name") {
                    turn.searches += 1;
                } else {
                    turn.other_tools += 1;
                }
            }
            let has_text = step
                .get("content")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty());
            if calls.is_empty() && has_text {
                turn.status = "complete";
            } else {
                turn.status = "running";
            }
        } else if step_type == "ERROR_MESSAGE" {
            turn.status = "error";
        }
    }

    if let Some(d) = db {
        for t in &mut turns {
            let start_ms = d.times.get(&t.step_index_start).and_then(|x| x.created_ms);
            let mut end_ms: Option<f64> = None;
            for si in t.step_index_start..=t.step_index_end {
                if let Some(tm) = d.times.get(&si) {
                    if let Some(e) = tm.completed_ms.or(tm.finished_ms) {
                        if end_ms.map(|cur| e > cur).unwrap_or(true) {
                            end_ms = Some(e);
                        }
                    }
                }
            }
            if let (Some(s), Some(e)) = (start_ms, end_ms) {
                if e >= s {
                    t.duration_ms = Some((e - s).round());
                }
            }
        }
    }

    turns
}

pub fn is_valid_conversation_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeatmapDay {
    pub date: String,
    pub requests: usize,
    pub tokens: u64,
    pub cost_usd: f64,
    pub level: u8,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStats {
    pub model: String,
    pub short_name: String,
    pub requests: usize,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub total_tokens: u64,
    pub cache_hit_percent: Option<f64>,
    pub avg_tps: Option<f64>,
    pub cost_usd: Option<f64>,
    pub share_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub total_requests: usize,
    pub desktop_requests: usize,
    pub cli_requests: usize,
    pub input_tokens: u64,
    pub cache_read_tokens: u64,
    pub output_tokens: u64,
    pub thinking_tokens: u64,
    pub total_tokens: u64,
    pub cache_hit_percent: Option<f64>,
    pub avg_tps: Option<f64>,
    pub avg_ttft_ms: Option<f64>,
    pub total_cost_usd: Option<f64>,
    pub anomaly_count: usize,
    pub error_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardPayload {
    pub ok: bool,
    pub updated_at_ms: u64,
    pub range_days: u32,
    pub summary: DashboardSummary,
    pub heatmap: Vec<HeatmapDay>,
    pub models: Vec<ModelStats>,
    pub requests: Vec<RequestEvent>,
}

type DbStamp = ((u64, u64), (u64, u64)); // ((db_mtime_ms, db_size), (wal_mtime_ms, wal_size))

fn path_stamp(path: &Path) -> (u64, u64) {
    let Ok(meta) = fs::metadata(path) else {
        return (0, 0);
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    (mtime, meta.len())
}

fn db_file_stamp(db_path: &Path) -> DbStamp {
    let mut wal = db_path.as_os_str().to_os_string();
    wal.push("-wal");
    (path_stamp(db_path), path_stamp(Path::new(&wal)))
}

struct CachedDbEvents {
    stamp: DbStamp,
    events: Vec<RequestEvent>,
}

#[derive(Default)]
pub struct DashboardCache {
    files: HashMap<PathBuf, CachedDbEvents>,
}

/// Converts epoch milliseconds to UTC `(year, month, day)` civil date using Howard Hinnant's algorithm.
fn civil_from_epoch_ms(ts_ms: i64) -> (i32, u32, u32) {
    let days = ts_ms.div_euclid(DAY_MS);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    (y as i32, m as u32, d as u32)
}

fn format_date_from_epoch_ms(ts_ms: i64, tz_offset_ms: i64) -> String {
    let (y, m, d) = civil_from_epoch_ms(ts_ms + tz_offset_ms);
    format!("{y:04}-{m:02}-{d:02}")
}

impl DashboardCache {
    pub fn build_dashboard(
        &mut self,
        primary_data_dir: &Path,
        range_days: u32,
        tz_offset_minutes: i32,
        force: bool,
    ) -> DashboardPayload {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let tz_offset_ms = (tz_offset_minutes as i64) * 60_000;

        let dirs = resolve_usage_data_dirs(primary_data_dir);
        let mut active_paths: HashSet<PathBuf> = HashSet::new();
        let mut all_events: Vec<RequestEvent> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();

        for (source, dir) in dirs {
            let conv_dir = dir.join("conversations");
            let Ok(entries) = fs::read_dir(&conv_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("db") {
                    continue;
                }
                let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                if !is_valid_conversation_id(stem) {
                    continue;
                }
                active_paths.insert(path.clone());
                let stamp = db_file_stamp(&path);
                let need_reload = force
                    || self
                        .files
                        .get(&path)
                        .is_none_or(|c| c.stamp != stamp);
                if need_reload {
                    if let Some(db) = read_conversation_db(&path) {
                        let events = build_request_events(&db, stem, source);
                        self.files.insert(
                            path.clone(),
                            CachedDbEvents { stamp, events },
                        );
                    } else {
                        continue;
                    }
                }
                if let Some(cached) = self.files.get(&path) {
                    for ev in &cached.events {
                        let dedup_key = format!("{source}::{}", ev.id);
                        if seen_ids.insert(dedup_key) {
                            all_events.push(ev.clone());
                        }
                    }
                }
            }
        }
        self.files.retain(|p, _| active_paths.contains(p));

        annotate_cache_anomalies(&mut all_events);
        all_events.sort_by(|a, b| {
            b.timestamp_ms
                .unwrap_or(0)
                .cmp(&a.timestamp_ms.unwrap_or(0))
        });

        // Build 53-week (371-day) heatmap across ALL loaded events (up to 371 days).
        let mut daily_map: HashMap<String, (usize, u64, f64)> = HashMap::new();
        for ev in &all_events {
            if let Some(ts) = ev.timestamp_ms {
                let key = format_date_from_epoch_ms(ts, tz_offset_ms);
                let entry = daily_map.entry(key).or_insert((0, 0, 0.0));
                entry.0 += 1;
                entry.1 += ev.input_tokens + ev.cache_read_tokens + ev.output_tokens;
                entry.2 += ev.cost_usd.unwrap_or(0.0);
            }
        }

        let mut heatmap = Vec::with_capacity(371);
        let mut max_day_tokens = 1u64;
        for offset in (0..371).rev() {
            let day_ts = now_ms - (offset as i64) * DAY_MS;
            let date = format_date_from_epoch_ms(day_ts, tz_offset_ms);
            let (reqs, toks, cost) = daily_map.get(&date).copied().unwrap_or((0, 0, 0.0));
            if toks > max_day_tokens {
                max_day_tokens = toks;
            }
            heatmap.push(HeatmapDay {
                date,
                requests: reqs,
                tokens: toks,
                cost_usd: cost,
                level: 0,
            });
        }
        for day in &mut heatmap {
            day.level = if day.requests == 0 {
                0
            } else {
                let ratio = day.tokens as f64 / max_day_tokens as f64;
                if ratio >= 0.75 {
                    4
                } else if ratio >= 0.45 {
                    3
                } else if ratio >= 0.18 {
                    2
                } else {
                    1
                }
            };
        }

        // Filter events by requested range_days for summary/models/requests.
        let cutoff_ms = if range_days == 0 {
            i64::MIN
        } else {
            now_ms - (range_days as i64) * DAY_MS
        };
        let filtered: Vec<RequestEvent> = all_events
            .into_iter()
            .filter(|ev| ev.timestamp_ms.map(|ts| ts >= cutoff_ms).unwrap_or(range_days == 0))
            .collect();

        let mut desktop_requests = 0usize;
        let mut cli_requests = 0usize;
        let mut input_tokens = 0u64;
        let mut cache_read_tokens = 0u64;
        let mut output_tokens = 0u64;
        let mut thinking_tokens = 0u64;
        let mut sum_cost = 0.0f64;
        let mut priced_count = 0usize;
        let mut anomaly_count = 0usize;
        let mut error_count = 0usize;
        let mut tps_out_sum = 0u64;
        let mut tps_dur_sum = 0.0f64;
        let mut ttft_sum = 0.0f64;
        let mut ttft_cnt = 0usize;

        struct ModelAgg {
            model: String,
            short_name: String,
            requests: usize,
            input_tokens: u64,
            cache_read_tokens: u64,
            output_tokens: u64,
            thinking_tokens: u64,
            tps_out: u64,
            tps_dur: f64,
            cost_usd: f64,
            priced: usize,
        }
        let mut model_aggs: HashMap<String, ModelAgg> = HashMap::new();

        for ev in &filtered {
            if ev.source == "cli" {
                cli_requests += 1;
            } else {
                desktop_requests += 1;
            }
            input_tokens += ev.input_tokens;
            cache_read_tokens += ev.cache_read_tokens;
            output_tokens += ev.output_tokens;
            thinking_tokens += ev.thinking_tokens;
            if let Some(c) = ev.cost_usd {
                sum_cost += c;
                priced_count += 1;
            }
            if ev.cache_anomaly.is_some() {
                anomaly_count += 1;
            }
            if ev.status == "error" || !ev.retry_errors.is_empty() {
                error_count += 1;
            }
            let is_aux = ev.role == "compaction" || ev.role == "checkpoint";
            if !is_aux && ev.output_tokens > 0 {
                if let Some(dur) = ev.tps_duration_ms.filter(|&d| d > 0.0) {
                    tps_out_sum += ev.output_tokens;
                    tps_dur_sum += dur;
                }
            }
            if !is_aux {
                if let Some(ttft) = ev.ttft_ms.filter(|&v| v > 0.0) {
                    ttft_sum += ttft;
                    ttft_cnt += 1;
                }
            }

            let m_key = if ev.model.is_empty() {
                "Unknown".to_string()
            } else {
                ev.model.clone()
            };
            let agg = model_aggs.entry(m_key.clone()).or_insert_with(|| ModelAgg {
                short_name: if ev.short_model.is_empty() {
                    "Unknown".to_string()
                } else {
                    ev.short_model.clone()
                },
                model: m_key,
                requests: 0,
                input_tokens: 0,
                cache_read_tokens: 0,
                output_tokens: 0,
                thinking_tokens: 0,
                tps_out: 0,
                tps_dur: 0.0,
                cost_usd: 0.0,
                priced: 0,
            });
            agg.requests += 1;
            agg.input_tokens += ev.input_tokens;
            agg.cache_read_tokens += ev.cache_read_tokens;
            agg.output_tokens += ev.output_tokens;
            agg.thinking_tokens += ev.thinking_tokens;
            if !is_aux && ev.output_tokens > 0 {
                if let Some(dur) = ev.tps_duration_ms.filter(|&d| d > 0.0) {
                    agg.tps_out += ev.output_tokens;
                    agg.tps_dur += dur;
                }
            }
            if let Some(c) = ev.cost_usd {
                agg.cost_usd += c;
                agg.priced += 1;
            }
        }

        let total_tokens = input_tokens + cache_read_tokens + output_tokens;
        let total_in = input_tokens + cache_read_tokens;

        let mut models: Vec<ModelStats> = model_aggs
            .into_values()
            .map(|a| {
                let mt = a.input_tokens + a.cache_read_tokens + a.output_tokens;
                let min = a.input_tokens + a.cache_read_tokens;
                ModelStats {
                    model: a.model,
                    short_name: a.short_name,
                    requests: a.requests,
                    input_tokens: a.input_tokens,
                    cache_read_tokens: a.cache_read_tokens,
                    output_tokens: a.output_tokens,
                    thinking_tokens: a.thinking_tokens,
                    total_tokens: mt,
                    cache_hit_percent: if min > 0 {
                        Some(round1(a.cache_read_tokens as f64 / min as f64 * 100.0))
                    } else {
                        None
                    },
                    avg_tps: if a.tps_dur > 0.0 && a.tps_out > 0 {
                        Some(round1(a.tps_out as f64 * 1000.0 / a.tps_dur))
                    } else {
                        None
                    },
                    cost_usd: if a.priced > 0 { Some(a.cost_usd) } else { None },
                    share_percent: if total_tokens > 0 {
                        round1(mt as f64 / total_tokens as f64 * 100.0)
                    } else {
                        0.0
                    },
                }
            })
            .collect();
        models.sort_by(|a, b| b.total_tokens.cmp(&a.total_tokens).then_with(|| a.model.cmp(&b.model)));

        let summary = DashboardSummary {
            total_requests: filtered.len(),
            desktop_requests,
            cli_requests,
            input_tokens,
            cache_read_tokens,
            output_tokens,
            thinking_tokens,
            total_tokens,
            cache_hit_percent: if total_in > 0 {
                Some(round1(cache_read_tokens as f64 / total_in as f64 * 100.0))
            } else {
                None
            },
            avg_tps: if tps_dur_sum > 0.0 && tps_out_sum > 0 {
                Some(round1(tps_out_sum as f64 * 1000.0 / tps_dur_sum))
            } else {
                None
            },
            avg_ttft_ms: if ttft_cnt > 0 {
                Some((ttft_sum / ttft_cnt as f64).round())
            } else {
                None
            },
            total_cost_usd: if priced_count > 0 { Some(sum_cost) } else { None },
            anomaly_count,
            error_count,
        };

        let mut requests = filtered;
        if requests.len() > 300 {
            requests.truncate(300);
        }

        DashboardPayload {
            ok: true,
            updated_at_ms: now_ms as u64,
            range_days,
            summary,
            heatmap,
            models,
            requests,
        }
    }
}

/// Also expose a quick check helper used by integration tests/verification.
pub fn default_data_dir() -> PathBuf {
    if let Some(custom) = std::env::var_os("ANTIGRAVITY_APP_DATA_DIR").filter(|v| !v.is_empty()) {
        return PathBuf::from(custom);
    }
    user_home_dir().join(".gemini").join("antigravity")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn pb_varint(field: u32, val: u64) -> Vec<u8> {
        let mut out = Vec::new();
        let mut k = ((field as u64) << 3) | 0;
        loop {
            let b = (k & 0x7F) as u8;
            k >>= 7;
            if k == 0 {
                out.push(b);
                break;
            } else {
                out.push(b | 0x80);
            }
        }
        let mut v = val;
        loop {
            let b = (v & 0x7F) as u8;
            v >>= 7;
            if v == 0 {
                out.push(b);
                break;
            } else {
                out.push(b | 0x80);
            }
        }
        out
    }

    fn pb_bytes(field: u32, data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut k = ((field as u64) << 3) | 2;
        loop {
            let b = (k & 0x7F) as u8;
            k >>= 7;
            if k == 0 {
                out.push(b);
                break;
            } else {
                out.push(b | 0x80);
            }
        }
        let mut len = data.len() as u64;
        loop {
            let b = (len & 0x7F) as u8;
            len >>= 7;
            if len == 0 {
                out.push(b);
                break;
            } else {
                out.push(b | 0x80);
            }
        }
        out.extend_from_slice(data);
        out
    }

    fn pb_ts(field: u32, secs: u64, nanos: u64) -> Vec<u8> {
        let mut inner = pb_varint(1, secs);
        inner.extend_from_slice(&pb_varint(2, nanos));
        pb_bytes(field, &inner)
    }

    #[test]
    fn pricing_and_speed_match_reference() {
        let usd = estimate_cost("Gemini 4 Neon (Medium)", "", 1_000_000, 1_000_000, 100_000)
            .expect("neon should price");
        // 3.0 + 0.15 + 1.5 = 4.65
        assert!((usd - 4.65).abs() < 1e-6);

        let sp = resolve_request_speed(150, Some(1000.0), Some(2000.0), None);
        assert!(sp.is_streamed);
        assert_eq!(sp.tps, Some(75.0));

        // Buffered tail flush should use whole duration instead of short streaming tail
        let tail = resolve_request_speed(800, Some(20_000.0), Some(500.0), None);
        assert!(!tail.is_streamed);
        assert_eq!(tail.tps_duration_ms, Some(20_500.0));
    }

    #[test]
    fn reads_temp_sqlite_and_detects_cache_drop_and_heatmap() {
        let uniq = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let temp_root = std::env::temp_dir().join(format!("agy_pt_test_{uniq}"));
        let conv_dir = temp_root.join("conversations");
        fs::create_dir_all(&conv_dir).unwrap();
        let db_path = conv_dir.join("conv-1.db");

        let now_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
                 CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, metadata BLOB, step_payload BLOB);",
            )
            .unwrap();

            // Step 0 & Step 1 metadata timestamps (10s apart)
            let meta0 = pb_ts(1, now_secs - 30, 0);
            let meta1 = pb_ts(1, now_secs - 10, 0);
            conn.execute(
                "INSERT INTO steps (idx, step_type, status, metadata) VALUES (0, 1, 3, ?1), (1, 2, 3, ?2)",
                rusqlite::params![meta0, meta1],
            )
            .unwrap();

            // Gen 0: good cache hit (input=1000, cache=9000, output=120)
            let mut usage0 = pb_varint(2, 1000);
            usage0.extend_from_slice(&pb_varint(5, 9000));
            usage0.extend_from_slice(&pb_varint(3, 120));
            let mut ctx0 = pb_varint(1, 10_000);
            ctx0.extend_from_slice(&pb_varint(4, 1_000_000));
            let start0 = pb_bytes(10, &ctx0);
            let mut chat0 = pb_bytes(21, b"Gemini 4 Neon (Medium)");
            chat0.extend_from_slice(&pb_bytes(4, &usage0));
            chat0.extend_from_slice(&pb_bytes(9, &start0));
            chat0.extend_from_slice(&pb_ts(11, 1, 0));
            chat0.extend_from_slice(&pb_ts(12, 2, 0));
            let mut gen0 = pb_bytes(1, &chat0);
            gen0.extend_from_slice(&pb_varint(2, 0));

            // Gen 1: sudden cache drop (input=10000, cache=0, output=80)
            let mut usage1 = pb_varint(2, 10_000);
            usage1.extend_from_slice(&pb_varint(5, 0));
            usage1.extend_from_slice(&pb_varint(3, 80));
            let mut chat1 = pb_bytes(21, b"Gemini 4 Neon (Medium)");
            chat1.extend_from_slice(&pb_bytes(4, &usage1));
            chat1.extend_from_slice(&pb_ts(11, 1, 0));
            chat1.extend_from_slice(&pb_ts(12, 1, 0));
            let mut gen1 = pb_bytes(1, &chat1);
            gen1.extend_from_slice(&pb_varint(2, 1));

            conn.execute(
                "INSERT INTO gen_metadata (idx, data) VALUES (0, ?1), (1, ?2)",
                rusqlite::params![gen0, gen1],
            )
            .unwrap();
        }

        let mut cache = DashboardCache::default();
        let dash = cache.build_dashboard(&temp_root, 30, 0, true);
        assert_eq!(dash.summary.total_requests, 2);
        assert_eq!(dash.summary.anomaly_count, 1);
        assert_eq!(dash.heatmap.len(), 371);
        assert_eq!(dash.models.len(), 1);
        assert_eq!(dash.models[0].short_name, "Neon");

        let tel = build_session_telemetry(&temp_root, "conv-1");
        assert!(tel.ok);
        assert_eq!(tel.speed.request_count, 2);
        assert!(tel.context.is_some());

        let _ = fs::remove_dir_all(&temp_root);
    }
}
