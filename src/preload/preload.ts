import { contextBridge, ipcRenderer } from 'electron'

export type DiscordAccount = {
  id: string
  name: string
  avatarUrl: string | null
  partition: string
  createdAt: number
  lastAccessed: number
  isActive: boolean
}

type Listener = (event: unknown, ...args: unknown[]) => void

const listeners = new Map<string, Listener>()

function on<T = unknown>(channel: string, cb: (arg: T) => void) {
  const listener: Listener = (_event, arg) => cb(arg as T)
  ipcRenderer.on(channel, listener)
  listeners.set(channel, listener)
}

function off(channel: string) {
  const l = listeners.get(channel)
  if (l) ipcRenderer.removeListener(channel, l)
  listeners.delete(channel)
}

contextBridge.exposeInMainWorld('api', {
  invoke: <T = unknown>(channel: string, ...args: unknown[]): Promise<T> =>
    ipcRenderer.invoke(channel, ...args),
  on,
  off,
  send: (channel: string, ...args: unknown[]) => ipcRenderer.send(channel, ...args),
})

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
