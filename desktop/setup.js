'use strict'

const form = document.getElementById('setup-form')
const emailInput = document.getElementById('email')
const passwordInput = document.getElementById('password')
const confirmInput = document.getElementById('confirm')
const errorBox = document.getElementById('error')
const submitButton = document.getElementById('submit')
const cancelButton = document.getElementById('cancel')
const versionLabel = document.getElementById('version')
const dataDirLabel = document.getElementById('data-dir')

const bridge = window.ledgerlyDesktop

function showError(message) {
  errorBox.textContent = message
  errorBox.hidden = false
}

function clearError() {
  errorBox.hidden = true
  errorBox.textContent = ''
}

if (bridge?.info) {
  bridge
    .info()
    .then((info) => {
      versionLabel.textContent = `Ledgerly ${info.version} · Electron ${info.electron}`
      dataDirLabel.textContent = info.dataDir
    })
    .catch(() => {})
}

form.addEventListener('submit', async (event) => {
  event.preventDefault()
  clearError()

  if (!bridge) {
    showError('The desktop bridge did not load. Please restart Ledgerly.')
    return
  }

  submitButton.disabled = true
  submitButton.textContent = 'Starting…'
  try {
    const result = await bridge.submitSetup({
      email: emailInput.value,
      password: passwordInput.value,
      confirm: confirmInput.value,
    })
    if (!result?.ok) {
      showError(result?.error ?? 'Setup failed. Please try again.')
      submitButton.disabled = false
      submitButton.textContent = 'Create and start Ledgerly'
    }
  } catch (error) {
    showError(String(error?.message ?? error))
    submitButton.disabled = false
    submitButton.textContent = 'Create and start Ledgerly'
  }
})

cancelButton.addEventListener('click', () => {
  bridge?.cancelSetup?.()
})

// Enter in any field submits; Escape quits setup.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') bridge?.cancelSetup?.()
})
