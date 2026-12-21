use std::{
    env, fs,
    io::{self, BufRead, Write},
    path::Path,
};
fn walk(
    root: &Path,
    dir: &Path,
    depth: u8,
    left: &mut usize,
    out: &mut impl Write,
) -> io::Result<()> {
    if depth > 8 || *left == 0 {
        return Ok(());
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for e in entries {
        let e = e?;
        let name = e.file_name();
        let s = name.to_str().ok_or(io::ErrorKind::InvalidData)?;
        if s.starts_with('.')
            || s.ends_with(".meta")
            || matches!(
                s,
                "node_modules"
                    | "Library"
                    | "Temp"
                    | "Logs"
                    | "obj"
                    | "bin"
                    | "Packages"
                    | "ProjectSettings"
                    | "UserSettings"
                    | "Build"
                    | "Builds"
                    | "Binaries"
                    | "Intermediate"
                    | "Saved"
                    | "DerivedDataCache"
            )
        {
            continue;
        }
        let p = e.path();
        if e.file_type()?.is_dir() {
            walk(root, &p, depth + 1, left, out)?
        } else {
            let rel = p
                .strip_prefix(root)
                .unwrap()
                .to_str()
                .ok_or(io::ErrorKind::InvalidData)?;
            write!(out, "{}\0", rel.replace(std::path::MAIN_SEPARATOR, "/"))?;
            *left -= 1;
        }
        if *left == 0 {
            break;
        }
    }
    Ok(())
}
fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let folder = args.next().expect("folder");
    if folder == "--worker" {
        let mut out = io::BufWriter::new(io::stdout().lock());
        for line in io::stdin().lock().lines() {
            let line = line?;
            let (limit, path) = line.split_once('\0').ok_or(io::ErrorKind::InvalidInput)?;
            let mut left = limit.parse().map_err(|_| io::ErrorKind::InvalidInput)?;
            let root = Path::new(path);
            walk(root, root, 0, &mut left, &mut out)?;
            out.write_all(b"OK\n")?;
            out.flush()?;
        }
        return Ok(());
    }
    let root = Path::new(&folder);
    let mut max = args
        .next()
        .map_or(3000, |v| v.to_str().unwrap().parse().unwrap());
    let mut out = io::BufWriter::new(io::stdout().lock());
    walk(root, root, 0, &mut max, &mut out)?;
    out.flush()
}

#[test]
fn benchmark_scan() {
    let root = Path::new("app");
    assert!(root.is_dir());
    let mut samples = Vec::new();
    for _ in 0..11 {
        let start = std::time::Instant::now();
        let mut output = Vec::new();
        let mut limit = 3000;
        walk(root, root, 0, &mut limit, &mut output).unwrap();
        samples.push(start.elapsed());
        assert!(!output.is_empty());
    }
    samples.sort();
    println!("Rust scan median {:?}", samples[5]);
}
