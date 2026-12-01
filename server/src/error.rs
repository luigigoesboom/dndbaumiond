//! Errors in the same `{ status, error, details? }` shape the desktop commands use, so the
//! frontend handles both the same way (src/api.ts ApiError).

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Serialize)]
pub struct ApiError {
    pub status: u16,
    pub error: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Vec<String>>,
    /// For 409: the version that's stored now, so the client can show or reload it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current: Option<Value>,
}

impl ApiError {
    pub fn new(status: u16, error: impl Into<String>) -> Self {
        Self { status, error: error.into(), details: None, current: None }
    }
    pub fn bad_request(error: impl Into<String>) -> Self {
        Self::new(400, error)
    }
    pub fn unauthorized() -> Self {
        Self::new(401, "Please log in")
    }
    pub fn forbidden(error: impl Into<String>) -> Self {
        Self::new(403, error)
    }
    pub fn not_found(error: impl Into<String>) -> Self {
        Self::new(404, error)
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("[db] {e}");
        Self::new(500, "Database error")
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        eprintln!("[json] {e}");
        Self::new(500, "Stored data could not be read")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let code = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (code, Json(self)).into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
