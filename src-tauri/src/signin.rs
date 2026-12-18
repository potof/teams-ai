//! Navigation policy for the two sign-in surfaces. The account's redirects
//! may contain credentials, so only DNS names ever enter the consent state.
use std::collections::BTreeSet;
use url::Url;

fn secure(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

pub(crate) fn teams_page(url: &Url) -> bool {
    secure(url)
        && matches!(
            url.host_str(),
            Some("teams.microsoft.com" | "teams.cloud.microsoft")
        )
}
fn microsoft(url: &Url) -> bool {
    secure(url)
        && matches!(
            url.host_str(),
            Some(
                "login.microsoftonline.com"
                    | "login.microsoft.com"
                    | "login.windows.net"
                    | "login.live.com"
                    | "account.live.com"
                    | "login.microsoftonline-p.com"
                    | "device.login.microsoftonline.com"
                    | "autologon.microsoftazuread-sso.com"
                    | "mysignins.microsoft.com"
                    | "account.activedirectory.windowsazure.com"
            )
        )
}

fn candidate(url: &Url) -> Option<&str> {
    let host = url.domain()?;
    (secure(url)
        && host.len() <= 253
        && host.contains('.')
        && !["localhost", "local", "internal", "home.arpa"]
            .iter()
            .any(|s| host == *s || host.ends_with(&format!(".{s}")))
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        }))
    .then_some(host)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Surface {
    Teams,
    Popup,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Prompt {
    pub host: String,
    pub surface: Surface,
    serial: u64,
}
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Decision {
    Allow,
    Deny,
    Ask(Prompt),
}

#[derive(Default)]
struct Flow {
    authenticating: bool,
    org: Option<String>,
}
#[derive(Default)]
pub(crate) struct SignIn {
    manual: bool,
    pub blocked: bool,
    main: Flow,
    popup: Flow,
    serial: u64,
    pending: Option<Prompt>,
    approved: BTreeSet<String>,
}

impl SignIn {
    pub fn manual(&mut self, active: bool) {
        self.manual = active;
        if !active {
            self.reset_flow();
            self.approved.clear();
        }
    }

    // An organization page from a previous manual session is no longer trusted.
    pub fn resume(&mut self, current: &Url) -> bool {
        if microsoft(current) {
            self.main.authenticating = true;
            return true;
        }
        teams_page(current)
            || candidate(current).is_some_and(|host| {
                self.main.org.as_deref() == Some(host) && self.approved.contains(host)
            })
    }

    pub fn reset_flow(&mut self) {
        self.blocked = false;
        self.pending = None;
        self.main = Flow::default();
        self.popup = Flow::default();
    }

    pub fn current_host(&self) -> Option<&str> {
        self.popup.org.as_deref().or(self.main.org.as_deref())
    }

    // Called only for top-level navigations. No Teams link can authorize
    // an external host. Each window must enter a Microsoft login flow first.
    pub fn navigation(&mut self, surface: Surface, url: &Url) -> Decision {
        use Decision::*;
        if surface == Surface::Popup && url.as_str() == "about:blank" {
            return Allow;
        }
        let flow = match surface {
            Surface::Teams => &mut self.main,
            Surface::Popup => &mut self.popup,
        };
        if teams_page(url) || microsoft(url) {
            self.blocked = false;
            *flow = Flow {
                authenticating: microsoft(url),
                org: None,
            };
            if self.pending.as_ref().is_some_and(|p| p.surface == surface) {
                self.pending = None;
            }
            return Allow;
        }
        if !self.manual || !flow.authenticating {
            return Deny;
        }
        self.blocked = true;
        let Some(host) = candidate(url) else {
            return Deny;
        };
        if self.approved.contains(host) {
            self.blocked = false;
            flow.org = Some(host.into());
            return Allow;
        }
        if self.pending.is_some() || self.approved.len() >= 8 {
            return Deny;
        }
        self.serial += 1;
        let prompt = Prompt {
            host: host.into(),
            surface,
            serial: self.serial,
        };
        self.pending = Some(prompt.clone());
        Ask(prompt)
    }

    pub fn begin_popup(&mut self, url: &Url) -> bool {
        if !self.manual || !microsoft(url) {
            return false;
        }
        self.popup = Flow {
            authenticating: true,
            org: None,
        };
        true
    }

    pub fn popup_closed(&mut self) {
        self.popup = Flow::default();
        if self
            .pending
            .as_ref()
            .is_some_and(|p| p.surface == Surface::Popup)
        {
            self.pending = None;
        }
    }

    pub fn pending(&self, prompt: &Prompt) -> bool {
        self.manual && self.pending.as_ref() == Some(prompt)
    }

    pub fn resolve(&mut self, prompt: &Prompt, yes: bool) -> bool {
        if !self.pending(prompt) {
            return false;
        }
        self.pending = None;
        if yes {
            self.approved.insert(prompt.host.clone());
            self.reset_flow();
        }
        yes
    }
}

#[cfg(test)]
mod tests {
    use super::{Decision::*, Surface::*, *};
    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }
    fn ms() -> Url {
        url("https://login.microsoftonline.com/common/login")
    }
    fn org() -> Url {
        url("https://sso.example.org/saml?code=secret#token")
    }
    fn teams() -> Url {
        url("https://teams.microsoft.com/v2/")
    }
    fn ask(s: &mut SignIn, w: Surface) -> Prompt {
        let Ask(p) = s.navigation(w, &org()) else {
            panic!("no prompt")
        };
        p
    }

    #[test]
    fn federated_login_requires_exact_interactive_approval() {
        let mut s = SignIn::default();
        assert_eq!(s.navigation(Teams, &ms()), Allow);
        assert_eq!(s.navigation(Teams, &org()), Deny);
        s.manual(true);
        s.navigation(Teams, &teams());
        assert_eq!(s.navigation(Teams, &org()), Deny);
        s.navigation(Teams, &ms());
        let p = ask(&mut s, Teams);
        assert_eq!(p.host, "sso.example.org");
        assert!(!format!("{p:?}").contains("secret"));
        assert_eq!(s.navigation(Teams, &org()), Deny);
        assert!(s.resolve(&p, true));
        assert_eq!(s.navigation(Teams, &org()), Deny);
        s.navigation(Teams, &ms());
        assert_eq!(s.navigation(Teams, &org()), Allow);
        assert_eq!(s.current_host(), Some("sso.example.org"));
        assert!(s.resume(&org()));
        assert!(!teams_page(&org()));
        assert!(matches!(
            s.navigation(Teams, &url("https://sso.example.org.evil.example/")),
            Ask(_)
        ));
        s.navigation(Teams, &teams());
        assert_eq!(s.current_host(), None);
        assert_eq!(s.navigation(Teams, &org()), Deny);
        s.manual(false);
        s.manual(true);
        assert!(!s.resume(&org()));
        assert!(s.resume(&teams()));
        s.navigation(Teams, &ms());
        ask(&mut s, Teams);
    }
    #[test]
    fn reject_insecure_hosts_and_stale_approvals() {
        let mut s = SignIn::default();
        s.manual(true);
        s.navigation(Teams, &ms());
        for raw in [
            "http://sso.example.org/",
            "https://sso.example.org:8080/",
            "https://user@sso.example.org/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://x.localhost/",
            "https://tauri.localhost/",
            "https://sso.example.org./",
            "https://login.microsoftonline.com:pw@sso.example.org/",
            "file:///C:/test",
            "javascript:alert(1)",
        ] {
            assert_eq!(s.navigation(Teams, &url(raw)), Deny, "{raw}");
        }
        let first = ask(&mut s, Teams);
        assert!(!s.resolve(&first, false));
        let second = ask(&mut s, Teams);
        assert!(!s.resolve(&first, true));
        s.manual(false);
        assert!(!s.resolve(&second, true));
        assert!(!teams_page(&url("https://fake@teams.microsoft.com/")));
    }
    #[test]
    fn resuming_and_retrying_does_not_grant_unrelated_hosts() {
        let mut s = SignIn::default();
        s.manual(true);
        assert!(!s.resume(&org()));
        assert_eq!(s.navigation(Teams, &org()), Deny);
        assert!(s.resume(&ms()));
        let prompt = ask(&mut s, Teams);
        assert!(s.blocked && s.pending(&prompt));
        assert!(s.resolve(&prompt, true));
        assert!(!s.blocked);
        s.navigation(Teams, &ms());
        assert_eq!(s.navigation(Teams, &org()), Allow);
        assert_eq!(
            s.navigation(Teams, &url("https://sso.example.org:8443/cb")),
            Deny
        );
        assert!(s.blocked);
        let next = s.navigation(Teams, &url("https://second.example.org/mfa"));
        let Ask(p) = next else {
            panic!("second approval required")
        };
        s.reset_flow();
        assert!(!s.resolve(&p, true));
        s.navigation(Teams, &ms());
        assert_eq!(s.navigation(Teams, &org()), Allow);
        assert!(matches!(
            s.navigation(Teams, &url("https://second.example.org/mfa")),
            Ask(_)
        ));
    }
    #[test]
    fn popup_does_not_authorize_the_chat_surface() {
        let mut s = SignIn::default();
        assert!(!s.begin_popup(&ms()));
        s.manual(true);
        assert!(!s.begin_popup(&org()));
        assert!(s.begin_popup(&ms()));
        assert_eq!(s.navigation(Popup, &url("about:blank")), Allow);
        let first = ask(&mut s, Popup);
        s.popup_closed();
        assert!(!s.resolve(&first, true));
        assert!(s.begin_popup(&ms()));
        let p = ask(&mut s, Popup);
        assert!(s.resolve(&p, true));
        assert!(s.begin_popup(&ms()));
        assert_eq!(s.navigation(Popup, &org()), Allow);
        assert_eq!(s.navigation(Teams, &org()), Deny);
        s.popup_closed();
        assert_eq!(s.current_host(), None);
    }
}
