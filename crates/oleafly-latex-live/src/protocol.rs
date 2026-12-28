//! TeXyoN's preview session messages: a little-endian `u32` length, then a
//! MessagePack map. Only the fields Oleafly reads are declared.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::LiveError;

pub const PROTOCOL_VERSION: u32 = 3;
const MAX_FRAME_BYTES: u32 = 256 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceEdit {
    /// The revision the offsets are into.
    pub base: u64,
    /// Start of the replaced range, in UTF-16 code units.
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Serialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub(crate) enum Request<'a> {
    #[serde(rename_all = "camelCase")]
    Open {
        format: &'a str,
        primary: &'a str,
        root: &'a str,
        raster: bool,
        patches: bool,
        build_date: u64,
    },
    Compile {
        files: &'a BTreeMap<String, u64>,
        edits: &'a BTreeMap<String, SourceEdit>,
        texts: &'a BTreeMap<String, String>,
        viewport: (usize, usize),
        scale: f32,
    },
    ContinueTail,
    FullPass,
    Raster {
        pages: &'a [usize],
        scale: f32,
    },
    Export {
        now: u64,
    },
    ForwardSearch {
        path: &'a str,
        line: usize,
    },
    #[serde(rename_all = "camelCase")]
    BackwardSearch {
        page_index: usize,
        h_bp: f64,
        v_bp: f64,
    },
    Cancel,
    Shutdown,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRect {
    pub page_index: usize,
    pub h_bp: f64,
    pub v_bp: f64,
    pub width_bp: f64,
    pub height_bp: f64,
    pub depth_bp: f64,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Link {
    pub left: f32,
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub uri: Option<String>,
    pub destination: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Destination {
    pub name: String,
    pub x_bp: f32,
    pub y_bp: f32,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize, Serialize)]
pub struct PageOverlay {
    #[serde(default)]
    pub links: Vec<Link>,
    #[serde(default)]
    pub destinations: Vec<Destination>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct PageInfo {
    pub index: usize,
    /// Width and height in PostScript points.
    pub size: [f32; 2],
    #[serde(default)]
    pub overlay: PageOverlay,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct ListPatch<T> {
    pub keep: usize,
    pub append: Vec<T>,
}

impl<T> Default for ListPatch<T> {
    fn default() -> Self {
        Self {
            keep: 0,
            append: Vec::new(),
        }
    }
}

impl<T> ListPatch<T> {
    pub(crate) fn apply(self, list: &mut Vec<T>) -> Result<(), LiveError> {
        if self.keep > list.len() {
            return Err(LiveError::Protocol(format!(
                "a patch keeps {} of {} items",
                self.keep,
                list.len()
            )));
        }
        list.truncate(self.keep);
        list.extend(self.append);
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Diagnostic {
    pub severity: Severity,
    pub path: Option<String>,
    pub line: Option<usize>,
    pub message: String,
    #[serde(default)]
    pub help: Vec<String>,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct PixelRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// One drawn page: width and height as little-endian `u32`, then RGBA rows.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RasterPage {
    pub index: usize,
    #[serde(default)]
    pub region: Option<PixelRect>,
    #[serde(with = "serde_bytes")]
    pub data: Vec<u8>,
}

impl RasterPage {
    pub fn pixels(&self) -> Result<(u32, u32, &[u8]), LiveError> {
        let short = || LiveError::Protocol(format!("page {} has no pixels", self.index));
        let (head, pixels) = self.data.split_at_checked(8).ok_or_else(short)?;
        let side =
            |at: usize| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]);
        let (width, height) = (side(0), side(4));
        if pixels.len() as u64 != u64::from(width) * u64::from(height) * 4 {
            return Err(short());
        }
        Ok((width, height, pixels))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Spotless,
    #[default]
    Warnings,
    Errors,
}

#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CompileReport {
    /// False for a cancelled or aborted run, whose page fields mean "keep what you have".
    pub published: bool,
    pub rasters: Vec<RasterPage>,
    pub changed: Vec<usize>,
    pub page_info: Vec<PageInfo>,
    pub page_count: usize,
    pub log: ListPatch<String>,
    pub outcome: Outcome,
    pub aborted: Option<String>,
    pub tail_pending: bool,
    pub messages: Vec<String>,
    pub diagnostics: ListPatch<Diagnostic>,
    pub tex_ms: f64,
    pub render_ms: f64,
    pub unsupported_pages: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct SourceSpot {
    pub path: String,
    pub line: usize,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum Response {
    Ok,
    Compiled(Box<CompileReport>),
    Passed {
        #[serde(flatten)]
        report: Box<CompileReport>,
        rerun: bool,
    },
    Exported {
        #[serde(with = "serde_bytes")]
        data: Vec<u8>,
    },
    Located {
        rect: Option<PageRect>,
        #[serde(default)]
        source: Option<SourceSpot>,
    },
    Rastered {
        pages: Vec<RasterPage>,
    },
    Idle,
    Error {
        message: String,
    },
}

pub(crate) async fn write_message<W>(output: &mut W, message: &Request<'_>) -> Result<(), LiveError>
where
    W: AsyncWrite + Unpin,
{
    let body =
        rmp_serde::to_vec_named(message).map_err(|error| LiveError::Protocol(error.to_string()))?;
    let length = u32::try_from(body.len())
        .ok()
        .filter(|length| *length <= MAX_FRAME_BYTES)
        .ok_or_else(|| LiveError::Protocol("the document is too large to send".into()))?;
    output.write_all(&length.to_le_bytes()).await?;
    output.write_all(&body).await?;
    output.flush().await?;
    Ok(())
}

pub(crate) async fn read_message<R>(input: &mut R) -> Result<Response, LiveError>
where
    R: AsyncRead + Unpin,
{
    let length = input.read_u32_le().await?;
    if length > MAX_FRAME_BYTES {
        return Err(LiveError::Protocol(format!(
            "a reply of {length} bytes is too large"
        )));
    }
    let mut body = vec![0; length as usize];
    input.read_exact(&mut body).await?;
    rmp_serde::from_slice(&body).map_err(|error| LiveError::Protocol(error.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn requests_are_framed_the_way_the_engine_reads_them() {
        let mut wire = Vec::new();
        write_message(
            &mut wire,
            &Request::BackwardSearch {
                page_index: 2,
                h_bp: 1.0,
                v_bp: 2.0,
            },
        )
        .await
        .unwrap();
        assert_eq!(
            u32::from_le_bytes(wire[..4].try_into().unwrap()) as usize,
            wire.len() - 4
        );
        let decoded: serde_json::Value = rmp_serde::from_slice(&wire[4..]).unwrap();
        assert_eq!(decoded["op"], "backwardSearch");
        assert_eq!(decoded["pageIndex"], 2);
    }

    #[test]
    fn a_raster_page_gives_its_size_and_pixels_and_refuses_a_short_one() {
        let mut data = [2_u32.to_le_bytes(), 1_u32.to_le_bytes()].concat();
        data.extend([1, 2, 3, 4, 5, 6, 7, 8]);
        let mut page = RasterPage {
            index: 0,
            region: None,
            data,
        };
        assert_eq!(
            page.pixels().unwrap(),
            (2, 1, &[1, 2, 3, 4, 5, 6, 7, 8][..])
        );
        page.data.pop();
        assert!(page.pixels().is_err());
        page.data.truncate(3);
        assert!(page.pixels().is_err());
    }

    #[test]
    fn a_patch_replaces_the_end_of_a_list_and_refuses_to_keep_more_than_it_has() {
        let mut list = vec![1, 2, 3];
        ListPatch {
            keep: 1,
            append: vec![9],
        }
        .apply(&mut list)
        .unwrap();
        assert_eq!(list, [1, 9]);
        assert!(ListPatch {
            keep: 3,
            append: Vec::<i32>::new()
        }
        .apply(&mut list)
        .is_err());
    }
}
