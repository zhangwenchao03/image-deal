use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};

pub struct AppState {
    pub cancel_flag: Arc<AtomicBool>,
    pub batch_running: Arc<AtomicBool>,
    pub initial_open_paths: Mutex<Vec<String>>,
}

impl AppState {
    pub fn new(initial_open_paths: Vec<String>) -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
            batch_running: Arc::new(AtomicBool::new(false)),
            initial_open_paths: Mutex::new(initial_open_paths),
        }
    }

    pub fn request_cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }

    pub fn reset_cancel(&self) {
        self.cancel_flag.store(false, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel_flag.load(Ordering::SeqCst)
    }
}
