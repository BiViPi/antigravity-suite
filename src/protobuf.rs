use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProtoValue<'a> {
    Varint(i64),
    Fixed64(u64),
    Bytes(&'a [u8]),
    Fixed32(u32),
}

#[derive(Debug, Default, Clone)]
pub struct ProtoFields<'a> {
    map: HashMap<u32, Vec<ProtoValue<'a>>>,
}

fn read_varint(data: &[u8], offset: &mut usize) -> Option<u64> {
    let mut value: u64 = 0;
    let mut shift: u32 = 0;
    while *offset < data.len() && shift < 70 {
        let byte = data[*offset];
        *offset += 1;
        value |= ((byte & 0x7F) as u64) << shift;
        if (byte & 0x80) == 0 {
            return Some(value);
        }
        shift += 7;
    }
    None
}

impl<'a> ProtoFields<'a> {
    /// Decodes a raw protobuf wire buffer. Unknown/malformed tails stop cleanly without panicking.
    pub fn parse(data: &'a [u8]) -> Result<Self, &'static str> {
        let mut map: HashMap<u32, Vec<ProtoValue<'a>>> = HashMap::new();
        let mut offset = 0usize;
        while offset < data.len() {
            let key = read_varint(data, &mut offset).ok_or("Invalid protobuf varint key")?;
            let field_number = (key >> 3) as u32;
            let wire_type = (key & 0x07) as u8;
            if field_number == 0 {
                return Err("Invalid protobuf field number 0");
            }
            let val = match wire_type {
                0 => {
                    let raw = read_varint(data, &mut offset).ok_or("Invalid protobuf varint")?;
                    ProtoValue::Varint(raw as i64)
                }
                1 => {
                    if offset + 8 > data.len() {
                        return Err("Truncated protobuf fixed64");
                    }
                    let arr: [u8; 8] = data[offset..offset + 8].try_into().unwrap();
                    offset += 8;
                    ProtoValue::Fixed64(u64::from_le_bytes(arr))
                }
                2 => {
                    let len = read_varint(data, &mut offset).ok_or("Invalid protobuf length")?
                        as usize;
                    if offset.saturating_add(len) > data.len() {
                        return Err("Truncated protobuf bytes");
                    }
                    let slice = &data[offset..offset + len];
                    offset += len;
                    ProtoValue::Bytes(slice)
                }
                5 => {
                    if offset + 4 > data.len() {
                        return Err("Truncated protobuf fixed32");
                    }
                    let arr: [u8; 4] = data[offset..offset + 4].try_into().unwrap();
                    offset += 4;
                    ProtoValue::Fixed32(u32::from_le_bytes(arr))
                }
                _ => return Err("Unsupported protobuf wire type"),
            };
            map.entry(field_number).or_default().push(val);
        }
        Ok(Self { map })
    }

    pub fn is_empty(&self) -> bool {
        self.map.is_empty()
    }

    pub fn has(&self, field: u32) -> bool {
        self.map.contains_key(&field)
    }

    pub fn get_all(&self, field: u32) -> &[ProtoValue<'a>] {
        self.map.get(&field).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn first_i64(&self, field: u32) -> Option<i64> {
        match self.map.get(&field)?.first()? {
            ProtoValue::Varint(v) => Some(*v),
            ProtoValue::Fixed64(v) => Some(*v as i64),
            ProtoValue::Fixed32(v) => Some(*v as i64),
            ProtoValue::Bytes(_) => None,
        }
    }

    pub fn first_u64(&self, field: u32) -> Option<u64> {
        self.first_i64(field).map(|v| v.max(0) as u64)
    }

    pub fn first_bytes(&self, field: u32) -> Option<&'a [u8]> {
        match self.map.get(&field)?.first()? {
            ProtoValue::Bytes(b) => Some(*b),
            _ => None,
        }
    }

    pub fn first_string(&self, field: u32) -> String {
        self.first_bytes(field)
            .map(|b| String::from_utf8_lossy(b).into_owned())
            .unwrap_or_default()
    }

    pub fn nested(&self, field: u32) -> ProtoFields<'a> {
        let Some(bytes) = self.first_bytes(field) else {
            return ProtoFields::default();
        };
        ProtoFields::parse(bytes).unwrap_or_default()
    }

    /// Decodes a google.protobuf.Timestamp / Duration `{ seconds: 1, nanos: 2 }` into milliseconds.
    pub fn timestamp_ms(&self, field: u32) -> Option<f64> {
        let bytes = self.first_bytes(field)?;
        let msg = ProtoFields::parse(bytes).ok()?;
        let secs = msg.first_i64(1).unwrap_or(0) as f64;
        let nanos = msg.first_i64(2).unwrap_or(0) as f64;
        Some(secs * 1000.0 + nanos / 1_000_000.0)
    }

    /// Decodes repeated or packed varint fields (such as stepIndices on field 2).
    pub fn packed_varints_i64(&self, field: u32) -> Vec<i64> {
        let mut out = Vec::new();
        for val in self.get_all(field) {
            match val {
                ProtoValue::Varint(v) => out.push(*v),
                ProtoValue::Bytes(bytes) => {
                    let mut off = 0usize;
                    while off < bytes.len() {
                        if let Some(v) = read_varint(bytes, &mut off) {
                            out.push(v as i64);
                        } else {
                            break;
                        }
                    }
                }
                _ => {}
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_varint_string_nested_and_packed() {
        // field 1 varint 42 (0x08 0x2A)
        // field 2 packed varints [1, 130] -> tag 0x12, len 3, bytes [0x01, 0x82, 0x01]
        // field 3 nested timestamp { field 1 = 1000s, field 2 = 500_000_000ns }
        let ts_bytes = [
            0x08, 0xE8, 0x07, // field 1 = 1000
            0x10, 0x80, 0xCA, 0xB5, 0xEE, 0x01, // field 2 = 500_000_000
        ];
        let mut buf = vec![0x08, 0x2A, 0x12, 0x03, 0x01, 0x82, 0x01];
        buf.push(0x1A); // field 3, wire 2
        buf.push(ts_bytes.len() as u8);
        buf.extend_from_slice(&ts_bytes);
        // field 4 string "hi"
        buf.extend_from_slice(&[0x22, 0x02, b'h', b'i']);

        let msg = ProtoFields::parse(&buf).expect("parse should succeed");
        assert_eq!(msg.first_i64(1), Some(42));
        assert_eq!(msg.packed_varints_i64(2), vec![1, 130]);
        let ts = msg.timestamp_ms(3).expect("timestamp");
        assert!((ts - 1_000_500.0).abs() < 0.001);
        assert_eq!(msg.first_string(4), "hi");
    }
}
