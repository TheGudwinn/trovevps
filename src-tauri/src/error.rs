use serde::{ser::SerializeStruct, Serialize, Serializer};

/// Ошибка приложения. На фронтенд уходит `{ code, message }`,
/// сообщение написано человеческим языком.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Не удалось выполнить запрос к локальной базе: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("Не удалось обратиться к хранилищу секретов: {0}")]
    Secret(String),

    #[error("{0}")]
    Invalid(String),

    #[error("{0}")]
    Ssh(String),

    #[error("Не найдено: {0}")]
    NotFound(String),

    #[error("{0}")]
    Internal(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Db(_) => "db",
            AppError::Secret(_) => "secret",
            AppError::Invalid(_) => "invalid",
            AppError::Ssh(_) => "ssh",
            AppError::NotFound(_) => "not_found",
            AppError::Internal(_) => "internal",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut st = serializer.serialize_struct("AppError", 2)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;
