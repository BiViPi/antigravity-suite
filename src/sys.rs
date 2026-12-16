use crate::Result;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

#[derive(Debug, Clone, Copy)]
pub struct MemoryStats {
    pub working_set_kb: u64,
    pub private_kb: Option<u64>,
}

static SHUTDOWN_FLAG: OnceLock<&'static AtomicBool> = OnceLock::new();

pub fn register_shutdown_flag(flag: &'static AtomicBool) {
    let _ = SHUTDOWN_FLAG.set(flag);

    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Console::SetConsoleCtrlHandler;
        extern "system" fn handler(_ctrl_type: u32) -> i32 {
            if let Some(f) = SHUTDOWN_FLAG.get() {
                f.store(true, Ordering::SeqCst);
            }
            1
        }
        SetConsoleCtrlHandler(Some(handler), 1);
    }

    #[cfg(unix)]
    unsafe {
        extern "C" {
            fn signal(sig: i32, handler: extern "C" fn(i32)) -> usize;
        }
        extern "C" fn handler(_sig: i32) {
            if let Some(f) = SHUTDOWN_FLAG.get() {
                f.store(true, Ordering::SeqCst);
            }
        }
        signal(2, handler); // SIGINT
        signal(15, handler); // SIGTERM
    }
}

#[cfg(windows)]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const STILL_ACTIVE: u32 = 259;

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut exit_code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut exit_code);
        CloseHandle(handle);
        ok != 0 && exit_code == STILL_ACTIVE
    }
}

#[cfg(unix)]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    unsafe { kill(pid as i32, 0) == 0 }
}

/// Returns `true` iff `name` (basename or filename) matches the `agy-suite` or `agy-suite-daemon` binary.
pub fn is_suite_exe_name(name: &str) -> bool {
    let trimmed = name.trim();
    let lower = trimmed.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    stem == "agy-suite-daemon" || stem == "agy-suite"
}

/// Returns the executable basename of `pid`, or `None` if inaccessible / exited.
#[cfg(windows)]
pub fn process_exe_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        if ok == 0 || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        let base = full.rsplit(['\\', '/']).next().unwrap_or(&full).trim();
        if base.is_empty() {
            None
        } else {
            Some(base.to_string())
        }
    }
}

#[cfg(target_os = "linux")]
pub fn process_exe_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    if let Ok(target) = std::fs::read_link(format!("/proc/{pid}/exe")) {
        let raw = target.to_string_lossy();
        let cleaned = raw.strip_suffix(" (deleted)").unwrap_or(&raw);
        if let Some(base) = cleaned.rsplit('/').next().filter(|s| !s.is_empty()) {
            return Some(base.to_string());
        }
    }
    let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
    let trimmed = comm.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

#[cfg(target_os = "macos")]
pub fn process_exe_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    let out = Command::new("ps")
        .args(["-o", "comm=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let trimmed = raw.trim();
    let base = trimmed.rsplit('/').next().unwrap_or(trimmed).trim();
    if base.is_empty() {
        None
    } else {
        Some(base.to_string())
    }
}

/// Verifies that `pid` is alive AND belongs to `agy-suite` / `agy-suite-daemon`, preventing stale-PID reuse collisions.
pub fn is_daemon_pid_alive(pid: u32) -> bool {
    if !is_pid_alive(pid) {
        return false;
    }
    process_exe_name(pid)
        .map(|n| is_suite_exe_name(&n))
        .unwrap_or(false)
}

#[cfg(windows)]
pub fn terminate_pid(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if handle.is_null() {
            return false;
        }
        let ok = TerminateProcess(handle, 0);
        CloseHandle(handle);
        ok != 0
    }
}

#[cfg(unix)]
pub fn terminate_pid(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    unsafe { kill(pid as i32, 15) == 0 }
}

#[cfg(windows)]
pub fn process_memory_stats(pid: u32) -> Option<MemoryStats> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
    };

    unsafe {
        let mut handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, 0, pid);
        if handle.is_null() {
            handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        }
        if handle.is_null() {
            return None;
        }
        let mut pmc: PROCESS_MEMORY_COUNTERS_EX = zeroed();
        pmc.cb = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let ok = K32GetProcessMemoryInfo(
            handle,
            (&mut pmc as *mut PROCESS_MEMORY_COUNTERS_EX).cast::<PROCESS_MEMORY_COUNTERS>(),
            pmc.cb,
        );
        CloseHandle(handle);
        if ok == 0 {
            return None;
        }
        Some(MemoryStats {
            working_set_kb: (pmc.WorkingSetSize as u64) / 1024,
            private_kb: Some((pmc.PrivateUsage as u64) / 1024),
        })
    }
}

#[cfg(target_os = "linux")]
pub fn process_memory_stats(pid: u32) -> Option<MemoryStats> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("VmRSS:") {
            let kb: u64 = rest.split_whitespace().next()?.parse().ok()?;
            return Some(MemoryStats {
                working_set_kb: kb,
                private_kb: None,
            });
        }
    }
    None
}

#[cfg(target_os = "macos")]
pub fn process_memory_stats(pid: u32) -> Option<MemoryStats> {
    let out = Command::new("ps")
        .args(["-o", "rss=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    let kb: u64 = String::from_utf8_lossy(&out.stdout).trim().parse().ok()?;
    Some(MemoryStats {
        working_set_kb: kb,
        private_kb: None,
    })
}

/// Ask Windows to reclaim idle working-set pages immediately after transient payload injection.
#[cfg(windows)]
pub fn trim_working_set() {
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

#[cfg(not(windows))]
pub fn trim_working_set() {}

pub fn spawn_detached(exe: &Path, args: &[&str], workdir: &Path) -> Result<u32> {
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(workdir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS);
    }

    let child = cmd.spawn()?;
    Ok(child.id())
}
