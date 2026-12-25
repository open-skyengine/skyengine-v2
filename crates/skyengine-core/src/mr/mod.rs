pub mod chunk;
mod host;
pub mod value;
pub mod vm;

pub use chunk::{MrChunk, MrProfile, Prototype};
pub(crate) use host::MrHostConfig;
pub use vm::MrVm;

/// Decodes a guest file path. MRP apps pass GBK-encoded names (including
/// those returned by the find APIs), while host-side callers use UTF-8.
fn guest_path_text(bytes: &[u8]) -> Option<std::borrow::Cow<'_, str>> {
    match std::str::from_utf8(bytes) {
        Ok(text) => Some(text.into()),
        Err(_) => encoding_rs::GBK.decode_without_bom_handling_and_without_replacement(bytes),
    }
}
