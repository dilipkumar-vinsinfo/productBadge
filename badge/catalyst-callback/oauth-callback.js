// Zoho sends the admin here after Accept: ?code=...&state=...&accounts-server=... (or ?error=...).
// Hands the result to the widget that opened this window, then closes. If the widget can't be
// reached (page opened by hand, or the browser cut the link to it), shows the code to paste instead.
// Kept as a separate file (not inline) so a strict Content-Security-Policy doesn't block it.
;(function () {
  var q = new URLSearchParams(window.location.search)
  var result = {
    source: 'product-badge-oauth',
    code: q.get('code'),
    state: q.get('state'),
    accountsServer: q.get('accounts-server'),
    error: q.get('error'),
  }
  var title = document.getElementById('title')
  var message = document.getElementById('message')

  if (!result.code && !result.error) {
    title.textContent = 'Nothing to finish'
    message.textContent = 'This page is the return address of the Zoho approval in Product Badge. Start from the widget.'
    return
  }

  var opener = null
  try {
    opener = window.opener && !window.opener.closed ? window.opener : null
  } catch (e) {
    opener = null
  }

  if (opener) {
    // Only a one-time code travels: the widget checks `state`, and the code is useless without the app's secret
    opener.postMessage(result, '*')
    if (result.error) {
      title.textContent = 'Not approved'
      message.textContent = 'Zoho answered: ' + result.error + '. You can close this window.'
      return
    }
    title.textContent = 'Approved'
    message.textContent = 'Returning to Product Badge. This window closes by itself.'
    setTimeout(function () {
      window.close()
      setTimeout(function () {
        message.textContent = 'Returning to Product Badge. You can close this window.'
      }, 300)
    }, 800)
    return
  }

  if (result.error) {
    title.textContent = 'Not approved'
    message.textContent = 'Zoho answered: ' + result.error + '. Go back to the widget and click Connect again.'
    return
  }

  // No way back to the widget: let the admin carry the code over by hand
  title.textContent = 'Approved'
  message.textContent =
    'Copy this code. In the Product Badge widget click "The Zoho window showed a code instead of closing?", paste it and click Connect. It works once and expires in about 2 minutes.'
  document.getElementById('code').value = result.code
  document.getElementById('manual').hidden = false
  document.getElementById('copy').addEventListener('click', function () {
    var box = document.getElementById('code')
    box.select()
    var done = function () {
      document.getElementById('copy').textContent = 'Copied'
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(box.value).then(done, function () {
        document.execCommand('copy')
        done()
      })
    } else {
      document.execCommand('copy')
      done()
    }
  })
})()
