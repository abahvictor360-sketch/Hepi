// A visible page that asks for the microphone once. Chrome only shows the permission prompt on a
// page the person can see; after that, the hidden speech page can record when they press the mic.
const statusEl = document.getElementById("micStatus")!;
const button = document.getElementById("allowMic") as HTMLButtonElement;

async function ask() {
  button.disabled = true;
  statusEl.textContent = "Waiting for your answer…";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    statusEl.textContent = "Done. You can close this tab and press the microphone in Hepi again.";
    void chrome.runtime.sendMessage({ type: "micAllowed" }).catch(() => {});
    setTimeout(() => window.close(), 1500);
  } catch (e) {
    const name = (e as DOMException).name;
    statusEl.textContent =
      name === "NotFoundError"
        ? "No microphone was found. Plug one in, then try again."
        : "The microphone is blocked. Click the icon at the left of the address bar, allow the microphone, then try again.";
    button.disabled = false;
  }
}
button.addEventListener("click", () => void ask());
void ask();
export {};
