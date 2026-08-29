function showLoadFailure() {
  var lockScreen = document.getElementById('lock-screen');
  var lockTitle = document.getElementById('lock-title');
  var lockCopy = document.getElementById('lock-copy');
  var lockError = document.getElementById('lock-error');
  if (!lockScreen || !lockTitle || !lockCopy) return;
  lockScreen.classList.remove('hidden');
  lockTitle.textContent = 'Plutus could not finish loading';
  lockCopy.textContent = 'Restart Plutus. If this keeps happening, the encrypted vault remains on this device.';
  if (lockError) lockError.textContent = 'A required application file failed to load or start.';
}

window.addEventListener('error', showLoadFailure, true);
window.addEventListener('unhandledrejection', showLoadFailure);

if (window.__TAURI_INTERNALS__) {
  document.documentElement.dataset.runtime = 'desktop';
}
