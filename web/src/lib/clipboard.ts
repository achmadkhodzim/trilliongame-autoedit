/** Copy text to the clipboard. The dashboard is often opened over plain http on the LAN, where
 *  the Clipboard API is missing, so this falls back to a hidden text area and execCommand.
 *  Pass `within` when the page has a dialog open: its focus trap would pull focus away from a
 *  text area placed outside it. Resolves true when the copy worked. */
export async function copyText(text: string, within?: HTMLElement | null): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // fall through to the old way
    }
  }
  const box = document.createElement('textarea')
  box.value = text
  box.setAttribute('readonly', '')
  box.style.position = 'fixed'
  box.style.top = '0'
  box.style.left = '0'
  box.style.opacity = '0'
  const parent = within ?? document.body
  parent.appendChild(box)
  box.focus()
  box.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  parent.removeChild(box)
  return ok
}
