//! SQLite stores authenticated ciphertext only. The Windows account protects the
//! per-installation data key. The test harness uses an ephemeral in-memory vault.
use crate::model::Workspace;
use anyhow::{anyhow, bail, ensure, Context, Result};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use rusqlite::{params, Connection, OptionalExtension};
#[cfg(any(test, all(windows, feature = "desktop")))]
use std::path::Path;
use std::time::Duration;
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;
pub fn new_key() -> Result<Key> {
    let mut key = Zeroizing::new([0; 32]);
    getrandom::fill(key.as_mut())?;
    Ok(key)
}
pub struct Store {
    db: Connection,
    crypto: XChaCha20Poly1305,
}
impl Store {
    fn init(db: Connection, key: Key) -> Result<Self> {
        db.busy_timeout(Duration::from_secs(3))?;
        db.execute_batch(
            "PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON;
          PRAGMA synchronous=FULL; PRAGMA temp_store=MEMORY;
          CREATE TABLE IF NOT EXISTS vault (slot TEXT PRIMARY KEY, box BLOB NOT NULL);",
        )?;
        Ok(Self {
            db,
            crypto: XChaCha20Poly1305::new_from_slice(key.as_ref()).unwrap(),
        })
    }

    pub fn ephemeral() -> Result<Self> {
        Self::init(Connection::open_in_memory()?, new_key()?)
    }

    #[cfg(test)]
    fn test_file(path: &Path, key: Key) -> Result<Self> {
        Self::init(Connection::open(path)?, key)
    }

    /// The wrapped key is part of the same database. Never generate a replacement
    /// key if a user opens a vault which cannot be decrypted.
    #[cfg(all(windows, feature = "desktop"))]
    pub fn windows(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path).context("データベースを開けません。")?;
        db.execute_batch("PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS local_key (n INTEGER PRIMARY KEY, wrapped BLOB NOT NULL);")?;
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let saved: Option<Vec<u8>> = tx
            .query_row("SELECT wrapped FROM local_key WHERE n=1", [], |r| r.get(0))
            .optional()?;
        let key = if let Some(saved) = saved {
            let raw = dpapi(&saved, false)?;
            ensure!(raw.len() == 32, "暗号鍵が破損しています。");
            let mut k = Zeroizing::new([0u8; 32]);
            k.copy_from_slice(&raw);
            k
        } else {
            let existing: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE name='vault')",
                [],
                |r| r.get(0),
            )?;
            ensure!(
                !existing,
                "既存データの鍵を確認できません。別の Windows アカウントの可能性があります。"
            );
            let k = new_key()?;
            let wrapped = dpapi(k.as_ref(), true)?;
            tx.execute("INSERT INTO local_key VALUES(1,?)", [wrapped.as_slice()])?;
            k
        };
        tx.commit()?;
        Self::init(db, key)
    }

    fn seal(&self, slot: &str, bytes: &[u8]) -> Result<Vec<u8>> {
        let mut nonce = [0u8; 24];
        getrandom::fill(&mut nonce)?;
        let mut data = nonce.to_vec();
        let ciphertext = self
            .crypto
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: bytes,
                    aad: slot.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("保存データを暗号化できません。"))?;
        data.extend(ciphertext);
        Ok(data)
    }
    fn read(&self, slot: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let value: Option<Vec<u8>> = self
            .db
            .query_row("SELECT box FROM vault WHERE slot=?", [slot], |r| r.get(0))
            .optional()?;
        let Some(value) = value else { return Ok(None) };
        if value.len() < 40 {
            bail!("保存データが不完全です。");
        }
        let (nonce, body) = value.split_at(24);
        let plain = self
            .crypto
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: body,
                    aad: slot.as_bytes(),
                },
            )
            .map_err(|_| anyhow!("保存データの復号に失敗しました。上書きせず処理を停止します。"))?;
        Ok(Some(Zeroizing::new(plain)))
    }
    pub fn load(&self) -> Result<(Workspace, Zeroizing<String>)> {
        let mut w: Workspace = match self.read("workspace.v1")? {
            Some(raw) => {
                serde_json::from_slice(&raw).context("保存データの形式を認識できません。")?
            }
            None => Workspace::default(),
        };
        w.recover();
        let key = match self.read("ai-key.v1")? {
            Some(raw) => Zeroizing::new(std::str::from_utf8(&raw)?.to_owned()),
            None => Zeroizing::new(String::new()),
        };
        Ok((w, key))
    }
    pub fn save(&mut self, w: &Workspace, token: Option<&str>) -> Result<()> {
        let raw = Zeroizing::new(serde_json::to_vec(w)?);
        ensure!(
            raw.len() < 192 * 1024 * 1024,
            "保存容量の上限に達しました。保持期間を短くしてください。"
        );
        let snapshot = self.seal("workspace.v1", &raw)?;
        let secret = token
            .map(|s| self.seal("ai-key.v1", s.as_bytes()))
            .transpose()?;
        let tx = self.db.transaction()?;
        let put="INSERT INTO vault(slot, box) VALUES(?,?) ON CONFLICT(slot) DO UPDATE SET box=excluded.box";
        tx.execute(put, params!["workspace.v1", snapshot])?;
        if let Some(secret) = secret {
            tx.execute(put, params!["ai-key.v1", secret])?;
        }
        tx.commit()
            .context("データを保存できません。空き容量をご確認ください。")?;
        Ok(())
    }
}

#[cfg(all(windows, feature = "desktop"))]
fn dpapi(input: &[u8], protect: bool) -> Result<Zeroizing<Vec<u8>>> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::*};
    let plain = CRYPT_INTEGER_BLOB {
        cbData: input.len().try_into()?,
        pbData: input.as_ptr() as *mut u8,
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // Both calls copy their input and allocate the output with LocalAlloc.
    // CRYPTPROTECT_LOCAL_MACHINE is deliberately not set.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &plain,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &plain,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        ensure!(
            ok != 0 && !out.pbData.is_null(),
            "Windows のデータ保護機能で鍵を処理できません。"
        );
        let buf = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let value = Zeroizing::new(buf.to_vec());
        zeroize::Zeroize::zeroize(buf);
        LocalFree(out.pbData.cast());
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Delivery;
    #[test]
    fn persist_authenticate_and_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.db");
        let key = new_key().unwrap();
        let mut db = Store::test_file(&path, key.clone()).unwrap();
        let mut w = Workspace::default();
        w.config.user = "sensitive name".into();
        w.deliveries.push(Delivery {
            state: "sending".into(),
            ..Default::default()
        });
        db.save(&w, Some("sensitive password")).unwrap();
        drop(db);
        assert!(!String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains("sensitive"));
        assert!(Store::test_file(&path, new_key().unwrap())
            .unwrap()
            .load()
            .is_err());
        let db = Store::test_file(&path, key).unwrap();
        let (s, k) = db.load().unwrap();
        assert_eq!(s.config.user, w.config.user);
        assert_eq!(&**k, "sensitive password");
        assert_eq!(s.deliveries[0].state, "unknown");
        db.db
            .execute(
                "UPDATE vault SET box=zeroblob(60) WHERE slot='workspace.v1'",
                [],
            )
            .unwrap();
        assert!(db.load().is_err());
    }
}
