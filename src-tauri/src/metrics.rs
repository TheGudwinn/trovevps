//! Метрики сервера: один короткий SSH-запрос читает /proc и системные утилиты, без агента на сервере.

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Disk {
    pub mount: String,
    pub size_kb: u64,
    pub used_kb: u64,
    pub percent: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Proc {
    pub pid: String,
    pub name: String,
    pub cpu: f64,
    pub mem: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Metrics {
    pub os: String,
    pub kernel: String,
    pub uptime_sec: u64,
    pub load: [f64; 3],
    pub cores: u32,
    pub cpu_percent: f64,
    pub mem_total_kb: u64,
    pub mem_used_kb: u64,
    pub swap_total_kb: u64,
    pub swap_used_kb: u64,
    pub disks: Vec<Disk>,
    pub top: Vec<Proc>,
    pub failed_units: Vec<String>,
}

/// Одна команда: две выборки /proc/stat с паузой секунду, затем остальное.
pub const COMMAND: &str = "echo '##STAT1'; head -n 1 /proc/stat; sleep 1; echo '##STAT2'; head -n 1 /proc/stat; \
echo '##LOAD'; cat /proc/loadavg; echo '##UP'; cut -d' ' -f1 /proc/uptime; \
echo '##MEM'; grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo; \
echo '##CORES'; grep -c '^processor' /proc/cpuinfo; \
echo '##OS'; (. /etc/os-release 2>/dev/null && echo \"$PRETTY_NAME\"); uname -r; \
echo '##DF'; df -P -k -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | tail -n +2; \
echo '##PS'; ps -eo pid,comm,pcpu,pmem --sort=-pcpu 2>/dev/null | sed -n '2,7p'; \
echo '##FAILED'; systemctl --failed --no-legend --plain 2>/dev/null | awk '{print $1}'; true";

fn section<'a>(out: &'a str, name: &str) -> &'a str {
    let tag = format!("##{name}\n");
    let Some(start) = out.find(&tag) else { return "" };
    let rest = &out[start + tag.len()..];
    match rest.find("\n##") {
        Some(end) => &rest[..end + 1],
        None => rest,
    }
}

/// (занято, всего) по первой строке /proc/stat.
fn cpu_times(line: &str) -> Option<(u64, u64)> {
    let v: Vec<u64> = line.split_whitespace().skip(1).filter_map(|x| x.parse().ok()).collect();
    if v.len() < 4 {
        return None;
    }
    let total: u64 = v.iter().take(8).sum();
    let idle = v[3] + v.get(4).copied().unwrap_or(0);
    Some((total.saturating_sub(idle), total))
}

fn kb(meminfo: &str, key: &str) -> u64 {
    meminfo
        .lines()
        .find_map(|l| l.strip_prefix(key).and_then(|r| r.trim_start_matches(':').split_whitespace().next()?.parse().ok()))
        .unwrap_or(0)
}

pub fn parse(out: &str) -> Metrics {
    let mut m = Metrics::default();
    let a = cpu_times(section(out, "STAT1"));
    let b = cpu_times(section(out, "STAT2"));
    if let (Some((u1, t1)), Some((u2, t2))) = (a, b) {
        if t2 > t1 {
            m.cpu_percent = ((u2.saturating_sub(u1)) as f64 / (t2 - t1) as f64 * 100.0).clamp(0.0, 100.0);
        }
    }
    let load: Vec<f64> = section(out, "LOAD").split_whitespace().take(3).filter_map(|x| x.parse().ok()).collect();
    if load.len() == 3 {
        m.load = [load[0], load[1], load[2]];
    }
    m.uptime_sec = section(out, "UP").trim().parse::<f64>().unwrap_or(0.0) as u64;
    let mem = section(out, "MEM");
    m.mem_total_kb = kb(mem, "MemTotal");
    m.mem_used_kb = m.mem_total_kb.saturating_sub(kb(mem, "MemAvailable"));
    m.swap_total_kb = kb(mem, "SwapTotal");
    m.swap_used_kb = m.swap_total_kb.saturating_sub(kb(mem, "SwapFree"));
    m.cores = section(out, "CORES").trim().parse().unwrap_or(0);
    let mut os = section(out, "OS").lines().map(str::trim).filter(|l| !l.is_empty());
    let first = os.next().unwrap_or("").to_string();
    match os.next() {
        Some(k) => {
            m.os = first;
            m.kernel = k.to_string();
        }
        None => m.kernel = first,
    }
    for l in section(out, "DF").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() >= 6 {
            if let (Ok(size), Ok(used)) = (f[1].parse::<u64>(), f[2].parse::<u64>()) {
                m.disks.push(Disk {
                    mount: f[5..].join(" "),
                    size_kb: size,
                    used_kb: used,
                    percent: f[4].trim_end_matches('%').parse().unwrap_or(0),
                });
            }
        }
    }
    for l in section(out, "PS").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() >= 4 {
            m.top.push(Proc { pid: f[0].into(), name: f[1].into(), cpu: f[2].parse().unwrap_or(0.0), mem: f[3].parse().unwrap_or(0.0) });
        }
    }
    m.failed_units = section(out, "FAILED").lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "##STAT1\ncpu  100 0 100 800 0 0 0 0 0 0\n##STAT2\ncpu  150 0 150 900 0 0 0 0 0 0\n##LOAD\n0.52 0.40 0.30 1/200 999\n##UP\n86400.55\n##MEM\nMemTotal:        2000000 kB\nMemAvailable:    500000 kB\nSwapTotal:       1000000 kB\nSwapFree:        900000 kB\n##CORES\n2\n##OS\nUbuntu 24.04 LTS\n6.8.0-31-generic\n##DF\n/dev/vda1 40000000 10000000 28000000 27% /\n/dev/vdb1 100 50 50 50% /mnt/my data\n##PS\n  101 nginx  12.5  1.2\n  202 node 3.0 4.0\n##FAILED\nfoo.service\n";

    #[test]
    fn parses_full_sample() {
        let m = parse(SAMPLE);
        assert!((m.cpu_percent - 50.0).abs() < 0.01, "{}", m.cpu_percent); // 100 занято из 200
        assert_eq!(m.load, [0.52, 0.40, 0.30]);
        assert_eq!(m.uptime_sec, 86400);
        assert_eq!(m.mem_used_kb, 1_500_000);
        assert_eq!(m.swap_used_kb, 100_000);
        assert_eq!(m.cores, 2);
        assert_eq!(m.os, "Ubuntu 24.04 LTS");
        assert_eq!(m.kernel, "6.8.0-31-generic");
        assert_eq!(m.disks.len(), 2);
        assert_eq!(m.disks[1].mount, "/mnt/my data");
        assert_eq!(m.disks[0].percent, 27);
        assert_eq!(m.top[0].name, "nginx");
        assert_eq!(m.failed_units, vec!["foo.service"]);
    }

    #[test]
    fn empty_output_gives_defaults() {
        let m = parse("");
        assert_eq!(m.cpu_percent, 0.0);
        assert!(m.disks.is_empty());
    }

    #[test]
    fn missing_os_release_keeps_kernel() {
        let m = parse("##OS\n6.1.0\n##DF\n");
        assert_eq!(m.os, "");
        assert_eq!(m.kernel, "6.1.0");
    }
}
