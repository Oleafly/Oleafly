use std::collections::VecDeque;

pub(crate) const HISTORY_MAX_BYTES: usize = 4 * 1024 * 1024;
pub(crate) const HISTORY_MAX_LINES: usize = 5_000;
const SEGMENT_BYTES: usize = 16 * 1024;
const SEGMENT_LINES: usize = 100;
const HELD_MAX: usize = 4 * 1024;

const ESC: char = '\u{1b}';
const BEL: char = '\u{7}';
const CAN: char = '\u{18}';
const SUB: char = '\u{1a}';
const C1_DCS: char = '\u{90}';
const C1_SOS: char = '\u{98}';
const C1_CSI: char = '\u{9b}';
const C1_ST: char = '\u{9c}';
const C1_OSC: char = '\u{9d}';
const C1_PM: char = '\u{9e}';
const C1_APC: char = '\u{9f}';

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Modes {
    alternate: bool,
    cursor_keys: bool,
    keypad: bool,
    bracketed_paste: bool,
    focus: bool,
    mouse: Option<u16>,
    mouse_encoding: Option<u16>,
    cursor_hidden: bool,
}

impl Modes {
    fn prefix(&self) -> String {
        let mut out = String::new();
        let mut set = |mode: u16| out.push_str(&format!("\u{1b}[?{mode}h"));
        if self.alternate {
            set(1049);
        }
        if self.cursor_keys {
            set(1);
        }
        if self.bracketed_paste {
            set(2004);
        }
        if self.focus {
            set(1004);
        }
        if let Some(mode) = self.mouse {
            set(mode);
        }
        if let Some(mode) = self.mouse_encoding {
            set(mode);
        }
        if self.keypad {
            out.push_str("\u{1b}=");
        }
        if self.cursor_hidden {
            out.push_str("\u{1b}[?25l");
        }
        out
    }

    fn apply_private(&mut self, mode: u16, on: bool) {
        match mode {
            1 => self.cursor_keys = on,
            25 => self.cursor_hidden = !on,
            47 | 1047 | 1049 => self.alternate = on,
            66 => self.keypad = on,
            1004 => self.focus = on,
            2004 => self.bracketed_paste = on,
            9 | 1000 | 1002 | 1003 => self.mouse = on.then_some(mode),
            1005 | 1006 | 1015 | 1016 => self.mouse_encoding = on.then_some(mode),
            _ => {}
        }
    }

    fn soft_reset(&mut self) {
        self.cursor_keys = false;
        self.keypad = false;
        self.cursor_hidden = false;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StringKind {
    Osc,
    Dcs,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Scan {
    Ground,
    Escape,
    Csi,
    Text(StringKind),
    TextEscape(StringKind),
}

struct Segment {
    text: String,
    lines: usize,
    start: Modes,
}

impl Segment {
    fn new(start: Modes) -> Self {
        Self {
            text: String::new(),
            lines: 0,
            start,
        }
    }
}

pub(crate) struct History {
    segments: VecDeque<Segment>,
    bytes: usize,
    lines: usize,
    modes: Modes,
    scan: Scan,
    held: String,
    controls: String,
    passthrough: bool,
}

impl Default for History {
    fn default() -> Self {
        let mut segments = VecDeque::new();
        segments.push_back(Segment::new(Modes::default()));
        Self {
            segments,
            bytes: 0,
            lines: 0,
            modes: Modes::default(),
            scan: Scan::Ground,
            held: String::new(),
            controls: String::new(),
            passthrough: false,
        }
    }
}

impl History {
    pub(crate) fn push(&mut self, data: &str) {
        for ch in data.chars() {
            self.feed(ch);
        }
        self.trim();
    }

    pub(crate) fn snapshot(&self) -> String {
        let base = self
            .segments
            .front()
            .map_or(self.modes, |segment| segment.start);
        let mut out = base.prefix();
        out.reserve(self.bytes + self.held.len());
        for segment in &self.segments {
            out.push_str(&segment.text);
        }
        if !self.passthrough {
            out.push_str(&self.held);
        }
        out
    }

    fn feed(&mut self, ch: char) {
        match self.scan {
            Scan::Ground => self.ground(ch),
            Scan::Escape => self.escape(ch),
            Scan::Csi => self.csi(ch),
            Scan::Text(kind) => self.text(kind, ch),
            Scan::TextEscape(kind) => self.text_escape(kind, ch),
        }
    }

    fn ground(&mut self, ch: char) {
        match ch {
            ESC => self.open(ch, Scan::Escape),
            C1_CSI => self.open(ch, Scan::Csi),
            C1_OSC => self.open(ch, Scan::Text(StringKind::Osc)),
            C1_DCS => self.open(ch, Scan::Text(StringKind::Dcs)),
            C1_SOS | C1_PM | C1_APC => self.open(ch, Scan::Text(StringKind::Other)),
            BEL => {}
            _ => {
                self.emit(ch);
                self.split_if_full();
            }
        }
    }

    fn escape(&mut self, ch: char) {
        match ch {
            '[' => self.hold(ch, Scan::Csi),
            ']' => self.hold(ch, Scan::Text(StringKind::Osc)),
            'P' => self.hold(ch, Scan::Text(StringKind::Dcs)),
            'X' | '^' | '_' => self.hold(ch, Scan::Text(StringKind::Other)),
            ' '..='/' | '\u{7f}' => self.hold(ch, Scan::Escape),
            '0'..='~' => {
                self.held.push(ch);
                self.finish_escape();
            }
            _ => self.interrupt(ch),
        }
    }

    fn csi(&mut self, ch: char) {
        match ch {
            ' '..='?' | '\u{7f}' => self.hold(ch, Scan::Csi),
            '@'..='~' => {
                self.held.push(ch);
                self.finish_csi();
            }
            _ => self.interrupt(ch),
        }
    }

    fn text(&mut self, kind: StringKind, ch: char) {
        match ch {
            BEL if kind == StringKind::Osc => {
                self.held_push(ch);
                self.finish_string(kind);
            }
            C1_ST => {
                self.held_push(ch);
                self.finish_string(kind);
            }
            ESC => self.scan = Scan::TextEscape(kind),
            CAN | SUB => {
                self.flush_held();
                self.emit(ch);
                self.scan = Scan::Ground;
            }
            _ => self.held_push(ch),
        }
    }

    fn text_escape(&mut self, kind: StringKind, ch: char) {
        if ch == '\\' {
            self.held_push(ESC);
            self.held_push(ch);
            self.finish_string(kind);
            return;
        }
        self.finish_string(kind);
        self.open(ESC, Scan::Escape);
        self.feed(ch);
    }

    fn interrupt(&mut self, ch: char) {
        match ch {
            CAN | SUB => {
                self.flush_held();
                self.emit(ch);
                self.scan = Scan::Ground;
            }
            ESC => {
                self.flush_held();
                self.open(ESC, Scan::Escape);
            }
            '\u{0}'..='\u{1f}' => {
                self.held_push(ch);
                self.controls.push(ch);
            }
            _ => {
                self.flush_held();
                self.scan = Scan::Ground;
                self.feed(ch);
            }
        }
    }

    fn open(&mut self, ch: char, scan: Scan) {
        self.held.clear();
        self.controls.clear();
        self.passthrough = false;
        self.held.push(ch);
        self.scan = scan;
    }

    fn hold(&mut self, ch: char, scan: Scan) {
        self.held_push(ch);
        self.scan = scan;
    }

    fn held_push(&mut self, ch: char) {
        if self.passthrough {
            self.emit(ch);
            return;
        }
        self.held.push(ch);
        if self.held.len() > HELD_MAX {
            let held = std::mem::take(&mut self.held);
            for ch in held.chars() {
                self.emit(ch);
            }
            self.passthrough = true;
        }
    }

    fn flush_held(&mut self) {
        if !self.passthrough {
            let held = std::mem::take(&mut self.held);
            for ch in held.chars() {
                self.emit(ch);
            }
        }
        self.held.clear();
        self.controls.clear();
        self.passthrough = false;
    }

    fn keep_or_drop(&mut self, keep: bool) {
        if self.passthrough || keep {
            self.flush_held();
        } else {
            let controls = std::mem::take(&mut self.controls);
            for ch in controls.chars() {
                self.emit(ch);
            }
            self.held.clear();
            self.passthrough = false;
        }
        self.scan = Scan::Ground;
        self.split_if_full();
    }

    fn finish_escape(&mut self) {
        let body: String = self.held.chars().skip(1).filter(|ch| *ch >= ' ').collect();
        if !self.passthrough {
            match body.as_str() {
                "c" => self.modes = Modes::default(),
                "=" => self.modes.keypad = true,
                ">" => self.modes.keypad = false,
                _ => {}
            }
        }
        self.keep_or_drop(body != "Z");
    }

    fn finish_csi(&mut self) {
        if self.passthrough {
            self.keep_or_drop(true);
            return;
        }
        let introducer = if self.held.starts_with(C1_CSI) { 1 } else { 2 };
        let body: String = self
            .held
            .chars()
            .skip(introducer)
            .filter(|ch| *ch >= ' ')
            .collect();
        let sequence = Csi::parse(&body);
        if sequence.intermediates.is_empty() && sequence.prefix == Some('?') {
            match sequence.last {
                'h' => self.apply_modes(sequence.params, true),
                'l' => self.apply_modes(sequence.params, false),
                _ => {}
            }
        }
        if sequence.intermediates == "!" && sequence.last == 'p' {
            self.modes.soft_reset();
        }
        let keep = !sequence.is_query_or_reply();
        self.keep_or_drop(keep);
    }

    fn apply_modes(&mut self, params: &str, on: bool) {
        for mode in params
            .split(';')
            .filter_map(|part| part.parse::<u16>().ok())
        {
            self.modes.apply_private(mode, on);
        }
    }

    fn finish_string(&mut self, kind: StringKind) {
        if self.passthrough {
            self.keep_or_drop(true);
            return;
        }
        let introducer = if self.held.starts_with(ESC) { 2 } else { 1 };
        let body: String = self.held.chars().skip(introducer).collect();
        let body = body
            .strip_suffix("\u{1b}\\")
            .or_else(|| body.strip_suffix(BEL))
            .or_else(|| body.strip_suffix(C1_ST))
            .unwrap_or(&body);
        let keep = match kind {
            StringKind::Osc => !osc_is_query_or_reply(body),
            StringKind::Dcs => !dcs_is_query_or_reply(body),
            StringKind::Other => true,
        };
        self.keep_or_drop(keep);
    }

    fn emit(&mut self, ch: char) {
        let segment = self
            .segments
            .back_mut()
            .expect("history keeps a current segment");
        segment.text.push(ch);
        self.bytes += ch.len_utf8();
        if ch == '\n' {
            segment.lines += 1;
            self.lines += 1;
        }
    }

    fn split_if_full(&mut self) {
        if self.scan != Scan::Ground {
            return;
        }
        let segment = self
            .segments
            .back()
            .expect("history keeps a current segment");
        if segment.text.len() >= SEGMENT_BYTES || segment.lines >= SEGMENT_LINES {
            self.segments.push_back(Segment::new(self.modes));
        }
    }

    fn trim(&mut self) {
        while (self.bytes > HISTORY_MAX_BYTES || self.lines > HISTORY_MAX_LINES)
            && self.segments.len() > 1
        {
            let Some(dropped) = self.segments.pop_front() else {
                break;
            };
            self.bytes -= dropped.text.len();
            self.lines -= dropped.lines;
        }
        if self.bytes > HISTORY_MAX_BYTES && self.scan == Scan::Ground {
            self.segments.clear();
            self.segments.push_back(Segment::new(self.modes));
            self.bytes = 0;
            self.lines = 0;
        }
    }
}

struct Csi<'a> {
    prefix: Option<char>,
    params: &'a str,
    intermediates: &'a str,
    last: char,
}

impl<'a> Csi<'a> {
    fn parse(body: &'a str) -> Self {
        let last = body.chars().last().unwrap_or('\0');
        let without_last = &body[..body.len() - last.len_utf8().min(body.len())];
        let prefix = without_last
            .chars()
            .next()
            .filter(|ch| ('<'..='?').contains(ch));
        let rest = &without_last[prefix.map_or(0, char::len_utf8)..];
        let split = rest
            .find(|ch: char| (' '..='/').contains(&ch))
            .unwrap_or(rest.len());
        Self {
            prefix,
            params: &rest[..split],
            intermediates: &rest[split..],
            last,
        }
    }

    fn is_query_or_reply(&self) -> bool {
        match (self.last, self.intermediates) {
            ('n', "") => matches!(self.prefix, None | Some('?')),
            ('c', "") | ('R', "") => true,
            ('p', "$") | ('y', "$") => true,
            ('q', "") => self.prefix == Some('>'),
            ('u', "") => self.prefix == Some('?'),
            _ => false,
        }
    }
}

fn full_precision_color(value: &str) -> bool {
    let Some(channels) = value.strip_prefix("rgb:") else {
        return false;
    };
    let parts: Vec<&str> = channels.split('/').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| part.len() == 4 && part.chars().all(|ch| ch.is_ascii_hexdigit()))
}

fn osc_is_query_or_reply(body: &str) -> bool {
    let (number, payload) = body.split_once(';').unwrap_or((body, ""));
    match number.parse::<u16>() {
        Ok(52) => true,
        Ok(10..=19) => payload
            .split(';')
            .any(|value| value == "?" || full_precision_color(value)),
        Ok(4) => payload
            .split(';')
            .skip(1)
            .step_by(2)
            .any(|value| value == "?" || full_precision_color(value)),
        _ => false,
    }
}

fn dcs_is_query_or_reply(body: &str) -> bool {
    ["$q", "+q", "0$r", "1$r", "0+r", "1+r", ">|"]
        .iter()
        .any(|header| body.starts_with(header))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn replayed(chunks: &[&str]) -> String {
        let mut history = History::default();
        for chunk in chunks {
            history.push(chunk);
        }
        history.snapshot()
    }

    #[test]
    fn plain_output_replays_unchanged() {
        let text = "hello\r\n\u{1b}[31mred\u{1b}[0m é 漢字 👩‍💻\r\n";
        assert_eq!(replayed(&[text]), text);
    }

    #[test]
    fn queries_and_replies_never_replay() {
        let queries = [
            "\u{1b}[5n",
            "\u{1b}[6n",
            "\u{1b}[?6n",
            "\u{1b}[c",
            "\u{1b}[0c",
            "\u{1b}[>c",
            "\u{1b}[=c",
            "\u{1b}[?2004$p",
            "\u{1b}[4$p",
            "\u{1b}[>q",
            "\u{1b}[>0q",
            "\u{1b}[?u",
            "\u{1b}P$qm\u{1b}\\",
            "\u{1b}P+q544e\u{1b}\\",
            "\u{1b}]10;?\u{7}",
            "\u{1b}]11;?\u{1b}\\",
            "\u{1b}]12;?\u{7}",
            "\u{1b}]4;1;?\u{7}",
            "\u{1b}]52;c;?\u{7}",
            "\u{1b}]52;c;aGVsbG8=\u{7}",
            "\u{1b}Z",
            "\u{9b}6n",
            "\u{9d}11;?\u{9c}",
        ];
        let replies = [
            "\u{1b}[12;40R",
            "\u{1b}[?62;22c",
            "\u{1b}[>0;276;0c",
            "\u{1b}[?2004;1$y",
            "\u{1b}[?1u",
            "\u{1b}]11;rgb:ffff/ffff/ffff\u{1b}\\",
            "\u{1b}]4;1;rgb:cdcd/0000/0000\u{7}",
            "\u{1b}P1$r0m\u{1b}\\",
            "\u{1b}P1+r544e=787465726d\u{1b}\\",
            "\u{1b}P>|xterm.js(6.0.0)\u{1b}\\",
            "\u{7}",
        ];
        for sequence in queries.iter().chain(replies.iter()) {
            assert_eq!(replayed(&["a", sequence, "b"]), "ab", "{sequence:?}");
        }
    }

    #[test]
    fn setters_and_other_sequences_replay() {
        for sequence in [
            "\u{1b}]11;rgb:ff/ff/ff\u{7}",
            "\u{1b}]0;title\u{7}",
            "\u{1b}]8;;https://example.com\u{1b}\\",
            "\u{1b}[2 q",
            "\u{1b}[>1u",
            "\u{1b}[<u",
            "\u{1b}[!p",
            "\u{1b}(B",
            "\u{1b}7",
            "\u{1b}_payload\u{1b}\\",
        ] {
            let replay = replayed(&["a", sequence, "b"]);
            assert_eq!(replay, format!("a{sequence}b"), "{sequence:?}");
        }
    }

    #[test]
    fn a_query_split_across_writes_is_still_dropped() {
        assert_eq!(replayed(&["a\u{1b}", "[", "6", "n", "b"]), "ab");
        assert_eq!(replayed(&["a\u{1b}]11;", "?", "\u{1b}", "\\b"]), "ab");
        assert_eq!(replayed(&["a\u{1b}P$", "q", "m\u{1b}\\b"]), "ab");
    }

    #[test]
    fn controls_inside_a_dropped_query_still_run() {
        assert_eq!(replayed(&["a\u{1b}[6\rnb"]), "a\rb");
    }

    #[test]
    fn an_open_sequence_is_held_at_the_end_of_the_snapshot() {
        let mut history = History::default();
        history.push("prompt$ \u{1b}]0;ti");
        assert_eq!(history.snapshot(), "prompt$ \u{1b}]0;ti");
        history.push("tle\u{7}done");
        assert_eq!(history.snapshot(), "prompt$ \u{1b}]0;title\u{7}done");
    }

    #[test]
    fn cancelled_and_interrupted_sequences_stay_harmless() {
        assert_eq!(replayed(&["a\u{1b}[6\u{18}b"]), "a\u{1b}[6\u{18}b");
        assert_eq!(replayed(&["a\u{1b}]0;x\u{1b}[6nb"]), "a\u{1b}]0;xb");
        assert_eq!(replayed(&["a\u{1b}[6\u{1b}[5nb"]), "a\u{1b}[6b");
    }

    #[test]
    fn long_strings_pass_through_without_being_held() {
        let image = format!("\u{1b}]1337;File=:{}\u{7}", "A".repeat(HELD_MAX * 3));
        assert_eq!(replayed(&["a", &image, "b"]), format!("a{image}b"));
    }

    fn body_after_prefix(snapshot: &str, prefix: &str) -> String {
        snapshot
            .strip_prefix(prefix)
            .unwrap_or_else(|| {
                panic!(
                    "missing mode prefix: {:?}",
                    &snapshot[..40.min(snapshot.len())]
                )
            })
            .to_string()
    }

    #[test]
    fn trimming_keeps_the_modes_in_force_at_the_first_kept_byte() {
        let mut history = History::default();
        history.push("\u{1b}[?1049h\u{1b}[?1h\u{1b}=\u{1b}[?2004h\u{1b}[?1004h\u{1b}[?1002h\u{1b}[?1006h\u{1b}[?25l");
        for index in 0..20_000 {
            history.push(&format!("\u{1b}[38;5;196mX\u{1b}[0m line {index}\r\n"));
        }
        let snapshot = history.snapshot();
        let prefix = "\u{1b}[?1049h\u{1b}[?1h\u{1b}[?2004h\u{1b}[?1004h\u{1b}[?1002h\u{1b}[?1006h\u{1b}=\u{1b}[?25l";
        let body = body_after_prefix(&snapshot, prefix);
        assert!(!body.contains("\u{1b}[?1049h"));
        let lines = body.matches('\n').count();
        assert!(
            (HISTORY_MAX_LINES - SEGMENT_LINES..=HISTORY_MAX_LINES).contains(&lines),
            "{lines}"
        );
        assert!(body.ends_with("line 19999\r\n"));
    }

    #[test]
    fn trimming_never_splits_a_sequence() {
        let mut history = History::default();
        for _ in 0..40_000 {
            history.push("\u{1b}[38;5;196mX\u{1b}[0m\n");
        }
        let body = history.snapshot();
        assert!(
            body.starts_with("\u{1b}[38;5;196mX")
                || body.starts_with("\u{1b}[0m\n")
                || body.starts_with('\n'),
            "{:?}",
            &body[..32]
        );
    }

    #[test]
    fn the_byte_cap_holds_for_output_without_newlines() {
        let mut history = History::default();
        let screen = format!("\u{1b}[H{}", "é".repeat(8_000));
        for _ in 0..400 {
            history.push(&screen);
        }
        let snapshot = history.snapshot();
        assert!(
            snapshot.len() <= HISTORY_MAX_BYTES + SEGMENT_BYTES * 2,
            "{}",
            snapshot.len()
        );
        assert!(
            snapshot.len() >= HISTORY_MAX_BYTES - SEGMENT_BYTES * 2,
            "{}",
            snapshot.len()
        );
        assert!(snapshot.ends_with('é'));
    }

    #[test]
    fn reset_and_mode_changes_follow_the_stream() {
        let mut history = History::default();
        history.push("\u{1b}[?2004h\u{1b}[?1000h\u{1b}c");
        assert_eq!(history.modes, Modes::default());
        history.push("\u{1b}[?1000h\u{1b}[?1003h\u{1b}[?1003l\u{1b}[?1049h\u{1b}[?1049l");
        assert_eq!(history.modes, Modes::default());
        history.push("\u{1b}[?1;2004h\u{1b}[!p");
        assert!(history.modes.bracketed_paste);
        assert!(!history.modes.cursor_keys);
    }
}
