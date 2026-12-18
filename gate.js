// GitHub Pages 版的門禁：資料以 AES-GCM 加密放在 data.enc.json，
// 用登入時由密碼導出的金鑰（存在這台裝置的 localStorage）在瀏覽器內解密。
import { loadKey, decryptData, clearKey } from "./crypto.js";

async function start() {
  const key = await loadKey();
  if (!key) { location.replace("login.html"); return; }
  let data;
  try {
    const r = await fetch("data.enc.json", { cache: "no-store" });
    data = await decryptData(key, await r.json());
  } catch {
    clearKey();
    location.replace("login.html");
    return;
  }
  window.__PREVIEW__ = data;
  await import("./app.js?v=cf13c6e25f");
  const out = document.querySelector(".logout");
  if (out) {
    out.hidden = false;
    out.setAttribute("href", "login.html");
    out.addEventListener("click", () => clearKey());
  }
}
start();
