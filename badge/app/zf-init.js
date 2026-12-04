// Starts Zoho's handshake the moment the SDK has loaded, before the (much larger) widget bundle.
//
// Zoho's page sends its handshake ("__REGISTER__") to the widget frame once, on its own, as the frame loads,
// and the SDK only hears it if ZFAPPS.extension.init() is already listening. Calling init later (e.g. after
// the whole page loaded) sometimes missed it, and then the widget hung on "Connecting to Zoho…" until it was
// reopened. zoho.js picks up this promise instead of calling init itself.
// Kept as a separate file (not inline) so a strict Content-Security-Policy doesn't block it.
;(function () {
  try {
    if (window.ZFAPPS && window.ZFAPPS.extension && typeof window.ZFAPPS.extension.init === 'function') {
      window.__pbZohoInit = window.ZFAPPS.extension.init()
    }
  } catch (e) {
    /* zoho.js falls back to calling init itself */
  }
})()
