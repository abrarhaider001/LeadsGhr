import { checkExtensionLicense } from '@leadsghr/license/extension'

// LeadsGhr Zillow does its work on its page (settings.html), not here. The background worker only checks the license
// at every browser start (the popup and the page check again when they open).
chrome.runtime.onStartup.addListener(() => {
  void checkExtensionLicense('zillow', { force: true }).catch(() => undefined)
})
