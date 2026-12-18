#[cfg(unix)]
mod hangup;
pub mod identity;
mod jobs;
mod tree;

#[cfg(unix)]
pub use hangup::signal_process_group;
#[cfg(windows)]
pub use jobs::process_image_name;
pub use jobs::process_memory;
#[cfg(unix)]
pub use jobs::process_name;
pub use tree::{
    contain_process_tree, isolate_process_tree, isolate_process_tree_at, isolate_std_process_tree,
    ProcessPriority, ProcessTreeGuard,
};
