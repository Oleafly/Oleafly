use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Prop {
    Str(String),
    Int(i64),
    Bool(bool),
}

pub struct Config {
    pub data_dir: PathBuf,
    pub app_version: String,
    pub locale: String,
}

#[derive(Clone, Default)]
pub struct Usage;

impl Usage {
    pub fn start(_config: Config) -> Self {
        Self
    }

    pub fn count(&self, _key: &str, _n: u64) {}

    pub fn active(&self, _seconds: u64) {}

    pub fn catalog(&self, _keys: &[String]) {}

    pub fn event(
        &self,
        _name: &str,
        _category: &str,
        _ok: Option<bool>,
        _dur_ms: Option<u64>,
        _props: &[(&str, Prop)],
    ) {
    }

    pub fn error(&self, _source: &str, _message: &str) {}

    pub fn error_with_props(&self, _source: &str, _message: &str, _props: &[(&str, Prop)]) {}

    pub fn shutdown(&self) {}

    pub async fn run(self) {}
}

pub fn mark_in_app_update(_data_dir: &Path) {}

pub async fn report_uninstall(_config: Config) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn every_call_does_nothing_and_writes_nothing() {
        let data = tempfile::tempdir().unwrap();
        let config = || Config {
            data_dir: data.path().to_path_buf(),
            app_version: "0.0.0".into(),
            locale: "en".into(),
        };
        let usage = Usage::start(config());
        usage.count("cmd.a", 1);
        usage.active(1);
        usage.catalog(&["cmd.a".into()]);
        usage.event(
            "app.boot",
            "perf",
            Some(true),
            Some(100),
            &[("k", Prop::Int(1))],
        );
        usage.error("ui", "boom");
        usage.error_with_props("app", "boom", &[("engine", Prop::Str("typst".into()))]);
        usage.shutdown();
        usage.clone().run().await;
        mark_in_app_update(data.path());
        report_uninstall(config()).await;
        assert_eq!(std::fs::read_dir(data.path()).unwrap().count(), 0);
    }
}
