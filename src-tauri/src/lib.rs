//! The same application core is used by the Windows host and the Linux test driver.
//! Only the former can create a WebView2 or open a user's encrypted database.
pub mod ai;
pub mod analysis;
pub mod browser;
pub mod engine;
pub mod minutes;
pub mod model;
pub mod sample;
pub mod service;
#[cfg(any(test, all(windows, feature = "desktop")))]
mod signin;
pub mod storage;

#[cfg(all(windows, feature = "desktop"))]
pub mod desktop;
