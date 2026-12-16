//! Small Windows notification-area indicator. Never display a sender, team,
//! chat title, AI response or message body outside the app.
use crate::service::Activity;
use anyhow::{Context, Result};
use tauri::{image::Image, AppHandle};

fn badge(icon: &Image<'_>, color: [u8; 4]) -> Image<'static> {
    let (w, h) = (icon.width(), icon.height());
    let mut data = icon.rgba().to_vec();
    // Paint a small high-contrast dot at the top right of the app icon.
    let r = w.min(h) as f32 * 0.2;
    for y in 0..h {
        for x in 0..w {
            let dx = (w - x) as f32 - 0.5 - r;
            let dy = y as f32 + 0.5 - r;
            let dist2 = dx * dx + dy * dy;
            if dist2 <= r * r {
                let at = ((y * w + x) * 4) as usize;
                let pixel = if dist2 <= (r * 0.78).powi(2) {
                    color
                } else {
                    [255, 255, 255, 255]
                };
                data[at..at + 4].copy_from_slice(&pixel);
            }
        }
    }
    Image::new_owned(data, w, h)
}

pub(super) fn update(app: &AppHandle, status: Activity) -> Result<()> {
    let Some(tray) = app.tray_by_id("assist") else {
        return Ok(());
    };
    let base = app
        .default_window_icon()
        .context("アイコンがありません。")?;
    let icon = if status.problem {
        badge(base, [205, 44, 65, 255])
    } else if status.unseen > 0 {
        badge(base, [251, 135, 35, 255])
    } else if status.due > 0 || status.follow_up > 0 {
        badge(base, [20, 168, 147, 255])
    } else {
        base.clone()
    };
    tray.set_icon(Some(icon))?;
    let warning = if status.problem { " ・ 要確認" } else { "" };
    tray.set_tooltip(Some(format!(
        "Teams Assist　{}{}\n未確認の発言 {} 件　要返信 {} 件\n今日までの TODO {} 件　相手待ちの確認 {} 件",
        status.mode, warning, status.unseen, status.replies,status.due,status.follow_up
    )))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tray_marks_the_top_right_only() {
        let icon = Image::new_owned(vec![0; 32 * 32 * 4], 32, 32);
        let next = badge(&icon, [1, 2, 3, 255]);
        assert_eq!(next.width(), 32);
        assert_eq!(next.height(), 32);
        assert_eq!(next.rgba()[4 * (6 * 32 + 25) + 3], 255);
        assert!(next.rgba()[16 * 32 * 4..].iter().all(|x| *x == 0));
        assert!(icon.rgba().iter().all(|x| *x == 0));
    }
}
