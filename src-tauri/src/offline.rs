//! User-requested episode downloads for HPP plugins. One worker, private storage, no background prefetch.
use crate::plugins::PluginHost;
use axum::{
    body::Body,
    extract::{Path as AxumPath, State as AxumState},
    http::{HeaderMap, HeaderValue, Response, StatusCode},
    routing::get,
    Router,
};
use futures_util::StreamExt;
use hghub_hpp::{media::PlaybackSelection, PluginManager};
use m3u8_rs::{KeyMethod, Playlist};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::{Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::State;
use tokio::{io::AsyncReadExt, sync::OnceCell};
use tokio_util::io::ReaderStream;

const LIMIT: u64 = 10 * 1024 * 1024 * 1024;
const FILE_LIMIT: u64 = 1024 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub key: String,
    pub plugin_id: String,
    pub plugin_name: String,
    pub media_id: String,
    pub playlist_id: Option<String>,
    pub episode_id: String,
    pub episode_label: String,
    pub episode_index: i64,
    pub title: String,
    pub status: String,
    pub completed: usize,
    pub total: usize,
    pub bytes: u64,
    pub error: Option<String>,
    pub format: String,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub server_id: Option<String>,
    #[serde(default)]
    pub stream_index: usize,
    #[serde(default)]
    pub resolver_id: Option<String>,
    #[serde(default)]
    pub resolver_host: Option<String>,
    #[serde(default)]
    pub resolver_stream_index: usize,
    #[serde(default)]
    pub resolver_servers: BTreeMap<String, String>,
    #[serde(default)]
    attempt: u64,
    file: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEpisode {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub index: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueRequest {
    pub plugin_id: String,
    pub plugin_name: String,
    pub media_id: String,
    pub playlist_id: Option<String>,
    pub title: String,
    pub episodes: Vec<QueueEpisode>,
    #[serde(default)]
    pub server_id: Option<String>,
    #[serde(default)]
    pub stream_index: usize,
    #[serde(default)]
    pub resolver_id: Option<String>,
    #[serde(default)]
    pub resolver_host: Option<String>,
    #[serde(default)]
    pub resolver_stream_index: usize,
    #[serde(default)]
    pub resolver_servers: BTreeMap<String, String>,
}

struct Inner {
    root: PathBuf,
    jobs: Mutex<Vec<Job>>,
    running: AtomicBool,
    base_url: OnceCell<String>,
}

#[derive(Clone)]
pub struct Offline(Arc<Inner>);

fn io_error(_: std::io::Error) -> String {
    "缓存文件读写失败，请检查磁盘空间和权限".into()
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn make_key(plugin_id: &str, media_id: &str, playlist_id: Option<&str>, episode_id: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(plugin_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(media_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(playlist_id.unwrap_or("").as_bytes());
    hasher.update(b"\0");
    hasher.update(episode_id.as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(24);
    for byte in &digest[..12] {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn size_of(path: &Path) -> u64 {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => size_of(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

fn private_directory(path: &Path) -> Result<(), String> {
    fs::create_dir_all(path).map_err(io_error)?;
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(output) = std::process::Command::new("whoami.exe")
            .args(["/user", "/fo", "csv", "/nh"])
            .creation_flags(0x0800_0000)
            .output()
        {
            let text = String::from_utf8_lossy(&output.stdout);
            let sid = text.trim().split(',').next_back().unwrap_or("").trim_matches('"');
            if sid.starts_with("S-1-") {
                let grant = format!("*{sid}:(OI)(CI)F");
                let _ = std::process::Command::new("icacls.exe")
                    .arg(path)
                    .args(["/inheritance:r", "/grant:r", &grant, "*S-1-5-18:(OI)(CI)F", "/q"])
                    .creation_flags(0x0800_0000)
                    .output();
            }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(io_error)?;
    }
    Ok(())
}

fn loopback_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "无法初始化缓存下载器".to_string())
}

fn delete_path(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    #[cfg(desktop)]
    {
        trash::delete(path).map_err(|_| "移入回收站失败，缓存仍然保留".to_string())
    }
    #[cfg(mobile)]
    {
        fs::remove_dir_all(path).map_err(io_error)
    }
}

impl Offline {
    pub fn open(root: PathBuf) -> Result<Self, String> {
        private_directory(&root)?;
        let index = root.join("index.json");
        let mut jobs: Vec<Job> = if index.exists() {
            serde_json::from_slice(&fs::read(&index).map_err(io_error)?)
                .map_err(|_| "离线缓存索引损坏，请保留缓存目录后检查".to_string())?
        } else {
            Vec::new()
        };
        for job in &mut jobs {
            if !valid_key(&job.key) {
                return Err("离线缓存索引无效".into());
            }
            // Older indexes tagged interrupted work as cancelled with this exact diagnostic.
            let legacy_interrupt = job.status == "cancelled"
                && job.error.as_deref() == Some("上次缓存被中断，可重新加入队列");
            if matches!(job.status.as_str(), "queued" | "downloading") || legacy_interrupt {
                job.status = "interrupted".into();
                job.error = None;
            }
            if job.status == "ready" && (job.file.is_empty() || !root.join(&job.key).join(&job.file).is_file()) {
                job.status = "failed".into();
                job.error = Some("缓存文件缺失，请重新缓存".into());
            }
        }
        let state = Self(Arc::new(Inner {
            root,
            jobs: Mutex::new(jobs),
            running: AtomicBool::new(false),
            base_url: OnceCell::new(),
        }));
        state.persist()?;
        Ok(state)
    }

    pub async fn ensure_server(&self) -> Result<String, String> {
        let state = self.clone();
        self.0
            .base_url
            .get_or_try_init(|| async move {
                let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
                    .await
                    .map_err(|_| "无法启动本地离线媒体服务".to_string())?;
                let addr = listener
                    .local_addr()
                    .map_err(|_| "无法获取离线服务端口".to_string())?;
                let router = Router::new()
                    .route("/offline/:key/:file", get(serve_offline).options(preflight))
                    .with_state(state);
                tokio::spawn(async move {
                    let _ = axum::serve(listener, router).await;
                });
                Ok::<_, String>(format!("http://127.0.0.1:{}", addr.port()))
            })
            .await
            .cloned()
    }

    fn persist_locked(&self, jobs: &[Job]) -> Result<(), String> {
        let data = serde_json::to_vec(jobs).map_err(|_| "无法保存缓存索引".to_string())?;
        fs::write(self.0.root.join("index.tmp"), data).map_err(io_error)?;
        fs::rename(self.0.root.join("index.tmp"), self.0.root.join("index.json")).map_err(io_error)
    }

    fn persist(&self) -> Result<(), String> {
        self.persist_locked(&self.0.jobs.lock().unwrap())
    }

    fn update(&self, target: &Job, change: impl FnOnce(&mut Job)) {
        if let Some(job) = self
            .0
            .jobs
            .lock()
            .unwrap()
            .iter_mut()
            .find(|j| j.key == target.key && j.attempt == target.attempt)
        {
            change(job);
        }
    }

    fn ensure_active(&self, target: &Job) -> Result<(), String> {
        let jobs = self.0.jobs.lock().unwrap();
        match jobs.iter().find(|j| j.key == target.key && j.attempt == target.attempt) {
            Some(job) if job.status == "downloading" => Ok(()),
            _ => Err("缓存已取消".into()),
        }
    }

    fn start(&self, manager: Arc<PluginManager>) {
        if self
            .0
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return;
        }
        let offline = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let next = {
                    let mut jobs = offline.0.jobs.lock().unwrap();
                    let next = jobs.iter_mut().find(|j| j.status == "queued").map(|j| {
                        j.status = "downloading".into();
                        j.error = None;
                        j.completed = 0;
                        j.total = 0;
                        j.bytes = 0;
                        j.clone()
                    });
                    if next.is_some() {
                        let _ = offline.persist_locked(&jobs);
                    }
                    next
                };
                let Some(job) = next else {
                    offline.0.running.store(false, Ordering::SeqCst);
                    if offline
                        .0
                        .jobs
                        .lock()
                        .unwrap()
                        .iter()
                        .any(|j| j.status == "queued")
                        && offline
                            .0
                            .running
                            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                            .is_ok()
                    {
                        continue;
                    }
                    break;
                };
                let outcome = offline.download(&manager, &job).await;
                let mut jobs = offline.0.jobs.lock().unwrap();
                if let Some(current) = jobs
                    .iter_mut()
                    .find(|j| j.key == job.key && j.attempt == job.attempt)
                {
                    match outcome {
                        Ok((file, format)) if current.status == "downloading" => {
                            current.file = file;
                            current.format = format;
                            current.status = "ready".into();
                            current.error = None;
                        }
                        Err(error) if current.status == "downloading" => {
                            current.status = "failed".into();
                            current.error = Some(error);
                        }
                        _ => {}
                    }
                }
                let _ = offline.persist_locked(&jobs);
            }
        });
    }

    async fn download(&self, manager: &Arc<PluginManager>, job: &Job) -> Result<(String, String), String> {
        let dir = self.0.root.join(&job.key);
        if dir.exists() {
            fs::remove_dir_all(&dir).map_err(io_error)?;
        }
        private_directory(&dir)?;

        let mut args = json!({
            "mediaId": job.media_id,
            "episodeId": job.episode_id,
            "reason": "play",
        });
        if let Some(playlist_id) = &job.playlist_id {
            args["playlistId"] = json!(playlist_id);
        }
        if let Some(server_id) = &job.server_id {
            args["serverId"] = json!(server_id);
        }
        let selection = PlaybackSelection {
            stream_index: job.stream_index,
            resolver_id: job.resolver_id.clone(),
            resolver_host: job.resolver_host.clone(),
            resolver_servers: job.resolver_servers.clone(),
            resolver_stream_index: job.resolver_stream_index,
        };
        let request_id = format!("offline-{}-{}", job.key, job.attempt);
        let prepared = manager
            .prepare_media_selected(&job.plugin_id, args, selection, request_id)
            .await
            .map_err(|e| e.message)?;

        let session_id = prepared.session_id.clone();
        let format = prepared.format.clone();
        let source_url = prepared.url.clone();

        let result = self.cache_source(job, &source_url, &format).await;
        let _ = hghub_hpp::ipc::dispatch(
            manager,
            "media.release".into(),
            json!({ "sessionId": session_id }),
        )
        .await;
        result
    }

    async fn transfer(
        &self,
        client: &reqwest::Client,
        job: &Job,
        url: &str,
        name: &str,
        used: &mut u64,
    ) -> Result<u64, String> {
        self.ensure_active(job)?;
        let response = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("下载失败：{e}"))?;
        if response.status() != StatusCode::OK {
            return Err(format!("媒体下载返回 HTTP {}", response.status().as_u16()));
        }
        let target = self.0.root.join(&job.key).join(name);
        let temp = self.0.root.join(&job.key).join(format!("{name}.part"));
        let mut file = fs::File::create(&temp).map_err(io_error)?;
        let mut written = 0u64;
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            self.ensure_active(job)?;
            let data = chunk.map_err(|e| format!("下载中断：{e}"))?;
            written += data.len() as u64;
            *used += data.len() as u64;
            if written > FILE_LIMIT {
                drop(file);
                let _ = fs::remove_file(&temp);
                return Err("单个缓存文件超过 1 GB 上限".into());
            }
            if *used > LIMIT {
                drop(file);
                let _ = fs::remove_file(&temp);
                return Err("离线缓存已达到 10 GB 上限，请清理后再缓存".into());
            }
            file.write_all(&data).map_err(io_error)?;
            self.update(job, |j| j.bytes += data.len() as u64);
        }
        if written == 0 {
            return Err("缓存文件为空，请重新缓存".into());
        }
        file.flush().map_err(io_error)?;
        drop(file);
        fs::rename(&temp, &target).map_err(io_error)?;
        Ok(written)
    }

    async fn cache_source(&self, job: &Job, url: &str, hinted_format: &str) -> Result<(String, String), String> {
        let client = loopback_client()?;
        let mut used = size_of(&self.0.root);
        let is_hls = hinted_format == "hls" || url.to_ascii_lowercase().contains(".m3u8");
        if !is_hls {
            self.update(job, |j| j.total = 1);
            self.transfer(&client, job, url, "video.mp4", &mut used).await?;
            self.update(job, |j| j.completed = 1);
            return Ok(("video.mp4".into(), "progressive".into()));
        }

        let mut source = url.to_string();
        let mut playlist = None;
        for _ in 0..4 {
            self.ensure_active(job)?;
            let response = client
                .get(&source)
                .send()
                .await
                .map_err(|e| format!("读取播放列表失败：{e}"))?;
            if !response.status().is_success() {
                return Err(format!("播放列表返回 HTTP {}", response.status().as_u16()));
            }
            let bytes = response
                .bytes()
                .await
                .map_err(|e| format!("读取播放列表失败：{e}"))?;
            if bytes.len() > 8 * 1024 * 1024 {
                return Err("播放列表过大，暂不支持离线缓存".into());
            }
            match m3u8_rs::parse_playlist_res(&bytes).map_err(|_| "播放列表解析失败".to_string())? {
                Playlist::MasterPlaylist(master) => {
                    let variant = master
                        .variants
                        .iter()
                        .max_by_key(|v| v.bandwidth)
                        .ok_or("播放列表没有可用清晰度")?;
                    source = resolve(&source, &variant.uri)?;
                }
                Playlist::MediaPlaylist(media) => {
                    playlist = Some(media);
                    break;
                }
            }
        }
        let mut playlist = playlist.ok_or("播放列表嵌套过深")?;
        if !playlist.end_list || playlist.segments.is_empty() || playlist.segments.len() > 10000 {
            return Err("仅支持完整的点播剧集缓存".into());
        }
        self.update(job, |j| j.total = playlist.segments.len());
        let mut resources: HashMap<String, String> = HashMap::new();
        for (index, segment) in playlist.segments.iter_mut().enumerate() {
            self.ensure_active(job)?;
            if segment.byte_range.is_some()
                || segment.map.as_ref().is_some_and(|m| m.byte_range.is_some())
            {
                return Err("此视频使用字节范围分片，暂不支持离线缓存".into());
            }
            if let Some(key) = &mut segment.key {
                if !matches!(key.method, KeyMethod::None | KeyMethod::AES128)
                    || key.keyformat.as_deref().is_some_and(|s| s != "identity")
                {
                    return Err("此视频的加密格式不支持离线缓存".into());
                }
                if let Some(uri) = &mut key.uri {
                    let absolute = resolve(&source, uri)?;
                    let name = if let Some(name) = resources.get(&absolute) {
                        name.clone()
                    } else {
                        let name = format!("key-{}.key", resources.len());
                        self.transfer(&client, job, &absolute, &name, &mut used).await?;
                        if fs::metadata(self.0.root.join(&job.key).join(&name))
                            .map_err(io_error)?
                            .len()
                            != 16
                        {
                            return Err("视频密钥不完整".into());
                        }
                        resources.insert(absolute, name.clone());
                        name
                    };
                    // Relative URI stays valid across app restarts regardless of loopback port.
                    *uri = name;
                }
            }
            if let Some(map) = &mut segment.map {
                let absolute = resolve(&source, &map.uri)?;
                let name = if let Some(name) = resources.get(&absolute) {
                    name.clone()
                } else {
                    let name = format!("init-{}.mp4", resources.len());
                    self.transfer(&client, job, &absolute, &name, &mut used).await?;
                    resources.insert(absolute, name.clone());
                    name
                };
                map.uri = name;
            }
            let name = format!("segment-{index}.ts");
            self.transfer(&client, job, &resolve(&source, &segment.uri)?, &name, &mut used)
                .await?;
            segment.uri = name;
            self.update(job, |j| j.completed = index + 1);
        }
        self.ensure_active(job)?;
        let mut bytes = Vec::new();
        playlist.write_to(&mut bytes).map_err(io_error)?;
        fs::write(self.0.root.join(&job.key).join("index.m3u8"), bytes).map_err(io_error)?;
        Ok(("index.m3u8".into(), "hls".into()))
    }

    pub fn read_file(&self, key: &str, name: &str, range: Option<&str>) -> Result<Response<Body>, String> {
        if !valid_key(key)
            || name.contains("..")
            || !name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
        {
            return Err("缓存路径无效".into());
        }
        {
            let jobs = self.0.jobs.lock().unwrap();
            if !jobs.iter().any(|j| j.key == key && j.status == "ready") {
                return Err("缓存尚未完成".into());
            }
        }
        let root = self.0.root.canonicalize().map_err(io_error)?;
        let path = self.0.root.join(key).join(name).canonicalize().map_err(io_error)?;
        if !path.starts_with(&root) {
            return Err("缓存路径无效".into());
        }
        let mut file = fs::File::open(&path).map_err(io_error)?;
        let length = file.metadata().map_err(io_error)?.len();
        let Ok((start, end, partial)) = byte_range(range, length) else {
            return Ok(Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header("Content-Range", format!("bytes */{length}"))
                .header("Accept-Ranges", "bytes")
                .header("Access-Control-Allow-Origin", "*")
                .body(Body::empty()).unwrap());
        };
        file.seek(SeekFrom::Start(start)).map_err(io_error)?;
        let size = end - start + 1;
        let stream = ReaderStream::new(tokio::fs::File::from_std(file).take(size));
        let kind = match path.extension().and_then(|e| e.to_str()) {
            Some("m3u8") => "application/vnd.apple.mpegurl",
            Some("mp4") => "video/mp4",
            Some("ts") => "video/mp2t",
            _ => "application/octet-stream",
        };
        let mut response = Response::builder()
            .status(if partial { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK })
            .header("Content-Type", kind)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
            .header("Accept-Ranges", "bytes")
            .header("Content-Length", size)
            .header("Cache-Control", "no-store");
        if partial {
            response = response.header("Content-Range", format!("bytes {start}-{end}/{length}"));
        }
        response.body(Body::from_stream(stream)).map_err(|_| "无法读取缓存".into())
    }
}

async fn preflight() -> Response<Body> {
    let mut r = Response::builder().status(StatusCode::NO_CONTENT).body(Body::empty()).unwrap();
    for (k, v) in [
        ("access-control-allow-origin", "*"),
        ("access-control-allow-methods", "GET, HEAD, OPTIONS"),
        ("access-control-allow-headers", "Range, If-Range"),
    ] {
        r.headers_mut().insert(k, HeaderValue::from_static(v));
    }
    r
}

async fn serve_offline(
    AxumState(offline): AxumState<Offline>,
    AxumPath((key, file)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response<Body> {
    let range = headers.get("range").and_then(|v| v.to_str().ok());
    offline.read_file(&key, &file, range).unwrap_or_else(|_| {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header("Access-Control-Allow-Origin", "*")
            .body(Body::empty())
            .unwrap()
    })
}

fn resolve(base: &str, target: &str) -> Result<String, String> {
    let url = url::Url::parse(base)
        .and_then(|b| b.join(target))
        .map_err(|_| "媒体地址无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("不支持的媒体协议".into());
    }
    Ok(url.to_string())
}

fn byte_range(range: Option<&str>, length: u64) -> Result<(u64, u64, bool), String> {
    if length == 0 {
        return Err("缓存为空".into());
    }
    let Some(range) = range else {
        return Ok((0, length - 1, false));
    };
    let (start, end) = range
        .strip_prefix("bytes=")
        .and_then(|s| s.split_once('-'))
        .ok_or("无效的 Range")?;
    let (start, end) = if start.is_empty() {
        let suffix = end.parse::<u64>().map_err(|_| "无效的 Range")?;
        (length.saturating_sub(suffix), length - 1)
    } else {
        let start = start.parse::<u64>().map_err(|_| "无效的 Range")?;
        if start >= length {
            return Err("Range 越界".into());
        }
        let end = if end.is_empty() {
            length - 1
        } else {
            end.parse::<u64>().map_err(|_| "无效的 Range")?.min(length - 1)
        };
        (start, end)
    };
    if start > end || start >= length {
        return Err("Range 越界".into());
    }
    Ok((start, end, true))
}

#[tauri::command]
pub async fn offline_queue(
    app: tauri::AppHandle,
    host: State<'_, PluginHost>,
    offline: State<'_, Result<Offline, String>>,
    request: QueueRequest,
) -> Result<usize, String> {
    if request.plugin_id.trim().is_empty()
        || request.media_id.trim().is_empty()
        || request.episodes.is_empty()
        || request.episodes.len() > 500
    {
        return Err("请选择 1–500 集进行离线缓存".into());
    }
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let manager = host.manager(&app).await.map_err(|e| e.message)?;
    let mut jobs = offline.0.jobs.lock().unwrap();
    let mut count = 0usize;
    let stamp = now_ms();
    for ep in request.episodes {
        if ep.id.trim().is_empty() {
            continue;
        }
        let key = make_key(
            &request.plugin_id,
            &request.media_id,
            request.playlist_id.as_deref(),
            &ep.id,
        );
        if jobs
            .iter()
            .any(|j| j.key == key && matches!(j.status.as_str(), "queued" | "downloading" | "ready"))
        {
            continue;
        }
        let attempt = jobs
            .iter()
            .find(|j| j.key == key)
            .map(|j| j.attempt + 1)
            .unwrap_or(1);
        jobs.retain(|j| j.key != key);
        jobs.push(Job {
            key,
            plugin_id: request.plugin_id.clone(),
            plugin_name: request.plugin_name.clone(),
            media_id: request.media_id.clone(),
            playlist_id: request.playlist_id.clone(),
            episode_id: ep.id,
            episode_label: if ep.label.trim().is_empty() {
                format!("第 {} 集", ep.index.max(1))
            } else {
                ep.label
            },
            episode_index: ep.index,
            title: request.title.clone(),
            status: "queued".into(),
            completed: 0,
            total: 0,
            bytes: 0,
            error: None,
            format: String::new(),
            created_at: stamp,
            server_id: request.server_id.clone(),
            stream_index: request.stream_index,
            resolver_id: request.resolver_id.clone(),
            resolver_host: request.resolver_host.clone(),
            resolver_stream_index: request.resolver_stream_index,
            resolver_servers: request.resolver_servers.clone(),
            attempt,
            file: String::new(),
        });
        count += 1;
    }
    offline.persist_locked(&jobs)?;
    drop(jobs);
    if count > 0 {
        offline.start(manager);
    }
    Ok(count)
}

#[tauri::command]
pub async fn offline_retry(
    app: tauri::AppHandle,
    host: State<'_, PluginHost>,
    offline: State<'_, Result<Offline, String>>,
    key: String,
) -> Result<(), String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let manager = host.manager(&app).await.map_err(|e| e.message)?;
    {
        let mut jobs = offline.0.jobs.lock().unwrap();
        let job = jobs.iter_mut().find(|j| j.key == key).ok_or("缓存不存在")?;
        if matches!(job.status.as_str(), "queued" | "downloading" | "ready") {
            return Ok(());
        }
        job.attempt += 1;
        job.status = "queued".into();
        job.error = None;
        job.completed = 0;
        job.total = 0;
        job.bytes = 0;
        offline.persist_locked(&jobs)?;
    }
    offline.start(manager);
    Ok(())
}

#[tauri::command]
pub async fn offline_list(offline: State<'_, Result<Offline, String>>) -> Result<Value, String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let items = offline.0.jobs.lock().unwrap().clone();
    Ok(json!({
        "items": items,
        "used": size_of(&offline.0.root),
        "limit": LIMIT,
    }))
}

#[tauri::command]
pub async fn offline_cancel(offline: State<'_, Result<Offline, String>>, key: String) -> Result<(), String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let mut jobs = offline.0.jobs.lock().unwrap();
    let job = jobs.iter_mut().find(|j| j.key == key).ok_or("缓存不存在")?;
    if matches!(job.status.as_str(), "queued" | "downloading") {
        job.status = "cancelled".into();
    }
    offline.persist_locked(&jobs)
}

#[tauri::command]
pub async fn offline_remove(offline: State<'_, Result<Offline, String>>, key: String) -> Result<(), String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let mut jobs = offline.0.jobs.lock().unwrap();
    let job = jobs.iter().find(|j| j.key == key).ok_or("缓存不存在")?;
    if matches!(job.status.as_str(), "queued" | "downloading")
        || (offline.0.running.load(Ordering::SeqCst) && job.status == "cancelled")
    {
        return Err("请等当前下载结束后再删除缓存".into());
    }
    let path = offline.0.root.join(&key);
    delete_path(&path)?;
    jobs.retain(|j| j.key != key);
    offline.persist_locked(&jobs)
}

#[tauri::command]
pub async fn offline_open_folder(
    offline: State<'_, Result<Offline, String>>,
    key: Option<String>,
) -> Result<(), String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let path = match key.as_deref() {
        Some(key) => {
            let jobs = offline.0.jobs.lock().unwrap();
            let job = jobs.iter().find(|job| job.key == key).ok_or("缓存不存在")?;
            offline.0.root.join(&job.key)
        }
        None => offline.0.root.clone(),
    };
    if !path.is_dir() {
        return Err("该集尚未创建缓存文件夹，请开始缓存后再打开".into());
    }
    let root = offline.0.root.canonicalize().map_err(io_error)?;
    let target = path.canonicalize().map_err(io_error)?;
    if !target.starts_with(&root) {
        return Err("缓存路径无效".into());
    }
    #[cfg(target_os = "windows")]
    let mut command = std::process::Command::new("explorer.exe");
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(all(desktop, unix, not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    #[cfg(desktop)]
    return command
        .arg(&path)
        .spawn()
        .map(|_| ())
        .map_err(|_| "无法打开缓存文件夹".into());
    #[cfg(mobile)]
    Err("当前平台不支持打开资源管理器".into())
}

fn playback_group(jobs: &[Job], key: &str) -> Result<(Job, Vec<Job>), String> {
    let job = jobs
        .iter()
        .find(|j| j.key == key && j.status == "ready")
        .cloned()
        .ok_or("该集缓存尚未完成")?;
    let mut siblings: Vec<Job> = jobs
        .iter()
        .filter(|j| {
            j.status == "ready"
                && j.plugin_id == job.plugin_id
                && j.media_id == job.media_id
                && j.playlist_id == job.playlist_id
        })
        .cloned()
        .collect();
    siblings.sort_by_key(|j| (j.episode_index, j.created_at));
    Ok((job, siblings))
}

#[tauri::command]
pub async fn offline_play(offline: State<'_, Result<Offline, String>>, key: String) -> Result<Value, String> {
    let offline = offline.inner().as_ref().map_err(Clone::clone)?;
    let (job, siblings) = playback_group(&offline.0.jobs.lock().unwrap(), &key)?;
    let base = offline.ensure_server().await?;
    let format = if job.format == "hls" || job.file.ends_with(".m3u8") {
        "hls"
    } else {
        "progressive"
    };
    Ok(json!({
        "job": job,
        "siblings": siblings,
        "media": {
            "sessionId": format!("offline:{}", job.key),
            "version": 1,
            "url": format!("{base}/offline/{}/{}", job.key, job.file),
            "format": format,
            "providerId": "offline",
            "playback": {},
            "choices": {
                "source": { "servers": [], "streams": [], "streamIndex": 0 },
                "resolver": null,
                "resolverRoute": null,
                "external": null
            }
        }
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_server() -> (String, std::sync::mpsc::Sender<()>) {
        use std::{io::Read, net::TcpListener};
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (stop, receive) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            while matches!(receive.try_recv(), Err(std::sync::mpsc::TryRecvError::Empty)) {
                match listener.accept() {
                    Ok((mut socket, _)) => {
                        let _ = socket.set_nonblocking(false);
                        socket
                            .set_read_timeout(Some(std::time::Duration::from_secs(2)))
                            .unwrap();
                        let mut request = [0; 4096];
                        let n = socket.read(&mut request).unwrap_or(0);
                        let text = String::from_utf8_lossy(&request[..n]);
                        let target = text
                            .split_whitespace()
                            .nth(1)
                            .unwrap_or("")
                            .split('?')
                            .next()
                            .unwrap_or("");
                        let body: &[u8] = match target {
                            "/master.m3u8" => b"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmedia/list.m3u8\n",
                            "/media/list.m3u8" => b"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-KEY:METHOD=AES-128,URI=\"../key\",IV=0x00000000000000000000000000000001\n#EXTINF:1,\npart0.ts\n#EXTINF:1,\npart1.ts\n#EXT-X-ENDLIST\n",
                            "/bad.m3u8" => b"#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nmissing.ts\n#EXT-X-ENDLIST\n",
                            "/key" => b"0123456789abcdef",
                            "/media/part0.ts" => b"synthetic-segment-zero",
                            "/media/part1.ts" => b"synthetic-segment-one",
                            "/movie.mp4" => b"synthetic-mp4-content",
                            _ => b"",
                        };
                        let status = if target == "/empty.mp4" { "200 OK" } else if body.is_empty() { "404 Not Found" } else { "200 OK" };
                        let header = format!(
                            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = socket.write_all(header.as_bytes());
                        let _ = socket.write_all(body);
                    }
                    Err(_) => std::thread::sleep(std::time::Duration::from_millis(3)),
                }
            }
        });
        (base, stop)
    }

    fn fixture_store() -> (Offline, Job) {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let nonce = now_ms();
        let root = std::env::temp_dir().join(format!(
            "hghub-offline-test-{nonce}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let offline = Offline::open(root).unwrap();
        let key = make_key("fixture.plugin", "media-1", Some("main"), "ep-1");
        let job = Job {
            key: key.clone(),
            plugin_id: "fixture.plugin".into(),
            plugin_name: "测试来源".into(),
            media_id: "media-1".into(),
            playlist_id: Some("main".into()),
            episode_id: "ep-1".into(),
            episode_label: "第 1 集".into(),
            episode_index: 1,
            title: "Synthetic test".into(),
            status: "downloading".into(),
            completed: 0,
            total: 0,
            bytes: 0,
            error: None,
            format: String::new(),
            created_at: nonce,
            server_id: None,
            stream_index: 0,
            resolver_id: None,
            resolver_host: None,
            resolver_stream_index: 0,
            resolver_servers: BTreeMap::new(),
            attempt: 1,
            file: String::new(),
        };
        offline.0.jobs.lock().unwrap().push(job.clone());
        fs::create_dir_all(offline.0.root.join(&job.key)).unwrap();
        (offline, job)
    }

    #[tokio::test]
    async fn hls_cache_is_local_complete_and_persistent() {
        let (base, stop) = fixture_server();
        let (offline, job) = fixture_store();
        let (file, format) = offline
            .cache_source(&job, &format!("{base}/master.m3u8?token=synthetic"), "hls")
            .await
            .unwrap();
        assert_eq!(file, "index.m3u8");
        assert_eq!(format, "hls");
        offline.update(&job, |j| {
            j.file = file;
            j.format = format;
            j.status = "ready".into();
        });
        offline.persist().unwrap();

        let manifest = fs::read_to_string(offline.0.root.join(&job.key).join("index.m3u8")).unwrap();
        assert!(!manifest.contains(&base));
        assert!(manifest.contains("segment-1.ts"));
        assert!(manifest.contains("key-0.key"));

        let resp = offline.read_file(&job.key, "segment-0.ts", Some("bytes=0-8")).unwrap();
        assert_eq!(resp.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(resp.headers()["content-range"], "bytes 0-8/22");
        let bytes = axum::body::to_bytes(resp.into_body(), 9).await.unwrap();
        assert_eq!(&bytes[..], b"synthetic");
        let invalid = offline.read_file(&job.key, "segment-0.ts", Some("bytes=999-")).unwrap();
        assert_eq!(invalid.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert!(offline.read_file(&job.key, "../index.json", None).is_err());

        let url = format!("{}/offline/{}/segment-0.ts", offline.ensure_server().await.unwrap(), job.key);
        let http = loopback_client().unwrap();
        let head = http.head(&url).send().await.unwrap();
        assert_eq!(head.status(), StatusCode::OK);
        assert_eq!(head.headers()["content-length"], "22");
        assert!(head.bytes().await.unwrap().is_empty());
        let get = http.get(&url).header("Range", "bytes=-4").send().await.unwrap();
        assert_eq!(get.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(&get.bytes().await.unwrap()[..], b"zero");

        let mut ready = job.clone();
        ready.status = "ready".into();
        let other = Job { key: "other".into(), playlist_id: Some("dub".into()), ..ready.clone() };
        let later = Job { key: "later".into(), episode_index: 2, ..ready.clone() };
        let (_, queue) = playback_group(&[other, later, ready], &job.key).unwrap();
        assert_eq!(queue.len(), 2);
        assert_eq!(queue[0].key, job.key);
        assert_eq!(queue[1].key, "later");

        stop.send(()).unwrap();
        let reopened = Offline::open(offline.0.root.clone()).unwrap();
        assert!(reopened.read_file(&job.key, "segment-1.ts", None).is_ok());
        let index = fs::read_to_string(offline.0.root.join("index.json")).unwrap();
        assert!(!index.contains(&base));
        fs::remove_dir_all(&offline.0.root).unwrap();
    }

    #[tokio::test]
    async fn failure_cancel_and_retry_do_not_publish_partial_media() {
        let (base, stop) = fixture_server();
        let (offline, job) = fixture_store();
        assert!(offline.cache_source(&job, &format!("{base}/empty.mp4"), "progressive").await.is_err());
        assert!(offline
            .cache_source(&job, &format!("{base}/bad.m3u8"), "hls")
            .await
            .is_err());
        assert!(offline.read_file(&job.key, "segment-0.ts", None).is_err());
        offline.update(&job, |j| j.status = "cancelled".into());
        assert!(offline
            .cache_source(&job, &format!("{base}/master.m3u8"), "hls")
            .await
            .is_err());
        offline.update(&job, |j| {
            j.attempt = 2;
            j.status = "queued".into();
        });
        offline.update(&job, |j| j.status = "ready".into());
        assert_eq!(offline.0.jobs.lock().unwrap()[0].status, "queued");
        offline.persist().unwrap();
        let reopened = Offline::open(offline.0.root.clone()).unwrap();
        assert_eq!(reopened.0.jobs.lock().unwrap()[0].status, "interrupted");
        stop.send(()).unwrap();
        fs::remove_dir_all(&offline.0.root).unwrap();
    }

    #[test]
    fn reopen_distinguishes_interrupted_jobs_from_user_cancellation() {
        let (offline, job) = fixture_store();
        {
            let mut items = offline.0.jobs.lock().unwrap();
            items.push(Job {
                key: "legacy".into(),
                status: "cancelled".into(),
                error: Some("上次缓存被中断，可重新加入队列".into()),
                ..job.clone()
            });
            for (key, state) in [("next-item", "queued"), ("stopped", "cancelled")] {
                items.push(Job { key: key.to_owned(), status: state.to_owned(), ..job.clone() });
            }
        }
        offline.persist().unwrap();
        let reopened = Offline::open(offline.0.root.clone()).unwrap();
        let statuses: Vec<_> = reopened.0.jobs.lock().unwrap().iter().map(|j| j.status.clone()).collect();
        assert_eq!(statuses, ["interrupted", "interrupted", "interrupted", "cancelled"]);
        fs::remove_dir_all(&offline.0.root).unwrap();
    }

    #[test]
    fn ranges_and_paths() {
        assert_eq!(byte_range(Some("bytes=1-"), 10_000_000).unwrap(), (1, 9_999_999, true));
        assert_eq!(byte_range(Some("bytes=2-5"), 10).unwrap(), (2, 5, true));
        assert_eq!(byte_range(Some("bytes=-3"), 10).unwrap(), (7, 9, true));
        assert!(byte_range(Some("bytes=10-11"), 10).is_err());
        assert!(resolve("https://example.test/a/master.m3u8", "file:///private").is_err());
        assert_eq!(
            resolve("https://example.test/a/master.m3u8", "../b/part.ts").unwrap(),
            "https://example.test/b/part.ts"
        );
    }
}
