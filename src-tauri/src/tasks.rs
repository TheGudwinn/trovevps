//! Очередь фоновых задач (передача файлов): состояние, прогресс, отмена.

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskInfo {
    pub id: String,
    /// "upload" | "download"
    pub kind: &'static str,
    pub title: String,
    pub server_id: String,
    /// "running" | "done" | "error" | "cancelled"
    pub state: &'static str,
    pub done: u64,
    pub total: u64,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Tasks {
    list: Mutex<Vec<TaskInfo>>,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

pub const EVENT: &str = "task:update";
const MAX_KEPT: usize = 50;

impl Tasks {
    pub fn start(&self, app: &AppHandle, kind: &'static str, title: String, server_id: String, total: u64) -> (String, Arc<AtomicBool>) {
        let id = uuid::Uuid::new_v4().to_string();
        let cancel = Arc::new(AtomicBool::new(false));
        let info = TaskInfo { id: id.clone(), kind, title, server_id, state: "running", done: 0, total, error: None };
        {
            let mut l = self.list.lock().unwrap();
            l.push(info.clone());
            if l.len() > MAX_KEPT {
                if let Some(i) = l.iter().position(|t| t.state != "running") {
                    l.remove(i);
                }
            }
        }
        self.cancels.lock().unwrap().insert(id.clone(), cancel.clone());
        let _ = app.emit(EVENT, info);
        (id, cancel)
    }

    /// Обновляет задачу и сообщает интерфейсу. Возвращает итоговое состояние.
    pub fn update(&self, app: &AppHandle, id: &str, f: impl FnOnce(&mut TaskInfo)) {
        let snapshot = {
            let mut l = self.list.lock().unwrap();
            l.iter_mut().find(|t| t.id == id).map(|t| {
                f(t);
                t.clone()
            })
        };
        if let Some(s) = snapshot {
            if s.state != "running" {
                self.cancels.lock().unwrap().remove(id);
            }
            let _ = app.emit(EVENT, s);
        }
    }

    pub fn cancel(&self, id: &str) {
        if let Some(c) = self.cancels.lock().unwrap().get(id) {
            c.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }

    pub fn list(&self) -> Vec<TaskInfo> {
        self.list.lock().unwrap().clone()
    }

    /// Убирает завершённые задачи из списка.
    pub fn clear_finished(&self) {
        self.list.lock().unwrap().retain(|t| t.state == "running");
    }
}

/// Ограничивает частоту событий прогресса.
pub struct Throttle {
    last: Mutex<Instant>,
}

impl Throttle {
    pub fn new() -> Self {
        Self { last: Mutex::new(Instant::now() - Duration::from_secs(1)) }
    }
    pub fn ready(&self) -> bool {
        let mut l = self.last.lock().unwrap();
        if l.elapsed() >= Duration::from_millis(150) {
            *l = Instant::now();
            true
        } else {
            false
        }
    }
}
