//! Persistent local storage for user-uploaded custom cover images.
//! Stored under `<app_data_dir>/custom-covers/covers.json` as validated data URLs.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

const MAX_DATA_URL_BYTES: usize = 2 * 1024 * 1024; // 2 MiB per cover
const MAX_COVERS: usize = 2000;

struct Store {
    path: PathBuf,
    map: BTreeMap<String, String>,
}

static STORE: OnceLock<Result<Mutex<Store>, String>> = OnceLock::new();

fn read_map(path: &Path) -> Result<BTreeMap<String, String>, String> {
    match fs::read(path) {
        Ok(raw) => serde_json::from_slice(&raw).map_err(|_| "自定义封面索引损坏，已保留原文件".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(format!("读取自定义封面失败：{e}")),
    }
}

fn store() -> Result<std::sync::MutexGuard<'static, Store>, String> {
    STORE.get().ok_or("封面存储未初始化")?.as_ref().map_err(Clone::clone)?
        .lock().map_err(|_| "封面存储锁定失败".into())
}

fn write_map(path: &Path, map: &BTreeMap<String, String>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("无法创建封面目录：{e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string(map).map_err(|e| format!("序列化封面失败：{e}"))?;
    fs::write(&tmp, body).map_err(|e| format!("写入封面缓存失败：{e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("保存封面缓存失败：{e}"))
}

fn validate_data_url(data_url: &str) -> Result<(), String> {
    if data_url.len() > MAX_DATA_URL_BYTES {
        return Err("封面图片过大，请选择较小的图片".into());
    }
    let valid_prefix = data_url.starts_with("data:image/jpeg;base64,")
        || data_url.starts_with("data:image/png;base64,")
        || data_url.starts_with("data:image/webp;base64,")
        || data_url.starts_with("data:image/gif;base64,");
    if !valid_prefix {
        return Err("仅支持 JPG、PNG、WebP、GIF 格式的封面图片".into());
    }
    Ok(())
}

pub fn bind(app_dir: &Path) {
    let path = app_dir.join("custom-covers").join("covers.json");
    let _ = STORE.set(read_map(&path).map(|map| Mutex::new(Store { path, map })));
}

#[tauri::command]
pub fn custom_covers_list() -> Result<BTreeMap<String, String>, String> {
    Ok(store()?.map.clone())
}

#[tauri::command]
pub fn custom_cover_set(key: String, data_url: String) -> Result<(), String> {
    let key = key.trim().to_string();
    if key.is_empty() || key.len() > 256 {
        return Err("作品标识无效".into());
    }
    validate_data_url(&data_url)?;
    let mut guard = store()?;
    if !guard.map.contains_key(&key) && guard.map.len() >= MAX_COVERS {
        return Err("自定义封面数量已达上限".into());
    }
    let previous = guard.map.insert(key.clone(), data_url);
    if let Err(err) = write_map(&guard.path, &guard.map) {
        if let Some(old) = previous {
            guard.map.insert(key, old);
        } else {
            guard.map.remove(&key);
        }
        return Err(err);
    }
    Ok(())
}

#[tauri::command]
pub fn custom_cover_remove(key: String) -> Result<(), String> {
    let mut guard = store()?;
    if let Some(old) = guard.map.remove(&key) {
        if let Err(err) = write_map(&guard.path, &guard.map) {
            guard.map.insert(key, old);
            return Err(err);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_persists_custom_covers() {
        assert!(validate_data_url("data:image/jpeg;base64,AAAA").is_ok());
        assert!(validate_data_url("data:image/webp;base64,BBBB").is_ok());
        assert!(validate_data_url("data:text/html;base64,AAAA").is_err());
        assert!(validate_data_url("https://example.com/a.jpg").is_err());

        let dir = std::env::temp_dir().join(format!(
            "hghub-custom-covers-test-{}",
            std::process::id()
        ));
        let path = dir.join("covers.json");
        let mut map = BTreeMap::new();
        map.insert("fixture.covers::sample".into(), "data:image/jpeg;base64,AAAA".into());
        write_map(&path, &map).unwrap();
        let loaded = read_map(&path).unwrap();
        assert_eq!(loaded.get("fixture.covers::sample").map(String::as_str), Some("data:image/jpeg;base64,AAAA"));
        write_map(&path, &BTreeMap::new()).unwrap();
        assert!(read_map(&path).unwrap().is_empty());
        fs::write(&path, b"{").unwrap();
        assert!(read_map(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"{");
        let _ = fs::remove_dir_all(&dir);
    }
}
