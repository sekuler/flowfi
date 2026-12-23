const NICKNAME_KEY = "flowfi-nickname";

// Local display nickname, shown only in this browser — not a global username
// registry. Stored per address, so switching wallets never shows another wallet's name.
function nicknameKey(address: string) {
  return `${NICKNAME_KEY}-${address.toLowerCase()}`;
}

export function getNickname(address: string): string | null {
  return localStorage.getItem(nicknameKey(address));
}

export function setNickname(address: string, name: string) {
  localStorage.setItem(nicknameKey(address), name.trim());
}

export function clearNickname(address: string) {
  localStorage.removeItem(nicknameKey(address));
}
