import { app, BrowserWindow, BrowserView, session, ipcMain, screen } from 'electron'
import path from 'node:path'
import Store from 'electron-store'

export interface DiscordAccount {
  id: string
  name: string
  avatarUrl: string | null
  partition: string
  createdAt: number
  lastAccessed: number
  isActive: boolean
}

interface AppSettings {
  extensionPath: string | null
}

interface StoreSchema {
  accounts: DiscordAccount[]
  settings: AppSettings
}

const store = new Store<StoreSchema>({
  defaults: { accounts: [], settings: { extensionPath: null } },
})

const DISCORD_URL = 'https://discord.com/app'
const SIDEBAR_WIDTH = 260

let mainWindow: BrowserWindow | null = null
const views = new Map<string, BrowserView>()
let activeAccountId: string | null = null
let extensionPath: string | null = null
const loadedExtensions = new Set<string>()

function getAccounts(): DiscordAccount[] {
  return store.get('accounts') ?? []
}

function saveAccounts(accounts: DiscordAccount[]) {
  store.set('accounts', accounts)
}

function partitionFor(accountId: string): string {
  return `persist:discord-${accountId}`
}

function getViewBounds(win: BrowserWindow): Electron.Rectangle {
  const [w, h] = win.getContentSize()
  return { x: SIDEBAR_WIDTH, y: 0, width: Math.max(0, w - SIDEBAR_WIDTH), height: h }
}

function createView(account: DiscordAccount, win: BrowserWindow): BrowserView {
  const view = new BrowserView({ webPreferences: { partition: account.partition } })
  view.webContents.loadURL(DISCORD_URL)
  view.setBounds(getViewBounds(win))
  view.setAutoResize({ width: true, height: true })
  views.set(account.id, view)
  return view
}

function attachView(accountId: string) {
  const view = views.get(accountId)
  if (!view || !mainWindow) return
  const win = mainWindow
  const existing = win.getBrowserViews()
  for (const v of existing) win.removeBrowserView(v)
  win.addBrowserView(view)
  view.setBounds(getViewBounds(win))
  activeAccountId = accountId
  const acct = getAccounts().find((a) => a.id === accountId)
  if (acct) {
    acct.lastAccessed = Date.now()
    saveAccounts(getAccounts().map((a) => (a.id === accountId ? { ...acct } : a)))
  }
  mainWindow.webContents.send('active-account-changed', accountId)
}

function detachAll() {
  if (!mainWindow) return
  for (const v of mainWindow.getBrowserViews()) mainWindow.removeBrowserView(v)
}

async function ensureExtensionLoaded(partitionId: string, targetPath: string | null) {
  if (!targetPath) return
  const key = `${partitionId}:${targetPath}`
  if (loadedExtensions.has(key)) return
  try {
    await session.fromPartition(partitionId).loadExtension(targetPath)
    loadedExtensions.add(key)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!msg.includes('already loaded')) {
      console.error(`[multicord] failed to load extension into ${partitionId}:`, msg)
    } else {
      loadedExtensions.add(key)
    }
  }
}

async function loadExtensionIntoAll(targetPath: string | null) {
  extensionPath = targetPath
  if (!targetPath) return
  for (const acct of getAccounts()) {
    await ensureExtensionLoaded(acct.partition, targetPath)
  }
}

function reloadActive() {
  if (!activeAccountId) return
  const view = views.get(activeAccountId)
  if (view) view.webContents.reload()
}

async function clearSession(accountId: string) {
  const part = session.fromPartition(partitionFor(accountId))
  try {
    await part.clearStorageData()
  } catch (err) {
    console.error('[multicord] clearStorageData failed:', err)
  }
  const view = views.get(accountId)
  if (view) {
    try { view.webContents.stop() } catch { void 0 }
    view.webContents.loadURL(DISCORD_URL)
  }
  loadedExtensions.delete(`${partitionFor(accountId)}:${extensionPath ?? ''}`)
  if (extensionPath) await ensureExtensionLoaded(partitionFor(accountId), extensionPath)
  if (activeAccountId === accountId) reloadActive()
}

function createWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize
  mainWindow = new BrowserWindow({
    width: Math.min(1200, sw),
    height: Math.min(800, sh),
    minWidth: 900,
    minHeight: 600,
    title: 'MultiCord',
    webPreferences: {
      preload: path.join(__dirname, '../.vite/preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  })

  const isDev = process.env.ELECTRON_DEV === '1'
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173')
  } else {
    mainWindow.loadFile(path.join(__dirname, '../.vite/renderer/index.html'))
  }

  mainWindow.on('resize', () => {
    if (activeAccountId) {
      const view = views.get(activeAccountId)
      if (view) view.setBounds(getViewBounds(mainWindow!))
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  // Restore sessions + load extensions into every account partition on start.
  const accounts = getAccounts()
  for (const acct of accounts) {
    createView(acct, mainWindow)
  }
  if (store.get('settings.extensionPath')) {
    void loadExtensionIntoAll(store.get('settings.extensionPath'))
  }

  // Attach the previously active account, or the first one.
  const first = accounts[0]
  if (first) attachView(first.id)

  ipcMain.handle('accounts.list', () => getAccounts())
  ipcMain.handle('accounts.add', (_event, account: Omit<DiscordAccount, 'id' | 'partition' | 'createdAt' | 'lastAccessed' | 'isActive'>) => {
    const id = crypto.randomUUID()
    const now = Date.now()
    const acct: DiscordAccount = {
      id,
      name: account.name,
      avatarUrl: account.avatarUrl ?? null,
      partition: partitionFor(id),
      createdAt: now,
      lastAccessed: now,
      isActive: false,
    }
    const accounts = getAccounts()
    accounts.push(acct)
    saveAccounts(accounts)
    createView(acct, mainWindow!)
    void loadExtensionIntoAll(extensionPath)
    mainWindow!.webContents.send('accounts-changed', getAccounts())
    return acct
  })
  ipcMain.handle('accounts.remove', async (_event, id: string) => {
    detachAll()
    const view = views.get(id)
    if (view) views.delete(id)
    const accounts = getAccounts().filter((a) => a.id !== id)
    saveAccounts(accounts)
    if (activeAccountId === id) activeAccountId = null
    const next = accounts[0]
    if (next) attachView(next.id)
    else if (mainWindow) mainWindow.webContents.send('active-account-changed', null)
    mainWindow!.webContents.send('accounts-changed', accounts)
    return { ok: true }
  })
  ipcMain.handle('accounts.switch', (_event, id: string) => {
    const accounts = getAccounts()
    if (!accounts.some((a) => a.id === id)) return false
    attachView(id)
    return true
  })
  ipcMain.handle('accounts.clearSession', async (_event, id: string) => {
    await clearSession(id)
    return { ok: true }
  })
  ipcMain.handle('extension.getPath', () => extensionPath ?? store.get('settings.extensionPath') ?? null)
  ipcMain.handle('extension.setPath', async (_event, p: string | null) => {
    store.set('settings.extensionPath', p ?? null)
    extensionPath = p ?? null
    loadedExtensions.clear()
    if (p) {
      await loadExtensionIntoAll(p)
      reloadActive()
    }
    mainWindow!.webContents.send('extension-changed', p ?? null)
    return { ok: true }
  })
  ipcMain.handle('extension.load', async () => {
    if (!extensionPath) return { ok: false, error: 'no path configured' }
    await loadExtensionIntoAll(extensionPath)
    reloadActive()
    return { ok: true }
  })
}

app.whenReady().then(createWindow)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})
