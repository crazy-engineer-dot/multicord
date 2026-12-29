import type { DiscordAccount } from '../preload/preload'

declare global {
  interface Window {
    api: {
      invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>
      on: (channel: string, cb: (arg: unknown) => void) => void
      off: (channel: string) => void
      send: (channel: string, ...args: unknown[]) => void
    }
  }
}

const api = window.api as Window['api']

const accountsEl = document.getElementById('accounts')!
const contentEl = document.getElementById('content')!
const addBtn = document.getElementById('addAccount')!
const openSettings = document.getElementById('openSettings')!
const settingsModal = document.getElementById('settingsModal')!
const addModal = document.getElementById('addModal')!
const extPathInput = document.getElementById('extPath') as HTMLInputElement
const browseExtBtn = document.getElementById('browseExt')!
const saveExtBtn = document.getElementById('saveExt')!
const closeSettingsBtn = document.getElementById('closeSettings')!
const acctNameInput = document.getElementById('acctName') as HTMLInputElement
const acctAvatarInput = document.getElementById('acctAvatar') as HTMLInputElement
const addAcctCreateBtn = document.getElementById('addAcctCreate')!
const closeAddBtn = document.getElementById('closeAdd')!
const ctxMenu = document.getElementById('ctxMenu')!
const toastEl = document.getElementById('toast')!

let accounts: DiscordAccount[] = []
let activeId: string | null = null
let ctxTargetId: string | null = null

function toast(msg: string) {
  toastEl.textContent = msg
  toastEl.classList.add('show')
  setTimeout(() => toastEl.classList.remove('show'), 2500)
}

async function loadState() {
  try { accounts = await api.invoke<DiscordAccount[]>('accounts.list') } catch { accounts = [] }
  try {
    const p = await api.invoke<string | null>('extension.getPath')
    extPathInput.value = p ?? ''
  } catch { void 0 }
  render()
}

function render() {
  accountsEl.innerHTML = ''
  for (const acct of accounts) {
    const div = document.createElement('div')
    div.className = `account ${acct.id === activeId ? 'active' : ''}`
    div.dataset.id = acct.id
    const avatar = acct.avatarUrl ? `<img class="avatar" src="${escapeHtml(acct.avatarUrl)}" alt="" />` : `<div class="avatar"></div>`
    div.innerHTML = `
      ${avatar}
      <div class="account-info">
        <div class="account-name">${escapeHtml(acct.name)}</div>
        <div class="account-meta">${formatDate(acct.lastAccessed)} \u00b7 isolated session</div>
      </div>
      <span class="status-dot ${acct.id === activeId ? '' : 'off'}"></span>
    `
    div.addEventListener('click', () => switchAccount(acct.id))
    div.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      ctxTargetId = acct.id
      ctxMenu.style.left = `${e.clientX}px`
      ctxMenu.style.top = `${e.clientY}px`
      ctxMenu.style.display = 'block'
    })
    accountsEl.appendChild(div)
  }
  if (activeId) contentEl.innerHTML = ''
  else contentEl.innerHTML = '<div class="empty">Select an account from the sidebar to open Discord.</div>'
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

function formatDate(ts: number) {
  return new Date(ts).toLocaleString()
}

async function switchAccount(id: string) {
  await api.invoke('accounts.switch', id)
  activeId = id
  render()
}

async function addAccount() {
  const name = acctNameInput.value.trim()
  if (!name) { toast('Enter a name'); return }
  await api.invoke('accounts.add', { name, avatarUrl: acctAvatarInput.value.trim() || undefined })
  acctNameInput.value = ''
  acctAvatarInput.value = ''
  closeModal(addModal)
  await loadState()
  toast('Account added')
}

async function removeAccount(id: string) {
  if (!confirm('Remove this account? Its session data will be deleted.')) return
  await api.invoke('accounts.remove', id)
  activeId = null
  await loadState()
  toast('Account removed')
}

async function clearSession(id: string) {
  await api.invoke('accounts.clearSession', id)
  toast('Session cleared for this account only')
}

async function loadExtension() {
  const p = extPathInput.value.trim()
  await api.invoke('extension.setPath', p || null)
  extPathInput.value = p || ''
  closeModal(settingsModal)
  toast(p ? 'Extension path saved' : 'Extension path cleared')
}

function openModal(el: HTMLElement) { el.style.display = 'flex' }
function closeModal(el: HTMLElement) { el.style.display = 'none' }

window.addEventListener('click', (e) => {
  if (e.target === settingsModal) closeModal(settingsModal)
  if (e.target === addModal) closeModal(addModal)
})
window.addEventListener('click', () => { ctxMenu.style.display = 'none' })
ctxMenu.addEventListener('click', (e) => {
  const target = e.target as HTMLElement
  const action = target.dataset.action
  if (!action || !ctxTargetId) return
  ctxMenu.style.display = 'none'
  if (action === 'rename') {
    const name = prompt('New name')
    if (name) { /* rename not exposed; keep simple */ toast('Rename not implemented') }
  } else if (action === 'clear') { clearSession(ctxTargetId) }
  else if (action === 'remove') { removeAccount(ctxTargetId) }
  ctxTargetId = null
})

api.on('accounts-changed', () => { void loadState() })
api.on('active-account-changed', (arg) => { activeId = (arg as string) ?? null; render() })
api.on('extension-changed', () => { void loadState() })

addBtn.addEventListener('click', () => openModal(addModal))
openSettings.addEventListener('click', () => openModal(settingsModal))
closeSettingsBtn.addEventListener('click', () => closeModal(settingsModal))
closeAddBtn.addEventListener('click', () => closeModal(addModal))
browseExtBtn.addEventListener('click', async () => {
  const p = await api.invoke<string>('extension.getPath')
  ;(document.getElementById('extPath') as HTMLInputElement).value = p ?? ''
  openModal(settingsModal)
})
saveExtBtn.addEventListener('click', loadExtension)
addAcctCreateBtn.addEventListener('click', addAccount)

void loadState()
