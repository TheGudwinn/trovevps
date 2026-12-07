mod ai;
mod archive;
mod audit;
mod backups;
mod commands;
mod db;
mod error;
mod git;
mod inventory;
mod metrics;
mod secrets;
mod servers;
mod sftp;
mod snippets;
mod ssh;
mod ssh_config;
mod tasks;
mod tools;
mod terminal;
mod tunnels;

use std::sync::{Arc, Mutex};

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = db::open(&dir.join("vps-desk.sqlite"))?;
            app.manage(db::Db(Mutex::new(conn)));
            app.manage(ssh::SshPool::default());
            app.manage(Arc::new(terminal::Terminals::default()));
            app.manage(sftp::SftpPool::default());
            app.manage(Arc::new(tasks::Tasks::default()));
            app.manage(Arc::new(tunnels::Tunnels::default()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app::app_info,
            commands::app::settings_get,
            commands::app::settings_set,
            commands::servers::servers_list,
            commands::servers::servers_save,
            commands::servers::servers_delete,
            commands::servers::servers_test,
            commands::servers::hostkey_probe,
            commands::servers::hostkey_trust,
            commands::terminal::terminal_open,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_close,
            commands::snippets::snippets_list,
            commands::snippets::snippets_save,
            commands::snippets::snippets_delete,
            commands::sftp::sftp_list,
            commands::sftp::sftp_mkdir,
            commands::sftp::sftp_rename,
            commands::sftp::sftp_move,
            commands::sftp::sftp_remove,
            commands::sftp::sftp_chmod,
            commands::sftp::sftp_symlink,
            commands::sftp::sftp_read_text,
            commands::sftp::sftp_write_text,
            commands::sftp::bookmarks_list,
            commands::sftp::bookmarks_add,
            commands::sftp::bookmarks_delete,
            commands::sftp::transfer_upload,
            commands::sftp::transfer_download,
            commands::sftp::tasks_list,
            commands::sftp::tasks_cancel,
            commands::sftp::tasks_clear,
            commands::sftp::fs_list,
            commands::sftp::fs_home,
            commands::sftp::fs_roots,
            commands::git::git_default_roots,
            commands::git::git_scan,
            commands::git::git_bundle,
            commands::misc::audit_list,
            commands::misc::sshconfig_scan,
            commands::misc::sshconfig_import,
            commands::metrics::metrics_get,
            commands::backups::backup_jobs_list,
            commands::backups::backup_job_save,
            commands::backups::backup_password_get,
            commands::backups::backup_install,
            commands::backups::backup_status,
            commands::backups::backup_run_now,
            commands::backups::backup_snapshots,
            commands::backups::backup_snapshot_ls,
            commands::backups::backup_restore,
            commands::backups::backup_job_delete,
            commands::tools::bulk_exec,
            commands::tools::security_check,
            commands::tools::data_export,
            commands::tools::data_import,
            commands::tools::putty_scan,
            commands::tools::putty_import,
            commands::tools::backup_badges,
            commands::tools::disk_usage,
            commands::tools::inventory_scan,
            commands::tools::service_action,
            commands::tools::service_logs,
            commands::tools::site_health,
            commands::ai::ai_config_get,
            commands::ai::ai_config_save,
            commands::ai::ai_key_clear,
            commands::ai::ai_chat,
            commands::tunnels::tunnel_start,
            commands::tunnels::tunnel_start_socks,
            commands::tunnels::tunnel_start_reverse,
            commands::tunnels::tunnel_stop,
            commands::tunnels::tunnel_list,
            commands::sftp::transfer_download_archive,
            commands::sftp::transfer_upload_archive,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
