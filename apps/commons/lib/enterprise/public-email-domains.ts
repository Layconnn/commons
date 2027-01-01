// Email providers anyone can sign up with (H7 FRD, FR-56): a workspace can't
// add one of these, since no organization speaks for everyone who uses it.
// Proving a domain through DNS is the real check; this list only says no
// sooner and more kindly.
export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "hotmail.co.uk", "hotmail.fr", "live.com", "live.co.uk", "msn.com", "passport.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.co.in", "yahoo.co.jp", "yahoo.fr", "yahoo.de", "ymail.com", "rocketmail.com", "aol.com", "aim.com",
  "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "tutanota.com", "tuta.io", "tutamail.com",
  "gmx.com", "gmx.net", "gmx.de", "gmx.at", "web.de", "t-online.de", "freenet.de", "mail.com", "email.com", "zoho.com", "zohomail.com",
  "yandex.com", "yandex.ru", "ya.ru", "mail.ru", "inbox.ru", "list.ru", "bk.ru", "qq.com", "163.com", "126.com", "sina.com", "foxmail.com",
  "naver.com", "hanmail.net", "daum.net", "rediffmail.com", "orange.fr", "wanadoo.fr", "free.fr", "laposte.net", "sfr.fr", "libero.it",
  "virgilio.it", "uol.com.br", "bol.com.br", "terra.com.br", "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "cox.net", "btinternet.com",
  "sky.com", "fastmail.com", "fastmail.fm", "hey.com", "hushmail.com", "mailinator.com", "guerrillamail.com", "duck.com", "simplelogin.com",
]);

// The domain of an email address, lower-case; null when there isn't one.
export function emailDomain(email: string | null | undefined): string | null {
  const at = email?.lastIndexOf("@") ?? -1;
  return at > 0 ? email!.slice(at + 1).trim().toLowerCase() || null : null;
}
