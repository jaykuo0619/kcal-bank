import { deriveKey, decryptData, saveKey } from "./crypto.js";

document.getElementById("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("btn"), err = document.getElementById("err");
  btn.disabled = true; err.textContent = "驗證中…";
  try {
    const r = await fetch("data.enc.json", { cache: "no-store" });
    const enc = await r.json();
    const raw = await deriveKey(document.getElementById("pw").value, enc);
    try {
      await decryptData(raw, enc);
    } catch {
      err.textContent = "密碼錯誤";
      btn.disabled = false;
      return;
    }
    saveKey(raw);
    location.href = "./";
  } catch {
    err.textContent = "連線失敗，請再試一次";
  }
  btn.disabled = false;
});
