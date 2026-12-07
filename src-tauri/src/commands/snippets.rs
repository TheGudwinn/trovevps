use tauri::State;

use crate::db::Db;
use crate::error::AppResult;
use crate::snippets::{self, Snippet, SnippetInput};

#[tauri::command]
pub fn snippets_list(db: State<'_, Db>, server_id: Option<String>) -> AppResult<Vec<Snippet>> {
    db.with(|c| snippets::list(c, server_id.as_deref()))
}

#[tauri::command]
pub fn snippets_save(db: State<'_, Db>, input: SnippetInput) -> AppResult<Snippet> {
    db.with(|c| snippets::save(c, input))
}

#[tauri::command]
pub fn snippets_delete(db: State<'_, Db>, id: String) -> AppResult<()> {
    db.with(|c| snippets::delete(c, &id))
}
