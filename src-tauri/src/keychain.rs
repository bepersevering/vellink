//! OS credential storage for the desktop host.
//!
//! macOS uses the system Keychain through the `security` command. No secret is logged, echoed
//! into an error message, or written to app storage by this module. Windows and Linux return an
//! explicit "unsupported" error rather than pretending to protect a secret with a plain file;
//! the frontend then degrades to local storage *and tells the user* that the keychain is inactive.
//!
//! Service and account are passed as separate arguments to `Command`, never shell-interpolated.

use std::process::Command;

fn unsupported() -> Result<(), String> {
    Err("OS keychain is not available on this platform".to_string())
}

#[tauri::command]
pub fn keychain_get(service: String, account: String) -> Result<Option<String>, String> {
    if service.is_empty() || account.is_empty() {
        return Err("service and account must not be empty".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("security")
            .args(["find-generic-password", "-a", &account, "-s", &service, "-w"])
            .output()
            .map_err(|err| format!("keychain read failed: {err}"))?;
        if !output.status.success() {
            // errSecItemNotFound is the normal "no saved credential" case.
            return Ok(None);
        }
        let secret = String::from_utf8(output.stdout)
            .map_err(|_| "keychain returned a non-UTF-8 secret".to_string())?;
        Ok(Some(secret.trim_end_matches(['\r', '\n']).to_string()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (service, account);
        unsupported()?;
        Ok(None)
    }
}

#[tauri::command]
pub fn keychain_set(service: String, account: String, secret: String) -> Result<(), String> {
    if service.is_empty() || account.is_empty() {
        return Err("service and account must not be empty".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("security")
            .args([
                "add-generic-password",
                "-a",
                &account,
                "-s",
                &service,
                "-w",
                &secret,
                "-U",
            ])
            .output()
            .map_err(|err| format!("keychain write failed: {err}"))?;
        if !output.status.success() {
            return Err("keychain rejected the credential".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (service, account, secret);
        unsupported()
    }
}

#[tauri::command]
pub fn keychain_delete(service: String, account: String) -> Result<(), String> {
    if service.is_empty() || account.is_empty() {
        return Err("service and account must not be empty".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("security")
            .args(["delete-generic-password", "-a", &account, "-s", &service])
            .output()
            .map_err(|err| format!("keychain delete failed: {err}"))?;
        // Deleting an absent item is a no-op, same as the local store.
        if !output.status.success() && !String::from_utf8_lossy(&output.stderr).contains("SecKeychainSearchCopyNext") {
            return Err("keychain delete failed".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (service, account);
        unsupported()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_identifiers() {
        assert!(keychain_get(String::new(), "a".into()).is_err());
        assert!(keychain_set("s".into(), String::new(), "secret".into()).is_err());
        assert!(keychain_delete(String::new(), String::new()).is_err());
    }
}
