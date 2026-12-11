/**
 * Offline Lab Management System - Test Result Entry
 * Handles entry of parameter findings with live high/low/normal indicators.
 */

class ReportEntryManager {
  constructor() {}

  async getReportsForPatient(patientId) {
    return await window.labDB.getAll('reports', r => r.patientId === patientId);
  }

  async getReportById(reportId) {
    return await window.labDB.get('reports', reportId);
  }

  /**
   * Save Entered Results for a Report
   */
  async saveReportResults(reportId, paramValues, remarks, technologist, pathologist) {
    const report = await window.labDB.get('reports', reportId);
    if (!report) throw new Error('Report record nahi mila.');

    const patient = await window.labDB.get('patients', report.patientId);
    const testDef = report.testId ? await window.labDB.get('test_catalog', report.testId) : null;
    const gender = patient ? patient.gender : 'male';
    const age = patient ? parseInt(patient.age) : 30;

    // Update each parameter with value & auto-flag.
    // Prefer the keys present on report.parametersData (which the modal rendered) so values are
    // never dropped if the catalog definition was later edited, deleted, or reset.
    const existingParams = report.parametersData || {};
    const existingKeys = Object.keys(existingParams);
    const defParams = (testDef && Array.isArray(testDef.parameters)) ? testDef.parameters : [];
    const updatedParams = {};
    let allFilled = true;

    if (existingKeys.length > 0) {
      existingKeys.forEach((paramName, idx) => {
        const existingItem = existingParams[paramName] || {};
        const defParam = defParams.find(p => p.name === paramName) || (defParams.length === existingKeys.length ? defParams[idx] : null);
        const rawVal = paramValues[paramName] !== undefined
          ? paramValues[paramName]
          : (existingItem.value !== undefined && existingItem.value !== null ? String(existingItem.value) : '');
        const val = String(rawVal);
        if (val.trim() === '') allFilled = false;

        const flag = window.testCatalogManager.evaluateParamValue(defParam || {}, val, gender, age);

        updatedParams[paramName] = {
          value: val,
          unit: existingItem.unit !== undefined && existingItem.unit !== '' ? existingItem.unit : (defParam?.unit || ''),
          range: existingItem.range !== undefined && existingItem.range !== '' ? existingItem.range : (defParam?.rangeStr || ''),
          flag: flag
        };
      });
    } else if (defParams.length > 0) {
      defParams.forEach(p => {
        const rawVal = paramValues[p.name] !== undefined ? paramValues[p.name] : '';
        const val = String(rawVal);
        if (val.trim() === '') allFilled = false;

        const flag = window.testCatalogManager.evaluateParamValue(p, val, gender, age);

        updatedParams[p.name] = {
          value: val,
          unit: p.unit || '',
          range: p.rangeStr || '',
          flag: flag
        };
      });
    } else {
      const entries = Object.entries(paramValues || {});
      if (entries.length === 0) allFilled = false;
      for (const [key, rawVal] of entries) {
        const val = rawVal !== undefined && rawVal !== null ? String(rawVal) : '';
        if (val.trim() === '') allFilled = false;
        updatedParams[key] = {
          value: val,
          unit: '',
          range: '',
          flag: 'normal'
        };
      }
    }

    report.parametersData = updatedParams;
    report.remarks = remarks || '';
    report.technologist = technologist || '';
    report.pathologist = pathologist || '';
    report.status = allFilled ? 'completed' : 'in-progress';
    report.reportedDate = new Date().toISOString();

    await window.labDB.put('reports', report);

    // Check if all reports for this patient are completed
    if (patient) {
      const allPatientReports = await this.getReportsForPatient(report.patientId);
      const hasPending = allPatientReports.some(r => r.id !== report.id && r.status !== 'completed');
      const nextStatus = (!hasPending && allFilled) ? 'completed' : 'pending';
      if (patient.status !== nextStatus) {
        patient.status = nextStatus;
        await window.labDB.put('patients', patient);
      }
    }

    return report;
  }
}

window.reportEntryManager = new ReportEntryManager();
