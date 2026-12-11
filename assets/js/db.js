/**
 * Offline Lab Management System - IndexedDB Data Layer
 * 100% Client-Side, Zero External Dependencies, Persistent across browser restarts.
 */

const DB_NAME = 'LabManagementDB';
const DB_VERSION = 1;

class LabDB {
  constructor() {
    this.db = null;
  }

  async init() {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        // Stores
        if (!db.objectStoreNames.contains('lab_profiles')) {
          db.createObjectStore('lab_profiles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('users')) {
          const userStore = db.createObjectStore('users', { keyPath: 'id' });
          userStore.createIndex('labId', 'labId', { unique: false });
          userStore.createIndex('username', 'username', { unique: false });
        }
        if (!db.objectStoreNames.contains('doctors')) {
          const docStore = db.createObjectStore('doctors', { keyPath: 'id' });
          docStore.createIndex('labId', 'labId', { unique: false });
        }
        if (!db.objectStoreNames.contains('test_catalog')) {
          const testStore = db.createObjectStore('test_catalog', { keyPath: 'id' });
          testStore.createIndex('labId', 'labId', { unique: false });
        }
        if (!db.objectStoreNames.contains('patients')) {
          const patStore = db.createObjectStore('patients', { keyPath: 'id' });
          patStore.createIndex('labId', 'labId', { unique: false });
          patStore.createIndex('date', 'date', { unique: false });
          patStore.createIndex('doctorId', 'doctorId', { unique: false });
        }
        if (!db.objectStoreNames.contains('reports')) {
          const repStore = db.createObjectStore('reports', { keyPath: 'id' });
          repStore.createIndex('patientId', 'patientId', { unique: false });
          repStore.createIndex('labId', 'labId', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      request.onsuccess = (event) => {
        this.db = event.target.result;
        this.db.onversionchange = () => {
          if (this.db) {
            this.db.close();
            this.db = null;
          }
        };
        resolve(this.db);
      };

      request.onblocked = (event) => {
        console.warn('IndexedDB connection blocked by another open tab or window.');
      };

      request.onerror = (event) => {
        console.error('IndexedDB opening error:', event.target.error);
        reject(event.target.error);
      };
    });
  }

  // Generic Get All
  async getAll(storeName, filterFn = null) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([storeName], 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.getAll();

      request.onsuccess = () => {
        const results = request.result || [];
        if (filterFn) {
          resolve(results.filter(filterFn));
        } else {
          resolve(results);
        }
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Generic Get by Key
  async get(storeName, key) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([storeName], 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  // Generic Add
  async add(storeName, item) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([storeName], 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.add(item);

      request.onsuccess = () => {
        if (storeName !== 'settings' && window.backupManager && typeof window.backupManager.scheduleAutoBackup === 'function') {
          window.backupManager.scheduleAutoBackup();
        }
        resolve(item);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Generic Put (Update or Insert)
  async put(storeName, item) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([storeName], 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.put(item);

      request.onsuccess = () => {
        if (storeName !== 'settings' && window.backupManager && typeof window.backupManager.scheduleAutoBackup === 'function') {
          window.backupManager.scheduleAutoBackup();
        }
        resolve(item);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Generic Delete
  async delete(storeName, key) {
    await this.init();
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction([storeName], 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.delete(key);

      request.onsuccess = () => {
        if (storeName !== 'settings' && window.backupManager && typeof window.backupManager.scheduleAutoBackup === 'function') {
          window.backupManager.scheduleAutoBackup();
        }
        resolve(true);
      };
      request.onerror = () => reject(request.error);
    });
  }

  // Full Database Export (for 1-click offline backup)
  async exportDatabase() {
    await this.init();
    const stores = ['lab_profiles', 'users', 'doctors', 'test_catalog', 'patients', 'reports', 'settings'];
    const backupData = {
      version: 1,
      exportedAt: new Date().toISOString(),
      stores: {}
    };

    for (const store of stores) {
      const items = await this.getAll(store);
      if (store === 'users') {
        // STRICT RULE: Backup file me sirf User ID aur profile details hongi, PIN ya Password bilkul save nahi hoga
        backupData.stores[store] = items.map(user => {
          const sanitized = { ...user };
          delete sanitized.pin;
          delete sanitized.pinHash;
          delete sanitized.pinSalt;
          delete sanitized.password;
          return sanitized;
        });
      } else {
        backupData.stores[store] = items;
      }
    }

    return backupData;
  }

  _stripDangerousKeys(val) {
    if (Array.isArray(val)) return val.map(v => this._stripDangerousKeys(v));
    if (val && typeof val === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(val)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        clean[k] = this._stripDangerousKeys(v);
      }
      return clean;
    }
    return val;
  }

  // Full Database Restore (from 1-click offline backup)
  async importDatabase(backupData) {
    await this.init();
    const safeBackup = this._stripDangerousKeys(backupData);
    if (!safeBackup || typeof safeBackup !== 'object' || !safeBackup.stores || typeof safeBackup.stores !== 'object') {
      throw new Error('Invalid backup file format');
    }

    const stores = Object.keys(safeBackup.stores);
    for (const storeName of stores) {
      if (!this.db.objectStoreNames.contains(storeName)) continue;

      const rawItems = safeBackup.stores[storeName];
      if (!Array.isArray(rawItems)) continue;

      const items = rawItems.map(item => {
        if (!item || typeof item !== 'object') return item;
        if (storeName === 'users') {
          const cleanUser = { ...item };
          delete cleanUser.pin;
          delete cleanUser.password;
          return cleanUser;
        }
        if (storeName === 'lab_profiles' && typeof item.logoBase64 === 'string') {
          const safeLogo = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(item.logoBase64.trim())
            ? item.logoBase64.trim()
            : '';
          return { ...item, logoBase64: safeLogo };
        }
        return item;
      });

      await new Promise((resolve, reject) => {
        const transaction = this.db.transaction([storeName], 'readwrite');
        const store = transaction.objectStore(storeName);
        store.clear();

        items.forEach((item) => {
          if (item && typeof item === 'object') store.put(item);
        });

        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
    }

    return true;
  }
}

// Global instance
window.labDB = new LabDB();
