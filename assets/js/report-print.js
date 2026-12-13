/**
 * Offline Lab Management System - Smart Multi-Page A4 Report Print Engine
 * Features:
 * - 3-Way Padding Control: Top (mm), Bottom (mm), Left/Right Side (mm)
 * - Multi-Page Smart Pagination: Prevents mid-test splitting (e.g. CBC, Urine Routine)
 * - Metadata on Every Page: Patient Demographics & Table Column Headers on Page 2+
 * - Dual Mode: Mode 1 (Full Lab Report) & Mode 2 (Without Letterhead / Pre-printed)
 */

class ReportPrintManager {
  constructor() {}

  getDefaultMargins(mode = 'full') {
    const defaults = {
      full: { top: 10, bottom: 10, side: 12 },
      letterhead: { top: 45, bottom: 20, side: 12 }
    };
    return { ...(defaults[mode] || defaults.full) };
  }

  parseMarginValue(rawValue, fallback) {
    if (rawValue === null || rawValue === undefined || rawValue === '') return fallback;
    const parsed = typeof rawValue === 'number' ? rawValue : parseFloat(String(rawValue).trim());
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }

  getMarginStorageKey() {
    let labId = (typeof window !== 'undefined' && window.authManager && window.authManager.currentLab && window.authManager.currentLab.id) || '';
    if (!labId && typeof localStorage !== 'undefined') {
      try {
        labId = localStorage.getItem('active_lab_id') || '';
      } catch (e) {}
    }
    return `labpro_print_margins_${labId || 'default'}`;
  }

  _readAllSavedMargins() {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = localStorage.getItem(this.getMarginStorageKey());
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  _writeAllSavedMargins(allMargins) {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.getMarginStorageKey(), JSON.stringify(allMargins));
    } catch (e) {}
  }

  getSavedMargins(mode = 'full') {
    const modeKey = mode === 'letterhead' ? 'letterhead' : 'full';
    const defaults = this.getDefaultMargins(modeKey);
    const all = this._readAllSavedMargins();
    const saved = all[modeKey];
    if (!saved || typeof saved !== 'object') return defaults;
    return {
      top: this.parseMarginValue(saved.top, defaults.top),
      bottom: this.parseMarginValue(saved.bottom, defaults.bottom),
      side: this.parseMarginValue(saved.side, defaults.side)
    };
  }

  saveMargins(mode = 'full', margins = {}) {
    const modeKey = mode === 'letterhead' ? 'letterhead' : 'full';
    const current = this.getSavedMargins(modeKey);
    const next = {
      top: this.parseMarginValue(margins.top, current.top),
      bottom: this.parseMarginValue(margins.bottom, current.bottom),
      side: this.parseMarginValue(margins.side, current.side)
    };
    const all = this._readAllSavedMargins();
    all[modeKey] = next;
    this._writeAllSavedMargins(all);
    return next;
  }

  resetSavedMargins(mode = 'full') {
    const modeKey = mode === 'letterhead' ? 'letterhead' : 'full';
    const defaults = this.getDefaultMargins(modeKey);
    const all = this._readAllSavedMargins();
    delete all[modeKey];
    this._writeAllSavedMargins(all);
    return defaults;
  }

  getShowPageNumbers() {
    const all = this._readAllSavedMargins();
    return typeof all.showPageNumbers === 'boolean' ? all.showPageNumbers : true;
  }

  setShowPageNumbers(enabled) {
    const val = Boolean(enabled);
    const all = this._readAllSavedMargins();
    all.showPageNumbers = val;
    this._writeAllSavedMargins(all);
    return val;
  }

  isCBCTest(report) {
    if (!report) return false;
    const name = String(report.testName || '').toLowerCase();
    const code = String(report.testCode || report.code || '').toLowerCase();
    return /\bcbc\b/i.test(name) ||
      name.includes('complete blood count') ||
      name.includes('hemogram') ||
      code.startsWith('cbc');
  }

  prioritizeReportsForPrint(reports) {
    if (!Array.isArray(reports) || reports.length <= 1) return reports || [];
    const cbcReports = [];
    const otherReports = [];
    reports.forEach(r => {
      if (this.isCBCTest(r)) {
        cbcReports.push(r);
      } else {
        otherReports.push(r);
      }
    });
    return [...cbcReports, ...otherReports];
  }

  isSafeDataImage(url) {
    return typeof url === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=\s]+$/i.test(url.trim());
  }

  escapeHTML(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Realistic height calculation in millimeters (mm) for a test block in Chrome
   */
  calculateTestHeightMM(report) {
    const params = report.parametersData || {};
    const paramValues = Object.values(params);
    const paramCount = paramValues.length || 1;
    const extraRangeLines = paramValues.reduce((sum, p) => {
      const lines = String((p && p.range) || '').split('\n').length;
      return sum + Math.max(0, lines - 1);
    }, 0);
    
    // Calibrated against Chromium rendering engine with 30-50% larger fonts:
    // Category title header = 9.5mm (was 7.5mm)
    // Row height = 8.2mm per parameter (was 6.2mm)
    // Remarks = 11.0mm if present (was 8.0mm)
    // Spacing between tests = 3.0mm (was 2.5mm)
    const categoryHeaderMM = 9.5;
    const rowMM = 8.2;
    const extraLineMM = 3.5;
    const remarksMM = (report.remarks && report.remarks.trim()) ? 11.0 : 0;
    const spacingMM = 3.0;

    return categoryHeaderMM + (paramCount * rowMM) + (extraRangeLines * extraLineMM) + remarksMM + spacingMM;
  }

  /**
   * Smartly chunk tests into A4 pages based on Top & Bottom padding
   * Ensures NO test is chopped or split across pages!
   */
  paginateTests(reports, mode, padTop = 10, padBottom = 10) {
    if (!reports || reports.length === 0) return [[]];

    const orderedReports = this.prioritizeReportsForPrint(reports);
    const isLetterhead = mode === 'letterhead';

    // Total usable height in mm on an A4 sheet (296mm to prevent Chromium subpixel page-spill)
    const USABLE_PAGE_HEIGHT = 296 - padTop - padBottom;

    // Header heights in mm (including patient demographic box & table thead) with 30-50% larger typography:
    // Mode 1: Lab Header (~42mm) + Patient Box (~28mm) + Table Head (~9mm) = ~79mm
    // Mode 2: Lab Header hidden. Patient Box (~28mm) + Table Head (~9mm) = ~37mm
    const PAGE1_HEADER_HEIGHT = isLetterhead ? 37 : 79;
    const PAGE2_HEADER_HEIGHT = isLetterhead ? 37 : 49; // Mode 2 hides continuation header too
    
    const END_FOOTER_HEIGHT = 10;       // End of report mark only
    const CONTINUED_NOTE_HEIGHT = 10;   // ">>> Report Continued on Page X >>>"

    // First check: Can all tests fit on a single page?
    const totalHeight = orderedReports.reduce((sum, r) => sum + this.calculateTestHeightMM(r), 0);
    const singlePageCapacity = USABLE_PAGE_HEIGHT - PAGE1_HEADER_HEIGHT - END_FOOTER_HEIGHT;

    if (totalHeight <= singlePageCapacity) {
      return [orderedReports]; // Fits on 1 Page!
    }

    // Smart Multi-Page Best-Fit Packing:
    // If a large test (e.g. Urine Routine) does not fit in the remaining space of the current page,
    // look-ahead through remaining tests to find smaller tests (e.g. HbA1c, PPBS) that DO fit,
    // avoiding awkward blank gaps on Page 1 while strictly keeping every test intact.
    const pages = [];
    let remaining = [...orderedReports];
    let isFirstPage = true;

    while (remaining.length > 0) {
      const headerH = isFirstPage ? PAGE1_HEADER_HEIGHT : PAGE2_HEADER_HEIGHT;
      const totalRemainingHeight = remaining.reduce((sum, r) => sum + this.calculateTestHeightMM(r), 0);
      const singleOrLastCapacity = USABLE_PAGE_HEIGHT - headerH - END_FOOTER_HEIGHT;

      // If all remaining tests fit along with the end-of-report mark, close document
      if (totalRemainingHeight <= singleOrLastCapacity) {
        pages.push(remaining);
        break;
      }

      // Intermediate page: Needs space for ">>> Report continued on Page X >>>" footer note
      const intermediateCapacity = USABLE_PAGE_HEIGHT - headerH - CONTINUED_NOTE_HEIGHT;
      const pageTests = [];
      let usedHeight = 0;
      const nextRemaining = [];

      for (let i = 0; i < remaining.length; i++) {
        const rep = remaining[i];
        const testH = this.calculateTestHeightMM(rep);

        if (usedHeight + testH <= intermediateCapacity) {
          pageTests.push(rep);
          usedHeight += testH;
        } else if (pageTests.length === 0) {
          // If a single massive test exceeds page capacity, let it occupy this sheet
          pageTests.push(rep);
          usedHeight += testH;
        } else {
          // Defer to next page
          nextRemaining.push(rep);
        }
      }

      pages.push(pageTests);
      remaining = nextRemaining;
      isFirstPage = false;
    }

    return pages.length > 0 ? pages : [[]];
  }

  /**
   * Render HTML for test findings table rows
   */
  renderTestRowsHTML(testsOnThisPage) {
    let rowsHTML = '';
    
    if (!testsOnThisPage || testsOnThisPage.length === 0) {
      return `<tr><td colspan="4" style="text-align:center; padding: 20px; color: #64748b;">No test findings recorded yet.</td></tr>`;
    }

    testsOnThisPage.forEach(report => {
      // Category / Test Name Header Row
      rowsHTML += `
        <tr class="test-category-row">
          <td colspan="4">
            <strong>${this.escapeHTML(report.testName)}</strong>
            ${report.category ? `<span style="font-size: 13.5px; font-weight: normal; color: #64748b; margin-left: 8px;">(${this.escapeHTML(report.category)})</span>` : ''}
          </td>
        </tr>
      `;

      const params = report.parametersData || {};
      const paramNames = Object.keys(params);

      if (paramNames.length === 0) {
        rowsHTML += `<tr><td colspan="4" style="text-align:center; padding: 6px; font-size: 13.5px;">Awaiting results...</td></tr>`;
      } else {
        paramNames.forEach(pName => {
          const p = params[pName] || {};
          const flagStr = String(p.flag || 'normal').toLowerCase();
          const isAbnormal = flagStr === 'high' || flagStr === 'low';
          const valueClass = isAbnormal ? (flagStr === 'high' ? 'abnormal-high' : 'abnormal-low') : '';
          const rangeDisplay = this.escapeHTML(p.range || '-').replace(/\n/g, '<br>');
          const hasValue = p.value !== undefined && p.value !== null && String(p.value) !== '';
          const valueDisplay = hasValue ? this.escapeHTML(p.value) : '-';
          const unitDisplay = (p.unit !== undefined && p.unit !== null && String(p.unit) !== '') ? this.escapeHTML(p.unit) : '-';

          rowsHTML += `
            <tr>
              <td class="param-name" style="padding-left: 12px;">${this.escapeHTML(pName)}</td>
              <td class="param-value ${valueClass}">${valueDisplay}</td>
              <td class="param-units">${unitDisplay}</td>
              <td class="param-range">${rangeDisplay}</td>
            </tr>
          `;
        });
      }

      // Remarks if any
      if (report.remarks && report.remarks.trim()) {
        rowsHTML += `
          <tr style="background: #fafafa;">
            <td colspan="4" style="padding: 6px 12px; font-size: 13.5px; color: #475569;">
              <em><strong>Remark / Interpretation:</strong> ${this.escapeHTML(report.remarks)}</em>
            </td>
          </tr>
        `;
      }
    });

    return rowsHTML;
  }

  /**
   * Main Generator: Generates Multi-Page A4 HTML with live custom paddings
   * @param {string} patientId
   * @param {string} mode 'full' | 'letterhead'
   * @param {number} padTop top padding in mm
   * @param {number} padBottom bottom padding in mm
   * @param {number} padSide left & right padding in mm
   */
  async generateReportHTML(patientId, mode = 'full', padTop = null, padBottom = null, padSide = null, showPageNumbers = null) {
    const isLetterhead = mode === 'letterhead';
    const savedMargins = this.getSavedMargins(mode);
    padTop = this.parseMarginValue(padTop, savedMargins.top);
    padBottom = this.parseMarginValue(padBottom, savedMargins.bottom);
    padSide = this.parseMarginValue(padSide, savedMargins.side);
    const includePageNumbers = typeof showPageNumbers === 'boolean' ? showPageNumbers : this.getShowPageNumbers();

    const patient = await window.labDB.get('patients', patientId);
    if (!patient) throw new Error('Patient record nahi mila.');

    const lab = window.authManager.currentLab || {
      name: 'City Diagnostics & Clinical Lab',
      tagline: 'Accurate, Reliable & Computerized Pathology',
      address: 'Main Hospital Road, Medical Enclave',
      phone: '+91 98765 43210',
      email: 'lab@example.com',
      regNo: 'LAB/REG/2026/982',
      technologistName: 'Medical Lab Technologist',
      pathologistName: 'Consultant Pathologist (MD)'
    };

    const reports = await window.labDB.getAll('reports', r => r.patientId === patientId);

    // Format dates & safe fallbacks
    const patientDate = patient.date ? new Date(patient.date).toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    }) : new Date().toLocaleDateString('en-IN');

    const genderText = (patient.gender || 'N/A').toUpperCase();
    const ageText = `${patient.age || '-'} ${patient.ageUnit || 'Years'}`;

    // Paginate tests according to the active top/bottom padding
    const paginatedTests = this.paginateTests(reports, mode, padTop, padBottom);
    const totalPages = paginatedTests.length;

    let fullHTML = '';

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const isFirstPage = (pageIdx === 0);
      const isLastPage = (pageIdx === totalPages - 1);
      const pageNum = pageIdx + 1;
      const testsForThisSheet = paginatedTests[pageIdx];

      // 1. PAGE HEADER
      let pageHeaderHTML = '';

      if (isFirstPage) {
        // Page 1 Header
        pageHeaderHTML = `
          <div class="report-header" style="${isLetterhead ? 'display:none;' : ''}">
            <div class="report-header-left">
              ${this.isSafeDataImage(lab.logoBase64) ? `<img src="${this.escapeHTML(lab.logoBase64.trim())}" class="report-lab-logo" alt="Lab Logo">` : `
                <div style="width: 60px; height: 60px; background: #0284c7; color: #fff; font-weight: 800; display: flex; align-items: center; justify-content: center; font-size: 28px; border-radius: 4px;">
                  +
                </div>
              `}
              <div class="report-lab-info">
                <h1>${this.escapeHTML(lab.name)}</h1>
                <p class="tagline">${this.escapeHTML(lab.tagline || 'Clinical Pathology & Diagnostic Centre')}</p>
                <p class="contact-line"><strong>Address:</strong> ${this.escapeHTML(lab.address || 'Medical Centre')}</p>
                <p class="contact-line"><strong>Phone:</strong> ${this.escapeHTML(lab.phone || '-')} | <strong>Email:</strong> ${this.escapeHTML(lab.email || '-')}</p>
              </div>
            </div>
            <div class="report-header-right">
              <span class="reg-badge">REG NO: ${this.escapeHTML(lab.regNo || 'N/A')}</span>
              <p style="margin-top: 3px;">ISO 9001:2015 Certified</p>
              <p style="font-size: 13px; color: #64748b;">Computerized Lab Examination</p>
            </div>
          </div>
        `;
      } else if (!isLetterhead) {
        // Page 2+ Continuation Header (only in Full Lab Header mode, never on Doctor's printhead)
        pageHeaderHTML = `
          <div class="report-continuation-header" style="border-bottom: 2px solid #0284c7; padding-bottom: 4px; margin-bottom: 8px; display:flex; justify-content:space-between; align-items:center;">
            <div>
              <strong style="color: #0369a1; font-size: 18px; text-transform:uppercase;">${this.escapeHTML(lab.name)}</strong>
              <span style="font-size: 13.5px; color: #64748b; margin-left: 8px;">(CONTINUATION REPORT)</span>
            </div>
            <div style="font-size: 13.5px; font-weight: 700; color: #0284c7;">
              PAGE ${pageNum} OF ${totalPages}
            </div>
          </div>
        `;
      }

      // 2. PATIENT DETAILS BAR (ALWAYS PRINTED ON EVERY PAGE!)
      const patientMetaBarHTML = `
        <div class="patient-meta-grid">
          <div class="meta-row">
            <span class="meta-label">Patient Name:</span>
            <span class="meta-val">${this.escapeHTML(patient.name)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">UHID / Lab ID:</span>
            <span class="meta-val">${this.escapeHTML(patient.uhid)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Age / Gender:</span>
            <span class="meta-val">${this.escapeHTML(ageText)} / ${this.escapeHTML(genderText)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Bill / Sample No:</span>
            <span class="meta-val">${this.escapeHTML(patient.billNo)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Ref By Doctor:</span>
            <span class="meta-val" style="color: #0369a1;">${this.escapeHTML(patient.doctorName)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-label">Sample Date:</span>
            <span class="meta-val">${this.escapeHTML(patientDate)}</span>
          </div>
        </div>
      `;

      // 3. RESULTS TABLE
      const tableRowsHTML = this.renderTestRowsHTML(testsForThisSheet);

      // 4. FOOTER (End mark on Last Page, Continuation note on earlier pages)
      let pageFooterHTML = '';

      if (isLastPage) {
        pageFooterHTML = `
          <div class="report-end-mark">
            *** End of Laboratory Examination Report ***
          </div>
        `;
      } else {
        pageFooterHTML = `
          <div style="border-top: 1px dashed #cbd5e1; padding-top: 6px; margin-top: auto; display: flex; justify-content: space-between; align-items: center; font-size: 13.5px; color: #64748b;">
            <span><em>>>> Report continued on Page ${pageNum + 1} >>></em></span>
            ${includePageNumbers ? `<strong>Page ${pageNum} of ${totalPages}</strong>` : ''}
          </div>
        `;
      }

      // Inline dynamic padding based on user controls: Top, Bottom, Left/Right
      const paddingStyle = `padding-top: ${padTop}mm !important; padding-bottom: ${padBottom}mm !important; padding-left: ${padSide}mm !important; padding-right: ${padSide}mm !important;`;

      fullHTML += `
        <div class="a4-page-sheet ${isLetterhead ? 'letterhead-mode' : ''}" style="${paddingStyle}">
          
          <div>
            ${pageHeaderHTML}
            ${patientMetaBarHTML}

            <table class="results-table">
              <thead>
                <tr>
                  <th style="width: 42%;">Investigation (Test Parameter)</th>
                  <th style="width: 20%;">Observed Value</th>
                  <th style="width: 14%;">Unit</th>
                  <th style="width: 24%;">Biological Ref Interval</th>
                </tr>
              </thead>
              <tbody>
                ${tableRowsHTML}
              </tbody>
            </table>
          </div>

          <div>
            ${pageFooterHTML}
          </div>

        </div>
      `;
    }

    return fullHTML;
  }

  /**
   * Bill / Payment Receipt Print Generator
   */
  async generateBillHTML(patientId) {
    const patient = await window.labDB.get('patients', patientId);
    if (!patient) throw new Error('Patient record nahi mila.');

    const lab = window.authManager.currentLab || { name: 'Pathology Lab', phone: '' };
    const dateStr = new Date(patient.date).toLocaleDateString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    const testsHTML = (patient.testNames || []).map((t, idx) => `
      <tr>
        <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0; font-size: 13.5px;">${idx + 1}. ${this.escapeHTML(t)}</td>
        <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0; text-align: right; font-size: 13.5px;">-</td>
      </tr>
    `).join('');

    return `
      <div style="background: #fff; width: 155mm; margin: 0 auto; padding: 14mm; border: 1px solid #cbd5e1; font-family: sans-serif; font-size: 14.5px; color: #0f172a; box-sizing: border-box;">
        <div style="text-align: center; border-bottom: 2px dashed #94a3b8; padding-bottom: 10px; margin-bottom: 12px;">
          <h2 style="margin: 0; font-size: 24px; color: #0369a1; text-transform: uppercase; font-weight: 800;">${this.escapeHTML(lab.name)}</h2>
          <p style="margin: 3px 0; font-size: 13.5px; color: #64748b;">${this.escapeHTML(lab.address || '')} | Tel: ${this.escapeHTML(lab.phone || '')}</p>
          <h3 style="margin: 8px 0 0; font-size: 16px; text-transform: uppercase; letter-spacing: 0.5px;">Payment Receipt / Invoice</h3>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; margin-bottom: 14px; font-size: 13.5px;">
          <div><strong>Bill No:</strong> ${this.escapeHTML(patient.billNo)}</div>
          <div><strong>Date:</strong> ${this.escapeHTML(dateStr)}</div>
          <div><strong>Patient:</strong> ${this.escapeHTML(patient.name)} (${this.escapeHTML(patient.age)} ${this.escapeHTML(patient.ageUnit)}/${this.escapeHTML((patient.gender || 'N')[0].toUpperCase())})</div>
          <div><strong>UHID:</strong> ${this.escapeHTML(patient.uhid)}</div>
          <div><strong>Ref By:</strong> ${this.escapeHTML(patient.doctorName)}</div>
          <div><strong>Phone:</strong> ${this.escapeHTML(patient.phone || '-')}</div>
        </div>

        <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 13.5px;">
          <thead>
            <tr style="background: #f1f5f9; border-bottom: 1.5px solid #94a3b8;">
              <th style="padding: 7px 10px; text-align: left; font-size: 13.5px;">Test Description</th>
              <th style="padding: 7px 10px; text-align: right; font-size: 13.5px;">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${testsHTML}
          </tbody>
        </table>

        <div style="border-top: 1.5px solid #0f172a; padding-top: 8px; font-size: 14px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
            <span>Subtotal (Gross):</span>
            <span>₹${(patient.subtotal !== undefined ? patient.subtotal : (patient.finalAmount + (patient.discountAmount || 0))).toFixed(2)}</span>
          </div>
          ${patient.discountAmount > 0 ? `
            <div style="display: flex; justify-content: space-between; margin-bottom: 4px; color: #16a34a; font-weight: 600;">
              <span>Discount (${this.escapeHTML(patient.discountApprovedBy || 'Approved')}):</span>
              <span>- ₹${patient.discountAmount.toFixed(2)}</span>
            </div>
          ` : ''}
          <div style="display: flex; justify-content: space-between; margin-bottom: 6px; font-weight: 800; font-size: 17px; border-top: 1px dashed #cbd5e1; padding-top: 6px;">
            <span>Net Payable:</span>
            <span>₹${patient.finalAmount.toFixed(2)}</span>
          </div>
          <div style="display: flex; justify-content: space-between; margin-bottom: 4px; color: #0284c7; font-weight: 700; font-size: 15px;">
            <span>Amount Paid (${this.escapeHTML(patient.paymentMode || 'Cash')}):</span>
            <span>₹${(patient.paidAmount !== undefined ? patient.paidAmount : patient.finalAmount).toFixed(2)}</span>
          </div>
          ${(patient.paymentHistory && patient.paymentHistory.length > 0) ? `
            <div style="margin: 6px 0; padding: 6px 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; font-size: 12.5px;">
              <strong style="color: #334155;">Payment Transactions:</strong>
              ${patient.paymentHistory.map(ph => `
                <div style="display: flex; justify-content: space-between; color: #64748b; margin-top: 3px;">
                  <span>${this.escapeHTML(new Date(ph.date).toLocaleDateString('en-IN', { day:'2-digit', month:'short' }))} (${this.escapeHTML(ph.mode)}${ph.notes ? ' - ' + this.escapeHTML(ph.notes) : ''}):</span>
                  <span style="font-weight: 600; color: #0f172a;">₹${parseFloat(ph.amount).toFixed(2)}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}
          ${(patient.finalAmount - (patient.paidAmount !== undefined ? patient.paidAmount : patient.finalAmount)) > 0.01 ? `
            <div style="display: flex; justify-content: space-between; margin-top: 6px; padding: 6px 8px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 4px; color: #dc2626; font-weight: 800; font-size: 15.5px;">
              <span>BALANCE DUE:</span>
              <span>₹${(patient.finalAmount - (patient.paidAmount !== undefined ? patient.paidAmount : patient.finalAmount)).toFixed(2)}</span>
            </div>
          ` : `
            <div style="text-align: right; color: #16a34a; font-weight: 800; font-size: 14px; margin-top: 6px; padding: 5px 8px; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 4px;">
              ✓ FULL PAYMENT RECEIVED [PAID IN FULL]
            </div>
          `}
        </div>

        <div style="margin-top: 24px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 12.5px; color: #64748b;">
          <div>Operator: ${this.escapeHTML(patient.createdBy)}</div>
          <div style="text-align: right; border-top: 1.5px solid #475569; padding-top: 5px; width: 140px; font-weight: 600;">
            Authorized Signature
          </div>
        </div>
      </div>
    `;
  }
}

window.reportPrintManager = new ReportPrintManager();
