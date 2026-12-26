import { flushOfflineCleanup } from './offline';
import { registerPlugin } from '@capacitor/core';
import type { StateStorage } from 'zustand/middleware';
import { isNativeApp } from './community';

interface CredentialVault {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}
const vault = registerPlugin<CredentialVault>('OurssCredentialVault');
let storageError = false;
let pendingWrite: Promise<void> = Promise.resolve();
export const flushAuthStorage = async () => { await pendingWrite; await flushOfflineCleanup(); };
function writeInOrder(write: () => Promise<void>): Promise<void> {
  pendingWrite = pendingWrite.then(write);
  return pendingWrite.catch(failed);
}
export const hasAuthStorageError = () => storageError;
function failed(error: unknown): never {
  storageError = true;
  window.dispatchEvent(new Event('ourss-auth-storage-error'));
  throw error;
}

/** Native credentials never fall back to browser storage if the vault is unavailable. */
export const authStorage: StateStorage = {
  getItem: (key) => isNativeApp()
    ? vault.get({ key }).then(result => result.value).catch(failed)
    : localStorage.getItem(key),
  setItem: (key, value) => isNativeApp()
    ? writeInOrder(() => vault.set({ key, value }))
    : localStorage.setItem(key, value),
  removeItem: (key) => isNativeApp()
    ? writeInOrder(() => vault.remove({ key }))
    : localStorage.removeItem(key),
};
