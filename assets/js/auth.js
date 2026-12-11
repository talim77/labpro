/**
 * Offline Lab Management System - Auth & Permissions Manager
 * Persistent across multiple HTML pages via localStorage.
 * Zero hardcoded or default logged-in accounts.
 * Prompts fresh setup if database has no registered lab.
 */

class AuthManager {
  constructor() {
    this.currentLab = null;
    this.currentUser = null;
  }

  async init() {
    await window.labDB.init();

    // Check if any lab exists
    let labs = await window.labDB.getAll('lab_profiles');

    // Clean up old default dummy demo lab ('lab_default') if present without real user patients
    if (labs && labs.some(l => l.id === 'lab_default')) {
      const defaultPatients = await window.labDB.getAll('patients', p => p.labId === 'lab_default');
      if (!defaultPatients || defaultPatients.length === 0) {
        try {
          await window.labDB.delete('lab_profiles', 'lab_default');
          const defaultUsers = await window.labDB.getAll('users', u => u.labId === 'lab_default');
          for (const u of defaultUsers) {
            await window.labDB.delete('users', u.id);
          }
          const defaultDocs = await window.labDB.getAll('doctors', d => d.labId === 'lab_default');
          for (const d of defaultDocs) {
            await window.labDB.delete('doctors', d.id);
          }
          const defaultTests = await window.labDB.getAll('test_catalog', t => t.labId === 'lab_default');
          for (const t of defaultTests) {
            await window.labDB.delete('test_catalog', t.id);
          }
        } catch (e) {
          console.warn('Error clearing default demo lab records:', e);
        }
        localStorage.removeItem('active_user_lab_default');
        if (localStorage.getItem('active_lab_id') === 'lab_default') {
          localStorage.removeItem('active_lab_id');
        }
        labs = labs.filter(l => l.id !== 'lab_default');
      }
    }

    // If no labs exist at all -> Prompt first-time fresh lab setup
    if (!labs || labs.length === 0) {
      this.currentLab = null;
      this.currentUser = null;
      localStorage.removeItem('active_lab_id');
      return { needsLabSetup: true, currentLab: null, currentUser: null };
    }

    // Load active lab ID
    const savedLabId = localStorage.getItem('active_lab_id');
    this.currentLab = labs.find(l => l.id === savedLabId) || labs[0];
    localStorage.setItem('active_lab_id', this.currentLab.id);

    // Make sure default tests exist for active lab
    if (window.testCatalogManager) {
      await window.testCatalogManager.ensureDefaultTests(this.currentLab.id);
    }

    // Load active user session from localStorage (only if previously logged in)
    const savedUserJson = localStorage.getItem('active_user_' + this.currentLab.id);
    if (savedUserJson) {
      try {
        const parsed = JSON.parse(savedUserJson);
        const userInDb = await window.labDB.get('users', parsed.id);
        if (userInDb && userInDb.active && userInDb.labId === this.currentLab.id) {
          this.currentUser = userInDb;
        } else {
          this.currentUser = null;
          localStorage.removeItem('active_user_' + this.currentLab.id);
        }
      } catch (e) {
        this.currentUser = null;
        localStorage.removeItem('active_user_' + this.currentLab.id);
      }
    } else {
      this.currentUser = null;
    }

    // STRICT RULE: DO NOT AUTO-LOGIN!
    // If not logged in, this.currentUser remains null.

    return { needsLabSetup: false, currentLab: this.currentLab, currentUser: this.currentUser };
  }

  // Create a new Lab Profile and its Admin
  async createLabAccount(labData, adminData) {
    const cleanPin = String(adminData.pin || '').trim();
    if (cleanPin.length < 4) {
      throw new Error('Admin Security PIN kam se kam 4 digits/characters ka hona chahiye.');
    }

    const labId = 'lab_' + Math.random().toString(36).substr(2, 9);
    const newLab = {
      id: labId,
      name: (labData.name || 'Pathology Lab').trim(),
      tagline: (labData.tagline || 'Clinical Pathology & Diagnostic Centre').trim(),
      address: (labData.address || '').trim(),
      phone: (labData.phone || '').trim(),
      email: (labData.email || '').trim(),
      regNo: (labData.regNo || '').trim(),
      technologistName: (labData.technologistName || 'Lab Technician (DMLT)').trim(),
      pathologistName: (labData.pathologistName || 'Consultant Pathologist (MD)').trim(),
      letterheadTopMargin: parseInt(labData.letterheadTopMargin) || 50,
      logoBase64: this.sanitizeLogoBase64(labData.logoBase64 || ''),
      createdAt: new Date().toISOString()
    };

    await window.labDB.add('lab_profiles', newLab);

    // Create Admin User with salted PBKDF2 hash (never store plaintext PIN)
    const adminId = 'usr_' + Math.random().toString(36).substr(2, 9);
    const pinSalt = this.generateSalt();
    const pinHash = await this.hashPin(cleanPin, pinSalt);
    const adminUser = {
      id: adminId,
      labId: labId,
      name: (adminData.name || 'Lab Admin').trim(),
      username: adminData.username.toLowerCase().trim(),
      phone: (adminData.phone || labData.phone || '').trim(),
      pinSalt: pinSalt,
      pinHash: pinHash,
      role: 'admin',
      isActivated: true,
      permissions: {
        canChangeTestRate: true,
        canEditTest: true,
        canDeleteTest: true,
        canEditDoctor: true,
        canDeleteDoctor: true,
        canGiveDiscount: true
      },
      active: true,
      createdAt: new Date().toISOString()
    };

    await window.labDB.add('users', adminUser);
    
    // Auto-seed default tests with standard reference ranges
    if (window.testCatalogManager) {
      await window.testCatalogManager.ensureDefaultTests(labId);
    }

    this.currentLab = newLab;
    this.currentUser = adminUser;
    localStorage.setItem('active_lab_id', labId);

    const safeUser = { ...adminUser };
    delete safeUser.pin;
    delete safeUser.pinHash;
    localStorage.setItem('active_user_' + labId, JSON.stringify(safeUser));

    return { lab: newLab, user: safeUser };
  }

  // Switch to another lab
  async switchLab(labId) {
    const lab = await window.labDB.get('lab_profiles', labId);
    if (!lab) return false;

    this.currentLab = lab;
    localStorage.setItem('active_lab_id', labId);
    this.currentUser = null;
    localStorage.removeItem('active_user_' + labId);
    await window.testCatalogManager.ensureDefaultTests(labId);
    return true;
  }

  sanitizeLogoBase64(val) {
    if (!val || typeof val !== 'string') return '';
    const trimmed = val.trim();
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(trimmed) ? trimmed : '';
  }

  generateSalt(byteLen = 16) {
    const arr = new Uint8Array(byteLen);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < byteLen; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  timingSafeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  // Legacy unsalted-salt SHA-256 helper kept strictly for migrating pre-existing records on login
  async legacyHashPin(pin) {
    if (!pin) return '';
    const pinStr = String(pin).trim();
    try {
      if (window.crypto && window.crypto.subtle) {
        const msgBuffer = new TextEncoder().encode(pinStr + '_lab_secret_salt_2026');
        const hashBuffer = await window.crypto.subtle.digest('SHA-256', msgBuffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {}
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    const str = pinStr + '_lab_secret_salt_2026';
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'h_' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  }

  // Per-user salted PBKDF2-SHA-256 hash helper (with pure JS fallback)
  async hashPin(pin, saltHex = '') {
    if (!pin) return '';
    const pinStr = String(pin).trim();
    if (!saltHex) {
      return await this.legacyHashPin(pinStr);
    }
    try {
      if (window.crypto && window.crypto.subtle) {
        const enc = new TextEncoder();
        const keyMaterial = await window.crypto.subtle.importKey(
          'raw',
          enc.encode(pinStr),
          'PBKDF2',
          false,
          ['deriveBits']
        );
        const saltBytes = new Uint8Array(Math.floor(saltHex.length / 2));
        for (let i = 0; i < saltBytes.length; i++) {
          saltBytes[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16) || 0;
        }
        const derived = await window.crypto.subtle.deriveBits(
          { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
          keyMaterial,
          256
        );
        return 'pbkdf2_' + Array.from(new Uint8Array(derived)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {}
    let acc = saltHex + ':' + pinStr;
    for (let round = 0; round < 500; round++) {
      let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
      const str = acc + ':' + round;
      for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
      }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      acc = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
    }
    return 'h2_' + acc;
  }

  _getLockoutKey(scope = 'login') {
    return `labpro_lockout_${this.currentLab?.id || 'default'}_${scope}`;
  }

  _checkLockout(scope = 'login') {
    try {
      const raw = sessionStorage.getItem(this._getLockoutKey(scope));
      if (!raw) return 0;
      const data = JSON.parse(raw);
      if (data.lockedUntil && Date.now() < data.lockedUntil) {
        return Math.ceil((data.lockedUntil - Date.now()) / 1000);
      }
      if (data.lockedUntil && Date.now() >= data.lockedUntil) {
        sessionStorage.removeItem(this._getLockoutKey(scope));
      }
      return 0;
    } catch {
      return 0;
    }
  }

  _recordFailedAttempt(scope = 'login') {
    try {
      const key = this._getLockoutKey(scope);
      const raw = sessionStorage.getItem(key);
      const data = raw ? JSON.parse(raw) : { attempts: 0 };
      const attempts = (data.attempts || 0) + 1;
      if (attempts >= 5) {
        sessionStorage.setItem(key, JSON.stringify({ attempts, lockedUntil: Date.now() + 60000 }));
        return { locked: true, waitSec: 60 };
      }
      sessionStorage.setItem(key, JSON.stringify({ attempts }));
      return { locked: false, attemptsLeft: 5 - attempts };
    } catch {
      return { locked: false, attemptsLeft: 5 };
    }
  }

  _clearFailedAttempts(scope = 'login') {
    try {
      sessionStorage.removeItem(this._getLockoutKey(scope));
    } catch {}
  }

  async _verifyUserPin(user, cleanPin) {
    if (!user || !cleanPin) return false;
    if (user.pinSalt && user.pinHash) {
      const candidate = await this.hashPin(cleanPin, user.pinSalt);
      return this.timingSafeEqual(candidate, user.pinHash);
    }
    let legacyMatch = false;
    if (user.pinHash) {
      const legacyCandidate = await this.legacyHashPin(cleanPin);
      legacyMatch = this.timingSafeEqual(legacyCandidate, user.pinHash);
    } else if (user.pin) {
      legacyMatch = this.timingSafeEqual(String(user.pin).trim(), cleanPin);
    }
    if (legacyMatch) {
      // Automatically migrate legacy or plaintext PIN to salted PBKDF2 hash
      const newSalt = this.generateSalt();
      user.pinSalt = newSalt;
      user.pinHash = await this.hashPin(cleanPin, newSalt);
      delete user.pin;
      try {
        await window.labDB.put('users', user);
      } catch {}
    }
    return legacyMatch;
  }

  // Login (Supports Username or Mobile Phone number + Security PIN)
  async login(identifier, pin) {
    if (!this.currentLab) return { success: false, message: 'Koi Lab select nahi hai.' };

    const waitSec = this._checkLockout('login');
    if (waitSec > 0) {
      return { success: false, message: `Bahut zyada galat PIN tries. Kripya ${waitSec} second baad dobara try karein.` };
    }

    const cleanId = String(identifier || '').toLowerCase().trim();
    const cleanDigits = String(identifier || '').replace(/\D/g, '');
    const cleanPin = String(pin || '').trim();

    if (!cleanId || !cleanPin) {
      return { success: false, message: 'Username/Mobile aur PIN enter karein.' };
    }

    const users = await window.labDB.getAll('users', u => u.labId === this.currentLab.id && u.active);
    
    // Find user by username or phone
    const user = users.find(u => {
      const uUser = (u.username || '').toLowerCase();
      const uPhone = String(u.phone || '').replace(/\D/g, '');
      return (uUser && uUser === cleanId) || (cleanDigits && uPhone && (uPhone === cleanDigits || uPhone.endsWith(cleanDigits)));
    });

    if (!user) {
      return { success: false, message: 'User account nahi mila! Username ya Mobile Number dobara check karein.' };
    }

    // Check if staff has completed first-time activation
    if (user.role === 'staff' && user.isActivated === false) {
      return { 
        success: false, 
        needsActivation: true,
        phone: user.phone,
        name: user.name,
        message: 'Aapka Staff account abhi activate nahi hua hai. Kripya niche "Activate Staff Account" par click karke apna secret PIN banayein.' 
      };
    }

    const isMatch = await this._verifyUserPin(user, cleanPin);

    if (!isMatch) {
      const lock = this._recordFailedAttempt('login');
      if (lock.locked) {
        return { success: false, message: `5 galat tries! Security lockout active (${lock.waitSec}s wait karein).` };
      }
      return { success: false, message: `Galat Security PIN! (${lock.attemptsLeft} attempts baaki)` };
    }

    this._clearFailedAttempts('login');
    this.currentUser = user;
    
    // Store sanitized user session in localStorage (never expose PIN, pinHash, or pinSalt!)
    const safeUser = { ...user };
    delete safeUser.pin;
    delete safeUser.pinHash;
    delete safeUser.pinSalt;
    localStorage.setItem('active_user_' + this.currentLab.id, JSON.stringify(safeUser));

    return { success: true, user: safeUser };
  }

  logout() {
    if (this.currentLab) {
      localStorage.removeItem('active_user_' + this.currentLab.id);
    }
    this.currentUser = null;
  }

  // Verify Admin PIN for discount override
  async verifyAdminPin(pinToVerify) {
    if (!this.currentLab) return null;
    if (this._checkLockout('admin_override') > 0) return null;
    const cleanPin = String(pinToVerify || '').trim();
    if (!cleanPin) return null;
    const admins = await window.labDB.getAll('users', u => u.labId === this.currentLab.id && u.role === 'admin' && u.active);
    for (const admin of admins) {
      if (await this._verifyUserPin(admin, cleanPin)) {
        this._clearFailedAttempts('admin_override');
        const safeAdmin = { ...admin };
        delete safeAdmin.pin;
        delete safeAdmin.pinHash;
        delete safeAdmin.pinSalt;
        return safeAdmin;
      }
    }
    this._recordFailedAttempt('admin_override');
    return null;
  }

  // Step 1: Admin initiates staff onboarding (Name + Mobile + Permissions only)
  async createStaff(staffData) {
    if (!this.isAdmin()) throw new Error('Staff add karne ka adhikar sirf Admin ke paas hai.');

    if (!staffData.name || !staffData.name.trim()) {
      throw new Error('Staff Member Name bharna zaroori hai.');
    }
    if (!staffData.phone || !staffData.phone.trim()) {
      throw new Error('Staff ka Mobile Phone Number bharna zaroori hai.');
    }

    const staffId = 'usr_' + Math.random().toString(36).substr(2, 9);
    
    // Explicit Staff Permissions (Defaults: false)
    const permissions = {
      canChangeTestRate: !!(staffData.permissions?.canChangeTestRate || staffData.canChangeTestRate),
      canEditTest: !!(staffData.permissions?.canEditTest || staffData.canEditTest),
      canDeleteTest: !!(staffData.permissions?.canDeleteTest || staffData.canDeleteTest),
      canEditDoctor: !!(staffData.permissions?.canEditDoctor || staffData.canEditDoctor),
      canDeleteDoctor: !!(staffData.permissions?.canDeleteDoctor || staffData.canDeleteDoctor),
      canGiveDiscount: !!(staffData.permissions?.canGiveDiscount || staffData.canGiveDiscount)
    };

    const newStaff = {
      id: staffId,
      labId: this.currentLab.id,
      name: staffData.name.trim(),
      phone: staffData.phone.trim(),
      username: '',     // To be set by staff during activation
      pinHash: '',      // To be set privately by staff
      role: 'staff',
      permissions: permissions,
      isActivated: false,
      active: true,
      createdAt: new Date().toISOString()
    };

    await window.labDB.add('users', newStaff);
    return newStaff;
  }

  // Step 2 (Staff side): Lookup pending staff profile by mobile number
  async getPendingStaffByPhone(phone) {
    if (!this.currentLab) return null;
    const cleanPhone = String(phone).replace(/\D/g, '');
    if (!cleanPhone) return null;

    const staffUsers = await window.labDB.getAll('users', u => u.labId === this.currentLab.id && u.role === 'staff' && u.active);
    
    // Match by phone number
    return staffUsers.find(u => {
      const uPhone = String(u.phone).replace(/\D/g, '');
      return uPhone && (uPhone === cleanPhone || uPhone.endsWith(cleanPhone) || cleanPhone.endsWith(uPhone));
    }) || null;
  }

  // Step 2 (Staff side): Staff activates account, chooses username, and sets secret 4-digit PIN
  async activateStaffAccount({ staffId, name, phone, username, pin }) {
    if (!this.currentLab) throw new Error('Lab select nahi hai.');
    
    const user = await window.labDB.get('users', staffId);
    if (!user) throw new Error('Staff invitation record nahi mila. Admin se sampark karein.');

    const cleanUsername = username.toLowerCase().trim();
    if (!cleanUsername) throw new Error('Login Username chunna anivarya hai.');

    // Ensure username is not already taken by someone else
    const allUsers = await window.labDB.getAll('users', u => u.labId === this.currentLab.id && u.id !== staffId);
    if (allUsers.some(u => u.username && u.username.toLowerCase() === cleanUsername)) {
      throw new Error(`Username "${cleanUsername}" pehle se kisi dusre user ka hai. Kripya koi dusra username chunein.`);
    }

    // Verify 4-digit PIN
    const cleanPin = String(pin).trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      throw new Error('Security PIN theek 4-digit ka numeric number hona chahiye (jaise: 1122).');
    }

    const pinSalt = this.generateSalt();
    const hashed = await this.hashPin(cleanPin, pinSalt);

    user.name = name.trim();
    user.phone = phone.trim();
    user.username = cleanUsername;
    user.pinSalt = pinSalt;
    user.pinHash = hashed;
    delete user.pin; // Plaintext PIN is never stored!
    user.isActivated = true;
    user.activatedAt = new Date().toISOString();

    await window.labDB.put('users', user);

    // Auto login
    this.currentUser = user;
    const safeUser = { ...user };
    delete safeUser.pin;
    delete safeUser.pinHash;
    delete safeUser.pinSalt;
    localStorage.setItem('active_user_' + this.currentLab.id, JSON.stringify(safeUser));

    return safeUser;
  }

  // Update existing Staff account and granular permissions (Admin only)
  // Notice: Admin CANNOT view or alter staff's secret PIN!
  async updateStaff(userId, updateData) {
    if (!this.isAdmin()) throw new Error('Staff update karne ka adhikar sirf Admin ke paas hai.');
    const user = await window.labDB.get('users', userId);
    if (!user) throw new Error('Staff account nahi mila.');

    if (updateData.name) user.name = updateData.name.trim();
    if (updateData.phone !== undefined) user.phone = updateData.phone.trim();

    if (updateData.permissions) {
      user.permissions = {
        canChangeTestRate: !!updateData.permissions.canChangeTestRate,
        canEditTest: !!updateData.permissions.canEditTest,
        canDeleteTest: !!updateData.permissions.canDeleteTest,
        canEditDoctor: !!updateData.permissions.canEditDoctor,
        canDeleteDoctor: !!updateData.permissions.canDeleteDoctor,
        canGiveDiscount: !!updateData.permissions.canGiveDiscount
      };
    }

    await window.labDB.put('users', user);

    if (this.currentUser && this.currentUser.id === userId) {
      this.currentUser = user;
      const safeUser = { ...user };
      delete safeUser.pin;
      delete safeUser.pinHash;
      localStorage.setItem('active_user_' + this.currentLab.id, JSON.stringify(safeUser));
    }
    return user;
  }

  async getStaffList() {
    if (!this.currentLab) return [];
    const list = await window.labDB.getAll('users', u => u.labId === this.currentLab.id);
    return list.map(u => {
      const safe = { ...u };
      delete safe.pin;
      delete safe.pinHash;
      delete safe.pinSalt;
      return safe;
    });
  }

  async deleteStaff(userId) {
    if (!this.isAdmin()) throw new Error('Only Admin can remove staff.');
    if (this.currentUser && this.currentUser.id === userId) {
      throw new Error('Aap apne khud ke active account ko delete nahi kar sakte.');
    }
    await window.labDB.delete('users', userId);
    return true;
  }

  isAdmin() {
    return this.currentUser && this.currentUser.role === 'admin';
  }

  isStaff() {
    return this.currentUser && this.currentUser.role === 'staff';
  }

  /**
   * Granular permission evaluator:
   * Admins have universal permission (returns true).
   * Staff permissions checked against permissions object.
   */
  hasPermission(permissionKey) {
    if (!this.currentUser) return false;
    if (this.currentUser.role === 'admin') return true;
    if (!this.currentUser.permissions) return false;
    return !!this.currentUser.permissions[permissionKey];
  }
}

window.authManager = new AuthManager();
